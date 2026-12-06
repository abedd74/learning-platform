// The speed drill's rules (app/engines/drill/logic.js): questions, a round, the result,
// the record, the numbers per fact — and the module file the app ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  config, tablesFor, setId, factsFor, factId, weightOf, pickRound, createRound, applyToFacts, roundEntry, bestOf, addRound, byDay,
  recentMs, slowest, fluency, seconds, DEFAULTS, MAX_ANSWER_MS, ROUNDS_KEPT, LAST_KEPT,
} from '../app/engines/drill/logic.js';
import { REGISTRY, createStore, memoryBackend, keys as K } from '../app/core/storage.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const MOD = { tables: [2, 4, 5], offer: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], factors: { from: 1, to: 10 } };
const cfg = config(MOD);

test('the module file of the app is a valid drill: the tables 2, 4 and 5, factors 1 to 10, rounds of ten', () => {
  const mod = JSON.parse(readFileSync(new URL('../content/einmaleins/module.json', import.meta.url), 'utf8'));
  const c = config(mod);
  assert.equal(mod.engine, 'drill');
  assert.deepEqual(c.tables, [2, 4, 5]);
  assert.deepEqual([c.from, c.to, c.size, c.penaltyMs, c.fastMs, c.slowMs, c.showAnswerMs], [1, 10, 10, 5000, 3000, 5000, 2000]);
  const index = JSON.parse(readFileSync(new URL('../content/index.json', import.meta.url), 'utf8'));
  assert.ok(index.modules.some(m => m.id === 'einmaleins' && m.kind === 'drill'), 'listed in content/index.json');
});

test('config: standard values, tables sorted and once, the offer holds the tables; data that cannot work is refused', () => {
  const c = config({ tables: [5, 2, 2] });
  assert.deepEqual(c.tables, [2, 5]);
  assert.deepEqual(c.offer, [2, 5]);
  assert.equal(c.size, DEFAULTS.size);
  assert.deepEqual(config({ tables: [4], offer: [3] }).offer, [3, 4]);
  for (const bad of [{}, { tables: [] }, { tables: ['2'] }, { tables: [2.5] }, { tables: [21] }, { tables: [2], offer: [-1] }, { tables: [2], factors: { from: 5, to: 5 } },
    { tables: [2], factors: { from: 1, to: 30 } }, { tables: [2], round: { size: 0 } }, { tables: [2], round: { size: 2.5 } }, { tables: [2], round: { fastSeconds: 6 } }, { tables: [2], round: { penaltySeconds: 'x' } }]) {
    assert.throws(() => config(bad), /drill:/, JSON.stringify(bad));
  }
});

test('the tables of a child: what a parent chose, only as far as the module offers it; nothing chosen = the list of the module', () => {
  assert.deepEqual(tablesFor(cfg, null), [2, 4, 5]);
  assert.deepEqual(tablesFor(cfg, { tables: [] }), [2, 4, 5]);
  assert.deepEqual(tablesFor(cfg, { tables: [10, 2, 2] }), [2, 10]);
  assert.deepEqual(tablesFor(cfg, { tables: [12, 'x'] }), [2, 4, 5]);
  assert.equal(setId([5, 2, 4]), '2,4,5');
});

test('the questions: every table with the factors 1 to 10 in both orders, each question once', () => {
  const facts = factsFor([2, 4, 5], cfg);
  assert.equal(facts.length, 51);                                  // 3 × 10 × 2 − the 9 that both lists hold
  assert.equal(new Set(facts.map(f => f.id)).size, 51);
  for (const f of facts) { assert.ok([2, 4, 5].includes(f.a) || [2, 4, 5].includes(f.b)); assert.ok(f.a >= 1 && f.a <= 10 && f.b >= 1 && f.b <= 10); assert.equal(f.id, factId(f.a, f.b)); }
  for (const id of ['7x4', '4x7', '2x2', '10x5', '5x10', '1x2']) assert.ok(facts.some(f => f.id === id), id);
  assert.ok(!facts.some(f => f.id === '3x7' || f.id === '11x2'));
  assert.equal(factsFor([2], cfg).length, 19);
});

test('a round: ten different questions from the tables, a different draw each time', () => {
  const facts = factsFor([2, 4, 5], cfg);
  const rng = mulberry32(7);
  const seen = new Set();
  let orders = new Set();
  for (let i = 0; i < 200; i++) {
    const round = pickRound(facts, {}, cfg, rng);
    assert.equal(round.length, 10);
    assert.equal(new Set(round.map(q => q.id)).size, 10, 'no question twice');
    for (const q of round) { assert.ok(facts.some(f => f.id === q.id)); seen.add(q.id); }
    orders.add(round.map(q => q.id).join(' '));
  }
  assert.equal(seen.size, 51, 'every question comes up');
  assert.ok(orders.size > 190);
  // fewer questions than a round holds: all of them, once
  assert.equal(pickRound(facts.slice(0, 4), {}, cfg, rng).length, 4);
});

test('weak and slow questions come a little more often: 3 after a recent mistake, 2 after a slow answer', () => {
  assert.equal(weightOf(undefined, cfg), 1);
  assert.equal(weightOf({ l: [1200, 2500] }, cfg), 1);
  assert.equal(weightOf({ l: [1200, 5000] }, cfg), 2);
  assert.equal(weightOf({ l: [-900, 1500, 1400] }, cfg), 3);
  const facts = factsFor([2, 4, 5], cfg);
  const stats = { '7x4': { n: 3, l: [-4000, 3000, 2000] }, '4x7': { n: 2, l: [6500, 2000] } };
  const rng = mulberry32(11);
  const count = {};
  const N = 4000;
  for (let i = 0; i < N; i++) for (const q of pickRound(facts, stats, cfg, rng)) count[q.id] = (count[q.id] || 0) + 1;
  const plain = (count['2x3'] + count['5x5'] + count['9x4']) / 3;
  assert.ok(count['7x4'] > plain * 1.9 && count['7x4'] < N, `wrong: ${count['7x4']} vs ${plain}`);
  assert.ok(count['4x7'] > plain * 1.4 && count['4x7'] < count['7x4'], `slow: ${count['4x7']} vs ${plain}`);
  assert.ok(plain > N * 0.12, 'the others still come');   // 10 of 51 would be 0.196
});

test('a round end to end: the time of every answer counts, a mistake costs 5 s and its question comes back at the end', () => {
  const qs = [{ id: '7x4', a: 7, b: 4 }, { id: '2x3', a: 2, b: 3 }, { id: '5x5', a: 5, b: 5 }];
  const r = createRound({ questions: qs, cfg });
  let now = 1000;
  assert.deepEqual(r.position, { at: 1, of: 3, first: 3 });
  assert.throws(() => r.answer('28', now), /not shown/);
  r.show(now);
  assert.throws(() => r.next(), /answer first/);
  assert.deepEqual(r.answer('28', now += 2000), { ok: true, correct: 28, ms: 2000 });
  assert.throws(() => r.answer('28', now), /answered/);
  assert.equal(r.next(), true);
  r.show(now += 300);                                   // the pause between two questions is not counted
  assert.deepEqual(r.answer('5', now += 4000), { ok: false, correct: 6, ms: 4000 });
  assert.equal(r.position.of, 4, 'the missed question is added at the end');
  r.next(); r.show(now += 2000);                        // nor the two seconds the right answer is shown
  assert.equal(r.answer(' 25 ', now += 1500).ok, true);
  assert.equal(r.next(), true);
  assert.deepEqual({ id: r.current().id, retry: r.current().retry }, { id: '2x3', retry: true });
  r.show(now);
  assert.equal(r.answer('', now += 1000).ok, false, 'nothing typed is wrong');
  r.next(); r.show(now);
  assert.equal(r.answer('6', now += 2540).ok, true);
  assert.equal(r.next(), false);
  assert.equal(r.done, true);
  assert.equal(r.current(), null);
  assert.throws(() => r.answer('1', now), /over/);
  const res = r.result();
  assert.equal(res.n, 3);
  assert.equal(res.ms, 11000);                          // 2000 + 4000 + 1500 + 1000 + 2540 = 11040, in tenths of a second
  assert.equal(res.err, 2);
  assert.equal(res.res, 11000 + 2 * 5000);
  assert.equal(res.fast, 2, 'right at once and under 3 s: 7·4 and 5·5');
  assert.deepEqual(res.items, [{ id: '7x4', ms: 2000, ok: true }, { id: '2x3', ms: 4000, ok: false }, { id: '5x5', ms: 1500, ok: true }]);
});

test('the clock of a question: it starts again when the question is shown again, and one answer counts for a minute at most', () => {
  const r = createRound({ questions: [{ id: '2x2', a: 2, b: 2 }, { id: '2x3', a: 2, b: 3 }], cfg });
  r.show(0);
  r.show(500000);                                       // the tablet slept; the question is on screen again
  assert.equal(r.answer('4', 501200).ms, 1200);
  r.show(900000);                                       // after an answer the clock is left alone
  r.next(); r.show(0);
  assert.equal(r.answer('6', 10 * 60 * 1000).ms, MAX_ANSWER_MS);
});

test('the numbers per question: only first answers count; the last three times are kept, a wrong one as a minus', () => {
  let s = applyToFacts(null, [{ id: '7x4', ms: 2000, ok: true }, { id: '2x3', ms: 4000, ok: false }], 100, cfg);
  assert.deepEqual(s['7x4'], { n: 1, w: 0, ms: 2000, f: 1, t: 100, l: [2000] });
  assert.deepEqual(s['2x3'], { n: 1, w: 1, ms: 0, f: 0, t: 100, l: [-4000] });
  const before = JSON.stringify(s);
  let s2 = applyToFacts(s, [{ id: '7x4', ms: 3500, ok: true }], 200, cfg);
  assert.equal(JSON.stringify(s), before, 'the old object is not changed');
  for (const ms of [900, 800, 700]) s2 = applyToFacts(s2, [{ id: '7x4', ms, ok: true }], 300, cfg);
  assert.deepEqual(s2['7x4'], { n: 5, w: 0, ms: 2000 + 3500 + 900 + 800 + 700, f: 4, t: 300, l: [900, 800, 700] });
  assert.equal(s2['7x4'].l.length, LAST_KEPT);
  assert.equal(applyToFacts({ '2x2': 7 }, [{ id: '2x2', ms: 0, ok: false }], 1, cfg)['2x2'].l[0], -1, 'a broken entry is started again; a wrong answer is never 0');
});

test('the record: the lowest result with the same tables and the same number of questions; other tables have their own', () => {
  let rounds = {};
  const add = (ts, res, set = '2,4,5', n = 10) => { rounds = addRound(rounds, roundEntry({ n, ms: res, err: 0, res, fast: 3 }, { ts, day: '2026-12-07', set })); };
  assert.equal(bestOf(rounds, '2,4,5', 10), null);
  add(1, 43000); add(2, 41000); add(3, 47500);
  add(4, 20000, '2'); add(5, 15000, '2,4,5', 5);
  assert.equal(bestOf(rounds, '2,4,5', 10), 41000);
  assert.equal(bestOf(rounds, '2', 10), 20000);
  assert.equal(bestOf(rounds, '2,4,5,10', 10), null);
  assert.equal(bestOf({ a: null, b: { set: '2', n: 10, res: 'x' } }, '2', 10), null);
  assert.deepEqual(Object.values(rounds)[0], { ts: 1, day: '2026-12-07', set: '2,4,5', n: 10, ms: 43000, err: 0, res: 43000, fast: 3 });
  // two rounds in the same millisecond are both kept
  const twice = addRound(addRound({}, roundEntry({ n: 10, ms: 1, err: 0, res: 1, fast: 0 }, { ts: 9, day: 'd', set: '2' })), roundEntry({ n: 10, ms: 2, err: 0, res: 2, fast: 0 }, { ts: 9, day: 'd', set: '2' }));
  assert.equal(Object.keys(twice).length, 2);
});

test('old rounds make room for new ones, but the record of every set of tables stays for good', () => {
  let rounds = {};
  rounds = addRound(rounds, roundEntry({ n: 10, ms: 30000, err: 0, res: 30000, fast: 9 }, { ts: 1, day: '2026-12-07', set: '2,4,5' }));   // the record, and the oldest round
  rounds = addRound(rounds, roundEntry({ n: 10, ms: 25000, err: 0, res: 25000, fast: 9 }, { ts: 2, day: '2026-12-07', set: '2' }));
  for (let i = 0; i < ROUNDS_KEPT + 50; i++) rounds = addRound(rounds, roundEntry({ n: 10, ms: 40000 + i, err: 1, res: 45000 + i, fast: 5 }, { ts: 10 + i, day: '2026-12-08', set: '2,4,5' }));
  assert.equal(Object.keys(rounds).length, ROUNDS_KEPT);
  assert.equal(bestOf(rounds, '2,4,5', 10), 30000);
  assert.equal(bestOf(rounds, '2', 10), 25000);
  const ts = Object.values(rounds).map(r => r.ts).sort((a, b) => a - b);
  assert.deepEqual(ts.slice(0, 3), [1, 2, 10 + 52], 'the oldest other rounds went');
  assert.equal(ts[ts.length - 1], 10 + ROUNDS_KEPT + 49);
});

test('for the parents: rounds day by day, and the practised questions that are not quick yet', () => {
  let rounds = {};
  rounds = addRound(rounds, roundEntry({ n: 10, ms: 38000, err: 1, res: 43000, fast: 7 }, { ts: 1, day: '2026-12-07', set: '2,4,5' }));
  rounds = addRound(rounds, roundEntry({ n: 10, ms: 36000, err: 0, res: 36000, fast: 8 }, { ts: 2, day: '2026-12-07', set: '2,4,5' }));
  rounds = addRound(rounds, roundEntry({ n: 10, ms: 30000, err: 2, res: 40000, fast: 9 }, { ts: 3, day: '2026-12-08', set: '2,4,5,10' }));
  assert.deepEqual(byDay(rounds), [
    { day: '2026-12-08', rounds: 1, best: 40000, err: 2, fast: 9, n: 10, sets: ['2,4,5,10'] },
    { day: '2026-12-07', rounds: 2, best: 36000, err: 1, fast: 15, n: 20, sets: ['2,4,5'] },
  ]);
  assert.deepEqual(byDay(null), []);
  const facts = factsFor([2, 4, 5], cfg);
  const stats = { '7x4': { n: 3, w: 1, l: [-2000, 4000, 3000] }, '4x7': { n: 2, w: 0, l: [6000, 5000] }, '2x2': { n: 4, w: 0, l: [900, 1000, 800] }, '9x9': { n: 1, w: 1, l: [-1] } };
  assert.equal(recentMs(stats['2x2']), 900);
  assert.equal(recentMs(stats['7x4']), Math.round((10000 + 4000 + 3000) / 3));
  assert.equal(recentMs({}), null);
  assert.deepEqual(slowest(stats, facts, cfg).map(x => x.id), ['7x4', '4x7'], 'slowest first; quick ones and questions outside the tables are left out');
  assert.deepEqual(fluency(stats, facts, cfg), { total: 51, seen: 3, quick: 1 });
  assert.equal(seconds(38400), '38,4 s');
  assert.equal(seconds(43000), '43,0 s');
  assert.equal(seconds(960), '1,0 s');
});

test('the three keys of the drill are registered per child and synced; nothing else in the registry changed its name', () => {
  const byId = Object.fromEntries(REGISTRY.map(e => [e.id, e]));
  assert.deepEqual([byId.drillRounds.build('P'), byId.drillFacts.build('P'), byId.drillSet.build('P')], ['mul_rounds_P', 'mul_facts_P', 'mul_set_P']);
  assert.deepEqual([byId.drillRounds.sync, byId.drillFacts.sync, byId.drillSet.sync], ['deepUnion', 'mostAnswered', 'newest']);
  for (const id of ['drillRounds', 'drillFacts', 'drillSet']) assert.equal(byId[id].scope, 'profile');
  // a key of the drill is nobody else's, and nobody else's key is the drill's
  for (const e of REGISTRY) {
    const sample = e.build('P');
    const hits = REGISTRY.filter(x => x.re.test(sample)).map(x => x.id);
    if (e.id.startsWith('drill')) assert.deepEqual(hits, [e.id]);
    else assert.ok(!hits.some(h => h.startsWith('drill')), `${e.id} → ${hits}`);
  }
  const dirty = [];
  const store = createStore({ backend: memoryBackend(), onDirty: k => dirty.push(k) });
  store.set(K.drillRounds('P'), {}); store.set(K.drillFacts('P'), {}); store.set(K.drillSet('P'), { updatedAt: 1, tables: [2] });
  assert.deepEqual(dirty, ['mul_rounds_P', 'mul_facts_P', 'mul_set_P']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, config, planSession, interleave, testPrepModules, rehearse, recordAnswer, recordSession, streak, streakWasShielded, withTestDate } from '../app/core/planner.js';

const D = '2026-10-18';
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rng = mulberry32(5);
const rec = (b, due) => ({ b, due, s: 1, r: 1, w: 0, k: 1 });
const card = (id, module, topic, r, extra = {}) => ({ id, module, topic, rec: r, ...extra });

function deck({ due = 0, review = 0, fresh = 0, module = 'whales', topic = 't', tags } = {}) {
  const out = [];
  for (let i = 0; i < due; i++) out.push(card(`${module}-due${i}`, module, topic, rec(i % 4, '2026-10-1' + (i % 8)), { tags }));
  for (let i = 0; i < review; i++) out.push(card(`${module}-rev${i}`, module, topic, rec(2 + (i % 3), '2026-10-2' + (i % 9)), { tags }));
  for (let i = 0; i < fresh; i++) out.push(card(`${module}-new${i}`, module, topic, undefined, { tags }));
  return out;
}

test('daily training as the old trainer: new cards are reserved first, then due, then filler', () => {
  const r = planSession({ cards: deck({ due: 4, review: 5, fresh: 10 }), today: D, rng });
  assert.equal(r.cards.length, 10);
  assert.equal(r.counts.due, 4);
  assert.equal(r.counts.new, 5);
  assert.equal(r.counts.filler, 1);
  assert.equal(r.counts.dueTotal, 4);
  assert.ok(r.cards.every(c => ['due', 'new', 'filler'].includes(c.reason)));
  // a steady pile of reviews must not starve new words: 12–15 due → 5 new + 5 due (old trainer)
  for (const due of [12, 15]) {
    const steady = planSession({ cards: deck({ due, review: 20, fresh: 30 }), today: D, rng });
    assert.deepEqual([steady.counts.new, steady.counts.due, steady.counts.filler], [5, 5, 0], `${due} due`);
  }
});

test('more due cards than the throttle: the weakest boxes are taken, nothing new', () => {
  const cards = deck({ due: 25, fresh: 10 });
  const r = planSession({ cards, today: D, rng });
  assert.equal(r.cards.length, 10);
  assert.equal(r.counts.new, 0);                                  // backlog > throttleDue
  assert.ok(r.cards.every(c => c.reason === 'due'));
  assert.ok(r.cards.every(c => c.rec.b <= 1), 'only boxes 0 and 1 were due enough');
});

test('new cards: per-session limit, per-module daily limit, none after the goal — while known cards can fill the round', () => {
  const known = deck({ review: 12 });
  const cards = [...deck({ fresh: 20 }), ...known];
  assert.equal(planSession({ cards, today: D, rng }).counts.new, 5);
  assert.equal(planSession({ cards, today: D, dayRecord: { a: 20, n: 8, by: { whales: { n: 8 } } }, rng }).counts.new, 2);
  const capped = planSession({ cards, today: D, dayRecord: { a: 20, n: 10, by: { whales: { n: 10 } } }, rng });
  assert.deepEqual([capped.counts.new, capped.counts.filler], [0, 10]);
  // the limit is per module: ten new whale cards today do not block the nouns
  const mixed = [...cards, ...deck({ fresh: 10, module: 'nouns', topic: 'gender' })];
  const r2 = planSession({ cards: mixed, today: D, dayRecord: { a: 20, n: 10, by: { whales: { n: 10 } } }, rng });
  assert.equal(r2.counts.new, 5);
  assert.ok(r2.cards.filter(c => c.reason === 'new').every(c => c.module === 'nouns'));
  const goal = planSession({ cards, today: D, dayRecord: { a: 50, n: 0 }, rng });
  assert.equal(goal.goalReached, true);
  assert.deepEqual([goal.counts.new, goal.counts.filler], [0, 10]);
});

test('a round is never short while cards exist: a new profile gets a full round of new cards (old trainer)', () => {
  assert.equal(planSession({ cards: deck({ fresh: 20 }), today: D, rng }).counts.new, 10);
  const few = planSession({ cards: [...deck({ fresh: 20 }), ...deck({ review: 3 })], today: D, rng });
  assert.deepEqual([few.counts.new, few.counts.filler], [7, 3]);
  // even after the daily limit or the goal, when nothing else exists
  assert.equal(planSession({ cards: deck({ fresh: 20 }), today: D, dayRecord: { a: 60, n: 10, by: { whales: { n: 10 } } }, rng }).counts.new, 10);
  assert.equal(planSession({ cards: deck({ fresh: 4 }), today: D, rng }).cards.length, 4);
  assert.equal(planSession({ cards: [], today: D, rng }).cards.length, 0);
});

test('new cards take turns between modules, each module in its own order', () => {
  const whales = deck({ fresh: 10, module: 'whales' });
  const nouns = deck({ fresh: 10, module: 'nouns', topic: 'gender' }).map((c, i) => ({ ...c, newPriority: i }));
  const r = planSession({ cards: [...whales, ...nouns, ...deck({ review: 10, module: 'old' })], today: D, rng });
  const fresh = r.cards.filter(c => c.reason === 'new');
  assert.equal(fresh.length, 5);
  assert.ok(fresh.filter(c => c.module === 'whales').length >= 2 && fresh.filter(c => c.module === 'nouns').length >= 2);
  assert.deepEqual(fresh.filter(c => c.module === 'nouns').map(c => c.newPriority).sort(), [0, 1, 2].slice(0, fresh.filter(c => c.module === 'nouns').length));
});

test('free practice (the child picks a topic) as the old quiz: due, then every unseen card, then longest unseen; no limits', () => {
  // first round of a 13-question topic: 10 questions, not 5
  assert.equal(planSession({ cards: deck({ fresh: 13 }), today: D, rng, free: true }).counts.new, 10);
  // the evening before a test: 2 known, 11 unseen, daily limit used up, goal reached → still a round of unseen cards
  const late = planSession({ cards: [...deck({ review: 2 }), ...deck({ fresh: 11 })], today: D, dayRecord: { a: 70, n: 10, by: { whales: { n: 10 } } }, rng, free: true });
  assert.deepEqual([late.counts.new, late.counts.filler], [10, 0]);
  // due first, then unseen, then the rest by earliest due date
  const cards = [...deck({ due: 3 }), ...deck({ fresh: 4 }), card('r1', 'whales', 't', rec(5, '2026-11-20')), card('r2', 'whales', 't', rec(1, '2026-10-25')), card('r3', 'whales', 't', rec(3, '2026-10-21')), card('r4', 'whales', 't', rec(0, '2026-12-01'))];
  const r = planSession({ cards, today: D, rng, free: true });
  assert.deepEqual([r.counts.due, r.counts.new, r.counts.filler], [3, 4, 3]);
  assert.deepEqual(r.cards.filter(c => c.reason === 'filler').map(c => c.id).sort(), ['r1', 'r2', 'r3']);
  // a backlog above the throttle does not block unseen cards here
  assert.equal(planSession({ cards: [...deck({ due: 4 }), ...deck({ fresh: 9 })], today: D, cfg: config({ throttleDue: 2 }), rng, free: true }).counts.new, 6);
});

test('free practice before a test: cards that come back in a day or two do not stand in front of unseen cards', () => {
  const plan = { tests: { germany: '2026-10-21' } };                       // the test is in 3 days
  const soon = Array.from({ length: 10 }, (_, i) => card(`g-soon${i}`, 'germany', 'karte', rec(1 + (i % 2), i % 2 ? '2026-10-20' : '2026-10-19')));
  const fresh = Array.from({ length: 19 }, (_, i) => card(`g-new${i}`, 'germany', 'karte', undefined));
  const today2 = [card('g-due0', 'germany', 'karte', rec(0, D)), card('g-due1', 'germany', 'karte', rec(1, '2026-10-17'))];
  // the child's own round: the two cards due today, then eight she has never seen
  const own = planSession({ cards: [...soon, ...fresh, ...today2], today: D, plan, rng, free: true });
  assert.deepEqual([own.counts['test-prep'], own.counts.new, own.counts.filler, own.counts.dueTotal], [2, 8, 0, 2]);
  assert.deepEqual(own.cards.filter(c => c.reason === 'test-prep').map(c => c.id).sort(), ['g-due0', 'g-due1']);
  // round after round every unseen card comes up: 19 unseen → two rounds, not five
  const recs = new Map([...soon, ...fresh].map(c => [c.id, c.rec]));
  const seenAfter = n => { for (let i = 0; i < n; i++) for (const c of planSession({ cards: [...recs].map(([id, r]) => card(id, 'germany', 'karte', r)), today: D, plan, rng, free: true }).cards) recs.set(c.id, c.rec || rec(1, '2026-10-19')); return [...recs.values()].filter(Boolean).length; };
  assert.equal(seenAfter(2), 29);
  // when nothing is unseen any more, the cards that come back soonest fill the round
  const known = planSession({ cards: [...soon, card('g-far', 'germany', 'karte', rec(4, '2026-11-20'))], today: D, plan, rng, free: true });
  assert.deepEqual([known.counts.filler, known.cards.some(c => c.id === 'g-far')], [10, false]);
  // the daily round keeps pulling the test's cards forward
  const daily = planSession({ cards: [...soon, ...fresh], today: D, plan, rng });
  assert.ok(daily.counts['test-prep'] >= 1 && daily.counts.dueTotal === 10);
});

test('filler is fair: weakest box first, then earliest due', () => {
  const cards = [card('a', 'm', 't', rec(5, '2026-11-01')), card('b', 'm', 't', rec(2, '2026-11-05')), card('c', 'm', 't', rec(2, '2026-11-02'))];
  const r = planSession({ cards, today: D, cfg: config({ sessionSize: 2 }), rng });
  assert.deepEqual(r.cards.map(c => c.id).sort(), ['b', 'c']);
  assert.ok(r.cards.every(c => c.reason === 'filler'));
});

test('tag caps: at most 4 grammar cards, the rest from other cards', () => {
  const cards = [...deck({ due: 8, module: 'ella', topic: 'akk', tags: ['grammar'] }), ...deck({ due: 8, module: 'ella', topic: 'nouns' })];
  const r = planSession({ cards, today: D, rng });
  assert.equal(r.cards.filter(c => c.tags?.includes('grammar')).length, 4);
  assert.equal(r.cards.length, 10);
});

test('ladders: one new card per item, the highest unlocked level; locked levels stay out', () => {
  const cards = [
    card('BY:pick3', 'states', 'de', undefined, { item: 'BY', level: 0 }),
    card('BY:tap', 'states', 'de', undefined, { item: 'BY', level: 1 }),
    card('BY:type', 'states', 'de', undefined, { item: 'BY', level: 2, unlocked: false }),
    card('HE:pick3', 'states', 'de', undefined, { item: 'HE', level: 0 }),
    card('HE:tap', 'states', 'de', rec(1, '2026-10-10'), { item: 'HE', level: 1 }),
  ];
  const r = planSession({ cards, today: D, rng });
  const ids = r.cards.map(c => c.id);
  assert.ok(ids.includes('HE:tap'));                              // due review
  assert.ok(ids.includes('BY:tap'));                              // highest unlocked new level of BY
  assert.ok(!ids.includes('BY:pick3') && !ids.includes('BY:type'));
  assert.ok(!ids.includes('HE:pick3'), 'an item already in the session gets no second new card');
});

test('test-date mode: that module first, cards due within 3 days pulled forward, more new cards', () => {
  const plan = { tests: { states: '2026-10-25' } };
  assert.deepEqual(testPrepModules(plan, D), { states: 7 });
  assert.deepEqual(testPrepModules({ tests: { states: '2026-11-25', old: '2026-10-01', bad: 'x' } }, D), {});
  const cards = [
    ...deck({ due: 3, module: 'whales' }),
    card('s-soon', 'states', 'de', rec(3, '2026-10-20')),         // due in 2 days → pulled forward
    card('s-later', 'states', 'de', rec(3, '2026-10-23')),        // due in 5 days → not yet
    card('s-due', 'states', 'de', rec(1, '2026-10-17')),
    ...deck({ fresh: 20, module: 'states' }),
  ];
  const r = planSession({ cards, today: D, plan, rng });
  const by = Object.fromEntries(r.cards.map(c => [c.id, c.reason]));
  assert.equal(by['s-soon'], 'test-prep');
  assert.equal(by['s-due'], 'test-prep');
  assert.equal(by['s-later'], undefined);
  // the tested topic leads the round: its 2 reviews and 8 of its new cards (5 reserved, 3 more — the
  // allowance before a test is 10); the other topic's 3 reviews wait for a later round
  assert.equal(r.counts.new, 8);
  assert.equal(r.counts['test-prep'], 2);
  assert.equal(r.counts.due, 0);
  assert.ok(r.cards.every(c => c.module === 'states'));
  assert.equal(r.cards.length, 10);
  assert.deepEqual(r.testPrep, { states: 7 });
  // with nothing due, the doubled new-card limit shows: 10 instead of 5
  const r2 = planSession({ cards: deck({ fresh: 20, module: 'states' }), today: D, plan, rng });
  assert.equal(r2.counts.new, 10);
  const noTest = [...deck({ fresh: 20, module: 'states' }), ...deck({ review: 10 })];
  assert.equal(planSession({ cards: noTest, today: D, plan, rng }).counts.new, 10);
  assert.equal(planSession({ cards: noTest, today: D, rng }).counts.new, 5);
});

test('ladders: the skill cards of one item never meet in a session, due or not', () => {
  const cards = [
    card('BY:pick3', 'states', 'de', rec(1, '2026-10-10'), { item: 'BY', level: 0 }),
    card('BY:tap', 'states', 'de', rec(0, '2026-10-12'), { item: 'BY', level: 1 }),
    card('BY:type', 'states', 'de', rec(2, '2026-10-30'), { item: 'BY', level: 2 }),
    card('HE:pick3', 'states', 'de', rec(1, '2026-10-11'), { item: 'HE', level: 0 }),
  ];
  for (const free of [false, true]) {
    const ids = planSession({ cards, today: D, rng, free }).cards.map(c => c.id);
    assert.equal(ids.filter(id => id.startsWith('BY:')).length, 1, ids.join(' '));
    assert.ok(ids.includes('BY:tap'), 'the weakest due card of the item');
    assert.ok(ids.includes('HE:pick3'));
  }
});

test('interleave avoids three of the same topic in a row when possible', () => {
  const t = (topic, i) => ({ id: `${topic}${i}`, topic });
  const out = interleave([t('a', 1), t('a', 2), t('a', 3), t('b', 1), t('a', 4), t('b', 2)]);
  for (let i = 2; i < out.length; i++) assert.ok(!(out[i].topic === out[i - 1].topic && out[i].topic === out[i - 2].topic), out.map(c => c.id).join(' '));
  assert.deepEqual(interleave([t('a', 1), t('a', 2), t('a', 3)]).map(c => c.id), ['a1', 'a2', 'a3']);
});

test('the session is deterministic for a random source', () => {
  const cards = deck({ due: 6, review: 6, fresh: 6 });
  const a = planSession({ cards, today: D, rng: mulberry32(9) }).cards.map(c => c.id);
  const b = planSession({ cards, today: D, rng: mulberry32(9) }).cards.map(c => c.id);
  assert.deepEqual(a, b);
});

test('rehearse puts a missed card back three cards later, or at the end', () => {
  const q = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  assert.deepEqual(rehearse(q, { id: 'x' }).map(c => c.id), ['a', 'b', 'c', 'x', 'd', 'e']);
  assert.deepEqual(rehearse([{ id: 'a' }], { id: 'x' }).map(c => c.id), ['a', 'x']);
  assert.equal(rehearse(q, { id: 'x' })[3].reason, 'rehearsal');
});

test('day records count answers, first-try rights, new cards, time and sessions, per module too', () => {
  let days = recordAnswer(undefined, D, { first: true, isNew: true, module: 'whales' });
  days = recordAnswer(days, D, { first: false, module: 'nouns' });
  days = recordSession(days, D, 61234.6);
  assert.deepEqual(days, { [D]: { a: 2, c: 1, n: 1, ms: 61235, sess: 1, by: { whales: { a: 1, c: 1, n: 1 }, nouns: { a: 1, c: 0, n: 0 } } } });
  const next = recordAnswer(days, '2026-10-19', { first: true });
  assert.equal(next[D].a, 2);
  assert.equal(next['2026-10-19'].a, 1);
});

test('streak as the old trainer: today counts once practised, one missed day per week is bridged', () => {
  const p = (...ds) => Object.fromEntries(ds.map(d => [d, { a: 3, c: 2 }]));
  assert.equal(streak({}, D), 0);
  assert.equal(streak(p('2026-10-18', '2026-10-17', '2026-10-16'), D), 3);
  assert.equal(streak(p('2026-10-17', '2026-10-16'), D), 2);                 // today not yet practised
  assert.equal(streak(p('2026-10-18', '2026-10-16', '2026-10-15'), D), 3);   // 17th bridged by the shield
  assert.ok(streakWasShielded(p('2026-10-18', '2026-10-16'), D));
  assert.ok(!streakWasShielded(p('2026-10-18', '2026-10-17'), D));
  // two gaps within 7 days: the second one ends the streak
  assert.equal(streak(p('2026-10-18', '2026-10-16', '2026-10-14'), D), 2);
  // gaps 8 days apart are both bridged
  const long = p('2026-10-18', '2026-10-16', '2026-10-15', '2026-10-14', '2026-10-13', '2026-10-12', '2026-10-11', '2026-10-10', '2026-10-08');
  assert.equal(streak(long, D), 9);
  assert.equal(streak({ [D]: { a: 0 } }, D), 0);
});

test('config merges nested defaults', () => {
  const c = config({ sessionSize: 12, maxPerTag: { map: 6 }, testPrep: { days: 5 } });
  assert.equal(c.sessionSize, 12);
  assert.deepEqual(c.maxPerTag, { grammar: 4, map: 6 });
  assert.deepEqual(c.testPrep, { days: 5, pullForward: 3, newFactor: 2 });
  assert.equal(DEFAULTS.dayGoal, 50);
});

test('a test date is set, changed and cleared in the child\'s plan; the newer change wins between devices', () => {
  const a = withTestDate(null, 'germany', '2026-12-09', 1000);
  assert.deepEqual(a, { tests: { germany: '2026-12-09' }, updatedAt: 1000 });
  assert.deepEqual(testPrepModules(a, '2026-12-05'), { germany: 4 });
  assert.deepEqual(testPrepModules(a, '2026-12-10'), {}, 'after the day the module is ordinary again');
  // a second module, then a change, then cleared — other fields of the plan are kept
  const b = withTestDate({ ...a, focus: ['whales'] }, 'whales', '2026-12-18', 2000);
  assert.deepEqual(b, { tests: { germany: '2026-12-09', whales: '2026-12-18' }, focus: ['whales'], updatedAt: 2000 });
  assert.deepEqual(withTestDate(b, 'germany', '', 3000).tests, { whales: '2026-12-18' });
  assert.deepEqual(withTestDate(b, 'germany', null, 3000).tests, { whales: '2026-12-18' });
  // nonsense leaves the plan as it was; the input is never changed in place
  assert.equal(withTestDate(b, 'germany', '9.12.2026', 4000), b);
  assert.equal(withTestDate(b, '', '2026-12-09', 4000), b);
  assert.deepEqual(a, { tests: { germany: '2026-12-09' }, updatedAt: 1000 });
});

test('before a test a pile of reviews from other topics does not keep the tested topic out', () => {
  const D0 = '2026-12-05';
  const dueCards = (m, n) => Array.from({ length: n }, (_, i) => ({ id: `${m}${i}`, module: m, topic: 't' + (i % 5), rec: { b: 2, due: '2026-11-20', s: 2, r: 2, w: 0, k: 2 } }));
  const fresh = (m, n) => Array.from({ length: n }, (_, i) => ({ id: `${m}${i}`, module: m, topic: 't' + (i % 12), rec: undefined }));
  const plan = { tests: { germany: '2026-12-09' } };
  const count = r => { const by = {}; for (const c of r.cards) by[`${c.module}/${c.reason}`] = (by[`${c.module}/${c.reason}`] || 0) + 1; return by; };
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // a child back after weeks: 338 cards due elsewhere, the tested topic all new → the round is that topic
  const back = [...dueCards('whales', 92), ...dueCards('nouns', 246), ...fresh('germany', 254)];
  assert.deepEqual(count(planSession({ cards: back, today: D0, plan, rng: rnd })), { 'germany/new': 10 });
  // without a test date the old rule stands: a big pile, no new cards
  assert.deepEqual(Object.keys(count(planSession({ cards: back, today: D0, rng: rnd }))).some(k => k.endsWith('/new')), false);
  // the pile does not open the door for OTHER topics' new cards
  const other = [...back, ...fresh('book', 30)];
  assert.equal(planSession({ cards: other, today: D0, plan, rng: rnd }).cards.filter(c => c.module === 'book').length, 0);

  // next day: some of the topic are due → its reviews and its new cards share the round, the others' reviews wait
  const some = [...dueCards('whales', 92), ...Array.from({ length: 4 }, (_, i) => ({ id: `germany${i}`, module: 'germany', topic: 't0', rec: { b: 1, due: '2026-12-06', s: 1, r: 1, w: 0, k: 1 } })), ...fresh('germany', 254).slice(4)];
  assert.deepEqual(count(planSession({ cards: some, today: '2026-12-06', plan, rng: rnd })), { 'germany/new': 6, 'germany/test-prep': 4 });

  // the day's limit for new cards of that topic still holds (20 before a test); then the reviews come back
  const dayRecord = { a: 30, c: 25, n: 20, by: { germany: { a: 30, c: 25, n: 20 } } };
  const lim = count(planSession({ cards: back, today: D0, plan, dayRecord, rng: rnd }));
  assert.equal(lim['germany/new'], undefined);
  assert.equal((lim['whales/due'] || 0) + (lim['nouns/due'] || 0), 10);
  // after the day's goal no new cards at all, test or not
  assert.equal(planSession({ cards: back, today: D0, plan, dayRecord: { a: 50, c: 40, n: 5 }, rng: rnd }).cards.some(c => c.reason === 'new'), false);
  // after the test day the topic is ordinary again: the pile rule is back
  assert.equal(planSession({ cards: back, today: '2026-12-10', plan, rng: rnd }).cards.some(c => c.reason === 'new'), false);
});


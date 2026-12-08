// Converting units (app/engines/convert/logic.js): numbers the German way, the questions of
// a level, the place-value table, a round, what is kept — and the module file the app ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  config, levelFor, fmt, parseNumber, toBase, makeQuestion, groupOf, plainQuestion, trapQuestion, shareKinds, pickRound,
  expected, check, fromText, solvedText, placeTable, createRound, roundEntry, addRound, roundsOf, byDay,
  KINDS, GROUPS, FORMS, DEFAULTS, MAX_ANSWER_MS, ROUNDS_KEPT,
} from '../app/engines/convert/logic.js';
import { REGISTRY, createStore, memoryBackend, keys as K } from '../app/core/storage.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const FILE = JSON.parse(readFileSync(new URL('../content/laengen/module.json', import.meta.url), 'utf8'));
const cfg = config(FILE);
const [m, dm, cm, mm] = ['m', 'dm', 'cm', 'mm'].map(cfg.unit);

test('the module file of the app is a valid convert module: m, dm, cm, mm; three levels, a child starts at the first; rounds of ten', () => {
  assert.equal(FILE.engine, 'convert');
  assert.deepEqual(cfg.units.map(u => [u.id, u.base]), [['m', 1000], ['dm', 100], ['cm', 10], ['mm', 1]]);
  assert.deepEqual(cfg.levels.map(l => [l.id, l.comma, l.traps, l.pairs.length]), [[1, false, 0, 3], [2, true, 0, 6], [3, true, 6, 6]]);
  // the first level stays with neighbours: every pair is one step of ten
  for (const [B, S] of cfg.level(1).pairs) assert.equal(B.base / S.base, 10);
  assert.deepEqual([cfg.size, cfg.weights, cfg.startLevel], [10, { single: 6, join: 2, split: 2 }, 1]);
  assert.deepEqual(DEFAULTS, { size: 10, single: 6, join: 2, split: 2 });
  assert.doesNotMatch(JSON.stringify(FILE), /"km"/, 'km comes later, by data');
  const index = JSON.parse(readFileSync(new URL('../content/index.json', import.meta.url), 'utf8'));
  assert.ok(index.modules.some(x => x.id === 'laengen' && x.kind === 'convert'), 'listed in content/index.json');
});

test('a module with km works by data alone', () => {
  const c = config({ ...FILE, units: [...FILE.units.map(u => ({ ...u })), { id: 'km', base: 1000000 }], levels: [{ id: 1, name: { de: 'Weit' }, pairs: [['km', 'm']], comma: true }] });
  const q = makeQuestion('down', c.unit('km'), c.unit('m'), 3250);
  assert.equal(solvedText(q, c), '3,25 km = 3250 m');
  assert.deepEqual(placeTable(q, c).map(x => x.unit), ['km', '', '', 'm', 'dm', 'cm', 'mm']);
});

test('data that cannot work is refused, with a sentence that says what is wrong', () => {
  const bad = (change, re) => assert.throws(() => config({ ...FILE, ...change }), re);
  bad({ units: [{ id: 'm', base: 1 }] }, /at least two units/);
  bad({ units: [{ id: 'm', base: 1000 }, { id: 'cm', base: 15 }] }, /"base" must be 1, 10, 100/);
  bad({ units: [{ id: 'm', base: 100 }, { id: 'cm', base: 10 }] }, /smallest unit has "base": 1/);
  bad({ units: [{ id: 'm', base: 10 }, { id: 'm', base: 1 }] }, /its own "id"/);
  bad({ levels: [] }, /at least one level/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['cm', 'm']] }] }, /bigger unit first/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'km']] }] }, /two of the module's units/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm']], traps: 3 }] }, /zero traps need numbers with a comma/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm']], comma: true, traps: 11 }] }, /"traps" must be a whole number from 0 to round\.size/);
  bad({ levels: [{ id: 1, name: {}, pairs: [['m', 'cm']] }] }, /needs a name/);
  bad({ startLevel: 9 }, /"startLevel" must be the id of a level/);
  bad({ round: { size: 0 } }, /round\.size/);
  bad({ round: { single: 0, join: 0, split: 0 } }, /at least one kind/);
});

test('the level of a child: what a parent chose for this module; else — or when that level is gone — the start level', () => {
  assert.equal(levelFor(cfg, null, 'laengen').id, 1);
  assert.equal(levelFor(cfg, { updatedAt: 1, level: { laengen: 3 } }, 'laengen').id, 3);
  assert.equal(levelFor(cfg, { updatedAt: 1, level: { other: 3 } }, 'laengen').id, 1);
  assert.equal(levelFor(cfg, { updatedAt: 1, level: { laengen: 7 } }, 'laengen').id, 1);
  assert.equal(levelFor(cfg, { updatedAt: 1, level: 'x' }, 'laengen').id, 1);
});

test('numbers the German way: a comma, no zeros at the end; a typed point is read as a comma; "4,5" and "4,50" are the same', () => {
  assert.deepEqual([fmt(3720, m), fmt(3000, m), fmt(3050, m), fmt(700, m), fmt(8, cm), fmt(60, cm), fmt(1008, mm), fmt(5, m)], ['3,72', '3', '3,05', '0,7', '0,8', '6', '1008', '0,005']);
  assert.deepEqual(parseNumber('3,72'), { int: 372, scale: 100 });
  assert.deepEqual(parseNumber('3.72'), { int: 372, scale: 100 });
  assert.deepEqual(parseNumber(' 45 '), { int: 45, scale: 1 });
  assert.deepEqual(parseNumber(',5'), { int: 5, scale: 10 });
  assert.deepEqual(parseNumber('5,'), { int: 5, scale: 1 });
  for (const junk of ['', ',', '3,7,2', '3 72', 'abc', '-3', '1e3', null, undefined, '1234567890123']) assert.equal(parseNumber(junk), null, String(junk));
  assert.equal(toBase('4,5', m), 4500);
  assert.equal(toBase('4,50', m), 4500);
  assert.equal(toBase('4.500', m), 4500);
  assert.equal(toBase('04,5', m), 4500);
  assert.equal(toBase('0,7', cm), 7);
  assert.equal(toBase('0,75', cm), null, 'finer than a millimetre is no length here');
  assert.equal(toBase('x', m), null);
  // what is written is read back as the same length
  for (const u of cfg.units) for (const base of [1, 7, 60, 305, 1008, 3720, 12000]) assert.equal(toBase(fmt(base, u), u), base);
});

test('the six ways a question is put, and its answer', () => {
  const solved = form => solvedText(makeQuestion(form, m, cm, 372), cfg);
  assert.deepEqual(Object.keys(FORMS).map(solved), [
    '3,72 m = 372 cm', '372 cm = 3,72 m', '3 m 72 cm = 372 cm', '3 m 72 cm = 3,72 m', '372 cm = 3 m 72 cm', '3,72 m = 3 m 72 cm',
  ]);
  const q = makeQuestion('splitS', m, cm, 372);
  assert.deepEqual([q.id, q.kind, q.trap, q.base, q.pair, q.to], ['splitS:m>cm:3720', 'split', false, 3720, ['m', 'cm'], ['m', 'cm']]);
  assert.equal(fromText(makeQuestion('joinS', m, cm, 405)), '4 m 5 cm');
  assert.deepEqual(expected(makeQuestion('joinS', m, cm, 405), cfg), ['405']);
  assert.equal(groupOf(q), 'split');
  assert.equal(groupOf(makeQuestion('down', m, cm, 305, true)), 'trap');
  assert.deepEqual(GROUPS, [...KINDS, 'trap']);
});

test('right or not: one field takes the same length however it is written; two fields take whole numbers, the smaller unit below one of the bigger', () => {
  const down = makeQuestion('down', m, cm, 450);       // 4,5 m = ? cm
  for (const v of ['450', '450,0', '0450']) assert.equal(check(down, [v], cfg), true, v);
  for (const v of ['45', '4500', '4,5', '', ',', 'x']) assert.equal(check(down, [v], cfg), false, v);
  const up = makeQuestion('up', m, cm, 450);            // 450 cm = ? m
  for (const v of ['4,5', '4,50', '4.5', '4,500']) assert.equal(check(up, [v], cfg), true, v);
  for (const v of ['45', '0,45', '4,05', '4,5001']) assert.equal(check(up, [v], cfg), false, v);
  const split = makeQuestion('splitS', m, cm, 372);     // 372 cm = ? m ? cm
  assert.equal(check(split, ['3', '72'], cfg), true);
  for (const v of [['2', '172'], ['0', '372'], ['3', '720'], ['3,0', '72'], ['3', ''], ['72', '3'], ['3']]) assert.equal(check(split, v, cfg), false, v.join(' | '));
  assert.equal(check(makeQuestion('splitS', m, cm, 405), ['4', '5'], cfg), true);
  assert.equal(check(makeQuestion('splitS', m, cm, 405), ['4', '05'], cfg), true, 'a zero in front does not make it wrong');
  assert.equal(check(split, null, cfg), false);
});

test('the questions of every level: the right answer is taken; level 1 has whole numbers and neighbours only; a comma only where the level allows it', () => {
  for (const level of cfg.levels) {
    const rng = mulberry32(100 + level.id);
    const pairs = new Set(level.pairs.map(([B, S]) => `${B.id}>${S.id}`));
    const seen = { single: 0, join: 0, split: 0 };
    for (let i = 0; i < 900; i++) {
      const kind = KINDS[i % 3];
      const q = plainQuestion(level, kind, rng);
      seen[q.kind]++;
      assert.equal(q.kind, kind);
      assert.equal(q.trap, false);
      assert.ok(pairs.has(q.pair.join('>')), `${level.id}: ${q.id}`);
      const e = expected(q, cfg);
      assert.equal(check(q, e, cfg), true, solvedText(q, cfg));
      assert.equal(q.from.reduce((s, p) => s + toBase(p.n, cfg.unit(p.unit)), 0), q.base, `the text says the length: ${q.id}`);
      assert.ok(q.base > 0 && e.every(x => /^\d+(,\d*[1-9])?$/.test(x)), solvedText(q, cfg));
      const text = solvedText(q, cfg);
      if (!level.comma) assert.doesNotMatch(text, /,/, text);
      // a wrong number of the same digits is not taken
      if (q.to.length === 1) assert.equal(check(q, [`${e[0].replace(',', '')}0`], cfg), false, text);
    }
    assert.deepEqual(seen, { single: 300, join: 300, split: 300 });
  }
});

test('zero traps: a zero after the comma, nothing in front of it, or zeros to drop or add — every one has a zero and a right answer', () => {
  const level = cfg.level(3);
  const rng = mulberry32(7);
  const forms = new Set();
  let inner = 0, lead = 0;
  for (let i = 0; i < 1200; i++) {
    const q = trapQuestion(level, rng);
    const text = solvedText(q, cfg);
    assert.equal(q.trap, true);
    assert.equal(groupOf(q), 'trap');
    assert.equal(check(q, expected(q, cfg), cfg), true, text);
    assert.match(text, /0/, text);
    forms.add(q.form);
    if (/,0\d/.test(text) || / 0?\d (cm|mm|dm) = /.test(text)) inner++;
    if (/(^| )0,/.test(text)) lead++;
  }
  assert.ok(inner > 150 && lead > 150, `${inner} inner, ${lead} lead`);
  for (const f of ['down', 'up', 'joinS', 'joinB', 'splitS']) assert.ok(forms.has(f), f);
  // a level whose pairs are all one step of ten has no place for a zero after the comma: its traps are the other two
  const near = config({ ...FILE, levels: [{ id: 1, name: { de: 'Nah' }, pairs: [['m', 'dm'], ['cm', 'mm']], comma: true, traps: 3 }] }).level(1);
  for (let i = 0; i < 200; i++) { const q = trapQuestion(near, rng); assert.equal(check(q, expected(q, cfg), cfg), true); assert.equal(q.kind, 'single'); }
});

test('a round: ten questions, none twice; levels 1 and 2 are six, two and two of the kinds; level 3 is six zero traps and four others', () => {
  assert.deepEqual(shareKinds(10, cfg.weights), { single: 6, join: 2, split: 2 });
  assert.deepEqual(shareKinds(4, cfg.weights), { single: 2, join: 1, split: 1 });
  assert.deepEqual(shareKinds(5, { single: 1, join: 0, split: 0 }), { single: 5, join: 0, split: 0 });
  for (const level of cfg.levels) {
    for (let seed = 1; seed <= 60; seed++) {
      const round = pickRound(cfg, level, mulberry32(seed * 31 + level.id));
      assert.equal(round.length, 10);
      assert.equal(new Set(round.map(q => q.id)).size, 10, `level ${level.id}, seed ${seed}: a question twice`);
      const groups = Object.fromEntries(GROUPS.map(g => [g, round.filter(q => groupOf(q) === g).length]));
      assert.deepEqual(groups, level.id === 3 ? { single: 2, join: 1, split: 1, trap: 6 } : { single: 6, join: 2, split: 2, trap: 0 });
    }
  }
  // not always in the same order
  const orders = new Set(Array.from({ length: 20 }, (_, i) => pickRound(cfg, cfg.level(1), mulberry32(i + 1)).map(q => q.kind).join('')));
  assert.ok(orders.size > 10);
});

test('the place-value table: every digit in its place, the comma after the unit asked for, the places of the answer marked', () => {
  const row = q => placeTable(q, cfg).map(c => `${c.digit}${c.comma ? ',' : ''}${c.cut ? '|' : ''}`);
  const marks = (q, key) => placeTable(q, cfg).filter(c => c[key]).map(c => c.unit);
  assert.deepEqual(placeTable(makeQuestion('down', m, cm, 372), cfg).map(c => c.unit), ['m', 'dm', 'cm', 'mm']);

  const a = makeQuestion('up', m, cm, 305);                // 305 cm = 3,05 m
  assert.deepEqual(row(a), ['3,', '0', '5', '']);
  assert.deepEqual([marks(a, 'from'), marks(a, 'to'), marks(a, 'ans')], [['cm'], ['m'], ['m', 'dm', 'cm']]);

  const b = makeQuestion('down', m, cm, 305);              // 3,05 m = 305 cm: read up to cm, no comma
  assert.deepEqual(row(b), ['3', '0', '5', '']);
  assert.deepEqual(marks(b, 'ans'), ['m', 'dm', 'cm']);

  const c = makeQuestion('up', cm, mm, 8);                 // 8 mm = 0,8 cm: the zero in front is there to see
  assert.deepEqual(row(c), ['', '', '0,', '8']);
  assert.deepEqual(marks(c, 'ans'), ['cm', 'mm']);

  const d = makeQuestion('up', cm, mm, 60);                // 60 mm = 6 cm: the zero at the end is not part of the answer
  assert.deepEqual(row(d), ['', '', '6', '0']);
  assert.deepEqual(marks(d, 'ans'), ['cm']);

  const e = makeQuestion('down', m, dm, 5);                // 0,5 m = 5 dm
  assert.deepEqual(row(e), ['0', '5', '', '']);
  assert.deepEqual(marks(e, 'ans'), ['m', 'dm']);

  const f = makeQuestion('splitS', m, mm, 1075);           // 1075 mm = 1 m 75 mm: the line after m parts the two numbers
  assert.deepEqual(row(f), ['1|', '0', '7', '5']);
  assert.deepEqual([marks(f, 'to'), marks(f, 'ans')], [['m', 'mm'], ['m', 'dm', 'cm', 'mm']]);

  const g = makeQuestion('splitS', dm, cm, 89);            // 89 cm = 8 dm 9 cm
  assert.deepEqual(row(g), ['', '8|', '9', '']);

  const h = makeQuestion('up', m, dm, 120);                // 120 dm = 12 m: what is more than nine stays in the biggest place
  assert.deepEqual(row(h), ['12', '0', '', '']);
  assert.deepEqual(marks(h, 'ans'), ['m']);

  const i = makeQuestion('joinS', m, cm, 405);             // 4 m 5 cm = 405 cm
  assert.deepEqual(row(i), ['4', '0', '5', '']);
  assert.deepEqual(marks(i, 'from'), ['m', 'cm']);

  // whatever the question: the marked places, read with the comma, are the answer
  const rng = mulberry32(5);
  for (let n = 0; n < 600; n++) {
    const q = n % 2 ? trapQuestion(cfg.level(3), rng) : plainQuestion(cfg.level(2), KINDS[n % 3], rng);
    const t = placeTable(q, cfg);
    if (q.to.length === 1) {
      const read = t.filter(x => x.ans).map(x => x.digit + (x.comma ? ',' : '')).join('');
      assert.equal(toBase(read, cfg.unit(q.to[0])), q.base, `${solvedText(q, cfg)} — read "${read}"`);
    } else {
      const at = t.findIndex(x => x.cut);
      const [big, small] = [t.slice(0, at + 1), t.slice(at + 1)].map(part => part.filter(x => x.ans).map(x => x.digit).join(''));
      assert.deepEqual([String(Number(big)), String(Number(small))], expected(q, cfg), solvedText(q, cfg));
    }
  }
});

test('a round end to end: a miss keeps the question until it is right and brings it back once at the end; counted is the first try', () => {
  const questions = [makeQuestion('down', m, cm, 372), makeQuestion('up', m, cm, 305, true), makeQuestion('splitS', m, cm, 262)];
  const round = createRound({ questions, cfg });
  assert.deepEqual(round.position, { at: 1, of: 3, first: 3 });
  assert.throws(() => round.answer(['372'], 0), /not shown/);
  round.show(0);
  assert.deepEqual(round.answer(['37,2'], 1000), { ok: false, tries: 1, expected: ['372'] });
  assert.equal(round.current().id, questions[0].id, 'the same question stays');
  assert.throws(() => round.next(), /answer first/);
  assert.deepEqual(round.answer(['3720'], 2000), { ok: false, tries: 2, expected: ['372'] });
  assert.equal(round.answer(['372'], 3000).ok, true);
  assert.throws(() => round.answer(['372'], 3100), /answered/);
  assert.deepEqual(round.position, { at: 1, of: 4, first: 3 }, 'the missed question was added to the end');
  assert.equal(round.next(), true);

  round.show(3000);
  assert.equal(round.answer(['3.05'], 5000).ok, true);
  assert.equal(round.next(), true);
  round.show(5000);
  assert.equal(round.answer(['2', '62'], 6500).ok, true);
  assert.equal(round.next(), true);

  // the comeback: the same question, marked; a miss here does not bring it back again
  assert.deepEqual([round.current().id, round.current().retry], [questions[0].id, true]);
  assert.deepEqual(round.position, { at: 4, of: 4, first: 3 });
  round.show(6500);
  assert.equal(round.answer(['3,72'], 7000).ok, false);
  assert.equal(round.answer(['372'], 7500).ok, true);
  assert.equal(round.done, false);
  assert.equal(round.next(), false);
  assert.equal(round.done, true);
  assert.equal(round.current(), null);
  assert.throws(() => round.answer(['1'], 8000), /round is over/);
  assert.deepEqual(round.result(), { n: 3, first: 2, ms: 7500, groups: { single: [0, 1], trap: [1, 1], split: [1, 1] } });
});

test('a round with no miss has no comeback; an answer never counts for more than two minutes', () => {
  const questions = pickRound(cfg, cfg.level(3), mulberry32(3));
  const round = createRound({ questions, cfg });
  let now = 0, more = true, asked = 0;
  while (more) {
    round.show(now);
    now += asked === 0 ? 30 * 60 * 1000 : 2000;   // she was called away at the first question
    assert.equal(round.answer(expected(round.current(), cfg), now).ok, true);
    asked++;
    more = round.next();
  }
  assert.equal(asked, 10);
  const r = round.result();
  assert.deepEqual([r.n, r.first, r.ms], [10, 10, MAX_ANSWER_MS + 9 * 2000]);
  assert.deepEqual(r.groups, { trap: [6, 6], single: [2, 2], join: [1, 1], split: [1, 1] });
});

test('what is kept: a round with its module, level and kinds; the newest 300; for the parents by day and level', () => {
  const result = { n: 10, first: 8, ms: 61200, groups: { single: [2, 2], join: [1, 1], split: [0, 1], trap: [5, 6] } };
  const entry = roundEntry(result, { ts: 1000, day: '2026-12-08', mod: 'laengen', lv: 3 });
  assert.deepEqual(entry, { ts: 1000, day: '2026-12-08', mod: 'laengen', lv: 3, n: 10, first: 8, ms: 61200, g: result.groups });
  let rounds = addRound(null, entry);
  rounds = addRound(rounds, { ...entry });                       // the same moment on another device: both stay
  assert.equal(Object.keys(rounds).length, 2);
  rounds = addRound(rounds, roundEntry({ n: 10, first: 10, ms: 40000, groups: { single: [6, 6], join: [2, 2], split: [2, 2] } }, { ts: 2000, day: '2026-12-08', mod: 'laengen', lv: 2 }));
  rounds = addRound(rounds, roundEntry({ n: 10, first: 9, ms: 50000, groups: { single: [5, 6], join: [2, 2], split: [2, 2] } }, { ts: 3000, day: '2026-12-09', mod: 'laengen', lv: 2 }));
  rounds = addRound(rounds, roundEntry({ n: 10, first: 1, ms: 1000, groups: {} }, { ts: 4000, day: '2026-12-09', mod: 'gewichte', lv: 1 }));
  rounds.junk = 'x'; rounds.empty = { ts: 1, day: '2026-12-01', mod: 'laengen', n: 0 };
  assert.deepEqual(roundsOf(rounds, 'laengen').map(r => r.ts), [3000, 2000, 1000, 1000]);
  assert.deepEqual(roundsOf(rounds, 'gewichte').map(r => r.ts), [4000]);
  assert.deepEqual(byDay(rounds, 'laengen'), [
    { day: '2026-12-09', lv: 2, rounds: 1, n: 10, first: 9, ms: 50000, g: { single: [5, 6], join: [2, 2], split: [2, 2] } },
    { day: '2026-12-08', lv: 2, rounds: 1, n: 10, first: 10, ms: 40000, g: { single: [6, 6], join: [2, 2], split: [2, 2] } },
    { day: '2026-12-08', lv: 3, rounds: 2, n: 20, first: 16, ms: 122400, g: { single: [4, 4], join: [2, 2], split: [0, 2], trap: [10, 12] } },
  ]);
  assert.deepEqual(byDay(null, 'laengen'), []);

  let many = {};
  for (let i = 0; i < ROUNDS_KEPT + 25; i++) many = addRound(many, { ...entry, ts: 5000 + i });
  assert.equal(Object.keys(many).length, ROUNDS_KEPT);
  assert.equal(Math.min(...Object.values(many).map(r => r.ts)), 5025, 'the oldest made room');
});

test('the two keys of the convert modules are registered per child and synced; they are nobody else\'s', () => {
  const byId = Object.fromEntries(REGISTRY.map(e => [e.id, e]));
  assert.deepEqual([byId.convRounds.build('P'), byId.convSet.build('P')], ['conv_rounds_P', 'conv_set_P']);
  assert.deepEqual([byId.convRounds.sync, byId.convSet.sync], ['deepUnion', 'newest']);
  for (const id of ['convRounds', 'convSet']) assert.equal(byId[id].scope, 'profile');
  for (const e of REGISTRY) {
    const sample = e.build('P');
    const hits = REGISTRY.filter(x => x.re.test(sample)).map(x => x.id);
    if (e.id.startsWith('conv')) assert.deepEqual(hits, [e.id]);
    else assert.ok(!hits.some(h => h.startsWith('conv')), `${e.id} → ${hits}`);
  }
  const dirty = [];
  const store = createStore({ backend: memoryBackend(), onDirty: k => dirty.push(k) });
  store.set(K.convRounds('P'), {}); store.set(K.convSet('P'), { updatedAt: 1, level: { laengen: 2 } });
  assert.deepEqual(dirty, ['conv_rounds_P', 'conv_set_P']);
});

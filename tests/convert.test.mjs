// Converting units (app/engines/convert/logic.js): numbers the German way, the questions of
// a level, the place-value table, a round, what is kept — and the module file the app ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  config, levelFor, fmt, parseNumber, toBase, makeQuestion, groupOf, plainQuestion, trapQuestion, shareKinds, pickRound,
  expected, check, fromText, solvedText, placeTable, createRound, roundEntry, addRound, roundsOf, byDay,
  compareQuestion, composition, pickExtra, sameUnit, isDirect, withSetting, fullRounds, goodInARow, levelAfter, bestTime, weakGroups, clock,
  KINDS, GROUPS, FORMS, DEFAULTS, MAX_ANSWER_MS, ROUNDS_KEPT, SIGNS, EXTRA_SIZE, LEVEL_UP,
} from '../app/engines/convert/logic.js';
import { REGISTRY, createStore, memoryBackend, keys as K } from '../app/core/storage.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const FILE = JSON.parse(readFileSync(new URL('../content/laengen/module.json', import.meta.url), 'utf8'));
const cfg = config(FILE);
const [km, m, dm, cm, mm] = ['km', 'm', 'dm', 'cm', 'mm'].map(cfg.unit);

test('the module file of the app is a valid convert module: km, m, dm, cm, mm; three levels and a mixed one, a child starts at the first; rounds of ten', () => {
  assert.equal(FILE.engine, 'convert');
  assert.deepEqual(cfg.units.map(u => [u.id, u.base]), [['km', 1000000], ['m', 1000], ['dm', 100], ['cm', 10], ['mm', 1]]);
  assert.deepEqual(cfg.levels.map(l => [l.id, l.comma, l.traps, l.pairs.length]), [[1, false, 0, 5], [2, true, 0, 8], [3, true, 6, 8], [4, true, 3, 7]]);
  // km goes with m only, in every level, and is drawn twice as often as another pair: about a quarter of the questions
  for (const l of cfg.levels) {
    const withKm = l.pairs.filter(([B, S]) => B.id === 'km' || S.id === 'km');
    assert.ok(withKm.length > 0 && withKm.every(([B, S]) => B.id === 'km' && S.id === 'm'), `level ${l.id}`);
    if (!l.parts) assert.equal(withKm.length, 2);
  }
  // two place-value tables: m to mm, and km to m
  assert.deepEqual([cfg.tableFor(1000, 10), cfg.tableFor(1000, 1), cfg.tableFor(100, 1), cfg.tableFor(1000000, 1000), cfg.tableFor(1000000, 1)].map(t => t.map(u => u.id).join('–')), ['m–mm', 'm–mm', 'm–mm', 'km–m', 'km–mm']);
  // the last level takes its questions from the three before it
  assert.deepEqual(cfg.levels.map(l => l.parts && l.parts.map(x => x.id)), [null, null, null, [1, 2, 3]]);
  assert.deepEqual([1, 2, 3, 4].map(id => cfg.next(cfg.level(id))?.id ?? null), [2, 3, 4, null]);
  assert.equal(cfg.compare, 2);
  // the first level stays with neighbours: every pair is one step of ten — and km with m, the next unit she knows
  for (const [B, S] of cfg.level(1).pairs) assert.ok(B.base / S.base === 10 || (B.id === 'km' && S.id === 'm'));
  assert.deepEqual([cfg.size, cfg.weights, cfg.startLevel], [10, { single: 6, join: 2, split: 2 }, 1]);
  assert.deepEqual(DEFAULTS, { size: 10, single: 6, join: 2, split: 2, compare: 2 });
  assert.doesNotMatch(JSON.stringify(FILE), /"(hm|dam)"/, 'no hm and no dam');
  const index = JSON.parse(readFileSync(new URL('../content/index.json', import.meta.url), 'utf8'));
  assert.ok(index.modules.some(x => x.id === 'laengen' && x.kind === 'convert'), 'listed in content/index.json');
});

test('another kind of unit works by data alone: its own units, its own place-value table', () => {
  const { tables, ...rest } = FILE;
  const c = config({ ...rest, units: [{ id: 'kg', base: 1000 }, { id: 'g', base: 1 }], levels: [{ id: 1, name: { de: 'Gewichte' }, pairs: [['kg', 'g']], comma: true }] });
  const q = makeQuestion('down', c.unit('kg'), c.unit('g'), 3250);
  assert.equal(solvedText(q, c), '3,25 kg = 3250 g');
  assert.deepEqual(placeTable(q, c).map(x => [x.unit, x.label, x.digit]), [['kg', 'kg', '3'], ['', 'H', '2'], ['', 'Z', '5'], ['g', 'E', '0']]);
  // a module that names no tables has one, from its biggest unit to its smallest
  const wide = config({ ...rest, units: [...FILE.units.map(u => ({ ...u })), { id: 'Mm', base: 1000000000 }] });
  assert.deepEqual(placeTable(makeQuestion('down', wide.unit('m'), wide.unit('cm'), 372), wide).map(x => x.unit), ['Mm', '', '', 'km', '', '', 'm', 'dm', 'cm', 'mm']);
});

test('data that cannot work is refused, with a sentence that says what is wrong', () => {
  const bad = (change, re) => assert.throws(() => config({ ...FILE, ...change }), re);
  bad({ units: [{ id: 'm', base: 1 }] }, /at least two units/);
  bad({ units: [{ id: 'm', base: 1000 }, { id: 'cm', base: 15 }] }, /"base" must be 1, 10, 100/);
  bad({ units: [{ id: 'm', base: 100 }, { id: 'cm', base: 10 }] }, /smallest unit has "base": 1/);
  bad({ units: [{ id: 'm', base: 10 }, { id: 'm', base: 1 }] }, /its own "id"/);
  bad({ levels: [] }, /at least one level/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['cm', 'm']] }] }, /bigger unit first/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'hm']] }] }, /two of the module's units/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm', 0]] }] }, /how often it comes up/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm', 2, 1]] }] }, /two of the module's units/);
  bad({ tables: [] }, /at least one place-value table/);
  bad({ tables: [['m', 'km']] }, /a place-value table runs from a bigger unit/);
  bad({ tables: [['km', 'hm']] }, /a place-value table runs from a bigger unit/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm']], traps: 3 }] }, /zero traps need numbers with a comma/);
  bad({ levels: [{ id: 1, name: { de: 'A' }, pairs: [['m', 'cm']], comma: true, traps: 11 }] }, /"traps" must be a whole number from 0 to round\.size/);
  bad({ levels: [{ id: 1, name: {}, pairs: [['m', 'cm']] }] }, /needs a name/);
  bad({ startLevel: 9 }, /"startLevel" must be the id of a level/);
  bad({ round: { size: 0 } }, /round\.size/);
  bad({ round: { single: 0, join: 0, split: 0 } }, /at least one kind/);
  bad({ round: { compare: 11 } }, /round\.compare/);
  const one = { id: 1, name: { de: 'A' }, pairs: [['m', 'dm']] };
  bad({ levels: [one, { id: 2, name: { de: 'B' }, mix: [1, 5] }] }, /"mix" names levels of the module/);
  bad({ levels: [one, { id: 2, name: { de: 'B' }, mix: [] }] }, /"mix" names levels of the module/);
  bad({ levels: [one, { id: 2, name: { de: 'B' }, mix: [1], pairs: [['m', 'cm']] }] }, /a mixed level names other levels/);
  bad({ levels: [one, { id: 2, name: { de: 'B' }, mix: [1], traps: 2 }] }, /zero traps need a mixed-in level with a comma/);
  bad({ levels: [one, { id: 2, name: { de: 'B' }, mix: [1] }, { id: 3, name: { de: 'C' }, mix: [2] }] }, /"mix" names levels of the module/);
  bad({ levels: [one, { ...one }] }, /its own "id"/);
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
  assert.deepEqual(GROUPS, [...KINDS, 'trap', 'compare']);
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

test('a calm round: ten questions, none twice; levels 1 and 2 are six, two and two of the kinds; level 3 is six zero traps and four others; the mixed level three zero traps and seven others; never a compare question', () => {
  assert.deepEqual(shareKinds(10, cfg.weights), { single: 6, join: 2, split: 2 });
  assert.deepEqual(shareKinds(4, cfg.weights), { single: 2, join: 1, split: 1 });
  assert.deepEqual(shareKinds(5, { single: 1, join: 0, split: 0 }), { single: 5, join: 0, split: 0 });
  for (const level of cfg.levels) {
    for (let seed = 1; seed <= 60; seed++) {
      const round = pickRound(cfg, level, mulberry32(seed * 31 + level.id));
      assert.equal(round.length, 10);
      assert.equal(new Set(round.map(q => q.id)).size, 10, `level ${level.id}, seed ${seed}: a question twice`);
      const groups = Object.fromEntries(GROUPS.map(g => [g, round.filter(q => groupOf(q) === g).length]));
      assert.deepEqual(groups, level.id === 3 ? { single: 2, join: 1, split: 1, trap: 6, compare: 0 } : level.id === 4 ? { single: 4, join: 2, split: 1, trap: 3, compare: 0 } : { single: 6, join: 2, split: 2, trap: 0, compare: 0 });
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

// ── the direct way ─────────────────────────────────────────────────────────

test('compare questions: two lengths in two units of the level, the sign is right, the three signs all come up; level 1 stays with whole numbers', () => {
  for (const level of cfg.levels) {
    const rng = mulberry32(700 + level.id);
    const pairs = new Set(level.pairs.map(([B, S]) => `${B.id}>${S.id}`));
    const signs = { '<': 0, '=': 0, '>': 0 };
    let zeros = 0, bigLeft = 0;
    for (let i = 0; i < 1200; i++) {
      const q = compareQuestion(level, rng);
      const text = fromText(q);
      assert.deepEqual([q.kind, groupOf(q), q.to], ['compare', 'compare', []]);
      assert.ok(pairs.has(q.pair.join('>')), `${level.id}: ${q.id}`);
      assert.deepEqual([q.left.unit, q.right.unit].sort(), [...q.pair].sort(), text);
      // what she reads is the length
      for (const side of [q.left, q.right]) {
        assert.equal(toBase(side.n, cfg.unit(side.unit)), side.base, text);
        assert.ok(side.base > 0 && /^\d+(,\d*[1-9])?$/.test(side.n), text);
      }
      assert.match(text, /^\S+ (km|m|dm|cm) ○ \S+ (m|dm|cm|mm)$|^\S+ (m|dm|cm|mm) ○ \S+ (km|m|dm|cm)$/);
      const sign = q.left.base < q.right.base ? '<' : q.left.base > q.right.base ? '>' : '=';
      assert.equal(q.sign, sign, text);
      assert.deepEqual(expected(q, cfg), [sign]);
      for (const x of SIGNS) assert.equal(check(q, [x], cfg), x === sign, text);
      assert.equal(check(q, [], cfg), false);
      // in one unit — the smaller of the two — both are whole numbers, and the solved line says it
      const same = sameUnit(q, cfg);
      assert.equal(same.unit, q.pair[1]);
      assert.match(`${same.left} ${same.right}`, /^\d+ \d+$/, text);
      assert.equal(solvedText(q, cfg), `${same.left} ${same.unit} ${sign} ${same.right} ${same.unit}`);
      assert.equal(Math.sign(Number(same.left) - Number(same.right)), Math.sign(q.left.base - q.right.base));
      if (!level.comma) assert.doesNotMatch(text, /,/, text);
      if (level.traps === 0 && !level.parts) assert.equal(q.trap, false);
      signs[sign]++; if (q.trap) zeros++; if (q.left.unit === q.pair[0]) bigLeft++;
    }
    for (const x of SIGNS) assert.ok(signs[x] > 240, `level ${level.id}: "${x}" comes up often enough (${JSON.stringify(signs)})`);
    assert.ok(bigLeft > 450 && bigLeft < 750, 'the bigger unit stands left as often as right');
    if (level.id === 3) assert.ok(zeros > 600, 'at the level of the zero traps most compare questions are about a zero');
  }
  // the classic pairs of the zero traps do come up: the zero moved, the zero dropped, ten times too small
  const rng = mulberry32(5), seen = new Set();
  for (let i = 0; i < 3000; i++) {
    const q = compareQuestion(cfg.level(3), rng);
    const [big, small] = q.left.unit === q.pair[0] ? [q.left, q.right] : [q.right, q.left];
    if (q.pair.join('>') !== 'm>cm') continue;
    if (/^\d,0[1-9]$/.test(big.n)) { const d = big.n.replace(',0', ''); seen.add(small.n === `${d}0` ? 'moved' : small.n === d ? 'dropped' : small.n === big.n.replace(',', '') ? 'same' : 'other'); }
    if (/^0,[1-9]$/.test(big.n)) seen.add(small.n === big.n[2] ? 'lead÷10' : small.n === `${big.n[2]}0` ? 'lead=' : 'lead×10');
  }
  assert.deepEqual([...seen].sort(), ['dropped', 'lead=', 'lead×10', 'lead÷10', 'moved', 'same']);
});

test('a direct round: two compare questions take the place of two others; a group she missed gets more room; the calm round stays as it was', () => {
  const comp = (lv, weak = []) => composition(cfg, cfg.level(lv), { direct: true, weak }, mulberry32(9));
  const total = c => GROUPS.reduce((s, g) => s + c[g], 0);
  // levels 1 and 2: 2 compare, 8 by the weights (5 of the first kind; the last place goes to one of the other two by chance)
  for (const lv of [1, 2]) {
    const c = comp(lv);
    assert.deepEqual([c.compare, c.trap, c.single, c.join + c.split, total(c)], [2, 0, 5, 3, 10]);
  }
  const both = new Set(Array.from({ length: 40 }, (_, i) => { const c = composition(cfg, cfg.level(1), { direct: true }, mulberry32(i)); return `${c.join}${c.split}`; }));
  assert.deepEqual([...both].sort(), ['12', '21'], 'chance decides between equal kinds');
  // level 3: the six zero traps stay; the mixed level: three zero traps
  assert.deepEqual([comp(3).trap, comp(3).compare, comp(3).single, total(comp(3))], [6, 2, 1, 10]);
  assert.deepEqual([comp(4).trap, comp(4).compare, comp(4).single + comp(4).join + comp(4).split], [3, 2, 5]);
  // what she missed comes more often
  assert.deepEqual([comp(2, ['split']).split, comp(2, ['split']).single, comp(2, ['split']).join], [3, 4, 1]);
  assert.deepEqual([comp(2, ['single']).single, comp(2, ['single']).join, comp(2, ['single']).split], [6, 1, 1]);
  assert.equal(comp(2, ['compare']).compare, 3);
  assert.deepEqual([comp(3, ['trap']).trap, comp(3, ['trap']).compare, total(comp(3, ['trap']))], [7, 2, 10]);
  assert.deepEqual([comp(4, ['trap']).trap, comp(4, ['trap', 'compare']).compare, total(comp(4, ['trap', 'compare']))], [5, 3, 10]);
  assert.equal(comp(1, ['trap']).trap, 0, 'a level without zero traps gets none');
  for (const weak of [[], ['single', 'join', 'split', 'trap', 'compare']]) for (const lv of [1, 2, 3, 4]) {
    const c = comp(lv, weak);
    assert.ok(total(c) === 10 && GROUPS.every(g => Number.isInteger(c[g]) && c[g] >= 0), JSON.stringify(c));
  }
  // the calm way knows neither compare questions nor weak kinds
  assert.deepEqual(composition(cfg, cfg.level(2), { direct: false, weak: ['split', 'compare'] }), { single: 6, join: 2, split: 2, trap: 0, compare: 0 });
  assert.deepEqual(composition(cfg, cfg.level(3)), { single: 2, join: 1, split: 1, trap: 6, compare: 0 });
  // a module that wants no compare questions
  const none = config({ ...FILE, round: { ...FILE.round, compare: 0 } });
  assert.equal(composition(none, none.level(2), { direct: true }).compare, 0);

  // the round itself: ten, none twice, the groups as planned, every answer taken
  for (const level of cfg.levels) for (let seed = 1; seed <= 40; seed++) {
    const weak = seed % 3 === 0 ? ['compare', 'split'] : [];
    const round = pickRound(cfg, level, mulberry32(seed * 17 + level.id), { direct: true, weak });
    assert.equal(round.length, 10);
    assert.equal(new Set(round.map(q => q.id)).size, 10);
    assert.equal(round.filter(q => groupOf(q) === 'compare').length, weak.length ? 3 : 2);
    assert.equal(round.filter(q => groupOf(q) === 'trap').length, level.traps);
    for (const q of round) assert.equal(check(q, expected(q, cfg), cfg), true, solvedText(q, cfg));
  }
});

test('the mixed level: questions of all three levels and of every kind', () => {
  const level = cfg.level(4);
  const rng = mulberry32(44);
  let whole = 0, comma = 0;
  const groups = new Set(), pairs = new Set();
  for (let i = 0; i < 60; i++) for (const q of pickRound(cfg, level, rng, { direct: true })) {
    groups.add(groupOf(q)); pairs.add(q.pair.join('>'));
    if (/,/.test(`${fromText(q)} ${expected(q, cfg).join(' ')}`)) comma++; else whole++;
    assert.equal(check(q, expected(q, cfg), cfg), true);
  }
  assert.deepEqual([...groups].sort(), [...GROUPS].sort());
  assert.equal(pairs.size, 7);
  assert.ok(whole > 100 && comma > 200, `${whole} whole, ${comma} with a comma`);
});

test('a Fehlerrunde: five questions of the level, only of the groups she missed, in turn', () => {
  assert.equal(EXTRA_SIZE, 5);
  const count = (qs, g) => qs.filter(q => groupOf(q) === g).length;
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed);
    const a = pickExtra(cfg, cfg.level(3), ['trap'], rng);
    assert.deepEqual([a.length, count(a, 'trap'), new Set(a.map(q => q.id)).size], [5, 5, 5]);
    const b = pickExtra(cfg, cfg.level(2), ['compare', 'split'], rng);
    assert.deepEqual([b.length, count(b, 'split'), count(b, 'compare')], [5, 3, 2]);
    const c = pickExtra(cfg, cfg.level(4), ['single', 'join', 'trap'], rng);
    assert.deepEqual([count(c, 'single'), count(c, 'join'), count(c, 'trap')], [2, 2, 1]);
    for (const q of [...a, ...b, ...c]) assert.equal(check(q, expected(q, cfg), cfg), true);
  }
  assert.deepEqual(pickExtra(cfg, cfg.level(2), []), []);
  assert.deepEqual(pickExtra(cfg, cfg.level(2), ['nothing']), []);
  // a zero trap asked of a level without a comma becomes an ordinary question of that level
  assert.ok(pickExtra(cfg, cfg.level(1), ['trap'], mulberry32(2)).every(q => q.kind === 'single' && !q.trap));
});

test('a round with a compare question: a wrong sign keeps it, it comes back once, it is counted as its own group; kept with x: 1 when it is a Fehlerrunde', () => {
  const q = { ...compareQuestion(cfg.level(2), mulberry32(12)) };
  const wrong = SIGNS.find(x => x !== q.sign);
  const round = createRound({ questions: [q, makeQuestion('down', m, cm, 372)], cfg });
  round.show(0);
  assert.deepEqual(round.answer([wrong], 2000), { ok: false, tries: 1, expected: [q.sign] });
  assert.deepEqual(round.answer([q.sign], 3000).ok, true);
  round.next(); round.show(4000);
  assert.equal(round.answer(['372'], 6000).ok, true);
  assert.equal(round.next(), true);
  assert.deepEqual([round.current().id, round.current().retry], [q.id, true]);
  round.show(7000); round.answer([q.sign], 8000);
  assert.equal(round.next(), false);
  const result = round.result();
  assert.deepEqual(result, { n: 2, first: 1, ms: 6000, groups: { compare: [0, 1], single: [1, 1] } });
  assert.deepEqual(roundEntry(result, { ts: 5, day: '2026-12-09', mod: 'laengen', lv: 2, extra: true }), { ts: 5, day: '2026-12-09', mod: 'laengen', lv: 2, n: 2, first: 1, ms: 6000, g: result.groups, x: 1 });
  assert.equal('x' in roundEntry(result, { ts: 5, day: '2026-12-09', mod: 'laengen', lv: 2 }), false);
});

const R = (ts, lv, first, more = {}) => ({ ts, day: '2026-12-09', mod: 'laengen', lv, n: 10, first, ms: 90000, g: {}, ...more });
const X = (ts, lv, first, g = {}) => ({ ts, day: '2026-12-09', mod: 'laengen', lv, n: 5, first, ms: 30000, g, x: 1 });
const newest = list => [...list].sort((a, b) => b.ts - a.ts);

test('the next level: after two whole rounds in a row with 9 of 10 right at once, at this level, since the level was set; after the last level nothing', () => {
  assert.deepEqual(LEVEL_UP, { rounds: 2, right: 9, of: 10 });
  const L = id => cfg.level(id);
  const after = (lv, list, since = 0) => levelAfter(cfg, L(lv), newest(list), since)?.id ?? null;
  assert.equal(after(1, []), null);
  assert.equal(after(1, [R(1, 1, 9)]), null);
  assert.equal(after(1, [R(1, 1, 9), R(2, 1, 10)]), 2);
  assert.equal(after(1, [R(1, 1, 10), R(2, 1, 8)]), null, 'the newest round was not good');
  assert.equal(after(1, [R(1, 1, 10), R(2, 1, 8), R(3, 1, 9)]), null, 'not in a row');
  assert.equal(after(1, [R(1, 1, 8), R(2, 1, 9), R(3, 1, 9)]), 2);
  assert.equal(after(2, [R(1, 1, 10), R(2, 2, 10)]), null, 'a round of another level does not count');
  assert.equal(after(2, [R(1, 2, 10), R(2, 3, 10), R(3, 2, 10)]), null, 'and it breaks the row');
  // a Fehlerrunde neither counts nor breaks the row
  assert.equal(after(1, [R(1, 1, 9), X(2, 1, 5), R(3, 1, 9)]), 2);
  assert.equal(after(1, [R(1, 1, 9), X(2, 1, 5), X(3, 1, 5)]), null);
  // rounds from before the level was set — by a parent or by the last step up — do not count again
  assert.equal(after(2, [R(100, 2, 10), R(200, 2, 10)], 150), null);
  assert.equal(after(2, [R(100, 2, 10), R(200, 2, 10), R(300, 2, 9)], 150), 3);
  assert.equal(goodInARow(cfg, L(2), newest([R(100, 2, 10), R(200, 2, 10), R(300, 2, 9)]), 150), 2);
  assert.equal(goodInARow(cfg, L(2), newest([R(100, 2, 10), R(200, 2, 10)]), 0), 2);
  assert.equal(goodInARow(cfg, L(2), newest([R(100, 2, 10), R(200, 2, 8)]), 0), 0);
  // level 3 leads to the mixed level; that is the last
  assert.equal(after(3, [R(1, 3, 9), R(2, 3, 9)]), 4);
  assert.equal(after(4, [R(1, 4, 10), R(2, 4, 10)]), null);
  // a round of another size is no whole round of this module
  assert.equal(after(1, [R(1, 1, 9), R(2, 1, 5, { n: 5 })]), null);
});

test('her best time: the quickest whole round at a level; a Fehlerrunde and other levels do not count', () => {
  const list = newest([R(1, 2, 7, { ms: 95000 }), R(2, 2, 10, { ms: 81200 }), R(3, 3, 10, { ms: 60000 }), X(4, 2, 5), R(5, 2, 9, { ms: 0 })]);
  assert.equal(bestTime(cfg, list, 2), 81200);
  assert.equal(bestTime(cfg, list, 3), 60000);
  assert.equal(bestTime(cfg, list, 1), null);
  assert.equal(bestTime(cfg, [], 1), null);
  assert.deepEqual([clock(47300), clock(59940), clock(60000), clock(102400), clock(605000)], ['47,3 s', '59,9 s', '1:00 min', '1:42 min', '10:05 min']);
  // the start page and the tile speak of whole rounds
  const stored = Object.fromEntries(list.map((r, i) => [`r${i}`, r]));
  assert.deepEqual(fullRounds(stored, 'laengen', cfg).map(r => r.ts), [5, 3, 2, 1]);
});

test('a kind she missed stays weak until it comes up again and is all right; what did not come up keeps its last word', () => {
  assert.deepEqual(weakGroups([]), []);
  const r1 = R(1, 3, 7, { g: { single: [2, 2], split: [0, 1], trap: [4, 6], compare: [1, 2] } });
  assert.deepEqual(weakGroups(newest([r1])), ['split', 'trap', 'compare']);
  const r2 = R(2, 3, 9, { g: { single: [1, 2], trap: [6, 6], compare: [2, 2] } });        // no split in this round
  assert.deepEqual(weakGroups(newest([r1, r2])), ['single', 'split']);
  // a Fehlerrunde of the missed kinds, all right: nothing is weak any more
  const x = X(3, 3, 5, { single: [3, 3], split: [2, 2] });
  assert.deepEqual(weakGroups(newest([r1, r2, x])), []);
  // rounds kept before the compare kind existed read as before
  assert.deepEqual(weakGroups([{ ts: 1, day: '2026-12-08', mod: 'laengen', lv: 1, n: 10, first: 9, ms: 5, g: { single: [6, 6], join: [1, 2], split: [2, 2] } }, { n: 10 }, { g: 'x' }]), ['join']);
});

test('the setting of a child: the level and the way of playing, per module; changing one keeps the other', () => {
  assert.equal(isDirect(null, 'laengen'), false);
  assert.equal(isDirect({ updatedAt: 1, level: { laengen: 2 } }, 'laengen'), false, 'what was kept before the switch existed is the calm way');
  let s = withSetting(null, 'laengen', { direct: true }, 10);
  assert.deepEqual(s, { updatedAt: 10, level: {}, direct: { laengen: true } });
  assert.equal(isDirect(s, 'laengen'), true);
  assert.equal(isDirect(s, 'gewichte'), false);
  s = withSetting(s, 'laengen', { level: 3 }, 20);
  assert.deepEqual(s, { updatedAt: 20, level: { laengen: 3 }, direct: { laengen: true } });
  s = withSetting(s, 'gewichte', { level: 2, direct: true }, 30);
  assert.deepEqual(s, { updatedAt: 30, level: { laengen: 3, gewichte: 2 }, direct: { laengen: true, gewichte: true } });
  s = withSetting(s, 'laengen', { direct: false }, 40);
  assert.deepEqual(s, { updatedAt: 40, level: { laengen: 3, gewichte: 2 }, direct: { gewichte: true } });
  assert.equal(levelFor(cfg, s, 'laengen').id, 3);
  // a level set before the switch existed stays
  assert.deepEqual(withSetting({ updatedAt: 1, level: { laengen: 2 } }, 'laengen', { direct: true }, 50), { updatedAt: 50, level: { laengen: 2 }, direct: { laengen: true } });
  const before = { updatedAt: 1, level: { laengen: 2 } };
  withSetting(before, 'laengen', { level: 3, direct: true }, 60);
  assert.deepEqual(before, { updatedAt: 1, level: { laengen: 2 } }, 'nothing is changed in place');
});

test('what was kept before the direct way reads the same: rounds without x and without compare, a setting without direct', () => {
  const old = { a: { ts: 1000, day: '2026-12-08', mod: 'laengen', lv: 1, n: 10, first: 9, ms: 80000, g: { single: [6, 6], join: [2, 2], split: [1, 2] } },
    b: { ts: 2000, day: '2026-12-08', mod: 'laengen', lv: 1, n: 10, first: 10, ms: 70000, g: { single: [6, 6], join: [2, 2], split: [2, 2] } } };
  assert.deepEqual(byDay(old, 'laengen'), [{ day: '2026-12-08', lv: 1, rounds: 2, n: 20, first: 19, ms: 150000, g: { single: [12, 12], join: [4, 4], split: [3, 4] } }]);
  assert.deepEqual(fullRounds(old, 'laengen', cfg).map(r => r.ts), [2000, 1000]);
  assert.equal(bestTime(cfg, roundsOf(old, 'laengen'), 1), 70000);
  assert.equal(levelAfter(cfg, cfg.level(1), roundsOf(old, 'laengen'), 0).id, 2);
  // a Fehlerrunde is counted for the parents with its day, like any round
  const more = addRound(old, roundEntry({ n: 5, first: 4, ms: 30000, groups: { split: [2, 3], compare: [2, 2] } }, { ts: 3000, day: '2026-12-08', mod: 'laengen', lv: 1, extra: true }));
  assert.deepEqual(byDay(more, 'laengen')[0], { day: '2026-12-08', lv: 1, rounds: 3, n: 25, first: 23, ms: 180000, g: { single: [12, 12], join: [4, 4], split: [5, 7], compare: [2, 2] } });
});

// ── km ─────────────────────────────────────────────────────────────────────

test('km goes with m only, in about a quarter of the questions of every level; level 1 asks whole kilometres, one unit into the other', () => {
  const isKm = q => q.pair[0] === 'km';
  for (const level of cfg.levels) {
    const rng = mulberry32(900 + level.id);
    let n = 0, withKm = 0;
    for (let i = 0; i < 300; i++) for (const q of pickRound(cfg, level, rng, { direct: i % 2 === 0 })) {
      n++;
      const units = q.kind === 'compare' ? [q.left.unit, q.right.unit] : [...q.from.map(p => p.unit), ...q.to];
      if (units.includes('km')) {
        withKm++;
        assert.ok(isKm(q) && units.every(u => u === 'km' || u === 'm'), `km with m only: ${fromText(q)}`);
        assert.equal(check(q, expected(q, cfg), cfg), true, solvedText(q, cfg));
        if (level.id === 1) {
          assert.ok(q.kind === 'single' || q.kind === 'compare', `level 1: ${fromText(q)}`);
          assert.doesNotMatch(`${fromText(q)} ${expected(q, cfg).join(' ')}`, /,/);
          if (q.kind === 'single') assert.equal(q.base % km.base, 0, `whole kilometres: ${solvedText(q, cfg)}`);
        }
      } else assert.ok(!isKm(q));
    }
    const share = withKm / n;
    assert.ok(share > 0.17 && share < 0.34, `level ${level.id}: ${(share * 10).toFixed(1)} of 10 with km`);
  }
});

test('km at levels 2 and 3: the forms of the school book come up — 2,5 km, 1750 m = 1,75 km, 3 km 450 m, 2,05 km, 0,5 km, 3 km 5 m, 7080 m = 7 km 80 m', () => {
  const seen = new Set();
  const note = q => {
    if (q.pair[0] !== 'km' || q.kind === 'compare') return;
    const text = solvedText(q, cfg);
    assert.match(text, /^(\d+(,\d{1,3})? km|\d+ m|\d+ km \d+ m) = (\d+(,\d{1,3})? km|\d+ m|\d+ km \d+ m)$/, text);
    const rest = (q.base % km.base) / m.base;                 // the metres beside the whole kilometres
    const whole = q.base >= km.base;
    seen.add(`${q.trap ? 'trap' : 'plain'}:${q.form}:${!whole ? 'lead' : rest === 0 ? 'whole' : rest < 100 ? 'gap' : rest % 100 === 0 ? 'one' : rest % 10 === 0 ? 'two' : 'three'}`);
    // a plain question never has a place to fill with a zero; that is what the zero traps are for
    if (!q.trap) assert.ok(whole && (rest === 0 || rest >= 100), text);
  };
  const rng = mulberry32(77);
  for (let i = 0; i < 6000; i++) { note(plainQuestion(cfg.level(2), KINDS[i % 3], rng)); note(trapQuestion(cfg.level(3), rng)); }
  for (const want of [
    'plain:down:one',     // 2,5 km = 2500 m
    'plain:up:two',       // 1750 m = 1,75 km
    'plain:down:three',   // 3,457 km = 3457 m
    'plain:down:whole',   // 7 km = 7000 m
    'plain:joinS:two',    // 3 km 450 m = 3450 m
    'plain:splitS:two',   // 3450 m = 3 km 450 m
    'trap:down:gap',      // 2,05 km = 2050 m · 1,005 km = 1005 m
    'trap:joinS:gap',     // 4 km 50 m = 4050 m · 3 km 5 m = 3005 m
    'trap:splitS:gap',    // 7080 m = 7 km 80 m
    'trap:down:lead',     // 0,5 km = 500 m
    'trap:up:lead',       // 500 m = 0,5 km
  ]) assert.ok(seen.has(want), `${want} comes up (seen: ${[...seen].sort().join(' ')})`);
  // the examples themselves
  const solved = (form, k, c = cfg) => solvedText(makeQuestion(form, km, m, k), c);
  assert.deepEqual([solved('down', 2500), solved('up', 1750), solved('joinS', 3450), solved('splitS', 3450), solved('down', 2050), solved('down', 500), solved('joinS', 4050), solved('joinS', 3005), solved('down', 1005), solved('splitS', 7080), solved('up', 4000)],
    ['2,5 km = 2500 m', '1750 m = 1,75 km', '3 km 450 m = 3450 m', '3450 m = 3 km 450 m', '2,05 km = 2050 m', '0,5 km = 500 m', '4 km 50 m = 4050 m', '3 km 5 m = 3005 m', '1,005 km = 1005 m', '7080 m = 7 km 80 m', '4000 m = 4 km']);
  for (const [form, k, typed, ok] of [['down', 2050, ['2050'], true], ['down', 2050, ['2500'], false], ['up', 1750, ['1,75'], true], ['up', 1750, ['1,750'], true], ['up', 1750, ['17,5'], false],
    ['splitS', 7080, ['7', '80'], true], ['splitS', 7080, ['7', '8'], false], ['splitS', 7080, ['70', '80'], false], ['joinS', 3005, ['3005'], true], ['joinS', 3005, ['305'], false]]) {
    assert.equal(check(makeQuestion(form, km, m, k), typed, cfg), ok, `${solved(form, k)} — typed ${typed.join(' | ')}`);
  }
});

test('comparing with km: 2,5 km ○ 2050 m, 0,8 km ○ 80 m — and at level 1 whole kilometres', () => {
  const seen = new Set();
  const rng = mulberry32(31);
  for (let i = 0; i < 6000; i++) {
    const level = cfg.level(1 + (i % 3));
    const q = compareQuestion(level, rng);
    if (q.pair[0] !== 'km') continue;
    const [big, small] = q.left.unit === 'km' ? [q.left, q.right] : [q.right, q.left];
    assert.deepEqual([big.unit, small.unit, sameUnit(q, cfg).unit], ['km', 'm', 'm']);
    assert.match(small.n, /^\d+$/);
    if (level.id === 1) assert.match(big.n, /^\d+$/, fromText(q));
    const kmM = big.base / m.base, other = small.base / m.base;
    if (level.id === 3 && /^\d,0\d?[1-9]$/.test(big.n) && other !== kmM) seen.add('zero moved or dropped');
    if (level.id === 3 && /^0,[1-9]$/.test(big.n)) seen.add(other === kmM ? 'lead same' : other === kmM / 10 ? 'lead ÷10' : 'lead ×10');
    if (level.id === 2 && /^\d,[1-9]$/.test(big.n)) seen.add('one place');
    if (level.id === 1) seen.add(other === kmM ? 'whole same' : 'whole other');
  }
  assert.deepEqual([...seen].sort(), ['lead same', 'lead ×10', 'lead ÷10', 'one place', 'whole other', 'whole same', 'zero moved or dropped']);
});

test('the place-value table of a km question: km, then H, Z, E of the metres — no hm, no dam, nothing below the metre; the other questions keep m, dm, cm, mm', () => {
  const t = q => placeTable(q, cfg);
  const row = q => t(q).map(c => `${c.digit}${c.comma ? ',' : ''}${c.cut ? '|' : ''}`);
  const heads = q => t(q).map(c => c.label).join(' ');
  const a = makeQuestion('down', km, m, 2050);              // 2,05 km = 2050 m
  assert.equal(heads(a), 'km H Z E');
  assert.deepEqual(t(a).map(c => [c.unit, c.group, c.span]), [['km', 'km', 1], ['', 'm', 3], ['', 'm', 0], ['m', 'm', 0]]);
  assert.deepEqual(row(a), ['2', '0', '5', '0']);
  assert.deepEqual([t(a).filter(c => c.from).map(c => c.unit), t(a).filter(c => c.to).map(c => c.unit), t(a).every(c => c.ans)], [['km'], ['m'], true]);

  const b = makeQuestion('up', km, m, 1750);                // 1750 m = 1,75 km: the comma after km, the zero at the end is not part of the answer
  assert.deepEqual(row(b), ['1,', '7', '5', '0']);
  assert.deepEqual(t(b).map(c => c.ans), [true, true, true, true]);
  const b2 = makeQuestion('up', km, m, 4000);               // 4000 m = 4 km
  assert.deepEqual([row(b2), t(b2).map(c => c.ans)], [['4', '0', '0', '0'], [true, false, false, false]]);

  const c = makeQuestion('up', km, m, 500);                 // 500 m = 0,5 km: the zero in front is there to see
  assert.deepEqual(row(c), ['0,', '5', '0', '0']);
  const c2 = makeQuestion('up', km, m, 37);                 // 37 m = 0,037 km
  assert.deepEqual(row(c2), ['0,', '0', '3', '7']);

  const d = makeQuestion('splitS', km, m, 7080);            // 7080 m = 7 km 80 m: the line after km parts the two numbers
  assert.deepEqual(row(d), ['7|', '0', '8', '0']);
  const e = makeQuestion('joinS', km, m, 3005);             // 3 km 5 m = 3005 m
  assert.deepEqual([row(e), heads(e)], [['3', '0', '0', '5'], 'km H Z E']);
  const f = makeQuestion('down', km, m, 12000);             // 12 km = 12000 m: what is more than nine stays in the biggest place
  assert.deepEqual(row(f), ['12', '0', '0', '0']);

  // every other question: the table it always had, with no column for km
  const g = makeQuestion('down', m, cm, 372);
  assert.deepEqual([heads(g), t(g).map(c => c.span), t(g).map(c => c.group)], ['m dm cm mm', [1, 1, 1, 1], ['m', 'dm', 'cm', 'mm']]);
  assert.deepEqual(row(makeQuestion('up', m, dm, 120)), ['12', '0', '', '']);

  // whatever the km question: the marked places, read with the comma, are the answer
  const rng = mulberry32(8);
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    const q = i % 2 ? trapQuestion(cfg.level(3), rng) : plainQuestion(cfg.level(1 + (i % 4 < 2 ? 0 : 1)), KINDS[i % 3], rng);
    if (q.pair[0] !== 'km') { assert.equal(heads(q), 'm dm cm mm'); continue; }
    n++;
    assert.equal(heads(q), 'km H Z E');
    if (q.to.length === 1) {
      const read = t(q).filter(x => x.ans).map(x => x.digit + (x.comma ? ',' : '')).join('');
      assert.equal(toBase(read, cfg.unit(q.to[0])), q.base, `${solvedText(q, cfg)} — read "${read}"`);
    } else {
      const at = t(q).findIndex(x => x.cut);
      const [big, small] = [t(q).slice(0, at + 1), t(q).slice(at + 1)].map(part => part.filter(x => x.ans).map(x => x.digit).join(''));
      assert.deepEqual([String(Number(big)), String(Number(small))], expected(q, cfg), solvedText(q, cfg));
    }
  }
  assert.ok(n > 600);
});

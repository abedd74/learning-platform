import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, normalizeText, normalizeExact, diffLetters } from '../app/engines/quiz/check.js';

test('normalizeText is the old lenient rule: case, punctuation, umlauts, articles, hyphens', () => {
  assert.equal(normalizeText('  Der Wasserstoff! '), 'wasserstoff');
  assert.equal(normalizeText('Säugetiere'), 'saeugetiere');
  assert.equal(normalizeText('Nord-Ostsee'), 'nord ostsee');
  assert.equal(normalizeText('die  Barten.'), 'barten');
  assert.equal(normalizeText("l'acqua"), 'lacqua');   // the apostrophe goes first, so the article rule never sees "l'": old behaviour, pinned
  assert.equal(normalizeText('the Water'), 'water');
  assert.equal(normalizeText('Straße'), 'strasse');
  assert.equal(normalizeText(null), '');
});

test('choice, image, cycle: the chosen index must be the right one', () => {
  const q = { type: 'choice', answer: { options: [{ de: 'a' }, { de: 'b' }], correct: 1 } };
  assert.equal(check(q, 1).ok, true);
  assert.equal(check(q, 0).ok, false);
  assert.equal(check(q, '1').ok, false);
  assert.equal(check({ ...q, type: 'image' }, 1).ok, true);
  assert.equal(check({ ...q, type: 'cycle' }, 1).ok, true);
});

test('multi: the same set of indexes, any order', () => {
  const q = { type: 'multi', answer: { options: [{}, {}, {}], correct: [0, 2] } };
  assert.equal(check(q, [2, 0]).ok, true);
  assert.equal(check(q, [0]).ok, false);
  assert.equal(check(q, [0, 1, 2]).ok, false);
  assert.equal(check(q, 'nope').ok, false);
});

test('bool', () => {
  const q = { type: 'bool', answer: { statement: { de: 's' }, correct: false } };
  assert.equal(check(q, false).ok, true);
  assert.equal(check(q, true).ok, false);
  assert.equal(check(q, 'false').ok, false);
});

test('text: lenient by default, exact when asked, never empty', () => {
  const q = { type: 'text', answer: { accepted: ['zwei', '2'] } };
  assert.equal(check(q, ' Zwei! ').ok, true);
  assert.equal(check(q, '2').ok, true);
  assert.equal(check(q, 'drei').ok, false);
  assert.equal(check(q, '').ok, false);
  assert.equal(check(q, '   ').ok, false);
  const exact = { type: 'text', answer: { accepted: ['Baden-Württemberg'], exact: true } };
  assert.equal(check(exact, 'Baden-Württemberg').ok, true);
  assert.equal(check(exact, ' Baden-Württemberg ').ok, true);
  assert.equal(check(exact, 'baden-württemberg').ok, false);
  assert.equal(check(exact, 'Baden Württemberg').ok, false);
  assert.equal(check(exact, 'Baden-Wuerttemberg').ok, false);
  assert.equal(check(exact, 'Baden-Württemberg'.normalize('NFD')).ok, true);
});

test('order and pairs', () => {
  const o = { type: 'order', answer: { items: [{}, {}, {}], correct: [2, 0, 1] } };
  assert.equal(check(o, [2, 0, 1]).ok, true);
  assert.equal(check(o, [0, 1, 2]).ok, false);
  const p = { type: 'pairs', answer: { pairs: [{}, {}, {}] } };
  assert.equal(check(p, { 0: 0, 1: 1, 2: 2 }).ok, true);
  assert.equal(check(p, { 0: 1, 1: 0, 2: 2 }).ok, false);
  assert.equal(check(p, { 0: 0 }).ok, false);
  assert.equal(check(p, null).ok, false);
});

test('trainer items: gender, case, path items', () => {
  assert.equal(check({ type: 'gender', noun: { de: 'Apfel', g: 'der' } }, 'der').ok, true);
  assert.equal(check({ type: 'gender', noun: { de: 'Apfel', g: 'der' } }, 'die').ok, false);
  assert.equal(check({ type: 'case', solution: 'den' }, 'den').ok, true);
  assert.equal(check({ type: 'pfill', correct: 'nis' }, 'nis').ok, true);
  assert.equal(check({ type: 'pmcq', correct: 'ein Buch' }, 'liest').ok, false);
  assert.equal(check({ type: 'unknown' }, 1).ok, false);
});

test('diffLetters marks wrong, missing and extra letters', () => {
  assert.deepEqual(diffLetters('Bayern', 'Bayern'), 'Bayern'.split('').map(ch => ({ ch, ok: true })));
  const d = diffLetters('Bayern', 'Baiern');
  assert.equal(d[2].ok, false);
  assert.equal(d.filter(x => !x.ok).length, 1);
  assert.equal(diffLetters('Bayern', 'Bay').filter(x => !x.ok).length, 3);
  assert.equal(diffLetters('Bay', 'Bayern').filter(x => x.extra).length, 3);
  assert.equal(normalizeExact('  a  b '), 'a b');
});

test('spelling tasks: the keyboard\'s dashes, quotes and stray signs do not decide — letters and capitals do', () => {
  const q = { type: 'text', answer: { exact: true, accepted: ['Schleswig-Holstein'] } };
  const ok = s => check(q, s).ok;
  // every dash an iPad, a Mac or a pasted text can produce
  const dashes = [0x2D, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0x2E3A, 0x2E3B, 0xFE58, 0xFE63, 0xFF0D];
  for (const code of dashes) {
    const d = String.fromCodePoint(code);
    assert.equal(ok(`Schleswig${d}Holstein`), true, `dash U+${code.toString(16).toUpperCase()}`);
    assert.equal(ok(`Schleswig ${d} Holstein`), true, `dash U+${code.toString(16).toUpperCase()} with spaces`);
    assert.equal(normalizeExact(`Schleswig${d}Holstein`), 'Schleswig-Holstein');
  }
  assert.equal(ok('Schleswig--Holstein'), true, 'two hyphens (what the long dash is made from)');
  assert.equal(ok('Schleswig- Holstein'), true);
  assert.equal(ok('Schleswig­Hol​stein'), false, 'signs nobody sees are dropped — and then the hyphen is missing');
  assert.equal(ok('Schles­wig-Hol​stein'), true, 'a soft hyphen or a zero-width sign inside the word is nothing');
  assert.equal(ok('Schleswig-Holstein.'), true, 'the full stop of a double space');
  assert.equal(ok(' Schleswig-Holstein , '), true);
  assert.equal(ok('Schleswig – Holstein'), true, 'no-break spaces');
  // letters and capitals still count, and so does a hyphen left out
  for (const wrong of ['schleswig-holstein', 'Schleswig-holstein', 'Schleswig Holstein', 'SchleswigHolstein', 'Schleswig-Hollstein', 'Schleswig-Holstein-', 'Schleswig.Holstein', '-', '—', '.'])
    assert.equal(ok(wrong), false, wrong);
  // the solution shown is the plain spelling
  assert.equal(check(q, 'Schleswig–Holstein').expected, 'Schleswig-Holstein');

  // quotes and apostrophes: any kind is the straight one
  const g = { type: 'text', answer: { exact: true, accepted: ["Grimms' Märchen"] } };
  for (const a of [0x27, 0x2018, 0x2019, 0x201A, 0x201B, 0x02BC, 0x2032, 0xB4, 0x60])
    assert.equal(check(g, `Grimms${String.fromCodePoint(a)} Märchen`).ok, true, `apostrophe U+${a.toString(16).toUpperCase()}`);
  assert.equal(check(g, 'Grimms Märchen').ok, false);
  const s = { type: 'text', answer: { exact: true, accepted: ['"Einigkeit"'] } };
  for (const [l, r] of [[0x201E, 0x201C], [0x201C, 0x201D], [0xAB, 0xBB], [0xBB, 0xAB], [0x22, 0x22]])
    assert.equal(check(s, String.fromCodePoint(l) + 'Einigkeit' + String.fromCodePoint(r)).ok, true);
  // a decomposed umlaut (a + two dots) is the same letter
  assert.equal(check({ type: 'text', answer: { exact: true, accepted: ['Thüringen'] } }, 'Thüringen').ok, true);
  assert.equal(check({ type: 'text', answer: { exact: true, accepted: ['Thüringen'] } }, 'Thuringen').ok, false);
});

test('lenient typing: a long dash is a hyphen there too; everything else as in the old app', () => {
  const q = { type: 'text', answer: { accepted: ['Nord-Ostsee-Kanal'] } };
  for (const code of [0x2D, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212])
    assert.equal(check(q, `nord${String.fromCodePoint(code)}ostsee${String.fromCodePoint(code)}kanal`).ok, true, code.toString(16));
  assert.equal(check(q, 'Nord Ostsee Kanal').ok, true);
  assert.equal(check(q, 'Nordostseekanal').ok, false, 'as before');
  assert.equal(normalizeText('Nord–Ostsee'), normalizeText('Nord-Ostsee'));
  assert.equal(normalizeText('l’acqua'), normalizeText("l'acqua"));
});

test('every spelling answer in the content can be typed with any dash', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const files = [];
  const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.json')) files.push(p); } };
  const { fileURLToPath } = await import('node:url');
  walk(fileURLToPath(new URL('../content', import.meta.url)));
  let hyphenated = 0;
  const visit = o => {
    if (Array.isArray(o)) return o.forEach(visit);
    if (!o || typeof o !== 'object') return;
    if (o.type === 'text' && o.answer?.exact) {
      for (const a of o.answer.accepted || []) {
        assert.equal(check(o, a).ok, true, `${o.id}: its own answer`);
        assert.equal(check(o, a.toLowerCase()).ok, a === a.toLowerCase(), `${o.id}: capitals count`);
        if (!a.includes('-')) continue;
        hyphenated++;
        for (const d of ['–', '—', '‑', ' - ', '--']) assert.equal(check(o, a.split('-').join(d)).ok, true, `${o.id}: ${a} with ${JSON.stringify(d)}`);
        assert.equal(check(o, a.split('-').join(' ')).ok, false, `${o.id}: the hyphen left out`);
      }
    }
    Object.values(o).forEach(visit);
  };
  for (const f of files) visit(JSON.parse(readFileSync(f, 'utf8')));
  assert.ok(hyphenated >= 6, 'the hyphenated states are among them');
});

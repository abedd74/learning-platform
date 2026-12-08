// Converting units (lengths first): the rules, without a screen.
//
// A convert module (content/<id>/module.json, engine "convert") names its
// units — each with its size in the smallest one, a power of ten — and its
// levels. Its questions are worked out, not written: a random length in one
// form, to be typed in another. Three kinds:
//   single  one unit into another        3,72 m = ? cm · 450 cm = ? m
//   join    two units into one           3 m 72 cm = ? cm
//   split   one unit into two            372 cm = ? m ? cm
// A level says which pairs of units, whether numbers with a comma come up,
// and how many of a round's questions are zero traps (3,05 m · 0,7 m · 60 mm).
//
// Every length is kept as a whole number of the smallest unit ("base"), so
// nothing is ever rounded. Numbers are written the German way: "3,72".
//
// A round is calm from the start: no clock on the child's screen, a miss
// keeps the question (the screen shows the place-value table) until the right
// number is typed, and that question comes back once at the end of the round.
//
// Kept per child (storage.js): the finished rounds (conv_rounds_<P>) and the
// level a parent chose (conv_set_<P>).

export const KINDS = Object.freeze(['single', 'join', 'split']);
export const GROUPS = Object.freeze(['single', 'join', 'split', 'trap']);   // what a round is counted by
export const DEFAULTS = Object.freeze({ size: 10, single: 6, join: 2, split: 2 });
export const MAX_ANSWER_MS = 120000;   // one answer never counts for more: a child who was called away
export const ROUNDS_KEPT = 300;

const isPow10 = n => Number.isInteger(n) && n >= 1 && /^10*$/.test(String(n));
const digitsOf = n => String(n).length - 1;   // 100 → 2

/** The module's data, checked. Throws on data that cannot work. */
export function config(mod = {}) {
  const raw = Array.isArray(mod.units) ? mod.units : [];
  if (raw.length < 2) throw new Error('convert: "units" needs at least two units');
  for (const u of raw) {
    if (!u || typeof u.id !== 'string' || !/^[A-Za-zµ]{1,4}$/.test(u.id)) throw new Error('convert: a unit needs an "id" of 1 to 4 letters');
    if (!isPow10(u.base)) throw new Error(`convert: unit "${u.id}": "base" must be 1, 10, 100 … (its size in the smallest unit)`);
  }
  const units = raw.map(u => Object.freeze({ id: u.id, base: u.base })).sort((a, b) => b.base - a.base);
  if (new Set(units.map(u => u.id)).size !== units.length || new Set(units.map(u => u.base)).size !== units.length) throw new Error('convert: every unit needs its own "id" and its own "base"');
  if (units[units.length - 1].base !== 1) throw new Error('convert: the smallest unit has "base": 1');
  const byUnit = Object.fromEntries(units.map(u => [u.id, u]));

  const r = { ...DEFAULTS, ...(mod.round || {}) };
  if (!Number.isInteger(r.size) || r.size < 1 || r.size > 30) throw new Error('convert: round.size must be a whole number from 1 to 30');
  for (const k of KINDS) if (!Number.isInteger(r[k]) || r[k] < 0) throw new Error(`convert: round.${k} must be a whole number from 0`);
  if (r.single + r.join + r.split === 0) throw new Error('convert: a round needs at least one kind of question');

  const rawLevels = Array.isArray(mod.levels) ? mod.levels : [];
  if (!rawLevels.length) throw new Error('convert: "levels" needs at least one level');
  const levels = rawLevels.map(l => {
    if (!l || !Number.isInteger(l.id) || l.id < 1) throw new Error('convert: a level needs a whole number "id" from 1');
    if (!l.name || typeof l.name.de !== 'string' || !l.name.de) throw new Error(`convert: level ${l.id} needs a name`);
    if (!Array.isArray(l.pairs) || !l.pairs.length) throw new Error(`convert: level ${l.id} needs "pairs" of units`);
    const pairs = l.pairs.map(p => {
      if (!Array.isArray(p) || p.length !== 2 || !byUnit[p[0]] || !byUnit[p[1]]) throw new Error(`convert: level ${l.id}: a pair is two of the module's units`);
      if (byUnit[p[0]].base <= byUnit[p[1]].base) throw new Error(`convert: level ${l.id}: a pair names the bigger unit first ("${p[0]}", "${p[1]}")`);
      return Object.freeze([byUnit[p[0]], byUnit[p[1]]]);
    });
    const traps = l.traps ?? 0;
    if (!Number.isInteger(traps) || traps < 0 || traps > r.size) throw new Error(`convert: level ${l.id}: "traps" must be a whole number from 0 to round.size`);
    if (traps > 0 && l.comma !== true) throw new Error(`convert: level ${l.id}: zero traps need numbers with a comma ("comma": true)`);
    return Object.freeze({ id: l.id, name: Object.freeze({ de: l.name.de, it: l.name.it || '' }), pairs: Object.freeze(pairs), comma: l.comma === true, traps });
  });
  if (new Set(levels.map(l => l.id)).size !== levels.length) throw new Error('convert: every level needs its own "id"');
  const startLevel = mod.startLevel ?? levels[0].id;
  if (!levels.some(l => l.id === startLevel)) throw new Error('convert: "startLevel" must be the id of a level');

  return Object.freeze({
    units: Object.freeze(units), unit: id => byUnit[id] || null,
    levels: Object.freeze(levels), level: id => levels.find(l => l.id === id) || null,
    size: r.size, weights: Object.freeze({ single: r.single, join: r.join, split: r.split }), startLevel,
  });
}

/** The level of one child in one module: what a parent chose, if the module has it; else the module's start level. */
export function levelFor(cfg, setting, moduleId) {
  const chosen = setting?.level?.[moduleId];
  return cfg.level(chosen) || cfg.level(cfg.startLevel);
}

// ── numbers ────────────────────────────────────────────────────────────────

/** A length (whole number of the smallest unit) written in a unit: 3720 in m → "3,72"; 3000 → "3". */
export function fmt(base, unit) {
  const d = digitsOf(unit.base);
  if (!d) return String(base);
  const s = String(base).padStart(d + 1, '0');
  const frac = s.slice(-d).replace(/0+$/, '');
  return frac ? `${s.slice(0, -d)},${frac}` : s.slice(0, -d);
}

/**
 * What a child typed, read as a number: digits with at most one comma (a point is read as a comma).
 * Returns {int, scale} — the number is int / scale — or null when it is not a number.
 */
export function parseNumber(text) {
  const m = /^(\d*)(?:[.,](\d*))?$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const whole = m[1] || '', frac = m[2] || '';
  if (!(whole + frac) || (whole + frac).length > 12) return null;
  return { int: Number(whole + frac), scale: 10 ** frac.length };
}

/** A typed number in a unit as a length, or null when it is no number or finer than the smallest unit. "4,5" and "4,50" are the same. */
export function toBase(text, unit) {
  const p = parseNumber(text);
  if (!p) return null;
  const v = p.int * unit.base;
  return v % p.scale === 0 ? v / p.scale : null;
}

const wholeNumber = text => (/^\d{1,9}$/.test(String(text ?? '').trim()) ? Number(String(text).trim()) : null);

// ── questions ──────────────────────────────────────────────────────────────

const ri = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/** The ways a question is put: down "3,72 m = ? cm", up "372 cm = ? m", joinS "3 m 72 cm = ? cm", joinB "… = ? m", splitS "372 cm = ? m ? cm", splitB "3,72 m = ? m ? cm". */
export const FORMS = Object.freeze({ down: 'single', up: 'single', joinS: 'join', joinB: 'join', splitS: 'split', splitB: 'split' });

/** One question: `k` of the smaller unit S, seen with the bigger unit B. */
export function makeQuestion(form, B, S, k, trap = false) {
  const base = k * S.base;
  const ratio = B.base / S.base;
  const one = u => [{ n: fmt(base, u), unit: u.id }];
  const two = [{ n: String(Math.floor(k / ratio)), unit: B.id }, { n: String(k % ratio), unit: S.id }];
  const from = form === 'down' || form === 'splitB' ? one(B) : form === 'up' || form === 'splitS' ? one(S) : two;
  const to = form === 'down' || form === 'joinS' ? [S.id] : form === 'up' || form === 'joinB' ? [B.id] : [B.id, S.id];
  return { id: `${form}:${B.id}>${S.id}:${base}`, kind: FORMS[form], form, trap, pair: [B.id, S.id], base, from, to };
}

/** What a question is counted as at the end of a round and for the parents. */
export const groupOf = q => (q.trap ? 'trap' : q.kind);

/** Digits after the comma with no zero in front and none at the end: 7 · 72 · 725. */
function fullRest(rng, d) {
  for (;;) { const x = ri(rng, 10 ** (d - 1), 10 ** d - 1); if (x % 10 !== 0) return x; }
}

/** An ordinary question of a level (no zero trap). */
export function plainQuestion(level, kind, rng = Math.random) {
  const [B, S] = pick(rng, level.pairs);
  const r = B.base / S.base;
  if (!level.comma) {
    // whole numbers only: 7 dm = 70 cm · 80 cm = 8 dm · 3 dm 4 cm = 34 cm
    if (kind === 'single') return makeQuestion(rng() < 0.5 ? 'down' : 'up', B, S, (rng() < 0.7 ? ri(rng, 2, 20) : 10 * ri(rng, 2, 9)) * r);
    return makeQuestion(kind === 'join' ? 'joinS' : 'splitS', B, S, ri(rng, 1, 9) * r + ri(rng, 1, r - 1));
  }
  const d = digitsOf(r);
  if (kind === 'single') {
    // a quarter whole (7 dm = 700 mm), the rest with a comma and every digit after it (3,72 m = 372 cm)
    const k = rng() < 0.25 ? ri(rng, 2, 12) * r : ri(rng, 1, 9) * r + fullRest(rng, d);
    return makeQuestion(rng() < 0.5 ? 'down' : 'up', B, S, k);
  }
  const k = ri(rng, 1, 9) * r + fullRest(rng, d);
  if (kind === 'join') return makeQuestion(rng() < 0.6 ? 'joinS' : 'joinB', B, S, k);
  return makeQuestion(rng() < 0.7 ? 'splitS' : 'splitB', B, S, k);
}

/**
 * A zero trap of a level:
 *   inner  a zero right after the comma      3,05 m = 305 cm · 4 m 5 cm = 405 cm · 1,008 m = 1008 mm
 *   lead   nothing in front of the comma     0,7 m = 70 cm · 8 mm = 0,8 cm · 5 cm = 0,05 m
 *   tail   zeros to drop or to add           60 mm = 6 cm · 2,5 m = 250 cm
 */
export function trapQuestion(level, rng = Math.random) {
  let type = pick(rng, ['inner', 'inner', 'lead', 'lead', 'tail']);
  const wide = level.pairs.filter(([B, S]) => B.base / S.base >= 100);
  if (type === 'inner' && !wide.length) type = 'lead';
  const [B, S] = pick(rng, type === 'inner' ? wide : level.pairs);
  const r = B.base / S.base;
  if (type === 'inner') {
    const k = ri(rng, 1, 9) * r + ri(rng, 1, r / 10 - 1);
    return makeQuestion(pick(rng, ['down', 'up', 'joinS', 'joinB', 'splitS']), B, S, k, true);
  }
  if (type === 'lead') {
    const k = r === 10 || rng() < 0.5 ? ri(rng, 1, 9) * (r / 10) : ri(rng, 1, r - 1);
    return makeQuestion(pick(rng, ['down', 'up']), B, S, k, true);
  }
  if (r === 10 || rng() < 0.4) return makeQuestion('up', B, S, ri(rng, 2, 12) * r, true);
  return makeQuestion(pick(rng, ['down', 'up']), B, S, ri(rng, 1, 9) * r + ri(rng, 1, 9) * (r / 10), true);
}

/** How many questions of each kind for `n` places, by the round's weights (largest remainders first). */
export function shareKinds(n, weights) {
  const total = KINDS.reduce((s, k) => s + weights[k], 0);
  const exact = KINDS.map(k => ({ k, x: n * weights[k] / total }));
  const out = Object.fromEntries(exact.map(e => [e.k, Math.floor(e.x)]));
  let left = n - KINDS.reduce((s, k) => s + out[k], 0);
  for (const e of [...exact].sort((a, b) => (b.x - Math.floor(b.x)) - (a.x - Math.floor(a.x)))) { if (left <= 0) break; if (weights[e.k] > 0) { out[e.k]++; left--; } }
  return out;
}

/** The questions of one round at a level: its zero traps, the rest by kind; mixed, never one twice. */
export function pickRound(cfg, level, rng = Math.random) {
  const traps = Math.min(level.traps, cfg.size);
  const share = shareKinds(cfg.size - traps, cfg.weights);
  const makers = [...Array.from({ length: traps }, () => () => trapQuestion(level, rng)), ...KINDS.flatMap(k => Array.from({ length: share[k] }, () => () => plainQuestion(level, k, rng)))];
  const out = [], ids = new Set();
  for (const make of makers) {
    let q = make();
    for (let i = 0; i < 30 && ids.has(q.id); i++) q = make();
    ids.add(q.id); out.push(q);
  }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// ── answers ────────────────────────────────────────────────────────────────

/** The right answer, one text per field: ["372"] · ["3,72"] · ["3", "72"]. */
export function expected(q, cfg) {
  if (q.to.length === 1) return [fmt(q.base, cfg.unit(q.to[0]))];
  const [B, S] = q.to.map(cfg.unit);
  return [String(Math.floor(q.base / B.base)), String((q.base % B.base) / S.base)];
}

/** Is it right? One field: the same length, however it is written ("4,5" = "4,50"). Two fields: whole numbers, the smaller unit below one of the bigger. */
export function check(q, values, cfg) {
  if (q.to.length === 1) return toBase(values?.[0], cfg.unit(q.to[0])) === q.base;
  const [B, S] = q.to.map(cfg.unit);
  const b = wholeNumber(values?.[0]), s = wholeNumber(values?.[1]);
  return b !== null && s !== null && s * S.base < B.base && b * B.base + s * S.base === q.base;
}

/** The question as one line of text: "3 m 72 cm". */
export const fromText = q => q.from.map(p => `${p.n} ${p.unit}`).join(' ');
/** The solved question: "3,72 m = 372 cm" · "372 cm = 3 m 72 cm". */
export function solvedText(q, cfg) {
  const e = expected(q, cfg);
  return `${fromText(q)} = ${q.to.map((u, i) => `${e[i]} ${u}`).join(' ')}`;
}

/**
 * The place-value table of a question: one column for every power of ten from the biggest unit to the
 * smallest, the digits of the length in their places. A place is filled from the biggest unit or digit
 * in play down to the smallest; the rest stays empty. `from`/`to` mark the units of the question and of
 * the answer; `comma` is true on the column after which the comma of a one-unit answer stands; `ans`
 * marks the places the answer is read from; `cut` the column after which a two-unit answer parts.
 */
export function placeTable(q, cfg) {
  const top = cfg.units[0].base;
  const cols = [];
  for (let b = top; b >= 1; b /= 10) cols.push({ base: b, unit: cfg.units.find(u => u.base === b)?.id || '' });
  const s = String(q.base).padStart(cols.length, '0');
  const digits = [s.slice(0, s.length - (cols.length - 1)), ...s.slice(s.length - (cols.length - 1))];
  const inPlay = [...q.from.map(p => p.unit), ...q.to].map(id => cfg.unit(id).base);
  const filled = cols.filter((c, i) => Number(digits[i]) > 0).map(c => c.base);
  const hi = Math.max(...inPlay, ...filled), lo = Math.min(...inPlay, ...filled);
  const target = q.to.length === 1 ? cfg.unit(q.to[0]).base : null;
  const [big, small] = q.to.length === 2 ? q.to.map(id => cfg.unit(id).base) : [null, null];
  return cols.map((c, i) => {
    const digit = c.base <= hi && c.base >= lo ? digits[i] : '';
    return {
      unit: c.unit, digit,
      from: q.from.some(p => p.unit === c.unit), to: q.to.includes(c.unit),
      comma: target !== null && c.base === target && q.base % target !== 0,
      // the places that make up the answer: up to the target unit, and past it when the answer has a comma
      ans: digit !== '' && (target !== null ? c.base >= target || q.base % target !== 0 : c.base >= small),
      // two units asked for: the line after the bigger one parts the two numbers
      cut: big !== null && c.base === big,
    };
  });
}

// ── a round ────────────────────────────────────────────────────────────────

/**
 * One round. The screen calls show(now) when a question is on screen, answer(values, now) on ✓ and
 * next() once the question is solved. A wrong answer keeps the question until it is right; a question
 * missed at its first try comes back once at the end. `now` is a running clock in ms; the time is kept
 * for the parents and never shown to the child.
 */
export function createRound({ questions, cfg }) {
  const queue = questions.map(q => ({ ...q, retry: false }));
  const log = [];
  let index = 0, shownAt = null, solved = false, tries = 0, ms = 0;

  const current = () => queue[index] || null;
  return {
    current,
    get done() { return index >= queue.length; },
    get position() { return { at: Math.min(index + 1, queue.length), of: queue.length, first: questions.length }; },
    show(now) { if (current() && !solved) shownAt = now; },
    answer(values, now) {
      const q = current();
      if (!q) throw new Error('convert: the round is over');
      if (solved) throw new Error('convert: this question is answered');
      if (shownAt === null) throw new Error('convert: the question was not shown');
      const took = Math.max(0, Math.min(MAX_ANSWER_MS, Math.round(now - shownAt)));
      const ok = check(q, values, cfg);
      tries++; ms += took;
      if (tries === 1 && !q.retry) {
        log.push({ group: groupOf(q), ok, ms: took });
        if (!ok) queue.push({ ...q, retry: true });
      }
      if (ok) solved = true;
      else shownAt = now;
      return { ok, tries, expected: expected(q, cfg) };
    },
    next() {
      if (!solved) throw new Error('convert: answer first');
      index++; solved = false; tries = 0; shownAt = null;
      return index < queue.length;
    },
    /** Questions, those right at the first try, the time of all tries, and right/all per group: {trap: [1, 3]}. */
    result() {
      const groups = {};
      for (const e of log) { const g = groups[e.group] || (groups[e.group] = [0, 0]); g[1]++; if (e.ok) g[0]++; }
      return { n: questions.length, first: log.filter(e => e.ok).length, ms: Math.round(ms / 100) * 100, groups };
    },
  };
}

// ── what is kept ───────────────────────────────────────────────────────────

/** What is kept of a finished round: the module, the level, questions, right at the first try, time, and right/all per group. */
export function roundEntry(result, { ts, day, mod, lv }) {
  return { ts, day, mod, lv, n: result.n, first: result.first, ms: result.ms, g: result.groups };
}

const isRound = (r, mod) => r && typeof r === 'object' && Number.isInteger(r.n) && r.n > 0 && typeof r.day === 'string' && (mod === null || r.mod === mod);

/** The rounds with one more; the newest ROUNDS_KEPT stay. */
export function addRound(rounds, entry) {
  const all = { ...(rounds && typeof rounds === 'object' ? rounds : {}) };
  let id = entry.ts.toString(36);
  while (all[id]) id += 'x';
  all[id] = entry;
  const ids = Object.keys(all).sort((a, b) => (all[a]?.ts || 0) - (all[b]?.ts || 0));
  for (const k of ids.slice(0, Math.max(0, ids.length - ROUNDS_KEPT))) delete all[k];
  return all;
}

/** The rounds of one module, newest first. */
export function roundsOf(rounds, mod) {
  return Object.values(rounds || {}).filter(r => isRound(r, mod)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

/** For the parents: the rounds of one module by day and level, newest day first. */
export function byDay(rounds, mod) {
  const rows = {};
  for (const r of roundsOf(rounds, mod)) {
    const key = `${r.day}|${r.lv}`;
    const d = rows[key] || (rows[key] = { day: r.day, lv: r.lv, rounds: 0, n: 0, first: 0, ms: 0, g: {} });
    d.rounds++; d.n += r.n; d.first += r.first || 0; d.ms += r.ms || 0;
    for (const [name, pair] of Object.entries(r.g || {})) {
      if (!Array.isArray(pair)) continue;
      const g = d.g[name] || (d.g[name] = [0, 0]);
      g[0] += pair[0] || 0; g[1] += pair[1] || 0;
    }
  }
  return Object.values(rows).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : (a.lv || 0) - (b.lv || 0)));
}

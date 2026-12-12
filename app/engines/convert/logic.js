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
// The direct way (a switch of the parents, per child) is for a child who likes
// to race herself; the calm help after a miss stays as it is. It adds:
//   compare  a fourth kind: 3,05 m ○ 350 cm — she taps <, = or >
//   the time of the round and her best time at the end
//   the next level after two rounds in a row with 9 of 10 right at once
//   a kind she missed comes more often, until she gets it right again
//   a short extra round ("Fehlerrunde") of the kinds she missed
//
// Kept per child (storage.js): the finished rounds (conv_rounds_<P>), and the
// level and the way of playing (conv_set_<P>).

export const KINDS = Object.freeze(['single', 'join', 'split']);
export const GROUPS = Object.freeze(['single', 'join', 'split', 'trap', 'compare']);   // what a round is counted by
export const DEFAULTS = Object.freeze({ size: 10, single: 6, join: 2, split: 2, compare: 2 });
export const SIGNS = Object.freeze(['<', '=', '>']);
export const EXTRA_SIZE = 5;           // the questions of a Fehlerrunde
export const LEVEL_UP = Object.freeze({ rounds: 2, right: 9, of: 10 });   // two rounds in a row with 9 of 10 right at once
export const WEAK_LOOKBACK = 20;       // rounds looked at for the kinds she missed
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
  if (!Number.isInteger(r.compare) || r.compare < 0 || r.compare > r.size) throw new Error('convert: round.compare must be a whole number from 0 to round.size');

  const rawLevels = Array.isArray(mod.levels) ? mod.levels : [];
  if (!rawLevels.length) throw new Error('convert: "levels" needs at least one level');
  for (const l of rawLevels) {
    if (!l || !Number.isInteger(l.id) || l.id < 1) throw new Error('convert: a level needs a whole number "id" from 1');
    if (!l.name || typeof l.name.de !== 'string' || !l.name.de) throw new Error(`convert: level ${l.id} needs a name`);
  }
  if (new Set(rawLevels.map(l => l.id)).size !== rawLevels.length) throw new Error('convert: every level needs its own "id"');
  const trapsOf = l => {
    const traps = l.traps ?? 0;
    if (!Number.isInteger(traps) || traps < 0 || traps > r.size) throw new Error(`convert: level ${l.id}: "traps" must be a whole number from 0 to round.size`);
    return traps;
  };
  const nameOf = l => Object.freeze({ de: l.name.de, it: l.name.it || '' });
  // a level with its own pairs of units …
  const own = {};
  for (const l of rawLevels) {
    if ('mix' in l) continue;
    if (!Array.isArray(l.pairs) || !l.pairs.length) throw new Error(`convert: level ${l.id} needs "pairs" of units`);
    // a pair may say how often it comes up beside the others: ["km", "m", 2] is drawn twice as often
    const pairs = l.pairs.flatMap(p => {
      if (!Array.isArray(p) || p.length < 2 || p.length > 3 || !byUnit[p[0]] || !byUnit[p[1]]) throw new Error(`convert: level ${l.id}: a pair is two of the module's units`);
      if (byUnit[p[0]].base <= byUnit[p[1]].base) throw new Error(`convert: level ${l.id}: a pair names the bigger unit first ("${p[0]}", "${p[1]}")`);
      const often = p[2] ?? 1;
      if (!Number.isInteger(often) || often < 1 || often > 9) throw new Error(`convert: level ${l.id}: the third entry of a pair says how often it comes up, a whole number from 1 to 9`);
      const pair = Object.freeze([byUnit[p[0]], byUnit[p[1]]]);
      return Array.from({ length: often }, () => pair);
    });
    const traps = trapsOf(l);
    if (traps > 0 && l.comma !== true) throw new Error(`convert: level ${l.id}: zero traps need numbers with a comma ("comma": true)`);
    own[l.id] = Object.freeze({ id: l.id, name: nameOf(l), pairs: Object.freeze(pairs), comma: l.comma === true, traps, parts: null });
  }
  // … or a mixed one: every question is one of another level, taken by chance ("mix": [1, 2, 3])
  const levels = rawLevels.map(l => {
    if (!('mix' in l)) return own[l.id];
    if ('pairs' in l || 'comma' in l) throw new Error(`convert: level ${l.id}: a mixed level names other levels ("mix"), not pairs`);
    if (!Array.isArray(l.mix) || !l.mix.length || new Set(l.mix).size !== l.mix.length || l.mix.some(id => !own[id])) throw new Error(`convert: level ${l.id}: "mix" names levels of the module that have their own pairs`);
    const parts = l.mix.map(id => own[id]);
    const traps = trapsOf(l);
    if (traps > 0 && !parts.some(x => x.comma)) throw new Error(`convert: level ${l.id}: zero traps need a mixed-in level with a comma`);
    const pairs = [];
    for (const x of parts) for (const pr of x.pairs) if (!pairs.some(q => q[0] === pr[0] && q[1] === pr[1])) pairs.push(pr);
    return Object.freeze({ id: l.id, name: nameOf(l), pairs: Object.freeze(pairs), comma: parts.some(x => x.comma), traps, parts: Object.freeze(parts) });
  });
  // the place-value tables shown after a miss: each runs from a bigger unit to a smaller one; a question takes the first that holds its units
  const whole = Object.freeze([units[0], units[units.length - 1]]);
  const rawTables = mod.tables ?? [[whole[0].id, whole[1].id]];
  if (!Array.isArray(rawTables) || !rawTables.length) throw new Error('convert: "tables" needs at least one place-value table');
  const tables = rawTables.map(tb => {
    if (!Array.isArray(tb) || tb.length !== 2 || !byUnit[tb[0]] || !byUnit[tb[1]] || byUnit[tb[0]].base <= byUnit[tb[1]].base) throw new Error('convert: a place-value table runs from a bigger unit of the module to a smaller one (["km", "m"])');
    return Object.freeze([byUnit[tb[0]], byUnit[tb[1]]]);
  });
  const startLevel = mod.startLevel ?? levels[0].id;
  if (!levels.some(l => l.id === startLevel)) throw new Error('convert: "startLevel" must be the id of a level');

  return Object.freeze({
    units: Object.freeze(units), unit: id => byUnit[id] || null,
    levels: Object.freeze(levels), level: id => levels.find(l => l.id === id) || null,
    /** The level after this one (the next bigger id), or null after the last. */
    next: level => levels.filter(l => l.id > level.id).sort((a, b) => a.id - b.id)[0] || null,
    /** The place-value table for units from `hi` down to `lo` (sizes): [biggest unit, smallest unit] of the first table that holds both; else all units. */
    tableFor: (hi, lo) => tables.find(([a, b]) => a.base >= hi && b.base <= lo) || whole,
    size: r.size, weights: Object.freeze({ single: r.single, join: r.join, split: r.split }), compare: r.compare, startLevel,
  });
}

/** The level of one child in one module: what a parent chose or she reached, if the module has it; else the module's start level. */
export function levelFor(cfg, setting, moduleId) {
  const chosen = setting?.level?.[moduleId];
  return cfg.level(chosen) || cfg.level(cfg.startLevel);
}

/** Does this child play the module the direct way (time, record, levels that rise, compare)? */
export const isDirect = (setting, moduleId) => setting?.direct?.[moduleId] === true;

/** The setting with one thing changed for one module; everything else in it stays. */
export function withSetting(setting, moduleId, { level, direct } = {}, now = Date.now()) {
  const s = setting && typeof setting === 'object' ? setting : {};
  const out = { ...s, updatedAt: now, level: { ...(s.level || {}) } };
  if (level !== undefined) out.level[moduleId] = level;
  if (direct !== undefined) {
    out.direct = { ...(s.direct || {}) };
    if (direct) out.direct[moduleId] = true; else delete out.direct[moduleId];
  }
  return out;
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
export const groupOf = q => (q.kind === 'compare' ? 'compare' : q.trap ? 'trap' : q.kind);

/** Digits after the comma with no zero in front and none at the end: 7 · 72 · 725. */
function fullRest(rng, d) {
  for (;;) { const x = ri(rng, 10 ** (d - 1), 10 ** d - 1); if (x % 10 !== 0) return x; }
}

/** The part after the comma: every place filled (7 · 72) — and where there are three places, one, two or three of them (2,5 km · 1,75 km · 3,457 km). */
function restOf(rng, d) {
  if (d < 3) return fullRest(rng, d);
  const places = ri(rng, 1, d);
  return fullRest(rng, places) * 10 ** (d - places);
}

/** An ordinary question of a level (no zero trap). */
export function plainQuestion(level, kind, rng = Math.random) {
  if (level.parts) level = pick(rng, level.parts);
  let [B, S] = pick(rng, level.pairs);
  let r = B.base / S.base;
  if (!level.comma) {
    // whole numbers only: 7 dm = 70 cm · 80 cm = 8 dm · 3 km = 3000 m
    if (kind === 'single') return makeQuestion(rng() < 0.5 ? 'down' : 'up', B, S, (rng() < 0.7 ? ri(rng, 2, 20) : 10 * ri(rng, 2, 9)) * r);
    // two units: with neighbours (3 dm 4 cm = 34 cm) where the level has them; a wider pair never leaves a place to fill with a zero (3 km 450 m, not 3 km 45 m)
    const near = level.pairs.filter(([b, s]) => b.base / s.base === 10);
    if (r > 10 && near.length) { [B, S] = pick(rng, near); r = 10; }
    return makeQuestion(kind === 'join' ? 'joinS' : 'splitS', B, S, ri(rng, 1, 9) * r + ri(rng, r / 10, r - 1));
  }
  const d = digitsOf(r);
  if (kind === 'single') {
    // a quarter whole (7 dm = 700 mm), the rest with a comma and every digit after it (3,72 m = 372 cm)
    const k = rng() < 0.25 ? ri(rng, 2, 12) * r : ri(rng, 1, 9) * r + restOf(rng, d);
    return makeQuestion(rng() < 0.5 ? 'down' : 'up', B, S, k);
  }
  const k = ri(rng, 1, 9) * r + restOf(rng, d);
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
  if (level.parts) level = pick(rng, level.parts.filter(l => l.comma));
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

/**
 * Which is longer? Two lengths in two units, to be joined by <, = or >: 3,5 m ○ 350 cm.
 * The second length is the same, or a classic slip: the same digits ten times too big or too small
 * (0,7 m ○ 7 cm), one step beside it (3 dm ○ 25 cm) — and at a level with zero traps the zero moved or
 * dropped (3,05 m ○ 350 cm · 3,05 m ○ 35 cm).
 */
export function compareQuestion(level, rng = Math.random) {
  if (level.parts) level = pick(rng, level.parts);
  const wide = level.pairs.filter(([B, S]) => B.base / S.base >= 100);
  let type = !level.comma ? 'whole' : level.traps > 0 && rng() < 0.6 ? pick(rng, ['inner', 'lead']) : 'comma';
  if (type === 'inner' && !wide.length) type = 'lead';
  const [B, S] = pick(rng, type === 'inner' ? wide : level.pairs);
  const r = B.base / S.base;
  let k, slips;   // k of the smaller unit is the length written in the bigger one; a slip is what it is mistaken for
  if (type === 'inner') {
    const a = ri(rng, 1, 9), b = ri(rng, 1, r / 10 - 1);
    k = a * r + b;                                    // 3,05 m = 305 cm
    slips = [a * r + b * 10, a * (r / 10) + b];       // 350 cm · 35 cm
  } else if (type === 'lead') {
    k = ri(rng, 1, 9) * (r / 10);                     // 0,7 m = 70 cm
    slips = k % 10 === 0 ? [k / 10, k * 10] : [k * 10];
  } else {
    const d = digitsOf(r);
    k = type === 'whole' ? ri(rng, 2, 12) * r : ri(rng, 1, 9) * r + (rng() < 0.5 ? ri(rng, 1, 9) * (r / 10) : fullRest(rng, d));
    const step = ri(rng, 1, 9) * (type === 'whole' ? r / 10 : 10 ** ri(rng, 0, d - 1));
    slips = [k * 10, k + step, k - step];
    if (k % 10 === 0) slips.push(k / 10);
  }
  const other = rng() < 0.34 ? k : pick(rng, slips);
  const big = { n: fmt(k * S.base, B), unit: B.id, base: k * S.base };
  const small = { n: fmt(other * S.base, S), unit: S.id, base: other * S.base };
  const [left, right] = rng() < 0.5 ? [big, small] : [small, big];
  return { id: `cmp:${left.unit}:${left.base}:${right.unit}:${right.base}`, kind: 'compare', form: 'cmp', trap: type === 'inner' || type === 'lead', pair: [B.id, S.id],
    left, right, sign: left.base < right.base ? '<' : left.base > right.base ? '>' : '=', from: [left, right], to: [] };
}

/** How many questions of each kind for `n` places, by the round's weights (largest remainders first; with `rng`, chance decides between equal ones). */
export function shareKinds(n, weights, rng = null) {
  const total = KINDS.reduce((s, k) => s + weights[k], 0);
  const exact = KINDS.map(k => ({ k, x: n * weights[k] / total, tie: rng ? rng() : 0 }));
  const out = Object.fromEntries(exact.map(e => [e.k, Math.floor(e.x)]));
  let left = n - KINDS.reduce((s, k) => s + out[k], 0);
  const rest = e => Math.round((e.x - Math.floor(e.x)) * 1e9);
  for (const e of [...exact].sort((a, b) => rest(b) - rest(a) || b.tie - a.tie)) { if (left <= 0) break; if (weights[e.k] > 0) { out[e.k]++; left--; } }
  return out;
}

/**
 * How many questions of each group make a round at a level. The calm way: the level's zero traps, the
 * rest by the weights of the three kinds. The direct way adds the compare questions, and a group she
 * missed (`weak`) gets more room: a kind counts double, one more compare, two more zero traps.
 */
export function composition(cfg, level, { direct = false, weak = [] } = {}, rng = null) {
  const size = cfg.size;
  const w = direct ? new Set(weak) : new Set();
  let trap = Math.min(level.traps, size);
  let compare = direct ? Math.min(cfg.compare, size - trap) : 0;
  if (trap > 0 && w.has('trap')) trap = Math.max(trap, Math.min(trap + 2, size - compare - 1));
  if (compare > 0 && w.has('compare')) compare = Math.min(compare + 1, size - trap);
  const weights = Object.fromEntries(KINDS.map(k => [k, cfg.weights[k] * (w.has(k) ? 2 : 1)]));
  return { ...shareKinds(size - trap - compare, weights, direct ? rng : null), trap, compare };
}

const makerOf = (level, group, rng) => (group === 'compare' ? () => compareQuestion(level, rng) : group === 'trap' && level.comma ? () => trapQuestion(level, rng) : () => plainQuestion(level, KINDS.includes(group) ? group : 'single', rng));

/** Questions from their makers: never one twice, then mixed. */
function draw(makers, rng) {
  const out = [], ids = new Set();
  for (const make of makers) {
    let q = make();
    for (let i = 0; i < 30 && ids.has(q.id); i++) q = make();
    ids.add(q.id); out.push(q);
  }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** The questions of one round at a level (see composition); mixed, never one twice. */
export function pickRound(cfg, level, rng = Math.random, opts = {}) {
  const c = composition(cfg, level, opts, rng);
  return draw(['trap', 'compare', ...KINDS].flatMap(g => Array.from({ length: c[g] }, () => makerOf(level, g, rng))), rng);
}

/** A Fehlerrunde: a few questions of the level, only of the groups she missed, in turn. */
export function pickExtra(cfg, level, groups, rng = Math.random, n = EXTRA_SIZE) {
  const gs = GROUPS.filter(g => (groups || []).includes(g));
  if (!gs.length) return [];
  return draw(Array.from({ length: n }, (_, i) => makerOf(level, gs[i % gs.length], rng)), rng);
}

// ── answers ────────────────────────────────────────────────────────────────

/** The right answer, one text per field: ["372"] · ["3,72"] · ["3", "72"]. */
export function expected(q, cfg) {
  if (q.kind === 'compare') return [q.sign];
  if (q.to.length === 1) return [fmt(q.base, cfg.unit(q.to[0]))];
  const [B, S] = q.to.map(cfg.unit);
  return [String(Math.floor(q.base / B.base)), String((q.base % B.base) / S.base)];
}

/** Is it right? One field: the same length, however it is written ("4,5" = "4,50"). Two fields: whole numbers, the smaller unit below one of the bigger. */
export function check(q, values, cfg) {
  if (q.kind === 'compare') return values?.[0] === q.sign;
  if (q.to.length === 1) return toBase(values?.[0], cfg.unit(q.to[0])) === q.base;
  const [B, S] = q.to.map(cfg.unit);
  const b = wholeNumber(values?.[0]), s = wholeNumber(values?.[1]);
  return b !== null && s !== null && s * S.base < B.base && b * B.base + s * S.base === q.base;
}

/** The question as one line of text: "3 m 72 cm" · "3,05 m ○ 350 cm". */
export const fromText = q => (q.kind === 'compare' ? `${q.left.n} ${q.left.unit} ○ ${q.right.n} ${q.right.unit}` : q.from.map(p => `${p.n} ${p.unit}`).join(' '));
/** The two lengths of a compare question in one unit, the smaller of the two: {unit: "cm", left: "305", right: "350"}. */
export function sameUnit(q, cfg) {
  const u = [q.left.unit, q.right.unit].map(cfg.unit).sort((a, b) => a.base - b.base)[0];
  return { unit: u.id, left: fmt(q.left.base, u), right: fmt(q.right.base, u) };
}
/** The solved question: "3,72 m = 372 cm" · "372 cm = 3 m 72 cm" · "305 cm < 350 cm" (a compare question: in one unit). */
export function solvedText(q, cfg) {
  if (q.kind === 'compare') { const s = sameUnit(q, cfg); return `${s.left} ${s.unit} ${q.sign} ${s.right} ${s.unit}`; }
  const e = expected(q, cfg);
  return `${fromText(q)} = ${q.to.map((u, i) => `${e[i]} ${u}`).join(' ')}`;
}

const PLACES = ['E', 'Z', 'H', 'T', 'ZT', 'HT'];   // ones, tens, hundreds … of a unit that heads more than one column

/**
 * The place-value table of a question: one column for every power of ten from the biggest unit of its
 * table (see `tables` in config) to the smallest, the digits of the length in their places. A place is
 * filled from the biggest unit or digit in play down to the smallest; the rest stays empty. `from`/`to`
 * mark the units of the question and of the answer; `comma` is true on the column after which the comma
 * of a one-unit answer stands; `ans` marks the places the answer is read from; `cut` the column after
 * which a two-unit answer parts.
 * Columns between two units have no unit of their own (km · · m): they belong to the unit below them.
 * `group` is that unit, `label` what stands over the column — the unit, or H, Z, E where a unit heads
 * several columns — and `span` on the first column of a group says how many columns it heads (else 0).
 */
export function placeTable(q, cfg) {
  const inPlay = [...q.from.map(p => p.unit), ...q.to].map(id => cfg.unit(id).base);
  let [top, bottom] = cfg.tableFor(Math.max(...inPlay), Math.min(...inPlay));
  if (q.base % bottom.base !== 0) [top, bottom] = [cfg.units[0], cfg.units[cfg.units.length - 1]];
  const cols = [];
  for (let b = top.base; b >= bottom.base; b /= 10) cols.push({ base: b, unit: cfg.units.find(u => u.base === b)?.id || '' });
  let start = 0;
  cols.forEach((c, i) => {
    if (!c.unit) return;
    for (let j = start; j <= i; j++) Object.assign(cols[j], { group: c.unit, label: i === start ? c.unit : PLACES[i - j] || '', span: j === start ? i - start + 1 : 0 });
    start = i + 1;
  });
  const s = String(q.base / bottom.base).padStart(cols.length, '0');
  const digits = [s.slice(0, s.length - (cols.length - 1)), ...s.slice(s.length - (cols.length - 1))];
  const filled = cols.filter((c, i) => Number(digits[i]) > 0).map(c => c.base);
  const hi = Math.max(...inPlay, ...filled), lo = Math.min(...inPlay, ...filled);
  const target = q.to.length === 1 ? cfg.unit(q.to[0]).base : null;
  const [big, small] = q.to.length === 2 ? q.to.map(id => cfg.unit(id).base) : [null, null];
  return cols.map((c, i) => {
    const digit = c.base <= hi && c.base >= lo ? digits[i] : '';
    return {
      unit: c.unit, group: c.group, label: c.label, span: c.span, digit,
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

/** What is kept of a finished round: the module, the level, questions, right at the first try, time, and right/all per group; `x: 1` marks a Fehlerrunde. */
export function roundEntry(result, { ts, day, mod, lv, extra = false }) {
  const e = { ts, day, mod, lv, n: result.n, first: result.first, ms: result.ms, g: result.groups };
  if (extra) e.x = 1;
  return e;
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

// ── the direct way: record, levels that rise, kinds that come back ─────────

/** A whole round of the module (not a Fehlerrunde). */
export const isFullRound = (r, cfg) => !!r && !r.x && r.n === cfg.size;
/** 9 of 10 right at the first try, or better. */
export const goodRound = r => (r.first || 0) * LEVEL_UP.of >= r.n * LEVEL_UP.right;

/** The whole rounds of one module, newest first (the start page and the tile speak of these). */
export const fullRounds = (rounds, mod, cfg) => roundsOf(rounds, mod).filter(r => isFullRound(r, cfg));

/**
 * How many good whole rounds in a row she has at this level, counted back from the newest.
 * `list` is roundsOf() (newest first); rounds up to `since` — the moment the level or the way of
 * playing was last set — do not count, and a Fehlerrunde neither counts nor breaks the row.
 */
export function goodInARow(cfg, level, list, since = 0) {
  let n = 0;
  for (const r of list) {
    if (!isFullRound(r, cfg)) continue;
    if (!(r.ts > since) || r.lv !== level.id || !goodRound(r)) break;
    n++;
  }
  return n;
}

/** The level she moves to now, or null: the next one after LEVEL_UP.rounds good rounds in a row. */
export function levelAfter(cfg, level, list, since = 0) {
  return goodInARow(cfg, level, list, since) >= LEVEL_UP.rounds ? cfg.next(level) : null;
}

/** Her best time for a whole round at a level, in ms; null when there is none. */
export function bestTime(cfg, list, lv) {
  let best = null;
  for (const r of list) if (isFullRound(r, cfg) && r.lv === lv && r.ms > 0 && (best === null || r.ms < best)) best = r.ms;
  return best;
}

/** The groups she missed the last time they came up (newest first in `list`): these come more often. */
export function weakGroups(list) {
  const seen = new Set(), weak = [];
  for (const r of list.slice(0, WEAK_LOOKBACK)) {
    for (const g of GROUPS) {
      const pair = r.g?.[g];
      if (seen.has(g) || !Array.isArray(pair) || !(pair[1] > 0)) continue;
      seen.add(g);
      if ((pair[0] || 0) < pair[1]) weak.push(g);
    }
  }
  return weak;
}

/** 47300 → "47,3 s" · 102400 → "1:42 min" */
export function clock(ms) {
  if (ms < 60000) return `${(Math.round(ms / 100) / 10).toFixed(1).replace('.', ',')} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
}

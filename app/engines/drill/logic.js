// The speed drill's rules, without a screen.
//
// A drill module (content/<id>/module.json, engine "drill") names the times
// tables in scope. Its questions are worked out, not written: every product
// "table · factor" and "factor · table" is one fact. A round is ten of them,
// typed in as fast as the child can; the result is the time plus a penalty
// for every mistake, and the child's own best is the thing to beat.
//
// Kept per child (storage.js): the finished rounds (mul_rounds_<P>), numbers
// per fact (mul_facts_<P>) and the tables a parent chose (mul_set_<P>).
//
// Since 2026-12-08 a module can run calm ("mode": "calm"): five questions, no
// clock on the child's screen, no count of mistakes. A wrong answer brings
// help (the row of the table) and the child types the right number herself;
// the round ends with stars. Calm rounds are kept apart (mul_calm_<P>), so
// the records of the timed rounds stay what they are. The timed round below
// is untouched and runs when the module says "timed".

export const DEFAULTS = Object.freeze({ size: 10, penaltySeconds: 5, fastSeconds: 3, slowSeconds: 5, showAnswerMs: 2000 });
// The calm round ("mode": "calm" in the module file): no clock on the child's screen, a short round, and a
// question missed last time comes back in the next round — at most `repeats` of them, without a word about it.
export const MODES = Object.freeze(['timed', 'calm']);
export const CALM_DEFAULTS = Object.freeze({ size: 5, repeats: 2 });
export const MAX_ANSWER_MS = 60000;   // one answer never counts for more: a child who was called away
export const ROUNDS_KEPT = 300;
export const LAST_KEPT = 3;           // answer times remembered per fact
const WRONG_COUNTS_AS_MS = 10000;     // how slow a wrong answer counts when facts are ranked

const isTable = n => Number.isInteger(n) && n >= 0 && n <= 20;
const uniqSorted = list => [...new Set(list)].sort((a, b) => a - b);

/** The module's data, checked and with the standard values filled in. Throws on data that cannot work. */
export function config(mod = {}) {
  const tables = uniqSorted(Array.isArray(mod.tables) ? mod.tables : []);
  if (!tables.length || !tables.every(isTable)) throw new Error('drill: "tables" must be a list of whole numbers from 0 to 20');
  const offer = uniqSorted([...(Array.isArray(mod.offer) ? mod.offer : []), ...tables]);
  if (!offer.every(isTable)) throw new Error('drill: "offer" must be a list of whole numbers from 0 to 20');
  const from = mod.factors?.from ?? 1, to = mod.factors?.to ?? 10;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 20 || from >= to) throw new Error('drill: "factors" needs whole numbers from < to, within 0 to 20');
  const r = { ...DEFAULTS, ...(mod.round || {}) };
  for (const k of Object.keys(DEFAULTS)) if (!(typeof r[k] === 'number' && r[k] > 0)) throw new Error(`drill: round.${k} must be a number above 0`);
  if (!Number.isInteger(r.size) || r.size > 30) throw new Error('drill: round.size must be a whole number up to 30');
  if (r.fastSeconds >= r.slowSeconds) throw new Error('drill: round.fastSeconds must be below round.slowSeconds');
  const mode = mod.mode ?? 'timed';
  if (!MODES.includes(mode)) throw new Error('drill: "mode" must be "timed" or "calm"');
  const c = { ...CALM_DEFAULTS, ...(mod.calm || {}) };
  if (!Number.isInteger(c.size) || c.size < 1 || c.size > 30) throw new Error('drill: calm.size must be a whole number from 1 to 30');
  if (!Number.isInteger(c.repeats) || c.repeats < 0 || c.repeats > c.size) throw new Error('drill: calm.repeats must be a whole number from 0 to calm.size');
  return Object.freeze({ tables, offer, from, to, size: r.size, penaltyMs: Math.round(r.penaltySeconds * 1000), fastMs: Math.round(r.fastSeconds * 1000),
    slowMs: Math.round(r.slowSeconds * 1000), showAnswerMs: Math.round(r.showAnswerMs), mode, calmSize: c.size, calmRepeats: c.repeats });
}

/** The tables for one child: what a parent chose, as far as the module offers it; else the module's own list. */
export function tablesFor(cfg, setting) {
  const chosen = uniqSorted((Array.isArray(setting?.tables) ? setting.tables : []).filter(n => cfg.offer.includes(n)));
  return chosen.length ? chosen : cfg.tables;
}

/** The name of a set of tables, as kept with a round: "2,4,5". Records are compared within one set only. */
export const setId = tables => uniqSorted(tables).join(',');

export const factId = (a, b) => `${a}x${b}`;

/** Every question of these tables, both orders ("7 · 4" and "4 · 7"), each once. */
export function factsFor(tables, { from, to }) {
  const out = new Map();
  for (const t of uniqSorted(tables)) {
    for (let f = from; f <= to; f++) {
      out.set(factId(t, f), { id: factId(t, f), a: t, b: f });
      out.set(factId(f, t), { id: factId(f, t), a: f, b: t });
    }
  }
  return [...out.values()];
}

/** How often a fact is drawn compared with the others: 3 after a recent mistake, 2 after a slow answer, else 1. */
export function weightOf(stat, cfg) {
  const last = Array.isArray(stat?.l) ? stat.l : [];
  if (last.some(v => v < 0)) return 3;
  if (last.some(v => v >= cfg.slowMs)) return 2;
  return 1;
}

/** The questions of one round: drawn at random, never one twice; weak and slow facts a little more often. */
export function pickRound(facts, stats, cfg, rng = Math.random, size = cfg.size) {
  const pool = facts.map(f => ({ f, w: weightOf(stats?.[f.id], cfg) }));
  const out = [];
  while (out.length < size && pool.length) {
    let r = rng() * pool.reduce((s, p) => s + p.w, 0);
    let i = 0;
    while (i < pool.length - 1 && r >= pool[i].w) { r -= pool[i].w; i++; }
    out.push(pool.splice(i, 1)[0].f);
  }
  return out;
}

/**
 * One round. The screen calls show(now) when a question is on screen, answer(value, now)
 * on ✓ and next() when the feedback is over. A wrong answer brings the question back at
 * the end, so a finished round has every question right once. `now` is a running clock
 * in ms (performance.now()).
 */
export function createRound({ questions, cfg }) {
  const queue = questions.map(q => ({ ...q, retry: false }));
  const log = [];
  let index = 0, shownAt = null, answered = false, ms = 0, err = 0;

  const current = () => queue[index] || null;
  return {
    current,
    get done() { return index >= queue.length; },
    get position() { return { at: Math.min(index + 1, queue.length), of: queue.length, first: questions.length }; },
    /** The question is on screen (again): its clock starts now. */
    show(now) { if (current() && !answered) shownAt = now; },
    answer(value, now) {
      const q = current();
      if (!q) throw new Error('drill: the round is over');
      if (answered) throw new Error('drill: this question is answered');
      if (shownAt === null) throw new Error('drill: the question was not shown');
      const took = Math.max(0, Math.min(MAX_ANSWER_MS, Math.round(now - shownAt)));
      const correct = q.a * q.b;
      const ok = String(value).trim() !== '' && Number(value) === correct;
      answered = true; ms += took;
      log.push({ id: q.id, ms: took, ok, retry: q.retry });
      if (!ok) { err++; queue.push({ ...q, retry: true }); }
      return { ok, correct, ms: took };
    },
    next() {
      if (!answered) throw new Error('drill: answer first');
      index++; answered = false; shownAt = null;
      return index < queue.length;
    },
    /** Time, mistakes, result (time + penalty per mistake) and the quick answers, once the round is done. */
    result() {
      const firsts = log.filter(e => !e.retry);
      const time = Math.round(ms / 100) * 100;
      return { n: questions.length, ms: time, err, res: time + err * cfg.penaltyMs, fast: firsts.filter(e => e.ok && e.ms < cfg.fastMs).length, items: firsts.map(({ id, ms, ok }) => ({ id, ms, ok })) };
    },
  };
}

// ── the calm round ─────────────────────────────────────────────────────────

const missedLast = stat => Array.isArray(stat?.l) && stat.l.length > 0 && stat.l[stat.l.length - 1] < 0;

/**
 * The questions of a calm round: up to `calmRepeats` questions whose last first answer was wrong
 * (so a missed question comes back soon), the rest drawn as in every round; mixed, never one twice.
 */
export function pickCalmRound(facts, stats, cfg, rng = Math.random) {
  const shuffled = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const again = shuffled(facts.filter(f => missedLast(stats?.[f.id]))).slice(0, Math.min(cfg.calmRepeats, cfg.calmSize));
  const taken = new Set(again.map(f => f.id));
  const rest = pickRound(facts.filter(f => !taken.has(f.id)), stats, cfg, rng, cfg.calmSize - again.length);
  return shuffled([...again, ...rest]);
}

/**
 * The help after a miss: the row of the question's table ("5, 10, 15 …") and which number of it is the answer.
 * The table is the factor that is one of the child's tables (the second factor when both are): 7 · 5 and 5 · 7
 * are both "the 7th number of the row of 5". `at` is the place in `row`, -1 when the row does not hold it.
 */
export function helpFor(q, tables, cfg) {
  const mine = n => tables.includes(n);
  const table = mine(q.b) ? q.b : mine(q.a) ? q.a : q.b;
  const steps = table === q.b ? q.a : q.b;
  const row = [];
  for (let f = Math.max(1, cfg.from); f <= cfg.to; f++) row.push({ f, v: table * f });
  return { table, steps, row, at: row.findIndex(c => c.f === steps) };
}

/**
 * One calm round. As createRound, but a wrong answer does not end the question: it stays (the screen shows
 * the help) until the right number is typed, so every question ends right and nothing comes back at the end.
 * The clock runs unseen, for the parents; only the first answer to a question goes into the numbers per fact.
 */
export function createCalmRound({ questions }) {
  const log = [];
  let index = 0, shownAt = null, solved = false, tries = 0, ms = 0;

  const current = () => questions[index] || null;
  return {
    current,
    get done() { return index >= questions.length; },
    /** `stars`: the questions that ended right so far. */
    get position() { return { at: Math.min(index + 1, questions.length), of: questions.length, stars: index + (solved ? 1 : 0) }; },
    show(now) { if (current() && !solved) shownAt = now; },
    answer(value, now) {
      const q = current();
      if (!q) throw new Error('drill: the round is over');
      if (solved) throw new Error('drill: this question is answered');
      if (shownAt === null) throw new Error('drill: the question was not shown');
      const took = Math.max(0, Math.min(MAX_ANSWER_MS, Math.round(now - shownAt)));
      const correct = q.a * q.b;
      const ok = String(value).trim() !== '' && Number(value) === correct;
      tries++; ms += took;
      if (tries === 1) log.push({ id: q.id, ms: took, ok });
      if (ok) solved = true;
      else shownAt = now;   // the next try is timed from here, with the help on screen
      return { ok, correct, ms: took, tries };
    },
    next() {
      if (!solved) throw new Error('drill: answer first');
      index++; solved = false; tries = 0; shownAt = null;
      return index < questions.length;
    },
    /** Questions (= stars), the time of all tries, the questions right at the first try, and the first answers. */
    result() {
      return { n: questions.length, ms: Math.round(ms / 100) * 100, first: log.filter(e => e.ok).length, items: log.map(({ id, ms, ok }) => ({ id, ms, ok })) };
    },
  };
}

/** What is kept of a finished calm round. */
export function calmEntry(result, { ts, day, set }) {
  return { ts, day, set, n: result.n, ms: result.ms, first: result.first };
}

const isCalm = r => r && typeof r === 'object' && Number.isInteger(r.n) && r.n > 0 && typeof r.day === 'string';

/** The calm rounds with one more; the newest ROUNDS_KEPT stay. */
export function addCalmRound(rounds, entry) {
  const all = { ...(rounds && typeof rounds === 'object' ? rounds : {}) };
  let id = entry.ts.toString(36);
  while (all[id]) id += 'x';
  all[id] = entry;
  const ids = Object.keys(all).sort((a, b) => (all[a]?.ts || 0) - (all[b]?.ts || 0));
  for (const k of ids.slice(0, Math.max(0, ids.length - ROUNDS_KEPT))) delete all[k];
  return all;
}

/** The stars of the calm rounds (one per question of a finished round), of all days or of one. */
export function starsOf(rounds, day = null) {
  let n = 0;
  for (const r of Object.values(rounds || {})) if (isCalm(r) && (day === null || r.day === day)) n += r.n;
  return n;
}

/** For the parents: the calm rounds day by day, newest day first. */
export function calmByDay(rounds) {
  const days = {};
  for (const r of Object.values(rounds || {})) {
    if (!isCalm(r)) continue;
    const d = days[r.day] || (days[r.day] = { day: r.day, rounds: 0, n: 0, first: 0, ms: 0, sets: new Set() });
    d.rounds++; d.n += r.n; d.first += r.first || 0; d.ms += r.ms || 0; d.sets.add(r.set);
  }
  return Object.values(days).sort((a, b) => (a.day < b.day ? 1 : -1)).map(d => ({ ...d, sets: [...d.sets].sort() }));
}

/** The numbers per fact after a round: only the first answer to a question counts, not the repeat after a mistake. */
export function applyToFacts(stats, items, ts, cfg) {
  const out = { ...(stats && typeof stats === 'object' ? stats : {}) };
  for (const it of items) {
    const s = out[it.id] && typeof out[it.id] === 'object' ? out[it.id] : {};
    out[it.id] = {
      n: (s.n || 0) + 1, w: (s.w || 0) + (it.ok ? 0 : 1), ms: (s.ms || 0) + (it.ok ? it.ms : 0), f: (s.f || 0) + (it.ok && it.ms < cfg.fastMs ? 1 : 0), t: ts,
      l: [...(Array.isArray(s.l) ? s.l : []), it.ok ? it.ms : -Math.max(1, it.ms)].slice(-LAST_KEPT),
    };
  }
  return out;
}

/** What is kept of a finished round. */
export function roundEntry(result, { ts, day, set }) {
  return { ts, day, set, n: result.n, ms: result.ms, err: result.err, res: result.res, fast: result.fast };
}

const sameKind = (r, set, n) => r && typeof r === 'object' && r.set === set && r.n === n && typeof r.res === 'number';

/** The best (lowest) result so far with these tables and this many questions, or null. */
export function bestOf(rounds, set, n) {
  let best = null;
  for (const r of Object.values(rounds || {})) if (sameKind(r, set, n) && (best === null || r.res < best)) best = r.res;
  return best;
}

/** The rounds with one more: the newest ROUNDS_KEPT stay, and the best round of every set of tables for good. */
export function addRound(rounds, entry) {
  const all = { ...(rounds && typeof rounds === 'object' ? rounds : {}) };
  let id = entry.ts.toString(36);
  while (all[id]) id += 'x';
  all[id] = entry;
  const ids = Object.keys(all).sort((a, b) => (all[a]?.ts || 0) - (all[b]?.ts || 0));
  const keep = new Set();
  const best = {};
  for (const k of ids) {
    const r = all[k];
    if (!r || typeof r.res !== 'number') continue;
    const kind = `${r.set}|${r.n}`;
    if (!best[kind] || r.res < all[best[kind]].res) best[kind] = k;
  }
  for (const k of Object.values(best)) keep.add(k);
  let extra = ids.length - ROUNDS_KEPT;
  for (const k of ids) { if (extra <= 0) break; if (keep.has(k)) continue; delete all[k]; extra--; }
  return all;
}

/** For the parents: the rounds day by day, newest day first. */
export function byDay(rounds) {
  const days = {};
  for (const r of Object.values(rounds || {})) {
    if (!r || typeof r.res !== 'number' || !r.day) continue;
    const d = days[r.day] || (days[r.day] = { day: r.day, rounds: 0, best: null, err: 0, fast: 0, n: 0, sets: new Set() });
    d.rounds++; d.err += r.err || 0; d.fast += r.fast || 0; d.n += r.n || 0; d.sets.add(r.set);
    if (d.best === null || r.res < d.best) d.best = r.res;
  }
  return Object.values(days).sort((a, b) => (a.day < b.day ? 1 : -1)).map(d => ({ ...d, sets: [...d.sets].sort() }));
}

/** How slow a fact is right now: the mean of its last answers, a wrong one counting as a very slow one. */
export function recentMs(stat) {
  const last = Array.isArray(stat?.l) ? stat.l.filter(v => typeof v === 'number') : [];
  if (!last.length) return null;
  return Math.round(last.reduce((s, v) => s + (v < 0 ? Math.max(-v, WRONG_COUNTS_AS_MS) : v), 0) / last.length);
}

/** For the parents: the practised facts that are not quick yet, slowest first. */
export function slowest(stats, facts, cfg, limit = 8) {
  return facts.map(f => ({ ...f, stat: stats?.[f.id], ms: recentMs(stats?.[f.id]) }))
    .filter(x => x.ms !== null && x.ms >= cfg.fastMs)
    .sort((x, y) => y.ms - x.ms || (y.stat.w || 0) - (x.stat.w || 0) || (x.id < y.id ? -1 : 1))
    .slice(0, limit);
}

/** How many of these facts were answered right and quickly the last time: the tile's ring. */
export function fluency(stats, facts, cfg) {
  let quick = 0, seen = 0;
  for (const f of facts) {
    const last = stats?.[f.id]?.l;
    if (!Array.isArray(last) || !last.length) continue;
    seen++;
    const v = last[last.length - 1];
    if (v >= 0 && v < cfg.fastMs) quick++;
  }
  return { total: facts.length, seen, quick };
}

/** 38400 → "38,4 s" */
export function seconds(ms) {
  return `${(Math.round(ms / 100) / 10).toFixed(1).replace('.', ',')} s`;
}

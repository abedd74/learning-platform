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

export const DEFAULTS = Object.freeze({ size: 10, penaltySeconds: 5, fastSeconds: 3, slowSeconds: 5, showAnswerMs: 2000 });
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
  return Object.freeze({ tables, offer, from, to, size: r.size, penaltyMs: Math.round(r.penaltySeconds * 1000), fastMs: Math.round(r.fastSeconds * 1000),
    slowMs: Math.round(r.slowSeconds * 1000), showAnswerMs: Math.round(r.showAnswerMs) });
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
export function pickRound(facts, stats, cfg, rng = Math.random) {
  const pool = facts.map(f => ({ f, w: weightOf(stats?.[f.id], cfg) }));
  const out = [];
  while (out.length < cfg.size && pool.length) {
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

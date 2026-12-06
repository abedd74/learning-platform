// The pictures of questions (SVG files under assets/).
//
// A question with a picture cannot be answered without it, and a tablet's
// Wi-Fi stumbles. So a picture is asked for again when the first try fails,
// an answer that is not a picture (an error page) counts as a failure, a
// picture that was loaded once is kept for the visit, and the pictures of a
// round are fetched when the round starts — before their cards are on screen.

const loaded = new Map();   // url → Promise<svg text>; a failed one is forgotten, so it can be tried again

const pause = ms => new Promise(r => setTimeout(r, ms));

/**
 * The SVG text of a picture. Tries `tries` times, each with a time limit;
 * rejects when none of them brought an SVG.
 */
export function loadFigure(url, { fetchFn = globalThis.fetch, tries = 3, timeoutMs = 5000, waitMs = [500, 1500], wait = pause } = {}) {
  if (loaded.has(url)) return loaded.get(url);
  const p = (async () => {
    let last = new Error('kein Versuch');
    for (let i = 0; i < tries; i++) {
      if (i) await wait(waitMs[Math.min(i - 1, waitMs.length - 1)]);
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const r = await fetchFn(url, ctrl ? { signal: ctrl.signal } : undefined);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        if (!/<svg[\s>]/i.test(text)) throw new Error('keine SVG-Datei');
        return text;
      } catch (err) {
        last = err?.name === 'AbortError' ? new Error(`keine Antwort nach ${Math.round(timeoutMs / 1000)} s`) : err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw last;
  })();
  loaded.set(url, p);
  p.catch(() => { if (loaded.get(url) === p) loaded.delete(url); });
  return p;
}

/** Fetch pictures ahead of their cards. Failures are quiet here: the card itself tries again and says so. */
export function preloadFigures(urls, opts) {
  for (const url of new Set(urls)) loadFigure(url, opts).catch(() => {});
}

/** For tests: forget every loaded picture. */
export function forgetFigures() { loaded.clear(); }

// Answer checking for every question type — pure, no DOM.
//
//   check(question, response) → { ok, expected }
//
// Responses by type (what the renderers hand over):
//   choice, image, cycle   the chosen option index
//   multi                  array of chosen indexes
//   bool                   true | false
//   text                   the typed string (lenient match unless answer.exact)
//   order                  array of item indexes in the chosen order
//   pairs                  { leftIndex: rightIndex }
//   gender, case, pmcq, pfill (Deutsch mit Ella)   the chosen string

// A keyboard decides which dash or quote a child gets, not the child: an iPad turns two hyphens into a
// long dash, offers – and — under the hyphen key, and writes curly quotes. So before any comparison every
// dash-like sign becomes the plain hyphen and every quote-like sign the straight one, and signs nobody
// can see are dropped. Letters are never touched here.
const DASHES = /[\u2010-\u2015\u2212\u2E3A\u2E3B\uFE58\uFE63\uFF0D]/g;   // ‐ ‑ ‒ – — ― − ⸺ ⸻ ﹘ ﹣ －
const APOSTROPHES = /[\u2018\u2019\u201A\u201B\u02BC\u2032\u00B4\u0060]/g;   // ‘ ’ ‚ ‛ ʼ ′ ´ `
const QUOTES = /[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB]/g;   // “ ” „ ‟ ″ « »
const UNSEEN = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;   // soft hyphen, zero-width signs
export function plainSigns(s) {
  return String(s ?? '').normalize('NFC').replace(UNSEEN, '').replace(DASHES, '-').replace(APOSTROPHES, "'").replace(QUOTES, '"');
}

/** The old app's lenient normalisation for typed answers (fitbNorm); only the signs are made plain first. */
export function normalizeText(s) {
  return plainSigns(s).trim().toLowerCase()
    .replace(/[.,!?;:'"„“”‚‘’]/g, '')
    .replace(/-/g, ' ')
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/^(der|die|das|den|dem|ein|eine|einen|the|a|an|il|la|lo|l')\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Exact matching for spelling tasks (the states module): every letter and its case count, signs do not
 * decide. Any dash is a hyphen ("Schleswig–Holstein", "Schleswig - Holstein", "Schleswig--Holstein"),
 * any quote is a straight one, and a full stop or comma the keyboard put before or after the word is
 * not part of it. A hyphen left out altogether is still a spelling mistake.
 */
export function normalizeExact(s) {
  return plainSigns(s)
    .replace(/\s+/g, ' ')
    .replace(/ ?-[- ]*/g, '-')
    .replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, '');
}

const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

export function check(q, response) {
  const a = q.answer || {};
  switch (q.type) {
    case 'choice':
    case 'image':
    case 'cycle':
      return { ok: Number.isInteger(response) && response === a.correct, expected: a.correct };
    case 'multi':
      return { ok: sameSet(response, a.correct), expected: a.correct };
    case 'bool':
      return { ok: typeof response === 'boolean' && response === a.correct, expected: a.correct };
    case 'text': {
      const norm = a.exact ? normalizeExact : normalizeText;
      const given = norm(response);
      const ok = given !== '' && (a.accepted || []).some(x => norm(x) === given);
      return { ok, expected: a.accepted?.[0] ?? '' };
    }
    case 'order':
      return { ok: sameList(response, a.correct), expected: a.correct };
    case 'pairs': {
      const n = (a.pairs || []).length;
      const ok = !!response && typeof response === 'object' && n > 0 &&
        Array.from({ length: n }, (_, i) => response[i] === i).every(Boolean);
      return { ok, expected: Object.fromEntries(Array.from({ length: n }, (_, i) => [i, i])) };
    }
    // Deutsch mit Ella items carry their solution as a string
    case 'gender': {
      const r = String(response ?? '').trim().toLowerCase();
      return { ok: r === q.noun?.g, expected: q.noun?.g };
    }
    case 'case':
      return { ok: response === q.solution, expected: q.solution };
    case 'pmcq':
    case 'pfill':
      return { ok: response === q.correct, expected: q.correct };
    default:
      return { ok: false, expected: undefined };
  }
}

/** Letter-by-letter difference for the typing tasks: [{ch, ok}] over the expected word. */
export function diffLetters(expected, given) {
  const e = normalizeExact(expected), g = normalizeExact(given);
  const out = [];
  const n = Math.max(e.length, g.length);
  for (let i = 0; i < n; i++) {
    if (i < e.length) out.push({ ch: e[i], ok: g[i] === e[i] });
    else out.push({ ch: g[i], ok: false, extra: true });
  }
  return out;
}

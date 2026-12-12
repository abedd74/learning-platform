# Content

Everything the children learn lives here as data. The engine (`app/`) never contains questions, words or lessons. Every file is checked by `tools/validate-content.mjs` (run by `npm run check`, the pre-commit hook and the GitHub check).

Rules (also in `CLAUDE.md`):
- No personal data: no child's name, school, teacher or town. True/false statements are spoken by the module's mascot.
- A question's `id` never changes once written. Progress hangs on it (`docs/MIGRATION.md`).
- Reword school material instead of copying it; third-party pictures and maps need a free licence and a line in `ATTRIBUTION.md`.

## A quiz module

```
content/<module>/module.json
content/<module>/<topic>.json      one file per topic: { "items": [ …questions… ] }
```

`module.json`:

| Field | Meaning |
|---|---|
| `id` | the folder name (`whales`) |
| `name`, `subject` | `{de, it?}` |
| `icon` | one emoji |
| `grades` | e.g. `[4]` |
| `archive` | `true` for a finished topic — last year's, or this year's once its test is over: shown folded on the home screen, still playable, out of the daily plan; the progress is kept |
| `engine` | `"quiz"` |
| `mascot` | `{key, name}` — who speaks in the module |
| `idPrefix` | prefix of every question id (`wal_`; the water module has none, kept from the old app) |
| `legacyStorageKey` | the old in-app editor's key for this module (read once, never written) |
| `srs.intervals` | days per box; quizzes use `[0,1,2,4,7,14]` |
| `topics` | `[{id, label:{de,it?}, icon, file}]` in display order |
| `cycleSteps` | water only: the six steps of the cycle per language |

## A question

Common fields: `id`, `type`, `prompt {de, it?}`, optional `hint`, `explain` (shown after answering), `media {figure}` (an SVG under `assets/`), `answer`. Texts are `{de, it?}`; Italian is shown under the German when the device has it switched on.

| `type` | `answer` |
|---|---|
| `choice` | `{options:[{de,it?}], correct: <index>}` |
| `multi` | `{options:[…], correct:[<index>, …]}` |
| `bool` | `{statement:{de,it?}, correct: true|false}` — the mascot says the statement |
| `text` | `{prefix:{de,it?}, suffix:{de,it?}, accepted:["…"], exact?: true}` — lenient matching unless `exact` |
| `order` | `{items:[…], correct:[<index>, …]}` — the right order as indexes into `items` |
| `pairs` | `{pairs:[{left:{de,it?}, right:{de,it?}}]}` |
| `image` | `{options:[{emoji, label:{de,it?}}], correct:<index>}` |
| `cycle` | `{lang:"de"|"en", gapStep:<0-5>, options:[…], correct:<index>}` — the right option is the missing step |

New ids: `<idPrefix><topic>-<short-slug>` (e.g. `wal_arten-pottwal-zahnwal`); never reuse an old one.

## A drill module (Einmaleins)

```
content/<module>/module.json      no topic files: the questions are worked out from its numbers
```

Listed in `index.json` with `"kind": "drill"`. The module runs in one of two ways, named by `mode`:

- `"calm"` (what the app ships since 2026-12-08): `calm.size` questions a round, no clock and no count of mistakes on the child's screen. After a miss the row of the table comes up as help and the child types the right number herself; every question gives a star. The time is kept for the parents only.
- `"timed"` (also when `mode` is absent): `round.size` questions, typed as fast as the child can; the result is the time plus a penalty per mistake, and the child's best is the record.

| Field | Meaning |
|---|---|
| `id`, `name`, `icon`, `subject`, `grades`, `archive` | as for a quiz module |
| `engine` | `"drill"` |
| `tables` | the times tables in a round, e.g. `[2, 4, 5]` — add a number here to add a table for everyone |
| `offer` | the tables a parent can switch on for one child (Eltern → Einstellungen) |
| `factors` | `{from, to}` — each table is asked with these factors, in both orders (`7 · 4` and `4 · 7`) |
| `mode` | `"calm"` or `"timed"` — see above |
| `calm` | `{size, repeats}` — questions in a calm round, and how many of them may be questions missed last time (they come back in the next round, without comment) |
| `round` | the timed round: `{size, penaltySeconds, fastSeconds, slowSeconds, showAnswerMs}` — questions per round, seconds added per mistake, "quick" is below `fastSeconds`, "slow" from `slowSeconds`, how long the right answer is shown after a mistake. `fastSeconds` and `slowSeconds` also sort the questions for the parents in calm mode |

## A convert module (Längen umrechnen)

```
content/<module>/module.json      no topic files: the questions are worked out from its units and levels
```

Listed in `index.json` with `"kind": "convert"`. A round is calm: no clock on the child's screen; after a miss the place-value table of the question comes up and the child types the right number herself; a missed question comes back once at the end of the round. Numbers are written the German way (`3,72`); a typed point is read as a comma, and `4,5` and `4,50` are the same answer. Three kinds of question:

- `single` — one unit into another: `3,72 m = ? cm`, `450 cm = ? m`
- `join` — two units into one: `3 m 72 cm = ? cm`
- `split` — one unit into two (two fields, whole numbers): `372 cm = ? m ? cm`

The parents can switch a child to the **direct way** (Eltern → Einstellungen, per child; off = the calm way above). The help after a miss stays. It adds a fourth kind — `compare`: `3,05 m ○ 350 cm`, answered with one tap on `<`, `=` or `>`; after a miss both lengths stand in the smaller unit — and at the end of a round the time and her best time at this level. After two rounds in a row with 9 of 10 right at the first try she moves to the next level (the next bigger `id`). A kind she missed comes more often until it is all right again, and after a round with misses a "Fehlerrunde" offers five questions of the missed kinds only.

| Field | Meaning |
|---|---|
| `id`, `name`, `icon`, `subject`, `grades`, `archive` | as for a quiz module |
| `engine` | `"convert"` |
| `units` | `[{id, base}]` — every unit with its size in the smallest one, a power of ten: `mm` 1, `cm` 10, `dm` 100, `m` 1000, `km` 1000000. A unit is only asked where a level pairs it: km is paired with m alone (no hm, no dam, no km with cm or mm) |
| `levels` | `[{id, name:{de,it}, pairs, comma, traps}]` — `pairs` are the pairs of units asked at this level, the bigger unit first (`["m", "cm"]`); a third entry says how often a pair comes up beside the others (`["km", "m", 2]`: twice as often — with it, about a quarter of the questions of every level have km); `comma: false` keeps a level to whole numbers; `traps` is how many questions of a round are zero traps (`3,05 m` · `0,7 m` · `60 mm`) and needs `comma: true`. A mixed level has `mix` instead of `pairs` and `comma`: `{id, name, mix: [1, 2, 3], traps}` takes every question from one of the named levels, by chance |
| `tables` | `[[bigger, smaller]]` — the place-value tables shown after a miss; a question takes the first that holds its units. `[["m", "mm"], ["km", "m"]]`: m · dm · cm · mm for most questions, and for km and m the school table km | H Z E (hundreds, tens and ones of the metres). Without it: one table from the biggest unit to the smallest |
| `startLevel` | the level of a child for whom the parents chose none (Eltern → Einstellungen sets it per child) |
| `round` | `{size, single, join, split, compare}` — questions per round, the weights of the three kinds among the questions that are neither zero traps nor compare questions, and how many compare questions a round of the direct way has (default 2; the calm way has none) |

## The noun pack (Deutsch mit Ella, Wort-Regen)

```
content/nouns/pack.json         intervals and the file list
content/nouns/nouns.json        { "items": [ {de, g, pl, it, itG, em, cat, obl?, rule?} ] }
content/nouns/categories.json   { <cat>: {label:{de}, icon} }
content/nouns/templates.json    { akk: [ {t:"… %A %N.", it, cats?|only?|also?} ], dat: […] }
content/nouns/path-<k>.json     { units: [ {n, title, lessonHtml, items?:[pmcq|pfill]} ] }
content/nouns/wortbau.json      { items: [pfill] }
```

A noun's card id is the noun itself (`"Apfel"`), so a noun's spelling never changes. `g` is `der`, `die` or `das`. Lessons may use only `p, b, i, em, strong, span, div, br, small, u` with `class` and `style`. The last unit of a course has no items (its questions are built live).

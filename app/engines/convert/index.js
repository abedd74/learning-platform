// Converting units on screen: a start page, a round on a number pad with a
// comma key, the end of the round — and what the parents see and set.
// The rules are in logic.js; this file draws and saves.
//
// Calm from the start: no time on the child's screen and nothing that looks
// like a mistake. A miss brings the place-value table with the digits of the
// length in their places; she types the right number herself.
import { keys as K } from '../../core/storage.js';
import { today as todayOf } from '../../core/time.js';
import { el, mount, append, icon } from '../../ui/dom.js';
import { horizon } from '../../ui/horizon.js';
import { config, levelFor, pickRound, createRound, roundEntry, addRound, roundsOf, byDay, placeTable, solvedText, fromText, GROUPS } from './logic.js';

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'del', 'ok'];
const OK_FLASH_MS = 700;      // a right answer: a short green, then the next question
const MAX_CHARS = 7;
const fmtDay = day => { const [, m, d] = String(day).split('-'); return `${Number(d)}.${Number(m)}.`; };
const hasDigit = s => /\d/.test(s);

export function createConvertModule(ctx, data, { tint = 'var(--card-tint)' } = {}) {
  const cfg = config(data);
  const { store, i18n } = ctx;
  const t = (id, p) => i18n.t(id, p);
  const itLine = (id, p) => { const s = i18n.it(id, p); return s ? el('span', { class: 'it' }, s) : null; };

  const setting = p => store.get(K.convSet(p), null);
  const levelOf = p => levelFor(cfg, setting(p), data.id);
  const allRounds = p => store.get(K.convRounds(p), {}) || {};
  const mine = p => roundsOf(allRounds(p), data.id);
  const levelText = lv => `${t('conv.level', { n: lv.id })} · ${lv.name.de}`;
  const score = r => t('conv.score', { n: r.first || 0, total: r.n });

  // ── the start page (route module/<id>) ─────────────────────────────────
  function renderHome(root) {
    const p = ctx.profile.key;
    const level = levelOf(p);
    const rounds = mine(p);
    const col = el('div', { class: 'col enter' });
    col.appendChild(el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('module.back'), onClick: () => ctx.go('home') }, icon('back')),
      el('div', { class: 'greet' }, el('span', { class: 'disc' }, data.icon), el('div', {}, el('h1', {}, data.name.de), data.name.it ? el('div', { class: 'it' }, data.name.it) : null))));
    col.appendChild(el('section', { class: 'card stack conv-start' },
      el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, levelText(level)), el('span', { class: 'chip' }, t('drill.size', { n: cfg.size }))),
      el('div', { class: 'drill-record' }, rounds.length ? t('conv.last', { score: score(rounds[0]) }) : t('conv.none'), itLine(rounds.length ? 'conv.last' : 'conv.none', { score: rounds.length ? score(rounds[0]) : '' })),
      el('button', { class: 'btn primary conv-go', type: 'button', style: { width: '100%' }, onClick: () => ctx.go('game', { id: data.id }) }, t('conv.go', { icon: data.icon })),
      el('div', { class: 'soft' }, t('conv.how', { n: cfg.size }), itLine('conv.how', { n: cfg.size }))));
    if (rounds.length) {
      col.appendChild(el('section', { class: 'card stack' }, el('span', { class: 'eyebrow' }, t('drill.last')),
        el('div', { class: 'row conv-last' }, ...rounds.slice(0, 6).map(r => el('span', { class: 'chip' }, `${fmtDay(r.day)} ${score(r)}`)))));
    }
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // ── a round (route game/<id>) ──────────────────────────────────────────
  function play(root) {
    const p = ctx.profile.key;
    const level = levelOf(p);
    const round = createRound({ questions: pickRound(cfg, level), cfg });
    let fields = [''], active = 0, locked = false, alive = true;
    const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); };

    const segments = el('div', { class: 'segments' });
    const counter = el('span', { class: 'counter' });
    const task = el('div', { class: 'conv-task' });
    const answer = el('div', { class: 'conv-answer' });
    const note = el('div', { class: 'drill-note soft' });
    const table = el('div', { class: 'conv-table', hidden: true });
    const card = el('section', { class: 'card drill-q conv-q', 'aria-live': 'polite' }, task, answer, note, table);
    const pad = el('div', { class: 'drill-pad conv-pad' });
    const keys = {};
    for (const k of PAD) {
      const b = el('button', { class: `drill-key${k === 'ok' ? ' ok' : k === 'del' ? ' del' : k === ',' ? ' comma' : ''}`, type: 'button', 'aria-label': k === 'ok' ? t('session.check') : k === 'del' ? t('drill.delete') : k === ',' ? t('conv.comma') : k, dataset: { key: k } }, k === 'ok' ? '✓' : k === 'del' ? '⌫' : k);
      // the tap counts when the finger comes down — a second tap never zooms
      b.addEventListener('pointerdown', e => { e.preventDefault(); press(k); });
      b.addEventListener('click', e => { if (e.detail === 0) press(k); });   // keyboard and switch control
      keys[k] = b; pad.appendChild(b);
    }
    const quit = () => { stop(); ctx.go('module', { id: data.id }); };
    const col = el('div', { class: 'col drill conv enter' },
      el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('session.close'), onClick: quit }, icon('close')), segments, counter),
      card, pad);
    mount(root, el('div', { class: 'stage' }, horizon(), col));

    function paintFields() {
      const q = round.current();
      answer.classList.toggle('two', q.to.length > 1);
      // a field and its unit stay together on one line
      mount(answer, ...q.to.map((unit, i) => {
        const f = el('button', { class: `conv-field${i === active && !locked ? ' active' : ''}${fields[i] ? '' : ' empty'}`, type: 'button', 'aria-label': t('conv.field', { unit }), dataset: { field: String(i) } }, fields[i] || '?');
        f.addEventListener('pointerdown', e => { e.preventDefault(); if (!locked) { active = i; paintFields(); } });
        return el('span', { class: 'conv-pair' }, f, el('span', { class: 'conv-unit' }, unit));
      }));
      keys.ok.disabled = locked || !hasDigit(fields[active]);
      keys.del.disabled = locked || (!fields[active] && active === 0);
      keys[','].disabled = locked || q.to.length > 1 || fields[active].includes(',');
    }
    function paintBar() {
      const pos = round.position;
      counter.textContent = `${pos.at} / ${pos.of}`;
      mount(segments, ...Array.from({ length: pos.of }, (_, i) => el('i', { class: i < pos.at - 1 ? 'done' : i === pos.at - 1 ? 'now' : '' })));
    }
    /** The place-value table of the question; `lit` marks the places of the answer (after a second miss). */
    function paintTable(q, lit) {
      table.hidden = false;
      table.classList.toggle('lit', lit);
      table.style.setProperty('--cols', String(placeTable(q, cfg).length));
      mount(table, ...placeTable(q, cfg).map(c => el('div', { class: `conv-col${c.to ? ' to' : ''}${c.from ? ' from' : ''}${c.ans ? ' ans' : ''}${c.cut ? ' cut' : ''}` },
        el('span', { class: 'h' }, c.unit), el('span', { class: 'd' }, c.digit, c.comma ? el('i', { class: 'comma', 'aria-hidden': 'true' }, ',') : null))));
    }
    function showQuestion() {
      const q = round.current();
      fields = q.to.map(() => ''); active = 0; locked = false;
      card.classList.remove('right', 'almost');
      mount(task, el('span', { class: 'conv-from' }, fromText(q)), el('span', { class: 'conv-eq' }, '='));
      note.textContent = q.retry ? t('drill.retry') : '';
      table.hidden = true; mount(table);
      pad.inert = false;
      paintFields(); paintBar();
      requestAnimationFrame(() => { if (alive && !locked) round.show(performance.now()); });
    }
    function press(k) {
      if (!alive || locked) return;
      const q = round.current();
      if (k === 'ok') {
        if (!hasDigit(fields[active])) return;
        const open = fields.findIndex(f => !hasDigit(f));
        if (open >= 0) { active = open; paintFields(); return; }   // two fields: ✓ in the first leads to the second
        check(); return;
      }
      if (k === 'next') { if (q.to.length > 1) { active = (active + 1) % q.to.length; paintFields(); } return; }
      let v = fields[active];
      if (k === 'del') { if (v) v = v.slice(0, -1); else if (active > 0) { active--; paintFields(); return; } }
      else if (k === ',') { if (q.to.length > 1 || v.includes(',')) return; v = (v || '0') + ','; }
      else if (v.length < MAX_CHARS) v = v === '0' ? k : v + k;
      fields[active] = v;
      paintFields();
    }
    function check() {
      const now = performance.now();
      const q = round.current();
      let res;
      try { res = round.answer(fields, now); }
      catch { round.show(now); return; }
      if (res.ok) {
        locked = true; pad.inert = true; paintFields();
        card.classList.remove('almost'); card.classList.add('right');
        note.textContent = t('conv.right');
        later(advance, OK_FLASH_MS);
        return;
      }
      // not yet: no colour of a mistake — the place-value table, and the same question stays
      card.classList.add('almost');
      fields = q.to.map(() => ''); active = 0;
      note.textContent = res.tries === 1
        ? (q.to.length > 1 ? t('conv.almost.two', { a: q.to[0], b: q.to[1] }) : t(placeTable(q, cfg).some(c => c.comma) ? 'conv.almost.comma' : 'conv.almost', { unit: q.to[0] }))
        : t('conv.look', { solved: solvedText(q, cfg) });
      paintTable(q, res.tries >= 2);
      paintFields();
    }
    function advance() {
      if (round.next()) showQuestion();
      else finish();
    }

    const onKey = e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === ',' || e.key === '.') press(',');
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') press('ok');
      else if (e.key === 'Tab') press('next');
      else return;
      e.preventDefault();
    };
    // the tablet slept or she looked at another page: the open question starts its (unseen) clock again
    const onVis = () => { if (alive && !locked && document.visibilityState === 'visible') round.show(performance.now()); };
    const onHash = () => stop();
    function stop() {
      alive = false;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('hashchange', onHash);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('hashchange', onHash);

    function finish() {
      stop();
      const result = round.result();
      // saved at once, in one write; a full storage must not cost her the end of the round
      try { store.set(K.convRounds(p), addRound(allRounds(p), roundEntry(result, { ts: Date.now(), day: todayOf(), mod: data.id, lv: level.id }))); }
      catch (err) { ctx.errors?.record(err); }
      renderResult(root, result);
    }

    showQuestion();
  }

  // ── the end of a round: how many right at once, and which kind slipped — no time ──
  function renderResult(root, result) {
    const all = result.first === result.n;
    const slipped = GROUPS.filter(g => result.groups[g] && result.groups[g][0] < result.groups[g][1]);
    const col = el('div', { class: 'col results enter conv-end' });
    append(col, [
      el('span', { class: 'eyebrow' }, data.name.de),
      el('div', { class: 'drill-cheer', 'aria-hidden': 'true' }, all ? '🌟' : data.icon),
      el('h1', {}, t('drill.end.done', { name: ctx.profile.name }), itLine('drill.end.done', { name: ctx.profile.name })),
      el('div', { class: 'display drill-result' }, t('conv.score', { n: result.first, total: result.n })),
      el('div', { class: 'soft drill-sum' }, t(all ? 'conv.end.all' : 'conv.end.first'), itLine(all ? 'conv.end.all' : 'conv.end.first')),
      slipped.length ? el('div', { class: 'card stack conv-slipped' }, el('span', { class: 'eyebrow' }, t('conv.end.again')),
        el('div', { class: 'row' }, ...slipped.map(g => el('span', { class: 'chip' }, `${t(`conv.group.${g}`)}: ${t('conv.score', { n: result.groups[g][0], total: result.groups[g][1] })}`)))) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onClick: () => ctx.go('home') }, t('results.done')),
        el('button', { class: 'btn primary conv-again', type: 'button', onClick: () => play(root) }, t('conv.again'))),
    ]);
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // ── for the parents ────────────────────────────────────────────────────
  /** Does this child have anything to do with the module: her class, or rounds played? */
  const concerns = p => !p.grade || !Array.isArray(data.grades) || !data.grades.length || data.grades.includes(p.grade) || mine(p.key).length > 0;
  const GROUP_HEADS = { single: 'Umrechnen', join: 'Aus zwei Einheiten', split: 'In zwei Einheiten', trap: 'Nullen-Fallen' };

  /** Überblick: the rounds by day and level, and right at the first try per kind of question (null when there is nothing to show). */
  function parentOverview(child) {
    const rows = byDay(allRounds(child), data.id);
    if (!rows.length) return null;
    const pair = g => (g && g[1] ? `${g[0]} von ${g[1]}` : '–');
    const secs = ms => `${(Math.round(ms / 100) / 10).toFixed(1).replace('.', ',')} s`;
    const sec = el('section', { class: 'card stack conv-parents' }, el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, `${data.icon} ${data.name.de}`),
      el('span', { class: 'chip' }, levelText(levelOf(child)))));
    sec.appendChild(el('div', { class: 'soft' }, 'Gezählt wird, was beim ersten Versuch richtig war. Nach einer falschen Antwort erscheint die Stellenwerttafel, das Kind tippt die richtige Zahl selbst, und die Aufgabe kommt am Ende der Runde noch einmal. Auf dem Bildschirm des Kindes steht keine Zeit; die Zeiten hier seht nur ihr.'));
    const tbl = el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ...['Tag', 'Stufe', 'Runden', 'gleich richtig', ...GROUPS.map(g => GROUP_HEADS[g]), 'Zeit je Aufgabe'].map(h => el('th', {}, h)))));
    tbl.appendChild(el('tbody', {}, ...rows.slice(0, 20).map(d => el('tr', {}, td(fmtDay(d.day)), td(d.lv ?? '–'), td(d.rounds), td(`${d.first} von ${d.n}`), ...GROUPS.map(g => td(pair(d.g[g]))), td(secs(d.ms / d.n))))));
    sec.appendChild(el('div', { class: 'conv-scroll' }, tbl));
    return sec;
  }

  /** Einstellungen: the level of a child. */
  function parentSettings(profiles) {
    const kids = profiles.filter(concerns);
    if (!kids.length) return null;
    const sec = el('section', { class: 'card stack conv-settings' }, el('span', { class: 'eyebrow' }, `${data.icon} ${data.name.de} — Stufe`),
      el('div', { class: 'soft' }, cfg.levels.map(l => `Stufe ${l.id}: ${l.name.de}`).join(' · ')));
    for (const p of kids) {
      const boxes = el('div', { class: 'row drill-tables' });
      const paint = () => {
        const on = levelOf(p.key).id;
        mount(boxes, ...cfg.levels.map(l => el('label', { class: 'check' }, el('input', { type: 'radio', name: `conv-${data.id}-${p.key}`, checked: on === l.id, 'aria-label': `${p.name}: Stufe ${l.id}`,
          onChange: () => { store.set(K.convSet(p.key), { updatedAt: Date.now(), level: { ...(setting(p.key)?.level || {}), [data.id]: l.id } }); paint(); } }), `Stufe ${l.id}`)));
      };
      paint();
      sec.appendChild(el('div', { class: 'stack' }, el('span', { style: { fontWeight: '800' } }, `${p.avatar} ${p.name}`), boxes));
    }
    return sec;
  }

  return {
    ...data, engine: 'convert', tint, count: cfg.size,
    renderHome: root => renderHome(root),
    play: root => play(root),
    /** For the tile's ring: right at the first try in the last three rounds. */
    summary: () => { const last = mine(ctx.profile.key).slice(0, 3); return { total: last.reduce((s, r) => s + r.n, 0) || cfg.size, mastered: last.reduce((s, r) => s + (r.first || 0), 0), due: 0 }; },
    tileLine: () => { const last = mine(ctx.profile.key)[0]; return last ? t('conv.tile', { score: score(last) }) : t('conv.tile.none'); },
    parentOverview, parentSettings,
  };
}

const td = v => el('td', { class: typeof v === 'number' ? 'num' : '' }, String(v));

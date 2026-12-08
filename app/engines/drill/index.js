// The speed drill on screen: a start page with the child's record, a round on
// a big number pad, the result — and what the parents see and set.
// The rules are in logic.js; this file draws and saves.
//
// A module in calm mode ("mode": "calm") shows other screens to the child: no
// time, no record, no count of mistakes anywhere. A miss brings the row of
// the table as help; every question ends right and gives a star. The timed
// screens stay as they are and run when the module says "timed".
import { keys as K } from '../../core/storage.js';
import { today as todayOf } from '../../core/time.js';
import { el, mount, append, icon } from '../../ui/dom.js';
import { horizon } from '../../ui/horizon.js';
import { config, tablesFor, setId, factsFor, pickRound, createRound, applyToFacts, roundEntry, bestOf, addRound, byDay, slowest, fluency, seconds,
  pickCalmRound, createCalmRound, helpFor, calmEntry, addCalmRound, starsOf, calmByDay } from './logic.js';

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
const OK_FLASH_MS = 320;      // a right answer: a short green, then the next question
const CALM_OK_MS = 1100;      // the calm round: time to see the star arrive
const MAX_DIGITS = 3;
const fmtDay = day => { const [, m, d] = String(day).split('-'); return `${Number(d)}.${Number(m)}.`; };
const dot = q => `${q.a} · ${q.b}`;

export function createDrillModule(ctx, data, { tint = 'var(--card-tint)' } = {}) {
  const cfg = config(data);
  const { store, i18n } = ctx;
  const t = (id, p) => i18n.t(id, p);
  const itLine = (id, p) => { const s = i18n.it(id, p); return s ? el('span', { class: 'it' }, s) : null; };

  const setting = p => store.get(K.drillSet(p), null);
  const tablesOf = p => tablesFor(cfg, setting(p));
  const roundsOf = p => store.get(K.drillRounds(p), {}) || {};
  const factsOf = p => store.get(K.drillFacts(p), {}) || {};
  const questionsOf = p => factsFor(tablesOf(p), cfg);
  const recordOf = p => bestOf(roundsOf(p), setId(tablesOf(p)), cfg.size);
  const calm = cfg.mode === 'calm';
  const calmOf = p => store.get(K.drillCalm(p), {}) || {};
  const tablesText = tables => tables.join(' · ');

  // ── the start page (route module/<id>) ─────────────────────────────────
  function renderHome(root) {
    if (calm) return renderCalmHome(root);
    const p = ctx.profile.key;
    const tables = tablesOf(p);
    const best = recordOf(p);
    const rounds = Object.values(roundsOf(p)).filter(r => r && typeof r.res === 'number').sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const col = el('div', { class: 'col enter' });
    col.appendChild(el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('module.back'), onClick: () => ctx.go('home') }, icon('back')),
      el('div', { class: 'greet' }, el('span', { class: 'disc' }, data.icon), el('div', {}, el('h1', {}, data.name.de), data.name.it ? el('div', { class: 'it' }, data.name.it) : null))));
    col.appendChild(el('section', { class: 'card stack drill-start' },
      el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, t('drill.tables', { list: tablesText(tables) })), el('span', { class: 'chip' }, t('drill.size', { n: cfg.size }))),
      el('div', { class: 'drill-record' }, best === null ? t('drill.record.none') : `🏆 ${t('drill.record', { time: seconds(best) })}`, itLine(best === null ? 'drill.record.none' : 'drill.record', { time: best === null ? '' : seconds(best) })),
      el('button', { class: 'btn primary drill-go', type: 'button', style: { width: '100%' }, onClick: () => ctx.go('game', { id: data.id }) }, t('drill.go')),
      el('div', { class: 'soft' }, t('drill.how', { n: cfg.size, penalty: cfg.penaltyMs / 1000 }), itLine('drill.how', { n: cfg.size, penalty: cfg.penaltyMs / 1000 }))));
    if (rounds.length) {
      col.appendChild(el('section', { class: 'card stack' }, el('span', { class: 'eyebrow' }, t('drill.last')),
        el('div', { class: 'row drill-last' }, ...rounds.slice(0, 6).map(r => el('span', { class: `chip${r.set === setId(tables) && r.n === cfg.size && r.res === best ? ' best' : ''}` }, `${fmtDay(r.day)} ${seconds(r.res)}`)))));
    }
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // the calm start page: the tables, the stars so far, one button — no times, no list of rounds
  function renderCalmHome(root) {
    const p = ctx.profile.key;
    const stars = starsOf(calmOf(p));
    const col = el('div', { class: 'col enter' });
    col.appendChild(el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('module.back'), onClick: () => ctx.go('home') }, icon('back')),
      el('div', { class: 'greet' }, el('span', { class: 'disc' }, data.icon), el('div', {}, el('h1', {}, data.name.de), data.name.it ? el('div', { class: 'it' }, data.name.it) : null))));
    col.appendChild(el('section', { class: 'card stack drill-start calm' },
      el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, t('drill.tables', { list: tablesText(tablesOf(p)) })), el('span', { class: 'chip' }, t('drill.size', { n: cfg.calmSize }))),
      el('div', { class: 'drill-record' }, t(stars ? 'drill.calm.stars' : 'drill.calm.stars.none', { n: stars }), itLine(stars ? 'drill.calm.stars' : 'drill.calm.stars.none', { n: stars })),
      el('button', { class: 'btn primary drill-go', type: 'button', style: { width: '100%' }, onClick: () => ctx.go('game', { id: data.id }) }, t('drill.calm.go')),
      el('div', { class: 'soft' }, t('drill.calm.how', { n: cfg.calmSize }), itLine('drill.calm.how', { n: cfg.calmSize }))));
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // ── a calm round (route game/<id> when the module is calm) ─────────────
  function playCalm(root) {
    const p = ctx.profile.key;
    const tables = tablesOf(p);
    const questions = pickCalmRound(factsFor(tables, cfg), factsOf(p), cfg);
    const round = createCalmRound({ questions });
    let typed = '', locked = false, alive = true;
    const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); };

    const stars = el('div', { class: 'drill-stars', role: 'img' });
    const task = el('span', { class: 'drill-task' });
    const answer = el('span', { class: 'drill-answer' });
    const note = el('div', { class: 'drill-note soft' });
    const help = el('div', { class: 'drill-help', hidden: true });
    const card = el('section', { class: 'card drill-q calm', 'aria-live': 'polite' }, el('div', { class: 'drill-line' }, task, answer), note, help);
    const pad = el('div', { class: 'drill-pad' });
    const keys = {};
    for (const k of PAD) {
      const b = el('button', { class: `drill-key${k === 'ok' ? ' ok' : k === 'del' ? ' del' : ''}`, type: 'button', 'aria-label': k === 'ok' ? t('session.check') : k === 'del' ? t('drill.delete') : k, dataset: { key: k } }, k === 'ok' ? '✓' : k === 'del' ? '⌫' : k);
      b.addEventListener('pointerdown', e => { e.preventDefault(); press(k); });
      b.addEventListener('click', e => { if (e.detail === 0) press(k); });   // keyboard and switch control
      keys[k] = b; pad.appendChild(b);
    }
    const quit = () => { stop(); ctx.go('module', { id: data.id }); };
    const col = el('div', { class: 'col drill drill-calm enter' },
      el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('session.close'), onClick: quit }, icon('close')), stars),
      card, pad);
    mount(root, el('div', { class: 'stage' }, horizon(), col));

    function paintTyped() {
      answer.textContent = typed || '?';
      answer.classList.toggle('empty', !typed);
      keys.ok.disabled = !typed || locked;
      keys.del.disabled = !typed || locked;
    }
    function paintStars(fresh = false) {
      const pos = round.position;
      stars.setAttribute('aria-label', t('drill.calm.progress', { n: pos.stars, of: pos.of }));
      mount(stars, ...Array.from({ length: pos.of }, (_, i) => el('i', { class: i < pos.stars ? (fresh && i === pos.stars - 1 ? 'got new' : 'got') : '' }, '★')));
    }
    /** The row of the table; `lit` marks the answer in it (after a second miss). */
    function paintHelp(h, lit) {
      help.hidden = false;
      mount(help, ...h.row.map((c, i) => el('span', { class: `cell${lit && i === h.at ? ' lit' : ''}` }, el('small', {}, `${c.f} ·`), el('b', {}, String(c.v)))));
    }
    function showQuestion() {
      const q = round.current();
      typed = ''; locked = false;
      card.classList.remove('right', 'almost');
      task.textContent = `${dot(q)} =`;
      note.textContent = '';
      help.hidden = true; mount(help);
      pad.inert = false;
      paintTyped(); paintStars();
      requestAnimationFrame(() => { if (alive && !locked) round.show(performance.now()); });
    }
    function press(k) {
      if (!alive || locked) return;
      if (k === 'ok') { if (typed) check(); return; }
      if (k === 'del') typed = typed.slice(0, -1);
      else if (typed.length < MAX_DIGITS) typed = typed === '0' ? k : typed + k;
      paintTyped();
    }
    function check() {
      const now = performance.now();
      const q = round.current();
      let res;
      try { res = round.answer(typed, now); }
      catch { round.show(now); return; }
      if (res.ok) {
        locked = true; pad.inert = true; paintTyped();
        card.classList.remove('almost'); card.classList.add('right');
        note.textContent = t(res.tries === 1 ? 'drill.calm.right' : 'drill.calm.solved');
        paintStars(true);
        later(advance, CALM_OK_MS);
        return;
      }
      // not yet: no colour of a mistake, no count — the row of the table, and the same question stays
      const h = helpFor(q, tables, cfg);
      card.classList.add('almost');
      typed = ''; paintTyped();
      if (h.at < 0) note.textContent = t(res.tries === 1 ? 'drill.calm.try' : 'drill.calm.look', { task: dot(q), right: res.correct });
      else {
        note.textContent = t(res.tries === 1 ? 'drill.calm.almost' : 'drill.calm.look', { table: h.table, n: h.steps, task: dot(q), right: res.correct });
        paintHelp(h, res.tries >= 2);
      }
    }
    function advance() {
      if (round.next()) showQuestion();
      else finish();
    }

    const onKey = e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') press('ok');
      else return;
      e.preventDefault();
    };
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
      const ts = Date.now();
      // saved at once, each key in one write; a full storage must not cost her the stars on screen
      try {
        store.set(K.drillCalm(p), addCalmRound(calmOf(p), calmEntry(result, { ts, day: todayOf(), set: setId(tables) })));
        store.set(K.drillFacts(p), applyToFacts(factsOf(p), result.items, ts, cfg));
      } catch (err) { ctx.errors?.record(err); }
      renderCalmResult(root, { n: result.n, total: starsOf(calmOf(p)) });
    }

    showQuestion();
  }

  // the end of a calm round: the stars of this round and all her stars — nothing else
  function renderCalmResult(root, { n, total }) {
    const col = el('div', { class: 'col results enter drill-end calm' });
    append(col, [
      el('span', { class: 'eyebrow' }, data.name.de),
      el('div', { class: 'drill-starrow', 'aria-hidden': 'true' }, ...Array.from({ length: n }, (_, i) => el('i', { style: { '--d': `${i * 140}ms` } }, '⭐'))),
      el('h1', {}, t('drill.calm.end.head', { name: ctx.profile.name }), itLine('drill.calm.end.head', { name: ctx.profile.name })),
      el('div', { class: 'display drill-result' }, t('drill.calm.end', { n })),
      total > n ? el('div', { class: 'soft drill-sum' }, t('drill.calm.end.total', { n: total }), itLine('drill.calm.end.total', { n: total })) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onClick: () => ctx.go('home') }, t('results.done')),
        el('button', { class: 'btn primary drill-again', type: 'button', onClick: () => play(root) }, t('drill.calm.again'))),
    ]);
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // ── a round (route game/<id>) ──────────────────────────────────────────
  function play(root) {
    if (calm) return playCalm(root);
    const p = ctx.profile.key;
    const tables = tablesOf(p);
    const set = setId(tables);
    const questions = pickRound(factsFor(tables, cfg), factsOf(p), cfg);
    const round = createRound({ questions, cfg });
    let typed = '', locked = false, alive = true;
    const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); };

    const segments = el('div', { class: 'segments' });
    const counter = el('span', { class: 'counter' });
    const task = el('span', { class: 'drill-task' });
    const answer = el('span', { class: 'drill-answer' });
    const note = el('div', { class: 'drill-note soft' });
    const card = el('section', { class: 'card drill-q', 'aria-live': 'polite' }, el('div', { class: 'drill-line' }, task, answer), note);
    const pad = el('div', { class: 'drill-pad' });
    const keys = {};
    for (const k of PAD) {
      const b = el('button', { class: `drill-key${k === 'ok' ? ' ok' : k === 'del' ? ' del' : ''}`, type: 'button', 'aria-label': k === 'ok' ? t('session.check') : k === 'del' ? t('drill.delete') : k, dataset: { key: k } }, k === 'ok' ? '✓' : k === 'del' ? '⌫' : k);
      // the tap counts when the finger comes down — quicker than a click, and a second tap never zooms
      b.addEventListener('pointerdown', e => { e.preventDefault(); press(k); });
      b.addEventListener('click', e => { if (e.detail === 0) press(k); });   // keyboard and switch control
      keys[k] = b; pad.appendChild(b);
    }
    const quit = () => { stop(); ctx.go('module', { id: data.id }); };
    const col = el('div', { class: 'col drill enter' },
      el('div', { class: 'topbar' }, el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('session.close'), onClick: quit }, icon('close')), segments, counter),
      card, pad);
    mount(root, el('div', { class: 'stage' }, horizon(), col));

    function paintTyped() {
      answer.textContent = typed || '?';
      answer.classList.toggle('empty', !typed);
      keys.ok.disabled = !typed || locked;
      keys.del.disabled = !typed || locked;
    }
    function paintBar(marks) {
      const pos = round.position;
      counter.textContent = `${pos.at} / ${pos.of}`;
      mount(segments, ...Array.from({ length: pos.of }, (_, i) => el('i', { class: marks[i] || (i === pos.at - 1 ? 'now' : '') })));
    }
    const marks = [];
    function showQuestion() {
      const q = round.current();
      typed = ''; locked = false;
      card.classList.remove('right', 'wrong');
      task.textContent = `${dot(q)} =`;
      note.textContent = q.retry ? t('drill.retry') : '';
      pad.inert = false;
      paintTyped(); paintBar(marks);
      // the clock of this question starts when it is really on screen
      requestAnimationFrame(() => { if (alive && !locked) round.show(performance.now()); });
    }
    function press(k) {
      if (!alive || locked) return;
      if (k === 'ok') { if (typed) check(); return; }
      if (k === 'del') typed = typed.slice(0, -1);
      else if (typed.length < MAX_DIGITS) typed = typed === '0' ? k : typed + k;
      paintTyped();
    }
    function check() {
      const now = performance.now();
      const q = round.current();
      let res;
      try { res = round.answer(typed, now); }
      catch { round.show(now); return; }   // ✓ before the first picture of the question: the clock starts now, she taps again
      locked = true; pad.inert = true; paintTyped();
      marks.push(res.ok ? 'done' : 'miss');
      if (res.ok) {
        card.classList.add('right');
        later(advance, OK_FLASH_MS);
      } else {
        card.classList.add('wrong');
        answer.textContent = String(res.correct);
        answer.classList.remove('empty');
        note.textContent = t('drill.wrong', { typed, task: dot(q), right: res.correct });
        later(advance, cfg.showAnswerMs);
      }
    }
    function advance() {
      if (round.next()) showQuestion();
      else finish();
    }

    const onKey = e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') press('ok');
      else return;
      e.preventDefault();
    };
    // the tablet slept or she looked at another page: the open question starts its clock again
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
      const before = bestOf(roundsOf(p), set, cfg.size);
      const ts = Date.now();
      // saved at once, each key in one write; a full storage must not cost her the result screen
      try {
        store.set(K.drillRounds(p), addRound(roundsOf(p), roundEntry(result, { ts, day: todayOf(), set })));
        store.set(K.drillFacts(p), applyToFacts(factsOf(p), result.items, ts, cfg));
      } catch (err) { ctx.errors?.record(err); }
      renderResult(root, { result, before, missed: result.items.filter(it => !it.ok).map(it => questions.find(q => q.id === it.id)).filter(Boolean) });
    }

    showQuestion();
  }

  // ── the result ─────────────────────────────────────────────────────────
  function renderResult(root, { result, before, missed }) {
    const record = before !== null && result.res < before;
    const first = before === null;
    const best = before === null ? result.res : Math.min(before, result.res);
    const head = record ? 'drill.end.record' : first ? 'drill.end.first' : result.res <= before + 3000 ? 'drill.end.close' : 'drill.end.done';
    const penalty = result.err * cfg.penaltyMs / 1000;
    const col = el('div', { class: `col results enter drill-end${record ? ' record' : ''}` });
    const cheer = el('div', { class: 'drill-cheer', 'aria-hidden': 'true' }, record ? '🏆' : result.err === 0 && result.fast >= result.n - 2 ? '⚡' : '🌟');
    if (record) for (let i = 0; i < 14; i++) cheer.appendChild(el('i', { style: { '--x': `${Math.round(Math.cos(i / 14 * 2 * Math.PI) * 130)}px`, '--y': `${Math.round(Math.sin(i / 14 * 2 * Math.PI) * 110)}px`, '--d': `${(i % 5) * 60}ms` } }, ['✨', '⭐', '🎉'][i % 3]));
    append(col, [
      el('span', { class: 'eyebrow' }, data.name.de),
      cheer,
      el('h1', {}, t(head, { name: ctx.profile.name }), itLine(head, { name: ctx.profile.name })),
      el('div', { class: 'display drill-result' }, seconds(result.res)),
      el('div', { class: 'soft drill-sum' }, `${t('drill.end.time', { time: seconds(result.ms) })} · ${result.err === 0 ? t('drill.end.err.none') : result.err === 1 ? t('drill.end.err.one', { penalty }) : t('drill.end.err', { n: result.err, penalty })} · ${t('drill.end.result', { time: seconds(result.res) })}`),
      el('div', { class: 'facts' },
        fact(result.err, result.err === 1 ? t('drill.end.mistake') : t('drill.end.mistakes')),
        fact(seconds(best), record ? t('drill.end.best.new', { time: seconds(before) }) : first ? t('drill.end.best.first') : t('drill.end.best')),
        fact(t('drill.end.fast.value', { n: result.fast, total: result.n }), t('drill.end.fast'))),
      missed.length ? el('div', { class: 'card drill-missed' }, `${t('drill.end.missed')} `, ...missed.flatMap((q, i) => [i ? ' · ' : '', el('b', {}, `${dot(q)} = ${q.a * q.b}`)])) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onClick: () => ctx.go('home') }, t('results.done')),
        el('button', { class: 'btn primary drill-again', type: 'button', onClick: () => play(root) }, t('drill.again'))),
    ]);
    mount(root, el('div', { class: 'stage' }, horizon(), col));
  }

  // ── for the parents ────────────────────────────────────────────────────
  /** Does this child have anything to do with the drill: her class, or rounds played? */
  const concerns = p => !p.grade || !Array.isArray(data.grades) || !data.grades.length || data.grades.includes(p.grade) || Object.keys(roundsOf(p.key)).length > 0 || Object.keys(calmOf(p.key)).length > 0;

  /** Überblick: the rounds day by day and the questions that are not quick yet (null when there is nothing to show). */
  function parentOverview(child) {
    const rounds = roundsOf(child);
    const days = byDay(rounds);
    const calmRounds = calmOf(child);
    const calmDays = calmByDay(calmRounds);
    if (!days.length && !calmDays.length) return null;
    const tables = tablesOf(child);
    const best = bestOf(rounds, setId(tables), cfg.size);
    const fl = fluency(factsOf(child), factsFor(tables, cfg), cfg);
    const setsText = d => d.sets.map(s => s.split(',').join(' · ')).join(' / ');
    const sec = el('section', { class: 'card stack drill-parents' }, el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, `${data.icon} ${data.name.de} · Reihen ${tablesText(tables)}`),
      el('span', { class: 'chip' }, calm ? `⭐ ${starsOf(calmRounds)} Sterne` : best === null ? 'noch kein Rekord mit diesen Reihen' : `Rekord ${seconds(best)}`)));
    if (calmDays.length) {
      // the calm rounds: the times are kept for the parents, the child never sees them
      sec.appendChild(el('span', { class: 'eyebrow' }, 'Ruhige Runden'));
      sec.appendChild(el('div', { class: 'soft' }, `Ohne Zeit und ohne Fehlerzahl auf dem Bildschirm des Kindes: Nach einer falschen Antwort erscheint die Reihe als Hilfe, und das Kind tippt die richtige Zahl selbst. Jede Aufgabe gibt einen Stern. Die Zeiten hier seht nur ihr. Schon geübt: ${fl.seen} von ${fl.total} Aufgaben.`));
      const calmTable = el('table', { class: 'table drill-calm-days' }, el('thead', {}, el('tr', {}, ...['Tag', 'Runden', 'Aufgaben', 'gleich richtig', 'Zeit je Aufgabe', 'Reihen'].map(h => el('th', {}, h)))));
      calmTable.appendChild(el('tbody', {}, ...calmDays.slice(0, 14).map(d => el('tr', {}, td(fmtDay(d.day)), td(d.rounds), td(d.n), td(`${d.first} von ${d.n}`), td(seconds(d.ms / d.n)), td(setsText(d))))));
      sec.appendChild(calmTable);
    }
    if (days.length) {
      if (calmDays.length || calm) sec.appendChild(el('span', { class: 'eyebrow' }, 'Runden auf Zeit'));
      sec.appendChild(el('div', { class: 'soft' }, `Ergebnis = Zeit für ${cfg.size} Aufgaben + ${cfg.penaltyMs / 1000} s je Fehler; je kleiner, desto besser. Blitzschnell = richtig in unter ${cfg.fastMs / 1000} s. Zuletzt blitzschnell: ${fl.quick} von ${fl.total} Aufgaben (${fl.seen} schon geübt).`));
      const table = el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ...['Tag', 'Runden', 'bestes Ergebnis', 'Fehler', 'blitzschnell', 'Reihen'].map(h => el('th', {}, h)))));
      table.appendChild(el('tbody', {}, ...days.slice(0, 14).map(d => el('tr', {}, td(fmtDay(d.day)), td(d.rounds), td(seconds(d.best)), td(d.err), td(`${d.fast} von ${d.n}`), td(setsText(d))))));
      sec.appendChild(table);
    }
    const slow = slowest(factsOf(child), factsFor(tables, cfg), cfg);
    sec.appendChild(el('span', { class: 'eyebrow' }, 'Langsamste Aufgaben'));
    if (!slow.length) sec.appendChild(el('div', { class: 'soft' }, 'Alle geübten Aufgaben waren zuletzt blitzschnell.'));
    else sec.appendChild(el('div', { class: 'row drill-slow' }, ...slow.map(x => el('span', { class: 'chip' }, `${dot(x)} = ${x.a * x.b} · ${seconds(x.ms)}${x.stat.w ? ` · ${x.stat.w}× falsch` : ''}`))));
    return sec;
  }

  /** Einstellungen: which tables are in a child's rounds. */
  function parentSettings(profiles) {
    const mine = profiles.filter(concerns);
    if (!mine.length) return null;
    const sec = el('section', { class: 'card stack drill-settings' }, el('span', { class: 'eyebrow' }, `${data.icon} ${data.name.de} — Reihen`),
      el('div', { class: 'soft' }, calm ? 'Welche Reihen kommen in den Runden vor?' : 'Welche Reihen kommen in den Runden vor? Der Rekord gilt immer für die gewählten Reihen: Kommt eine Reihe dazu, beginnt ein neuer Rekord.'));
    for (const p of mine) {
      const boxes = el('div', { class: 'row drill-tables' });
      const paint = () => {
        const on = tablesOf(p.key);
        mount(boxes, ...cfg.offer.map(n => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: on.includes(n), 'aria-label': `${p.name}: Reihe ${n}`,
          onChange: e => {
            const next = e.target.checked ? [...on, n] : on.filter(x => x !== n);
            if (!next.length) { e.target.checked = true; return; }   // one table always stays
            store.set(K.drillSet(p.key), { updatedAt: Date.now(), tables: next.sort((a, b) => a - b) });
            paint();
          } }), `${n}er`)));
      };
      paint();
      sec.appendChild(el('div', { class: 'stack' }, el('span', { style: { fontWeight: '800' } }, `${p.avatar} ${p.name}`), boxes));
    }
    return sec;
  }

  return {
    ...data, engine: 'drill', tint, count: factsFor(cfg.tables, cfg).length,
    renderHome: root => renderHome(root),
    play: root => play(root),
    /** For the tile: the questions answered right and quickly the last time, of all in the child's tables. */
    /** Calm: the ring is the questions she has met — it never goes back. */
    summary: () => { const f = fluency(factsOf(ctx.profile.key), questionsOf(ctx.profile.key), cfg); return { total: f.total, mastered: calm ? f.seen : f.quick, due: 0 }; },
    tileLine: () => {
      if (calm) { const n = starsOf(calmOf(ctx.profile.key)); return n ? t('drill.calm.tile', { n }) : t('drill.calm.tile.none'); }
      const best = recordOf(ctx.profile.key); return best === null ? t('drill.tile.none') : t('drill.tile', { time: seconds(best) });
    },
    /** For the Heute card of a child whose only module this is. */
    todayLine: () => {
      if (calm) { const n = starsOf(calmOf(ctx.profile.key)); return { what: t('drill.calm.today', { n: cfg.calmSize }), sub: n ? t('drill.calm.stars', { n }) : '' }; }
      return { what: t('drill.today', { n: cfg.size }), sub: (() => { const best = recordOf(ctx.profile.key); return best === null ? '' : t('drill.record', { time: seconds(best) }); })() };
    },
    parentOverview, parentSettings,
  };
}

const fact = (v, l) => el('div', { class: 'fact' }, el('span', { class: 'v' }, String(v)), el('span', { class: 'l' }, l));
const td = v => el('td', { class: typeof v === 'number' ? 'num' : '' }, String(v));

// The session screen: one card at a time, the answer area, feedback sheet,
// one retry with the hint, then the explanation and "Weiter".
import { el, mount, clear, bilingual, icon } from '../dom.js';
import { horizon } from '../horizon.js';
import { renderAnswer, instructionKey } from '../../engines/quiz/render.js';
import { loadFigure } from '../figures.js';

export function renderSessionScreen(root, ctx, session, { onDone, onQuit }) {
  const { i18n, audio } = ctx;
  const col = el('div', { class: 'col' });
  const segments = el('div', { class: 'segments' });
  const counter = el('span', { class: 'counter' });
  const closeBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': i18n.t('session.close'), onClick: askQuit }, icon('close'));
  // 🇮🇹 for a parent who wants to read along: shows or hides the Italian lines of the card that is open, nothing is drawn again
  const itBtn = el('button', { class: `icon-btn it-toggle${i18n.showItalian ? ' on' : ''}`, type: 'button', title: i18n.t('home.italian'), 'aria-label': i18n.t('home.italian'), 'aria-pressed': String(i18n.showItalian),
    onClick: () => { i18n.setShowItalian(!i18n.showItalian); itBtn.classList.toggle('on', i18n.showItalian); itBtn.setAttribute('aria-pressed', String(i18n.showItalian)); } }, icon('italian'));
  const bubble = el('div', { class: 'bubble' });
  const mascot = el('span', { class: 'm' });
  const body = el('div', { class: 'stack', id: 'session-body' });
  col.append(el('div', { class: 'topbar session-bar' }, closeBtn, segments, counter, itBtn), el('div', { class: 'speech' }, mascot, bubble), body);
  mount(root, el('div', { class: 'stage' }, horizon(), col));

  // Bring a sheet into view by scrolling the column, and only the column. (scrollIntoView also moves
  // every box around it that can be moved — that pushed the whole page up and the bar out of sight.)
  const bar = col.firstElementChild;
  function bringIntoView(node) {
    const c = col.getBoundingClientRect(), r = node.getBoundingClientRect();
    const below = r.bottom + 16 - c.bottom;                       // how far its lower edge is out of sight
    const room = r.top - (bar.getBoundingClientRect().bottom + 8);   // how far it can go up before it slips under the bar
    const by = Math.min(below, room);
    if (by > 0) col.scrollBy({ top: by, behavior: 'smooth' });
  }
  /** The page and the stage belong at the top; whatever moved them (a keyboard, an old habit) is undone. */
  function settleFrame() {
    try { window.scrollTo(0, 0); } catch {}
    for (let n = col.parentNode; n && n.nodeType === 1; n = n.parentNode) if (n.scrollTop) n.scrollTop = 0;
  }

  const outcomes = [];   // per queue position: 'ok' | 'miss' | undefined
  let answerUi = null;
  let skipRow = null;

  function paintProgress() {
    const cur = session.current();
    const total = session.size;
    clear(segments);
    for (let i = 0; i < total; i++) segments.appendChild(el('i', { class: outcomes[i] === 'ok' ? 'done' : outcomes[i] === 'miss' ? 'miss' : (cur && i === cur.index ? 'now' : '') }));
    counter.textContent = cur ? `${cur.index + 1} / ${total}` : `${total} / ${total}`;
  }

  function show() {
    const cur = session.current();
    if (!cur) { onDone(session.finish()); return; }
    const { item } = cur;
    const q = item.question;
    const mod = ctx.modules.find(m => m.id === item.card.module);
    mascot.textContent = mod?.icon || '🦉';
    const topicLabel = session.label || mod?.topics?.find(t => t.id === item.card.topic)?.label?.de || mod?.name?.de || '';
    bubble.textContent = `${topicLabel ? topicLabel + ' · ' : ''}${cur.rehearsal ? i18n.t('session.again') : i18n.t('session.think')}`;
    paintProgress();
    clear(body);
    const card = questionCard(q, ctx, mod);
    body.appendChild(card);
    answerUi = renderAnswer(q, { i18n, rng: Math.random, cycleSteps: mod?.cycleSteps, onAnswer: response => handle(response, q) });
    const answers = el('div', { class: 'enter' }, answerUi.node);
    body.appendChild(answers);
    // the way out of every card: "Weiß ich nicht" shows the solution and goes on (the card comes back later)
    skipRow = el('div', { class: 'skip-row' }, el('button', { class: 'btn ghost small skip', type: 'button', onClick: () => conclude(session.giveUp(), undefined, q) },
      bilingual({ de: i18n.t('session.skip'), it: i18n.it('session.skip') })));
    body.appendChild(skipRow);
    if (q.media?.figure) awaitFigure(card.querySelector('figure'), q, [answers, skipRow]);
    settleFrame();
    if (q.type === 'gender' && q.noun) audio.speak({ clip: `w_${audio.slug(q.noun.de)}`, text: q.noun.de });
    col.scrollTop = 0;
  }

  /**
   * A question with a picture is asked only once the picture is there: until then the answers wait.
   * When it cannot be loaded the card says so, offers another try, and lets the child leave the
   * question out — nothing is counted for a question she could not see.
   */
  function awaitFigure(fig, q, waiting) {
    const cur = session.current();
    const here = () => session.current()?.index === cur?.index && fig.isConnected;
    const lock = on => { for (const n of waiting) { if (n) { n.classList.toggle('await-figure', on); n.inert = on; } } };
    const load = () => {
      lock(true);
      clear(fig);
      fig.className = 'loading';
      // the words appear only when the picture takes a moment — most of the time it is there at once
      const note = el('div', { class: 'figure-note late' }, i18n.t('session.figure.loading'));
      fig.appendChild(note);
      loadFigure(new URL(q.media.figure, ctx.assetsBase).href).then(svg => {
        if (!here()) return;
        const t = document.createElement('template');
        t.innerHTML = svg;
        const s = t.content.querySelector('svg');
        if (!s) throw new Error('keine SVG-Datei');
        clear(fig);
        fig.className = '';
        fig.appendChild(s);
        lock(false);
      }).catch(err => {
        try { ctx.errors?.record(new Error(`Bild "${q.media.figure}" nicht geladen: ${err?.message || err}`)); } catch {}
        if (!here()) return;
        clear(fig);
        fig.className = 'failed';
        fig.append(el('div', { class: 'figure-note' }, bilingual({ de: i18n.t('session.figure.failed'), it: i18n.it('session.figure.failed') })),
          el('div', { class: 'row center' },
            el('button', { class: 'btn small', type: 'button', onClick: load }, i18n.t('session.figure.retry')),
            el('button', { class: 'btn small ghost', type: 'button', onClick: () => { if (here()) { session.pass(); show(); } } }, i18n.t('session.figure.pass'))));
      });
    };
    load();
  }

  function handle(response, q) {
    const r = session.answer(response);
    if (!r.final) {
      // one retry with the hint
      const sheet = el('section', { class: 'sheet warn' }, el('div', { class: 'head' }, `💡 ${i18n.t('session.almost')}`));
      const hint = typeof q.hintFor === 'function' ? q.hintFor(response) : q.hint;
      if (hint?.de) sheet.appendChild(bilingual(i18n.pick(hint), { cls: 'hint-text' }));
      sheet.appendChild(el('button', { class: 'btn', type: 'button', onClick: () => { sheet.remove(); answerUi.reset(); } }, i18n.t('session.again')));
      body.appendChild(sheet);
      bringIntoView(sheet);
      return;
    }
    conclude(r, response, q);
  }

  /** The card is decided (answered, or given up): colour the answer, show the explanation and "Weiter". */
  function conclude(r, response, q) {
    const cur = session.current();
    skipRow?.remove(); skipRow = null;
    body.querySelectorAll('.sheet.warn').forEach(s => s.remove());   // an open "Fast!" hint
    answerUi.reveal({ ok: r.ok, response, expected: r.expected });
    if (cur) outcomes[cur.index] = r.ok ? 'ok' : 'miss';
    paintProgress();
    const sheet = el('section', { class: `sheet${r.ok ? '' : ' warn'}` });
    sheet.appendChild(el('div', { class: 'head' }, r.ok ? `✓ ${i18n.t(r.outcome === 'first' ? 'session.right' : 'session.right.retry')}` : i18n.t(r.gaveUp ? 'session.skipped' : 'session.wrong')));
    const explain = (!r.ok && q.wrongExplain) ? q.wrongExplain : q.explain;
    if (explain?.de) sheet.appendChild(bilingual(i18n.pick(explain)));
    if (q.type === 'case') audio.speak({ text: `${q.solution} ${q.nounForm}` });
    if (q.type === 'pfill' && q.t) audio.speak({ text: q.t.replace('___', q.correct) });
    if (q.type === 'gender' && q.noun) {
      sheet.appendChild(el('div', { class: 'hint-text' }, `${q.noun.g} ${q.noun.de}${q.noun.pl ? ` · die ${q.noun.pl}` : ''}`, q.noun.it ? el('span', { class: 'it inline' }, ` · ${q.noun.it}`) : null));
      audio.speak({ clip: `a_${audio.slug(q.noun.de)}`, text: `${q.noun.g} ${q.noun.de}` });
    }
    const next = el('button', { class: 'btn primary', type: 'button', onClick: () => { session.next(); show(); } }, i18n.t('session.next'));
    sheet.appendChild(next);
    body.appendChild(sheet);
    settleFrame();
    bringIntoView(sheet);
    setTimeout(() => next.focus({ preventScroll: true }), 50);
  }

  function askQuit() {
    if (body.querySelector('.quit')) return;
    const sheet = el('section', { class: 'sheet plain quit' }, el('div', { class: 'head' }, i18n.t('session.quit.ask')),
      el('div', { class: 'row end' }, el('button', { class: 'btn ghost', type: 'button', onClick: () => sheet.remove() }, i18n.t('session.quit.no')),
        el('button', { class: 'btn', type: 'button', onClick: () => onQuit(session.finish()) }, i18n.t('session.quit.yes'))));
    body.appendChild(sheet);
    bringIntoView(sheet);   // on a long card the question "Aufhören?" would otherwise open below the edge
  }

  show();
}

/** The question card: instruction, prompt (and figure, statement, word). */
function questionCard(q, ctx, mod) {
  const { i18n } = ctx;
  const card = el('section', { class: 'card question enter' });
  card.appendChild(el('span', { class: 'eyebrow' }, i18n.t(instructionKey(q.type))));
  if (q.type === 'gender') {
    if (q.noun.em) card.appendChild(el('div', { class: 'em' }, q.noun.em));
    card.appendChild(el('div', { class: 'word' }, q.noun.de));
    if (q.noun.it) card.appendChild(el('div', { class: 'it' }, q.noun.it));
    return card;
  }
  if (q.type === 'case' || q.type === 'pfill' || q.type === 'pmcq') {
    if (q.em) card.appendChild(el('div', { class: 'em' }, q.em));
    card.appendChild(el('div', { class: 'q' }, q.sentence || q.sent || q.t || ''));
    if (q.sentence_it) card.appendChild(el('div', { class: 'it' }, q.sentence_it));
    if (q.task) card.appendChild(el('div', { class: 'soft' }, q.task));
    if (q.task_it) card.appendChild(el('div', { class: 'it' }, q.task_it));
    if (q.base) card.appendChild(el('div', { class: 'chip' }, q.base));
    return card;
  }
  if (q.media?.figure) {
    card.appendChild(el('figure', {}));   // filled by awaitFigure: the picture, or the word that it is missing
  }
  if (q.type === 'bool') {
    card.appendChild(el('div', { class: 'soft' }, i18n.t('session.says', { name: mod?.mascot?.name || '' })));
    card.appendChild(bilingual(i18n.pick(q.answer.statement), { cls: 'statement' }));
    return card;
  }
  // a text question whose prompt only repeats the instruction shows the instruction alone
  if (!(q.type === 'text' && /^Welches Wort fehlt\?$/.test(q.prompt?.de || ''))) card.appendChild(bilingual(i18n.pick(q.prompt), { cls: 'q' }));
  return card;
}

// Home: greeting, the "Heute" card with one big button, the streak, the
// module tiles, games, last year's modules folded, a tiny footer.
import { el, mount, icon } from '../dom.js';
import { horizon } from '../horizon.js';
import { keys as K } from '../../core/storage.js';
import { planSession, streak, goalReached, testPrepModules } from '../../core/planner.js';
import { summarize, config as srsConfig } from '../../core/srs.js';
import { today as todayOf, weekday, addDays } from '../../core/time.js';
import { footerText } from '../../core/version.js';

const GAMES = [{ id: 'wordrain', icon: '🌧️', name: { de: 'Wort-Regen', it: 'Pioggia di parole' } }];

/** Days practised: the new cross-module record plus the old trainer's, so the streak carries over. */
export function practisedDays(store, profile) {
  const out = {};
  for (const [d, v] of Object.entries(store.get(K.gramDays(profile), {}) || {})) if ((v?.a || 0) > 0) out[d] = { a: v.a };
  for (const [d, v] of Object.entries(store.get(K.planDays(profile), {}) || {})) if ((v?.a || 0) > 0) out[d] = { a: (out[d]?.a || 0) + v.a };
  // a finished round of the speed drill is practice too
  for (const key of [K.drillRounds(profile), K.drillCalm(profile), K.convRounds(profile)])
    for (const r of Object.values(store.get(key, {}) || {})) if (r?.day && (r.n || 0) > 0) out[r.day] = { a: (out[r.day]?.a || 0) + r.n };
  return out;
}

export async function renderHome(root, ctx) {
  const { i18n, store, profile } = ctx;
  const today = todayOf();
  const cards = await ctx.allCards();                    // every active module's cards with records
  const dayRec = store.get(K.planDays(profile.key), {})?.[today] || null;
  const plan = store.get(K.plan(profile.key), null);
  const planned = planSession({ cards, today, dayRecord: dayRec, plan, cfg: ctx.plannerCfg });
  const dueTotal = planned.counts.dueTotal;
  const newInSession = planned.counts.new;
  const days = practisedDays(store, profile.key);
  const n = streak(days, today);
  const reached = goalReached(dayRec, ctx.plannerCfg);
  const prep = testPrepModules(plan, today, ctx.plannerCfg);

  const col = el('div', { class: 'col enter' });
  const toggles = el('div', { class: 'row', style: { marginLeft: 'auto', flexWrap: 'nowrap' } },
    el('button', { class: `icon-btn${i18n.showItalian ? ' on' : ''}`, type: 'button', title: i18n.t('home.italian'), 'aria-pressed': String(i18n.showItalian), onClick: () => { i18n.setShowItalian(!i18n.showItalian); renderHome(root, ctx); } }, icon('italian')),
    el('button', { class: `icon-btn${ctx.audio.enabled ? ' on' : ''}`, type: 'button', title: i18n.t('home.sound'), 'aria-pressed': String(ctx.audio.enabled), onClick: () => { ctx.audio.setEnabled(!ctx.audio.enabled); renderHome(root, ctx); } }, icon(ctx.audio.enabled ? 'sound' : 'mute')));
  // the avatar is the way to "Wer lernt heute?" — big enough for a child to see whose turn it is, and to change it
  col.appendChild(el('div', { class: 'greet' }, el('button', { class: 'disc switch', type: 'button', title: i18n.t('home.switch'), 'aria-label': i18n.t('home.switch'), onClick: () => ctx.go('welcome') }, profile.avatar),
    el('div', {}, el('h1', {}, i18n.t('home.hello', { name: profile.name })), el('div', { class: 'soft' }, i18n.t('home.sub'))), toggles));

  // the Heute card
  const todayCard = el('section', { class: 'card today' });
  todayCard.appendChild(el('div', { class: 'row spread' }, el('span', { class: 'eyebrow' }, i18n.t('home.today')),
    el('span', { class: 'streak' }, n ? `🔥 ${n === 1 ? i18n.t('home.streak.one') : i18n.t('home.streak', { n })}` : `✨ ${i18n.t('home.streak.none')}`)));
  const big = dueTotal || newInSession;
  // a child whose topics hold no cards, but a speed drill (the times tables): the Heute card belongs to the drill
  const drill = planned.cards.length === 0 ? ctx.activeModules().find(m => m.engine === 'drill') || null : null;
  const drillToday = drill?.todayLine?.() || null;
  const what = drillToday ? drillToday.what : dueTotal === 0 ? (newInSession ? i18n.t('home.waiting.new', { n: newInSession }) : i18n.t('home.waiting.none')) : dueTotal === 1 ? i18n.t('home.waiting.one') : i18n.t('home.waiting', { n: dueTotal });
  const modulesLine = planned.cards.length ? [...new Set(planned.cards.map(c => ctx.moduleName(c.module)))].join(' · ') : '';
  todayCard.appendChild(el('div', { class: 'plan' }, el('span', { class: 'big' }, drill ? drill.icon : big ? String(big) : '✨'),
    el('div', {}, el('div', { class: 'what' }, what), el('div', { class: 'soft' }, drillToday ? drillToday.sub : [dueTotal && newInSession ? i18n.t('home.new', { n: newInSession }) : null, modulesLine].filter(Boolean).join(' · ')))));
  // week strip: Monday … Sunday of this week
  const monday = addDays(today, -weekday(today));
  const week = el('div', { class: 'week' });
  ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].forEach((lab, i) => {
    const d = addDays(monday, i);
    const on = !!days[d];
    week.appendChild(el('div', { class: 'd' }, el('span', { class: `dot${on ? ' on' : ''}${d === today ? ' today' : ''}` }, on ? '✓' : ''), lab));
  });
  todayCard.appendChild(week);
  const active = ctx.activeModules();
  if (!active.length && GAMES.length) {
    // a child whose class has no topics yet (the old app showed her the game only): the big button leads to the game
    const g = GAMES[0];
    todayCard.appendChild(el('button', { class: 'btn primary', type: 'button', style: { width: '100%' }, onClick: () => ctx.go('game', { id: g.id }) }, `${g.icon} ${i18n.t('home.play', { name: g.name.de })}`));
  } else if (drill) {
    todayCard.appendChild(el('button', { class: 'btn primary', type: 'button', style: { width: '100%' }, onClick: () => ctx.go('module', { id: drill.id }) }, `${drill.icon} ${i18n.t('home.practise', { name: drill.name.de })}`));
  } else {
    todayCard.appendChild(el('button', { class: 'btn primary', type: 'button', style: { width: '100%' }, disabled: planned.cards.length === 0,
      onClick: () => ctx.startSession({ cards: () => ctx.allCards(), module: 'mixed', mode: 'mixed', grammar: true }) }, reached ? i18n.t('home.goal.done') : i18n.t('home.go')));
  }
  col.appendChild(todayCard);

  // module tiles
  const head = el('div', { class: 'row spread' }, el('h2', {}, i18n.t('home.topics')));
  const prepEntries = Object.entries(prep);
  if (prepEntries.length) head.appendChild(el('span', { class: 'chip' }, i18n.t('home.test', { date: fmtDate(plan.tests[prepEntries[0][0]]), module: ctx.moduleName(prepEntries[0][0]) })));
  if (active.length) col.appendChild(head);
  const tiles = el('div', { class: 'tiles' });
  const quizSrs = store.get(K.quizSrs(profile.key), {}) || {};
  for (const m of active) {
    // a quiz module's numbers are its OWN cards' — the record store is shared by all quiz modules
    const own = m.engine === 'quiz' ? Object.fromEntries(cards.filter(c => c.module === m.id && quizSrs[c.id]).map(c => [c.id, quizSrs[c.id]])) : null;
    const sum = own ? summarize(own, today, srsConfig(m.srs || {})) : m.summary?.(ctx) || { total: 0, mastered: 0, due: 0 };
    const total = m.engine === 'quiz' ? m.count : sum.total;
    const p = total ? Math.round(100 * sum.mastered / total) : 0;
    const sub = m.tileLine?.(ctx) ?? (sum.due ? i18n.t('module.due', { n: sum.due }) : i18n.t('module.mastered', { n: sum.mastered, total }));
    tiles.appendChild(el('button', { class: 'tile', type: 'button', onClick: () => ctx.go('module', { id: m.id }) },
      el('span', { class: 'mascot', style: { background: m.tint || 'var(--card-tint)' } }, m.icon), el('span', { class: 't' }, m.name.de),
      el('span', { class: 'foot' }, el('span', { class: 's' }, sub), el('span', { class: 'ring', style: { '--p': String(p) } }))));
  }
  if (active.length) col.appendChild(tiles);

  // games
  col.appendChild(el('div', { class: 'row spread' }, el('h2', {}, i18n.t('home.games'))));
  const games = el('div', { class: 'tiles' });
  for (const g of GAMES) {
    const high = store.get(K.wrHigh(profile.key), 0) || 0;
    games.appendChild(el('button', { class: 'tile', type: 'button', onClick: () => ctx.go('game', { id: g.id }) },
      el('span', { class: 'mascot', style: { background: 'var(--m-wordrain)' } }, g.icon), el('span', { class: 't' }, g.name.de),
      el('span', { class: 'foot' }, el('span', { class: 's' }, high ? `Rekord ${high}` : ''))));
  }
  col.appendChild(games);

  // folded away, still playable, never in the plan: last year's modules of this child's class, and the other classes' modules
  // "finished" is an archived module of this child's class or of a class she has been through
  const g = profile.grade;
  const past = m => m.archive && (ctx.fitsGrade(m) || (g && Array.isArray(m.grades) && m.grades.every(x => x < g)));
  for (const [label, list] of [['home.archive', ctx.modules.filter(past)], ['home.others', ctx.modules.filter(m => !past(m) && !ctx.fitsGrade(m))]]) {
    if (!list.length) continue;
    const row = el('div', { class: 'folded' }, el('span', { class: 'muted', style: { fontWeight: '800' } }, `${i18n.t(label)}:`));
    for (const m of list) row.appendChild(el('button', { class: 'mini', type: 'button', onClick: () => ctx.go('module', { id: m.id }) }, `${m.icon} ${m.name.de}`));
    col.appendChild(row);
  }

  col.appendChild(el('div', { class: 'foot-note' },
    el('span', {}, footerText(ctx.version, ctx.sync.status)),
    el('span', {}, el('button', { type: 'button', onClick: () => ctx.go('welcome') }, i18n.t('home.switch')), ' · ', el('button', { type: 'button', onClick: () => ctx.go('eltern') }, i18n.t('footer.parents')))));
  mount(root, el('div', { class: 'stage' }, horizon(), col));
}

function fmtDate(day) {
  const [y, m, d] = String(day).split('-');
  return `${Number(d)}.${Number(m)}.`;
}

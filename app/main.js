// Wires the core and the screens together. Loaded by boot.js with the
// version as a cache-breaker; start() is called once.
import { createStore, keys as K } from './core/storage.js';
import { createFamilySync } from './core/sync.js';
import { createErrorLog } from './core/errors.js';
import { createAudio } from './core/audio.js';
import { createI18n } from './core/i18n.js';
import { createContent } from './core/content.js';
import { createRouter, profileFromSearch } from './core/router.js';
import { createSession, STORE_KEY } from './core/session.js';
import { seedLegacySettings } from './core/settings.js';
import { planSession, testPrepModules, config as planConfig } from './core/planner.js';
import { config as srsConfig } from './core/srs.js';
import { today as todayOf } from './core/time.js';
import { listProfiles, getProfile, currentProfileKey, setCurrentProfile, adoptLegacyProfiles, parseOldProfiles, completeFromOldApp, PROVISIONAL } from './core/profiles.js';
import { STRINGS } from './ui/strings.js';
import { el, mount } from './ui/dom.js';
import { preloadFigures } from './ui/figures.js';
import { renderWelcome } from './ui/screens/welcome.js';
import { renderHome } from './ui/screens/home.js';
import { renderModule } from './ui/screens/module.js';
import { renderSessionScreen } from './ui/screens/session.js';
import { renderResults } from './ui/screens/results.js';
import { createEllaModule } from './engines/ella/index.js';
import { createWordRain } from './engines/wordrain/index.js';
import { createDrillModule } from './engines/drill/index.js';
import { createConvertModule } from './engines/convert/index.js';

const TINTS = { whales: 'var(--m-whales)', nouns: 'var(--m-ella)', states: 'var(--m-states)', germany: 'var(--m-states)', water: 'var(--m-archive)', book: 'var(--m-archive)', magnetism: 'var(--m-archive)', einmaleins: 'var(--m-drill)', laengen: 'var(--m-convert)' };

export async function start({ version = 'dev' } = {}) {
  const root = document.getElementById('app') || document.body.appendChild(el('div', { id: 'app' }));
  const namespace = globalThis.LP_NAMESPACE || '';
  let sync;
  const store = createStore({ namespace, onDirty: k => sync?.markDirty(k), onRemove: k => sync?.remove(k) });
  let errors = null;
  // Preview only — the sync test (…/next/?synctest=1&familie=test-…): the preview may then talk to the
  // real cloud, but only as a made-up TEST family. Two locks keep the real family out of it: the code
  // must start with "test-", and it must not be the code the real app on this device uses.
  let syncTest = false;
  if (namespace) {
    try {
      const flag = new URLSearchParams(location.search).get('synctest');
      if (flag === '1' || flag === '0') store.set(K.appStaging(), { ...(store.get(K.appStaging(), null) || {}), sync: flag === '1' });
      syncTest = !!(store.get(K.appStaging(), null) || {}).sync;
    } catch {}
  }
  const testCodeOnly = code => /^test-[A-Za-z0-9_-]{11,59}$/.test(String(code)) && !store.sameAsLive(K.familyId(), code);
  sync = createFamilySync({ store, onError: err => errors?.record(err), allowNamespaced: syncTest, acceptCode: namespace ? testCodeOnly : null });
  errors = createErrorLog({ store, version, page: () => location.hash });
  errors.install();
  const audio = createAudio({ store, clipUrl: name => new URL(`../audio/${name}.mp3`, import.meta.url).href });
  // Preview only: once per device its learning data is copied into the preview's own namespace
  // (never the family code), so the preview shows the real profiles with all their history.
  // Where the real app already keeps the family's profiles, the copy brings them along. Where
  // it does not (a device still on the old app's data), profiles someone made by hand in the
  // preview are dropped and found again from the data — as the real app does on its first start.
  // Nothing to copy yet (no data in this browser): it is tried again on the next start.
  if (namespace && !(store.get(K.appStaging(), null) || {}).copied) {
    try {
      const n = store.copyFromLive();
      if (n) { if (!store.sameAsLive(K.familyProfiles(), store.getRaw(K.familyProfiles()))) { store.removeRaw(K.familyProfiles()); store.removeRaw(K.appMigrated()); } store.set(K.appStaging(), { ...(store.get(K.appStaging(), null) || {}), copied: todayOf(), n }); }
    } catch (err) { errors.record(err); }
  }
  seedLegacySettings(store);
  // Has this device taken the children over from the old app yet? "Done" needs both the marker AND a
  // profiles entry, looked at BEFORE anything below writes one. A device that lost the entry (the
  // preview's copy dropped it, storage was cleared in part) takes the children over again; a profile a
  // parent removed stays removed, because removing keeps the entry.
  let mustTakeOver = !(store.get(K.appMigrated(), null) || {}).oldProfiles || !store.has(K.familyProfiles());
  // Progress from the old app on this device: its children are there at once, nothing to set up.
  const adopt = () => { try { return adoptLegacyProfiles(store).length; } catch (err) { errors.record(err); return 0; } };
  adopt();
  // The old app kept each child's class and picture in its page. While that page is still there
  // (under legacy/ since the switch) the found profiles are completed from
  // it, once — so both children are set up as before with nobody typing anything.
  // A device does this take-over once (app_migrated): then also a child the old app knew but
  // who has no data on this device gets her profile — the old app showed both on every device.
  let completing = null;
  const completeProfiles = () => {
    if (completing) return completing;
    if (!mustTakeOver && !listProfiles(store).some(p => p.updatedAt === PROVISIONAL)) return Promise.resolve(0);
    completing = (async () => {
      for (const path of ['../legacy/index.html', '../index.html']) {   // where the old page is kept since the switch; where it was before
        try {
          const res = await fetch(new URL(path, import.meta.url), { cache: 'no-cache' });
          if (!res.ok) continue;
          const old = parseOldProfiles(await res.text());
          if (!old.length) continue;
          const first = mustTakeOver;
          const n = completeFromOldApp(store, old, { create: first }).length;
          if (first) { store.set(K.appMigrated(), { ...(store.get(K.appMigrated(), null) || {}), oldProfiles: todayOf() }); mustTakeOver = false; }
          return n;
        } catch {}
      }
      return 0;
    })().catch(() => 0).finally(() => { completing = null; });
    return completing;
  };
  // German only is the standard; 🇮🇹 shows the Italian lines, which are on the page all along (hidden by the style sheet)
  const paintItalian = () => document.documentElement.classList.toggle('it-on', i18n.showItalian);
  const i18n = createI18n({ store, strings: STRINGS, onChange: () => paintItalian() });
  paintItalian();
  const content = createContent();
  const plannerCfg = planConfig();
  const pending = {};
  const live = { session: null, summary: null, after: null, extras: null };

  const ctx = {
    version, namespace, syncTest, store, sync, errors, audio, i18n, content, plannerCfg,
    assetsBase: new URL('../assets/', import.meta.url).href,
    modules: [], games: {}, profile: null, lastSessionConfig: null, lastHomeConfig: null, router: null,
    go(name, params = {}) {
      if (params.form) pending.form = params.form;
      router.navigate([name, ...(params.id ? [params.id] : [])], params.form ? { form: '1' } : {});
    },
    moduleName(id) { return ctx.modules.find(m => m.id === id)?.name?.de || id; },
    get ella() { return ctx.modules.find(m => m.engine === 'ella') || null; },
    /** A module is for this child when it names no grades, the profile has none, or the grade is listed. */
    fitsGrade(mod) { const g = ctx.profile?.grade; return !g || !Array.isArray(mod.grades) || !mod.grades.length || mod.grades.includes(g); },
    /** The modules in today's plan and on the tiles: not archived, and for this child's grade. */
    activeModules() { return ctx.modules.filter(m => !m.archive && ctx.fitsGrade(m)); },
    async cardsOf(mod) {
      if (mod.engine !== 'quiz') return mod.cards ? mod.cards(ctx) : [];
      const qs = await content.questions(mod);
      return content.cardsFor(mod, qs, store.get(K.quizSrs(ctx.profile.key), {}) || {}, { cfg: mod.srs });
    },
    async allCards() {
      const lists = await Promise.all(ctx.activeModules().map(m => ctx.cardsOf(m)));
      return lists.flat();
    },
    /**
     * Start a session. Either `cards` (planned here; `grammar` adds Ella's grammar items)
     * or ready-made `items`. `cards` is best a FUNCTION returning the cards (it may be
     * async): "Nochmal" then plans the next round from the records as they are now, not
     * from the list of the round before. `free`: the child picked a module or topic —
     * the old quiz's order, no new-card limits. `after(summary)` may return extras for
     * the results screen.
     */
    async startSession({ cards = null, items = null, module = 'mixed', mode = 'mixed', grammar = false, free = false, label = null, after = null, skipCheck = false }) {
      const today = todayOf();
      // Ella's grammar items and checks belong to a round only when the trainer is this child's module
      const ella = ctx.ella && (module === 'nouns' || ctx.fitsGrade(ctx.ella)) ? ctx.ella : null;
      const config = { cards, items, module, mode, grammar, free, label, after };
      // a Meister-Check that waited too long comes first, with its announcement (old trainer rule)
      if (!skipCheck && cards && ella && (module === 'mixed' || module === 'nouns')) {
        const k = ella.overdueCheck();
        if (k) { ctx.lastHomeConfig = config; ctx.mcFromTraining = true; router.navigate(['ella', 'mc', k]); return; }
      }
      let list = items;
      if (!list) {
        let pool = typeof cards === 'function' ? await cards() : cards;
        if (typeof cards !== 'function') pool = freshRecords(pool);
        const dayRec = store.get(K.planDays(ctx.profile.key), {})?.[today] || null;
        const plan = store.get(K.plan(ctx.profile.key), null);
        // In the days before a test on another topic the whole round belongs to that topic: the trainer's
        // grammar sentences (up to four of the ten places) wait until the test is over.
        const testElsewhere = Object.keys(testPrepModules(plan, today, plannerCfg)).some(m => m !== ella?.id);
        const extra = grammar && ella && !testElsewhere ? ella.extraItems(4) : [];
        const planned = planSession({ cards: pool, today, dayRecord: dayRec, plan, free, cfg: { ...plannerCfg, sessionSize: Math.max(1, plannerCfg.sessionSize - extra.length) } });
        list = planned.cards.map(card => ({ card, question: card.question }));
        for (const it of extra) list.splice(Math.floor(Math.random() * (list.length + 1)), 0, it);
      }
      ctx.lastSessionConfig = { ...config, skipCheck: true };
      ctx.ellaStartMastered = ella ? ella.masteredNow() : 0;
      // concept bookkeeping belongs to the daily training only — a drill or a quiz round never moved a concept (old trainer)
      live.after = after || (ella && grammar ? sum => ella.afterTraining(sum, ctx.ellaStartMastered) : null);
      // the pictures of this round, fetched before their cards come up
      preloadFigures(list.map(it => it.question?.media?.figure).filter(Boolean).map(f => new URL(f, ctx.assetsBase).href));
      live.session = createSession({ items: list, profile: ctx.profile.key, store, today, module, mode, label });
      router.navigate(['session']);
    },
  };

  /** A ready-made card list: look every record up again (the list may be a round old). */
  function freshRecords(cards) {
    const stores = {};
    return (cards || []).map(c => {
      const key = STORE_KEY[c.store]?.(ctx.profile.key);
      if (!key) return c;
      const all = stores[key] || (stores[key] = store.get(key, {}) || {});
      return { ...c, rec: all[c.id] };
    });
  }

  async function loadModules() {
    const index = await content.index();
    const out = [];
    for (const m of index) {
      // one missing or broken module must not keep the child from the others
      try {
        if (m.kind === 'quiz') {
          const mod = await content.module(m.id);
          if (!mod) continue;
          const count = (await content.questions(mod)).length;
          out.push({ ...mod, srs: srsConfig(mod.srs || {}), count, tint: TINTS[m.id] || 'var(--card-tint)' });
        } else if (m.kind === 'pack' && m.id === 'nouns') {
          const data = await content.nounPack(m.id);
          if (data) out.push(createEllaModule(ctx, data));
        } else if (m.kind === 'drill') {
          // a speed drill: its questions are worked out from the numbers in its module.json
          const data = await content.module(m.id);
          if (data) out.push(createDrillModule(ctx, data, { tint: TINTS[m.id] }));
        } else if (m.kind === 'convert') {
          // converting units: its questions are worked out from the units and levels in its module.json
          const data = await content.module(m.id);
          if (data) out.push(createConvertModule(ctx, data, { tint: TINTS[m.id] }));
        }
      } catch (err) { errors.record(new Error(`Modul "${m.id}" konnte nicht geladen werden: ${err?.message || err}`)); }
    }
    if (!out.length) throw new Error('Kein Modul konnte geladen werden.');
    ctx.modules = out;
    const ella = ctx.ella;
    if (ella) { const game = createWordRain(ctx, [...ella.byDe.values()]); ctx.games.wordrain = root => game.render(root); }
    // a round of a drill runs as a game: a screen that is never drawn again under the child when synced data arrives
    for (const m of out) if (m.engine === 'drill' || m.engine === 'convert') ctx.games[m.id] = root => m.play(root);
  }

  // An old link or bookmark names the child (?profil=…): it wins over the profile this device
  // remembers, once, and is then taken out of the address. With two or more profiles and no
  // such link, a fresh page starts at "Wer lernt heute?" — on a shared tablet the last child
  // must not silently become the next one (wrong answers lower her boxes for good).
  const linked = profileFromSearch(location.search);
  if (linked && getProfile(store, linked)) {
    setCurrentProfile(store, linked);
    try { const u = new URL(location.href); u.searchParams.delete('profil'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch {}
  }
  let mustPick = !(linked && getProfile(store, linked)) && listProfiles(store).length > 1;
  ctx.profileChosen = () => { mustPick = false; };
  // "Wer bist du?" stood in for another screen (an old link straight to the game or to Ella): go there, not home
  ctx.afterPick = () => {
    const [name] = router.current.path;
    if (['module', 'ella', 'game'].includes(name)) router.navigate(router.current.path, router.current.params, { replace: true });
    else ctx.go('home');
  };

  function requireProfile() {
    const key = mustPick ? null : currentProfileKey(store);
    const p = key ? getProfile(store, key) : null;
    if (p) { ctx.profile = p; return true; }
    return false;
  }

  const screens = {
    async welcome() { ctx.profile = null; const form = router.current.params.form ? pending.form : null; pending.form = null; renderWelcome(root, ctx, { form }); },
    async home() { if (!requireProfile()) return screens.welcome(); await renderHome(root, ctx); },
    async module(id) { if (!requireProfile()) return screens.welcome(); await renderModule(root, ctx, { id }); },
    async ella(sub, id) { if (!requireProfile()) return screens.welcome(); const m = ctx.ella; if (m) await m.route(root, ctx, sub, id); else router.navigate(['home']); },
    async game(id) { if (!requireProfile()) return screens.welcome(); const g = ctx.games?.[id]; if (g) await g(root, ctx); else router.navigate(['home']); },
    async session() {
      if (!requireProfile() || !live.session) return router.navigate(['home'], {}, { replace: true });
      renderSessionScreen(root, ctx, live.session, {
        onDone: summary => {
          live.summary = summary; live.session = null;
          try { live.extras = live.after ? live.after(summary) : null; } catch (err) { errors.record(err); live.extras = null; }
          router.navigate(['results'], {}, { replace: true });
        },
        onQuit: () => { live.session = null; router.navigate(['home'], {}, { replace: true }); },
      });
    },
    async results() {
      if (!requireProfile() || !live.summary) return router.navigate(['home'], {}, { replace: true });
      renderResults(root, ctx, live.summary, {
        extras: live.extras,
        onAgain: () => { const c = ctx.lastSessionConfig; live.summary = null; if (c) ctx.startSession(c); else router.navigate(['home']); },
        onDone: () => { live.summary = null; router.navigate(['home'], {}, { replace: true }); },
      });
    },
    async eltern() { const mod = await import('./ui/screens/eltern.js').catch(() => null); if (mod) await mod.renderEltern(root, ctx); else router.navigate(['home']); },
  };

  const router = createRouter({
    onChange: async route => {
      const [name, ...rest] = route.path;
      const fn = screens[name] || (listProfiles(store).length && currentProfileKey(store) ? screens.home : screens.welcome);
      try { await fn(...rest); }
      catch (err) { errors.record(err); failScreen(err); }
    },
  });
  ctx.router = router;

  /** Something could not be shown: say so, and offer the two ways out. */
  function failScreen(err) {
    mount(root, el('div', { class: 'col' }, el('div', { class: 'notice' }, i18n.t('error.content'), ' ', String(err?.message || err)),
      el('div', { class: 'row' }, el('button', { class: 'btn primary', type: 'button', onClick: () => location.reload() }, 'Nochmal versuchen'),
        ctx.modules.length ? el('button', { class: 'btn', type: 'button', onClick: () => router.navigate(['home']) }, 'Zur Startseite') : null)));
  }

  // The sync starts before the content loads: the family link is taken out of the address
  // and the pull runs even if a content file is missing.
  let started = false;
  /** Draw the open screen again when its data changed under it — never a round, never a form someone is filling in. */
  const refresh = () => {
    if (!started) return;
    const [name] = router.current.path;
    const onPicker = !['home', 'module', 'ella', 'game', 'session', 'results', 'eltern'].includes(name);
    // the parents' overview is a read-only page of numbers: it follows the data too (the other tabs hold forms and lists in use)
    const onOverview = name === 'eltern' && (ctx.elternTab || 'overview') === 'overview';
    if (name === 'home' || name === 'module' || onOverview || (onPicker && !root.querySelector('.form'))) router.navigate(router.current.path, router.current.params, { replace: true });
  };
  window.addEventListener('familysync-pulled', () => {
    // progress that arrived for a child this family has no profile for yet
    if (adopt()) completeProfiles().then(n => { if (n) refresh(); });
    refresh();   // the picker shows the family's profiles as soon as they arrive
  });
  sync.init();

  try { await loadModules(); }
  catch (err) { errors.record(err); failScreen(err); return; }

  // iOS only lets a page play sound after a real tap; keep trying on every tap until it worked
  const unlock = () => { audio.unlock(); if (audio.unlocked) for (const ev of ['pointerup', 'touchend', 'click']) document.removeEventListener(ev, unlock, true); };
  for (const ev of ['pointerup', 'touchend', 'click']) document.addEventListener(ev, unlock, { capture: true, passive: true });

  // A tab that stays open for days: when it comes back and a newer version is online, reload — never during a round or a game.
  let lastVersionCheck = Date.now();
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastVersionCheck < 10 * 60 * 1000) return;
    lastVersionCheck = Date.now();
    try {
      const res = await fetch(new URL('../version.json', import.meta.url), { cache: 'no-store' });
      if (!res.ok) return;
      const online = (await res.json())?.version;
      if (typeof online === 'string' && version !== 'dev' && online !== version && !live.session && !['session', 'game'].includes(router.current.path[0])) location.reload();
    } catch {}
  });

  // first run with found profiles: give the old page a moment, so the first screen already knows each child's class
  const taking = completeProfiles();
  await Promise.race([taking, new Promise(r => setTimeout(r, 2500))]);
  // a second child may just have got her profile: then this start, too, begins at "Wer lernt heute?"
  mustPick = !(linked && getProfile(store, linked)) && listProfiles(store).length > 1;
  taking.then(n => { if (n) refresh(); });   // a slow line: the screen catches up when the old page has arrived

  // iPad: a tap into a text field can push the whole page up, and the bar with ✕ out of sight.
  // The app fills the window exactly and scrolls inside its own column, so while no on-screen
  // keyboard takes room the page itself belongs at the top.
  const settle = () => {
    const vv = window.visualViewport;
    if (!vv || window.scrollY === 0) return;
    if (vv.height >= window.innerHeight - 1) window.scrollTo(0, 0);
  };
  window.addEventListener('scroll', settle, { passive: true });
  document.addEventListener('focusout', () => setTimeout(settle, 60));

  started = true;
  router.start();
  return ctx;
}

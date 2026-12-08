// Smoke test in WebKit (Safari's engine): the app boots at the main address,
// a profile is created, sessions of every kind run to the results, the
// trainer, the game and the parents' screens open — with no page errors and
// the expected storage keys written. Then the old addresses (the forwarders)
// and the preview shell with its own namespace. Run with `npm run smoke` (needs `npx playwright
// install webkit`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { webkit } from 'playwright';
import { startServer } from '../../tools/serve.mjs';

let server, url, browser, page;
const errors = [];
let picturesDown = false;   // a test switches the pictures off, as a tablet without Wi-Fi would have it
let timedDrill = false;     // a test hands the app the Einmaleins module as a timed one: the speed round is switched off in the module file, not gone

before(async () => {
  ({ server, url } = await startServer({ port: 0 }));
  browser = await webkit.launch();
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (picturesDown && u.pathname.endsWith('.svg')) return r.abort();
    if (!(u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return r.abort();
    if (timedDrill && u.pathname.endsWith('/content/einmaleins/module.json')) {
      const response = await r.fetch();
      return r.fulfill({ response, json: { ...(await response.json()), mode: 'timed' } });
    }
    return r.continue();
  });
});
after(async () => { await browser?.close(); server?.close(); });

const wait = ms => page.waitForTimeout(ms);
const kind = () => page.evaluate(() => document.querySelector('.fill-input') ? 'text' : document.querySelector('.order-pool') ? 'order' : document.querySelector('.pairs') ? 'pairs' : document.querySelector('.cycle') ? 'cycle' : document.querySelector('.answers-wrap .answers') ? 'multi' : 'tap');

/** Answer the current card once (wrong answers get their retry), then press Weiter. */
async function answerOne() {
  const k = await kind();
  const retry = async () => { const again = await page.$('.sheet .btn:not(.primary)'); if (again) { await again.click(); await wait(150); return true; } return false; };
  if (k === 'text') { await page.fill('.fill-input', 'x'); await page.click('.answers-wrap .btn.primary'); await wait(200); if (await retry()) { await page.fill('.fill-input', 'y'); await page.click('.answers-wrap .btn.primary'); } }
  else if (k === 'order') { for (const b of await page.$$('.order-pool .answer')) await b.click(); await page.click('.answers-wrap .btn.primary'); await wait(200); if (await retry()) { for (const b of await page.$$('.order-pool .answer')) await b.click(); await page.click('.answers-wrap .btn.primary'); } }
  else if (k === 'pairs') { const go = async () => { const L = await page.$$('.pairs .pairs-col:first-child .answer'), R = await page.$$('.pairs .pairs-col:last-child .answer'); for (let i = 0; i < L.length; i++) { await L[i].click(); await R[i].click(); } await page.click('.answers-wrap .btn.primary'); }; await go(); await wait(200); if (await retry()) await go(); }
  else if (k === 'multi') { const go = async () => { await (await page.$('.answers-wrap .answer:not(:disabled)')).click(); await page.click('.answers-wrap .btn.primary'); }; await go(); await wait(200); if (await retry()) await go(); }
  else { await (await page.$('.answers .answer:not(:disabled)')).click(); await wait(200); if (await retry()) await (await page.$('.answers .answer:not(:disabled)')).click(); }
  await wait(450);   // the sheet has come up and the column has scrolled to it
  await frameHolds('with the feedback sheet open');
  const next = await page.$('.sheet .btn.primary');
  if (next) await next.click();
  await wait(200);
}
// a round holds up to 10 cards and every miss is asked once more: at most 20 answers
// The frame of a round: the bar with ✕ and 🇮🇹 is on screen, the stage has not moved, the column ends at the window's edge.
async function frameHolds(when) {
  const f = await page.evaluate(() => {
    const bar = document.querySelector('.session-bar'), stage = document.querySelector('.stage'), col = document.querySelector('.col');
    if (!bar) return null;
    return { barTop: Math.round(bar.getBoundingClientRect().top), stage: stage.scrollTop, page: window.scrollY, colOver: Math.round(col.getBoundingClientRect().bottom - window.innerHeight) };
  });
  if (f) assert.deepEqual({ barOnScreen: f.barTop >= 0, stage: f.stage, page: f.page, colOver: Math.max(0, f.colOver) }, { barOnScreen: true, stage: 0, page: 0, colOver: 0 }, `the frame ${when}: ${JSON.stringify(f)}`);
}
async function playSession(max = 24) {
  for (let i = 0; i < max; i++) { if (!(await page.$('.counter'))) break; await answerOne(); await frameHolds('on the next card'); }
  assert.equal(await page.evaluate(() => location.hash), '#/results', 'the session ends on the results screen');
}

test('boots, creates a profile, shows the home screen', async () => {
  await page.goto(url + 'index.html', { waitUntil: 'networkidle' });
  assert.ok(await page.$('.avatar.new'), 'welcome screen');
  await page.click('.avatar.new');
  await page.fill('#profile-name', 'Testkind');
  await page.selectOption('#profile-grade', '4');
  await page.click('.btn.primary');
  await wait(600);
  assert.equal(await page.evaluate(() => location.hash), '#/home');
  assert.ok(await page.$('.today .btn.primary'), 'the big button');
  assert.deepEqual(errors, []);
});

test('the daily training from the home screen runs to the results', async () => {
  await page.click('.today .btn.primary');
  await wait(600);
  assert.ok(await page.$('.counter'));
  await playSession();
  await page.click('.actions .btn.primary');
  await wait(400);
  assert.equal(await page.evaluate(() => location.hash), '#/home');
  assert.deepEqual(errors, []);
});

test('a water-cycle topic session covers the diagram, order and pairs types', async () => {
  await page.evaluate(() => { location.hash = '#/module/water'; });
  await wait(500);
  await page.locator('.topic').nth(3).click();   // Wasserkreislauf
  await wait(500);
  await playSession();
  assert.deepEqual(errors, []);
});

test('a question with a picture waits for its picture; one that does not load is said, tried again or left out', async () => {
  const state = () => page.evaluate(() => {
    const fig = document.querySelector('.question figure');
    // the number of answers booked on map cards (every booked answer adds one to its card's "s"), whether the card was new or not
    const srs = Object.keys(localStorage).filter(k => k.startsWith('wq_srs_')).flatMap(k => Object.entries(JSON.parse(localStorage.getItem(k)))).filter(([id]) => id.startsWith('de_karte')).reduce((n, [, rec]) => n + (rec?.s || 0), 0);
    return { fig: fig ? (fig.className || 'shown') : 'none', svg: !!fig?.querySelector('svg'), waiting: document.querySelectorAll('.await-figure').length, counter: document.querySelector('.counter')?.textContent, sheet: !!document.querySelector('.sheet'), srs };
  });
  const openMaps = async () => { await page.evaluate(() => { location.hash = '#/module/germany'; }); await wait(500); await page.locator('.topic', { hasText: 'Karte' }).first().click(); };
  // the daily training before this test may have asked a map card or two, and this round may ask one of them again:
  // what counts here is the number of booked answers — it stays while a card waits, and goes up by one with the answer
  const base = (await state()).srs;
  // with the pictures there: the map is on the card, the answers are free
  await openMaps();
  await wait(500);
  assert.deepEqual(await state(), { fig: 'shown', svg: true, waiting: 0, counter: '1 / 10', sheet: false, srs: base });
  await page.click('.session-bar .icon-btn'); await wait(150); await page.locator('.quit .btn:not(.ghost)').click(); await wait(400);
  // without them (and with nothing kept from before: a new visit)
  picturesDown = true;
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.avatar', { hasText: 'Testkind' }).click(); await wait(500);   // the same child again: the picker also shows the children of the old page
  await openMaps();
  await wait(3200);                      // three tries
  let st = await state();
  assert.deepEqual([st.fig, st.svg, st.waiting, st.counter], ['failed', false, 2, '1 / 10'], 'the card says that its picture is missing, the answers wait');
  await page.locator('.answers .answer').first().click({ force: true }).catch(() => {});   // a tap on a waiting answer does nothing
  await wait(200);
  st = await state();
  assert.deepEqual([st.sheet, st.srs], [false, base]);
  // leave the question out: the next card, and nothing is booked
  await page.locator('.question figure .btn.ghost').click();
  await wait(3200);
  st = await state();
  assert.deepEqual([st.fig, st.counter, st.srs], ['failed', '2 / 10', base]);
  // the Wi-Fi is back: "Nochmal versuchen" brings the map and frees the answers
  picturesDown = false;
  await page.locator('.question figure .btn:not(.ghost)').click();
  await wait(600);
  st = await state();
  assert.deepEqual([st.fig, st.svg, st.waiting], ['shown', true, 0]);
  await answerOne();
  assert.equal((await state()).srs, base + 1, 'the answer is booked once');
  await page.click('.session-bar .icon-btn'); await wait(150); await page.locator('.quit .btn:not(.ghost)').click(); await wait(400);
  // the parents' error list knows about it; the browser's own "could not load" lines are expected here
  const logged = await page.evaluate(() => JSON.parse(localStorage.getItem('app_errors') || '[]').filter(e => /Bild .* nicht geladen/.test(e.msg)).length);
  assert.ok(logged >= 1, 'the missing picture is in the error list');
  const other = errors.filter(e => !/\.svg|Failed to load resource|Load failed|cancelled|abgebrochen/i.test(e));
  assert.deepEqual(other, []);
  errors.length = 0;
});

test('Deutsch mit Ella: training, a Lernpfad step, Zoo and Schatzkiste', async () => {
  await page.evaluate(() => { location.hash = '#/module/nouns'; });
  await wait(500);
  await page.click('.btn.primary');
  await wait(500);
  await playSession();
  await page.evaluate(() => { location.hash = '#/ella/lesson/nomen'; });
  await wait(500);
  assert.ok(await page.$('.lesson'), 'the lesson text');
  await page.click('.card .btn.primary');
  await wait(500);
  await playSession(10);
  for (const h of ['#/ella/zoo', '#/ella/progress']) { await page.evaluate(x => { location.hash = x; }, h); await wait(400); assert.ok(await page.$('.card'), h); }
  assert.deepEqual(errors, []);
});

test('Wort-Regen starts and ends', async () => {
  await page.evaluate(() => { location.hash = '#/game/wordrain'; });
  await wait(500);
  await page.click('.btn.primary');
  await wait(1200);
  assert.ok(await page.$('.wr-faller'), 'the falling article');
  await page.click('.wr-hud .icon-btn');
  await wait(400);
  assert.ok(await page.$('.actions'), 'the game-over screen');
  assert.deepEqual(errors, []);
});

/** Play the drill round that is on screen: read each question, type its answer on the pad (one wrong on purpose), ✓. */
async function drillRound({ wrongAt = -1, keyboard = false, stopAfter = Infinity } = {}) {
  const tasks = [];
  while (tasks.length < stopAfter && await page.$('.drill-pad')) {
    const m = /^(\d+) · (\d+) =$/.exec((await page.textContent('.drill-task')).trim());
    assert.ok(m, 'a question like "7 · 4 ="');
    tasks.push(`${m[1]}x${m[2]}`);
    const typed = String(Number(m[1]) * Number(m[2]) + (tasks.length - 1 === wrongAt ? 1 : 0));
    await wait(120);
    if (keyboard) { await page.keyboard.type(typed); await page.keyboard.press('Enter'); }
    else { for (const ch of typed) await page.locator(`.drill-key[data-key="${ch}"]`).click(); await page.locator('.drill-key.ok').click(); }
    assert.ok(tasks.length <= 30, 'the round ends');
    // the next question (after a mistake the right answer stays for two seconds), or the result
    await page.waitForFunction(shown => { const pad = document.querySelector('.drill-pad'); return !pad || (!pad.inert && document.querySelector('.drill-task').textContent.trim() !== shown) || false; }, `${m[1]} · ${m[2]} =`, { timeout: 6000 }).catch(() => {});
    await wait(60);
  }
  return tasks;
}

/** A new visit of the same child: the app reads its content files again. */
async function reopen(name = 'Testkind') {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.reload({ waitUntil: 'networkidle' });
  await wait(500);
  const pick = page.locator('.avatar', { hasText: name });
  if (await pick.count()) { await pick.first().click(); await wait(500); }
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('app_profile'))), name);
}

test('the speed drill (the module as a timed one): ten questions on the number pad, a mistake costs 5 s and comes back, result and record are kept', async () => {
  const stored = () => page.evaluate(() => ({ rounds: Object.values(JSON.parse(localStorage.getItem('mul_rounds_Testkind') || '{}')), facts: JSON.parse(localStorage.getItem('mul_facts_Testkind') || '{}') }));
  timedDrill = true;
  await reopen();
  await page.evaluate(() => { location.hash = '#/home'; });
  await wait(600);
  assert.equal(await page.locator('.folded .mini', { hasText: 'Einmaleins' }).count(), 1, 'for a child of class 4 the drill of class 2 is with the other classes');
  await page.evaluate(() => { location.hash = '#/module/einmaleins'; });
  await wait(400);
  const start = await page.textContent('.drill-start');
  assert.match(start, /Reihen: 2 · 4 · 5/);
  assert.match(start, /Noch kein Rekord/);
  await page.click('.drill-go');
  await wait(300);
  assert.equal(await page.evaluate(() => location.hash), '#/game/einmaleins');
  assert.equal(await page.locator('.drill-key').count(), 12, 'the pad: ten digits, delete, ✓');
  assert.ok(await page.evaluate(() => document.querySelector('.drill-key.ok').disabled), '✓ waits for a digit');
  const first = await drillRound({ wrongAt: 1 });
  assert.equal(first.length, 11, 'ten questions and the missed one again');
  assert.equal(new Set(first.slice(0, 10)).size, 10, 'no question twice');
  assert.equal(first[10], first[1], 'the missed question comes back at the end');
  for (const id of first) { const [a, b] = id.split('x').map(Number); assert.ok([2, 4, 5].includes(a) || [2, 4, 5].includes(b), id); assert.ok(a >= 1 && a <= 10 && b >= 1 && b <= 10, id); }
  await wait(400);
  let end = await page.evaluate(() => document.querySelector('.drill-end').innerText);
  assert.match(end, /erster Rekord/);
  assert.match(end, /1 Fehler \(\+5 s\)/);
  assert.match(end, /Merk dir:/);
  assert.ok(!/null|undefined|NaN/.test(end), end);
  let st = await stored();
  assert.equal(st.rounds.length, 1);
  const r1 = st.rounds[0];
  assert.deepEqual({ n: r1.n, err: r1.err, set: r1.set, penalty: r1.res - r1.ms }, { n: 10, err: 1, set: '2,4,5', penalty: 5000 });
  assert.equal(Object.keys(st.facts).length, 10, 'numbers for the ten questions');
  assert.deepEqual([st.facts[first[1]].w, st.facts[first[1]].n, st.facts[first[1]].l[0] < 0], [1, 1, true], 'the first answer counts: wrong');

  await page.click('.drill-again');
  await wait(300);
  const second = await drillRound({ keyboard: true });
  assert.equal(second.length, 10, 'a keyboard works too: digits and Enter');
  await wait(400);
  end = await page.evaluate(() => document.querySelector('.drill-end').innerText);
  assert.match(end, /Neuer Rekord/, 'no mistake and no waiting: quicker than the first round');
  assert.match(end, /kein Fehler/);
  st = await stored();
  assert.equal(st.rounds.length, 2);

  // a round that is left with ✕ is not kept
  await page.click('.drill-again');
  await wait(300);
  await drillRound({ stopAfter: 2 });
  await page.click('.drill .icon-btn');
  await wait(400);
  assert.equal(await page.evaluate(() => location.hash), '#/module/einmaleins');
  assert.equal((await stored()).rounds.length, 2);
  assert.match(await page.textContent('.drill-start'), /Dein Rekord: \d+,\d s/);
  assert.equal(await page.locator('.drill-last .chip').count(), 2);
  assert.equal(await page.locator('.drill-last .chip.best').count(), 1);

  // the parents: the rounds of the day, and which tables are in a child's rounds
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Testkind' }).click();
  await wait(900);
  const parents = await page.evaluate(() => document.querySelector('.drill-parents')?.innerText || '');
  assert.match(parents, /Rekord \d+,\d s/);
  assert.match(parents, /Langsamste Aufgaben/i);
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(400);
  const box = n => page.locator(`.drill-settings input[aria-label="Testkind: Reihe ${n}"]`);
  const tables = () => page.evaluate(() => JSON.parse(localStorage.getItem('mul_set_Testkind') || 'null')?.tables || null);
  assert.equal(await tables(), null, 'nothing chosen yet: the list of the module');
  assert.deepEqual([await box(2).isChecked(), await box(4).isChecked(), await box(5).isChecked(), await box(10).isChecked()], [true, true, true, false]);
  await box(10).check();
  assert.deepEqual(await tables(), [2, 4, 5, 10]);
  for (const n of [2, 4, 5]) await box(n).uncheck();
  assert.deepEqual(await tables(), [10]);
  await box(10).click();
  await wait(100);
  assert.deepEqual([await tables(), await box(10).isChecked()], [[10], true], 'one table always stays');
  await page.evaluate(() => { location.hash = '#/module/einmaleins'; });
  await wait(400);
  assert.match(await page.textContent('.drill-start'), /Reihen: 10.*Noch kein Rekord/s, 'other tables, their own record');
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(500);
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(400);
  for (const n of [2, 4, 5]) await box(n).check();
  await box(10).uncheck();
  assert.deepEqual(await tables(), [2, 4, 5]);
  // back to the module as the app ships it (calm): the timed rounds of this child are still with the parents, under their own heading
  timedDrill = false;
  await reopen();
  await page.evaluate(() => { location.hash = '#/module/einmaleins'; });
  await wait(400);
  assert.ok(!/Rekord|\d,\d s/.test(await page.textContent('.drill-start')), 'the calm start page shows no record and no time, also to a child who has timed rounds');
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Testkind' }).click();
  await wait(900);
  assert.match(await page.evaluate(() => document.querySelector('.drill-parents')?.innerText || ''), /Runden auf Zeit/i);
  assert.deepEqual(errors, []);
});

test('the parents\' screens open; the expected keys exist under their real names', async () => {
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(500);
  for (let i = 0; i < 5; i++) { await (await page.$$('.tabs button'))[i].click(); await wait(400); assert.ok(await page.$('.card'), `tab ${i}`); }
  const keys = await page.evaluate(() => Object.keys(localStorage));
  for (const k of ['family_profiles', 'app_profile', 'wq_srs_Testkind', 'wq_stats_Testkind', 'gram_srs_Testkind', 'plan_days_Testkind', 'wq_Testkind']) assert.ok(keys.includes(k), k);
  assert.ok(!keys.some(k => /family_sync_id/.test(k)), 'no family code');
  assert.ok(!keys.some(k => k.startsWith('next_')), 'the real app writes nothing into the preview\'s namespace');
  assert.deepEqual(errors, []);
});

test('the old addresses lead into the app: Ella with the child named in the link, the game after the picker', async () => {
  // grammatik.html?profil=… was how the old start page opened the trainer
  await page.goto(url + 'grammatik.html?profil=Testkind', { waitUntil: 'networkidle' });
  await wait(800);
  assert.deepEqual(await page.evaluate(() => [location.pathname, location.search, location.hash]), ['/', '', '#/ella'], 'the app\'s address, the name taken out of it, the trainer open');
  assert.ok(await page.$('.topbar'), 'the trainer\'s screen');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('app_profile'))), 'Testkind');
  // wortregen.html without a name: the picker first (more than one profile), then the game — not the home screen
  await page.goto(url + 'wortregen.html', { waitUntil: 'networkidle' });
  await wait(800);
  assert.equal(await page.evaluate(() => location.hash), '#/game/wordrain');
  assert.ok(await page.$('.avatar.new'), 'who is playing?');
  await page.locator('.avatar', { hasText: 'Testkind' }).click();
  await wait(600);
  assert.equal(await page.evaluate(() => location.hash), '#/game/wordrain');
  assert.ok(!(await page.$('.avatar.new')), 'the game, no longer the picker');
  assert.deepEqual(errors, []);
});

test('the preview shell still works beside the real app, on a copy in its own namespace', async () => {
  const live = () => page.evaluate(() => Object.keys(localStorage).filter(k => !k.startsWith('next_')).sort().map(k => [k, localStorage.getItem(k)]));
  const before = await live();
  await page.goto(url + 'next/index.html', { waitUntil: 'networkidle' });
  await wait(800);
  assert.ok(await page.$('.avatar, .today'), 'the preview is up: the picker or the home screen');
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('next_family_profiles') === localStorage.getItem('family_profiles'), JSON.parse(localStorage.getItem('next_app_profile'))]), [true, 'Testkind'], 'the family\'s profiles come along with the copy');
  const keys = await page.evaluate(() => Object.keys(localStorage));
  for (const k of ['next_app_staging', 'next_family_profiles', 'next_wq_srs_Testkind']) assert.ok(keys.includes(k), k);
  assert.ok(!keys.some(k => /family_sync_id/.test(k)), 'no family code, also not copied');
  assert.deepEqual(await live(), before, 'the real app\'s data is untouched by the preview');
  // a preview that lost its profiles entry (its one-time copy once dropped it after the take-over) finds the children again
  await page.evaluate(() => { localStorage.removeItem('next_family_profiles'); });
  await page.reload({ waitUntil: 'networkidle' });
  await wait(1200);
  assert.ok((await page.$$('.avatar:not(.new)')).length >= 2, 'the picker shows the children again');
  assert.ok(await page.evaluate(() => !!localStorage.getItem('next_family_profiles') && !!localStorage.getItem('next_app_migrated')), 'profiles entry and marker are back');
  assert.deepEqual(await live(), before, 'still nothing of the real app touched');
  assert.deepEqual(errors, []);
});

test('a child of class 2: the Heute card belongs to the times tables — a calm round: no time and no mistake on her screen, help after a miss, stars at the end', async () => {
  // everything she can read on the way is collected: none of it may speak of time or of mistakes
  const seen = [];
  const read = async (sel = '.stage') => { const txt = await page.evaluate(q => document.querySelector(q)?.innerText || '', sel); seen.push(txt); return txt; };
  const notForHer = /\d,\d s|Sekunde|\bZeit\b|Rekord|Ergebnis|blitzschnell|Fehler|falsch|Merk dir|null|undefined|NaN/i;
  const task = async () => { const m = /^(\d+) · (\d+) =$/.exec((await page.textContent('.drill-task')).trim()); assert.ok(m, 'a question like "7 · 4 ="'); return { id: `${m[1]}x${m[2]}`, text: `${m[1]} · ${m[2]} =`, right: Number(m[1]) * Number(m[2]) }; };
  const type = async v => { for (const ch of String(v)) await page.locator(`.drill-key[data-key="${ch}"]`).click(); await page.locator('.drill-key.ok').click(); };
  const card = () => page.evaluate(() => { const q = document.querySelector('.drill-q'); return { almost: q.classList.contains('almost'), wrong: q.classList.contains('wrong'), right: q.classList.contains('right'), cells: document.querySelectorAll('.drill-help .cell').length, helpShown: !document.querySelector('.drill-help').hidden,
    lit: [...document.querySelectorAll('.drill-help .cell.lit b')].map(b => b.textContent), stars: document.querySelectorAll('.drill-stars i.got').length, of: document.querySelectorAll('.drill-stars i').length, padOpen: !document.querySelector('.drill-pad').inert, typed: document.querySelector('.drill-answer').textContent }; });
  /** The next question is on screen, or the end of the round. */
  const onward = shown => page.waitForFunction(t => { const pad = document.querySelector('.drill-pad'); return !pad || (!pad.inert && document.querySelector('.drill-task').textContent.trim() !== t); }, shown, { timeout: 6000 });
  const calm = name => page.evaluate(n => Object.values(JSON.parse(localStorage.getItem(`mul_calm_${n}`) || '{}')), name);

  await page.goto(url + 'index.html', { waitUntil: 'networkidle' });
  await wait(600);
  await page.evaluate(() => { location.hash = '#/welcome'; });
  await wait(400);
  await page.click('.avatar.new');
  await page.fill('#profile-name', 'Zweitkind');
  await page.selectOption('#profile-grade', '2');
  await page.click('.btn.primary');
  await wait(700);
  assert.equal(await page.evaluate(() => location.hash), '#/home');
  assert.match(await read('.today'), /5 Aufgaben in aller Ruhe/);
  assert.equal(await page.locator('.tiles .tile', { hasText: 'Einmaleins' }).count(), 1, 'the tile');
  assert.match(await page.textContent('.today .btn.primary'), /Einmaleins üben/);
  await page.click('.today .btn.primary');
  await wait(400);
  assert.equal(await page.evaluate(() => location.hash), '#/module/einmaleins');
  assert.match(await read(), /Sammle deine ersten Sterne/);
  await page.click('.drill-go');
  await wait(400);
  assert.equal(await page.evaluate(() => location.hash), '#/game/einmaleins');
  assert.deepEqual((({ stars, of, helpShown, padOpen }) => ({ stars, of, helpShown, padOpen }))(await card()), { stars: 0, of: 5, helpShown: false, padOpen: true });
  assert.equal(await page.locator('.counter, .segments').count(), 0, 'stars, no bar of right and wrong, no count');

  // 1: right at once — a star
  const q1 = await task();
  await type(q1.right);
  await wait(250);
  assert.match(await read(), /Richtig!/);
  assert.deepEqual((({ right, stars }) => ({ right, stars }))(await card()), { right: true, stars: 1 });
  await onward(q1.text);

  // 2: a miss — the same question stays, the row of the table comes, nothing looks like a mistake; then she types it right
  const q2 = await task();
  await type(q2.right + 1);
  await wait(400);
  assert.match(await read(), /Fast! Die \d+\. Zahl der \d+er-Reihe:/);
  let c = await card();
  assert.deepEqual({ almost: c.almost, wrong: c.wrong, cells: c.cells, helpShown: c.helpShown, lit: c.lit, stars: c.stars, padOpen: c.padOpen, typed: c.typed }, { almost: true, wrong: false, cells: 10, helpShown: true, lit: [], stars: 1, padOpen: true, typed: '?' });
  assert.equal((await task()).id, q2.id, 'the same question');
  assert.ok((await page.evaluate(() => [...document.querySelectorAll('.drill-help .cell b')].map(b => Number(b.textContent)))).includes(q2.right), 'the answer is in the row');
  await type(q2.right);
  await wait(250);
  assert.match(await read(), /Geschafft!/);
  assert.equal((await card()).stars, 2, 'a star for it all the same');
  await onward(q2.text);

  // 3: two misses — now the number lights up in the row, and she types it herself
  const q3 = await task();
  await type(q3.right + 1);
  await wait(300);
  await type(q3.right + 2);
  await wait(400);
  assert.match(await read(), new RegExp(`Schau mal: .* = ${q3.right}\\. Tippe ${q3.right} ein\\.`));
  c = await card();
  assert.deepEqual({ lit: c.lit, wrong: c.wrong, stars: c.stars }, { lit: [String(q3.right)], wrong: false, stars: 2 });
  await type(q3.right);
  await onward(q3.text);

  // 4 and 5 on a keyboard
  for (let i = 0; i < 2; i++) { const q = await task(); await wait(100); await page.keyboard.type(String(q.right)); await page.keyboard.press('Enter'); await onward(q.text); }
  await wait(900);
  let end = await read();
  assert.match(end, /Toll gemacht, Zweitkind!/);
  assert.match(end, /5 Sterne!/);
  let rounds = await calm('Zweitkind');
  assert.deepEqual(rounds.map(r => ({ n: r.n, first: r.first, set: r.set, timed: typeof r.ms === 'number' && r.ms > 0 })), [{ n: 5, first: 3, set: '2,4,5', timed: true }], 'kept: five questions, three right at once; the time is there for the parents');
  const facts = await page.evaluate(() => JSON.parse(localStorage.getItem('mul_facts_Zweitkind') || '{}'));
  assert.equal(Object.keys(facts).length, 5);
  assert.deepEqual([facts[q1.id].w, facts[q2.id].w, facts[q3.id].w], [0, 1, 1], 'the first answer counts, for the choice of later questions');

  // the next round: the two she missed are in it again, without a word
  await page.click('.drill-again');
  await wait(400);
  const second = [];
  for (let i = 0; i < 5; i++) { const q = await task(); second.push(q.id); if (i === 0) await read(); await type(q.right); await onward(q.text); }
  assert.ok(second.includes(q2.id) && second.includes(q3.id), `${q2.id} and ${q3.id} in ${second}`);
  await wait(900);
  end = await read();
  assert.match(end, /5 Sterne!/);
  assert.match(end, /Zusammen hast du jetzt 10 Sterne\./);

  // a round left with ✕ is not kept
  await page.click('.drill-again');
  await wait(400);
  const q = await task();
  await type(q.right);
  await onward(q.text);
  await page.click('.drill .icon-btn');
  await wait(400);
  assert.equal(await page.evaluate(() => location.hash), '#/module/einmaleins');
  assert.equal((await calm('Zweitkind')).length, 2);
  assert.match(await read(), /Du hast schon 10 Sterne/);
  assert.equal(await page.locator('.drill-last').count(), 0, 'no list of rounds with times');

  await page.evaluate(() => { location.hash = '#/home'; });
  await wait(600);
  const home = await read('.today');
  assert.match(home, /1 Tag in Folge/, 'a calm round is a day practised');
  assert.match(home, /Du hast schon 10 Sterne/);
  assert.match(await read('.tiles'), /10 Sterne/);
  for (const txt of seen) assert.ok(!notForHer.test(txt), `not for her eyes: ${txt.replace(/\n+/g, ' | ')}`);
  assert.ok(seen.length >= 12);

  // the parents see the calm rounds of the day, with the time kept quietly
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Zweitkind' }).click();
  await wait(900);
  const parents = await page.evaluate(() => document.querySelector('.drill-parents')?.innerText || '');
  assert.match(parents, /Ruhige Runden/i);
  assert.match(parents, /8 von 10/);
  assert.match(parents, /10 Sterne/);
  assert.ok(!/Runden auf Zeit/i.test(parents), 'she has no timed rounds');
  assert.ok(await page.evaluate(() => !!localStorage.getItem('mul_calm_Zweitkind') && !localStorage.getItem('mul_rounds_Zweitkind') && !localStorage.getItem('plan_days_Zweitkind')), 'her calm rounds under her name; no timed rounds, and the planner\'s day counters are not touched');
  assert.deepEqual(errors, []);
});

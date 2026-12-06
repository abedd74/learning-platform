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

before(async () => {
  ({ server, url } = await startServer({ port: 0 }));
  browser = await webkit.launch();
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.route('**/*', r => { const u = new URL(r.request().url()); if (picturesDown && u.pathname.endsWith('.svg')) return r.abort(); return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') ? r.continue() : r.abort(); });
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
    const srs = Object.keys(localStorage).filter(k => k.startsWith('wq_srs_')).flatMap(k => Object.keys(JSON.parse(localStorage.getItem(k)))).filter(id => id.startsWith('de_karte')).length;
    return { fig: fig ? (fig.className || 'shown') : 'none', svg: !!fig?.querySelector('svg'), waiting: document.querySelectorAll('.await-figure').length, counter: document.querySelector('.counter')?.textContent, sheet: !!document.querySelector('.sheet'), srs };
  });
  const openMaps = async () => { await page.evaluate(() => { location.hash = '#/module/germany'; }); await wait(500); await page.locator('.topic', { hasText: 'Karte' }).first().click(); };
  // the daily training before this test may have asked a map card or two: what counts here is that the number does not move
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
  assert.equal((await state()).srs, base + 1);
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

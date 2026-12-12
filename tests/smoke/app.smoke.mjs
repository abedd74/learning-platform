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
import { readFileSync } from 'node:fs';
import { config as convertConfig, toBase, expected } from '../../app/engines/convert/logic.js';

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

test('Längen umrechnen (class 4): a calm round on the pad — a miss brings the place-value table, the question comes back once; the end says which kind slipped; the parents choose the level', async () => {
  const CONV = convertConfig(JSON.parse(readFileSync(new URL('../../content/laengen/module.json', import.meta.url), 'utf8')));
  // everything she can read on the way is collected: none of it may speak of time or of mistakes
  const seen = [];
  const read = async (sel = '.stage') => { const txt = await page.evaluate(q => document.querySelector(q)?.innerText || '', sel); seen.push(txt); return txt; };
  const notForHer = /\d,\d s\b|Sekunde|\bZeit\b|Rekord|Fehler|falsch|\bnull\b|undefined|NaN/i;
  const hash = () => page.evaluate(() => location.hash);
  /** The question on screen, solved with the app's own rules from what she reads. */
  const task = async () => {
    const from = (await page.textContent('.conv-from')).trim();
    const to = await page.evaluate(() => [...document.querySelectorAll('.conv-unit')].map(u => u.textContent));
    const parts = from.split(' ');
    assert.ok(parts.length === 2 || parts.length === 4, `a length: "${from}"`);
    let base = 0;
    for (let i = 0; i < parts.length; i += 2) base += toBase(parts[i], CONV.unit(parts[i + 1]));
    const right = expected({ base, to }, CONV);
    return { from, to, join: parts.length === 4, right, solved: `${from} = ${to.map((u, i) => `${right[i]} ${u}`).join(' ')}` };
  };
  const key = k => page.locator(`.drill-key[data-key="${k}"]`).click();
  const type = async values => { for (const v of values) { for (const ch of v) await key(ch); await key('ok'); } };
  const card = () => page.evaluate(() => {
    const q = document.querySelector('.conv-q'), t = document.querySelector('.conv-table'), fields = [...document.querySelectorAll('.conv-field')];
    return { almost: q.classList.contains('almost'), wrong: q.classList.contains('wrong'), right: q.classList.contains('right'),
      table: !t.hidden, lit: t.classList.contains('lit'), heads: [...t.querySelectorAll('.h')].map(h => h.textContent).join(' '),
      marked: t.querySelectorAll('.conv-col.ans').length, cuts: t.querySelectorAll('.conv-col.cut').length,
      fields: fields.map(f => f.textContent), active: fields.findIndex(f => f.classList.contains('active')),
      counter: document.querySelector('.counter').textContent, comma: !document.querySelector('.drill-key.comma').disabled, note: document.querySelector('.drill-note').textContent };
  });
  /** The next question is on screen, or the end of the round. */
  const onward = at => page.waitForFunction(n => { const pad = document.querySelector('.drill-pad'); return !pad || (!pad.inert && parseInt(document.querySelector('.counter').textContent, 10) !== n); }, at, { timeout: 6000 });
  const rounds = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('conv_rounds_Testkind') || '{}')).sort((a, b) => a.ts - b.ts));

  await reopen('Testkind');
  const daysBefore = await page.evaluate(() => localStorage.getItem('plan_days_Testkind'));
  const tile = page.locator('.tiles .tile', { hasText: 'Längen umrechnen' });
  assert.equal(await tile.count(), 1, 'the tile of a class-4 child');
  assert.match(await tile.innerText(), /Noch keine Runde/);
  await tile.click();
  await wait(400);
  assert.equal(await hash(), '#/module/laengen');
  assert.match(await read(), /Stufe 1 · Nachbarn/i);
  assert.match(seen.at(-1), /Noch keine Runde/);
  await page.click('.conv-go');
  await wait(400);
  assert.equal(await hash(), '#/game/laengen');

  // level 1: whole numbers. The first question right at once; the first one-field question after it missed once,
  // the first two-field question missed twice; both come back at the end.
  let n = 0, oneMissed = null, twoMissed = null, comebacks = 0;
  while (await page.$('.drill-pad')) {
    const q = await task();
    const at = n + 1;
    const c0 = await card();
    assert.deepEqual([c0.table, c0.almost, c0.right, c0.active, c0.comma], [false, false, false, 0, q.to.length === 1], q.solved);
    assert.doesNotMatch(q.solved, /,/, 'level 1 has whole numbers only');
    assert.equal(c0.counter, `${at} / ${10 + (oneMissed ? 1 : 0) + (twoMissed ? 1 : 0)}`, 'a missed question comes back once, however often it was missed');
    await read('.conv');
    if (c0.note === 'Noch einmal:') {
      // a comeback: one of the two she missed, at the end of the round
      assert.ok(n >= 10 && [oneMissed.from, twoMissed.from].includes(q.from), `${q.from} comes back at ${at}`);
      comebacks++;
      await type(q.right);
    } else if (n === 0) {
      // "70" and "70,0" are the same length
      await type(q.to.length === 1 ? [`${q.right[0]},0`] : q.right);
    } else if (q.to.length === 1 && !oneMissed) {
      oneMissed = q;
      await type(['9999']);
      await wait(250);
      const c = await card();
      assert.deepEqual([c.almost, c.wrong, c.right, c.table, c.lit, c.heads], [true, false, false, true, false, /km/.test(q.solved) ? 'km H Z E' : 'm dm cm mm'], 'not yet: the table, no colour of a mistake');
      assert.match(c.note, /^Fast! Lies in der Tafel bis zur Spalte (km|m|dm|cm|mm)\.$/);
      assert.deepEqual(c.fields, ['?'], 'the field is empty again');
      assert.equal((await task()).from, q.from, 'the same question stays');
      await read('.conv');
      await type(q.right);
    } else if (q.to.length === 2 && !twoMissed) {
      twoMissed = q;
      // ✓ in the first field leads to the second; nothing is checked yet
      await key('7'); await key('ok');
      let c = await card();
      assert.deepEqual([c.fields, c.active, c.table], [['7', '?'], 1, false]);
      await key('7'); await key('7'); await key('ok');
      await wait(250);
      c = await card();
      assert.deepEqual([c.almost, c.wrong, c.table, c.lit, c.cuts, c.fields, c.active], [true, false, true, false, 1, ['?', '?'], 0]);
      assert.equal(c.note, `Fast! Lies in der Tafel: erst bis ${q.to[0]}, dann den Rest bis ${q.to[1]}.`);
      await read('.conv');
      // a second miss: the solved line, the places of the answer marked — and she types it herself
      await type(['8', '88']);
      await wait(250);
      c = await card();
      assert.deepEqual([c.almost, c.wrong, c.table, c.lit, c.marked >= 2], [true, false, true, true, true]);
      assert.equal(c.note, `Schau mal: ${q.solved}. Tippe es ein.`);
      await read('.conv');
      await type(q.right);
    } else {
      await type(q.right);
    }
    await wait(200);
    const done = await card();
    assert.deepEqual([done.right, done.note], [true, 'Richtig!'], q.solved);
    await onward(at);
    n++;
    assert.ok(n <= 12, 'a round with two misses is twelve answers');
  }
  assert.deepEqual([n, comebacks, !!oneMissed, !!twoMissed], [12, 2, true, true]);

  // the end: how many right at once and which kind slipped — no time
  await wait(500);
  const end = await read('.conv-end');
  assert.match(end, /Geschafft, Testkind!/);
  assert.match(end, /8 von 10/);
  assert.match(end, /gleich beim ersten Mal richtig/);
  assert.match(end, /Das üben wir noch/i);
  assert.match(end, /In zwei Einheiten: 1 von 2/);
  assert.match(end, oneMissed.join ? /Aus zwei Einheiten: 1 von 2/ : /Umrechnen: 5 von 6/);
  const r1 = await rounds();
  assert.equal(r1.length, 1);
  assert.deepEqual([r1[0].mod, r1[0].lv, r1[0].n, r1[0].first, r1[0].ms > 0], ['laengen', 1, 10, 8, true]);
  assert.deepEqual(r1[0].g, oneMissed.join ? { single: [6, 6], join: [1, 2], split: [1, 2] } : { single: [5, 6], join: [2, 2], split: [1, 2] });
  assert.equal(await page.evaluate(() => localStorage.getItem('plan_days_Testkind')), daysBefore, 'the planner\'s day counters are not touched');
  await page.locator('.conv-end .btn', { hasText: 'Fertig' }).click();
  await wait(500);
  assert.equal(await hash(), '#/home');
  assert.match(await read('.tiles'), /Zuletzt 8 von 10/);

  // the parents: the round by day, level and kind, with the time kept quietly — and they set the level
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Testkind' }).click();
  await wait(900);
  const parents = await page.evaluate(() => document.querySelector('.conv-parents')?.innerText || '');
  assert.match(parents, /Stufe 1 · Nachbarn/);
  assert.match(parents, /8 von 10/);
  assert.match(parents, /\d,\d s/, 'the time per question, for the parents only');
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(500);
  const level = lv => page.locator(`.conv-settings input[aria-label="Testkind: Stufe ${lv}"]`);
  assert.deepEqual([await level(1).isChecked(), await level(3).isChecked()], [true, false]);
  await level(3).check();
  await wait(200);
  const set = await page.evaluate(() => JSON.parse(localStorage.getItem('conv_set_Testkind')));
  assert.deepEqual([set.level, set.updatedAt > 0], [{ laengen: 3 }, true]);
  assert.equal(await level(3).isChecked(), true);

  // level 3, played on a keyboard: a typed point is a comma, Tab leads to the second field, Enter is ✓
  await page.evaluate(() => { location.hash = '#/module/laengen'; });
  await wait(500);
  assert.match(await read(), /Stufe 3 · Nullen-Fallen/i);
  assert.match(seen.at(-1), /Zuletzt: 8 von 10 gleich richtig/);
  await page.click('.conv-go');
  await wait(400);
  let k = 0;
  while (await page.$('.drill-pad')) {
    const q = await task();
    await read('.conv');
    if (k === 0) {
      await page.keyboard.type('1.5');
      // one field takes the point as a comma; two fields take whole numbers, the comma is off
      assert.deepEqual((await card()).fields, q.to.length === 1 ? ['1,5'] : ['15', '?']);
      for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
      assert.deepEqual((await card()).fields, q.to.map(() => '?'));
    }
    for (const [i, v] of q.right.entries()) { await page.keyboard.type(v.replace(',', '.')); await page.keyboard.press(i < q.right.length - 1 ? 'Tab' : 'Enter'); }
    await wait(200);
    const done = await card();
    assert.deepEqual([done.right, done.fields], [true, q.right], q.solved);
    await onward(k + 1);
    k++;
    assert.ok(k <= 10);
  }
  assert.equal(k, 10, 'no miss, no comeback');
  await wait(500);
  const end2 = await read('.conv-end');
  assert.match(end2, /10 von 10/);
  assert.match(end2, /Alles gleich beim ersten Mal richtig!/);
  assert.equal(await page.locator('.conv-slipped').count(), 0);
  const r2 = await rounds();
  assert.equal(r2.length, 2);
  assert.deepEqual([r2[1].lv, r2[1].first, r2[1].g], [3, 10, { single: [2, 2], join: [1, 1], split: [1, 1], trap: [6, 6] }]);

  // "Noch eine Runde" starts at once; a round she leaves keeps nothing
  await page.click('.conv-again');
  await wait(400);
  assert.equal(await hash(), '#/game/laengen');
  assert.equal((await card()).counter, '1 / 10');
  await page.click('.topbar .icon-btn');
  await wait(400);
  assert.equal(await hash(), '#/module/laengen');
  assert.match(await read(), /Zuletzt: 10 von 10 gleich richtig/);
  assert.equal((await rounds()).length, 2);

  for (const txt of seen) assert.ok(!notForHer.test(txt), `not for her eyes: ${txt.replace(/\n+/g, ' | ')}`);
  assert.ok(seen.length >= 30);
  assert.deepEqual(errors, []);
});

test('Längen umrechnen, the direct way (a switch of the parents): compare questions on three signs, the time and the record at the end, a Fehlerrunde of the missed kind, the next level after two good rounds; switched off, it is calm again', async () => {
  const CONV = convertConfig(JSON.parse(readFileSync(new URL('../../content/laengen/module.json', import.meta.url), 'utf8')));
  const hash = () => page.evaluate(() => location.hash);
  const stage = (sel = '.stage') => page.evaluate(q => document.querySelector(q)?.innerText || '', sel);
  const setting = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('conv_set_Testkind')); return { level: s.level, direct: s.direct }; });
  const rounds = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('conv_rounds_Testkind') || '{}')).sort((a, b) => a.ts - b.ts));
  const key = k => page.locator(`.drill-key[data-key="${k}"]`).click();
  const onward = at => page.waitForFunction(n => { const pad = document.querySelector('.drill-pad'); return !pad || (!pad.inert && parseInt(document.querySelector('.counter').textContent, 10) !== n); }, at, { timeout: 6000 });
  /** The question on screen, solved with the app's own rules from what she reads. */
  const task = async () => {
    const sides = await page.evaluate(() => [...document.querySelectorAll('.conv-side')].map(x => x.textContent));
    if (sides.length) {
      assert.equal(sides.length, 2);
      const [a, b] = sides.map(x => { const [n, u] = x.split(' '); return toBase(n, CONV.unit(u)); });
      assert.ok(a > 0 && b > 0, sides.join(' ○ '));
      return { cmp: true, sides, sign: a < b ? '<' : a > b ? '>' : '=' };
    }
    const from = (await page.textContent('.conv-from')).trim();
    const to = await page.evaluate(() => [...document.querySelectorAll('.conv-unit')].map(u => u.textContent));
    const parts = from.split(' ');
    let base = 0;
    for (let i = 0; i < parts.length; i += 2) base += toBase(parts[i], CONV.unit(parts[i + 1]));
    return { cmp: false, from, right: expected({ base, to }, CONV) };
  };
  const view = () => page.evaluate(() => {
    const q = document.querySelector('.conv-q'), same = document.querySelector('.conv-same');
    return { almost: q.classList.contains('almost'), right: q.classList.contains('right'), note: document.querySelector('.drill-note').textContent,
      pad: !document.querySelector('.conv-pad').hidden, signs: !document.querySelector('.conv-signs').hidden, answer: !document.querySelector('.conv-answer').hidden,
      same: same.hidden ? null : same.innerText.replace(/\s+/g, ' ').trim(), lit: same.classList.contains('lit'),
      slot: document.querySelector('.conv-task .conv-sign')?.textContent ?? null, counter: document.querySelector('.counter').textContent };
  });
  /** Play the round on screen; `missCompare`: the first compare question gets two wrong signs first; `keyboard`: the signs are typed. */
  const playRound = async ({ missCompare = false, keyboard = false } = {}) => {
    const seen = { n: 0, compare: 0, other: 0, missed: null };
    while (await page.$('.drill-pad')) {
      const q = await task();
      const at = seen.n + 1;
      const v0 = await view();
      assert.deepEqual([v0.pad, v0.signs, v0.answer, v0.same, v0.almost], [!q.cmp, q.cmp, !q.cmp, null, false], 'a compare question has three signs and no number pad');
      if (q.cmp) {
        if (v0.note !== 'Noch einmal:') seen.compare++;
        assert.equal(v0.slot, '', 'the place of the sign is empty');
        if (missCompare && !seen.missed) {
          seen.missed = q;
          const wrong = ['<', '=', '>'].filter(x => x !== q.sign);
          const unit = q.sides.map(x => x.split(' ')[1]).sort((a, b) => CONV.unit(a).base - CONV.unit(b).base)[0];
          await key(wrong[0]);
          await wait(250);
          let v = await view();
          assert.deepEqual([v.almost, v.right, v.lit, v.slot], [true, false, false, ''], 'not yet: no colour of a mistake');
          assert.equal(v.note, `Fast! Schau dir beide in ${unit} an:`);
          assert.match(v.same, new RegExp(`^\\d+ ${unit} \\d+ ${unit}$`), 'both lengths in the smaller unit, as whole numbers');
          await key(wrong[1]);
          await wait(250);
          v = await view();
          assert.deepEqual([v.almost, v.lit], [true, true]);
          assert.match(v.note, new RegExp(`^Schau mal: \\d+ ${unit} ${q.sign} \\d+ ${unit}\\. Tippe das Zeichen\\.$`));
          assert.match(v.same, new RegExp(`^\\d+ ${unit} ${q.sign} \\d+ ${unit}$`));
          assert.deepEqual((await task()).sides, q.sides, 'the same question stays');
        }
        if (keyboard) await page.keyboard.type(q.sign); else await key(q.sign);
        await wait(150);
        const done = await view();
        assert.deepEqual([done.right, done.note, done.slot], [true, 'Richtig!', q.sign], q.sides.join(' ○ '));
      } else {
        seen.other++;
        for (const v of q.right) { for (const ch of v) await key(ch); await key('ok'); }
        await wait(150);
        assert.equal((await view()).right, true, q.from);
      }
      await onward(at);
      seen.n++;
      assert.ok(seen.n <= 12);
    }
    await wait(500);
    return seen;
  };

  // the parents switch it on for this child and put her at level 2, where she has no round yet; the level she had stays until then
  await reopen('Testkind');
  const before = await rounds();
  assert.equal(before.length, 2, 'the two calm rounds of the test before');
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(500);
  const direct = page.locator('.conv-settings input[aria-label="Testkind: direkt"]');
  assert.equal(await direct.isChecked(), false, 'calm until a parent says otherwise');
  await direct.check();
  await wait(200);
  assert.deepEqual(await setting(), { level: { laengen: 3 }, direct: { laengen: true } });
  await page.locator('.conv-settings input[aria-label="Testkind: Stufe 2"]').check();
  await wait(200);
  assert.deepEqual(await setting(), { level: { laengen: 2 }, direct: { laengen: true } });
  assert.equal(await page.locator('.conv-settings input[aria-label="Testkind: direkt"]').isChecked(), true);

  // the start page: her record at this level (none yet), and what leads to the next level
  await page.evaluate(() => { location.hash = '#/module/laengen'; });
  await wait(500);
  let start = await stage();
  assert.match(start, /Stufe 2 · Sprünge und Komma/i);
  assert.match(start, /Noch kein Rekord auf Stufe 2/);
  assert.match(start, /Zweimal hintereinander mindestens 9 von 10 gleich richtig – dann kommt Stufe 3\./);
  assert.match(start, /am Ende siehst du deine Zeit und deinen Rekord/);

  // round 1: two of the ten are compare questions; the first one missed twice comes back once
  await page.click('.conv-go');
  await wait(400);
  const r1 = await playRound({ missCompare: true });
  assert.deepEqual([r1.n, r1.compare, r1.other, !!r1.missed], [11, 2, 8, true]);
  let end = await stage('.conv-end');
  assert.match(end, /Geschafft, Testkind! Das ist dein erster Rekord\./);
  assert.match(end, /9 von 10/);
  assert.match(end, /\d s\s+Zeit/);
  assert.match(end, /Dein Rekord – schlag ihn!/);
  assert.match(end, /Vergleichen: 1 von 2/);
  assert.match(end, /Noch eine Runde mit mindestens 9 von 10 gleich richtig, dann kommt Stufe 3!/);
  let kept = await rounds();
  assert.equal(kept.length, 3);
  assert.deepEqual([kept[2].lv, kept[2].n, kept[2].first, kept[2].g.compare, 'x' in kept[2], kept[2].ms > 0], [2, 10, 9, [1, 2], false, true]);
  assert.deepEqual(await setting(), { level: { laengen: 2 }, direct: { laengen: true } }, 'one good round is not two');

  // the Fehlerrunde: five questions, only of the kind she missed; kept as its own short round; no time, no record
  assert.equal(await page.locator('.conv-extra').count(), 1);
  await page.click('.conv-extra');
  await wait(400);
  assert.equal(await hash(), '#/game/laengen');
  assert.equal((await view()).counter, '1 / 5');
  const x = await playRound();
  assert.deepEqual([x.n, x.compare, x.other], [5, 5, 0]);
  end = await stage('.conv-end');
  assert.match(end, /Längen umrechnen · Fehlerrunde/i);
  assert.match(end, /5 von 5/);
  assert.doesNotMatch(end, /Zeit|Rekord/);
  assert.deepEqual([await page.locator('.conv-times').count(), await page.locator('.conv-extra').count()], [0, 0]);
  kept = await rounds();
  assert.deepEqual([kept.length, kept[3].x, kept[3].n, kept[3].first, kept[3].g], [4, 1, 5, 5, { compare: [5, 5] }]);

  // round 2, the signs typed on a keyboard, nothing missed: the second good round in a row — level 3, kept at once
  await page.click('.conv-again');
  await wait(400);
  const r2 = await playRound({ keyboard: true });
  assert.deepEqual([r2.n, r2.compare, r2.other], [10, 2, 8], 'the kind she missed is all right again: two compare questions, not three');
  end = await stage('.conv-end');
  assert.match(end, /10 von 10/);
  assert.match(end, /\d s\s+Zeit/);
  assert.match(end, /Rekord/);
  assert.match(end, /Stufe 2 geschafft! Jetzt kommt Stufe 3: Nullen-Fallen\./);
  assert.equal(await page.locator('.conv-extra').count(), 0, 'nothing missed, no Fehlerrunde');
  assert.deepEqual(await setting(), { level: { laengen: 3 }, direct: { laengen: true } });
  kept = await rounds();
  assert.deepEqual([kept.length, kept[4].lv, kept[4].first, 'x' in kept[4]], [5, 2, 10, false]);
  const best = Math.min(kept[2].ms, kept[4].ms);

  // the next round is at level 3 — where the calm round of the test before is her time to beat; she leaves it, and nothing of it is kept
  await page.click('.conv-again');
  await wait(400);
  await page.click('.topbar .icon-btn');
  await wait(400);
  start = await stage();
  assert.match(start, /Stufe 3 · Nullen-Fallen/i);
  assert.match(start, /Dein Rekord auf Stufe 3: \d/);
  assert.match(start, /dann kommt Stufe 4/);
  assert.equal((await rounds()).length, 5);
  await page.evaluate(() => { location.hash = '#/home'; });
  await wait(500);
  assert.match(await stage('.tiles'), /Zuletzt 10 von 10/, 'the tile speaks of the last whole round');

  // the parents: the level she reached, that she plays the direct way, and the compare questions in their own column
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Testkind' }).click();
  await wait(900);
  const parents = await page.evaluate(() => document.querySelector('.conv-parents')?.innerText || '');
  assert.match(parents, /Stufe 3 · Nullen-Fallen · direkt/);
  assert.match(parents, /Vergleichen/i);
  assert.match(parents, /8 von 9/, 'the compare questions of the round and of the Fehlerrunde, counted together for the day');
  assert.match(parents, /Direkt ist an/);

  // switched off again: the level stays, the start page is calm — no record, no time
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(500);
  assert.equal(await page.locator('.conv-settings input[aria-label="Testkind: Stufe 3"]').isChecked(), true);
  await page.locator('.conv-settings input[aria-label="Testkind: direkt"]').uncheck();
  await wait(200);
  assert.deepEqual(await setting(), { level: { laengen: 3 }, direct: {} });
  await page.evaluate(() => { location.hash = '#/module/laengen'; });
  await wait(500);
  start = await stage();
  assert.match(start, /Zuletzt: 10 von 10 gleich richtig/);
  assert.doesNotMatch(start, /Rekord|\bZeit\b|kommt Stufe/);
  assert.ok(best > 0);
  assert.deepEqual(errors, []);
});

test('km: a question with kilometres comes up at level 1 (km with m only, whole numbers); after a miss the table is km | H Z E of the metres', async () => {
  const CONV = convertConfig(JSON.parse(readFileSync(new URL('../../content/laengen/module.json', import.meta.url), 'utf8')));
  const key = k => page.locator(`.drill-key[data-key="${k}"]`).click();
  const type = async values => { for (const v of values) { for (const ch of v) await key(ch); await key('ok'); } };
  const onward = at => page.waitForFunction(n => { const pad = document.querySelector('.drill-pad'); return !pad || (!pad.inert && parseInt(document.querySelector('.counter').textContent, 10) !== n); }, at, { timeout: 6000 });
  const task = async () => {
    const from = (await page.textContent('.conv-from')).trim();
    const to = await page.evaluate(() => [...document.querySelectorAll('.conv-unit')].map(u => u.textContent));
    const parts = from.split(' ');
    let base = 0;
    for (let i = 0; i < parts.length; i += 2) base += toBase(parts[i], CONV.unit(parts[i + 1]));
    return { from, to, base, units: [...parts.filter((_, i) => i % 2), ...to], right: expected({ base, to }, CONV) };
  };
  const table = () => page.evaluate(() => {
    const t = document.querySelector('.conv-table');
    return { shown: !t.hidden, lit: t.classList.contains('lit'), heads: [...t.querySelectorAll('.h')].map(h => h.textContent).join(' '),
      groups: [...t.querySelectorAll('.conv-group')].map(g => `${g.textContent}:${g.style.gridColumn}`), digits: [...t.querySelectorAll('.d')].map(d => d.textContent).join('|'),
      marked: t.querySelectorAll('.conv-col.ans').length, wide: t.scrollWidth > t.clientWidth + 1, note: document.querySelector('.drill-note').textContent };
  });

  // the parents put her back at level 1; she plays the calm way
  await reopen('Testkind');
  await page.evaluate(() => { location.hash = '#/eltern'; });
  await wait(600);
  await page.locator('.tabs button', { hasText: 'Einstellungen' }).click();
  await wait(500);
  await page.locator('.conv-settings input[aria-label="Testkind: Stufe 1"]').check();
  await wait(200);
  assert.deepEqual(await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('conv_set_Testkind')); return [x.level, x.direct]; }), [{ laengen: 1 }, {}]);
  await page.evaluate(() => { location.hash = '#/module/laengen'; });
  await wait(500);
  await page.click('.conv-go');
  await wait(400);

  // two of five pairs of level 1 are km with m: one comes up within a few rounds; the first is missed twice
  let found = null, asked = 0, kmAsked = 0;
  for (let round = 0; round < 6 && !found; round++) {
    let n = 0;
    while (await page.$('.drill-pad')) {
      const q = await task();
      asked++;
      if (q.units.includes('km')) {
        kmAsked++;
        assert.deepEqual([...new Set(q.units)].sort(), ['km', 'm'], `km goes with m only: ${q.from}`);
        assert.equal(q.to.length, 1, 'level 1 asks km in one unit');
        assert.doesNotMatch(`${q.from} ${q.right.join(' ')}`, /,/, 'level 1 has whole numbers only');
        assert.equal(q.base % CONV.unit('km').base, 0, `whole kilometres: ${q.from}`);
        if (!found) {
          found = q;
          await type(['99999']);
          await wait(250);
          let t = await table();
          assert.deepEqual([t.shown, t.lit, t.heads, t.groups, t.wide], [true, false, 'km H Z E', [':span 1', 'm:span 3'], false], 'km, then the hundreds, tens and ones of the metres');
          assert.equal(t.note, `Fast! Lies in der Tafel bis zur Spalte ${q.to[0]}.`);
          const metres = String(q.base / CONV.unit('m').base);
          assert.equal(t.digits, [metres.slice(0, -3), ...metres.slice(-3)].join('|'), `${q.from}: the digits in their places`);
          await type(['99998']);
          await wait(250);
          t = await table();
          assert.deepEqual([t.shown, t.lit, t.marked], [true, true, q.to[0] === 'km' ? 1 : 4]);
          assert.equal(t.note, `Schau mal: ${q.from} = ${q.right[0]} ${q.to[0]}. Tippe es ein.`);
        }
      }
      await type(q.right);
      await wait(150);
      assert.equal(await page.evaluate(() => document.querySelector('.conv-q').classList.contains('right')), true, `${q.from} = ${q.right.join(' ')}`);
      await onward(n + 1);
      n++;
      assert.ok(n <= 11);
    }
    await wait(500);
    if (!found) { await page.click('.conv-again'); await wait(400); }
  }
  assert.ok(found, `a km question within six rounds (${asked} questions asked)`);
  assert.ok(kmAsked >= 1);
  assert.match(await page.evaluate(() => document.querySelector('.conv-end')?.innerText || ''), /von 10/);
  assert.deepEqual(errors, []);
});


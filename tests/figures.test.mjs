import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFigure, preloadFigures, forgetFigures } from '../app/ui/figures.js';

const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0"/></svg>';
const res = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body });
const noWait = { wait: async () => {} };

test('a picture is loaded once and kept for the visit', async () => {
  forgetFigures();
  let n = 0;
  const fetchFn = async () => { n++; return res(SVG); };
  assert.equal(await loadFigure('a.svg', { fetchFn, ...noWait }), SVG);
  assert.equal(await loadFigure('a.svg', { fetchFn, ...noWait }), SVG);
  assert.equal(n, 1);
});

test('a stumble of the network is tried again: the third try brings the picture', async () => {
  forgetFigures();
  let n = 0;
  const waits = [];
  const fetchFn = async () => { n++; if (n < 3) throw new TypeError('Load failed'); return res(SVG); };
  assert.equal(await loadFigure('b.svg', { fetchFn, wait: async ms => { waits.push(ms); } }), SVG);
  assert.equal(n, 3);
  assert.deepEqual(waits, [500, 1500]);
});

test('an error page is not a picture: a 404, a 503 and a page without <svg> all fail', async () => {
  for (const [name, r] of [['HTTP 404', res('<html>Not found</html>', 404)], ['HTTP 503', res(SVG, 503)], ['keine SVG-Datei', res('<html><body>Bitte anmelden</body></html>')]]) {
    forgetFigures();
    let n = 0;
    await assert.rejects(loadFigure('c.svg', { fetchFn: async () => { n++; return r; }, ...noWait }), new RegExp(name));
    assert.equal(n, 3);
  }
});

test('a failed picture is forgotten, so the next try asks again', async () => {
  forgetFigures();
  let up = false, n = 0;
  const fetchFn = async () => { n++; if (!up) throw new TypeError('offline'); return res(SVG); };
  await assert.rejects(loadFigure('d.svg', { fetchFn, ...noWait }), /offline/);
  up = true;
  assert.equal(await loadFigure('d.svg', { fetchFn, ...noWait }), SVG);
  assert.equal(n, 4);
});

test('a request that never answers is given up after its time limit', async () => {
  forgetFigures();
  const fetchFn = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(loadFigure('e.svg', { fetchFn, tries: 2, timeoutMs: 20, ...noWait }), /keine Antwort/);
});

test('preloading fetches each picture once and never throws', async () => {
  forgetFigures();
  const asked = [];
  const fetchFn = async url => { asked.push(url); if (url === 'bad.svg') throw new TypeError('offline'); return res(SVG); };
  preloadFigures(['x.svg', 'x.svg', 'bad.svg', 'y.svg'], { fetchFn, tries: 1, ...noWait });
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(asked.sort(), ['bad.svg', 'x.svg', 'y.svg']);
  assert.equal(await loadFigure('x.svg', { fetchFn, ...noWait }), SVG);
  assert.equal(asked.length, 3);
});

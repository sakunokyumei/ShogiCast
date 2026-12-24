import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { studio } from './natural/server.mjs';
import { setup } from './natural/setup.mjs';

await setup();
const { loadEngine } = await import('./natural/engine.mjs');
const render = await loadEngine();
const voices = [];
await mkdir('test-results', { recursive: true });
const server = studio(async (data, signal) => {
  const start = performance.now();
  const wav = await render(data, signal);
  assert.ok(wav.length > 20000);
  console.log(
    data.voice,
    data.text,
    Math.round(performance.now() - start) + 'ms',
    Math.round(wav.length / 88.2) + 'ms audio',
  );
  voices.push(data.voice);
  if (voices.length <= 5) await writeFile('test-results/natural-' + voices.length + '.wav', wav);
  return wav;
});
await once(server, 'listening');
let browser;
try {
  const url = 'http://127.0.0.1:4174';
  assert.equal(
    (
      await fetch(url + '/natural.wav', {
        method: 'POST',
        headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  );
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + '/?natural=1');
  assert.match(await page.innerText('#voice-credit'), /Supertonic/);
  await page.click('#voice-settings');
  await page.click('#voice-preview');
  await page.getByText('掛け合いを試聴', { exact: true }).waitFor({ timeout: 50000 });
  assert.deepEqual(voices, ['F1', 'M2', 'F1', 'M2']);
  await page.click('#voice-os');
  await page.click('#voice-natural');
  const response = page.waitForResponse((r) => r.url().endsWith('/natural.wav'));
  await page.click('#voice-preview');
  assert.equal((await response).status(), 200);
  await page.click('#voice-close');
  assert.equal(voices.length, 4);
  await page.click('#tab-review');
  await page.click('#load-sample-kif-btn');
  await page.click('#review-listen');
  await page.getByText('この手だけ聴く', { exact: true }).waitFor({ timeout: 50000 });
  assert.ok(voices.length > 4);
  await page.route('**/natural.wav', (route) => route.abort());
  await page.click('#review-listen');
  await page.locator('#voice-credit').waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(errors, []);
  console.log('PASS Supertonic');
} finally {
  await browser?.close();
  server.close();
}

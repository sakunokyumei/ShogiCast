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
const spoken = [];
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
  spoken.push(data.text);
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
  assert.deepEqual(voices, ['F1', 'M2']);
  assert.match(spoken[0], /35手目.*にーろく、かく/);
  assert.match(spoken[1], /ごーさん、けいなり.*おうて/);
  await page.click('#voice-os');
  await page.click('#voice-natural');
  const response = page.waitForResponse((r) => r.url().endsWith('/natural.wav'));
  await page.click('#voice-preview');
  assert.equal((await response).status(), 200);
  await page.click('#voice-close');
  assert.equal(voices.length, 2);
  await page.selectOption('#play-opponent', 'pvp');
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.click('#play-listen');
  await page.locator('#play-skip').waitFor({ state: 'hidden', timeout: 50000 });
  assert.match(spoken[2], /先手、ななろく、ふ/);
  assert.match(spoken[3], /かくみち/);
  await page.click('#play-undo');
  await page.selectOption('#play-opponent', 'ai');
  await page.selectOption('#play-level', 'entry');
  await page.selectOption('#play-commentary', 'audio');
  await page.selectOption('#play-pace', 'rapid');
  // A repeat of 7六歩 can come from the local synthesis cache.
  const calls = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/natural.wav')) calls.push(r.postDataJSON().text);
  });
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.played = 0;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const at = this.context.currentTime;
      if (this.buffer.duration > 0.1) {
        this.addEventListener('ended', () => {
          if (this.context.currentTime - at >= this.buffer.duration - 0.03) window.played++;
        });
      }
      return start.apply(this, args);
    };
  });
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.locator('#play-status').filter({ hasText: '実況待ち' }).waitFor();
  assert.equal(await page.locator('.play-move-item').count(), 1);
  await page.locator('.play-move-item').nth(1).waitFor();
  await page.locator('#play-skip').waitFor({ state: 'hidden', timeout: 50000 });
  assert.equal(calls.length, 2);
  assert.equal(await page.evaluate(() => window.played), 2);
  assert.match(calls[0], /先手、ななろく、ふ/);
  assert.match(calls[1], /^後手、/);
  await page.click('#play-undo');
  await page.selectOption('#play-opponent', 'pvp');
  await page.selectOption('#play-commentary', 'captions');
  await page.click('#play-drills button[data-ply="16"]');
  await page.locator('.play-move-item').nth(12).click();
  await page.click('#play-listen');
  await page.locator('#play-skip').waitFor({ state: 'hidden', timeout: 50000 });
  assert.match(calls.at(-1), /みのがこい.*にーはち.*さんはち/);
  assert.equal(await page.evaluate(() => window.played), 5);
  const liveCount = voices.length;
  await page.click('#tab-review');
  await page.click('#load-sample-kif-btn');
  await page.click('#review-listen');
  await page.getByText('この手だけ聴く', { exact: true }).waitFor({ timeout: 50000 });
  assert.ok(voices.length > liveCount);
  await page.route('**/natural.wav', (route) => route.abort());
  await page.click('#review-listen');
  await page.locator('#voice-credit').waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(errors, []);
  console.log('PASS Supertonic');
} finally {
  await browser?.close();
  server.close();
}

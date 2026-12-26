// Optional integration test: start the local VOICEVOX engine before running.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const server = serve(0);
try {
  await once(server, 'listening');
  await mkdir('test-results', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [],
    synth = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(new URL(r.url()).pathname);
  });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/synthesis' && r.status() === 200)
      synth.push(u.searchParams.get('speaker'));
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?voicevox=1');
  await page.locator('#voice-credit').waitFor({ timeout: 6000 });
  const credit = await page.innerText('#voice-credit');
  assert.match(credit, /玄野武宏.*冥鳴ひまり/);
  await page.click('#voice-settings');
  await page.screenshot({ path: 'test-results/voices.png' });
  await page.click('#voice-preview');
  await page.getByText('掛け合いを試聴', { exact: true }).waitFor({ timeout: 55000 });
  assert.deepEqual(synth, ['14', '11']);
  await page.selectOption('#voice-commentator', '13');
  await page.reload();
  await page.locator('#voice-credit').waitFor({ timeout: 6000 });
  assert.match(await page.innerText('#voice-credit'), /青山龍星/);
  const before = synth.length;
  await page.selectOption('#play-commentary', 'brief-audio');
  await page.selectOption('#play-pace', 'rapid');
  await page.selectOption('#play-level', 'entry');
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.locator('#play-status').filter({ hasText: '実況待ち' }).waitFor();
  await page.locator('.play-move-item').nth(1).waitFor();
  await page.locator('#play-skip').waitFor({ state: 'hidden', timeout: 45000 });
  assert.equal(synth.length, before + 2);
  await page.click('#tab-review');
  await page.click('#load-sample-kif-btn');
  await page.click('#review-listen');
  await page.getByText('この手だけ聴く', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(synth.at(-1), '13');
  await page.click('#review-play');
  await page.waitForFunction(
    () => Number(document.querySelector('#review-seek').value) >= 2,
    null,
    { timeout: 35000 },
  );
  await page.click('#review-play');
  await page.click('#review-end');
  await page.route('**/audio_query?*', (route) => route.abort());
  await page.click('#review-listen');
  await page.locator('#voice-credit').waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(errors, []);
  console.log('PASS: VOICEVOX speakers, audition, restart, review audio, offline fallback');
} finally {
  await browser.close();
  server.close();
}

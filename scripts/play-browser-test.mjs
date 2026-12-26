// All new play workflows must work directly from the standalone download.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { parseAndSanitizeGame } from '../dist/embed.min.js';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  const click = (s) => page.locator(s).click();
  const sel = (s, v) => page.selectOption(s, v);
  const moves = page.locator('.play-move-item');
  const move = async (a, b) => {
    await click('.sq[aria-label="' + a + '"]');
    await click('.sq[aria-label="' + b + '"][data-legal]');
  };
  const canPlay = async () => (await page.locator('.sq[aria-pressed]').count()) === 81;
  const current = () => page.locator('.sq[data-last]').getAttribute('aria-label');
  const launch = async () => {
    await page.goto(new URL('../shogi-cast.html', import.meta.url).href);
    await page.locator('.sq').first().waitFor();
  };
  await launch();
  await click('#play-drills button[data-ply="94"]');
  assert.equal(await moves.count(), 94);
  assert.equal(await canPlay(), true);
  assert.doesNotMatch(await page.innerText('#play-caption'), /８二銀/);
  await page.locator('.hand-btn:enabled').filter({ hasText: '銀' }).click();
  await click('.sq[aria-label="8二"][data-legal]');
  assert.match(await page.innerText('#play-status'), /詰み.*先手の勝ち/);
  assert.equal(await canPlay(), false);
  await click('#play-new');
  assert.equal(await page.locator('#play-drills button').count(), 4);
  await page.locator('#play-remember').check();
  await sel('#play-opponent', 'pvp');
  await move('7七', '7六');
  await move('3三', '3四');
  await page.locator('#play-guide').check();
  const arrows = page.locator('.guide-arrows');
  assert.equal(await arrows.count(), 1);
  const path = () => arrows.locator('path').first().getAttribute('d');
  const before = await path();
  await click('#play-flip');
  assert.notEqual(await path(), before);
  await click('#play-flip');
  await moves.first().click();
  assert.equal(await canPlay(), false);
  assert.equal(await current(), '7六');
  assert.match(await page.innerText('#play-caption'), /1手目/);
  await click('#play-hint');
  await click('#play-reveal');
  assert.match(await page.innerText('#play-comparison'), /実際の手.*３四歩/);
  await page.locator('#play-sequence button').nth(1).click();
  assert.match(await page.innerText('#play-idea'), /読み筋 1手目/);
  assert.equal(await moves.count(), 2);
  await click('#play-close-hint');
  assert.equal(await current(), '7六');
  assert.equal(await arrows.count(), 1);
  await click('#play-branch');
  assert.equal(await canPlay(), true);
  await move('8三', '8四');
  assert.equal(await current(), '8四');
  const saved = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('shogicast.play.v1')));
  assert.deepEqual((await saved()).moves, ['7g7f', '3c3d']);
  await click('#play-back');
  assert.equal(await current(), '3四');
  assert.match(await moves.last().innerText(), /３四歩/);
  await click('#play-prev');
  await click('#play-prev');
  assert.equal(await page.inputValue('#play-seek'), '0');
  await click('#play-latest');
  assert.equal(await canPlay(), true);
  await click('#play-hint');
  await click('#play-close-hint');
  await move('2七', '2六');
  assert.equal(await page.locator('#play-lesson').isHidden(), true);
  const [download] = await Promise.all([page.waitForEvent('download'), click('#play-save')]);
  const kif = await readFile(await download.path(), 'utf8');
  assert.deepEqual(parseAndSanitizeGame(kif).positions.at(-1).lastMoveUsi, '2g2f');
  await click('#tab-review');
  await page.fill('#kif-input', kif);
  await click('#parse-kif-btn');
  await click('#review-end');
  page.once('dialog', (d) => d.dismiss());
  await click('#review-continue');
  assert.equal(await page.isVisible('#review'), true);
  await click('#review-before');
  page.once('dialog', (d) => d.accept());
  await click('#review-continue');
  assert.equal(await moves.count(), 2);
  assert.equal(await current(), '3四');
  assert.equal(await page.inputValue('#play-side'), 'black');
  assert.equal(await canPlay(), true);
  assert.equal(await page.inputValue('#play-opponent'), 'ai');
  console.log(
    'PASS play diagrams, history, hint line, branch isolation, KIF and resuming before a move',
  );
  await sel('#play-level', 'hard');
  await sel('#play-time', 'infinite');
  await move('2七', '2六');
  await page.waitForFunction(() =>
    /時間上限なし.*深さ/.test(document.getElementById('play-eval').textContent),
  );
  await click('#play-now');
  await moves.nth(3).waitFor();
  assert.match(await page.innerText('#play-eval'), /深さ/);
  assert.equal(await canPlay(), true);
  await click('#play-undo');
  assert.equal(await moves.count(), 2);
  await move('2七', '2六');
  await click('#play-now');
  await moves.nth(3).waitFor();
  await click('#play-undo');
  await move('2七', '2六');
  await click('#play-prev');
  assert.equal(await page.inputValue('#play-seek'), '2');
  assert.equal(await page.isVisible('#play-now'), false);
  await sel('#play-opponent', 'watch');
  await click('#play-latest');
  await sel('#play-level', 'entry');
  await sel('#play-white-level', 'easy');
  await sel('#play-interval', '0');
  await click('#play-step');
  await moves.nth(3).waitFor();
  assert.match(await page.innerText('#play-eval'), /深さ4/);
  assert.equal(await canPlay(), false);
  await page.waitForTimeout(700);
  assert.equal(await moves.count(), 4);
  await page.reload();
  await click('#play-restore');
  assert.equal(await page.inputValue('#play-opponent'), 'watch');
  assert.equal(await page.inputValue('#play-time'), 'infinite');
  assert.equal(await page.inputValue('#play-interval'), '0');
  assert.equal(await page.inputValue('#play-white-level'), 'easy');
  await page.evaluate(() => {
    window.calls = [];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'ja-JP', localService: true }];
    speechSynthesis.speak = (u) => window.calls.push(u);
    speechSynthesis.cancel = () => {};
  });
  await click('#play-listen');
  await page.waitForFunction(() => window.calls.length === 1);
  await click('#play-skip');
  await sel('#play-commentary', 'audio');
  await click('#play-stream');
  await moves.nth(4).waitFor();
  await page.waitForFunction(() => window.calls.length === 2);
  assert.match(await page.innerText('#play-speaking'), /5手目/);
  await page.waitForTimeout(900);
  assert.equal(await moves.count(), 5);
  await click('#play-skip');
  await moves.nth(5).waitFor();
  await click('#play-stream');
  assert.equal(await page.innerText('#play-stream'), '連続再生');
  await sel('#play-commentary', 'captions');
  await click('#play-stream');
  await moves.nth(6).waitFor();
  await click('#tab-review');
  await page.waitForTimeout(800);
  const count = await moves.count();
  await click('#tab-play');
  await page.waitForTimeout(800);
  assert.equal(await moves.count(), count);
  assert.equal(await page.innerText('#play-stream'), '連続再生');
  await sel('#play-commentary', 'brief-audio');
  await click('#play-step');
  await moves.nth(count).waitFor();
  await click('#play-step');
  await page.locator('#play-status').filter({ hasText: '実況待ち' }).waitFor();
  assert.equal(await moves.count(), count + 1);
  assert.ok(await page.evaluate(() => !!window.calls.at(-1).onend));
  await click('#play-skip');
  await moves.nth(count + 1).waitFor();
  await click('#play-skip');
  console.log(
    'PASS local unlimited search, early move, interrupt, watch, step, audio pacing and pause',
  );
  await sel('#play-opponent', 'pvp');
  await sel('#play-pace', 'rapid');
  assert.ok(await page.isVisible('#play-pace'));
  await page.locator('#play-guide').check();
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [667, 375],
    [900, 650],
    [1280, 820],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      String(width),
    );
  }
  assert.deepEqual(errors, []);
  console.log('PASS standalone sizes and zero external requests');
  const strategy = await browser.newPage({ viewport: { width: 390, height: 844 } });
  strategy.setDefaultTimeout(8000);
  strategy.on('pageerror', (e) => errors.push(e.message));
  await strategy.goto(new URL('../shogi-cast.html', import.meta.url).href);
  await strategy.selectOption('#play-opponent', 'pvp');
  await strategy.click('#play-drills button[data-ply="16"]');
  const jumpTo = async (ply) =>
    strategy
      .locator('.play-move-item')
      .nth(ply - 1)
      .click();
  const captionText = () => strategy.innerText('#play-caption');
  await jumpTo(5);
  assert.match(await captionText(), /四間飛車/);
  await jumpTo(13);
  assert.match(await captionText(), /美濃囲いを目指し.*２八/);
  assert.match(await strategy.innerText('#play-plans'), /美濃囲い狙い/);
  await strategy.click('#play-branch');
  await strategy.evaluate(() => {
    window.heard = [];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'ja-JP', localService: true }];
    speechSynthesis.speak = (u) => {
      window.heard.push(u.text);
      u.onend();
    };
  });
  await strategy.selectOption('#play-commentary', 'audio');
  const playSquare = (sq) => strategy.click('.sq[aria-label="' + sq + '"]');
  await playSquare('3一');
  await playSquare('4二');
  await playSquare('3九');
  await playSquare('2八');
  await strategy.waitForFunction(() => window.heard.some((t) => t.includes('みのがこいが完成')));
  assert.match(await captionText(), /美濃囲いが完成/);
  await strategy.click('#play-undo');
  assert.match(await strategy.innerText('#play-plans'), /美濃囲い狙い/);
  await strategy.click('#play-back');
  assert.equal(await strategy.inputValue('#play-seek'), '16');
  await strategy.click('#play-review');
  await strategy.locator('#review-list button').nth(12).click();
  assert.match(await strategy.innerText('#review-caption'), /美濃囲いを目指し/);
  await strategy.selectOption('#review-pacing', 'brief');
  assert.match(await strategy.innerText('#review-caption'), /美濃囲いを目指し/);
  assert.equal(await strategy.locator('#review-caption p').count(), 1);
  assert.ok(await strategy.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await strategy.close();
  assert.deepEqual(errors, []);
  console.log('PASS live strategy voice, castle forecast, branch, undo and review');
} finally {
  await browser.close();
}

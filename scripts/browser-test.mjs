import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const server = serve(0);
try {
  await once(server, 'listening');
  await mkdir('test-results', { recursive: true });
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  await page.goto(url);
  assert.equal(await page.inputValue('#play-commentary'), 'captions');
  await page.setViewportSize({ width: 1280, height: 820 });
  const caption = await page.locator('#play-caption').boundingBox();
  const board = await page.locator('.board-grid').boundingBox();
  assert.ok(caption.x > board.x + board.width && caption.y + caption.height <= 820);

  // Hold each utterance until explicitly released, even after the AI has replied.
  await page.evaluate(() => {
    window.calls = [];
    window.cancellations = 0;
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'ja-JP', localService: true }];
    speechSynthesis.speak = (utterance) => window.calls.push(utterance);
    speechSynthesis.cancel = () => window.cancellations++;
  });
  await page.selectOption('#play-commentary', 'audio');
  assert.equal(await page.inputValue('#play-pace'), 'sync');
  await page.selectOption('#play-pace', 'free');
  await page.selectOption('#play-level', 'entry');
  const playOpening = async () => {
    await page.click('.sq[aria-label="7七"]');
    await page.click('.sq[aria-label="7六"][data-legal]');
    await page.waitForFunction(() => document.querySelectorAll('.play-move-item').length === 2);
  };
  await playOpening();
  assert.equal(await page.locator('#play-settings').evaluate((el) => el.open), false);
  assert.deepEqual(await page.evaluate(() => window.calls.map((u) => u.text)), [
    '先手、ななろくふ。',
  ]);
  // The entire first commentary must survive the CPU reply. Make another
  // move while the CPU announcement is playing, then drain the queue.
  const finishLine = async () => {
    const count = await page.evaluate(() => {
      window.calls.at(-1).onend();
      return window.calls.length;
    });
    await page.waitForFunction((n) => window.calls.length > n, count);
    return page.evaluate(() => window.calls.at(-1).text);
  };
  const nextAnnouncement = async (prefix) => {
    for (let i = 0; i < 20; i++) {
      if ((await finishLine()).startsWith(prefix)) return i;
    }
    assert.fail('Missing announcement: ' + prefix);
  };
  assert.ok((await nextAnnouncement('後手、')) > 0);
  await page.click('.sq[aria-label="2七"]');
  await page.click('.sq[aria-label="2六"][data-legal]');
  await page.waitForFunction(() => document.querySelectorAll('.play-move-item').length === 4);
  assert.ok((await nextAnnouncement('先手、')) > 0);
  await page.click('#play-skip');
  assert.equal(await page.evaluate(() => window.calls.at(-1).onend), null);
  await page.click('#play-undo');
  await page.click('#play-undo');
  await playOpening();
  await page.click('#play-undo');
  assert.equal(await page.evaluate(() => window.calls.at(-1).onend), null);
  const holdReply = async () => {
    await page.click('.sq[aria-label="7七"]');
    await page.click('.sq[aria-label="7六"][data-legal]');
    await page.locator('#play-status').filter({ hasText: '実況待ち' }).waitFor();
    assert.equal(await page.locator('.play-move-item').count(), 1);
    assert.match(await page.innerText('#play-speaking'), /1手目/);
    assert.ok(await page.isVisible('#play-now'));
  };
  const lastCall = () => page.evaluate(() => window.calls.at(-1).text);
  await page.evaluate(() => {
    window.calls = [];
    window.cancellations = 0;
  });
  await page.selectOption('#play-pace', 'sync');
  await holdReply();
  assert.match(await lastCall(), /^先手、/);
  assert.ok((await nextAnnouncement('後手、')) > 0);
  assert.equal(await page.locator('.play-move-item').count(), 2);
  // Immediately respond. The CPU announcement is preserved, but its stale
  // explanation must not get in front of the next move.
  await page.click('.sq[aria-label="2七"]');
  await page.click('.sq[aria-label="2六"][data-legal]');
  await page.locator('#play-status').filter({ hasText: '実況待ち' }).waitFor();
  assert.match(await page.innerText('#play-speaking'), /2手目.*あと1手/);
  assert.match(await finishLine(), /^先手、/);
  await page.click('#play-now');
  await page.locator('.play-move-item').nth(3).waitFor();
  assert.match(await finishLine(), /^後手、/);
  assert.equal(await page.evaluate(() => window.cancellations), 0);
  await page.click('#play-undo');
  await page.click('#play-undo');
  await holdReply();
  await page.click('#play-undo');
  assert.equal(await page.evaluate(() => window.calls.at(-1).onend), null);
  assert.equal(await page.locator('.play-move-item').count(), 0);
  await page.selectOption('#play-pace', 'rapid');
  await holdReply();
  assert.match(await page.innerText('#play-caption'), /角道/);
  assert.match(await finishLine(), /^後手、/);
  await page.evaluate(() => window.calls.at(-1).onend());
  await page.locator('#play-skip').waitFor({ state: 'hidden' });
  await page.click('#play-undo');
  await holdReply();
  await page.click('#play-skip');
  await page.locator('.play-move-item').nth(1).waitFor();
  assert.match(await lastCall(), /^後手、/);
  await page.click('#play-undo');
  await holdReply();
  await page.evaluate(() => window.calls.at(-1).onerror({}));
  await page.locator('.play-move-item').nth(1).waitFor();
  await page.click('#play-undo');
  await holdReply();
  await page.selectOption('#play-commentary', 'captions');
  await page.locator('.play-move-item').nth(1).waitFor();
  assert.ok(await page.isHidden('#play-pace'));
  await page.click('#play-undo');
  console.log(
    'PASS synchronized and rapid AI replies, catch-up, forced play, skip, undo and voice errors',
  );
  await page.selectOption('#play-level', 'hard');
  await page.selectOption('#play-time', '30000');
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.waitForFunction(() =>
    document.querySelector('#play-eval').textContent.includes('最大30秒'),
  );
  await page.selectOption('#play-level', 'easy');
  await page.locator('.play-move-item').nth(1).waitFor();
  assert.match(await page.innerText('#play-eval'), /深さ4/);
  await page.click('#play-undo');
  await page.reload();

  // 0. Verify default Hirate Play Mode works immediately on open
  assert.equal(await page.getAttribute('#tab-play', 'aria-selected'), 'true');
  assert.equal(await page.locator('.sq').count(), 81);
  // At a desktop zoom level, the ninth rank and both hands must fit without scrolling.
  const waitForWholeBoard = () =>
    page.waitForFunction(() => {
      const shadow = document.querySelector('#main-card-player').shadowRoot;
      const hands = shadow.querySelectorAll('.komadai');
      return (
        hands[0].getBoundingClientRect().top >= 0 &&
        hands[1].getBoundingClientRect().bottom <= innerHeight
      );
    });
  await page.setViewportSize({ width: 1279, height: 631 });
  await waitForWholeBoard();
  await page
    .locator('#main-card-player')
    .evaluate((player) =>
      player.showPlayPosition('4k4/9/9/9/9/9/9/9/4K4 b RB2G2S2N2L9Prb2g2s2n2l9p 1'),
    );
  assert.equal(await page.locator('.hand-btn').count(), 14);
  await waitForWholeBoard();
  await page.click('#play-new');
  await page.setViewportSize({ width: 960, height: 473 });
  await waitForWholeBoard();
  await page.click('.sq[aria-label="6九"]');
  assert.ok(await page.locator('.sq[aria-label="5八"][data-legal]').isVisible());
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  const fittedWidth = (await page.locator('.board-grid').boundingBox()).width;
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.waitForFunction(
    (narrow) =>
      document
        .querySelector('#main-card-player')
        .shadowRoot.querySelector('.board-grid')
        .getBoundingClientRect().width > narrow,
    fittedWidth,
  );
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.waitForFunction(
    () => document.querySelectorAll('#play-moves .play-move-item').length >= 2,
  );
  await page.click('#play-undo');
  await page.waitForFunction(
    () => document.querySelectorAll('#play-moves .play-move-item').length === 0,
  );
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.waitForFunction(
    () => document.querySelectorAll('#play-moves .play-move-item').length >= 2,
  );
  await page.setViewportSize({ width: 360, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.click('#play-review');
  await page.getByText('AI解析 2 / 2', { exact: true }).waitFor();
  await page.click('#tab-card');
  assert.equal(await page.inputValue('#actual-move-select'), '7g7f');
  await page.locator('.sample-chip').first().click();

  const card = () => page.locator('#main-card-player').evaluate((el) => el.cardData);
  const ready = () =>
    page.waitForFunction(() => document.querySelector('#share-url-input').value.includes('#c='));
  await ready();
  await page.screenshot({ path: 'test-results/desktop.png' });
  assert.equal(await page.locator('.sq').count(), 81);
  const cursor = page.locator('.sq[tabindex="0"]');
  await cursor.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await cursor.getAttribute('aria-label'), '4五');
  await page.keyboard.press('Enter');
  assert.ok(await cursor.evaluate((c) => c.matches(':focus')));
  await page.locator('#main-card-player').evaluate((el) => el.setAttribute('muted', ''));
  await page.locator('.hand-btn:enabled').filter({ hasText: '角' }).click();
  await page.locator('.sq[aria-label="6四"][data-legal]').click();
  await page.locator('.outcome-banner[data-kind="actual"]').waitFor();
  await page.locator('.sq[aria-label="8二"][data-last] [data-promoted]').waitFor();
  await page.locator('.persona-btn').nth(2).click();
  assert.equal(await page.inputValue('#persona-select'), 'hot');
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 36 / 36', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#review-list button').count(), 36);
  await page.click('#review-studio');
  const studio = page.locator('#story');
  assert.ok(await studio.locator('.trail button').count());
  for (const tab of ['次の一手', '分岐対局']) {
    await studio.locator('nav').getByText(tab, { exact: true }).click();
    await studio.locator('.sq[aria-label="7七"]').click();
    await studio.locator('.sq[aria-label="7六"]').click();
    assert.match(
      await studio.locator('p').first().innerText(),
      tab === '次の一手' ? /本譜と一致/ : /分岐.*☖/,
    );
  }
  await studio.getByText('棋風', { exact: true }).click();
  assert.match(await studio.locator('output').innerText(), /先手 18手/);
  await studio.getByText('新聞・映像', { exact: true }).click();
  const paper = page.waitForEvent('download');
  await studio.getByText('新聞PNGを保存').click();
  const news = await readFile(await (await paper).path());
  assert.ok(news.includes(Buffer.from('IHDR')));
  await page.keyboard.press('Escape');
  assert.equal(await studio.isVisible(), false);
  const saving = page.waitForEvent('download');
  await page.click('#review-save');
  const text = await readFile(await (await saving).path(), 'utf8');
  assert.match(text, /全36手[\s\S]*36手目/);
  await page.screenshot({ path: 'test-results/review.png' });
  await page.click('#review-compare');
  assert.match(await page.innerText('#review-caption'), /AIの検討手順/);
  await page.click('#review-compare');
  await page.click('#review-compare');
  assert.match(await page.innerText('#review-caption'), /角道/);
  await page.selectOption('#review-budget', '1000');
  await page.click('#review-deep');
  await page.getByText('深読み完了', { exact: true }).waitFor();
  const depth = await page.innerText('#review-depth');
  assert.ok(Number(depth.match(/深さ (\d+)/)?.[1]) >= 3, depth);
  console.log('Chrome deep search', depth);
  await page.screenshot({ path: 'test-results/deep-review.png' });
  await page.click('#review-deep');
  await page.click('#review-deep-stop');
  assert.match(await page.innerText('#review-deep-info'), /停止/);
  assert.ok((await page.innerText('#review-depth')).includes('深さ'));
  await page.click('#review-deep');
  await page.click('#review-end');
  assert.ok(await page.locator('#review-deep-stop').isHidden());
  await page.click('#review-deep');
  await page.getByText('深読み完了', { exact: true }).waitFor();
  await page.click('#review-actual');
  assert.match(await page.innerText('#review-caption'), /本譜からの読み筋/);
  await page.click('#review-compare');
  assert.match(await page.innerText('#review-caption'), /AIの検討手順/);
  await page.click('#review-end');
  assert.match(await page.innerText('#review-caption'), /記録はここまで/);
  await page.click('#review-start');
  await page.getByText('実況・表示の設定', { exact: true }).click();
  await page.selectOption('#review-speed', '5');
  await page.click('#review-play');
  await page.waitForFunction(
    () => Number(document.querySelector('#review-seek').value) >= 2,
    undefined,
    { timeout: 30000 },
  );
  await page.click('#review-play');
  await page.click('#review-key');
  await page.click('#review-exit');
  const selected = Number(await page.inputValue('#review-seek'));
  assert.equal((await card()).ply, selected);
  await page.click('#review-open');
  await page.click('#review-close');
  assert.equal(await page.inputValue('#kif-input'), '');
  await page.locator('#ply-slider').press('Home');
  const before = await card();
  assert.equal(before.actual.length, 3);
  assert.equal(await page.locator('#edit-details').evaluate((el) => el.open), false);
  await page.click('#edit-details summary');
  await page.fill('#card-title-input', '公開テスト');
  await page.check('#flip-board-check');
  await ready();
  const edited = await card();
  assert.deepEqual(edited.actual, before.actual);
  assert.deepEqual(edited.alt, before.alt);
  assert.equal(edited.lastMove, undefined);
  const link = await page.inputValue('#share-url-input');
  const embed = await page.inputValue('#embed-code-input');
  const download = async (id) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
    const path = await file.path();
    assert.ok((await stat(path)).size > 1024);
    return path;
  };
  const png = await download('#download-png-btn');
  await page.locator('.sample-chip').last().click();
  await page.setInputFiles('#record-file-input', {
    name: 'card.png',
    mimeType: 'image/png',
    buffer: await (await import('node:fs/promises')).readFile(png),
  });
  await page.waitForFunction(
    () => document.querySelector('#card-title-input').value === '公開テスト',
  );
  assert.deepEqual(await card(), edited);
  await page.goto(link);
  await page.reload();
  await ready();
  assert.deepEqual(await card(), edited);
  const blog = await browser.newPage();
  await blog.setContent(embed);
  await blog.locator('.card-title').filter({ hasText: '公開テスト' }).waitFor({ timeout: 5000 });
  await blog.close();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.click('#toggle-intl-btn');
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await download('#export-video-btn');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.match(await page.innerText('#build-version'), /^v[0-9.]+.*[a-f0-9]{8}/);
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
  assert.ok(await page.isVisible('#update-ready'));
  await page.context().setOffline(true);
  await page.reload();
  await ready();
  assert.deepEqual(await card(), edited);
  await page.goto(new URL('../shogi-cast.html', import.meta.url).href);
  await page.click('#tab-review');
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 36 / 36', { exact: true }).waitFor({ timeout: 30000 });
  await page.click('#review-end');
  await page.screenshot({ path: 'test-results/review-mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('#review-close');
  await page.locator('.highlight-chip').first().waitFor();
  assert.equal(await page.locator('#share-url-input').isVisible(), false);
  assert.equal(await page.isVisible('#download-png-btn'), false);
  await page.locator('.highlight-chip').first().click();
  await download('#download-png-btn');
  await page.fill(
    '#kif-input',
    '手合割：平手\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n3 投了',
  );
  await page.click('#parse-kif-btn');
  await page.getByText('実況・表示の設定', { exact: true }).click();
  await page.uncheck('#review-voice');
  await page.selectOption('#review-speed', '5');
  await page.click('#review-play');
  await page.getByText('↺ 最初から', { exact: true }).waitFor();
  assert.match(await page.innerText('#review-caption'), /先手の投了で、後手の勝ち/);
  await page.selectOption('#review-budget', '1000');
  await page.click('#review-deep-all');
  await page.getByText('深読み完了', { exact: true }).waitFor();
  assert.match(await page.innerText('#review-depth'), /深さ/);
  await page.click('#review-prev');
  assert.match(await page.innerText('#review-depth'), /深さ/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Exercise speech sequencing independently of installed OS voices.
  await page.evaluate(() => {
    window.spoken = [];
    window.speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'ja-JP', localService: true }];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    window.speechSynthesis.speak = (utter) => {
      window.spoken.push(utter.text);
      setTimeout(() => utter.onend?.(), 25);
    };
  });
  await page.selectOption('#review-pacing', 'complete');
  await page.check('#review-voice');
  await page.evaluate(() => {
    window.restoreVoices = window.speechSynthesis.getVoices;
    window.speechSynthesis.getVoices = () => [];
  });
  await page.click('#review-listen');
  await page.getByText('日本語の音声を準備しています…', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.speechSynthesis.getVoices = window.restoreVoices;
    window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
  });
  await page.getByText('この手だけ聴く', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => window.spoken.length > 0));
  await page.evaluate(() => {
    window.normalSpeak = window.speechSynthesis.speak;
    window.speechSynthesis.speak = (u) => u.onerror();
  });
  const currentPly = await page.inputValue('#review-seek');
  await page.click('#review-play');
  await page.locator('#review-caption-status').filter({ hasText: '再試行' }).waitFor();
  assert.equal(await page.inputValue('#review-seek'), currentPly);
  await page.evaluate(() => {
    window.speechSynthesis.speak = window.normalSpeak;
  });
  await page.click('#voice-settings');
  await page.selectOption('#voice-program', 'class');
  await page.selectOption('#voice-think', '3000');
  await page.selectOption('#voice-mode', 'solo');
  await page.selectOption('#voice-os-commentator', 'Test');
  await page.selectOption('#voice-program', 'tv');
  assert.equal(await page.inputValue('#voice-mode'), 'duo');
  await page.selectOption('#voice-program', 'class');
  assert.equal(await page.inputValue('#voice-mode'), 'solo');
  assert.equal(await page.inputValue('#voice-think'), '3000');
  assert.equal(await page.inputValue('#voice-os-commentator'), 'Test');
  await page.click('#voice-reset');
  await page.click('#voice-close');
  await page.click('#review-start');
  await page.click('#review-play');
  await page.getByText('↺ 最初から', { exact: true }).waitFor();
  const spoken = await page.evaluate(() => window.spoken.join(''));
  assert.match(spoken, /1手目.*2手目.*投了/);
  await page.click('#review-close');
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 36 / 36', { exact: true }).waitFor({ timeout: 30000 });
  await page.click('#review-scene');
  await page.click('#review-scene');
  assert.equal(await page.inputValue('#review-seek'), '15');
  await page.evaluate(() => {
    window.spoken = [];
  });
  await page.click('#review-listen');
  await page.getByText('この手だけ聴く', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#review-seek'), '15');
  assert.ok(await page.evaluate(() => window.spoken.some((t) => /^ふふっ、.+帰り道/.test(t))));
  await page.click('#review-scene');
  await page.click('#review-scene');
  assert.equal(await page.inputValue('#review-seek'), '35');
  await page.selectOption('#review-tone', 'spicy');
  assert.match(await page.innerText('#review-caption'), /２六角で飛車を取られる筋.*５三桂成/s);
  await page.screenshot({ path: 'test-results/studio-mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('#review-next');
  assert.match(await page.innerText('#review-caption'), /飛車を取らなかった/);
  await page.click('#review-prev');
  await page.selectOption('#review-tone', 'calm');
  assert.doesNotMatch(await page.innerText('#review-caption'), /この手はない/);
  await page.selectOption('#review-tone', 'live');
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'test-results/studio.png' });
  await page.evaluate(() => {
    window.spoken = [];
  });
  await page.click('#review-listen');
  await page.waitForFunction(() => window.spoken.length === 1);
  await page.click('#review-listen');
  await page.waitForTimeout(650);
  assert.equal(await page.evaluate(() => window.spoken.length), 1);
  await page.click('#review-close');
  await page.selectOption('#practice-game', { index: 2 });
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 95 / 95', { exact: true }).waitFor({ timeout: 30000 });
  await page.clock.install();
  // Keep the answer in flight beyond the old 2.8 s synthetic forced-reply deadline.
  await page.selectOption('#review-pacing', 'broadcast');
  await page.selectOption('#review-style', 'hot');
  await page.evaluate(() => {
    window.speechSynthesis.speak = (u) => {
      window.spoken.push(u.text);
      window.utterance = u;
    };
  });
  for (const speed of ['1', '5']) {
    await page.selectOption('#review-speed', speed);
    for (const [ply, answer] of [
      [59, 'さんいちかく'],
      [81, 'ろくにぎょく'],
      [93, 'きゅういちぎょく'],
    ]) {
      await page
        .locator('#review-list button')
        .nth(ply - 1)
        .click();
      await page.evaluate(() => {
        window.spoken = [];
      });
      await page.click('#review-play');
      await page.waitForFunction(() => window.spoken.length === 1);
      await page.clock.runFor(4600);
      assert.equal(await page.inputValue('#review-seek'), String(ply));
      await page.evaluate(() => window.utterance.onend());
      await page.waitForFunction(() => window.spoken.length === 2);
      assert.ok((await page.evaluate(() => window.spoken[1])).includes(answer));
      await page.evaluate(() => window.utterance.onend());
      await page.clock.runFor(10000);
      assert.equal(await page.inputValue('#review-seek'), String(ply + 1));
      assert.doesNotMatch(await page.innerText('#review-caption'), /おっと/);
      await page.click('#review-play');
    }
  }
  await page.selectOption('#review-style', 'tv');
  await page.selectOption('#review-pacing', 'complete');
  await page.click('#review-start');
  await page.uncheck('#review-voice');
  await page.selectOption('#review-speed', '5');
  await page.click('#review-digest');
  await page.waitForFunction(() => Number(document.querySelector('#review-seek').value) > 1);
  await page.click('#review-digest');
  assert.equal(await page.innerText('#review-play'), '▶ 再生');
  await page.click('#review-digest');
  await page.getByText('↺ 最初から', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(await page.inputValue('#review-seek'), '95');
  assert.match(await page.innerText('#review-caption'), /詰み勝ち.*91手目/s);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: full game, AI, compare, playback, speech sequencing, card, PNG, URL, embed, mobile, video, offline',
  );
} finally {
  server.close();
  await browser.close();
}

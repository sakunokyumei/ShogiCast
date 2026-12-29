import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createModelServer } from './model-server.mjs';
import { serve } from './serve.mjs';

function makeSilentWav(samples = 800, sampleRate = 8000) {
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

const counters = { analyzeAlpha: 0, analyzeBeta: 0, deep: 0, commentary: 0, tts: 0 };
const appServer = serve(0);
const engineOnlyServer = createModelServer({
  port: 0,
  models: [{ id: 'solo-engine', name: 'Solo Engine', capabilities: ['engine'] }],
  analyze: ({ usi }) => ({ score: 10, best: usi, pv: [usi], loss: 0 }),
});
const fullModelServer = createModelServer({
  port: 0,
  models: [
    { id: 'ext-alpha', name: 'External Alpha', capabilities: ['engine'] },
    { id: 'ext-beta', name: 'External Beta', capabilities: ['engine'] },
    { id: 'ext-llm', name: 'External LLM', capabilities: ['commentary'] },
    {
      id: 'ext-voice',
      name: 'External Voice',
      capabilities: ['tts'],
      voices: [
        { id: 'host', name: 'Host', role: 'listener' },
        { id: 'pro', name: 'Pro', role: 'commentator' },
      ],
    },
  ],
  analyze: ({ model, sfen, usi }) => {
    if (model === 'ext-beta') counters.analyzeBeta++;
    else counters.analyzeAlpha++;
    if (sfen.includes('2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - ') && usi === '9a9b') {
      return { score: 120, best: '3c3d', loss: 95 };
    }
    if (
      usi === '7g7f' &&
      sfen.startsWith('lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - ')
    ) {
      return {
        score: 85,
        best: '2g2f',
        pv: ['2g2f', '3c3d', '2f2e'],
        actualLine: [usi, '3c3d'],
        loss: 80,
      };
    }
    return { score: model === 'ext-beta' ? 140 : 85, best: usi, pv: [usi], loss: 0 };
  },
  deepSearch: async ({ usi }, emit) => {
    counters.deep++;
    emit({ depth: 4, nodes: 1200, elapsed: 15, score: 90, best: usi, pv: [usi] });
    await new Promise((r) => setTimeout(r, 25));
    emit({ depth: 7, nodes: 9400, elapsed: 45, score: 135, best: usi, pv: [usi] });
  },
  commentary: ({ ply, move, positionFacts, recentMoves }) => {
    if (ply === 1) {
      assert.ok(positionFacts.some((fact) => fact.includes('角道')));
      assert.deepEqual(recentMoves, []);
    }
    counters.commentary++;
    const receivedRationale =
      ply === 1 && positionFacts.some((fact) => fact.includes('２筋の飛車先を伸ばせます'));
    return {
      lines: [
        { role: 'listener', text: `${ply}手目、${move}ですね。`, delivery: 'surprise' },
        {
          role: 'commentator',
          text:
            '外部モデルからの実況解説です。' +
            (receivedRationale ? '候補手の理由も受け取りました。' : ''),
          pauseMs: 40,
        },
      ],
    };
  },
  tts: () => {
    counters.tts++;
    return makeSilentWav();
  },
});

await Promise.all([
  once(appServer, 'listening'),
  once(engineOnlyServer, 'listening'),
  once(fullModelServer, 'listening'),
]);
const appUrl = `http://127.0.0.1:${appServer.address().port}/`;
const soloUrl = `http://127.0.0.1:${engineOnlyServer.address().port}`;
const fullUrl = `http://127.0.0.1:${fullModelServer.address().port}`;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });

try {
  const linked = await browser.newPage();
  linked.setDefaultTimeout(5000);
  await linked.clock.install();
  let online = true;
  let reads = 0;
  await linked.route(fullUrl + '/v1/models', (route) => {
    reads++;
    return online ? route.continue() : route.abort();
  });
  await linked.goto(appUrl + '?keep=1&model-server=' + encodeURIComponent(fullUrl));
  const connected = linked.locator('#model-settings[aria-pressed="true"]');
  await connected.waitFor();
  assert.equal(linked.url(), appUrl + '?keep=1');
  await connected.click();
  await linked.selectOption('#model-engine', 'ext-beta');
  await linked.selectOption('#model-commentary', '');
  online = false;
  for (let i = 0; i < 2; i++) {
    const failed = linked.waitForEvent('requestfailed', (r) => r.url() === fullUrl + '/v1/models');
    await linked.clock.fastForward(15000);
    await failed;
    await linked.waitForTimeout(50);
  }
  await linked.getByText('自動再接続を停止', { exact: true }).waitFor();
  online = true;
  await linked.clock.fastForward(15000);
  await connected.waitFor();
  assert.equal(await linked.inputValue('#model-engine'), 'ext-beta');
  assert.equal(await linked.inputValue('#model-commentary'), '');
  await linked.click('#model-disconnect');
  const beforeReload = reads;
  await linked.reload();
  await linked.clock.fastForward(30000);
  assert.equal(reads, beforeReload);
  online = false;
  await linked.click('#model-settings');
  await linked.fill('#model-endpoint', fullUrl);
  await linked.click('#model-connect');
  await linked.locator('#model-connect:enabled').waitFor();
  online = true;
  await linked.clock.fastForward(15000);
  await connected.waitFor();
  await linked.close();

  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(appUrl);

  // 1. Voice dialog -> Model dialog navigation
  await page.click('#voice-settings');
  await page.click('#voice-open-models');
  await page.locator('#model-dialog[open]').waitFor();

  // 2. Enter-key submit connects to engine-only server; empty capabilities are disabled
  await page.fill('#model-endpoint', soloUrl);
  await page.press('#model-endpoint', 'Enter');
  await page.waitForFunction(() =>
    document.querySelector('#model-status')?.textContent?.includes('思考 1 / 解説 0 / 音声 0'),
  );
  assert.equal(await page.isDisabled('#model-engine'), false);
  assert.equal(await page.isDisabled('#model-commentary'), true);
  assert.equal(await page.isDisabled('#model-tts'), true);

  // 3. Connect to full server, verify presets, and preview TTS inside #model-dialog
  await page.fill('#model-endpoint', fullUrl);
  await page.press('#model-endpoint', 'Enter');
  await page.waitForFunction(() =>
    document.querySelector('#model-status')?.textContent?.includes('思考 2 / 解説 1 / 音声 1'),
  );
  assert.equal(await page.isDisabled('#model-commentary'), false);
  assert.equal(await page.isDisabled('#model-tts'), false);
  assert.ok((await page.locator('#model-presets button').count()) >= 2);
  await page.selectOption('#model-tts', 'ext-voice');
  await page.click('#model-tts-preview');
  await page.getByText('音声モデルを試聴', { exact: true }).waitFor();
  assert.ok(counters.tts >= 2);
  await page.click('#model-close');

  // 4. Play one move vs connected External Alpha in Hirate Play Mode
  await page.selectOption('#play-level', 'entry');
  await page.selectOption('#play-commentary', 'captions');
  await page.click('.sq[aria-label="7七"]');
  await page.click('.sq[aria-label="7六"][data-legal]');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('#play-moves .play-move-item').length === 2 &&
      document.querySelector('#play-eval')?.textContent?.includes('External Alpha'),
  );

  assert.match(await page.innerText('#play-eval'), /先手視点 \+25/);
  assert.match(await page.innerText('#play-caption'), /2手目/);
  assert.doesNotMatch(await page.innerText('#play-caption'), /記録はここまで/);

  // 5. Switch to Review tab, load sample KIF, and test inline model switching + commentary + deep search
  await page.click('#tab-review');
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 (External Alpha) 36 / 36', { exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      document
        .querySelector('#review-caption')
        ?.textContent?.includes('外部モデルからの実況解説です。') &&
      document.querySelector('#review-caption-status')?.textContent?.includes('External LLM'),
  );

  // Switch engine inline without opening #model-dialog
  await page
    .locator('#review-caption')
    .getByText(/候補手の理由も受け取りました/)
    .waitFor();
  await page.selectOption('#review-engine-select', 'ext-beta');
  await page.getByText('AI解析 (External Beta) 36 / 36', { exact: true }).waitFor();

  // Switch commentary to built-in inline and verify status clears
  await page.selectOption('#review-commentary-select', '');
  assert.equal(await page.locator('#review-caption-status').isHidden(), true);

  // Restore External LLM & test mobile layout overflow + deep search
  await page.selectOption('#review-commentary-select', 'ext-llm');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.click('#review-deep');
  await page.getByText('深読み完了（External Beta）', { exact: true }).waitFor();
  assert.match(await page.innerText('#review-depth'), /深さ 7手まで完了.*External Beta/);

  assert.equal(counters.analyzeAlpha, 37);
  assert.equal(counters.analyzeBeta, 36);
  assert.equal(counters.deep, 1);
  assert.ok(counters.commentary >= 2);
  assert.deepEqual(errors, []);
  // The scripted joke stays intact with an external commentary model connected.
  await page.click('#review-close');
  await page.selectOption('#practice-game', { index: 1 });
  await page.click('#load-sample-kif-btn');
  await page.getByText('AI解析 (External Beta) 77 / 77', { exact: true }).waitFor();
  await page.locator('#review-list button').nth(24).click();
  await page.click('#review-scene');
  assert.equal(await page.inputValue('#review-seek'), '26');
  assert.match(await page.innerText('#review-caption'), /どちら側の話です.*６六の角/);
  assert.equal(await page.locator('#review-caption-status').isHidden(), true);
  await page.getByText('実況・表示の設定', { exact: true }).click();
  await page.selectOption('#review-tone', 'calm');
  await page
    .locator('#review-caption p[data-role=commentator]')
    .filter({ hasText: '外部モデルからの実況解説です。' })
    .waitFor();
  assert.ok(await page.locator('#review-scene').isHidden());

  const timed = await browser.newPage();
  timed.on('pageerror', (e) => errors.push(e.message));
  await timed.clock.install();
  await timed.goto(appUrl);
  await timed.click('#tab-review');
  await timed.click('#load-sample-kif-btn');
  await timed.getByText('AI解析 36 / 36', { exact: true }).waitFor();
  await timed.uncheck('#review-voice');
  await timed.click('#review-play');
  assert.match(await timed.innerText('#review-caption'), /1手目.*角道/);
  await timed.click('#review-play');
  assert.match(await timed.innerText('#review-caption'), /角道/);

  await timed.evaluate(() => {
    window.spoken = [];
    window.cancellations = 0;
    window.speechSynthesis.cancel = () => window.cancellations++;
    window.speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'ja-JP', localService: true }];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    window.speechSynthesis.speak = (utter) => {
      window.spoken.push(utter.text);
      if (window.spoken.length === 1) window.finishMove = () => utter.onend();
      else setTimeout(() => utter.onend?.(), 25);
    };
  });
  await timed.check('#review-voice');
  await timed.getByText('実況・表示の設定', { exact: true }).click();
  await timed.selectOption('#review-speed', '5');
  await timed.locator('#review-list button').nth(14).click();
  assert.equal(await timed.innerText('#review-move-time'), '消費時間 41秒');
  await timed.click('#review-play');
  assert.equal(await timed.innerText('#review-caption-status'), '短縮中 · 指し手のみ');
  assert.equal(await timed.locator('#review-caption p').count(), 1);
  assert.doesNotMatch(await timed.innerText('#review-caption'), /横歩/);
  await timed.clock.runFor(3100);
  assert.equal(await timed.inputValue('#review-seek'), '15');
  assert.equal(await timed.innerText('#review-clock'), '読み上げ後に着手');
  assert.equal(await timed.evaluate(() => window.cancellations), 0);
  await timed.evaluate(() => window.finishMove());
  await timed
    .locator('#review-caption')
    .getByText(/16手目/)
    .waitFor();
  assert.doesNotMatch(await timed.innerText('#review-caption'), /おっと、指しました/);
  assert.equal(await timed.innerText('#review-move-time'), '消費時間 2秒');
  await timed.click('#review-play');
  assert.equal(await timed.inputValue('#review-seek'), '16');
  await timed.clock.runFor(3000);
  assert.match(await timed.innerText('#review-clock'), /一時停止/);
  assert.equal(await timed.inputValue('#review-seek'), '16');
  const spoken = await timed.evaluate(() => window.spoken);
  assert.match(spoken[0], /15手目/);
  assert.ok(spoken.every((line) => !line.includes('目の前に一枚')));
  await timed.click('#review-play');
  await timed.clock.runFor(74_000);
  assert.equal(await timed.inputValue('#review-seek'), '16');
  await timed.clock.runFor(3500);
  assert.equal(await timed.inputValue('#review-seek'), '17');

  await timed.click('#review-close');
  assert.equal(await timed.getAttribute('#tab-review', 'aria-selected'), 'true');
  await timed.fill(
    '#kif-input',
    '手合割：平手\n手数----指手---------消費時間--\n1 ７六歩(77) ( 0:03/00:00:03)\n2 ３四歩(33) ( 0:00/00:00:00)\n',
  );
  await timed.click('#parse-kif-btn');
  await timed.uncheck('#review-voice');
  assert.equal(await timed.inputValue('#review-seek'), '0');
  await timed.click('#review-play');
  assert.match(await timed.innerText('#review-clock'), /0:03/);
  await timed.clock.runFor(2950);
  assert.equal(await timed.inputValue('#review-seek'), '0');
  await timed.clock.runFor(100);
  assert.equal(await timed.inputValue('#review-seek'), '2');
  assert.equal(await timed.innerText('#review-move-time'), '消費時間 0秒');
  // Even a recorded zero-second reply allows a complete move announcement.
  await timed.click('#review-start');
  await timed.evaluate(() => {
    window.spoken = [];
    window.cancellations = 0;
  });
  await timed.check('#review-voice');
  await timed.click('#review-play');
  await timed.clock.runFor(4000);
  assert.equal(await timed.inputValue('#review-seek'), '1');
  assert.match(await timed.evaluate(() => window.spoken[0]), /1手目/);
  assert.equal(await timed.evaluate(() => window.cancellations), 0);
  await timed.evaluate(() => window.finishMove());
  assert.equal(await timed.inputValue('#review-seek'), '2');
  await timed.setViewportSize({ width: 360, height: 780 });
  assert.ok(await timed.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  await timed.close();
  console.log('PASS Chrome Model Hub E2E:', counters);
} finally {
  await browser.close();
  appServer.close();
  engineOnlyServer.close();
  fullModelServer.close();
}

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { decodeCard, extractTokenFromPng, STARTPOS_SFEN } from '../dist/embed.min.js';
import { createModelServer } from './model-server.mjs';
import { serve } from './serve.mjs';

const server = serve(0);
const calls = [[], []];
const models = calls.map((records, i) =>
  createModelServer({
    port: 0,
    models: [
      { id: 'alpha', name: 'Alpha' + i, capabilities: ['engine'] },
      { id: 'beta', name: 'Beta' + i, capabilities: ['engine'] },
      { id: 'mock', name: 'Test commentary', capabilities: ['commentary'] },
    ],
    analyze: async ({ model, usi }) => {
      records.push(model);
      await new Promise((r) => setTimeout(r, 70));
      return { score: i ? 333 : model === 'alpha' ? 111 : 222, loss: 0, best: usi, pv: [usi] };
    },
    deepSearch: async ({ usi }, emit) =>
      emit({ depth: 5, nodes: 1000, elapsed: 58, score: 113, best: usi, pv: [usi] }),
    commentary: ({ ply }) => ({
      lines: [{ role: 'commentator', text: 'テスト実況' + ply + '手目です。' }],
    }),
  }),
);
await Promise.all([server, ...models].map((s) => once(s, 'listening')));
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const url = 'http://127.0.0.1:' + server.address().port + '/';
const errors = [];
const dir = 'test-results/regression';
await mkdir(dir, { recursive: true });
let page;
const l = (s) => page.locator(s),
  click = (s) => l(s).click(),
  txt = (s) => l(s).innerText(),
  value = (s) => l(s).inputValue(),
  vis = (s) => l(s).isVisible(),
  sel = (s, v) => l(s).selectOption(v);
const button = (name) => page.getByRole('button', { name, exact: true });
const move = async (from, to, root = '') => {
  for (const cell of [from, to]) await click(root + ' .sq[aria-label="' + cell + '"]');
};
const view = async (width, height) => {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(180);
};
const shot = async (name) => {
  await page.waitForTimeout(200);
  await page.screenshot({ path: dir + '/' + name + '.png' });
};
const fresh = async () => {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await l('.sq').first().waitFor();
};
const load = async (text) => {
  await l('#kif-input').fill(text);
  await click('#parse-kif-btn');
};
const download = async (fn) => {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), fn()]);
  return readFile(await file.path());
};
const record = 'position startpos moves 7g7f 3c3d 8h2b+ 3a2b';
const ready = () =>
  page.waitForFunction(() => document.querySelector('#share-url-input').value.includes('#c='));
const card = () => l('#main-card-player').evaluate((el) => el.cardData);
const visibleInViewport = async (s) => {
  const box = await l(s).boundingBox();
  assert.ok(
    box && box.y >= -1 && box.y + box.height <= page.viewportSize().height + 1,
    s + ' ' + JSON.stringify(box),
  );
};
try {
  await fresh();
  await click('#tab-card');
  await click('#edit-details summary');
  const initial = await card();
  await l('#card-title-input').fill('題名だけ変更');
  assert.deepEqual(await card(), { ...initial, title: '題名だけ変更' });
  await click('#toggle-lang-btn');
  assert.match(await txt('#toggle-lang-btn'), /Card/);
  await click('#toggle-lang-btn');
  await load(record);
  await click('#review-end');
  await click('#tab-card');
  assert.equal((await card()).ply, 4);
  await click('#edit-details summary');
  await l('#card-note-input').fill('A局だけの検証メモ');
  await l('#ply-slider').press('Home');
  assert.equal((await card()).title, '1手目の次の一手');
  assert.equal((await card()).note, undefined);
  await l('#ply-slider').press('End');
  assert.equal((await card()).note, 'A局だけの検証メモ');
  await load('position startpos moves 2g2f 8c8d');
  await click('#review-close');
  for (const field of [
    '#share-url-input',
    '#embed-code-input',
    '#card-note-input',
    '#card-title-input',
  ])
    assert.equal(await value(field), '');
  assert.ok(!(await vis('.share-grid')) && (await l('#copy-url-btn').isDisabled()));
  await click('#review-open');
  assert.equal(await l('#tab-review').getAttribute('aria-selected'), 'true');
  await click('#review-exit');
  await ready();
  const decoded = await decodeCard((await value('#share-url-input')).split('#c=')[1]);
  await click('#image-preview summary');
  await l('#image-preview canvas').waitFor();
  await click('#image-preview summary');
  const png = await download(() => click('#download-png-btn'));
  assert.deepEqual(await decodeCard(extractTokenFromPng(png)), decoded);
  assert.equal(decoded.note, undefined);
  assert.equal(decoded.actual[0], '2g2f');
  await l('#public-link').check();
  await ready();
  assert.match(
    await value('#share-url-input'),
    /^https:\/\/sakunokyumei.github.io\/ShogiCast\/#c=/,
  );
  console.log('PASS 01 07 08 13 14 19 36', decoded.actual);
  await click('#review-open');
  await click('#review-close');
  for (const bad of [
    'position startpos moves 7g7f 3c3d typo 2g2f',
    '手数----指手---------消費時間--\n1 ７六歩(77)\n2 エラー',
  ]) {
    await load(bad);
    assert.equal(await value('#kif-input'), bad);
    assert.match(await txt('#import-error'), /手目/);
    await click('#import-error button');
    assert.equal(await l('#review-list button').count(), bad.startsWith('position') ? 2 : 1);
    await click('#review-close');
  }
  await load(STARTPOS_SFEN.replace(/1$/, '45'));
  assert.ok(
    !(await vis('#review-open')) && !(await vis('.share-grid')) && !(await vis('#ply-slider')),
  );
  assert.equal(await value('#actual-move-select'), '');
  await sel('#actual-move-select', '7g7f');
  assert.equal((await card()).ply, 45);
  assert.equal((await card()).actual[0], '7g7f');
  console.log('PASS 05 06 11 38');
  await fresh();
  assert.ok(await l('#play-resign').isDisabled());
  await click('.sq[aria-label="7七"]');
  assert.match(await l('.sq[aria-label="7七"]').ariaSnapshot(), /先手 歩 選択中/);
  assert.match(await l('.sq[aria-label="7六"]').ariaSnapshot(), /移動可能/);
  await page.keyboard.press('Escape');
  assert.equal(await l('[data-legal]').count(), 0);
  await sel('#play-level', 'entry');
  await move('7七', '7六');
  await l('.play-move-item').nth(1).waitFor();
  assert.equal(
    await l('#main-card-player').evaluate((el) =>
      el.shadowRoot.activeElement?.getAttribute('aria-label'),
    ),
    '7六',
  );
  await click('#play-settings summary');
  page.once('dialog', (d) => d.accept());
  await sel('#play-side', 'white');
  await l('.play-move-item').first().waitFor();
  assert.ok(await l('#play-undo').isDisabled());
  await click('#play-settings summary');
  page.once('dialog', (d) => d.dismiss());
  await sel('#play-side', 'black');
  assert.equal(await value('#play-side'), 'white');
  page.once('dialog', (d) => d.dismiss());
  await click('#play-new');
  assert.equal(await l('.play-move-item').count(), 1);
  await l('#play-remember').check();
  await page.reload();
  await click('#play-restore');
  assert.equal(await l('.play-move-item').count(), 1);
  assert.equal(await value('#play-side'), 'white');
  await l('#play-remember').uncheck();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('shogicast.play.v1')), null);
  await click('#play-resign');
  await click('#play-review');
  assert.match(await txt('#review-caption'), /後手の投了で、先手の勝ちです。$/);
  console.log('PASS 09 20 21 22 25 30');
  await fresh();
  for (const [w, h] of [
    [320, 568],
    [667, 375],
    [844, 390],
    [375, 667],
  ]) {
    await view(w, h);
    await shot('play-' + w);
    await visibleInViewport('#main-card-player');
    await visibleInViewport('#play-status');
    await visibleInViewport('#play-undo');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await click('#tab-review');
  await visibleInViewport('#kif-input');
  await shot('import');
  await l('#load-sample-kif-btn').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'open-record');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Enter'),
  ]);
  await chooser.setFiles({ name: 'game.usi', mimeType: 'text/plain', buffer: Buffer.from(record) });
  await l('#review-caption').waitFor();
  await shot('review');
  await visibleInViewport('#review-caption');
  await visibleInViewport('.board-grid');
  await l('#review-voice').uncheck();
  await click('#review-studio');
  await button('次の一手').click();
  await move('2七', '2六', '#story');
  await shot('quiz');
  await visibleInViewport('#story .answer');
  await visibleInViewport('#story shogi-cast');
  await visibleInViewport('#story-content > button:first-of-type');
  await button('分岐対局').click();
  await move('7七', '7六', '#story');
  const branch = await txt('#story .answer');
  assert.match(branch, /分岐.*☖/);
  await button('駒物語').click();
  await button('分岐対局').click();
  assert.equal(await txt('#story .answer'), branch);
  await l('#story').getByText('待った', { exact: true }).click();
  assert.doesNotMatch(await txt('#story .answer'), /分岐/);
  await button('棋風').click();
  const files = l('#story input[type=file]');
  const input = (text) => ({
    name: 'extra.usi',
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  await files.setInputFiles(input('position startpos moves 7g7f'));
  await page.getByText(/2局 ・ 先手/).waitFor();
  await files.setInputFiles(input('position startpos moves 2g2f'));
  await page.getByText(/3局 ・ 先手/).waitFor();
  await files.setInputFiles(input('no moves'));
  await page.getByText(/追加分は変更/).waitFor();
  assert.ok(await button('診断画像を保存').isDisabled());
  await button('直前の一覧で再集計').click();
  assert.match(await txt('#story-status'), /3局/);
  console.log('PASS 12 15 16 17 18 29 31 32');
  await button('新聞・映像').click();
  const puzzle = await download(() => button('出題用PNGを保存（答えを隠す）').click());
  assert.equal((await decodeCard(extractTokenFromPng(puzzle))).actual[0], '7g7f');
  await click('#story details summary');
  await l('#story canvas').waitFor();
  await button('縦型ショート').click();
  await button('録画を中止').click();
  await page.getByText('録画を中止しました。', { exact: true }).waitFor();
  assert.ok((await download(() => button('縦型ショート').click())).length > 1024);
  assert.ok((await download(() => button('ダイジェスト映像').click())).length > 1024);
  await page.keyboard.press('Escape');
  await view(1280, 900);
  await click('#review-close');
  await click('#load-sample-kif-btn');
  assert.equal(await l('#review-voice').isChecked(), false);
  await click('#review-zoom');
  await l('#review-chart').press('ArrowRight');
  assert.equal(await value('#review-seek'), '2');
  await sel('#review-budget', '1000');
  await click('#review-deep-all');
  await click('#tab-play');
  assert.equal(await txt('#review-deep-info'), '');
  await click('#tab-review');
  await click('#review-open');
  assert.ok(!(await vis('#review-deep-stop')));
  await page.getByText('実況・表示の設定', { exact: true }).click();
  await sel('#review-cap', '3000');
  await l('#review-list button').nth(13).click();
  await click('#review-play');
  assert.match(await txt('#review-clock'), /0:0[1-3]/);
  await click('#review-skip');
  assert.equal(await value('#review-seek'), '15');
  await click('#review-play');
  await shot('review-desktop');
  console.log('PASS 10 26 33 35 39 40 41');
  await click('#review-close');
  await l('#practice-game').selectOption({ index: 2 });
  await click('#load-sample-kif-btn');
  await page.getByText('AI解析 95 / 95', { exact: true }).waitFor({ timeout: 30000 });
  const ply = async (n) => {
    await l('#review-list button')
      .nth(n - 1)
      .click();
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  await ply(59);
  const overlay = l('#main-card-player .guide-arrows');
  assert.match(await txt('#review-caption'), /３一角と間に/);
  assert.match(await txt('#review-evidence'), /合駒/);
  const path = overlay.locator('path').first();
  const originalPath = await path.getAttribute('d');
  await shot('guide-check');
  for (const [role, expected] of [
    ['study', /合法手は☖３一角/],
    ['hot', /竜を作って王手/],
    ['class', /合駒といいます/],
  ]) {
    await sel('#review-style', role);
    assert.match(await txt('#review-caption'), expected);
    assert.equal(await value('#review-seek'), '59');
    assert.equal(await path.getAttribute('d'), originalPath);
  }
  await shot('roles-class');
  const lesson = await download(() => click('#review-save'));
  assert.match(lesson.toString(), /合駒といいます/);
  await sel('#review-style', 'tv');
  await click('#review-before');
  assert.equal(await overlay.count(), 0);
  assert.equal(await value('#review-seek'), '59');
  await click('#review-before');
  assert.equal(await path.getAttribute('d'), originalPath);
  await click('#review-guide');
  assert.equal(await overlay.count(), 0);
  await click('#review-guide');
  if (!(await vis('#review-flip')))
    await page.getByText('実況・表示の設定', { exact: true }).click();
  await l('#review-flip').check();
  assert.notEqual(await path.getAttribute('d'), originalPath);
  await l('#review-flip').uncheck();
  await ply(81);
  assert.match(await txt('#review-evidence'), /玉の移動先/);
  await sel('#review-pacing', 'brief');
  assert.equal(await l('#review-caption p').count(), 1);
  assert.ok(!(await vis('#review-scene')));
  await sel('#review-pacing', 'complete');
  await ply(95);
  assert.match(await txt('#review-caption'), /９四の桂馬が８二を支えて/);
  await shot('guide-mate');
  const recap = await download(() => click('#review-save-digest'));
  assert.match(recap.toString(), /見どころ（全95手）[\s\S]*経過　[\s\S]*詰み勝ち/);
  await click('#tab-play');
  assert.equal(await overlay.count(), 0);
  await sel('#play-commentary', 'brief');
  await sel('#play-opponent', 'pvp');
  await move('7七', '7六');
  await move('3三', '3四');
  assert.equal(await l('#play-caption p').count(), 1);
  const roleCalls = new Set();
  for (const role of ['tv', 'class', 'study', 'hot']) {
    await sel('#play-style', role);
    roleCalls.add(await l('#play-caption p').evaluate((p) => p.lastChild.textContent));
  }
  assert.equal(roleCalls.size, 4);
  await sel('#play-commentary', 'captions');
  await sel('#play-tone', 'calm');
  await click('#play-review');
  assert.equal(await value('#review-style'), 'hot');
  assert.equal(await value('#review-tone'), 'calm');
  console.log(
    'PASS four roles, same position, diagram, transcript, live switch and review handoff',
  );
  console.log(
    'PASS check, mate, guide toggle, before/after, flip, compact narration, highlights transcript',
  );

  await fresh();
  const connect = async (i) => {
    await click('#model-settings');
    await l('#model-endpoint').fill('http://127.0.0.1:' + models[i].address().port);
    await click('#model-connect');
    await page.waitForFunction(
      (i) => document.querySelector('#model-engine').textContent.includes('Alpha' + i),
      i,
    );
    await click('#model-close');
  };
  await connect(0);
  await click('#tab-review');
  await load('position startpos moves 7g7f 3c3d');
  await page.getByText('AI解析 (Alpha0) 2 / 2', { exact: true }).waitFor();
  await click('#review-deep');
  await page.getByText('深読み完了（Alpha0）', { exact: true }).waitFor();
  await l('#review-caption')
    .getByText(/テスト実況1/)
    .waitFor();
  const script = await download(() => click('#review-save'));
  assert.match(script.toString(), /Test commentary.*テスト実況1[\s\S]*内蔵補完/);
  await click('#review-close');
  await click('#model-settings');
  await sel('#model-engine', 'beta');
  await click('#model-close');
  await click('#review-open');
  await page.getByText('AI解析 (Beta0) 2 / 2', { exact: true }).waitFor();
  assert.equal(await txt('#review-depth'), '');
  assert.match(await txt('#review-score'), /222/);
  await click('#review-close');
  await click('#load-sample-kif-btn');
  await page.waitForTimeout(300);
  await click('#review-close');
  const atClose = calls[0].length;
  await page.waitForTimeout(300);
  await click('#model-settings');
  await click('#model-disconnect');
  const atDisconnect = calls[0].length;
  await click('#model-close');
  await page.waitForTimeout(1100);
  assert.equal(atDisconnect, calls[0].length);
  assert.equal(atClose, atDisconnect);
  console.log('PASS 02 03 27: at close, disconnect, +1s', atClose, atDisconnect, calls[0].length);
  await connect(0);
  await click('#review-open');
  await page.waitForTimeout(300);
  await connect(1);
  await page.getByText('AI解析 (Beta1) 36 / 36', { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(calls[1].length, 36);
  assert.equal(
    calls[1].every((m) => m === 'beta'),
    true,
  );
  assert.match(await txt('#review-score'), /333/);
  await click('#review-end');
  assert.match(await txt('#review-score'), /333/);
  console.log('PASS 04: complete analysis at new endpoint', calls[1].length);
  assert.deepEqual(errors, []);
  console.log('PASS Chrome regression suite', browser.version());
} finally {
  if (!page?.isClosed()) await shot('last');
  await browser.close();
  for (const s of [server, ...models]) s.close();
}

# Changelog

All notable changes to **ShogiCast** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.9.0] - 2026-12-30

### ShogiCast-Runner との接続
- 棋譜を開いたまま Runner を起動できます。初回の通信に失敗しても、接続画面を開いている間は再試行します。
- 接続後はタブに戻ったときと表示中の約15秒ごとにモデル一覧を確認します。Runner の再起動後は同じ接続先に復帰し、手動で切断すると自動再接続が止まります。
- 「Runner · 接続中」から設定画面を開けます。モデル一覧が変わらないときは再生や解析を中断しません。
- [ShogiCast-Runner v0.5.0](https://github.com/sakunokyumei/ShogiCast-Runner/releases/tag/v0.5.0) と合わせてご利用ください。

## [1.8.0] - 2026-12-26

**対局中の実況で、囲いの狙いや攻め筋、棋風を解説します。AIの応手は読み上げのペースに合わせられます。**

単体版 `shogi-cast.html` をダウンロードして開くと、すぐに試せます。「四間飛車と美濃囲い」の創作棋譜では、5・13・15・18手目に戦法、囲いの候補と完成、直近の指し方を解説します。

### Added

- 対局と一局解説の内蔵実況で、囲いの候補と完成、戦法と攻め筋、先後別の直近の棋風を解説します。手順を戻した場合や試し指しにも対応します。
- 対局中のヒント、最大5手の読み筋の盤上確認、実際に指した手との比較、解説図、過去の局面からの試し指しに対応しました。
- 先後の強さを選べるAI観戦と4つの練習局面を追加しました。内蔵CPUの思考時間に「時間上限なし」を追加し、探索中に「今すぐ指す」で着手できます。
- 対局をKIFで保存し、平手の棋譜や検討中の読み筋から対局を始められます。対局中の実況も一手ずつ聴き直せます。
- 音声を使う対局で「実況に合わせる」「早指し・指し手のみ」「待たずに全文」を選べます。AIは実況中に考え、実況待ちの間も「今すぐ指す」で応手できます。

### Changed

- 盤面、駒台、対局設定、実況欄と棋譜の配置を更新しました。大盤解説で両王手の名称と受け方を伝えます。
- 音声をオンにした場合の標準設定は「実況に合わせる」です。従来の応手タイミングを使うには「待たずに全文」を選んでください。初期設定の字幕のみの対局は従来どおりです。

### Fixed

- 入門と簡易評価でも、一手詰めを駒取りより優先します。
- 相掛かりの判定で先後の角道の歩を確かめる位置を修正しました。角交換後に飛車を振る手も戦型に反映します。
- 早指しで局面が進んでも再生中の台詞を最後まで流します。中継テンポでは、静かな序盤を除き、消費時間が0秒でも指し手を読み上げます。

## [1.7.0] - 2026-12-26

**対局中の実況を最後まで聞けるようにし、CPUの強さと思考時間を個別に設定できるようにしました。**

### Added

- 「対局する」で内蔵CPUの強さを入門・初級・中級・上級から選べます。対局の途中でも変更できます。
- 思考時間は「局面に応じて」または最大0.5秒・3秒・10秒・30秒から選べます。自動設定では王手や駒の取り合いに時間を多く配分します。探索の深さが上限に達した場合や応手が1通りの場合は早めに指します。
- 「実況をスキップ」で再生中の音声と待機中の実況をまとめて止められます。

### Fixed

- 次の着手で読み上げが途切れる問題を修正しました。音声は着手順に再生し、字幕は最新の手を表示します。
- CPUの探索が応答しない場合は、完了済みの探索結果や簡易評価を使って対局を続けます。

## [1.6.0] - 2026-12-25

**4つの実況解説と音声体験の刷新**

「実況の声」を開き、同じ局面を4番組の声で聴き比べられます。端末によって利用できる声や読み方は異なります。音声モデルや録音は同梱していません。

### Added

- 番組ごとの端末音声の配役、速度・高さ・音量、駒音と間の調整、一人解説と掛け合いの選択。横歩取りの35手目を試聴できます。
- 将棋教室で回答前に考える時間を設定できます。音声設定はブラウザ内に保存し、番組ごとに初期化できます。
- バージョンとビルド番号を表示し、新版の準備ができたときに手動で更新できるようにしました。

### Changed

- 大盤解説は具体的な狙いと危険、控室検討は本譜と別案の区別、熱血実況は攻防の強弱、将棋教室は復習と局面ごとの理由を重視しました。
- SDK の `ShogiBroadcastAudio.ready()` で音声の準備を待てます。端末音声のエラーイベントは従来どおり次の台詞へ進みます。`audio.rejectOnSpeechError = true` を指定すると、読み上げを中断し、`speakDialogue()` の Promise を拒否します。

### Fixed

- 成香・成桂・成銀の名称と成る着手を読み分け、動詞や盤上の地点の発音を調整しました。
- 初手の無音と、消費時間のない王手で唯一の受けを説明する前に次の手へ進む問題を修正しました。記録時間による短縮時には字幕も合わせます。
- 日本語音声の準備中と未搭載を区別し、合成に失敗したときは一局解説を止めて再試行を案内します。

## [1.5.0] - 2026-12-25

### Added

- 一局解説と対局中の内蔵実況で、解説役ごとに着眼点を変更しました。大盤解説は対局の流れ、控室検討は候補手と応手、熱血実況は連続王手などの攻防、将棋教室は手筋の問いと答えを中心に伝えます。
- 要点実況と台本にも解説役の違いを反映しました。対局から振り返りに移るときは、解説役と口調を引き継ぎます。
- 実況の解説図と着手前後の比較。王手の応手、両取り、駒の支えや開いた筋を、局面から判定して示します。
- 対局・一局解説の要点実況、途中経過を補った見どころ再生と台本保存。短い持ち時間に合わせて読み上げを調整します。

### Fixed

- 棋譜・局面ごとにカードと共有データを分離。途中で読めない棋譜では入力を残し、読めた範囲を選んで開けるようにしました。
- 解説を離れたときや接続先の変更時に解析を停止。接続先とエンジンに合わせて再解析し、台本では表示済みの外部実況と内蔵の補完を区別します。
- 対局をやり直す際の確認と任意の一時保存、スマートフォンの盤と字幕、キーボード操作、角交換・王手・終局の説明を改善しました。
- 棋風の集計対象と分岐手順を管理でき、出題用画像や動画のプレビュー、録画の中止、長考のスキップに対応しました。

## [1.4.0] - 2026-12-25

### Added

- 「一局を深掘り」に、駒の履歴を参照する実況、参加型の見どころ再生、分岐対局、AI比較、棋風集計、新聞・映像出力と創作TVを追加しました。評価の内訳やAI同士の創作棋譜生成は、新しい ShogiCast-Runner と接続して利用できます。
- 一局解説では、候補手を盤面で検証し、受けの意味や駒の取り合い、角道など、確認できた理由を実況や外部実況モデルに伝えます。

### Changed

- 実況の口調をスタイルごとに変え、落ち着いた局面で評価値の変化を伝える掛け合いを加えました。
- 対局中の字幕は標準で盤の横に表示し、狭い画面では盤の直下に表示します。対局設定とカード編集は必要なときに開けます。
- 開発用の TypeScript、Vitest、Playwright と、CI・配布で使う GitHub Actions を更新しました。

### Fixed

- AIの応手で自分の指し手の読み上げが中断される問題と、実際に指した手に仮の評価値が表示される問題を修正しました。
- ライブ実況で開き王手と両王手の説明を保持し、短い棋譜の静かな初手を勝負所から除外しました。

## [1.3.1] - 2026-12-17

### Added

- 一局解説と対局中の実況に、実際の攻守の入れ替わりや、直前の読み筋との違いを拾う掛け合いを追加しました。

### Fixed

- 対局と一局解説では、表示領域の高さに合わせて盤と両方の駒台を収めます。

## [1.3.0] - 2026-12-17

### Added

- 一局解説で、実際の手順から戦法や囲いを判定し、開き王手・両取り・応手候補の狙いを盤面に沿って説明します。
- 中継テンポでは、棋譜の消費時間に合わせて着手を再生します。時間が記録されていない手は局面に応じた間で進みます。
- 対局中の実況を字幕または音声で利用できます。次の着手があれば、その手の解説に切り替わります。

### Changed

- 一局解説を再生、実況設定、局面解析、棋譜の操作に整理し、次の着手までの残り時間を表示します。全手解説と見どころ再生も利用できます。
- 任意のローカル実況モデルに、棋譜の個人情報を除いた盤面の事実と直近の指し手を渡します。

## [1.2.1] - 2026-12-17

### Changed
- **非エンジニア向けローカル接続の導線改善（`src/app.ts` / `src/model-settings.ts` / `docs/index.html`）**：
  - `ShogiCast-Runner` 等から `?model-server=...` 付きで開いた際に、対象サーバーの思考／解説モデルを自動選択してわかりやすい完了トースト通知を表示するように変更（通常の `localStorage` 自動再接続時は静かなまま維持）。
  - モデル接続ダイアログの文言を専門用語なしの 2 ステップ案内に刷新し、`ShogiCast-Runner` のリリースリンクを追記。

## [1.2.0] - 2026-12-17

### Added
- **平手初期局面スタート＆普通に対局できる「対局モード」（`src/play-state.ts` / `src/play.ts` / `src/element.ts`）**：
  - 共有カード URL（`#c=` / `?c=`）以外の通常起動時は、練習問題の固定局面ではなく **平手の初期局面** からそのまま指せるように変更。
  - ヘッダー下に **「対局する / 棋譜を解説 / 練習問題・カード」** の 3 モード切替タブを追加（`docs/index.html`・`src/app.ts`）。
  - AI 対局（強さ 4 段階・先後選択）・接続中のローカル思考モデル（`shogicast/v1`）との対局・2 人交互の自由対局、待った・反転・投了・USI コピー・詰み／千日手（同一局面4回）判定を実装。
  - **「この対局を感想戦（一局解説）する」** ボタンから、今指した対局を 1 クリックでそのまま一局解説（形勢グラフ・AI 実況・ハイライト・カード切り出し）へ移行可能に。
- **テスト・SDK**：
  - 純粋対局状態マシン `src/play-state.ts` を `src/index.ts` から公開し、ユニットテスト `tests/play.test.ts` および `scripts/browser-test.mjs` / `scripts/model-browser-test.mjs` への実機テストを追加。

### Changed
- `startWorker()` を共有ヘルパー `src/worker-loader.ts` へ抽出し、一局解説と対局 AI で共通利用するよう整理（`docs/app.min.js`: 71.3 KiB / `dist/embed.min.js`: 63.8 KiB gzipped）。

## [1.1.0] - 2026-12-17

### Added
- **ShogiCast Model Protocol v1（`shogicast/v1` / [docs/PROTOCOL.md](./docs/PROTOCOL.md)）**：
  - UI（ShogiCast）とモデル実行側（別リポジトリの思考エンジン・ローカル LLM 解説・ローカル TTS 音声）を Ollama / LM Studio のように HTTP で分離接続できる標準プロトコルとクライアント（`src/model-protocol.ts`・`src/model-client.ts`）を追加。
  - 最小出力（`{ score, best, pv }`）から `tsshogi` を使って日本語棋譜表記（`bestText`・`bestReply`・`reply`・`candidateText`・`actualText`）や詰みフラグを自動補完する `normalizeEngineResult` / `normalizeDeepResult`、および NDJSON / SSE / JSON の深読みストリーミングと `AbortController` 中断に対応。
- **ローカルモデル接続 UI・UX（`docs/index.html` / `src/model-settings.ts` / `src/review.ts` / `src/voice-settings.ts` / `src/audio.ts`）**：
  - ヘッダーの「ローカルモデル」ダイアログ（Enter 接続、接続履歴プリセット最大 5 件、未提供カテゴリの無効化明示、ダイアログ内音声試聴、「実況の声」との相互遷移・選択同期、環境別のエラー案内、`?model-server=` 接続パラメータ）を追加。
  - 一局解説（`#review`）内にクリック即切替のモデルバー（`#review-model-bar`）と外部解説生成ステータスバッジ（`#review-caption-status`）を追加し、ローカル思考・解説モデルを切り替えながら即座に評価・掛け合いを更新可能に。
- **リファレンスモデルハブ＆ランチャー（`scripts/model-server.mjs` / `ModelServer.cmd`）**：
  - `npm run model:server` および Windows 用ワンクリック起動スクリプト `ModelServer.cmd`（`dist/embed.min.js` 不在時は `docs/embed.min.js` へ自動フォールバックしビルド不要で起動）を追加。`--ollama-model` で Ollama 解説連携、`--natural` で Supertonic 3 音声合成を提供。
- **テスト・CI（`tests/model-protocol.test.ts` / `scripts/model-browser-test.mjs`）**：
  - プロトコル契約・Host/Origin/CORS/PNA 検証・履歴管理のユニット/結合テストと、複数ローカルサーバー連携・UI 操作・モバイル表示を含む Chrome 実機 E2E テスト `npm run test:model-browser` を追加し GitHub Actions へ組み込み。

### Changed
- **Web Worker 静的分離によるバンドル容量改善（`scripts/build.mjs` / `src/review.ts` / `src/moves.ts` / `scripts/sw.template.js`）**：
  - Web/PWA 版は解析ワーカーを `docs/review-worker.js`（13.9 KiB gzipped）へ分離して Service Worker キャッシュに乗せつつ、単体 HTML `shogi-cast.html` は `window.__SC_WORKER__` インライン埋め込みで従来どおりオフライン単体動作を維持（`docs/app.min.js` 68.9 KiB / `dist/embed.min.js` 63.2 KiB gzipped）。
  - `src/sanitizer.ts` の lint warning 1 件を解消し、`biome check` の警告 0 を達成。

### Security
- ループバック限定（`http://127.0.0.1` / `localhost` / `[::1]`、認証情報なし）接続の強制、`Host` ヘッダー厳格検証、許可 `Origin` リスト + CORS / Private Network Access（`Access-Control-Allow-Private-Network: true`、`Origin: null` 既定拒否）、64 KiB リクエスト上限、`Ollama` 接続先のループバック検証を実装し [SECURITY.md](./SECURITY.md) を更新。

## [1.0.2] - 2026-12-16

### Fixed
- **将棋かな変換の抜け漏れ修正（`src/pronunciation.ts`）**：`銀左成` などの方向修飾語に続く単独 `成`（`なり`）が未変換のまま残る不具合を修正。
- **音声読み上げの接続耐性・初期取得安定化（`src/audio.ts`）**：
  - ローカル音声（Supertonic 3 / VOICEVOX）の合成・デコード失敗時に `AbortSignal` 対応の 150ms 待機を挟んで 1 回自動リトライ（再生停止タイマーと非干渉）するよう改善。
  - OS 内蔵音声の初回ロード時に `voiceschanged` を最大 400ms 待機し、無音・話者揺らぎを防止。
- **NaturalVoice（Supertonic 3）の品質安定化（`scripts/natural/engine.mjs`）**：FNV-1a + Mulberry32 による決定論的乱数生成（`Math.log(0)` ガード付き）へ移行し、同一台詞・話者での声質・滑舌のばらつきを解消。

### Changed
- **将棋解説用語・抑揚整形の拡充（`src/pronunciation.ts` / `src/voicevox.ts` / `src/audio.ts`）**：
  - `角交換`・`王手飛車`・`持ち駒`・`金矢倉`・`舟囲い`・`端歩`・`詰み筋`・`〇筋`・文脈付き駒名かな変換を追加。
  - 共通抑揚整形 `smoothSpokenProsody` を導入し、座標・`どう`・駒名間のぶつ切り読点を結合して OS 音声・Kokoro・VOICEVOX へ適用（`N手目` 最適化は `voicevox.ts` / `scripts/natural/engine.mjs` 側へ分離し、`speechText` の表記互換性を維持）。
- **ビルドサイズ最適化（`src/pronunciation.ts` / `scripts/build.mjs` / `src/review.ts`）**：辞書・正規表現のテーブル圧縮に加え、esbuild の `charset: 'utf8'` 出力と `COMPONENT_STYLES` CSS ミニファイを導入（`dist/embed.min.js`: 168.0 KiB raw / **59.9 KiB gzipped**、`docs/app.min.js`: 226.1 KiB raw / **79.6 KiB gzipped**）。

### Tests
- `tests/pronunciation.test.ts` を追加（`成` 変換・将棋用語・`〇筋`・`smoothSpokenProsody`・`voiceText` を検証、全 7 ファイル 39 テスト通過）。

## [1.0.1] - 2026-12-16

### Performance
- **探索バッファのモジュール再利用化＆世代管理置換表（`src/deep-search.ts`）**
  - `deepSearch()` 呼び出しごとの約 2.5 MB の TypedArray 確保・ゼロ初期化を廃止し、モジュールスコープで再利用するように変更。
  - 置換表クリアを `searchGen` カウンタのインクリメント（255 回に 1 回のみ `ttFlag.fill(0)`）へ置き換え、短時間連続解析の起動オーバーヘッドを解消。
- **先後分離・10 KB 履歴テーブル＆512 スロット Countermove（`src/search-board.ts` / `src/deep-search.ts`）**
  - `SearchBoard.pieceType(m)` を追加し、`history` を 512 KB `Int32Array` から先後別 `[side][pieceType][to]` の 10 KB `Int16Array`（メモリ 98% 削減・駒打ち衝突解消）、`counterMove` を手番別 512 スロットへ整理。
- **実測ベンチマーク・サイズ**
  - 短時間連続探索（40 ms × 20 局面合計）：探索ノード数 **192,554 → 259,748（+34.9%）**、平均到達深さ **4.75 → 4.95 手**。
  - v1.0.0 との 10 番勝負（100 ms/手・先後入替）：**6 勝 3 敗 1 分**（反則 0）。
  - Chrome 実機 E2E 深読み：0.98 秒で **深さ 10 手・795,403 局面**到達。
  - バンドルサイズ（gzip 上限 80.0 KiB）：`dist/embed.min.js` **60.4 KiB** / `docs/app.min.js` **79.7 KiB**。

### Tests
- `tests/deep.test.ts` に連続 `deepSearch()` 呼び出し間の置換表世代分離テストを追加。

## [1.0.0] - 2026-12-16

### Added
- **一局まるごと将棋解説＆二人のAI実況スタジオ**
  - KIF / KI2 / CSA / JKF / USI / SFEN 棋譜（UTF-8 / Shift_JIS 自動判別、最大 8 MiB）の読み込みと全手解説生成に対応。
  - 大盤解説・控室検討・熱血実況・将棋教室の 4 スタイル、3 種類の口調（笑いあり・辛口・落ち着き）による掛け合い字幕・音声再生、形勢推移グラフ、見どころ再生、全手実況台本（UTF-8 TXT）保存を実装。
- **次の一手カード Web Component・SDK・CLI・オフライン配布**
  - `<shogi-cast>` Web Component（`sc-move` / `sc-persona` / `sc-open-creator` / `sc-error` イベント、`--sc-*` CSS 変数）、ESM SDK（`shogi-cast` / `shogi-cast/embed`）、バッチ解析 CLI `shogi-cast` を提供。
  - ゼロバックエンドで動作する PWA 静的サイト（`docs/` + Service Worker）、オフライン単体 HTML（`shogi-cast.html`）、決定論的ソース ZIP（`shogi-cast-source.zip`）および `SHA256SUMS` を整備。
- **共有・メディア書き出し**
  - サーバーログへ局面を残さない `#c=` フラグメント URL 圧縮共有（`?c=` フォールバック対応）。
  - 1080×1080 盤面画像にトークンを埋め込む Cartridge PNG（`shogi-cast` `tEXt` チャンク書き込み／旧 `shogi-next-move` チャンク読み込み互換）。
  - Canvas + MediaRecorder + Web Audio 駒音によるクライアント完結の 4 秒ティーザー動画書き出し。
- **音声エンジン連携**
  - OS 内蔵 TTS、Web Audio 手続き的駒音、オンデマンドローカル音声（Windows 用 `NaturalVoice.cmd` / `npm run studio:natural` による Supertonic 3 ONNX、`VOICEVOX.cmd` / `npm run studio:voicevox` による VOICEVOX 接続、実験機能 Kokoro-82M）に対応。
- **アクセシビリティ＆多言語**
  - キーボード盤面操作（`Tab` / 矢印キー / `Enter`・`Space`）、動きの軽減、英語カード表示切替・駒補助表記（`intl-pieces`）、英語ドキュメント [README.en.md](./README.en.md) を整備。
- **開発・品質保証基盤**
  - Vitest 単体テスト（35 テスト）、Playwright Chrome E2E（盤面・深読み・PNG 復元・動画・オフライン SW）、npm 消費者 `NodeNext` / CLI テスト、Biome Linter/Formatter、80 KiB gzip バジェット自動検査（`npm run size` 内訳分析付き）、GitHub Actions CI / Pages デプロイ / タグ連動リリース自動化を構築。

### Performance
- **深読み探索エンジン（`src/search-board.ts` / `src/deep-search.ts`）を刷新**
  - 64-bit（32bit×2）Zobrist ハッシュの `make`/`undo` O(1) 差分更新と 131,072 エントリ固定長 TypedArray 置換表（詰み距離 ply 正規化＋世代・深さ優先置換）を導入。
  - 事前確保バッファによるゼロアロケーション指し手生成、Triangular PV テーブル、遅延選択ソートにより探索中のヒープ確保を排除。
  - PVS、Null Move Pruning（NMP）、Reverse Futility Pruning（RFP）、Futility Pruning、静止探索 Delta Pruning、Mate Distance Pruning、IIR、LMR、王手延長、2 スロットキラー手・Countermove・History Malus、本譜手 Aspiration Window を導入。
  - 数式展開 Piece-Square Table の O(1) 差分更新、持ち駒柔軟性ボーナス、玉周辺 5×5 リング走査による安全度・寄せ評価を追加。
- **実測ベンチマーク**
  - 固定深さ 5（5 局面合計）：15,808 ms（2,314,020 ノード）→ **1,301 ms（426,884 ノード）**（約 12.1 倍高速化・ノード 81.6% 削減、5 手詰め局面は 945 ms → 4 ms）。
  - 固定 300 ms 予算（5 局面平均到達深さ）：3.40 手 → **8.20 手**。
  - 旧版との 6 番勝負（80 ms/手・先後入替）：**新エンジン 6 勝 0 敗 0 分**（反則 0）。
  - Chrome 実機 E2E 深読み：0.57 秒で **深さ 9 手・404,150 局面**到達（従来は 0.45 秒で深さ 6 手・64,231 局面）。
  - バンドルサイズ（gzip 上限 80.0 KiB）：`dist/embed.min.js` **60.4 KiB** / `docs/app.min.js` **79.6 KiB**。

### Security & Privacy
- 棋譜解析時の Privacy-by-Design 匿名化を徹底（対局者名・棋戦名・日時・場所・コメントをパース時に即時破棄）。
- ローカル TTS サーバーの `127.0.0.1` 限定・Host/Origin 厳密検証・入力サイズ/同時実行制限、Supertonic 3 のコミットハッシュ固定＋SHA-256 検証、Kokoro-82M の Hugging Face リビジョン固定を実装。`npm audit --audit-level=high` 脆弱性 0 件。

### Fixed
- RFP / NMP での被詰み見落とし防止（`Math.abs(beta) < MATE_THRESHOLD`）、静止探索 Delta Pruning の詰みガード（`alpha < MATE_THRESHOLD`）、Futility 枝刈り後の fail-soft PVS 再探索漏れ・置換表汚染防止、擬似合法手バッファ上限の 600 → 768 拡張を実施。
- Linux（Node 22）の `npm ci` 整合のため `esbuild` を `^0.28.2` へ更新し、手動 `workflow_dispatch` 実行時も GitHub Pages デプロイが動作するよう修正。

[Unreleased]: https://github.com/sakunokyumei/ShogiCast/compare/v1.9.0...HEAD
[1.9.0]: https://github.com/sakunokyumei/ShogiCast/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/sakunokyumei/ShogiCast/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/sakunokyumei/ShogiCast/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/sakunokyumei/ShogiCast/compare/v1.5.0...v1.6.0
[1.0.2]: https://github.com/sakunokyumei/ShogiCast/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/sakunokyumei/ShogiCast/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/sakunokyumei/ShogiCast/releases/tag/v1.0.0

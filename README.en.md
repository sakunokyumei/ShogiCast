# ShogiCast

**Try the Live Web App**: https://sakunokyumei.github.io/ShogiCast/

[Download standalone HTML](https://github.com/sakunokyumei/ShogiCast/releases/latest/download/shogi-cast.html) · [Source ZIP](https://github.com/sakunokyumei/ShogiCast/releases/latest/download/shogi-cast-source.zip) · [Release notes and checksums](https://github.com/sakunokyumei/ShogiCast/releases/latest)

[日本語](./README.md) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Code of Conduct](./CODE_OF_CONDUCT.md)

**ShogiCast** is a Shogi commentary studio, Next-Move Card creator, Web Component, and batch CLI. Load KIF, KI2, CSA, JKF, USI or SFEN game records for Japanese commentary, local search, highlights and interactive cards. Built-in game analysis runs locally. Optional voices and connected models may require separate downloads or access to a local service.

## Commentary styles

Switch roles at the current position in live play and game review. The broadcast follows the flow of play, the analysis room compares legal replies and alternatives, the live caster tracks exchanges and repeated checks, and the classroom explains rules through questions and answers. Brief mode keeps the role and uses a fixed tone. External commentary depends on the selected model.

## Choose Your Mode

| Goal | How to run |
| --- | --- |
| Play a full game or review a record | Open the [Live Web App](https://sakunokyumei.github.io/ShogiCast/) (starts on a standard Hirate board vs AI / Local Model / 2P with 1-click post-game review; offline standalone: [shogi-cast.html](./shogi-cast.html)) |
| Listen to local dual-speaker AI voices | Extract the source ZIP and run `NaturalVoice.cmd` / `VOICEVOX.cmd` (Windows) or `npm run studio:natural` / `npm run studio:voicevox` (macOS / Linux / Windows) |
| Connect external engines / Ollama | Run `ModelServer.cmd` (Windows) or `npm run model:server` (or a custom `shogicast/v1` server) and connect via **ローカルモデル** ([Protocol Spec](./docs/PROTOCOL.md)) |
| Batch-analyse multiple game records | Use the CLI: `shogi-cast game1.kif game2.csa > commentary.txt` |
| Embed interactive cards in your site | Use `<shogi-cast>` Web Component or the ESM SDK |

## Play, watch and study

Open the standalone HTML to start a standard game or choose a practice position under 局面を選んで練習. Choose AI観戦 in the opponent menu to watch two built-in CPUs with independent levels. Play one move at a time or wait for each spoken turn to finish in continuous playback. 時間上限なし lets the built-in CPU search up to the selected depth without a time limit. 今すぐ指す uses the last completed result or a one-move fallback.

ヒント gives a clue before revealing a candidate. Preview up to five moves and return with 現在の盤. Select a move in the score sheet to revisit the position and compare the actual continuation with the hint. Try an alternative with ここから試す and return with 本譜に戻る. The optional tab save preserves the main game during a trial. Save the trial as KIF before leaving it if you want to keep it.

KIF保存 exports the entire active line as UTF-8 `.kifu` without personal details or invented times. To continue a game from a standard starting position, open its record in review and choose この局面から対局. This also works on a before-move diagram or the engine line currently shown.

## Reading the board

In game review, toggle 解説図 to show attacks, support and newly opened lines. During check, blue dashed outlines mark legal king destinations and green dashed outlines mark possible blocks. 着手前を見る pauses playback and shows the position before the move. Choose 要点実況（内蔵） for short built-in calls, or save a highlights transcript with summaries of skipped play.

## Features

- **Zero-Backend & Offline-First**: Runs entirely client-side with a single runtime dependency (`tsshogi`), Service Worker offline cache, and strict `<= 80 KiB` gzipped bundle budget.
- **Privacy by Design**: Strips player names, tournament titles, dates, venues, and private comments immediately upon parsing. Shared URLs use hash fragments (`#c=...`) by default so card data never hits server logs.
- **Cartridge PNG & Short Teaser Video**: Export a 1080×1080 board PNG with the compressed card token embedded in a PNG `tEXt` chunk (drop the PNG back into ShogiCast to restore and play), or record a 4-second looping teaser video client-side via Canvas + MediaRecorder.
- **Local Search Engine**: Fast 2-ply tactical/mate evaluation for full-game review plus an interactive deep-search worker (iterative deepening, PVS, quiescence search, transposition table).
- **Japanese Game Commentary** follows opening move sequences and recognizes rook setups, silver attacks, and castles from the board. It explains discovered attacks and engine reply ideas with concrete squares and pieces. Live captions are on by default. Choose one of four built-in CPU levels and an adaptive or fixed search budget during play. Scores use Black’s perspective and may differ with search depth.
- **Accessible & Internationalized Cards**: Keyboard board navigation (`Tab`, Arrow keys, `Enter`/`Space`), English card UI toggle, and optional international piece notation overlay.

## Commentary and voice settings

In live play and review, the app follows each side's plans from the standard starting position. Built-in commentary identifies likely castles as they develop, explains completed formations, and follows rook and silver attacks. At quiet moments the commentator uses counts from each player's last six to eight moves to describe their approach in this game. The app keeps no player profile across games. These are estimates from observed play. Tactical warnings take priority. Try moves 5, 13, 15 and 18 of the fourth practice game. The moves-only pace keeps the explanation in captions.

Open **実況の声** and choose one of four commentary styles. The preview uses move 35 of the original Side Pawn Capture sample. For local Japanese system voices you can select a voice, speed, pitch and volume for each speaker. Switch between a single narrator and a dialogue independently of tone. The classroom style can wait up to five seconds before answering.

The browser stores the selected voice names and preferences for each style in local storage. These preferences do not include the game or audio. Use **この番組を初期設定に戻す** to clear the selected style. Available voices and pronunciation depend on the device. Optional voice engines have their own settings and licenses.

With live narration on, the AI searches while you listen and plays its reply when the commentary finishes. You can move immediately. If you do, the voice finishes its current line and announces the next move, skipping any remaining explanation of the previous position. Choose **早指し・指し手のみ** for spoken moves and written explanations, or **待たずに全文** to let the AI play immediately and queue all commentary. **今すぐ指す** releases a pending reply while speech continues. **実況をスキップ** clears the speech queue.

Broadcast playback waits for speech to finish on untimed moves, even at fast playback speed. On timed moves, a line already playing finishes before the board advances. With less than 3.5 seconds left, even a zero-second reply allows a move announcement outside the quiet opening. Disable speech to follow recorded times exactly. Choose **全手解説** to hear every explanation. A synthesis error pauses the review. Use **この手だけ聴く** to retry.

## Web Component & SDK

When using `ShogiBroadcastAudio` directly, call `await audio.ready('ja')` to check voice availability. By default, a system speech error event advances to the next line, as in v1.5.0. To stop on these errors as the app does, set `audio.rejectOnSpeechError = true` and handle rejections from `speakDialogue()`. Calling `stopSpeech()` ends playback without an error.

```html
<script type="module" src="./embed.min.js"></script>
<shogi-cast lang="en" muted></shogi-cast>
```

Listen to `sc-move` (`detail: { usi, outcome }`), `sc-persona`, `sc-open-creator`, and `sc-error` events. Customize theme colors with `--sc-*` CSS custom properties.

```js
import { parseAndSanitizeGame, describeGame, analyse, transcript } from 'shogi-cast';

const game = parseAndSanitizeGame('position startpos moves 7g7f 3c3d');
const frames = describeGame(game);
const scores = frames.map((frame, i) => analyse(game.positions[i].sfen, frame.usi));
console.log(transcript(frames, scores, 'tv', 'live'));
```

## CLI Usage

Requires Node.js `>= 22.12.0`:

```sh
npm ci
npm run build
node scripts/cli.mjs a.kif b.ki2 > commentary.txt
node scripts/cli.mjs --digest --style class --tone calm --ms 250 game.csa
```

Options: `--style tv|study|hot|class`, `--tone live|calm|spicy`, `--digest` (highlights only), `--ms 0..10000` (per-move deep search budget).

## Local Model Hub (Ollama / External Repos)

ShogiCast separates the **UI / Broadcast interface** from interchangeable **local models** (search engines, local LLM commentary, TTS voices) over [ShogiCast Model Protocol v1](./docs/PROTOCOL.md). You can connect external repositories or the built-in reference hub directly from the topbar **ローカルモデル** button (including from the live HTTPS GitHub Pages app on Chrome / Edge):

```sh
npm run model:server                                  # Built-in reference engine
npm run model:server -- --ollama-model qwen2.5:7b    # Add local Ollama commentary
npm run model:server -- --natural                    # Add Supertonic 3 local TTS
```

On Windows, extracted ZIP releases can launch `ModelServer.cmd` directly with zero build step. Client and server both enforce strict loopback-only URLs (`127.0.0.1` / `localhost` / `[::1]`), `Host` validation, and explicit `Origin` allowlists.

The optional game restore feature uses sessionStorage in the current tab. Turn it off to clear the saved game. Puzzle PNGs hide the answer visually but still embed the solution. Shared card links include moves and notes.

## Development

```sh
npm ci
npm run check              # typecheck + lint + unit tests + build (<= 80 KiB) + npm package test
npm run test:browser       # Playwright E2E test (Chrome / Edge)
npm run test:model-browser # Playwright E2E test for Local Model Hub
npm run test:regression    # exercise imports, play, media, and model changes in Chrome
npm run release:local      # verify and package under releases/v<version>-<archive hash>/
npm run size               # inspect bundle size breakdown
npm run serve              # local preview at http://127.0.0.1:4173/
```

## License

[MIT](./LICENSE) · Board & record parsing powered by [tsshogi](./docs/tsshogi-LICENSE.txt) (MIT). Optional on-demand voice models (Supertonic 3, VOICEVOX, Kokoro-82M) are not bundled and remain subject to their respective licenses.

## Story Studio

Open 一局を深掘り during a game review to follow individual pieces, predict moves, play a branch, compare engines and export a position card, style report or silent highlight videos. ShogiCast TV can generate exhibitions with the companion Runner. Newspaper PNGs carry one position and up to three moves.

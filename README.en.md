# ShogiCast

**Try the Live Web App**: https://sakunokyumei.github.io/ShogiCast/

[日本語](./README.md) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Code of Conduct](./CODE_OF_CONDUCT.md)

**ShogiCast** is a zero-backend, privacy-first Shogi commentary studio, Next-Move Card creator, Web Component, and batch CLI. Load any KIF / KI2 / CSA / JKF / USI / SFEN game record to get move-by-move Japanese commentary, dual-speaker broadcast dialogue, local search evaluation, highlights, and shareable interactive cards — all running 100% locally in your browser or Node.js.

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

## Reading the board

In game review, toggle 解説図 to show attacks, support and newly opened lines. During check, blue dashed outlines mark legal king destinations and green dashed outlines mark possible blocks. 着手前を見る pauses playback and shows the position before the move. Choose 要点実況（内蔵） for short built-in calls, or save a highlights transcript with summaries of skipped play.

## Features

- **Zero-Backend & Offline-First**: Runs entirely client-side with a single runtime dependency (`tsshogi`), Service Worker offline cache, and strict `<= 80 KiB` gzipped bundle budget.
- **Privacy by Design**: Strips player names, tournament titles, dates, venues, and private comments immediately upon parsing. Shared URLs use hash fragments (`#c=...`) by default so card data never hits server logs.
- **Cartridge PNG & Short Teaser Video**: Export a 1080×1080 board PNG with the compressed card token embedded in a PNG `tEXt` chunk (drop the PNG back into ShogiCast to restore and play), or record a 4-second looping teaser video client-side via Canvas + MediaRecorder.
- **Local Search Engine**: Fast 2-ply tactical/mate evaluation for full-game review plus an interactive deep-search worker (iterative deepening, PVS, quiescence search, transposition table).
- **Japanese Game Commentary**: Follows opening move sequences and recognizes rook setups, silver attacks, and castles from the board. Explains discovered attacks and engine reply ideas with concrete squares and pieces. Includes original practice games. Broadcast mode follows recorded move times in real time. Live captions are on by default. Optional narration queues complete turns in order. Use 実況をスキップ to clear the queue. Choose one of four built-in CPU levels and an adaptive or fixed search budget during play. Scores use Black’s perspective and may differ with search depth.
- **Accessible & Internationalized Cards**: Keyboard board navigation (`Tab`, Arrow keys, `Enter`/`Space`), English card UI toggle, and optional international piece notation overlay.

## Commentary and voice settings

Open **実況の声** and choose one of four commentary styles. The preview uses move 35 of the original Side Pawn Capture sample. For local Japanese system voices you can select a voice, speed, pitch and volume for each speaker. Switch between a single narrator and a dialogue independently of tone. The classroom style can wait up to five seconds before answering.

The browser stores the selected voice names and preferences for each style in local storage. These preferences do not include the game or audio. Use **この番組を初期設定に戻す** to clear the selected style. Available voices and pronunciation depend on the device. Optional voice engines have their own settings and licenses.

Broadcast playback waits for speech to finish on untimed moves, even at fast playback speed. Recorded move times take priority. With less than 3.5 seconds left the app announces just the move, and with less than 1.5 seconds it uses captions and a piece sound. Choose **全手解説** to hear every explanation. A synthesis error pauses the review. Use **この手だけ聴く** to retry.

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

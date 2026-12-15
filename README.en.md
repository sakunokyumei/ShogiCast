# ShogiCast

**Try the Live Web App**: https://sakunokyumei.github.io/ShogiCast/

[日本語](./README.md) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Code of Conduct](./CODE_OF_CONDUCT.md)

**ShogiCast** is a zero-backend, privacy-first Shogi commentary studio, Next-Move Card creator, Web Component, and batch CLI. Load any KIF / KI2 / CSA / JKF / USI / SFEN game record to get move-by-move Japanese commentary, dual-speaker broadcast dialogue, local search evaluation, highlights, and shareable interactive cards — all running 100% locally in your browser or Node.js.

## Choose Your Mode

| Goal | How to run |
| --- | --- |
| Try immediately with zero install | Open the [Live Web App](https://sakunokyumei.github.io/ShogiCast/) (or offline standalone [shogi-cast.html](./shogi-cast.html)) |
| Listen to local dual-speaker AI voices | Extract the source ZIP and run `NaturalVoice.cmd` / `VOICEVOX.cmd` (Windows) or `npm run studio:natural` / `npm run studio:voicevox` (macOS / Linux / Windows) |
| Batch-analyse multiple game records | Use the CLI: `shogi-cast game1.kif game2.csa > commentary.txt` |
| Embed interactive cards in your site | Use `<shogi-cast>` Web Component or the ESM SDK |

## Features

- **Zero-Backend & Offline-First**: Runs entirely client-side with a single runtime dependency (`tsshogi`), Service Worker offline cache, and strict `<= 80 KiB` gzipped bundle budget.
- **Privacy by Design**: Strips player names, tournament titles, dates, venues, and private comments immediately upon parsing. Shared URLs use hash fragments (`#c=...`) by default so card data never hits server logs.
- **Cartridge PNG & Short Teaser Video**: Export a 1080×1080 board PNG with the compressed card token embedded in a PNG `tEXt` chunk (drop the PNG back into ShogiCast to restore and play), or record a 4-second looping teaser video client-side via Canvas + MediaRecorder.
- **Local Search Engine**: Fast 2-ply tactical/mate evaluation for full-game review plus an interactive deep-search worker (iterative deepening, PVS, quiescence search, transposition table).
- **Accessible & Internationalized Cards**: Keyboard board navigation (`Tab`, Arrow keys, `Enter`/`Space`), English card UI toggle, and optional international piece notation overlay.

## Web Component & SDK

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

## Development

```sh
npm ci
npm run check        # typecheck + unit tests + build (with 80 KiB budget) + npm package test
npm run lint         # Biome lint & format check
npm run size         # inspect bundle size breakdown
npm run test:browser # Playwright E2E test (Chrome / Edge)
npm run serve        # local preview at http://127.0.0.1:4173/
```

## License

[MIT](./LICENSE) · Board & record parsing powered by [tsshogi](./docs/tsshogi-LICENSE.txt) (MIT). Optional on-demand voice models (Supertonic 3, VOICEVOX, Kokoro-82M) are not bundled and remain subject to their respective licenses.

# Contributing to `ShogiCast` (`shogi-cast`)

Thank you for contributing! Please preserve these design constraints.

1. **Zero Backend & Size Budget (`<= 80 KiB` gzipped)**:
   - Core bundles (`dist/embed.min.js` and `docs/app.min.js`) must remain under `80 KiB` gzipped (`npm run build` enforces this automatically).
   - Heavy optional models (such as Apache-2.0 `Kokoro-82M` ONNX) must only load lazily upon explicit user opt-in.
2. **Privacy by Design**:
   - Record parsers must strip player names (`先手` / `後手`), tournament names, dates, venues, and comments immediately upon parsing. Never serialize full game records or identifying metadata into URLs or PNG chunks.
3. **Sample provenance**
   - Use original training positions or document the source and redistribution rights for contributed records.
   - Never use trademarked TV program titles or real professional players' names/voices as persona presets.
   - Runtime dependencies must remain MIT / Apache-2.0 / BSD compatible.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run size
npm run test:browser
```
## 開発の始め方

[行動規範](./CODE_OF_CONDUCT.md) と [非公開報告の手順](./SECURITY.md) を確認してください。開発環境は Node.js 22.12 以降、npm、Chrome、tar です。ZIP作成には Python 3.10 以降も使います。

1. ソースを展開して `npm ci` を実行します。新しい作業ブランチで変更し、再現可能なテストを追加します。
2. `npm run build` の後に `npm run serve` で表示を確認します。配布用の生成済みJSと単体HTMLは直接編集しません。
3. `npm run check` で型検査、Biome による Lint/書式検査、単体テスト、ビルド（80 KiB上限検査）、npm配布物の利用テストを行います。整形は `npm run format`、バンドル内訳の確認は `npm run size` を使えます。画面を変更したら `npm run test:browser` も実行します。
4. PRには利用者への影響と確認結果を記載してください。実戦棋譜や音声の権利を確認できない場合は、匿名の創作例で再現してください。

| 変更する機能 | 主なファイル |
| --- | --- |
| 読み込み・匿名化 | src/sanitizer.ts |
| 評価・深読み | src/analysis.ts、src/deep-search.ts、src/search-board.ts |
| 実況・読み方 | src/broadcast.ts、src/studio-dialogue.ts、src/pronunciation.ts |
| 再生・台本 | src/review.ts、src/highlights.ts、src/transcript.ts |
| カード・埋め込み | src/element.ts、src/codec.ts、src/index.ts |
| 音声 | src/audio.ts、scripts/natural、src/voicevox.ts |

## 配布前の確認

- 新しい配布ファイルは内容を確認して scripts/release-files.txt に加えます。生成音声、個人の棋譜、.studio、環境変数のファイルは含めません。
- `npm audit` と `npm audit --prefix scripts/natural` を実行し、更新の影響を確認してください。追加音声の実機テストは README を参照してください。
- `npm run release:local` で検証、ビルド、ブラウザテストを実施し、ソースZIPと単体HTMLの SHA256SUMS を作ります。同じ入力、Python、圧縮ライブラリでZIPの時刻と順序を固定します。
- ZIPを別フォルダに展開して導入手順を確認します。パッケージのバージョン、変更履歴、ライセンスを確認し、必要なら `npm pack` でローカルの配布用tgzを作ります。これらの手順で外部公開は行いません。
- Pages 配信を使う場合は GitHub 側で配信元と権限を設定してください。Security の非公開報告窓口と保守担当者の連絡手段も公開前に設定してください。
- GitHub Release を切る場合は `CHANGELOG.md` と `package.json` のバージョンを更新して `main` にプッシュ後、`git tag -a vX.Y.Z -m "ShogiCast vX.Y.Z" && git push origin vX.Y.Z` を実行してください。`.github/workflows/release.yml` が検証・ビルド・`CHANGELOG.md` 抽出・配布アセット（`shogi-cast.html` / `shogi-cast-source.zip` / `SHA256SUMS`）添付付きリリースを自動作成します。

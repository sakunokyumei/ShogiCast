#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  analyse,
  deepSearch,
  describeGame,
  MAX_GAME_BYTES,
  parseAndSanitizeGame,
  transcript,
} from '../dist/embed.min.js';

const help = `shogi-cast [--digest] [--style tv|class|hot|study] [--tone live|calm|spicy] [--ms 0..10000] FILE ...
複数の棋譜を順に解析し、実況台本を標準出力に書き出します。
--digest は見どころのみ、--ms は一手あたりの追加探索時間（既定 0）。`;

function main() {
  const { values: v, positionals: paths } = parseArgs({
    allowPositionals: true,
    options: {
      digest: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      style: { type: 'string', default: 'tv' },
      tone: { type: 'string', default: 'live' },
      ms: { type: 'string', default: '0' },
    },
  });
  if (v.help) return console.log(help);
  if (
    !paths.length ||
    !['tv', 'class', 'hot', 'study'].includes(v.style) ||
    !['live', 'calm', 'spicy'].includes(v.tone) ||
    !/^\d+$/.test(v.ms) ||
    Number(v.ms) > 10000
  )
    throw Error('引数を確認してください。');
  for (const [i, path] of paths.entries()) {
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > MAX_GAME_BYTES) throw Error();
      const game = parseAndSanitizeGame(readFileSync(path));
      if (!game.totalPlies) throw Error();
      const frames = describeGame(game);
      const scores = frames.map(({ usi }, j) => {
        const sfen = game.positions[j].sfen;
        return (
          (Number(v.ms) ? deepSearch(sfen, usi, Number(v.ms)) : undefined) ?? analyse(sfen, usi)
        );
      });
      process.stdout.write(
        '第' + (i + 1) + '局\n' + transcript(frames, scores, v.style, v.tone, v.digest) + '\n',
      );
    } catch {
      console.error(
        '第' +
          (i + 1) +
          '局を処理できません。ファイル、形式、合法手、容量（8 MiB以内）を確認してください。',
      );
      process.exitCode = 1;
    }
  }
}
try {
  main();
} catch {
  console.error(help);
  process.exitCode = 2;
}

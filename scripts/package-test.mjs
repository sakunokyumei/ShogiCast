import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

mkdirSync('test-results', { recursive: true });
const cwd = mkdtempSync(resolve('test-results/consumer-'));
const run = (exe, args, dir = cwd) => execFileSync(exe, args, { cwd: dir, encoding: 'utf8' });
const node = (args, dir) => run(process.execPath, args, dir);
const result = JSON.parse(
  node(
    [process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', cwd],
    process.cwd(),
  ),
);
const [pack] = Object.values(result);
for (const path of [
  'LICENSE',
  'dist/tsshogi-LICENSE.txt',
  'dist/index.d.ts',
  'dist/audio.d.ts',
  'scripts/cli.mjs',
  'dist/embed.min.js',
])
  assert.ok(
    pack.files.some((f) => f.path === path),
    path,
  );
assert.ok(pack.files.every((f) => !f.path.includes('.studio') && !f.path.endsWith('.onnx')));
const lib = join(cwd, 'node_modules', 'shogi-cast');
mkdirSync(lib, { recursive: true });
run('tar', ['-xzf', pack.filename, '--strip-components=1', '-C', lib]);
writeFileSync(
  join(cwd, 'consumer.mts'),
  `
import {parseAndSanitizeGame,describeGame,transcript} from 'shogi-cast';
import {analyse, ShogiBroadcastAudio} from 'shogi-cast/embed';
const audio = new ShogiBroadcastAudio();
if (audio.rejectOnSpeechError !== false) throw Error('Unexpected opt-in to speech rejection');
audio.rejectOnSpeechError = true;
await audio.speakDialogue([]);
const game=parseAndSanitizeGame('position startpos moves 7g7f');
const lines:string=transcript(describeGame(game),[analyse(game.initialSfen,'7g7f')]);
if(!lines.includes('７六歩')) throw Error(lines);
`,
);
writeFileSync(
  join(cwd, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: { module: 'NodeNext', target: 'ES2022', strict: true },
    files: ['consumer.mts'],
  }),
);
node([resolve('node_modules/typescript/bin/tsc'), '--project', 'tsconfig.json']);
node(['consumer.mjs']);
writeFileSync(
  join(cwd, 'input.kif'),
  '先手：非公開の対局者\n手数----指手---------消費時間--\n1 ７六歩(77)\n*秘密の感想\n2 ３四歩(33)\n',
);
const cli = join(lib, 'scripts', 'cli.mjs');
const text = node([cli, '--digest', '--ms', '20', 'input.kif', 'input.kif']);
assert.match(text, /第1局[\s\S]*2手目[\s\S]*第2局/);
assert.doesNotMatch(text, /非公開|秘密/);
const mixed = spawnSync(process.execPath, [cli, 'unknown.kif', 'input.kif'], {
  cwd,
  encoding: 'utf8',
});
assert.equal(mixed.status, 1);
assert.match(mixed.stdout, /第2局/);
console.log('PASS npm package, NodeNext, public API, batch CLI, privacy and recovery');

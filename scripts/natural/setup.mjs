import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../../.studio/', import.meta.url);
const here = new URL('./', import.meta.url);
const base =
  'https://huggingface.co/Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323/';
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex').toUpperCase();
}
export async function setup() {
  await mkdir(root, { recursive: true });
  const files = await readFile(new URL('checksums.txt', here), 'utf8');
  for (const line of files.trim().split(/\r?\n/)) {
    const [hash, name] = line.split(' ');
    const target = new URL(name, root);
    if ((await digest(target).catch(() => null)) === hash) continue;
    const dir = name === 'LICENSE' ? '' : /^[FM]\d/.test(name) ? 'voice_styles/' : 'onnx/';
    console.log('Supertonic 3 を取得中… ' + name);
    const response = await fetch(base + dir + name, { signal: AbortSignal.timeout(600000) });
    if (!response.ok) throw Error('Download failed ' + response.status);
    const tmp = new URL(name + '.part', root);
    await pipeline(response.body, createWriteStream(tmp));
    if ((await digest(tmp)) !== hash) throw Error('SHA256 mismatch: ' + name);
    await rename(tmp, target);
  }
  const lock = 'package-lock.json';
  if (
    (await digest(new URL(lock, here))) !== (await digest(new URL(lock, root)).catch(() => null)) ||
    !(await readFile(new URL('node_modules/onnxruntime-node/package.json', root)).catch(() => null))
  ) {
    for (const name of [lock, 'package.json'])
      await copyFile(new URL(name, here), new URL(name, root));
    const args = ['ci', '--ignore-scripts', '--no-audit', '--no-fund'];
    const win = process.platform === 'win32';
    execFileSync(win ? 'cmd.exe' : 'npm', win ? ['/d', '/c', 'npm.cmd', ...args] : args, {
      cwd: fileURLToPath(root),
      stdio: 'inherit',
      windowsHide: true,
    });
  }
}

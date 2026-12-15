import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { serve } from './serve.mjs';

const server = serve(4173);
let engine;
function shutdown() {
  server.close();
  if (engine && engine.exitCode === null) engine.kill();
}
for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(event, shutdown);
process.once('exit', shutdown);

async function ready() {
  try {
    const response = await fetch('http://127.0.0.1:50021/engine_manifest', {
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    });
    return response.ok && (await response.json()).name?.includes('VOICEVOX');
  } catch {
    return false;
  }
}

try {
  await once(server, 'listening');
  if (!(await ready())) {
    const exe = [
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
      process.env.ProgramFiles,
    ]
      .filter(Boolean)
      .map((dir) => join(dir, 'VOICEVOX', 'vv-engine', 'run.exe'))
      .find((path) => existsSync(path));
    if (!exe) throw new Error('VOICEVOXを起動してからもう一度お試しください。');
    console.log('VOICEVOXを準備しています…');
    engine = spawn(exe, ['--host', '127.0.0.1', '--port', '50021', '--disable_mutable_api'], {
      cwd: dirname(exe),
      windowsHide: true,
      stdio: 'ignore',
    });
    await once(engine, 'spawn');
    const deadline = Date.now() + 90000;
    while (!(await ready())) {
      if (engine.exitCode !== null || Date.now() > deadline)
        throw new Error('VOICEVOXの起動を確認できません。');
      await wait(500);
    }
  }
  const url = 'http://127.0.0.1:4173/?voicevox=1';
  console.log(url + '\n終了するときはこの画面で Ctrl+C を押してください。');
  if (process.argv.includes('--check')) {
    const page = await fetch(url);
    if (!page.ok || !(await page.text()).includes('voice-settings'))
      throw new Error('アプリを開けません。');
    console.log('READY');
    shutdown();
  } else if (!process.argv.includes('--no-browser')) {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      windowsHide: true,
      stdio: 'ignore',
    }).on('error', () => console.log('上のURLをブラウザで開いてください。'));
  }
} catch (error) {
  console.error(
    error.code === 'EADDRINUSE'
      ? 'ポート4173を使用中です。既に開いている将棋アプリをご確認ください。'
      : error.message,
  );
  shutdown();
  process.exitCode = 1;
}

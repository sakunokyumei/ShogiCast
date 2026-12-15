import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { serve } from '../serve.mjs';
import { setup } from './setup.mjs';

export function studio(render, port = 4174) {
  const cache = new Map();
  let bytes = 0,
    waiting = 0,
    tail = Promise.resolve();
  return serve(port, async (req, res) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    const fail = (code) => res.writeHead(code).end();
    if (
      req.headers.host !== host ||
      req.headers.origin !== 'http://' + host ||
      req.method !== 'POST' ||
      req.headers['content-type'] !== 'application/json'
    )
      return fail(403);
    if (!(Number(req.headers['content-length']) <= 4096)) return fail(413);
    if (waiting >= 4) return fail(429);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    let data;
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) body += chunk;
      data = JSON.parse(body);
    } catch {
      return fail(400);
    }
    const { text, voice, delivery } = data ?? {};
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 220 ||
      !['M2', 'F1'].includes(voice) ||
      (delivery !== undefined && typeof delivery !== 'string')
    )
      return fail(400);
    const key = JSON.stringify([voice, text, delivery]);
    waiting++;
    const job = tail.then(async () => {
      if (res.destroyed) return;
      let buf = cache.get(key);
      if (!buf) {
        buf = await render({ text, voice, delivery }, controller.signal);
        if (res.destroyed) return;
        cache.set(key, buf);
        bytes += buf.length;
        while (bytes > 24 * 1024 * 1024) {
          const first = cache.keys().next().value;
          bytes -= cache.get(first).length;
          cache.delete(first);
        }
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }).end(buf);
    });
    tail = job
      .catch(() => {
        if (!res.destroyed) fail(500);
      })
      .finally(() => waiting--);
    await tail;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Supertonic 3 · AI合成音声 / BigScience Open RAIL-M');
  console.log('https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE');
  await setup();
  const { loadEngine } = await import('./engine.mjs');
  const server = studio(await loadEngine());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:4174/?natural=1';
  console.log(url + '  終了は Ctrl+C');
  if (process.platform === 'win32' && !process.argv.includes('--no-browser')) {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      windowsHide: true,
      stdio: 'ignore',
    }).on('error', () => console.log(url));
  }
}

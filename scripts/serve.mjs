import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const types = {
  html: 'text/html',
  js: 'text/javascript',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain',
};
export function serve(port = 4173, speech) {
  return createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (speech && path === '/natural.wav') return speech(req, res);
    const file = path === '/' ? 'index.html' : path.slice(1);
    const type = types[file.split('.').pop()];
    if (!/^[\w.-]+$/.test(file) || !Object.hasOwn(types, file.split('.').pop())) {
      return res.writeHead(404).end();
    }
    try {
      const data = await readFile(new URL('../docs/' + file, import.meta.url));
      res
        .writeHead(200, {
          'Content-Type': type + '; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(port, '127.0.0.1');
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve().on('listening', () => console.log('http://127.0.0.1:4173/'));
}

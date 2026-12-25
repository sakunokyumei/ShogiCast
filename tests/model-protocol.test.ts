import { once } from 'node:events';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MODEL_ENDPOINT,
  fetchModels,
  ModelHub,
  normalizeDeepResult,
  normalizeEngineResult,
  remoteAnalyze,
  remoteCommentary,
  remoteDeepSearch,
  remoteTts,
  validateLoopbackEndpoint,
} from '../src/model-client';
import { SHOGICAST_PROTOCOL } from '../src/model-protocol';

// @ts-expect-error ESM script without .d.ts declaration
const { createModelServer } = (await import('../scripts/model-server.mjs')) as {
  createModelServer: (options?: Record<string, unknown>) => Server;
};

const START_SFEN = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
const servers: Server[] = [];

async function startTestServer(server: Server): Promise<string> {
  servers.push(server);
  if (!server.listening) await once(server, 'listening');
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  while (servers.length) {
    const s = servers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe('ShogiCast Model Protocol v1 client', () => {
  it('accepts only plain HTTP loopback endpoints without credentials', () => {
    expect(validateLoopbackEndpoint('http://127.0.0.1:4175/')).toBe('http://127.0.0.1:4175');
    expect(validateLoopbackEndpoint('http://localhost:4175/v1/models')).toBe(
      'http://localhost:4175',
    );
    expect(validateLoopbackEndpoint('http://[::1]:4175')).toBe('http://[::1]:4175');

    expect(() => validateLoopbackEndpoint('')).toThrow();
    expect(() => validateLoopbackEndpoint('https://127.0.0.1:4175')).toThrow();
    expect(() => validateLoopbackEndpoint('http://example.com:4175')).toThrow();
    expect(() => validateLoopbackEndpoint('http://192.168.1.10:4175')).toThrow();
    expect(() => validateLoopbackEndpoint('http://user:pass@127.0.0.1:4175')).toThrow();
  });

  it('hydrates minimal external engine JSON with Japanese move notation and mate flags', () => {
    const ev = normalizeEngineResult(START_SFEN, '7g7f', {
      score: 145.6,
      best: '2g2f',
      pv: ['2g2f', '3c3d', '7g7f'],
      actualLine: ['7g7f', '8c8d'],
      loss: 25,
      bestMate: 1,
    });
    expect(ev.score).toBe(146);
    expect(ev.best).toBe('2g2f');
    expect(ev.bestText).toBe('☗２六歩');
    expect(ev.bestReply).toBe('☖３四歩');
    expect(ev.reply).toBe('☖８四歩');
    expect(ev.replyUsi).toBe('8c8d');
    expect(ev.loss).toBe(25);
    expect(ev.missedMate).toBe(true);

    const deep = normalizeDeepResult(
      START_SFEN,
      '7g7f',
      {
        score: 80,
        best: '7g7f',
        pv: ['7g7f', '3c3d'],
        depth: 8,
        nodes: 12345,
        actualMate: -2,
      },
      450,
    );
    expect(deep.depth).toBe(8);
    expect(deep.nodes).toBe(12345);
    expect(deep.elapsed).toBe(450);
    expect(deep.candidateText).toBe('☗７六歩 → ☖３四歩');
    expect(deep.actualText).toBe('☗７六歩');
    expect(deep.allowsMate).toBe(true);
  });
});

describe('createModelServer HTTP & security integration', () => {
  it('enforces Host and Origin allowlists and replies with CORS + PNA headers', async () => {
    const endpoint = await startTestServer(
      createModelServer({
        port: 0,
        models: [
          { id: 'ext-engine', name: 'External Engine', capabilities: ['engine'] },
          { id: 'ext-llm', name: 'Local LLM', capabilities: ['commentary'] },
          {
            id: 'ext-tts',
            name: 'Local TTS',
            capabilities: ['tts'],
            voices: [
              { id: 'v1', name: 'Host', role: 'listener' },
              { id: 'v2', name: 'Pro', role: 'commentator' },
            ],
          },
        ],
        analyze: () => ({ score: 110, best: '7g7f', pv: ['7g7f', '3c3d'], loss: 0 }),
        deepSearch: async ({ usi }: { usi: string }, emit: (r: unknown) => void) => {
          emit({ depth: 2, nodes: 100, elapsed: 5, score: 60, best: usi, pv: [usi, '3c3d'] });
          await new Promise((r) => setTimeout(r, 20));
          emit({ depth: 4, nodes: 800, elapsed: 25, score: 120, best: usi, pv: [usi, '3c3d'] });
        },
        commentary: () => ({
          lines: [
            { role: 'listener', text: '   ', delivery: 'surprise' },
            { role: 'commentator', text: 'x'.repeat(280), delivery: 'laugh', pauseMs: 9999 },
            { role: 'listener', text: '次は２六歩ですね。', delivery: 'surprise' },
            { role: 'commentator', text: 'ライン3' },
            { role: 'listener', text: 'ライン4' },
            { role: 'commentator', text: 'ライン5' },
            { role: 'listener', text: 'ライン6' },
            { role: 'commentator', text: '溢れた行' },
          ],
        }),
        tts: () => Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]),
      }),
    );

    const models = await fetchModels(endpoint);
    expect(models.protocol).toBe(SHOGICAST_PROTOCOL);
    expect(models.models.map((m) => m.id)).toEqual(['ext-engine', 'ext-llm', 'ext-tts']);

    // GitHub Pages HTTPS origin preflight + Private Network Access
    const preflight = await fetch(endpoint + '/v1/engine/analyze', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://sakunokyumei.github.io',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'https://sakunokyumei.github.io',
    );
    expect(preflight.headers.get('access-control-allow-private-network')).toBe('true');

    // Disallowed Origin & null Origin rejected with 403
    const evilOrigin = await fetch(endpoint + '/v1/models', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilOrigin.status).toBe(403);
    const nullOrigin = await fetch(endpoint + '/v1/models', { headers: { Origin: 'null' } });
    expect(nullOrigin.status).toBe(403);

    // Spoofed Host header rejected with 403
    const port = new URL(endpoint).port;
    const spoofedHostStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: Number(port),
          path: '/v1/models',
          method: 'GET',
          headers: { Host: 'evil.example:' + port },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(spoofedHostStatus).toBe(403);

    // remoteAnalyze round-trip
    const analyzed = await remoteAnalyze(endpoint, 'ext-engine', START_SFEN, '7g7f');
    expect(analyzed.score).toBe(110);
    expect(analyzed.bestText).toBe('☗７六歩');
    expect(analyzed.bestReply).toBe('☖３四歩');

    // remoteDeepSearch NDJSON streaming round-trip
    const progressDepths: number[] = [];
    const deep = await remoteDeepSearch(endpoint, 'ext-engine', START_SFEN, '7g7f', 500, (r) =>
      progressDepths.push(r.depth),
    );
    expect(progressDepths).toEqual([2, 4]);
    expect(deep?.depth).toBe(4);
    expect(deep?.candidateText).toBe('☗７六歩 → ☖３四歩');

    // remoteCommentary round-trip & sanitization
    const lines = await remoteCommentary(endpoint, 'ext-llm', {
      sfen: START_SFEN,
      sfenAfter: 'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2',
      ply: 1,
      move: '▲７六歩',
      usi: '7g7f',
      persona: 'tv',
      tone: 'live',
    });
    expect(lines).toHaveLength(6);
    expect(lines[0].text).toHaveLength(240);
    expect(lines[0].pauseMs).toBe(1500);
    expect(lines[1].text).toBe('次は２六歩ですね。');
    expect(lines[1].speakerLabel).toBe('聞き手');
    expect(lines[1].speechText).toContain('にーろく、ふ');

    // remoteTts round-trip
    const wav = await remoteTts(endpoint, 'ext-tts', lines[1], 'v1');
    expect(wav.byteLength).toBe(8);
  });

  it('supports SSE and plain JSON deep-search responses and AbortController cancellation', async () => {
    let onAbort: (() => void) | undefined;
    let jsonMode = false;
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
        /* drain */
      }
      if (req.url === '/v1/engine/deep-search') {
        if (jsonMode) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ depth: 5, nodes: 900, score: 50, best: '7g7f', pv: ['7g7f'] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(': comment\n\n');
        res.write(
          'data: ' +
            JSON.stringify({ depth: 3, nodes: 200, score: 30, best: '7g7f', pv: ['7g7f'] }) +
            '\n\n',
        );
        if (onAbort) {
          // Keep the response open until the client cancels. Observe the actual close
          // event instead of guessing how quickly the server sees a disconnect.
          const notify = onAbort;
          res.once('close', () => {
            if (!res.writableEnded) notify();
          });
          return;
        }
        if (!res.destroyed) {
          res.write('data: [DONE]\n\n');
          res.end();
        }
      }
    });
    const endpoint = await startTestServer(server.listen(0, '127.0.0.1'));

    // SSE stream
    const depths: number[] = [];
    const sseRes = await remoteDeepSearch(endpoint, 'm', START_SFEN, '7g7f', 1000, (r) =>
      depths.push(r.depth),
    );
    expect(depths).toEqual([3]);
    expect(sseRes?.depth).toBe(3);

    // Plain JSON fallback
    jsonMode = true;
    const jsonRes = await remoteDeepSearch(endpoint, 'm', START_SFEN, '7g7f', 1000);
    expect(jsonRes?.depth).toBe(5);
    expect(jsonRes?.nodes).toBe(900);
    jsonMode = false;

    // AbortController cancellation
    const disconnected = new Promise<void>((resolve) => {
      onAbort = resolve;
    });
    const ctrl = new AbortController();
    const p = remoteDeepSearch(
      endpoint,
      'm',
      START_SFEN,
      '7g7f',
      1000,
      () => ctrl.abort(),
      ctrl.signal,
    );
    await expect(p).rejects.toThrow();
    await disconnected;
  });

  it('tracks deduplicated loopback endpoint history up to 5 entries and filters invalid saved entries', async () => {
    const store = new Map<string, string>();
    store.set(
      'shogi-cast.models',
      JSON.stringify({
        endpoint: DEFAULT_MODEL_ENDPOINT,
        history: [
          'https://evil.example:4175',
          'http://127.0.0.1:4176/',
          'http://127.0.0.1:4176',
          'http://localhost:4177',
        ],
      }),
    );
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });

    const hub = new ModelHub();
    expect(hub.history).toEqual(['http://127.0.0.1:4176', 'http://localhost:4177']);

    const endpoints: string[] = [];
    for (let i = 0; i < 4; i++) {
      const ep = await startTestServer(
        createModelServer({
          port: 0,
          models: [{ id: 'e' + i, name: 'Engine ' + i, capabilities: ['engine'] }],
          analyze: () => ({ score: 0, best: '7g7f', pv: ['7g7f'] }),
        }),
      );
      endpoints.push(ep);
      await hub.connect(ep);
    }

    expect(hub.history).toHaveLength(5);
    expect(hub.history[0]).toBe(endpoints[3]);
    await hub.connect(endpoints[1]);
    expect(hub.history[0]).toBe(endpoints[1]);
    expect(hub.history.filter((u) => u === endpoints[1])).toHaveLength(1);
    expect(hub.history).toHaveLength(5);
  });
});

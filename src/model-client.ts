import { formatMove, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { PERSONAS } from './commentary';
import type { DeepResult } from './deep-search';
import {
  type CommentaryRequest,
  type ModelCapability,
  type ModelsResponse,
  type RawEngineResult,
  SHOGICAST_PROTOCOL,
  type ShogiCastModel,
} from './model-protocol';
import { toSpokenShogiJapanese } from './pronunciation';
import type { DialogueLine } from './types';

export const DEFAULT_MODEL_ENDPOINT = 'http://127.0.0.1:4175';
const STORAGE_KEY = 'shogi-cast.models';
const CAPABILITIES = new Set<ModelCapability>(['engine', 'commentary', 'tts']);
const DELIVERIES = new Set<NonNullable<DialogueLine['delivery']>>([
  'laugh',
  'surprise',
  'dry',
  'quiet',
]);

function timedSignal(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Accepts only plain HTTP loopback endpoints (127.0.0.1 / localhost / [::1]) without credentials.
 */
export function validateLoopbackEndpoint(raw: string): string {
  const input = raw.trim();
  if (!input) {
    throw new Error('接続先URLを入力してください。 / Endpoint URL is required.');
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('URLの形式が正しくありません。 / Invalid endpoint URL.');
  }
  if (url.protocol !== 'http:') {
    throw new Error(
      'http:// のローカル接続先のみ指定できます。 / Only http:// endpoints are allowed.',
    );
  }
  if (url.username || url.password) {
    throw new Error(
      'URLに認証情報は含められません。 / Credentials are not allowed in endpoint URL.',
    );
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error(
      '安全性のためループバック（127.0.0.1 / localhost / [::1]）のみ接続できます。 / Only loopback endpoints are allowed.',
    );
  }
  return url.origin;
}

function formatLineText(baseSfen: string, moves: string[]): string[] {
  const pos = Position.newBySFEN(baseSfen);
  if (!pos) return moves;
  const out: string[] = [];
  for (const u of moves) {
    const move = pos.createMoveByUSI(u);
    if (!move || !pos.isValidMove(move)) {
      out.push(u);
      break;
    }
    out.push(formatMove(pos, move));
    pos.doMove(move);
  }
  return out;
}

/**
 * Hydrates minimal external engine JSON (`{ score, best, pv? }`) into ShogiCast's full Evaluation.
 */
export function normalizeEngineResult(sfen: string, usi: string, raw: RawEngineResult): Evaluation {
  const rawBestLine = (raw.bestLine?.length ? raw.bestLine : raw.pv) ?? [];
  const bestLine = rawBestLine.filter((m): m is string => typeof m === 'string' && m.length > 0);
  const best =
    typeof raw.best === 'string' && raw.best.length > 0 ? raw.best : (bestLine[0] ?? usi);
  if (!bestLine.length && best) bestLine.push(best);
  const actualLine = (raw.actualLine?.length ? raw.actualLine : [usi]).filter(Boolean);
  const bestSeqText = formatLineText(sfen, bestLine);
  const actualSeqText = formatLineText(sfen, actualLine);
  const actualMateDistance =
    raw.actualMateDistance ??
    (typeof raw.actualMate === 'number'
      ? raw.actualMate
      : typeof raw.mate === 'number'
        ? raw.mate
        : undefined);
  const bestMateDistance =
    raw.bestMateDistance ?? (typeof raw.bestMate === 'number' ? raw.bestMate : undefined);
  const mate = Boolean(raw.mate === true || raw.mate === 1 || actualMateDistance === 1);
  const missedMate = Boolean(raw.missedMate ?? (bestMateDistance === 1 && best !== usi && !mate));
  const allowsMate = Boolean(raw.allowsMate ?? actualMateDistance === -2);
  const forcedThree = Boolean(raw.forcedThree ?? bestMateDistance === 3);

  return {
    ...(actualMateDistance !== undefined ? { actualMateDistance } : {}),
    ...(bestMateDistance !== undefined ? { bestMateDistance } : {}),
    best,
    bestText: raw.bestText ?? bestSeqText[0] ?? best,
    bestReply: raw.bestReply ?? bestSeqText[1] ?? '',
    bestLine,
    ...(raw.actualLine?.length ? { actualLine } : {}),
    reply: raw.reply ?? actualSeqText[1] ?? '',
    replyUsi: raw.replyUsi ?? actualLine[1],
    score: Number.isFinite(raw.score) ? Math.round(raw.score) : 0,
    loss: Number.isFinite(raw.loss) ? Math.max(0, Math.round(raw.loss!)) : 0,
    mate,
    missedMate,
    allowsMate,
    forcedThree,
  };
}

/**
 * Hydrates minimal external engine JSON into ShogiCast's full DeepResult.
 */
export function normalizeDeepResult(
  sfen: string,
  usi: string,
  raw: RawEngineResult,
  fallbackElapsed = 0,
): DeepResult {
  const base = normalizeEngineResult(sfen, usi, raw);
  const actualLine = (raw.actualLine?.length ? raw.actualLine : [usi]).filter(Boolean);
  const bestSeqText = formatLineText(sfen, base.bestLine);
  const actualSeqText = formatLineText(sfen, actualLine);
  return {
    ...base,
    actualLine,
    depth: Number.isFinite(raw.depth) ? Math.max(1, Math.round(raw.depth!)) : 1,
    nodes: Number.isFinite(raw.nodes) ? Math.max(0, Math.round(raw.nodes!)) : 0,
    elapsed: Number.isFinite(raw.elapsed)
      ? Math.max(0, Math.round(raw.elapsed!))
      : Math.max(0, Math.round(fallbackElapsed)),
    candidateText: raw.candidateText ?? bestSeqText.join(' → '),
    actualText: raw.actualText ?? actualSeqText.join(' → '),
  };
}

export async function postJson(
  endpoint: string,
  path: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
  accept = 'application/json',
) {
  const base = validateLoopbackEndpoint(endpoint);
  const res = await fetch(base + path, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify(body),
    signal: timedSignal(signal, timeoutMs),
  });
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
  return res;
}

export async function fetchModels(endpoint: string, signal?: AbortSignal): Promise<ModelsResponse> {
  const base = validateLoopbackEndpoint(endpoint);
  const res = await fetch(base + '/v1/models', {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: timedSignal(signal, 5000),
  });
  if (!res.ok) throw new Error(`/v1/models HTTP ${res.status}`);
  const data = (await res.json()) as Partial<ModelsResponse>;
  if (data?.protocol !== SHOGICAST_PROTOCOL || !Array.isArray(data.models)) {
    throw new Error('ShogiCast API v1 に対応していないサーバーです。');
  }
  const models: ShogiCastModel[] = [];
  for (const item of data.models) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
    const caps = Array.isArray(item.capabilities)
      ? item.capabilities.filter((c): c is ModelCapability => CAPABILITIES.has(c))
      : [];
    if (!caps.length) continue;
    models.push({
      id: item.id.trim(),
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.id.trim(),
      capabilities: caps,
      ...(typeof item.description === 'string' ? { description: item.description } : {}),
      ...(Array.isArray(item.voices)
        ? {
            voices: item.voices
              .filter((v) => v && typeof v.id === 'string' && v.id.trim())
              .map((v) => ({
                id: v.id.trim(),
                name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : v.id.trim(),
                ...(v.role === 'commentator' || v.role === 'listener' ? { role: v.role } : {}),
              })),
          }
        : {}),
    });
  }
  return {
    protocol: SHOGICAST_PROTOCOL,
    ...(data.server && typeof data.server.name === 'string' ? { server: data.server } : {}),
    models,
  };
}

export async function remoteAnalyze(
  endpoint: string,
  model: string,
  sfen: string,
  usi: string,
  signal?: AbortSignal,
): Promise<Evaluation> {
  const res = await postJson(endpoint, '/v1/engine/analyze', { model, sfen, usi }, 15000, signal);
  const raw = (await res.json()) as RawEngineResult;
  return normalizeEngineResult(sfen, usi, raw);
}

export async function remoteDeepSearch(
  endpoint: string,
  model: string,
  sfen: string,
  usi: string,
  budgetMs: number,
  onProgress?: (result: DeepResult) => void,
  signal?: AbortSignal,
): Promise<DeepResult | null> {
  const started = performance.now();
  const res = await postJson(
    endpoint,
    '/v1/engine/deep-search',
    { model, sfen, usi, budgetMs },
    Math.max(30000, budgetMs + 15000),
    signal,
    'application/x-ndjson, text/event-stream, application/json',
  );
  const contentType = res.headers.get('content-type') ?? '';
  let last: DeepResult | null = null;
  const emit = (raw: RawEngineResult) => {
    const result = normalizeDeepResult(sfen, usi, raw, performance.now() - started);
    last = result;
    onProgress?.(result);
  };

  if (contentType.includes('application/json') || !res.body) {
    const data = (await res.json()) as RawEngineResult | null;
    if (data && typeof data === 'object') emit(data);
    return last;
  }

  const sse = contentType.includes('text/event-stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (sse) {
      if (!trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      emit(JSON.parse(payload) as RawEngineResult);
      return;
    }
    emit(JSON.parse(trimmed) as RawEngineResult);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: !done });
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      handleLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
    }
    if (done) {
      handleLine(buf);
      break;
    }
  }
  return last;
}

export async function remoteCommentary(
  endpoint: string,
  model: string,
  req: Omit<CommentaryRequest, 'model'>,
  signal?: AbortSignal,
): Promise<DialogueLine[]> {
  const res = await postJson(endpoint, '/v1/commentary/generate', { ...req, model }, 12000, signal);
  const data = (await res.json()) as { lines?: unknown };
  if (!Array.isArray(data?.lines)) throw new Error('解説データの形式が不正です。');
  const meta = PERSONAS[req.persona] ?? PERSONAS.tv;
  const out: DialogueLine[] = [];
  for (const item of data.lines) {
    if (out.length >= 6) break;
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.text !== 'string') continue;
    const text = raw.text.trim().slice(0, 240);
    if (!text) continue;
    const role = raw.role === 'listener' ? 'listener' : 'commentator';
    const speakerLabel =
      !req.verifiedOnly && typeof raw.speakerLabel === 'string' && raw.speakerLabel.trim()
        ? raw.speakerLabel.trim().slice(0, 24)
        : role === 'listener'
          ? meta.listenerJa
          : meta.commentatorJa;
    const speechText =
      !req.verifiedOnly && typeof raw.speechText === 'string' && raw.speechText.trim()
        ? raw.speechText.trim().slice(0, 320)
        : toSpokenShogiJapanese(text);
    const delivery =
      typeof raw.delivery === 'string' &&
      DELIVERIES.has(raw.delivery as NonNullable<DialogueLine['delivery']>)
        ? (raw.delivery as DialogueLine['delivery'])
        : undefined;
    const pauseMs =
      typeof raw.pauseMs === 'number' && Number.isFinite(raw.pauseMs)
        ? Math.min(1500, Math.max(0, Math.round(raw.pauseMs)))
        : undefined;
    out.push({
      role,
      speakerLabel,
      text,
      speechText,
      ...(delivery ? { delivery } : {}),
      ...(pauseMs !== undefined ? { pauseMs } : {}),
    });
  }
  if (!out.length) throw new Error('有効な解説セリフが空でした。');
  return out;
}

export async function remoteTts(
  endpoint: string,
  model: string,
  line: DialogueLine,
  voice?: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const res = await postJson(
    endpoint,
    '/v1/tts/synthesize',
    {
      model,
      text: line.text,
      ...(line.speechText ? { speechText: line.speechText } : {}),
      role: line.role === 'listener' ? 'listener' : 'commentator',
      ...(line.delivery ? { delivery: line.delivery } : {}),
      ...(voice ? { voice } : {}),
    },
    25000,
    signal,
    'audio/*',
  );
  const buf = await res.arrayBuffer();
  if (!buf.byteLength) throw new Error('音声データが空でした。');
  return buf;
}

export interface ModelSelection {
  engine?: string;
  commentary?: string;
  tts?: string;
}

export class ModelHub {
  #endpoint = DEFAULT_MODEL_ENDPOINT;
  #history: string[] = [DEFAULT_MODEL_ENDPOINT];
  #connected = false;
  #serverInfo: ModelsResponse['server'];
  #models: ShogiCastModel[] = [];
  #selected: ModelSelection = {};
  #listeners = new Set<(hub: ModelHub, changedCap?: ModelCapability) => void>();

  constructor() {
    this.#restore();
  }

  get endpoint() {
    return this.#endpoint;
  }
  get history(): readonly string[] {
    return this.#history;
  }
  get connected() {
    return this.#connected;
  }
  get serverInfo() {
    return this.#serverInfo;
  }
  get models() {
    return this.#models;
  }
  get selected(): Readonly<ModelSelection> {
    return this.#selected;
  }
  get activeEngine() {
    return this.#connected ? this.#selected.engine : undefined;
  }
  get activeCommentary() {
    return this.#connected ? this.#selected.commentary : undefined;
  }
  get activeTts() {
    return this.#connected ? this.#selected.tts : undefined;
  }

  modelsFor(cap: ModelCapability): ShogiCastModel[] {
    return this.#models.filter((m) => m.capabilities.includes(cap));
  }

  subscribe(fn: (hub: ModelHub, changedCap?: ModelCapability) => void) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #notify(cap?: ModelCapability) {
    for (const fn of this.#listeners) fn(this, cap);
  }

  #rememberEndpoint(clean: string) {
    this.#history = [clean, ...this.#history.filter((u) => u !== clean)].slice(0, 5);
  }

  #persist(autoConnect = this.#connected) {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          endpoint: this.#endpoint,
          history: this.#history,
          selected: this.#selected,
          autoConnect,
        }),
      );
    } catch {
      /* ignore storage failure */
    }
  }

  #restore(): boolean {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      if (!saved || typeof saved !== 'object') return false;
      if (typeof saved.endpoint === 'string') {
        try {
          this.#endpoint = validateLoopbackEndpoint(saved.endpoint);
        } catch {
          this.#endpoint = DEFAULT_MODEL_ENDPOINT;
        }
      }
      if (Array.isArray(saved.history)) {
        const cleanHistory: string[] = [];
        for (const item of saved.history) {
          if (typeof item !== 'string') continue;
          try {
            const valid = validateLoopbackEndpoint(item);
            if (!cleanHistory.includes(valid)) cleanHistory.push(valid);
            if (cleanHistory.length >= 5) break;
          } catch {
            /* skip invalid saved endpoint */
          }
        }
        if (cleanHistory.length) this.#history = cleanHistory;
      }
      if (saved.selected && typeof saved.selected === 'object') {
        this.#selected = {
          ...(typeof saved.selected.engine === 'string' ? { engine: saved.selected.engine } : {}),
          ...(typeof saved.selected.commentary === 'string'
            ? { commentary: saved.selected.commentary }
            : {}),
          ...(typeof saved.selected.tts === 'string' ? { tts: saved.selected.tts } : {}),
        };
      }
      return Boolean(saved.autoConnect);
    } catch {
      return false;
    }
  }

  shouldAutoConnect(): boolean {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      return Boolean(saved?.autoConnect);
    } catch {
      return false;
    }
  }

  #connecting?: AbortController;
  async connect(endpoint = this.#endpoint, selectDefaults = false): Promise<ModelsResponse> {
    this.#connecting?.abort();
    const clean = validateLoopbackEndpoint(endpoint);
    const controller = (this.#connecting = new AbortController());
    const info = await fetchModels(clean, controller.signal);
    controller.signal.throwIfAborted();
    // A background catalog check must not reset playback or rewrite preferences.
    if (
      this.#connected &&
      clean === this.#endpoint &&
      !selectDefaults &&
      JSON.stringify([info.server, info.models]) ===
        JSON.stringify([this.#serverInfo, this.#models])
    )
      return info;
    const firstVisit = !this.#connected && !this.shouldAutoConnect();
    const useDefaults = selectDefaults && (firstVisit || clean !== this.#endpoint);
    this.#endpoint = clean;
    this.#rememberEndpoint(clean);
    this.#connected = true;
    this.#serverInfo = info.server;
    this.#models = info.models;
    for (const cap of ['engine', 'commentary', 'tts'] as const) {
      const list = this.modelsFor(cap);
      const cur = this.#selected[cap];
      if (cur !== undefined && !list.some((m) => m.id === cur)) {
        delete this.#selected[cap];
      }
      if (useDefaults && this.#selected[cap] === undefined && cap !== 'tts' && list[0]) {
        this.#selected[cap] = list[0].id;
      }
    }
    this.#persist(true);
    this.#notify();
    return info;
  }

  disconnect(retry = false) {
    this.#connecting?.abort();
    this.#connected = false;
    this.#serverInfo = undefined;
    this.#models = [];
    this.#persist(retry);
    this.#notify();
  }

  select(cap: ModelCapability, modelId: string) {
    const next = modelId.trim();
    if (!next) {
      if (this.#selected[cap] === undefined) return;
      delete this.#selected[cap];
    } else {
      if (!this.modelsFor(cap).some((m) => m.id === next)) return;
      if (this.#selected[cap] === next) return;
      this.#selected[cap] = next;
    }
    this.#persist(this.#connected);
    this.#notify(cap);
  }
}

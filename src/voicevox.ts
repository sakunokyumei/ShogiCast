import { smoothSpokenProsody } from './pronunciation';
import type { DialogueLine } from './types';

const endpoint = 'http://127.0.0.1:50021';
export type Pair = { commentator: number; listener: number };
export interface Speaker {
  name: string;
  styles: Array<{ id: number; name: string; type?: string }>;
}

async function request(path: string, options: RequestInit) {
  const response = await fetch(endpoint + path, {
    ...options,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('VOICEVOX ' + response.status);
  return response;
}

export async function speakers(): Promise<Speaker[]> {
  const data: Speaker[] = await (
    await request('/speakers', { signal: AbortSignal.timeout(4000) })
  ).json();
  const available = data
    .map((s) => ({
      ...s,
      styles: s.styles.filter((v) => (!v.type || v.type === 'talk') && Number.isInteger(v.id)),
    }))
    .filter((s) => s.styles.length);
  if (!available.length) throw new Error('利用可能な話者がありません。');
  return available;
}

// Keep related words together for the Japanese accent model.
export function voiceText(line: DialogueLine) {
  return smoothSpokenProsody(line.speechText || line.text)
    .replace(/(?<![0-9０-９])[1１]手目/g, 'いってめ')
    .replace(/(?<![0-9０-９])(?:10|１０)手目/g, 'じゅってめ')
    .replace(/(?<=[0-9０-９])手目/g, 'てめ')
    .replace(/いやあ、/g, 'いやぁ、')
    .replace(/っ。\s*/g, 'っ、');
}

export async function synthesize(line: DialogueLine, id: number, signal: AbortSignal) {
  const text = voiceText(line);
  const opts = { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]) };
  const query = await (
    await request('/audio_query?speaker=' + id + '&text=' + encodeURIComponent(text), opts)
  ).json();
  const listener = line.role === 'listener';
  const dry = line.delivery === 'dry',
    laugh = line.delivery === 'laugh',
    surprise = line.delivery === 'surprise';
  Object.assign(query, {
    speedScale: dry ? 0.98 : surprise ? 1.1 : listener ? 1.06 : 1.04,
    pitchScale: dry ? -0.015 : laugh ? 0.025 : surprise ? 0.015 : 0,
    intonationScale: laugh ? 1.26 : surprise ? 1.22 : dry ? 1.04 : 1.12,
    prePhonemeLength: 0.04,
    postPhonemeLength: 0.08,
    volumeScale: line.delivery === 'quiet' ? 0.94 : 1,
  });
  const response = await request(
    '/synthesis?speaker=' + id + '&enable_interrogative_upspeak=true',
    {
      ...opts,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    },
  );
  return response.arrayBuffer();
}

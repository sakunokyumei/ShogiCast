import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShogiBroadcastAudio } from '../src/audio';
import type { DialogueLine } from '../src/types';

const lines: DialogueLine[] = [
  { role: 'listener', speakerLabel: '聞き手', text: '王手です。' },
  { role: 'commentator', speakerLabel: '解説', text: '合駒で防ぎます。' },
];

function systemVoice(speak: (utterance: SpeechSynthesisUtterance) => void) {
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  );
  vi.stubGlobal('window', {
    speechSynthesis: {
      getVoices: () => [{ name: 'Test', lang: 'ja-JP', localService: true }],
      cancel: vi.fn(),
      speak,
    },
  });
  return new ShogiBroadcastAudio();
}

afterEach(() => vi.unstubAllGlobals());

describe('system speech error compatibility', () => {
  it('ends a stale dialogue between lines without cancelling the system voice', async () => {
    const spoken: string[] = [];
    const audio = systemVoice((u) => {
      spoken.push(u.text);
      u.onend?.({} as SpeechSynthesisEvent);
    });
    await audio.speakDialogue(lines, 'ja', undefined, (i) => i === 0);
    await audio.speakDialogue([lines[0]]);
    audio.stopSpeech();
    expect(spoken).toEqual([lines[0].text, lines[0].text]);
    expect(window.speechSynthesis.cancel).not.toHaveBeenCalled();
  });
  it('continues after an error event by default, including the final line notification', async () => {
    const spoken: string[] = [];
    const audio = systemVoice((u) => {
      spoken.push(u.text);
      if (spoken.length === 1) u.onerror?.({} as SpeechSynthesisErrorEvent);
      else u.onend?.({} as SpeechSynthesisEvent);
    });
    const indexes: number[] = [];
    await expect(
      audio.speakDialogue(lines, 'ja', (index) => indexes.push(index)),
    ).resolves.toBeUndefined();
    expect(spoken).toEqual(lines.map((l) => l.text));
    expect(indexes).toEqual([0, 1, -1]);
    expect(audio.speakingNow).toBe(false);
  });
  it('lets the app opt into rejection and stops before the next line', async () => {
    const speak = vi.fn((u: SpeechSynthesisUtterance) =>
      u.onerror?.({} as SpeechSynthesisErrorEvent),
    );
    const audio = systemVoice(speak);
    audio.rejectOnSpeechError = true;
    await expect(audio.speakDialogue(lines)).rejects.toThrow('音声合成に失敗しました');
    expect(speak).toHaveBeenCalledTimes(1);
    expect(audio.speakingNow).toBe(false);
  });
  it('treats explicit cancellation as a normal stop even with rejection enabled', async () => {
    const audio = systemVoice(() => audio.stopSpeech());
    audio.rejectOnSpeechError = true;
    const indexes: number[] = [];
    await expect(
      audio.speakDialogue(lines, 'ja', (index) => indexes.push(index)),
    ).resolves.toBeUndefined();
    expect(indexes).toEqual([0]);
    expect(window.speechSynthesis.cancel).toHaveBeenCalledTimes(1);
    expect(audio.speakingNow).toBe(false);
  });
  it('propagates synchronous engine exceptions as before', async () => {
    const audio = systemVoice(() => {
      throw new Error('unavailable');
    });
    await expect(audio.speakDialogue(lines)).rejects.toThrow('unavailable');
    expect(audio.speakingNow).toBe(false);
  });
});

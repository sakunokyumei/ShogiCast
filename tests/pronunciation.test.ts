import { describe, expect, it } from 'vitest';
import { smoothSpokenProsody, toSpokenShogiJapanese } from '../src/pronunciation';
import { voiceText } from '../src/voicevox';

describe('pronunciation and prosody stabilization', () => {
  it('converts promotion after directional modifiers without leaving raw 成', () => {
    expect(toSpokenShogiJapanese('▲２二銀左成')).toBe('先手、にーに、ぎんひだりなり');
    expect(toSpokenShogiJapanese('△５八金右成')).toBe('後手、ごーはち、きんみぎなり');
    expect(toSpokenShogiJapanese('▲３三銀上成と△４四銀不成')).toBe(
      '先手、さんさん、ぎんあがるなりと後手、よんよん、ぎんならず',
    );
  });

  it('converts common shogi commentary terms, files, and move counts', () => {
    expect(toSpokenShogiJapanese('1手目、5筋の歩を突き、持ち駒の角と玉の安全を確認します。')).toBe(
      '1手目、ごすじのふを突き、もちごまのかくとぎょくの安全を確認します。',
    );
    expect(toSpokenShogiJapanese('2筋から角交換となり、舟囲いから端歩を突きます。')).toBe(
      'にすじからかくこうかんとなり、ふながこいからはしふを突きます。',
    );
    expect(toSpokenShogiJapanese('21手目、相手玉に詰み筋があり、厳しい一手です。')).toBe(
      '21手目、あいてぎょくにつみすじがあり、厳しいいってです。',
    );
    expect(toSpokenShogiJapanese('金矢倉で斜めにも一歩動けます。玉を一段上げます。')).toBe(
      'きんやぐらで斜めにもいっぽ動けます。ぎょくをいちだん上げます。',
    );
    expect(
      voiceText({
        role: 'commentator',
        speakerLabel: '解説',
        text: '',
        speechText: '1手目と10手目と21手目',
      }),
    ).toBe('いってめとじゅってめと21てめ');
  });

  it('smooths choppy commas around coordinates and どう for TTS engines', () => {
    expect(smoothSpokenProsody('先手、ななろく、ふ')).toBe('先手、ななろくふ');
    expect(smoothSpokenProsody('後手、にーに、どう、かくなり')).toBe('後手、にーにどうかくなり');
    expect(smoothSpokenProsody('先手、どう、ぎんならず')).toBe('先手、どうぎんならず');
    expect(
      voiceText({
        role: 'commentator',
        speakerLabel: '解説',
        text: '',
        speechText: '先手、どう、ぎん……',
      }),
    ).toBe('先手、どうぎん、');
  });
});

it('成駒名と成る着手を区別し、用語の前後は変えない', () => {
  expect(toSpokenShogiJapanese('成香と成桂と成銀。☗１一香成、☖２九桂成、☗３二銀成。')).toBe(
    'なりきょうとなりけいとなりぎん。先手、いちいち、きょうなり、後手、にーきゅう、けいなり、先手、さんに、ぎんなり。',
  );
  expect(toSpokenShogiJapanese('動ける。動かす。得した。得られる。７七の歩。')).toBe(
    'うごける。動かす。とくした。得られる。なな、ななのふ。',
  );
});

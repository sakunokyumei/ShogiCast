/**
 * Shogi Broadcast Pronunciation & Prosody Preprocessor (~4KB).
 * Transforms Shogi notation (e.g. "▲２二同角成", "△７六歩", "銀不成") and difficult terminology
 * into natural NHK/title-match TV broadcast spoken Japanese with proper pauses.
 */

const FILE_READING: Record<string, string> = {
  '１': 'いち',
  '２': 'にー',
  '３': 'さん',
  '４': 'よん',
  '５': 'ごー',
  '６': 'ろく',
  '７': 'なな',
  '８': 'はち',
  '９': 'きゅう',
  '1': 'いち',
  '2': 'にー',
  '3': 'さん',
  '4': 'よん',
  '5': 'ごー',
  '6': 'ろく',
  '7': 'なな',
  '8': 'はち',
  '9': 'きゅう',
};

const RANK_READING: Record<string, string> = {
  一: 'いち',
  二: 'に',
  三: 'さん',
  四: 'よん',
  五: 'ご',
  六: 'ろく',
  七: 'なな',
  八: 'はち',
  九: 'きゅう',
};

const PIECE_READING: Array<[string, string]> = [
  ['成香', 'なりきょう'],
  ['成桂', 'なりけい'],
  ['成銀', 'なりぎん'],
  ['歩成', 'ふなり'],
  ['香成', 'きょうなり'],
  ['桂成', 'けいなり'],
  ['銀成', 'ぎんなり'],
  ['角成', 'かくなり'],
  ['飛成', 'ひしゃなり'],
  ['飛車', 'ひしゃ'],
  ['と金', 'ときん'],
  ['歩', 'ふ'],
  ['香', 'きょう'],
  ['桂', 'けい'],
  ['銀', 'ぎん'],
  ['金', 'きん'],
  ['角', 'かく'],
  ['飛', 'ひしゃ'],
  ['王', 'おう'],
  ['玉', 'ぎょく'],
  ['と', 'と'],
  ['馬', 'うま'],
  ['竜', 'りゅう'],
  ['龍', 'りゅう'],
];

const MODIFIER_READING: Array<[string, string]> = [
  ['不成', 'ならず'],
  ['右', 'みぎ'],
  ['左', 'ひだり'],
  ['直', 'すぐ'],
  ['上', 'あがる'],
  ['引', 'ひく'],
  ['寄', 'よる'],
  ['打', 'うち'],
];

const TERM_DICTIONARY: Array<[RegExp, string]> = [
  [/横歩取り/g, 'よこふどり'],
  [/本譜/g, 'ほんぷ'],
  [/角道/g, 'かくみち'],
  [/王手/g, 'おうて'],
  [/応手/g, 'おうしゅ'],
  [/持駒/g, 'もちごま'],
  [/両取り/g, 'りょうどり'],
  [/中住まい/g, 'なかずまい'],
  [/と金/g, 'ときん'],
  [/歩交換/g, 'ふこうかん'],
  [/歩一枚/g, 'ふいちまい'],
  [/歩を/g, 'ふを'],
  [/金(?=と同じ|が|は|を|に|の|で|も|、|。)/g, 'きん'],
  [/詰み勝ち/g, 'つみがち'],
  [/一手で/g, 'いってで'],
  [/の金/g, 'のきん'],
  [/先手番/g, 'せんてばん'],
  [/後手番/g, 'ごてばん'],
  [/詰めろ逃れの詰めろ/g, 'つめろのがれのつめろ'],
  [/詰めろ/g, 'つめろ'],
  [/必至/g, 'ひっし'],
  [/頓死/g, 'とんし'],
  [/端玉/g, 'はしぎょく'],
  [/入玉/g, 'にゅうぎょく'],
  [/飛車先/g, 'ひしゃさき'],
  [/角換わり/g, 'かくがわり'],
  [/相掛かり/g, 'あいがかり'],
  [/居飛車/g, 'いびしゃ'],
  [/振り飛車/g, 'ふりびしゃ'],
  [/四間飛車/g, 'しけんびしゃ'],
  [/三間飛車/g, 'さんけんびしゃ'],
  [/向かい飛車/g, 'むかいびしゃ'],
  [/中飛車/g, 'なかびしゃ'],
  [/美濃囲い/g, 'みのがこい'],
  [/高美濃/g, 'たかみの'],
  [/銀冠/g, 'ぎんかんむり'],
  [/矢倉/g, 'やぐら'],
  [/穴熊/g, 'あなぐま'],
  [/大盤解説/g, 'おおばんかいせつ'],
  [/好手/g, 'こうしゅ'],
  [/妙手/g, 'みょうしゅ'],
  [/悪手/g, 'あくしゅ'],
  [/疑問手/g, 'ぎもんしゅ'],
  [/勝負手/g, 'しょうぶて'],
  [/手筋/g, 'てすじ'],
  [/大駒/g, 'おおごま'],
  [/小駒/g, 'こごま'],
  [/自玉/g, 'じぎょく'],
  [/敵玉/g, 'てきぎょく'],
  [/相手玉/g, 'あいてぎょく'],
  [/玉を/g, 'ぎょくを'],
  [/飛車/g, 'ひしゃ'],
  [/香車/g, 'きょうしゃ'],
  [/桂馬/g, 'けいま'],
  [/歩、/g, 'ふ、'],
  [/封じ手/g, 'ふうじて'],
  [/秒読み/g, 'びょうよみ'],
  [/形勢判断/g, 'けいせいはんだん'],
  [/攻め合い/g, 'せめあい'],
];

function convertPieceAndModifiers(rest: string): string {
  const out = rest.replace(/\([1-9]{2}\)/g, ''); // strip KIF origin coordinates like (28)
  for (const [kanji, reading] of PIECE_READING) {
    if (out.startsWith(kanji)) {
      let suffix = out.slice(kanji.length);
      for (const [modK, modR] of MODIFIER_READING) {
        suffix = suffix.replaceAll(modK, modR);
      }
      return `${reading}${suffix}`;
    }
  }
  return out;
}

// Matches Shogi moves like ▲７六歩, △２二同角成, ☗同銀不成, ▲5五角打(11)
const MOVE_PATTERN =
  /([▲△☗☖])?(?:([１-９1-9])([一二三四五六七八九])(同)?|(同)\s*)([成飛角金銀桂香歩王玉と馬竜龍]+(?:不成|成|右|左|直|上|引|寄|打)*)(?:\([0-9]{2}\))?/g;

/**
 * Converts a Japanese commentary sentence into natural broadcast TTS reading.
 */
export function toSpokenShogiJapanese(text: string): string {
  if (!text) return '';

  let result = text.replace(
    MOVE_PATTERN,
    (
      _full,
      mark?: string,
      file?: string,
      rank?: string,
      sameAfterCoord?: string,
      sameOnly?: string,
      piecePart?: string,
    ) => {
      const parts: string[] = [];
      if (mark === '▲' || mark === '☗') parts.push('先手');
      else if (mark === '△' || mark === '☖') parts.push('後手');

      if (file && rank) {
        parts.push(`${FILE_READING[file] ?? file}${RANK_READING[rank] ?? rank}`);
      }
      if (sameAfterCoord || sameOnly) {
        parts.push('どう');
      }
      if (piecePart) {
        parts.push(convertPieceAndModifiers(piecePart));
      }
      return parts.join('、');
    },
  );

  result = result.replace(
    /([１-９])([一二三四五六七八九])/g,
    (_, file: string, rank: string) => FILE_READING[file] + RANK_READING[rank],
  );
  // Convert standalone ▲ / △ symbols not attached to moves
  result = result.replace(/[▲☗]/g, '先手').replace(/[△☖]/g, '後手');

  for (const [regex, replacement] of TERM_DICTIONARY) {
    result = result.replace(regex, replacement);
  }

  return result;
}

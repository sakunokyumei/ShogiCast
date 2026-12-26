/**
 * Shogi Broadcast Pronunciation & Prosody Preprocessor.
 * Transforms Shogi notation (e.g. "▲２二同角成", "△７六歩", "銀左成", "銀不成") and difficult
 * terminology into natural NHK/title-match TV broadcast spoken Japanese with proper pauses.
 */

const NUM = 'いち にー さん よん ごー ろく なな はち きゅう'.split(' ');
const fileRead = (f: string) => NUM[(f.charCodeAt(0) & 15) - 1] ?? f;
const rankRead = (r: string) => NUM['一二三四五六七八九'.indexOf(r)]?.replace('ー', '') ?? r;
const pairs = (s: string) => s.split(' ').map((e) => e.split(':') as [string, string]);

const PIECE_READING = pairs(
  '成香:なりきょう 成桂:なりけい 成銀:なりぎん 歩成:ふなり 香成:きょうなり 桂成:けいなり 銀成:ぎんなり 角成:かくなり 飛成:ひしゃなり 飛車:ひしゃ と金:ときん 歩:ふ 香:きょう 桂:けい 銀:ぎん 金:きん 角:かく 飛:ひしゃ 王:おう 玉:ぎょく と:と 馬:うま 竜:りゅう 龍:りゅう',
);
const MODIFIER_READING = pairs(
  '不成:ならず 成:なり 右:みぎ 左:ひだり 直:すぐ 上:あがる 引:ひく 寄:よる 打:うち',
);
const TERM_MAP = new Map(
  pairs(
    '相居飛車:あいいびしゃ 石田流:いしだりゅう 浮き飛車:うきびしゃ 本美濃:ほんみの 端攻め:はしぜめ 棋風:きふう 攻め筋:せめすじ 戦型:せんけい ' +
      '成香:なりきょう 成桂:なりけい 成銀:なりぎん 動ける:うごける 得した:とくした 二歩:にふ 金銀:きんぎん 両王手:りょうおうて 逃げ場:にげば 利き:きき 駒打ち:こまうち 横歩取り:よこふどり 本譜:ほんぷ 角交換:かくこうかん 飛車交換:ひしゃこうかん 王手飛車:おうてびしゃ 角道:かくみち 王手:おうて 応手:おうしゅ 持ち駒:もちごま 持駒:もちごま 成駒:なりごま 合駒:あいごま 両取り:りょうどり 中住まい:なかずまい 金矢倉:きんやぐら 舟囲い:ふながこい と金:ときん 端歩:はしふ 歩交換:ふこうかん 歩一枚:ふいちまい 一歩:いっぽ 一段:いちだん 一手:いって 詰み勝ち:つみがち 詰み筋:つみすじ 詰みます:つみます 詰み:つみ 最善手:さいぜんしゅ 評価値:ひょうかち 読み筋:よみすじ の金:のきん 先手番:せんてばん 後手番:ごてばん 詰めろ逃れの詰めろ:つめろのがれのつめろ 詰めろ:つめろ 必至:ひっし 頓死:とんし 端玉:はしぎょく 入玉:にゅうぎょく 飛車先:ひしゃさき 角換わり:かくがわり 相掛かり:あいがかり 相振り飛車:あいふりびしゃ 棒銀:ぼうぎん 腰掛け銀:こしかけぎん 早繰り銀:はやくりぎん 開き王手:あきおうて 居飛車:いびしゃ 振り飛車:ふりびしゃ 四間飛車:しけんびしゃ 三間飛車:さんけんびしゃ 向かい飛車:むかいびしゃ 中飛車:なかびしゃ 美濃囲い:みのがこい 高美濃:たかみの 銀冠:ぎんかんむり 矢倉:やぐら 穴熊:あなぐま 大盤解説:おおばんかいせつ 好手:こうしゅ 妙手:みょうしゅ 悪手:あくしゅ 疑問手:ぎもんしゅ 勝負手:しょうぶて 手筋:てすじ 大駒:おおごま 小駒:こごま 自玉:じぎょく 敵玉:てきぎょく 相手玉:あいてぎょく 飛車:ひしゃ 香車:きょうしゃ 桂馬:けいま 封じ手:ふうじて 秒読み:びょうよみ 形勢判断:けいせいはんだん 攻め合い:せめあい',
  ),
);
const TERM_RE = new RegExp([...TERM_MAP.keys()].join('|'), 'g');
const P_END = '(?=[がはをにのでもと、。])';
const KIN_RE = /金(?=[がはをにのでもと、。]|と同じ)/g;
const KAKU_RE = new RegExp('(?<![四三多直鋭鈍])角' + P_END, 'g');
const PIECE_END_RE = new RegExp('([玉歩銀香桂飛])' + P_END, 'g');
const PIECE_END_MAP: Record<string, string> = {
  玉: 'ぎょく',
  歩: 'ふ',
  銀: 'ぎん',
  香: 'きょう',
  桂: 'けい',
  飛: 'ひしゃ',
};

const K = '[いちにーさんよごろくなはきゅう]';
const PROSODY_SIDE = new RegExp(
  `(先手|後手|せんて|ごて)、(?:(${K}+)、(?:(どう)、)?|(どう)、)`,
  'g',
);
const PROSODY_BARE = new RegExp(
  `(?<=^|[、。はがをにでへも])(${K}{2,})、(どう、|(?=ふ|きょう|けい|ぎん|きん|かく|ひしゃ|おう|ぎょく|と|うま|りゅう|なり))`,
  'g',
);

function convertPieceAndModifiers(rest: string): string {
  const out = rest.replace(/\([1-9]{2}\)/g, '');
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

      if (file && rank) parts.push(`${fileRead(file)}${rankRead(rank)}`);
      if (sameAfterCoord || sameOnly) parts.push('どう');
      if (piecePart) parts.push(convertPieceAndModifiers(piecePart));
      return parts.join('、');
    },
  );

  result = result
    .replace(
      /([１-９1-9])([一二三四五六七八九])/g,
      (_, f: string, r: string) =>
        fileRead(f) + (fileRead(f) === rankRead(r) ? '、' : '') + rankRead(r),
    )
    .replace(/([１-９1-9])筋/g, (_, f: string) => fileRead(f).replace('ー', '') + 'すじ')
    .replace(/[▲☗]/g, '先手')
    .replace(/[△☖]/g, '後手')
    .replace(TERM_RE, (m) => TERM_MAP.get(m)!)
    .replace(KIN_RE, 'きん')
    .replace(KAKU_RE, 'かく')
    .replace(PIECE_END_RE, (_, p: string) => PIECE_END_MAP[p]);

  return result;
}

/**
 * Joins overly choppy commas inside a spoken move phrase so TTS engines
 * keep natural pitch accent across coordinates, "どう", and piece names.
 */
export function smoothSpokenProsody(text: string): string {
  return text
    .replace(
      PROSODY_SIDE,
      (_, s: string, c?: string, d1?: string, d2?: string) => `${s}、${c || ''}${d1 || d2 || ''}`,
    )
    .replace(PROSODY_BARE, (_, c: string, d: string) => c + (d ? 'どう' : ''))
    .replace(/……|…/g, '、');
}

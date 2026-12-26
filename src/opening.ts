import { Color, type Move, PieceType as P, Position, Square } from 'tsshogi';

const rookFiles = new Map([
  [5, '中飛車'],
  [6, '四間飛車'],
  [7, '三間飛車'],
  [8, '向かい飛車'],
]);

function normalized(square: Square, color: Color) {
  return color === Color.BLACK ? square : new Square(10 - square.file, 10 - square.rank);
}

function has(pos: Position, color: Color, file: number, rank: number, type: P) {
  const piece = pos.board.at(normalized(new Square(file, rank), color));
  return piece?.type === type && piece.color === color;
}

export function formations(pos: Position, color: Color) {
  const at = (file: number, rank: number, type: P) => has(pos, color, file, rank, type);
  const found: string[] = [];
  if (at(2, 8, P.KING)) {
    if (at(2, 7, P.SILVER) && at(3, 8, P.GOLD) && at(4, 7, P.GOLD)) found.push('銀冠');
    else if (at(3, 8, P.SILVER)) {
      if (at(4, 7, P.GOLD) && at(4, 9, P.GOLD) && at(4, 6, P.PAWN)) found.push('高美濃');
      else if (at(4, 9, P.GOLD)) found.push('美濃囲い');
    }
  }
  if (at(8, 8, P.KING) && at(7, 8, P.GOLD) && at(7, 7, P.SILVER) && at(6, 7, P.GOLD))
    found.push('金矢倉');
  if (at(7, 8, P.KING) && at(6, 8, P.SILVER) && at(5, 8, P.GOLD) && at(6, 9, P.GOLD))
    found.push('舟囲い');
  for (const [edge, inner] of [
    [1, 2],
    [9, 8],
  ]) {
    if (
      at(edge, 9, P.KING) &&
      (at(edge, 8, P.LANCE) || at(edge, 7, P.LANCE)) &&
      (at(inner, 8, P.SILVER) || at(inner, 8, P.GOLD))
    )
      found.push('穴熊');
  }
  for (const [file, label] of rookFiles) if (at(file, 8, P.ROOK)) found.push(label);
  return found;
}

export const castleStories: Record<string, [string, string]> = {
  美濃囲い: [
    '玉がすっぽり収まりましたね。',
    '美濃囲いです。玉の脇に銀、その銀を斜め後ろから金が支えています。',
  ],
  高美濃: [
    '玉を動かさず、なぜ金を上げるんですか？',
    '高美濃です。銀の上にも金が加わって、横からの攻めに加え、上からの攻めにも備えます。',
  ],
  銀冠: [
    '玉の頭に銀が乗りましたね。',
    '銀冠です。銀の斜め後ろを金で支え、玉の頭に厚みを作っています。',
  ],
  金矢倉: ['玉の右前に金銀が集まりましたね。', '金矢倉です。前に出た銀を二枚の金が支えています。'],
  舟囲い: [
    'こちらの守りはどうでしょう。',
    '舟囲いです。玉のすぐ右に銀、その銀の周りに金を配しています。',
  ],
  穴熊: [
    '玉が盤の隅まで入りましたね。',
    '穴熊です。香車を上げて空いた隅に玉が入り、隣の筋を金銀で固める形です。',
  ],
};

// These labels require an opening sequence from hirate. Recognizing a shape
// in a diagram alone cannot establish how the players reached it.
const boardKey = (sfen: string) => sfen.split(' ').slice(0, 3).join(' ');
const hirate = boardKey(new Position().sfen);

export function isHirate(sfen: string) {
  return boardKey(sfen) === hirate;
}

export function openingTracker(initialSfen: string) {
  const enabled = isHirate(initialSfen);
  const exchangedRookPawns = new Set<Color>();
  let bishopCapture: { square: string; type: P } | undefined;
  let opening: string | undefined;
  return (pos: Position, move: Move, ply: number) => {
    if (!enabled || ply > 30) return;
    const { color, from, to, pieceType, capturedPieceType } = move;
    if (!(from instanceof Square)) {
      bishopCapture = undefined;
      return;
    }
    const f = normalized(from, color),
      t = normalized(to, color);
    if (
      pieceType === P.ROOK &&
      capturedPieceType === P.PAWN &&
      f.file === 2 &&
      t.file === 2 &&
      t.rank === 4
    )
      exchangedRookPawns.add(color);
    if (
      exchangedRookPawns.has(color) &&
      pieceType === P.ROOK &&
      capturedPieceType === P.PAWN &&
      f.usi === '2d' &&
      t.usi === '3d'
    )
      opening = '横歩取り';
    else if (
      !opening &&
      bishopCapture?.square === to.usi &&
      capturedPieceType === bishopCapture.type
    )
      opening = '角交換';
    else if (
      !opening &&
      exchangedRookPawns.size === 2 &&
      has(pos, Color.BLACK, 7, 7, P.PAWN) &&
      has(pos, Color.WHITE, 7, 7, P.PAWN)
    )
      opening = '相掛かり';
    bishopCapture =
      pieceType === P.BISHOP && capturedPieceType === P.BISHOP
        ? { square: to.usi, type: move.promote ? P.HORSE : P.BISHOP }
        : undefined;
    return opening;
  };
}

export function silverPlan(pos: Position, move: Move, bishopExchange: boolean) {
  const { color, from, to, pieceType } = move;
  if (pieceType !== P.SILVER || !(from instanceof Square) || move.promote || move.capturedPieceType)
    return;
  if (!has(pos, color, 2, 8, P.ROOK)) return;
  const f = normalized(from, color).usi,
    t = normalized(to, color).usi;
  if (f === '2g' && t === '2f' && has(pos, color, 2, 5, P.PAWN))
    return [
      '棒銀',
      '飛車の前に銀を出しましたね。',
      '棒銀の形です。飛車、銀、歩が縦に並び、歩を突くと銀が後ろから利きます。',
    ];
  if (bishopExchange && f === '3g' && t === '4f' && has(pos, color, 3, 6, P.PAWN))
    return [
      '早繰り銀',
      '銀はどこを攻めるんですか？',
      '早繰り銀の形です。銀が斜め前にも利くので、' +
        (color === Color.BLACK ? '３' : '７') +
        '筋の歩を突いていく手があります。',
    ];
  if (bishopExchange && f === '4g' && t === '5f' && has(pos, color, 5, 7, P.PAWN))
    return [
      '腰掛け銀',
      '銀が真ん中に出ましたね。',
      '腰掛け銀です。５筋の歩が後ろから銀を支え、銀は中央から左右の斜め前に利きます。',
    ];
}

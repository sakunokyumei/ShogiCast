import {
  Color,
  formatMove,
  type Move,
  PieceType as P,
  type Position,
  Square,
  standardPieceName,
} from 'tsshogi';
import { PIECE_VALUE } from './moves';

/** A diagram and its spoken explanation share the same board facts, never future moves. */
export interface BoardGuide {
  label: string;
  text: string;
  arrows: [string, string][];
  escapes?: string[];
  blocks?: string[];
  response?: string;
  kind: 'check' | 'attack' | 'guard' | 'move';
}

export const at = (sq: Square) =>
  '１２３４５６７８９'[sq.file - 1] + '一二三四五六七八九'[sq.rank - 1];
export const pieceName = (type: P) =>
  type === P.ROOK
    ? '飛車'
    : type === P.KNIGHT
      ? '桂馬'
      : type === P.LANCE
        ? '香車'
        : type === P.PROM_PAWN
          ? 'と金'
          : standardPieceName(type);
const label = (pos: Position, sq: Square) => at(sq) + 'の' + pieceName(pos.board.at(sq)!.type);
const arrow = (from: Square, to: Square): [string, string] => [from.usi, to.usi];
const attacks = (pos: Position, to: Square, from: Square) =>
  pos.listAttackers(to).some((s) => s.equals(from));

function checkGuide(pos: Position, king: Square, replies: Move[]): BoardGuide {
  const attackers = pos.listAttackers(king).filter((s) => pos.board.at(s)?.color !== pos.color);
  const arrows = attackers.map((from) => arrow(from, king));
  const source = attackers.map((s) => label(pos, s)).join('と');
  const escapes = replies.filter((m) => m.pieceType === P.KING).map((m) => m.to.usi);
  const captures = replies.filter((m) => m.pieceType !== P.KING && m.capturedPieceType);
  const blocks = replies.length - escapes.length - captures.length;
  const blockSquares = [
    ...new Set(
      replies.filter((m) => m.pieceType !== P.KING && !m.capturedPieceType).map((m) => m.to.usi),
    ),
  ];
  let response: string;
  if (!replies.length) {
    const close = attackers.find(
      (s) => Math.max(Math.abs(s.rank - king.rank), Math.abs(s.file - king.file)) === 1,
    );
    const guard =
      close && pos.listAttackers(close).find((s) => pos.board.at(s)?.color !== pos.color);
    if (guard && close) {
      arrows.push(arrow(guard, close));
      response = label(pos, guard) + 'が' + at(close) + 'を支えていて、玉では取れません。';
    } else
      response =
        attackers.length > 1
          ? '両王手で、玉の逃げ場もありません。'
          : '玉の逃げ場がなく、王手を外す手もありません。';
  } else if (replies.length === 1) {
    const m = replies[0];
    response =
      formatMove(pos, m) +
      (m.pieceType === P.KING
        ? m.capturedPieceType
          ? 'と取るしかありません。'
          : 'と逃げるしかありません。'
        : m.capturedPieceType
          ? 'と王手の駒を取る一手です。'
          : 'と間に入れる一手です。');
  } else {
    const ways = [
      escapes.length && '玉を動かす手が' + escapes.length + '通り',
      captures.length && 'ほかの駒で取る手が' + captures.length + '通り',
      blocks && '合駒が' + blocks + '通り',
    ].filter(Boolean);
    response =
      ways.length > 1
        ? ways.join('、') + 'です。'
        : escapes.length
          ? '玉が動けるのは' + replies.map((m) => at(m.to)).join('、') + 'です。'
          : captures.length
            ? '王手の駒を取るしかありません。'
            : '合駒でしか防げません。';
  }
  return {
    kind: 'check',
    label: !replies.length ? '詰み' : attackers.length > 1 ? '両王手' : '王手',
    text:
      source +
      'が' +
      at(king) +
      'の玉に王手。' +
      (!replies.length ? '玉の逃げ場も合駒もありません。' : ''),
    arrows,
    escapes,
    blocks: blockSquares,
    response,
  };
}

export function boardGuide(
  before: Position,
  pos: Position,
  m: Move,
  targets: Square[],
  replies?: Move[],
): BoardGuide {
  const king = pos.board.findKing(pos.color);
  if (king && replies) return checkGuide(pos, king, replies);
  const from = m.from instanceof Square ? m.from : undefined;
  const to = m.to;
  const actor = label(pos, to);
  const own = pos.board.listSquaresByColor(m.color);
  const moveArrows = from ? [arrow(from, to)] : [];
  if (before.checked) {
    const oldKing = before.board.findKing(m.color)!;
    const checker = before
      .listAttackers(oldKing)
      .find((s) => before.board.at(s)?.color === pos.color);
    if (checker && m.pieceType !== P.KING && !m.capturedPieceType)
      return {
        kind: 'guard',
        label: '合駒',
        text:
          actor +
          'が' +
          label(pos, checker) +
          'と' +
          at(oldKing) +
          'の玉の間に入り、王手を防ぎました。',
        arrows: [arrow(checker, to)],
      };
    if (m.capturedPieceType)
      return {
        kind: 'guard',
        label: '王手を解除',
        text:
          actor +
          'が' +
          (checker?.equals(to) ? '王手をかけていた' : '') +
          pieceName(m.capturedPieceType) +
          'を取りました。',
        arrows: moveArrows,
      };
  }
  if (targets.length && m.pieceType !== P.KING) {
    const fork = targets.length > 1 && PIECE_VALUE[pos.board.at(targets[1])!.type] >= 300;
    const focus = targets.slice(0, fork ? 2 : 1);
    const text =
      actor +
      'が' +
      focus.map((t) => label(pos, t)).join('と') +
      (fork ? 'を同時に狙っています。' : 'に当たっています。');
    return {
      kind: 'attack',
      label: fork ? '両取り' : '狙い',
      text,
      arrows: focus.map((t) => arrow(to, t)),
    };
  }
  if (m.pieceType === P.KING) {
    const guards = pos.listAttackers(to).filter((s) => pos.board.at(s)?.color === m.color);
    const safe = guards.slice(0, 2);
    const nearby = own.filter(
      (s) =>
        !s.equals(to) &&
        Math.max(Math.abs(s.file - to.file), Math.abs(s.rank - to.rank)) === 1 &&
        [P.GOLD, P.SILVER].includes(pos.board.at(s)!.type),
    );
    const detail = safe.length
      ? safe.map((s) => label(pos, s)).join('と') + 'が' + at(to) + 'の玉を支えています。'
      : nearby.length
        ? at(to) + 'の玉の隣には' + label(pos, nearby[0]) + 'がいます。'
        : at(to) + 'の玉に、味方の駒の利きは届いていません。';
    return {
      kind: 'guard',
      label: '玉の守り',
      text: detail,
      arrows: safe.length ? safe.map((s) => arrow(s, to)) : moveArrows,
    };
  }
  // Opening a line through the vacated square, including a quiet pawn move.
  if (from) {
    for (const slider of pos.listAttackers(from)) {
      const piece = pos.board.at(slider)!;
      if (
        piece.color !== m.color ||
        slider.equals(to) ||
        ![P.ROOK, P.BISHOP, P.LANCE, P.HORSE, P.DRAGON].includes(piece.type)
      )
        continue;
      const df = Math.sign(from.file - slider.file),
        dr = Math.sign(from.rank - slider.rank);
      let end: Square = from;
      for (let k = 1; k <= 8; k++) {
        const s = new Square(from.file + df * k, from.rank + dr * k);
        if (!s.valid || !attacks(pos, s, slider)) break;
        if (pos.board.at(s)?.color === m.color) break;
        end = s;
        if (pos.board.at(s)) break;
      }
      if (end.equals(from)) continue;
      return {
        kind: pos.board.at(end) ? 'attack' : 'move',
        label: '開いた筋',
        text:
          at(from) + 'が空いて、' + label(pos, slider) + 'の利きが' + at(end) + 'まで通りました。',
        arrows: [arrow(slider, end)],
      };
    }
  }
  if (m.pieceType !== P.PAWN) {
    const friends = own.filter(
      (s) => !s.equals(to) && attacks(pos, s, to) && (!from || !attacks(before, s, from)),
    );
    const value = (s: Square) =>
      PIECE_VALUE[pos.board.at(s)!.type] + (pos.board.hasPower(s, pos.color) ? 16000 : 0);
    const guard = friends.sort((a, b) => value(b) - value(a))[0];
    if (guard)
      return {
        kind: 'guard',
        label: '守り',
        text: actor + 'の利きが' + label(pos, guard) + 'に届きました。',
        arrows: [arrow(to, guard)],
      };
  }
  if (pos.board.at(to)?.type === P.PAWN) {
    const ahead = new Square(to.file, to.rank + (pos.color === Color.WHITE ? -1 : 1));
    if (ahead.valid)
      return {
        kind: 'move',
        label: '歩の利き',
        text: actor + 'が' + at(ahead) + 'に利いています。',
        arrows: [arrow(to, ahead)],
      };
  }
  return {
    kind: 'move',
    label: from ? '移動' : '駒打ち',
    text: from
      ? at(from) + 'から' + at(to) + 'へ' + pieceName(m.pieceType) + 'を動かしました。'
      : at(to) + 'に' + pieceName(m.pieceType) + 'を打ちました。',
    arrows: moveArrows,
  };
}

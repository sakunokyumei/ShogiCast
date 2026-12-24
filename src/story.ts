import {
  Color,
  handPieceTypes,
  Position,
  Square,
  standardPieceName,
  unpromotedPieceType,
} from 'tsshogi';
import type { SanitizedGameTimeline as Game, PersonaId } from './types';

interface PieceLife {
  label: string;
  events: { ply: number; label: string }[];
  ambiguous: boolean;
}
export function remember(game: Game) {
  const pos = Position.newBySFEN(game.initialSfen)!;
  const pieces: PieceLife[] = [];
  function make(label: string) {
    const piece: PieceLife = { label, events: [], ambiguous: false };
    pieces.push(piece);
    return piece;
  }
  const board = new Map<string, PieceLife>();
  const hands = new Map<string, PieceLife[]>();
  for (const sq of pos.board.listNonEmptySquares()) {
    const p = pos.board.at(sq)!;
    board.set(
      sq.usi,
      make(
        '１２３４５６７８９'[sq.file - 1] +
          '一二三四五六七八九'[sq.rank - 1] +
          'の' +
          standardPieceName(p.type),
      ),
    );
  }
  for (const side of [Color.BLACK, Color.WHITE])
    for (const type of handPieceTypes) {
      const pool: PieceLife[] = [];
      for (let n = 0; n < pos.hand(side).count(type); n++)
        pool.push(
          make(
            (side === Color.BLACK ? '先' : '後') +
              '手の持ち駒・' +
              standardPieceName(type) +
              (n + 1),
          ),
        );
      hands.set(side + type, pool);
    }
  const links: string[] = [];
  const actors: PieceLife[] = [];
  const vacated = new Map<string, number>();
  for (const [i, entry] of game.positions.slice(1).entries()) {
    const m = pos.createMoveByUSI(entry.lastMoveUsi!)!;
    const ply = i + 1,
      drop = !(m.from instanceof Square);
    const pool = hands.get(m.color + m.pieceType);
    if (drop && pool && pool.length > 1) for (const p of pool) p.ambiguous = true;
    const piece = m.from instanceof Square ? board.get(m.from.usi)! : pool!.shift()!;
    actors.push(piece);
    const previous = piece.events.at(-1)?.ply;
    const target = board.get(m.to.usi);
    const label = standardPieceName(m.pieceType);
    const vacant = vacated.get(m.to.usi);
    links[i] = '';
    if (drop && previous && !piece.ambiguous)
      links[i] = previous + '手目に取った' + label + 'が、ここで盤上に戻りました。';
    else if (previous && ply - previous >= 8 && !piece.ambiguous)
      links[i] =
        previous + '手目以来、' + (ply - previous) + '手ぶりにこの' + label + 'が動きました。';
    else if (vacant && ply - vacant >= 6)
      links[i] = vacant + '手目に空いた場所に、今度は' + label + 'が入りました。';
    if (target) {
      target.events.push({ ply, label: '取られて持ち駒に' });
      hands.get(m.color + unpromotedPieceType(m.capturedPieceType!))!.push(target);
    }
    if (m.from instanceof Square) {
      board.delete(m.from.usi);
      vacated.set(m.from.usi, ply);
    }
    vacated.delete(m.to.usi);
    board.set(m.to.usi, piece);
    piece.events.push({
      ply,
      label: drop ? '再登場' : m.promote ? '成り' : target ? '駒取り' : '移動',
    });
    pos.doMove(m);
  }
  return {
    pieces: pieces.filter((p) => p.events.length).sort((a, b) => b.events.length - a.events.length),
    actors,
    links,
  };
}

export function callback(text: string, persona: PersonaId) {
  return text
    ? {
        hot: 'ここで注目です！',
        class: '前の局面を思い出しましょう。',
        study: '手順をたどると、',
        tv: '',
      }[persona] + text
    : '';
}

export function profile(games: Game[], side: Color) {
  let moves = 0,
    checks = 0,
    captures = 0,
    drops = 0,
    promotions = 0;
  for (const game of games) {
    const pos = Position.newBySFEN(game.initialSfen)!;
    for (const entry of game.positions.slice(1)) {
      const m = pos.createMoveByUSI(entry.lastMoveUsi!)!;
      if (pos.color === side) {
        moves++;
        if (entry.isCheck) checks++;
        if (m.capturedPieceType) captures++;
        if (!(m.from instanceof Square)) drops++;
        if (m.promote) promotions++;
      }
      pos.doMove(m);
    }
  }
  const title = !moves
    ? '着手なし'
    : checks * 10 >= moves
      ? '王手を多くかける型'
      : drops * 5 >= moves
        ? '持ち駒活用型'
        : captures * 4 >= moves
          ? '駒交換型'
          : '盤上の駒を動かす型';
  return {
    title,
    moves,
    counts: { 王手: checks, 駒取り: captures, 駒打ち: drops, 成り: promotions },
  };
}

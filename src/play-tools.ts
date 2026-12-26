import { Color, formatKIFMove, formatMove, type Move, PieceType, Position, Square } from 'tsshogi';
import { at, type BoardGuide, boardGuide, pieceName } from './board-guide';
import { listLegalMoves, PIECE_VALUE } from './moves';
import { type PlayState, STARTPOS_SFEN } from './play-state';

export interface HintStep {
  move: string;
  usi: string;
  sfen: string;
  idea: string;
  effect: string;
  guide: BoardGuide;
}

// Derive every diagram from a legal prefix. A hint never edits the game or
// consults the next move of the recorded line.
export function hintSteps(sfen: string, line: string[]): HintStep[] {
  const steps: HintStep[] = [];
  const pos = Position.newBySFEN(sfen);
  if (!pos) return steps;
  for (const usi of line.slice(0, 5)) {
    const m = pos.createMoveByUSI(usi);
    if (!m || m.usi !== usi || !pos.isValidMove(m)) break;
    const before = pos.clone();
    const move = formatMove(pos, m);
    pos.doMove(m, { ignoreValidation: true });
    const source = m.from instanceof Square ? at(m.from) + 'の' : '持ち駒の';
    const idea =
      source +
      pieceName(m.pieceType) +
      'に注目。' +
      (before.checked
        ? '王手を外す方法を探しましょう。'
        : pos.checked
          ? '王手をかけられる場所はどこでしょう？'
          : m.capturedPieceType
            ? '相手のどの駒を取れますか？'
            : m.promote
              ? '敵陣で駒を成る手があります。'
              : m.from instanceof Square
                ? '動かした後、どこに利きが届くでしょう？'
                : 'どこに打つと働くでしょう？');
    const arrow: [string, string][] = m.from instanceof Square ? [[m.from.usi, m.to.usi]] : [];
    const guide: BoardGuide = {
      kind: 'move',
      text: move,
      label: '候補手',
      arrows: arrow,
      escapes: [m.to.usi],
    };
    const attack = pos.clone();
    attack.setColor(m.color);
    const targets = pos.board
      .listSquaresByColor(pos.color)
      .filter((to) => {
        if (pos.board.at(to)?.type === PieceType.KING) return false;
        const next = attack.createMove(m.to, to);
        return next && (attack.isValidMove(next) || attack.isValidMove(next.withPromote()));
      })
      .sort((a, b) => PIECE_VALUE[pos.board.at(b)!.type] - PIECE_VALUE[pos.board.at(a)!.type]);
    const detail = boardGuide(
      before,
      pos,
      m,
      targets,
      pos.checked ? listLegalMoves(pos) : undefined,
    );
    const effect =
      (m.capturedPieceType && !before.checked
        ? pieceName(m.capturedPieceType) + 'を取ります。'
        : '') +
      (detail.label === '詰み' ? '詰みです。' : detail.text) +
      (detail.response ?? '');
    steps.push({ move, usi, sfen: pos.sfen, idea, effect, guide });
  }
  return steps;
}

// A KIF with no player metadata and no invented clock values. A resignation
// made during the opponent's turn cannot be represented as a normal KIF move.
export function playKif(state: PlayState) {
  const rows = ['手合割：平手', '手数----指手---------消費時間--'];
  const pos = Position.newBySFEN(STARTPOS_SFEN)!;
  let prev: Move | undefined;
  for (const usi of state.movesUsi) {
    const move = pos.createMoveByUSI(usi);
    if (!move || !pos.doMove(move)) throw Error('棋譜の手順を確認できません。');
    rows.push(rows.length - 1 + ' ' + formatKIFMove(move, { prev }));
    prev = move;
  }
  const n = state.movesUsi.length;
  const result =
    state.status === 'checkmate'
      ? '詰み'
      : state.status === 'repetition'
        ? '千日手'
        : state.status === 'resigned' && state.winner !== state.turn
          ? '投了'
          : '';
  if (result) rows.push(n + 1 + ' ' + result);
  if (state.winner)
    rows.push('まで' + n + '手で' + (state.winner === Color.BLACK ? '先手' : '後手') + 'の勝ち');
  return rows.join('\r\n') + '\r\n';
}

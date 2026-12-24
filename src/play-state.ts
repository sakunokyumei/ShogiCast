import { type Color, formatMove, Position, reverseColor } from 'tsshogi';
import { listLegalMoves } from './moves';

export const STARTPOS_SFEN = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

export type PlayStatus = 'playing' | 'checkmate' | 'repetition' | 'resigned';

export interface PlayState {
  sfen: string;
  turn: Color;
  movesUsi: string[];
  movesJa: string[];
  lastMove?: string;
  status: PlayStatus;
  winner?: Color;
  repetitionCounts: Record<string, number>;
}

export function positionKey(sfen: string): string {
  return sfen.split(' ').slice(0, 3).join(' ');
}

export function createPlayState(): PlayState {
  const pos = Position.newBySFEN(STARTPOS_SFEN)!;
  return {
    sfen: STARTPOS_SFEN,
    turn: pos.color,
    movesUsi: [],
    movesJa: [],
    status: 'playing',
    repetitionCounts: { [positionKey(STARTPOS_SFEN)]: 1 },
  };
}

export function applyPlayMove(state: PlayState, usi: string): PlayState {
  if (state.status !== 'playing') {
    throw new Error('この対局はすでに終了しています。');
  }
  const pos = Position.newBySFEN(state.sfen);
  if (!pos) {
    throw new Error('無効な局面です。');
  }
  const move = pos.createMoveByUSI(usi);
  if (!move || !pos.isValidMove(move)) {
    throw new Error('反則または不正な指し手です: ' + usi);
  }
  const movedColor = pos.color;
  const label = formatMove(pos, move);
  if (!pos.doMove(move)) {
    throw new Error('指し手を適用できません: ' + usi);
  }
  const sfen = pos.sfen;
  const key = positionKey(sfen);
  const count = (state.repetitionCounts[key] ?? 0) + 1;
  const repetitionCounts = { ...state.repetitionCounts, [key]: count };
  const legalCount = listLegalMoves(pos).length;
  let status: PlayStatus = 'playing';
  let winner: Color | undefined;
  if (legalCount === 0) {
    status = 'checkmate';
    winner = movedColor;
  } else if (count >= 4) {
    status = 'repetition';
  }
  return {
    sfen,
    turn: pos.color,
    movesUsi: [...state.movesUsi, move.usi],
    movesJa: [...state.movesJa, label],
    lastMove: move.usi,
    status,
    ...(winner ? { winner } : {}),
    repetitionCounts,
  };
}

export function undoPlayMoves(state: PlayState, count = 1): PlayState {
  const n = Math.max(0, Math.round(count));
  const keep = Math.max(0, state.movesUsi.length - n);
  let next = createPlayState();
  for (let i = 0; i < keep; i++) {
    next = applyPlayMove(next, state.movesUsi[i]);
  }
  return next;
}

export function resignPlay(state: PlayState, side?: Color): PlayState {
  const loser = side ?? state.turn;
  return {
    ...state,
    status: 'resigned',
    winner: reverseColor(loser),
  };
}

export function toUsiRecord(state: PlayState): string {
  return state.movesUsi.length
    ? 'position startpos moves ' + state.movesUsi.join(' ')
    : 'position startpos';
}

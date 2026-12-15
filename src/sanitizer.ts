import {
  Color,
  detectRecordFormat,
  handPieceTypes,
  importCSA,
  importJKFString,
  importKI2,
  importKIF,
  isKnownSpecialMove,
  isPromotable,
  Move,
  MoveType,
  movableDirections,
  PieceType,
  Position,
  RecordFormatType,
  resolveMoveType,
  reverseColor,
  Record as ShogiRecord,
  Square,
} from 'tsshogi';
import type { HighlightCandidate, SanitizedGameTimeline } from './types';

export const MAX_GAME_BYTES = 8 * 1024 * 1024;
export const PIECE_VALUE: Record<PieceType, number> = {
  [PieceType.PAWN]: 100,
  [PieceType.LANCE]: 320,
  [PieceType.KNIGHT]: 360,
  [PieceType.SILVER]: 500,
  [PieceType.GOLD]: 560,
  [PieceType.BISHOP]: 820,
  [PieceType.ROOK]: 980,
  [PieceType.KING]: 15000,
  [PieceType.PROM_PAWN]: 540,
  [PieceType.PROM_LANCE]: 530,
  [PieceType.PROM_KNIGHT]: 540,
  [PieceType.PROM_SILVER]: 550,
  [PieceType.HORSE]: 1120,
  [PieceType.DRAGON]: 1300,
};

/**
 * Decodes binary file buffers automatically supporting both UTF-8 and Shift_JIS (.kif files).
 */
export function decodeRecordBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('shift-jis').decode(bytes);
  }
}

function parseToRecord(rawText: string): ShogiRecord {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('棋譜テキストが空です。 / Record text is empty.');
  }

  const format = detectRecordFormat(trimmed);
  let result: ShogiRecord | Error;

  switch (format) {
    case RecordFormatType.KIF:
      result = importKIF(trimmed);
      break;
    case RecordFormatType.KI2:
      result = importKI2(trimmed);
      break;
    case RecordFormatType.CSA:
      result = importCSA(trimmed);
      break;
    case RecordFormatType.JKF:
      result = importJKFString(trimmed);
      break;
    case RecordFormatType.USI:
      result = ShogiRecord.newByUSI(trimmed);
      break;
    case RecordFormatType.USEN:
      result = ShogiRecord.newByUSEN(trimmed);
      break;
    case RecordFormatType.SFEN: {
      const pos = Position.newBySFEN(trimmed);
      if (!pos) throw new Error('無効なSFEN文字列です。 / Invalid SFEN string.');
      result = new ShogiRecord(pos);
      break;
    }
    default:
      result = importKIF(trimmed);
      if (result instanceof Error) result = importKI2(trimmed);
      if (result instanceof Error) result = importCSA(trimmed);
      if (result instanceof Error) result = ShogiRecord.newByUSI(trimmed);
      break;
  }

  if (result instanceof Error) {
    throw new Error(`棋譜の読み込みに失敗しました: ${result.message}`);
  }
  if (
    !result.moves.some((n) => n.move instanceof Move) &&
    format !== RecordFormatType.SFEN &&
    format !== RecordFormatType.USI
  ) {
    throw new Error('指し手を読み取れません。棋譜の形式を確認してください。');
  }
  return result;
}

function kingDistance(a: Square, b: Square): number {
  return Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
}

/**
 * Enumerates legal candidate moves for a position (fast tactical scan for smartphones).
 */
export function listLegalMoves(pos: Position): Move[] {
  const moves: Move[] = [];
  const side = pos.color;

  // Board piece moves
  for (const from of pos.board.listNonEmptySquares()) {
    const piece = pos.board.at(from);
    if (!piece || piece.color !== side) continue;
    for (const dir of movableDirections(piece)) {
      const slide = resolveMoveType(piece, dir) === MoveType.LONG;
      for (let to = from.neighbor(dir); to.valid; to = to.neighbor(dir)) {
        const target = pos.board.at(to);
        if (target?.color === side || target?.type === PieceType.KING) break;
        const base = pos.createMove(from, to)!;
        if (isPromotable(piece.type)) {
          const prom = base.withPromote();
          if (pos.isValidMove(prom)) moves.push(prom);
        }
        if (pos.isValidMove(base)) moves.push(base);
        if (!slide || target) break;
      }
    }
  }

  // Hand drops (limit pawn drops to non-occupied files quickly via isValidMove)
  const hand = pos.hand(side);
  for (const pt of handPieceTypes) {
    if (hand.count(pt) <= 0) continue;
    for (const to of Square.all) {
      if (pos.board.at(to)) continue;
      const drop = pos.createMove(pt, to);
      if (drop && pos.isValidMove(drop)) {
        moves.push(drop);
      }
    }
  }

  return moves;
}

function scoreMoveTactically(pos: Position, move: Move): number {
  let score = 0;
  const enemyColor = reverseColor(pos.color);
  const enemyKing = pos.board.findKing(enemyColor);
  const ownKing = pos.board.findKing(pos.color);

  if (move.capturedPieceType) {
    score += PIECE_VALUE[move.capturedPieceType] * 1.15;
  }
  if (move.promote) {
    score += 320;
  }
  if (!(move.from instanceof Square)) {
    // Drop move
    score += 110;
  }
  if (enemyKing) {
    const dist = kingDistance(move.to, enemyKing);
    if (dist === 1) score += 450;
    else if (dist === 2) score += 220;
  }
  if (ownKing && kingDistance(move.to, ownKing) <= 2 && move.capturedPieceType) {
    score += 240; // Defensive recapture near own King
  }

  const clone = pos.clone();
  if (clone.doMove(move)) {
    if (clone.checked) {
      score += 480;
    }
    // Penalize hanging destination square slightly unless checking
    const enemyAttackers = clone.board.hasPower(move.to, enemyColor);
    const ownDefenders = clone.board.hasPower(move.to, pos.color);
    if (enemyAttackers && !ownDefenders) {
      score -= PIECE_VALUE[move.pieceType] * 0.55;
    }
  }
  return score;
}

/**
 * Picks a sharp alternative move + 1-ply opponent reply for a turning-point position.
 */
export function suggestAlternativeLine(pos: Position, actualUsi: string): string[] {
  const legal = listLegalMoves(pos);
  let bestAlt: Move | null = null;
  let bestScore = -Infinity;

  for (const m of legal) {
    if (m.usi === actualUsi) continue;
    // Avoid trivial unpromoted versions of the exact same move unless meaningful
    if (actualUsi === m.usi + '+') continue;
    const s = scoreMoveTactically(pos, m);
    if (s > bestScore) {
      bestScore = s;
      bestAlt = m;
    }
  }

  if (!bestAlt) return [];

  const line = [bestAlt.usi];
  const nextPos = pos.clone();
  if (nextPos.doMove(bestAlt)) {
    const replies = listLegalMoves(nextPos);
    let topReply: Move | null = null;
    let topReplyScore = -Infinity;
    for (const r of replies) {
      const rs = scoreMoveTactically(nextPos, r);
      if (rs > topReplyScore) {
        topReplyScore = rs;
        topReply = r;
      }
    }
    if (topReply) line.push(topReply.usi);
  }
  return line;
}

/**
 * Privacy-by-Design parser & highlight detector:
 * Parses KIF / KI2 / CSA / JKF / USI / SFEN, immediately discards ALL player names,
 * tournament headers, dates, venues, and private comments, and extracts Top 3 turning points.
 */
export function parseAndSanitizeGame(
  input: string | ArrayBuffer | Uint8Array,
): SanitizedGameTimeline {
  if (
    (typeof input === 'string' ? new TextEncoder().encode(input).byteLength : input.byteLength) >
    MAX_GAME_BYTES
  )
    throw Error('棋譜は8 MiB以下にしてください。');
  const text = typeof input === 'string' ? input : decodeRecordBuffer(input);
  const rawRecord = parseToRecord(text);

  // Extract ONLY bare board SFENs and USI moves; metadata & comments are never copied.
  const initialSfen = rawRecord.initialPosition.sfen;
  const replay = Position.newBySFEN(initialSfen);
  if (!replay) {
    throw new Error('初期局面の復元に失敗しました。');
  }

  const last = rawRecord.moves.at(-1)?.move;
  const endings: Record<string, string> = {
    resign: '投了',
    mate: '詰み',
    timeout: '時間切れ',
    draw: '引き分け',
    repetitionDraw: '千日手',
    interrupt: '中断',
    impass: '持将棋',
    foulWin: '反則勝ち',
    foulLose: '反則負け',
    enteringOfKing: '入玉宣言',
    maxMoves: '手数上限',
    winByDefault: '不戦勝',
    loseByDefault: '不戦敗',
  };
  const ending = last && isKnownSpecialMove(last) ? endings[last.type] : undefined;
  const moveNodes = rawRecord.moves.filter((n) => n.move instanceof Move);
  const usiHistory: string[] = moveNodes.map((n) => (n.move as Move).usi);
  const totalPlies = usiHistory.length;

  const positions: SanitizedGameTimeline['positions'] = [];
  const rawCandidates: Array<HighlightCandidate> = [];

  for (let i = 0; i <= totalPlies; i++) {
    const sfen = replay.sfen;
    const lastMoveUsi = i > 0 ? usiHistory[i - 1] : undefined;
    const nextActualMovesUsi = usiHistory.slice(i, i + 3);
    const isCheck = replay.checked;

    positions.push({
      ply: i,
      sfen,
      lastMoveUsi,
      nextActualMovesUsi,
      isCheck,
    });

    if (i < totalPlies) {
      const actualMove = replay.createMoveByUSI(usiHistory[i]);
      if (actualMove && replay.isValidMove(actualMove)) {
        // Evaluate dramatic potential for turning-point highlight (from ply 14 onwards, or all if short game)
        const minPly = totalPlies >= 24 ? 14 : 0;
        if (i >= minPly) {
          let drama = 0;
          let reasonJa = '中盤の分岐点';
          let reasonEn = 'Key tactical turning point';

          const enemyKing = replay.board.findKing(reverseColor(replay.color));
          const isDrop = !(actualMove.from instanceof Square);
          const isMajor =
            actualMove.pieceType === PieceType.ROOK ||
            actualMove.pieceType === PieceType.BISHOP ||
            actualMove.pieceType === PieceType.DRAGON ||
            actualMove.pieceType === PieceType.HORSE;

          if (replay.checked) {
            drama += 260;
            reasonJa = '王手への応接・しのぎの急所';
            reasonEn = 'Crucial defense against check';
          }
          if (actualMove.capturedPieceType) {
            const capVal = PIECE_VALUE[actualMove.capturedPieceType];
            drama += capVal * 0.65;
            if (capVal >= 800) {
              reasonJa = '大駒がぶつかる激戦局面';
              reasonEn = 'Major piece clash';
            }
          }
          if (actualMove.promote) {
            drama += 240;
            if (isMajor) {
              drama += 200;
              reasonJa = '大駒成り込みの勝負所';
              reasonEn = 'Decisive major piece promotion';
            }
          }
          if (isDrop && enemyKing && kingDistance(actualMove.to, enemyKing) <= 2) {
            drama += 420;
            reasonJa = '相手玉に迫る鋭い駒打ち';
            reasonEn = 'Sharp attacking drop near enemy King';
          } else if (enemyKing && kingDistance(actualMove.to, enemyKing) <= 2) {
            drama += 310;
            reasonJa = '終盤・寄せの勝負手';
            reasonEn = 'Endgame attacking sequence';
          }

          // Check if next move is a big recapture / sacrifice!
          const afterPos = replay.clone();
          if (afterPos.doMove(actualMove)) {
            if (afterPos.checked) {
              drama += 290;
              reasonJa = '鋭い王手で迫る勝負所';
              reasonEn = 'Tactical check opportunity';
            }
            if (i + 1 < totalPlies) {
              const replyMove = afterPos.createMoveByUSI(usiHistory[i + 1]);
              if (
                replyMove &&
                replyMove.capturedPieceType &&
                replyMove.to.equals(actualMove.to) &&
                isMajor
              ) {
                drama += 550;
                reasonJa = '大駒切りの強手・最大の山場';
                reasonEn = 'Brilliant major piece sacrifice';
              }
            }
          }

          // Favor mid-late game climax slightly
          if (i >= 45 && i <= 115) drama += 140;

          rawCandidates.push({
            ply: i + 1,
            sfen,
            lastMove: lastMoveUsi,
            actual: nextActualMovesUsi,
            alt: [], // computed lazily only for top 3 picks to stay < 30ms!
            score: drama,
            reasonJa,
            reasonEn,
          });
        }

        replay.doMove(actualMove);
      } else {
        throw new Error(`${i + 1}手目を指せません。棋譜を確認してください。`);
      }
    }
  }

  // Sort candidates by drama score and pick up to Top 3 spaced >= 6 plies apart
  rawCandidates.sort((a, b) => b.score - a.score);
  const highlights: HighlightCandidate[] = [];
  for (const cand of rawCandidates) {
    if (highlights.length >= 3) break;
    if (highlights.some((h) => Math.abs(h.ply - cand.ply) < 6)) continue;
    const pos = Position.newBySFEN(cand.sfen);
    cand.alt = pos ? suggestAlternativeLine(pos, cand.actual[0]) : [];
    highlights.push(cand);
  }
  highlights.sort((a, b) => a.ply - b.ply);

  return {
    ending,
    initialSfen,
    totalPlies,
    positions,
    highlights,
  };
}

export function getSideLabel(color: Color, lang: 'ja' | 'en' = 'ja'): string {
  if (lang === 'en') {
    return color === Color.BLACK ? 'Sente (Black ☗)' : 'Gote (White ☖)';
  }
  return color === Color.BLACK ? '先手番（▲）' : '後手番（△）';
}

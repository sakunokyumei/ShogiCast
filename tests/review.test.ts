import { Color, handPieceTypes, Position, Square } from 'tsshogi';
import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { commentary, describeGame, formations, judgement } from '../src/broadcast';
import { PUBLIC_DOMAIN_SAMPLES, SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { listLegalMoves, parseAndSanitizeGame } from '../src/sanitizer';

describe('whole-game broadcast', () => {
  it('describes every ply and detects the side pawn capture and final promotion', () => {
    const frames = describeGame(parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO));
    expect(frames).toHaveLength(36);
    expect(frames[0].explanation).toContain('角道');
    expect(frames[14].theme).toContain('横歩取り');
    expect(frames[35].explanation).toContain('馬');
    expect(frames[35].end).toContain('ここまで');
    frames.forEach((frame, i) => {
      expect(frame.explanation.length).toBeGreaterThan(5);
      const lines = commentary(frame, i + 1, 'tv');
      expect(lines[0].speechText).toContain(i + 1 + '手目');
      expect(lines).toHaveLength(frame.important ? 2 : 1);
    });
  });

  it('only keeps a known ending, correctly identifying the player who resigned', () => {
    const record = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO + '  37 投了\n*秘密のメモ');
    expect(record.ending).toBe('投了');
    expect(describeGame(record).at(-1)?.end).toContain('先手の投了で、後手の勝ち');
    expect(JSON.stringify(record)).not.toContain('秘密');
  });

  it('recognizes castle and rook shapes from either side', () => {
    const pos = Position.newBySFEN('3g5/1ks2r3/9/9/9/9/9/3R2SK1/5G3 b - 1')!;
    for (const color of [Color.WHITE, Color.BLACK]) {
      expect(formations(pos, color)).toEqual(['美濃囲い', '四間飛車']);
    }
  });

  it('checks actual mates, misses and the side of the score', () => {
    const sfen = '4k4/9/4G4/9/9/9/9/9/4K4 b G 1';
    const mate = analyse(sfen, 'G*5b');
    expect(mate.mate).toBe(true);
    expect(mate.loss).toBe(0);
    expect(analyse(sfen, '5i5h').missedMate).toBe(true);
    const gote = analyse('4k4/9/9/9/9/9/4g4/9/4K4 w g 1', 'G*5h');
    expect(gote.mate).toBe(true);
    expect(gote.score).toBe(-mate.score);
  });

  it('shows a three-ply mate and a legal variation leading to checkmate', () => {
    const sfen = '8k/6S2/9/9/9/9/9/9/4K4 b 2G 1';
    const a = analyse(sfen, '5i5h');
    expect(a.forcedThree).toBe(true);
    expect(judgement(a)).toContain('三手詰め');
    const pos = Position.newBySFEN(sfen)!;
    expect(a.bestLine).toHaveLength(3);
    for (const usi of a.bestLine) expect(pos.doMove(pos.createMoveByUSI(usi)!)).toBe(true);
    expect(pos.checked).toBe(true);
    expect(listLegalMoves(pos)).toHaveLength(0);
  });

  it('accounts for recaptures when both bishop diagonals open', () => {
    const game = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO);
    for (const entry of game.positions.slice(0, 10)) {
      expect(judgement(analyse(entry.sfen, entry.nextActualMovesUsi[0]))).toBe('');
    }
  });

  it('matches exhaustive move validation across the supplied study positions', () => {
    for (const { card } of PUBLIC_DOMAIN_SAMPLES) {
      const pos = Position.newBySFEN(card.sfen)!;
      const expected = new Set<string>();
      for (const from of [...pos.board.listSquaresByColor(pos.color), ...handPieceTypes]) {
        for (const to of Square.all) {
          const move = pos.createMove(from, to);
          if (!move) continue;
          if (pos.isValidMove(move)) expected.add(move.usi);
          if (from instanceof Square && pos.isValidMove(move.withPromote()))
            expected.add(move.usi + '+');
        }
      }
      expect(new Set(listLegalMoves(pos).map((m) => m.usi))).toEqual(expected);
    }
  });
});

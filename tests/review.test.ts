import { Color, handPieceTypes, Position, Square } from 'tsshogi';
import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { commentary, describeGame, formations, judgement } from '../src/broadcast';
import { broadcastTiming, moveTimeLabel, quietOpening, speechWindow } from '../src/review-timing';
import { PUBLIC_DOMAIN_SAMPLES, SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { listLegalMoves, parseAndSanitizeGame } from '../src/sanitizer';
import { studioDialogue } from '../src/studio-dialogue';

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

  it('only recognizes horizontal pawn openings with the preceding opening exchanges', () => {
    const frames = describeGame(parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO));
    expect(frames[13].theme).toBe('');
    expect(frames[14].theme).toContain('横歩取り');
    const fragment = parseAndSanitizeGame(
      'position sfen 4k4/9/9/6pR1/9/9/9/9/4K4 b - 1 moves 2d3d',
    );
    expect(describeGame(fragment)[0].theme).toBe('');
  });

  it('follows a climbing silver and reports the rook-pawn support', () => {
    const game = parseAndSanitizeGame(
      'position startpos moves 2g2f 8c8d 2f2e 8d8e 3i3h 1c1d 3h2g 9c9d 2g2f 4c4d',
    );
    const frames = describeGame(game);
    expect(frames[7].theme).toBe('');
    expect(frames[8].theme).toContain('先手棒銀');
    expect(studioDialogue(frames, [], 9, 'tv', 'live')[1].text).toContain('飛車、銀、歩');
  });

  it('explains a newly opened rook line without reporting attacks from a pinned silver', () => {
    const discovery = parseAndSanitizeGame(
      'position sfen 4k4/9/8r/9/9/8S/9/8R/4K4 b - 1 moves 1f2e 1c2c',
    );
    const frames = describeGame(discovery);
    expect(studioDialogue(frames, [], 1, 'tv', 'live')[1].text).toContain(
      '１八の飛車の利きが通り、１三の飛車に当たりました',
    );

    const pin = parseAndSanitizeGame('position sfen k3r4/9/9/9/3g5/9/4S4/9/4K4 b - 1 moves 5g5f');
    expect(describeGame(pin)[0].target).toBeUndefined();
  });

  it('distinguishes actual check from the additional rook threat', () => {
    const game = parseAndSanitizeGame('position sfen 4k4/9/6r2/9/9/9/9/9/4K4 b B 1 moves B*4b');
    const [frame] = describeGame(game);
    expect(frame.check).toBe(true);
    expect(frame.mate).toBe(false);
    expect(frame.explanation).toContain('３三の飛車にも利いています');
  });

  it('associates a recorded duration with the move that reached its position', () => {
    const game = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO);
    expect(game.positions[0]).not.toHaveProperty('lastMoveElapsedMs');
    expect(game.positions[13]).not.toHaveProperty('lastMoveElapsedMs');
    expect(game.positions[15].lastMoveElapsedMs).toBe(41000);
    expect(game.positions[16].lastMoveElapsedMs).toBe(2000);
    expect(moveTimeLabel(game.positions[17].lastMoveElapsedMs)).toBe('消費時間 1分17秒');
  });

  it('keeps an explicit zero-second move and ignores times on KIF variations', () => {
    const kifu = `手合割：平手
手数----指手---------消費時間--
1 ７六歩(77) ( 0:03/00:00:03)
2 ３四歩(33) ( 0:00/00:00:00)
3 ２六歩(27)
変化：3手
3 ６六歩(67) ( 0:00/00:00:03)
`;
    const timed = parseAndSanitizeGame(kifu);
    expect(timed.positions.map((entry) => entry.lastMoveElapsedMs)).toEqual([
      undefined,
      3000,
      0,
      undefined,
    ]);

    const csa = parseAndSanitizeGame('PI\n+\n+7776FU,T0\n-3334FU\nT1.25\n%TORYO');
    expect(csa.positions.map((entry) => entry.lastMoveElapsedMs)).toEqual([undefined, 0, 1250]);
    expect(moveTimeLabel(csa.positions[2].lastMoveElapsedMs)).toBe('消費時間 1.25秒');
  });

  it('skips routine opening commentary and uses recorded durations exactly', () => {
    const frames = describeGame(parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO));
    expect(quietOpening(frames[0], 1, true)).toBe(false);
    expect(broadcastTiming(undefined, true, false, 6400, 5).canInterrupt).toBe(false);
    expect(quietOpening(frames[0], 1, false)).toBe(false);
    expect(quietOpening(frames[14], 15, true)).toBe(false);
    expect(quietOpening(frames[15], 16, true)).toBe(true);
    expect(quietOpening(frames[15], 16, true, undefined, 77_000)).toBe(false);
    const quick = broadcastTiming(2000, false, false, 6400, 1);
    const longThink = broadcastTiming(120_000, false, false, 6400, 1);
    expect(quick).toEqual({ delay: 2000, canInterrupt: true, recorded: true });
    expect(longThink.delay).toBe(120_000);
    expect(broadcastTiming(120_000, false, true, 6400, 5).delay).toBe(120_000);
    expect(broadcastTiming(0, false, true, 6400, 1).delay).toBe(0);
    expect(broadcastTiming(undefined, false, false, 6400, 1)).toEqual({
      canInterrupt: false,
      delay: 6400,
      recorded: false,
    });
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

it('記録時間で短縮する音声と字幕の境界', () => {
  expect([1499, 1500, 3499, 3500, 6499, 6500].map((ms) => speechWindow(ms, 6500))).toEqual([
    'silent',
    'move',
    'move',
    'brief',
    'brief',
    'full',
  ]);
});

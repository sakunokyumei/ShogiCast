import { Color, formatMove, type Move, PieceType, Position, reverseColor, Square } from 'tsshogi';
import { toSpokenShogiJapanese } from './pronunciation';
import type { DialogueLine, Language, NextMoveCard, PersonaId } from './types';

export interface PersonaMeta {
  id: PersonaId;
  nameJa: string;
  nameEn: string;
  badgeJa: string;
  badgeEn: string;
  commentatorJa: string;
  listenerJa: string;
  commentatorEn: string;
  listenerEn: string;
}

export const PERSONAS: Record<PersonaId, PersonaMeta> = {
  tv: {
    id: 'tv',
    nameJa: '日曜テレビ棋戦風（大盤解説）',
    nameEn: 'Sunday TV Broadcast',
    badgeJa: '大盤解説',
    badgeEn: 'TV Studio',
    commentatorJa: '解説',
    listenerJa: '聞き手',
    commentatorEn: 'Commentator',
    listenerEn: 'Host',
  },
  study: {
    id: 'study',
    nameJa: 'タイトル戦・控室検討風',
    nameEn: 'Title Match Study Room',
    badgeJa: '控室検討',
    badgeEn: 'Analysis Room',
    commentatorJa: '控室解説',
    listenerJa: '記録・進行',
    commentatorEn: 'Analyst',
    listenerEn: 'Recorder',
  },
  hot: {
    id: 'hot',
    nameJa: '熱血・早指し実況風',
    nameEn: 'Rapid Match Live Hype',
    badgeJa: '熱血実況',
    badgeEn: 'Live Hype',
    commentatorJa: '実況解説',
    listenerJa: 'MC',
    commentatorEn: 'Caster',
    listenerEn: 'MC',
  },
  class: {
    id: 'class',
    nameJa: 'やさしい将棋教室風',
    nameEn: 'Friendly Shogi Lesson',
    badgeJa: '将棋教室',
    badgeEn: 'Lesson',
    commentatorJa: '講師',
    listenerJa: '生徒',
    commentatorEn: 'Coach',
    listenerEn: 'Student',
  },
};

interface MoveTraits {
  formatted: string;
  usi: string;
  isCheck: boolean;
  isCapture: boolean;
  isMajorCapture: boolean;
  isPromote: boolean;
  isDrop: boolean;
  nearEnemyKing: boolean;
  nearOwnKing: boolean;
  replyFormatted?: string;
  followFormatted?: string;
}

function formatUsiMoveJa(
  pos: Position,
  usi: string,
  prevMove?: Move,
): { text: string; move: Move | null; nextPos: Position } {
  const clone = pos.clone();
  const move = clone.createMoveByUSI(usi);
  if (!move || !clone.isValidMove(move)) {
    return { text: usi, move: null, nextPos: clone };
  }
  const text = formatMove(clone, move, prevMove ? { lastMove: prevMove } : undefined);
  clone.doMove(move);
  return { text, move, nextPos: clone };
}

function formatUsiMoveEn(pos: Position, usi: string): string {
  const move = pos.createMoveByUSI(usi);
  if (!move) return usi;
  const side = move.color === Color.BLACK ? '☗' : '☖';
  const names: Record<PieceType, string> = {
    [PieceType.PAWN]: 'P',
    [PieceType.LANCE]: 'L',
    [PieceType.KNIGHT]: 'N',
    [PieceType.SILVER]: 'S',
    [PieceType.GOLD]: 'G',
    [PieceType.BISHOP]: 'B',
    [PieceType.ROOK]: 'R',
    [PieceType.KING]: 'K',
    [PieceType.PROM_PAWN]: '+P',
    [PieceType.PROM_LANCE]: '+L',
    [PieceType.PROM_KNIGHT]: '+N',
    [PieceType.PROM_SILVER]: '+S',
    [PieceType.HORSE]: '+B',
    [PieceType.DRAGON]: '+R',
  };
  const pt = names[move.pieceType] ?? '';
  const coord = `${move.to.file}${move.to.rank}`;
  if (!(move.from instanceof Square)) {
    return `${side}${pt}*${coord}`;
  }
  return `${side}${pt}${move.capturedPieceType ? 'x' : '-'}${coord}${move.promote ? '+' : ''}`;
}

function analyzeLine(pos: Position, lineUsi: string[], lang: Language): MoveTraits | null {
  if (!lineUsi.length) return null;
  const first = formatUsiMoveJa(pos, lineUsi[0]);
  if (!first.move) return null;

  const move = first.move;
  const enemyKing = pos.board.findKing(reverseColor(pos.color));
  const ownKing = pos.board.findKing(pos.color);
  const distEnemy = enemyKing
    ? Math.max(Math.abs(move.to.file - enemyKing.file), Math.abs(move.to.rank - enemyKing.rank))
    : 9;
  const distOwn = ownKing
    ? Math.max(Math.abs(move.to.file - ownKing.file), Math.abs(move.to.rank - ownKing.rank))
    : 9;

  let replyFormatted: string | undefined;
  let followFormatted: string | undefined;
  if (lineUsi[1]) {
    const rep = formatUsiMoveJa(first.nextPos, lineUsi[1], move);
    replyFormatted = lang === 'en' ? formatUsiMoveEn(first.nextPos, lineUsi[1]) : rep.text;
    if (lineUsi[2] && rep.move) {
      const fol = formatUsiMoveJa(rep.nextPos, lineUsi[2], rep.move);
      followFormatted = lang === 'en' ? formatUsiMoveEn(rep.nextPos, lineUsi[2]) : fol.text;
    }
  }

  return {
    formatted: lang === 'en' ? formatUsiMoveEn(pos, lineUsi[0]) : first.text,
    usi: lineUsi[0],
    isCheck: first.nextPos.checked,
    isCapture: !!move.capturedPieceType,
    isMajorCapture:
      move.capturedPieceType === PieceType.ROOK ||
      move.capturedPieceType === PieceType.BISHOP ||
      move.capturedPieceType === PieceType.DRAGON ||
      move.capturedPieceType === PieceType.HORSE,
    isPromote: move.promote,
    isDrop: !(move.from instanceof Square),
    nearEnemyKing: distEnemy <= 2,
    nearOwnKing: distOwn <= 2,
    replyFormatted,
    followFormatted,
  };
}

function describeTacticalFlavorJa(t: MoveTraits): string {
  if (t.isCheck && t.isDrop) return '持ち駒を打って鋭く王手をかける勝負手';
  if (t.isCheck) return '王手で相手玉に直接迫る厳しい一手';
  if (t.isMajorCapture) return '大駒を奪い合う激しい踏み込み';
  if (t.isPromote && t.nearEnemyKing) return '敵陣深くへ成り込んで寄せを狙う手';
  if (t.isPromote) return '駒を成って戦力を大きく高める手';
  if (t.isDrop && t.nearEnemyKing) return '相手玉の急所に持ち駒を放つ寄せの手筋';
  if (t.nearOwnKing && t.isCapture) return '自玉周りの危険な駒を払う手堅い受け';
  if (t.nearOwnKing) return '自玉の安全を確保して態勢を立て直す一手';
  if (t.isCapture) return '駒得を図りながら主導権を握りに行く手';
  return '盤面全体のバランスを見て急所を突く一手';
}

function finalizeLines(lines: DialogueLine[], lang: Language): DialogueLine[] {
  return lines.map((l) => ({
    ...l,
    speechText: lang === 'ja' ? toSpokenShogiJapanese(l.text) : l.text,
  }));
}

/**
 * Generates opening TV broadcast prompt dialogue before the viewer makes a move.
 */
export function composePromptDialogue(card: NextMoveCard, lang: Language = 'ja'): DialogueLine[] {
  const pos = Position.newBySFEN(card.sfen);
  if (!pos) return [];
  const meta = PERSONAS[card.persona] ?? PERSONAS.tv;
  const isBlack = pos.color === Color.BLACK;
  const sideJa = isBlack ? '先手番' : '後手番';
  const plyTextJa = card.ply ? `${card.ply}手目、` : '';

  if (lang === 'en') {
    const sideEn = isBlack ? 'Sente (Black ☗)' : 'Gote (White ☖)';
    const plyEn = card.ply ? `Move ${card.ply}. ` : '';
    const linesByPersona: Record<PersonaId, DialogueLine[]> = {
      tv: [
        {
          role: 'listener',
          speakerLabel: meta.listenerEn,
          text: `${plyEn}It is ${sideEn} to move at a critical crossroads.`,
        },
        {
          role: 'commentator',
          speakerLabel: meta.commentatorEn,
          text: `Attack or consolidate? Try moving a piece directly on the board to see how the game unfolded.`,
        },
      ],
      study: [
        {
          role: 'listener',
          speakerLabel: meta.listenerEn,
          text: `${plyEn}The analysis room stopped right at this ${sideEn} position.`,
        },
        {
          role: 'commentator',
          speakerLabel: meta.commentatorEn,
          text: `One slip changes the evaluation completely. Make your move on the board.`,
        },
      ],
      hot: [
        {
          role: 'listener',
          speakerLabel: meta.listenerEn,
          text: `${plyEn}Clock is ticking! Moment of truth for ${sideEn}!`,
        },
        {
          role: 'commentator',
          speakerLabel: meta.commentatorEn,
          text: `What is your decisive strike here?! Tap a piece and play it!`,
        },
      ],
      class: [
        {
          role: 'listener',
          speakerLabel: meta.listenerEn,
          text: `${plyEn}It's ${sideEn}'s turn. Where should we look first?`,
        },
        {
          role: 'commentator',
          speakerLabel: meta.commentatorEn,
          text: `Check King safety and your pieces in hand, then move the piece you think is best!`,
        },
      ],
    };
    return finalizeLines(linesByPersona[card.persona] ?? linesByPersona.tv, 'en');
  }

  const checkNotice = pos.checked ? '王手がかかっている緊迫の局面、' : '';
  const linesByPersonaJa: Record<PersonaId, DialogueLine[]> = {
    tv: [
      {
        role: 'listener',
        speakerLabel: meta.listenerJa,
        text: `さあ、${plyTextJa}${checkNotice}ここは${sideJa}です。手が広くて迷うところですね。`,
      },
      {
        role: 'commentator',
        speakerLabel: meta.commentatorJa,
        text: `ええ、実戦でも非常に悩ましい分岐点です。テレビの前の皆さんならどう指されますか？盤上の駒を動かしてみてください。`,
      },
    ],
    study: [
      {
        role: 'listener',
        speakerLabel: meta.listenerJa,
        text: `${plyTextJa}控室でも検討が白熱している${sideJa}の局面です。`,
      },
      {
        role: 'commentator',
        speakerLabel: meta.commentatorJa,
        text: `${checkNotice}ここで踏み込むか手堅く行くかで形勢が大きく動きます。あなたの第一感を盤上で指してみてください。`,
      },
    ],
    hot: [
      {
        role: 'listener',
        speakerLabel: meta.listenerJa,
        text: `さあ秒読みの中、${plyTextJa}勝負を分ける${sideJa}の重大局面がやってきました！`,
      },
      {
        role: 'commentator',
        speakerLabel: meta.commentatorJa,
        text: `${checkNotice}攻めるか、受けるか！運命の次の一手、盤上の駒を動かして決断してください！`,
      },
    ],
    class: [
      {
        role: 'listener',
        speakerLabel: meta.listenerJa,
        text: `先生、${plyTextJa}ここからの${sideJa}はどんな方針で考えればいいですか？`,
      },
      {
        role: 'commentator',
        speakerLabel: meta.commentatorJa,
        text: `${checkNotice}王様の安全と持ち駒の使い方がヒントです。まずは自由に駒を動かして試してみましょう！`,
      },
    ],
  };

  return finalizeLines(linesByPersonaJa[card.persona] ?? linesByPersonaJa.tv, 'ja');
}

/**
 * Generates broadcast reaction dialogue after the user plays a legal move on the board.
 */
export function composeResultDialogue(
  card: NextMoveCard,
  chosenUsi: string,
  lang: Language = 'ja',
): {
  outcome: 'actual' | 'alt' | 'other';
  replayUsi: string[];
  lines: DialogueLine[];
} {
  const pos = Position.newBySFEN(card.sfen);
  if (!pos) {
    return { outcome: 'other', replayUsi: [], lines: [] };
  }
  const meta = PERSONAS[card.persona] ?? PERSONAS.tv;
  const actualTraits = analyzeLine(pos, card.actual, lang);
  const altTraits = card.alt?.length ? analyzeLine(pos, card.alt, lang) : null;
  const chosenTraits = analyzeLine(pos, [chosenUsi], lang);

  if (!actualTraits || !chosenTraits) {
    return { outcome: 'other', replayUsi: [], lines: [] };
  }

  const isActual = chosenUsi === card.actual[0];
  const isAlt = !isActual && !!altTraits && chosenUsi === card.alt?.[0];
  const outcome: 'actual' | 'alt' | 'other' = isActual ? 'actual' : isAlt ? 'alt' : 'other';
  const replayUsi = isActual ? card.actual : isAlt && card.alt ? card.alt : [chosenUsi];

  if (lang === 'en') {
    const lines: DialogueLine[] = [];
    if (outcome === 'actual') {
      lines.push({
        role: 'listener',
        speakerLabel: meta.listenerEn,
        text: `${actualTraits.formatted}! That matches the actual move played in the game!`,
      });
      const cont = actualTraits.replyFormatted
        ? ` Play continued ${actualTraits.replyFormatted}${actualTraits.followFormatted ? ` ${actualTraits.followFormatted}` : ''}.`
        : '';
      const altHint = altTraits
        ? ` Meanwhile, ${altTraits.formatted} was also a sharp alternative.`
        : '';
      lines.push({
        role: 'commentator',
        speakerLabel: meta.commentatorEn,
        text:
          `${card.note ? card.note + ' ' : ''}${cont}${altHint}`.trim() ||
          'A dramatic practical choice under pressure.',
      });
    } else if (outcome === 'alt' && altTraits) {
      lines.push({
        role: 'listener',
        speakerLabel: meta.listenerEn,
        text: `Sharp eye! You found the featured study move ${altTraits.formatted}!`,
      });
      lines.push({
        role: 'commentator',
        speakerLabel: meta.commentatorEn,
        text: `In the actual game ${actualTraits.formatted} was played, whereas ${altTraits.formatted}${altTraits.replyFormatted ? ` (followed by ${altTraits.replyFormatted})` : ''} changes the flow completely.${card.note ? ' ' + card.note : ''}`,
      });
    } else {
      lines.push({
        role: 'listener',
        speakerLabel: meta.listenerEn,
        text: `You played ${chosenTraits.formatted}—an interesting legal idea!`,
      });
      lines.push({
        role: 'commentator',
        speakerLabel: meta.commentatorEn,
        text: `In the real game, ${actualTraits.formatted} was chosen${altTraits ? `, while ${altTraits.formatted} was the main alternative` : ''}. Tap Reset to compare their continuations!`,
      });
    }
    return { outcome, replayUsi, lines: finalizeLines(lines, 'en') };
  }

  // Japanese Broadcast Dialogue Generation across 4 Personas
  const linesJa: DialogueLine[] = [];
  const noteSentence = card.note ? `対局者メモでは「${card.note}」とのことです。` : '';

  if (outcome === 'actual') {
    const flavor = describeTacticalFlavorJa(actualTraits);
    const replySeq = actualTraits.replyFormatted
      ? `実戦はこのあと${actualTraits.replyFormatted}${actualTraits.followFormatted ? `、さらに${actualTraits.followFormatted}` : ''}と進みました。`
      : '';
    const altCompare = altTraits
      ? `なお別案としては${altTraits.formatted}も有力視された局面です。`
      : '';

    switch (card.persona) {
      case 'study':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `${actualTraits.formatted}！これぞ実戦で指された本譜の一手ですね。`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `${flavor}ですね。${replySeq}${altCompare}${noteSentence}`,
        });
        break;
      case 'hot':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `出たーっ、${actualTraits.formatted}！実戦とまったく同じ決断です！`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `${flavor}に踏み込みました！${replySeq}${altCompare}${noteSentence}`,
        });
        break;
      case 'class':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `${actualTraits.formatted}ですね！実際の対局でもこの手が指されたんですか？`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `その通りです！${flavor}ですね。${replySeq}${altCompare}${noteSentence}`,
        });
        break;
      default: // 'tv'
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `あっ、${actualTraits.formatted}と指されました。まさに実戦で選ばれた一手ですね。`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `ええ、${flavor}ですね。${replySeq}${altCompare}${noteSentence}`,
        });
        break;
    }
  } else if (outcome === 'alt' && altTraits) {
    const flavor = describeTacticalFlavorJa(altTraits);
    const replySeq = altTraits.replyFormatted
      ? `以下${altTraits.replyFormatted}の進行が想定されます。`
      : '';

    switch (card.persona) {
      case 'study':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `お見事、控室の本命候補だった${altTraits.formatted}を引き当てました！`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `実戦は${actualTraits.formatted}でしたが、こちらの${altTraits.formatted}は${flavor}で非常に筋が良い。${replySeq}${noteSentence}`,
        });
        break;
      case 'hot':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `鋭いっ！検討陣が唸った注目の別案、${altTraits.formatted}です！`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `実戦の${actualTraits.formatted}とは違うルートを切り開く、${flavor}！${replySeq}${noteSentence}`,
        });
        break;
      case 'class':
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `すごい！検討で注目されていた${altTraits.formatted}を見つけましたね！`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `よく見えましたね！${flavor}です。実戦では${actualTraits.formatted}と指されましたが、見比べるととても勉強になりますよ。${noteSentence}`,
        });
        break;
      default:
        linesJa.push({
          role: 'listener',
          speakerLabel: meta.listenerJa,
          text: `なるほど、${altTraits.formatted}ですか！大盤解説でも有力な別案に挙がった一手ですね。`,
        });
        linesJa.push({
          role: 'commentator',
          speakerLabel: meta.commentatorJa,
          text: `ええ、${flavor}で素晴らしい着眼点です。実戦では${actualTraits.formatted}と指されましたが、${replySeq}${noteSentence}`,
        });
        break;
    }
  } else {
    const flavor = describeTacticalFlavorJa(chosenTraits);
    const altHint = altTraits ? `、もう一つの検討手は${altTraits.formatted}` : '';
    linesJa.push({
      role: 'listener',
      speakerLabel: meta.listenerJa,
      text: `${chosenTraits.formatted}と指されましたね！`,
    });
    linesJa.push({
      role: 'commentator',
      speakerLabel: meta.commentatorJa,
      text: `なるほど、${flavor}で一局の将棋ですね。ちなみに本譜の実戦手は${actualTraits.formatted}${altHint}でした。「局面を戻す」から実戦の進行もぜひ見比べてみてください。`,
    });
  }

  return {
    outcome,
    replayUsi,
    lines: finalizeLines(linesJa, 'ja'),
  };
}

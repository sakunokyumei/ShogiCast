import { Color, type Move, PieceType as P, type Position, reverseColor, Square } from 'tsshogi';
import type { Frame, StrategyTracker } from './broadcast';
import { formations } from './opening';

type Insight = NonNullable<Frame['insight']>;
const cue = (kind: Insight['kind'], short: string, question: string, detail: string): Insight => ({
  kind,
  short,
  question,
  detail,
});

// All patterns are written from the mover's end. Use absolute coordinates in speech.
function viewpoint(pos: Position, color: Color) {
  const flip = (v: number) => (color === Color.BLACK ? v : 10 - v);
  const square = (f: number, r: number) => new Square(flip(f), flip(r));
  const file = (f: number) => '０１２３４５６７８９'[flip(f)];
  const at = (f: number, r: number) => file(f) + '〇一二三四五六七八九'[flip(r)];
  const piece = (f: number, r: number) => pos.board.at(square(f, r));
  const has = (f: number, r: number, type: P) => {
    const p = piece(f, r);
    return p?.color === color && p.type === type;
  };
  const king = (f: number, r: number) => has(f, r, P.KING);
  const gold = (f: number, r: number) => has(f, r, P.GOLD);
  const silver = (f: number, r: number) => has(f, r, P.SILVER);
  const pawn = (f: number, r: number) => has(f, r, P.PAWN);
  const rook = (f: number, r: number) => has(f, r, P.ROOK);
  const open = (f: number, r: number) =>
    !piece(f, r) && !pos.board.hasPower(square(f, r), reverseColor(color));
  return { flip, file, at, piece, has, king, gold, silver, pawn, rook, open, square };
}
type View = ReturnType<typeof viewpoint>;

const castles: Record<string, string> = {
  美濃囲い: '玉の横に銀、その銀を金が支えます。横から飛車で攻められても、まず金銀が壁になります。',
  本美濃: 'もう一枚の金も寄せました。横から来る飛車を、金二枚と銀一枚で迎える形です。',
  高美濃: '金を一段前に出し、斜め上からの攻めに備えました。横の守りとの兼ね合いですね。',
  銀冠: '玉の頭に銀を置き、その銀を金で支えます。上から押し込まれにくい形です。',
  金矢倉: '二枚の金で前の銀を支えます。飛車と銀で正面から来る攻めを、ここで受け止めます。',
  舟囲い: '少ない手数で玉を飛車から離しました。ここから攻めを急ぐか、さらに囲うかの分かれ目です。',
  穴熊: '香車の下に玉を収め、金銀でふたをしました。戦いの中心から遠い分、逃げ道も狭い囲いです。',
  中住まい: '玉を中央に一段上げ、左右どちらに逃げるかを決めずにおく構えです。',
};
const castleQuestions: Record<string, string> = {
  美濃囲い: '玉が銀の隣に収まりましたね。',
  舟囲い: 'これで急いで攻める準備ですか？',
  本美濃: 'もう一枚の金も守りに使いますか？',
  高美濃: '金を上げたのは、どこからの攻めに備えてですか？',
  銀冠: '玉の頭に銀、その後ろに金ですね。',
  金矢倉: '正面の守りが厚くなりましたね。',
  穴熊: '隅まで玉を運んだ効果はどうでしょう？',
  中住まい: '玉は中央に置くんですね。',
};

function shelter(pos: Position, c: Color, v: View, ranged: boolean, opposingRook: boolean) {
  const { king, silver, gold, has, rook, pawn, open, at } = v;
  const shapes = formations(pos, c);
  let name = shapes.find((s) => s in castles);
  if (name === '美濃囲い' && gold(5, 8)) name = '本美濃';
  if (!name && king(5, 8) && gold(7, 8) && !ranged) name = '中住まい';
  const aim = (goal: string, reason: string) => ({ goal, reason });
  for (const [edge, inner] of [
    [9, 8],
    [1, 2],
  ]) {
    if (
      has(edge, 8, P.LANCE) &&
      ((king(inner, 8) && open(edge, 9)) || king(edge, 9)) &&
      name !== '穴熊'
    )
      return {
        name,
        ...aim('穴熊', at(edge, 8) + 'に香車を上げて、隅に玉の居場所を作っています。'),
      };
  }
  if (king(2, 8) && gold(4, 7) && silver(3, 8) && pawn(2, 6) && open(2, 7))
    return {
      name,
      ...aim('銀冠', at(2, 7) + 'に銀を上げる空間ができました。玉の頭を銀で守る構想です。'),
    };
  if (king(2, 8) && silver(2, 7) && pawn(2, 6) && gold(4, 7) && gold(4, 9) && open(3, 8))
    return { ...aim('銀冠', 'あとは' + at(3, 8) + 'に金を寄せれば、玉の頭の銀を支えられます。') };
  if (king(2, 8) && silver(3, 8) && gold(5, 8) && gold(4, 9) && pawn(4, 6) && open(4, 7))
    return { name, ...aim('高美濃', at(4, 7) + 'に金を上げれば、玉の斜め上にも守りが利きます。') };
  if (!name && ranged && king(3, 9) && silver(3, 8) && gold(4, 9) && open(2, 8))
    return {
      ...aim(
        '美濃囲い',
        '飛車が空けた' + at(2, 8) + 'に玉を運べば、' + at(3, 8) + 'の銀が隣で守れます。',
      ),
    };
  if (!name && silver(7, 7) && gold(7, 8) && gold(6, 7) && (king(6, 9) || king(7, 9) || king(6, 8)))
    return {
      ...aim(
        '金矢倉',
        at(7, 7) + 'の銀を二枚の金で支えました。玉をその後ろに入れるのが一つの狙いです。',
      ),
    };
  if (
    !name &&
    opposingRook &&
    rook(2, 8) &&
    (king(6, 8) || king(7, 8)) &&
    gold(5, 8) &&
    gold(6, 9) &&
    silver(7, 9)
  )
    return {
      ...aim(
        '舟囲い',
        '玉を飛車と反対側に寄せました。玉が' +
          at(7, 8) +
          '、銀が' +
          at(6, 8) +
          'なら、金と銀が連結します。',
      ),
    };
  return { name, goal: undefined, reason: undefined };
}

const rookPurpose: Record<string, string> = {
  四間飛車: '飛車を左に振って、右に玉を囲う余地を作りました。',
  中飛車: '飛車の正面は盤の真ん中。５筋の歩を伸ばして、中央に足場を作る狙いです。',
  三間飛車: '飛車先の歩を伸ばして、飛車を前に出せるかどうかが焦点です。',
  向かい飛車: '相手が最初に飛車を置いていた筋です。正面での歩の交換が焦点になります。',
};

function pressure(pos: Position, v: View, m: Move, who: string, ranged: string) {
  const { flip, file, at, piece, has, rook } = v;
  const f = flip(m.to.file),
    r = flip(m.to.rank);
  if (m.pieceType !== P.PAWN || typeof m.from === 'string' || m.capturedPieceType || m.promote)
    return;
  const front = piece(f, r - 1);
  const column = file(f) + '筋';
  if (
    r === 5 &&
    f === 6 &&
    ranged === '四間飛車' &&
    rook(6, 8) &&
    (has(7, 7, P.BISHOP) || (has(8, 8, P.BISHOP) && !piece(7, 7)))
  ) {
    return cue(
      'attack',
      column + 'の歩を伸ばして角道を開けました。',
      '四間飛車の歩が動きましたね。',
      at(6, 6) +
        'が空いて、角の通り道が開きました。' +
        column +
        'の歩と角の両方に気を配る局面です。',
    );
  }
  if (r === 5 && f === 5 && rook(5, 8) && !piece(5, 6) && !piece(5, 7))
    return cue(
      'attack',
      '中飛車から５筋に位を取りました。',
      '中央の歩をここまで伸ばしました。',
      '５筋の歩を飛車が後ろから支えています。次はその歩の後ろに銀を出せるかが焦点です。',
    );
  if (r !== 4 || front?.color !== reverseColor(m.color) || front.type !== P.PAWN) return;
  // Check the conditional exchange on a private copy, including pins and checks.
  const reply = pos.clone();
  const take = reply.createMoveByUSI(v.square(f, 3).usi + m.to.usi);
  if (!take || !reply.doMove(take)) return;
  const recaptures = (rank: number) => {
    const retake = reply.createMoveByUSI(v.square(f, rank).usi + m.to.usi);
    return !!retake && reply.isValidMove(retake);
  };
  if ((f === 1 || f === 9) && has(f, 9, P.LANCE) && recaptures(9))
    return cue(
      'attack',
      column + 'の端攻めです。',
      '端に目を付けましたね。',
      at(f, 4) + 'で歩をぶつけました。歩で取られたら、後ろの香車で取り返せます。',
    );
  if (rook(f, 8) && recaptures(8))
    return cue(
      'attack',
      column + 'で飛車先の歩交換を狙います。',
      m.color === Color.BLACK
        ? 'この歩は取っていいのでしょうか？'
        : '今度は' + column + 'で動きがありました。',
      who +
        'は' +
        column +
        'で歩をぶつけました。相手が歩で取れば、飛車が' +
        at(f, 4) +
        'まで出られる筋です。',
    );
  if (f === 3 && v.silver(4, 6) && !piece(3, 5))
    return cue(
      'attack',
      column + 'の歩をぶつけました。',
      '銀を斜めに使いますか？',
      at(4, 6) +
        'の銀が' +
        at(3, 5) +
        'に出る余地があります。歩の交換から銀を進める狙いが見えます。',
    );
}

type Action = {
  check: boolean;
  drop: boolean;
  guard: boolean;
  push: boolean;
  capture: boolean;
  target: boolean;
};

function tendency(recent: Action[], who: string) {
  if (recent.length < 6) return;
  const trend = (key: keyof Action, title: string, verb: string, comment: string) => {
    const count = recent.filter((a) => a[key]).length;
    const fact = who + 'の直近' + recent.length + '手のうち、' + count + '手が' + verb + 'です。';
    return { title, fact, comment };
  };
  const count = (key: keyof Action) => recent.filter((a) => a[key]).length;
  if (count('check') >= 3)
    return trend(
      'check',
      '王手で迫る',
      '王手',
      'ここは玉に直接迫って、相手に受けを強いる指し回しですね。',
    );
  if (count('drop') >= 3)
    return trend(
      'drop',
      '持ち駒を活用',
      '駒打ち',
      '手にした駒を次々と盤上に戻すのが、この一局の特徴ですね。',
    );
  if (count('target') >= 4)
    return trend(
      'target',
      '攻めを優先',
      '相手の駒を狙う手',
      '相手に対応を迫る、積極的な指し回しが目立ちます。',
    );
  if (count('guard') >= 4 && !count('capture') && !count('check'))
    return trend(
      'guard',
      '守りを優先',
      '玉か、その近くの金銀を動かした手',
      'まずはじっくり自陣を整える、慎重な指し回しですね。',
    );
  if (count('push') >= 4 && count('guard') <= 1 && !count('capture'))
    return trend(
      'push',
      '歩を先行',
      '歩を突く手',
      '歩を先に伸ばして、ほかの駒が前に出る場所を作っていますね。',
    );
  if (count('capture') >= 4)
    return trend(
      'capture',
      '駒の取り合い',
      '駒を取る手',
      'ここまでは、取り合いをいとわずに踏み込む指し方です。',
    );
}
function player() {
  return {
    seen: new Set<string>(),
    completed: new Set<string>(),
    recent: [] as Action[],
    style: '',
    castle: '',
    goal: '',
    rook: '',
    silver: '',
  };
}

/** One tracker per line of play. Only the board after this move and earlier observations are available. */
export function createStrategyTracker(): StrategyTracker {
  const players = { [Color.BLACK]: player(), [Color.WHITE]: player() };
  let lastTheme = '',
    lastCue = -5,
    lastStyle = -20;
  return (pos, m, frame, ply) => {
    const c = m.color,
      other = reverseColor(c),
      self = players[c],
      rival = players[other];
    const who = c === Color.BLACK ? '先手' : '後手';
    const v = viewpoint(pos, c);
    const { rook, pawn, silver, at, file, flip } = v;
    const fromBoard = typeof m.from !== 'string';
    const toFile = flip(m.to.file),
      toRank = flip(m.to.rank);
    const kingSquare = pos.board.findKing(c);
    self.recent.push({
      target: !!frame.target && !frame.defense,
      check: frame.check,
      drop: !fromBoard,
      capture: !!frame.capture,
      push: m.pieceType === P.PAWN && fromBoard && !frame.capture && !frame.defense && toRank >= 5,
      guard:
        !!kingSquare &&
        fromBoard &&
        !frame.defense &&
        !frame.capture &&
        toRank >= 7 &&
        (m.pieceType === P.KING ||
          ([P.GOLD, P.SILVER].includes(m.pieceType) &&
            Math.max(
              Math.abs(m.to.file - kingSquare.file),
              Math.abs(m.to.rank - kingSquare.rank),
            ) <= 2)),
    });
    if (self.recent.length > 8) self.recent.shift();
    const style = tendency(self.recent, who);
    self.style = style?.title ?? '';
    let insight: Insight | undefined;
    const offer = (key: string, idea: Insight) => {
      if (insight || self.seen.has(key)) return;
      insight = idea;
      self.seen.add(key);
    };
    const theme = frame.theme.split(' ・ ');
    const rookName = theme.find((t) => t.startsWith(who) && t.endsWith('飛車'))?.slice(2) ?? '';
    const newRook = self.rook !== rookName;
    self.rook = rookName;
    const exchange = theme.includes('角交換');
    const opp = viewpoint(pos, other);
    const castle = shelter(pos, c, v, !!rookName, !!rival.rook);
    if (ply <= 48 && !frame.check && !frame.defense && !frame.promoted) {
      if (
        ply <= 10 &&
        m.pieceType === P.PAWN &&
        toFile === 2 &&
        toRank === 5 &&
        rook(2, 8) &&
        pawn(7, 7) &&
        opp.rook(2, 8) &&
        opp.pawn(2, 5) &&
        opp.pawn(7, 7)
      )
        offer(
          '相掛かり候補',
          cue(
            'opening',
            '相掛かりが有力です。',
            'どちらも角道を開けませんね。',
            '互いに角道を閉じたまま、飛車先の歩を五段目まで伸ばしました。相掛かりが有力です。',
          ),
        );
      if (newRook && rookName in rookPurpose && m.pieceType === P.ROOK) {
        const setup = rival.rook
          ? '相振り飛車です。'
          : exchange
            ? '角交換からの振り飛車です。'
            : '';
        const headline = who + 'は' + rookName + 'です。';
        offer(
          'rook' + rookName,
          cue(
            'opening',
            headline,
            '飛車を' + file(toFile) + '筋へ。どんな戦法ですか？',
            setup +
              headline +
              (rookName === '四間飛車' &&
              pawn(6, 6) &&
              !v.piece(7, 7) &&
              !v.piece(6, 5) &&
              v.has(8, 8, P.BISHOP)
                ? at(6, 6) + 'の歩を伸ばすと角道も開きます。飛車と角を一緒に使える筋ですね。'
                : rookPurpose[rookName]),
          ),
        );
      }
      if (theme.includes('相掛かり') && !lastTheme.includes('相掛かり'))
        offer(
          '相掛かり',
          cue(
            'opening',
            '相掛かりです。',
            '両者とも角道を開けていませんね。',
            '相掛かりです。お互いに飛車先の歩を交換しました。飛車をどこまで引くかで、次に使う駒が変わります。',
          ),
        );
      if (
        exchange &&
        !rookName &&
        !rival.rook &&
        rook(2, 8) &&
        (pawn(2, 6) || pawn(2, 5)) &&
        pos.hand(c).count(P.BISHOP) &&
        pos.hand(other).count(P.BISHOP)
      ) {
        if (opp.rook(2, 8) && (opp.pawn(2, 6) || opp.pawn(2, 5)) && !rival.seen.has('角換わり'))
          offer(
            '角換わり',
            cue(
              'opening',
              '角換わりの形です。',
              '角を交換して、互いに飛車先を伸ばしました。',
              '相居飛車で角を持ち合う、角換わりの形です。次は両者が攻めの銀をどこへ運ぶかですね。',
            ),
          );
      }
      if (
        rookName === '三間飛車' &&
        pawn(7, 5) &&
        (rook(7, 6) || (rook(7, 8) && !v.piece(7, 7) && !v.piece(7, 6)))
      ) {
        const floated = rook(7, 6);
        const point = floated ? '石田流の浮き飛車です。' : '石田流を目指す形です。';
        offer(
          '石田流' + floated,
          cue(
            'opening',
            '三間飛車から' + point,
            '飛車先の歩が伸びていますね。',
            who +
              'は' +
              point +
              (floated
                ? '歩のすぐ後ろから飛車を横にも使う構えです。'
                : at(7, 6) + 'まで飛車を浮けば、歩を支えながら横にも利かせられます。'),
          ),
        );
      }
      if (castle.name && castle.name !== self.castle) {
        const name = castle.name;
        const point =
          name === '中住まい' ? who + 'は中住まいです。' : who + 'の' + name + 'が完成しました。';
        offer(
          name,
          cue(
            'castle',
            point,
            rival.castle === name
              ? 'お互いに同じ囲いを選びましたね。'
              : rival.castle && self.goal === name
                ? '相手の' + rival.castle + 'に対して、こちらの守りはどうですか？'
                : castleQuestions[name],
            point + castles[name],
          ),
        );
      }
      if (
        castle.goal &&
        !self.completed.has(castle.goal) &&
        castle.goal !== self.goal &&
        m.pieceType !== P.ROOK
      ) {
        const point = who + 'は' + castle.goal + 'を目指していそうです。';
        offer(
          'aim' + castle.goal,
          cue(
            'castle',
            point,
            rival.goal
              ? '一方、' + who + 'はどこに玉を囲いますか？'
              : castle.name
                ? castle.name + 'から、さらに守りを固めますか？'
                : castle.goal === '穴熊'
                  ? '香車を上げたのは、玉のためですか？'
                  : 'どんな囲いを考えているのでしょう？',
            point + castle.reason,
          ),
        );
      }
      const label = theme.find((t) => t.startsWith(who) && t.endsWith('銀'))?.slice(2);
      if (label && label !== self.silver && frame.story) {
        self.silver = label;
        const point =
          label === '棒銀'
            ? file(2) + '筋を銀と飛車で攻める棒銀です。'
            : label === '腰掛け銀'
              ? '中央に銀を据える腰掛け銀です。'
              : file(3) + '筋を狙う早繰り銀です。';
        offer(
          label,
          cue(
            'attack',
            point,
            frame.story[0],
            frame.story[1] + (label === '棒銀' ? '狙いは' + file(2) + '筋の突破です。' : ''),
          ),
        );
      }
      if (
        rook(2, 8) &&
        silver(2, 7) &&
        pawn(2, 5) &&
        !v.piece(2, 6) &&
        m.pieceType === P.SILVER &&
        toFile === 2 &&
        toRank === 7
      )
        offer(
          'aim棒銀',
          cue(
            'attack',
            '棒銀で' + file(2) + '筋を狙う構えです。',
            rival.seen.has('aim棒銀') && opp.silver(2, 7)
              ? 'こちらも銀を同じように使いますか？'
              : '銀を飛車の前に出しましたね。',
            at(2, 6) +
              'まで銀を進めれば棒銀です。飛車と銀を同じ筋に集めて、' +
              file(2) +
              '筋の突破を狙えます。',
          ),
        );
      if (
        exchange &&
        rook(2, 8) &&
        silver(4, 7) &&
        pawn(5, 7) &&
        !v.piece(5, 6) &&
        m.pieceType === P.SILVER &&
        toFile === 4 &&
        toRank === 7
      )
        offer(
          'aim腰掛け銀',
          cue(
            'attack',
            '腰掛け銀が候補です。',
            '銀を中央に寄せましたね。',
            at(5, 6) +
              'へ銀を出せば腰掛け銀です。中央の歩に支えてもらいながら、左右どちらに攻めるか選べます。',
          ),
        );
      if (
        typeof m.from !== 'string' &&
        m.pieceType === P.SILVER &&
        self.seen.has('aim棒銀') &&
        flip(m.from.file) === 2 &&
        flip(m.from.rank) === 7 &&
        toFile === 3 &&
        toRank === 6 &&
        !m.capturedPieceType
      )
        offer(
          '銀転換',
          cue(
            'attack',
            '銀を' + file(3) + '筋へ切り替えました。',
            '棒銀に進むかと思いましたが？',
            at(2, 6) +
              'へまっすぐ出ず、' +
              at(3, 6) +
              'へ。これなら' +
              at(4, 5) +
              'にも銀が利き、中央に攻めの幅が広がります。',
          ),
        );
      if (
        exchange &&
        rook(2, 8) &&
        silver(3, 7) &&
        pawn(3, 6) &&
        !v.piece(4, 6) &&
        toFile === 3 &&
        toRank === 7 &&
        m.pieceType === P.SILVER
      )
        offer(
          'aim早繰り銀',
          cue(
            'attack',
            '早繰り銀が候補です。',
            '銀は次にどこへ出ますか？',
            at(4, 6) +
              'に銀を出して' +
              file(3) +
              '筋を攻める早繰り銀が候補です。歩をもう一つ突いたときに、銀が斜め後ろから支えます。',
          ),
        );
    }
    self.castle = castle.name ?? '';
    if (castle.name) {
      self.completed.add(castle.name);
      if (['本美濃', '高美濃', '銀冠'].includes(castle.name)) self.completed.add('美濃囲い');
    }
    self.goal = castle.goal ?? '';
    lastTheme = frame.theme;
    const urgent =
      frame.check ||
      frame.defense ||
      frame.promoted ||
      frame.mate ||
      frame.tactic ||
      frame.guide?.label === '両取り' ||
      frame.feature === 'sidePawn' ||
      frame.commentaryTurn;
    if (!insight && !urgent && !frame.story && !frame.feature && ply - lastCue >= 2) {
      const attack = pressure(pos, v, m, who, rookName);
      if (attack) offer(attack.short, attack);
    }
    if (
      !insight &&
      style &&
      !urgent &&
      !frame.story &&
      !frame.feature &&
      !frame.capture &&
      !frame.target &&
      ply - lastStyle >= 10 &&
      ply - lastCue >= 3 &&
      (!frame.end || frame.end.includes('ここまで'))
    ) {
      offer(
        'style' + style.title,
        cue(
          'style',
          style.fact,
          'ここまでの' + who + '、どんな棋風に見えますか？',
          style.fact + style.comment,
        ),
      );
      if (insight) lastStyle = ply;
    }
    if (insight && !urgent) {
      frame.insight = insight;
      lastCue = ply;
    }
    // Labels describe the displayed board. A capture or a change of plan can
    // dissolve a shape even before the owner of the pieces gets another turn.
    const shared = theme.find((t) => t && !t.startsWith('先手') && !t.startsWith('後手'));
    const label =
      exchange &&
      !rookName &&
      !rival.rook &&
      (self.seen.has('角換わり') || rival.seen.has('角換わり'))
        ? '角換わり'
        : shared;
    frame.plans = label ? [label] : [];
    for (const side of [Color.BLACK, Color.WHITE]) {
      const p = players[side];
      const view = side === c ? v : opp;
      const shape = side === c ? castle : shelter(pos, side, opp, !!rival.rook, !!rookName);
      const guard =
        ply <= 48 && shape.goal && !p.completed.has(shape.goal) ? shape.goal + '狙い' : shape.name;
      const silverPlan =
        view.rook(2, 8) &&
        (p.silver === '棒銀'
          ? view.silver(2, 6)
          : p.silver === '腰掛け銀'
            ? view.silver(5, 6)
            : view.silver(4, 6))
          ? p.silver
          : view.rook(2, 8) &&
              view.silver(2, 7) &&
              view.pawn(2, 5) &&
              !view.piece(2, 6) &&
              ply <= 40
            ? '棒銀狙い'
            : '';
      const opening =
        p.rook === '三間飛車' && view.pawn(7, 5) && view.rook(7, 6) ? '石田流' : p.rook;
      const facts = [opening, guard, silverPlan, p.style].filter(Boolean).join('・');
      if (facts) frame.plans.push((side === Color.BLACK ? '▲先手　' : '△後手　') + facts);
    }
  };
}

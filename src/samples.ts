import type { NextMoveCard } from './types';

export interface SampleEntry {
  id: string;
  labelJa: string;
  labelEn: string;
  eraJa: string;
  eraEn: string;
  card: NextMoveCard;
}

// Composed studies. Original SDK export name retained for compatibility.
export const PUBLIC_DOMAIN_SAMPLES: SampleEntry[] = [
  {
    id: 'amano-soho-fork',
    labelJa: '隙を突く角打ち',
    labelEn: 'Bishop Fork Strike',
    eraJa: '創作練習問題',
    eraEn: 'Composed study',
    card: {
      v: 1,
      sfen: 'ln1g1gsnl/1r3k3/p2p1p1pp/2p1p1p2/7P1/2P1P4/PP1P1PP1P/2GS3R1/LN2KGSNL b BPbs 37',
      ply: 37,
      lastMove: '5c5d',
      actual: ['B*6d', '4b3b', '6d8b+'],
      alt: ['2e2d', '2c2d', '2h2d'],
      persona: 'tv',
      title: '中盤の急所・角の打ち場所',
      note: '△５四歩と突いた瞬間に生じた隙を見逃さない一撃。',
    },
  },
  {
    id: 'ohashi-sokei-endgame',
    labelJa: '終盤の決め手',
    labelEn: 'Endgame Finisher',
    eraJa: '創作練習問題',
    eraEn: 'Composed study',
    card: {
      v: 1,
      sfen: 'ln5nl/1r2k1g2/p1pp1s1pp/4ppp2/1p7/2P1P1P2/PP1PSP2P/2G2S1R1/LN2KG1NL b BGPbs 61',
      ply: 61,
      lastMove: '5c5d',
      actual: ['B*3a', '5b6b', 'G*5b'],
      alt: ['2h2d', '2c2d', 'B*3a'],
      persona: 'study',
      title: '寄せの構想',
      note: '守りの金銀の連結を乱してから迫る古典の好手筋。',
    },
  },
  {
    id: 'oshiro-sacrifice',
    labelJa: '熱血の飛車切り',
    labelEn: 'Bold Rook Sacrifice',
    eraJa: '創作練習問題',
    eraEn: 'Composed study',
    card: {
      v: 1,
      sfen: 'l6nl/4gk1b1/p1pp2spp/5pp2/9/2PP5/PP4PPP/2G1R4/LN1K1GSNL b 2S2Prbgn2p 79',
      ply: 79,
      lastMove: '3b4b',
      actual: ['5h5b+', '4b5b', 'G*5c'],
      alt: ['S*3a', '4b3b', '5h5b+'],
      persona: 'hot',
      title: '大駒切りの勝負所',
      note: '秒読みでも踏み込みたい豪快な寄せの決め手。',
    },
  },
  {
    id: 'soho-shiken-edge',
    labelJa: '端攻めの呼吸',
    labelEn: 'Edge Attack',
    eraJa: '創作練習問題',
    eraEn: 'Composed study',
    card: {
      v: 1,
      sfen: 'ln1g2snl/1ks1gr3/1pppp1bpp/p4pp2/7P1/P1P1P1P1P/1P1PSP3/1BK1GS1R1/LN1G3NL b - 43',
      ply: 43,
      lastMove: '4a5b',
      actual: ['1f1e', '1c1d', '2e2d'],
      alt: ['2e2d', '2c2d', '2h2d'],
      persona: 'class',
      title: '仕掛けの呼吸・端を絡めるか',
      note: '飛車先と端攻めを組み合わせると攻撃力が倍増します。',
    },
  },
  {
    id: 'cc0-defense-or-counter',
    labelJa: '自玉の受けか反撃か',
    labelEn: 'Defend or Counterattack?',
    eraJa: '創作練習問題',
    eraEn: 'Composed study',
    card: {
      v: 1,
      sfen: 'ln1g2snl/2k2g3/p1pppp1pp/1p4p2/4r4/2P3P2/PP1PS1P1P/1BGS3R1/LN2KG1NL b Pbsp 51',
      ply: 51,
      lastMove: '5d5e',
      actual: ['P*5f', '5e5d', '2h5h'],
      alt: ['2h5h', '5e5d', 'P*5f'],
      persona: 'tv',
      title: '中盤の攻防・中央の主導権',
      note: '相手の浮き飛車を歩で追い返すか、飛車を回って対抗するか。',
    },
  },
];

export const SAMPLE_KIF_FOR_STUDIO = `手合割：平手
手数----指手---------消費時間--
   1 ７六歩(77)
   2 ３四歩(33)
   3 ２六歩(27)
   4 ８四歩(83)
   5 ２五歩(26)
   6 ８五歩(84)
   7 ７八金(69)
   8 ３二金(41)
   9 ２四歩(25)
  10 同　歩(23)
  11 同　飛(28)
  12 ８六歩(85)
  13 同　歩(87)
  14 同　飛(82)   ( 0:02/00:00:26)
  15 ３四飛(24)   ( 0:41/00:01:08)
  16 ３三角(22)   ( 0:02/00:00:28)
  17 ３六飛(34)   ( 1:17/00:02:25)
  18 ２二銀(31)   ( 0:18/00:00:46)
  19 ８七歩打
  20 ８二飛(86)
  21 ５八玉(59)
  22 ５二玉(51)
  23 ３八銀(39)
  24 ７二銀(71)
  25 ２六飛(36)
  26 ６四歩(63)
  27 ７七角(88)
  28 同　角成(33)
  29 同　桂(89)
  30 ３三銀(22)
  31 ６五桂(77)
  32 ６三銀(72)
  33 ２四歩打
  34 ４四角打
  35 ２三歩成(24)
  36 ９九角成(44)
`;

// Original practice games. Local engine play with composed openings and mating lines.
export const PRACTICE_GAMES = [
  { title: '横歩取り · 飛車はどこへ？（36手・途中まで）', record: SAMPLE_KIF_FOR_STUDIO },
  {
    title: '相掛かり（77手）',
    record:
      'position startpos moves 2g2f 8c8d 2f2e 8d8e 6i7h 4a3b 2e2d 2c2d 2h2d P*2c 2d2f 8e8f 8g8f 8b8f P*8g 8f8d P*2e P*8e 7i6h 7a6b 3i4h 3a4b 7g7f 9c9d 8h6f 8d6d 6f7e 6d5d 9g9f 3c3d 6g6f 2b4d 2f3f 3d3e 3f4f 4d5e 4f5f 2a3c 8g8f 7c7d 5f5e 5d5e B*4f 5e4e 7e8d R*2f 4f9a+ 2f2i+ 9a8b 2i1i 8b9a 8a9c 9a8b 3c2e 8b9a N*5e 8d9c+ 6a7b 9a8b 5a5b 8b7b 1a1b 7b8a 6b7c 8a9b 5e4g+ 4h3i 5b6a 9c9d 6a5b 9b8a 5b4a 8a6c L*5b 6c4e 4a5a R*6a',
  },
  {
    title: '角交換（95手）',
    record:
      'position startpos moves 7g7f 3c3d 8h2b+ 3a2b 2g2f 8c8d 2f2e 2b3c 7i8h 8d8e 8h7g 4a3b 6i7h 7a7b 3i3h 7b8c 3h2g 8c8d 2g3f B*7d 4i5h 9c9d 7g6h 4c4d 6g6f 9d9e 5i6i 5a4a 4g4f 3c4b B*5e 4b3c 4f4e 5c5d 5e4f 6a5b 4e4d 3c4d P*4b 3b4b 7f7e 8d7e 5g5f P*4e 4f5g 7d5f 3f4g 5f7d 2e2d 8e8f 8g8f 8b8f P*8g 8f7f 2d2c+ 7e6f 2c3c 6f5g+ 2h2a+ B*3a 3c4b 4a4b G*3b 4b5c 5h5g 4e4f 4g4f P*8h 7h8h 3a4b 2a3a 4b3a 3b3a 9a9b 3a4a R*4i S*5i 8a9c B*3a 5b4b 3a4b+ 5c6b G*5b 6b7a P*7b 7a8b N*9d 8b9a 4b4c 7d2i+ 4c4d 9a8a 7b7a+ 8a9a S*8b',
  },
  {
    title: '四間飛車と美濃囲い（145手）',
    record:
      'position startpos moves 7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 8h7g 6a5b 3i3h 5a4b 5i4h 4b3b 4h3i 3a4b 3i2h 4a3a 7i7h 5c5d 7h6g 7a6b 6i5h 6b5c 2h3i 3b4a 4i4h 9c9d 3i4i 9d9e 5g5f 6c6d 7f7e 8b8d 4g4f 7c7d 7e7d 8d7d P*7f P*7e 7f7e 7d7e P*7f 7e3e 8g8f 8e8f 7g8f P*8e 8f7g P*7e P*8b 7e7f 7g8h 8e8f 8b8a+ 8f8g+ 8a9a 8g8h 6h8h P*8e N*4e 5c6b 8h8e B*2h L*3f 3e2e 4e5c 6b5c 8e2e 2h1i+ 3f3d L*3b R*7a N*5a 2e2c+ 3b3d 2c3d L*2h L*2c 4b3c 3d2e 2h2i+ 2c2b+ 3c2b 7a7f+ L*8h B*9h 8h8i+ 9h8i N*8d 7f8f 2a3c 2e7e N*3d L*2d 3d4f 2d2b+ 4f5h+ 4i5h 3a2b 8f8d L*4f P*4g P*8h 8d8h 4f4g+ 3h4g G*1h P*7b 1h1g S*6a 5b4b N*3d P*8g 8h8g P*8h 8g8h 5a6c 7e7d 2b2c 3d4b+ 5c4b 7d6c 4a3b L*2f N*2e 9a8a 1g2g 8a9a 2g2f 9a8a 2e3g+ 4h3g 1i3g 8a9a G*4h 5h6h 3g4g 7b7a+ S*5i 6h7h 1a1b 9a8a 4b5c 6c5c 3b4a G*4b',
  },
] as const;

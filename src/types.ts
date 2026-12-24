export type PersonaId = 'tv' | 'study' | 'hot' | 'class';

export type Language = 'ja' | 'en';

export type SpeakerRole = 'commentator' | 'listener' | 'narrator';

export interface DialogueLine {
  role: SpeakerRole;
  speakerLabel: string;
  text: string;
  speechText?: string;
  delivery?: 'laugh' | 'surprise' | 'dry' | 'quiet';
  pauseMs?: number;
}

/**
 * Core stateless Next-Move Card specification v1 (MIT).
 * Intentionally excludes player names, dates, tournament headers, and full game scores
 * to guarantee Privacy-by-Design and copyright-safe sharing.
 */
export interface NextMoveCard {
  v: 1;
  /** Board position SFEN immediately before the question move */
  sfen: string;
  /** Optional move number (e.g., 67) for broadcast context */
  ply?: number;
  /** Optional preceding opponent move in USI format (e.g., "8b8d") */
  lastMove?: string;
  /** Actual game continuation in USI format: [actualMove, opponentReply?, followUp?] */
  actual: string[];
  /** Alternative / study continuation in USI format: [altMove, opponentReply?, followUp?] */
  alt?: string[];
  /** Broadcast commentary style persona */
  persona: PersonaId;
  /** Optional short creator note (plain text, max 140 chars) */
  note?: string;
  /** Optional short card label/theme (plain text, max 40 chars, never player names) */
  title?: string;
  /** Flip board orientation (true = Gote/White at bottom) */
  flip?: boolean;
}

export interface HighlightCandidate {
  ply: number;
  sfen: string;
  lastMove?: string;
  actual: string[];
  alt: string[];
  score: number;
  reasonJa: string;
  reasonEn: string;
}

export interface SanitizedGameTimeline {
  ending?: string;
  startPly?: number;
  winner?: 'black' | 'white';
  initialSfen: string;
  totalPlies: number;
  positions: Array<{
    ply: number;
    sfen: string;
    lastMoveUsi?: string;
    /** Recorded duration of the move that reached this position, when available. */
    lastMoveElapsedMs?: number;
    nextActualMovesUsi: string[];
    isCheck: boolean;
  }>;
  highlights: HighlightCandidate[];
}

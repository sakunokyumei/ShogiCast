import type { DialogueLine, PersonaId } from './types';

export const SHOGICAST_PROTOCOL = 'shogicast/v1' as const;

export type ModelCapability = 'engine' | 'commentary' | 'tts';

export type CommentaryTone = 'calm' | 'live' | 'spicy';

export interface ModelVoice {
  id: string;
  name: string;
  role?: 'commentator' | 'listener';
}

export interface ShogiCastModel {
  id: string;
  name: string;
  capabilities: ModelCapability[];
  description?: string;
  voices?: ModelVoice[];
  meta?: Record<string, string | number | boolean>;
}

export interface ModelsResponse {
  protocol: typeof SHOGICAST_PROTOCOL;
  server?: { name: string; version?: string };
  models: ShogiCastModel[];
}

export interface EngineAnalyzeRequest {
  model: string;
  sfen: string;
  usi: string;
}

export interface EngineDeepRequest extends EngineAnalyzeRequest {
  budgetMs: number;
}

export interface RawEngineResult {
  score: number;
  best: string;
  pv?: string[];
  bestLine?: string[];
  actualLine?: string[];
  loss?: number;
  mate?: boolean | number;
  bestMate?: number;
  actualMate?: number;
  actualMateDistance?: number;
  bestMateDistance?: number;
  missedMate?: boolean;
  allowsMate?: boolean;
  forcedThree?: boolean;
  depth?: number;
  nodes?: number;
  elapsed?: number;
  bestText?: string;
  bestReply?: string;
  reply?: string;
  replyUsi?: string;
  candidateText?: string;
  actualText?: string;
}

export interface CommentaryRequest {
  verifiedOnly?: boolean;
  model: string;
  sfen: string;
  sfenAfter: string;
  ply: number;
  move: string;
  usi: string;
  persona: PersonaId;
  tone: CommentaryTone;
  theme?: string;
  /** Recent moves before the current ply, oldest first. */
  recentMoves?: string[];
  /** Local board observations, including hypothetical replies when labeled as such. */
  positionFacts?: string[];
  evaluation?: {
    score: number;
    loss: number;
    bestText: string;
    reply: string;
    mate: boolean;
    missedMate: boolean;
    allowsMate: boolean;
  };
}

export interface RawCommentaryLine {
  role: 'commentator' | 'listener';
  speakerLabel?: string;
  text: string;
  speechText?: string;
  delivery?: DialogueLine['delivery'];
  pauseMs?: number;
}

export interface CommentaryResponse {
  lines: RawCommentaryLine[];
}

export interface TtsSynthesizeRequest {
  model: string;
  text: string;
  speechText?: string;
  role: 'commentator' | 'listener';
  delivery?: DialogueLine['delivery'];
  voice?: string;
}

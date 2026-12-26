import {
  Color,
  handPieceTypes,
  isPromotable,
  type Move,
  PieceType,
  Position,
  Square,
} from 'tsshogi';
import { ShogiBroadcastAudio } from './audio';
import type { BoardGuide } from './board-guide';
import { decodeCard, normalizeCard } from './codec';
import { composePromptDialogue, composeResultDialogue, PERSONAS } from './commentary';
import { PUBLIC_DOMAIN_SAMPLES } from './samples';
import type { DialogueLine, Language, NextMoveCard, PersonaId } from './types';

export const PIECE_KANJI_TV: Record<PieceType, string> = {
  [PieceType.PAWN]: '歩',
  [PieceType.LANCE]: '香',
  [PieceType.KNIGHT]: '桂',
  [PieceType.SILVER]: '銀',
  [PieceType.GOLD]: '金',
  [PieceType.BISHOP]: '角',
  [PieceType.ROOK]: '飛',
  [PieceType.KING]: '玉',
  [PieceType.PROM_PAWN]: 'と',
  [PieceType.PROM_LANCE]: '杏',
  [PieceType.PROM_KNIGHT]: '圭',
  [PieceType.PROM_SILVER]: '全',
  [PieceType.HORSE]: '馬',
  [PieceType.DRAGON]: '龍',
};

export const PIECE_INTL_SUB: Record<PieceType, string> = {
  [PieceType.PAWN]: 'P↑',
  [PieceType.LANCE]: 'L⇑',
  [PieceType.KNIGHT]: 'N↱',
  [PieceType.SILVER]: 'S✦',
  [PieceType.GOLD]: 'G✥',
  [PieceType.BISHOP]: 'B✕',
  [PieceType.ROOK]: 'R✚',
  [PieceType.KING]: 'K♛',
  [PieceType.PROM_PAWN]: '+P',
  [PieceType.PROM_LANCE]: '+L',
  [PieceType.PROM_KNIGHT]: '+N',
  [PieceType.PROM_SILVER]: '+S',
  [PieceType.HORSE]: '+B',
  [PieceType.DRAGON]: '+R',
};

const PROMOTED_TYPES = new Set<PieceType>([
  PieceType.PROM_PAWN,
  PieceType.PROM_LANCE,
  PieceType.PROM_KNIGHT,
  PieceType.PROM_SILVER,
  PieceType.HORSE,
  PieceType.DRAGON,
]);

const RANK_KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

const COMPONENT_STYLES = `
@layer base {
  :host {
    display: block;
    container-type: inline-size;
    font-family: "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", system-ui, sans-serif;
    --_bg: var(--sc-bg, #fbfaf6);
    --_fg: var(--sc-fg, #1c1917);
    --_muted: var(--sc-muted, #57534e);
    --_border: var(--sc-border, #d6d3cd);
    --_accent: var(--sc-accent, #1d4ed8);
    --_accent-soft: var(--sc-accent-soft, #dbeafe);
    --_board-bg: var(--sc-board-bg, #e8be74);
    --_board-line: #5c4018;
    --_koma-bg: #fcf3dc;
    --_koma-fg: #18130d;
    --_koma-prom: #b91c1c;
    --_last-sq: rgba(217, 119, 6, 0.34);
    --_legal-sq: rgba(29, 78, 216, 0.24);
    --_studio-bg: var(--sc-studio-bg, #182232);
    --_studio-fg: #f8fafc;
    color: var(--_fg);
  }

  @media (prefers-color-scheme: dark) {
    :host {
      --_bg: var(--sc-bg, #171923);
      --_fg: var(--sc-fg, #f3f4f6);
      --_muted: var(--sc-muted, #9ca3af);
      --_border: var(--sc-border, #2d3748);
      --_accent: var(--sc-accent, #60a5fa);
      --_accent-soft: var(--sc-accent-soft, rgba(96, 165, 250, 0.18));
    }
  }

  @supports (color: light-dark(white, black)) {
    :host {
      --_bg: var(--sc-bg, light-dark(#fbfaf6, #171923));
      --_fg: var(--sc-fg, light-dark(#1c1917, #f3f4f6));
      --_muted: var(--sc-muted, light-dark(#57534e, #9ca3af));
      --_border: var(--sc-border, light-dark(#d6d3cd, #2d3748));
      --_accent: var(--sc-accent, light-dark(#1d4ed8, #60a5fa));
      --_accent-soft: var(--sc-accent-soft, light-dark(#dbeafe, rgba(96, 165, 250, 0.18)));
    }
  }

  :host([hidden]) {
    display: none;
  }

  * {
    box-sizing: border-box;
  }

  button, select {
    font: inherit;
    color: inherit;
  }

  .card-shell {
    background: var(--_bg);
    border: 1px solid var(--_border);
    border-radius: 16px;
    padding: var(--sc-shell-padding, 14px);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08);
    max-width: 560px;
    margin: 0 auto;
  }

  .tv-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .tv-title-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .tv-badge {
    background: #b91c1c;
    color: #fff;
    font-weight: 700;
    font-size: 0.74rem;
    padding: 3px 8px;
    border-radius: 6px;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }

  .card-title {
    font-weight: 700;
    font-size: 0.98rem;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .turn-pill {
    font-size: 0.78rem;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--_accent-soft);
    color: var(--_accent);
    white-space: nowrap;
  }

  .persona-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-bottom: 10px;
  }

  .persona-btn {
    border: 1px solid var(--_border);
    background: transparent;
    padding: 4px 9px;
    border-radius: 999px;
    font-size: 0.75rem;
    cursor: pointer;
    transition: background-color 0.15s, border-color 0.15s;
  }

  .persona-btn[aria-pressed="true"] {
    background: var(--_studio-bg);
    color: var(--_studio-fg);
    border-color: var(--_studio-bg);
    font-weight: 700;
  }

  .komadai {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: rgba(120, 83, 28, 0.12);
    border: 1px solid rgba(120, 83, 28, 0.25);
    border-radius: 10px;
    padding: var(--sc-hand-padding, 6px 10px);
    min-height: var(--sc-hand-height, 40px);
    margin: var(--sc-hand-margin, 6px 0);
    gap: 8px;
  }

  .komadai-label {
    font-size: 0.78rem;
    font-weight: 700;
    white-space: nowrap;
    color: var(--_muted);
  }

  .komadai-pieces {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .hand-btn {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    background: var(--_koma-bg);
    color: var(--_koma-fg);
    border: 1px solid #9c783c;
    border-radius: 6px;
    padding: 2px 7px;
    font-weight: 700;
    font-size: 0.88rem;
    cursor: pointer;
    box-shadow: 0 1px 2px rgba(0,0,0,0.14);
  }

  .hand-btn[data-selected="true"] {
    outline: 2px solid #2563eb;
    background: #dbeafe;
  }

  .hand-btn:disabled {
    cursor: default;
    opacity: 0.92;
  }

  .hand-count {
    font-size: 0.72rem;
    color: #7c2d12;
    font-weight: 800;
  }

  .board-frame {
    background: linear-gradient(145deg, #ecc77e, #dfa954);
    border: 2px solid #5c4018;
    border-radius: 8px;
    padding: var(--sc-board-padding, 14px 14px 8px 8px);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.35), 0 4px 12px rgba(0,0,0,0.14);
    user-select: none;
  }

  .file-coords {
    display: grid;
    grid-template-columns: repeat(9, 1fr) 16px;
    text-align: center;
    font-size: 0.68rem;
    font-weight: 700;
    color: #3f2b0d;
    margin-bottom: 2px;
  }

  .board-main {
    display: grid;
    grid-template-columns: 1fr 16px;
    align-items: stretch;
  }

  .board-grid {
    position:relative;
    display: grid;
    grid-template-columns: repeat(9, 1fr);
    grid-template-rows: repeat(9, minmax(0, 1fr));
    aspect-ratio: 1 / 1.06;
    border-top: 1.5px solid var(--_board-line);
    border-left: 1.5px solid var(--_board-line);
  }

  .guide-arrows { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; overflow:visible; z-index:1; }
  .rank-coords {
    display: grid;
    grid-template-rows: repeat(9, 1fr);
    align-items: center;
    justify-items: center;
    font-size: 0.68rem;
    font-weight: 700;
    color: #3f2b0d;
    padding-left: 3px;
  }

  .sq:focus-visible { outline:3px solid #1448ad; outline-offset:-3px; z-index:2; }
  @media (prefers-reduced-motion: reduce) {
    *, *::after, *::before { animation:none !important; transition:none !important; }
  }
  .sq {
    position: relative;
    border-right: 1px solid var(--_board-line);
    border-bottom: 1px solid var(--_board-line);
    background: transparent;
    border-top: 0;
    border-left: 0;
    min-width: 0;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    touch-action: manipulation;
  }

  .sq[data-last="true"] {
    background: var(--_last-sq);
  }

  .sq[data-selected="true"] {
    background: rgba(37, 99, 235, 0.34);
  }

  .sq[data-legal="true"]::after {
    content: "";
    position: absolute;
    width: 30%;
    height: 30%;
    border-radius: 50%;
    background: rgba(29, 78, 216, 0.62);
    pointer-events: none;
  }

  .sq[data-legal="true"][data-has-piece="true"]::after {
    width: 84%;
    height: 84%;
    background: transparent;
    border: 2.5px solid rgba(220, 38, 38, 0.75);
  }

  .koma {
    width: 88%;
    height: 90%;
    background: linear-gradient(180deg, #fffbeb 0%, #f5e1b5 100%);
    color: var(--_koma-fg);
    clip-path: polygon(50% 3%, 89% 21%, 96% 96%, 4% 96%, 11% 21%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: clamp(0.85rem, 4.1cqi, 1.32rem);
    line-height: 1;
    filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.32));
    transition: transform 0.14s ease;
    padding-top: 3px;
  }

  .koma[data-promoted="true"] {
    color: var(--_koma-prom);
  }

  .koma[data-gote="true"] {
    transform: rotate(180deg);
  }

  .koma-intl {
    font-size: 0.52rem;
    font-weight: 700;
    opacity: 0.75;
    letter-spacing: -0.02em;
    margin-top: 1px;
  }

  .tv-ticker {
    margin-top: 10px;
    background: var(--_studio-bg);
    color: var(--_studio-fg);
    border-radius: 12px;
    padding: 10px 12px;
    min-height: 78px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .outcome-banner {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.76rem;
    font-weight: 800;
    padding: 2px 8px;
    border-radius: 6px;
    align-self: flex-start;
  }

  .outcome-banner[data-kind="actual"] {
    background: #fef08a;
    color: #713f12;
  }

  .outcome-banner[data-kind="alt"] {
    background: #bbf7d0;
    color: #14532d;
  }

  .outcome-banner[data-kind="other"] {
    background: #e0e7ff;
    color: #1e3a8a;
  }

  .dialogue-line {
    font-size: 0.85rem;
    line-height: 1.48;
    display: flex;
    align-items: baseline;
    gap: 7px;
    padding: 3px 5px;
    border-radius: 6px;
    transition: background-color 0.18s;
  }

  .dialogue-line[data-speaking="true"] {
    background: rgba(250, 204, 21, 0.18);
  }

  .speaker-chip {
    font-size: 0.7rem;
    font-weight: 800;
    padding: 1px 6px;
    border-radius: 4px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .speaker-chip[data-role="listener"] {
    background: #f472b6;
    color: #1f1218;
  }

  .speaker-chip[data-role="commentator"] {
    background: #38bdf8;
    color: #082f49;
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 10px;
  }

  .btn-group {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ctrl-btn {
    border: 1px solid var(--_border);
    background: var(--_bg);
    padding: 6px 10px;
    border-radius: 8px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
  }

  .ctrl-btn:hover {
    border-color: var(--_accent);
  }

  .ctrl-btn.primary {
    background: var(--_accent);
    color: #fff;
    border-color: var(--_accent);
  }

  .footer-credit {
    margin-top: 8px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 0.72rem;
    color: var(--_muted);
  }

  .create-link {
    color: var(--_accent);
    text-decoration: none;
    font-weight: 700;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }

  dialog:modal {
    overscroll-behavior: contain;
    border: 1px solid var(--_border);
    border-radius: 14px;
    padding: 16px;
    background: var(--_bg);
    color: var(--_fg);
    box-shadow: 0 16px 40px rgba(0,0,0,0.3);
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.45);
    overflow: hidden;
    overscroll-behavior: contain;
  }

  .prom-title {
    font-size: 0.95rem;
    font-weight: 700;
    margin: 0 0 12px 0;
    text-align: center;
  }

  .prom-actions {
    display: flex;
    gap: 10px;
    justify-content: center;
  }
}
`;

const DEFAULT_FALLBACK_CARD = PUBLIC_DOMAIN_SAMPLES[0].card;

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== 'undefined' ? HTMLElement : (class {} as unknown as typeof HTMLElement);

export class ShogiCastElement extends BaseHTMLElement {
  static observedAttributes = ['card', 'persona', 'lang', 'intl-pieces', 'muted'];

  #shadow: ShadowRoot;
  #internals: ElementInternals | null = null;
  #audio = new ShogiBroadcastAudio();
  #card: NextMoveCard = DEFAULT_FALLBACK_CARD;
  #pos: Position = Position.newBySFEN(DEFAULT_FALLBACK_CARD.sfen)!;
  #selectedFrom: Square | PieceType | null = null;
  #legalTargets = new Map<number, { base?: Move; prom?: Move }>();
  #lastHighlightSq: Square | null = null;
  #solvedOutcome: 'actual' | 'alt' | 'other' | null = null;
  #chosenUsi: string | null = null;
  #lines: DialogueLine[] = [];
  #speakingLineIdx = -1;
  #animTimers: number[] = [];
  #mounted = false;
  #review = false;
  #playInteractive = false;
  #waitingCell: string | null = null;
  #reviewFlip = false;
  #guide?: BoardGuide;

  get #interactive(): boolean {
    return this.#review ? this.#playInteractive : !this.#solvedOutcome;
  }

  showReviewPosition(
    sfen: string,
    lastMove: string | undefined,
    flip: boolean,
    guide?: BoardGuide,
  ): void {
    const pos = Position.newBySFEN(sfen);
    if (!pos) return;
    this.#clearTimers();
    this.#audio.stopSpeech();
    this.#review = true;
    this.#playInteractive = false;
    this.#guide = guide;
    this.#reviewFlip = flip;
    this.#pos = pos;
    this.#selectedFrom = null;
    this.#legalTargets.clear();
    this.#lastHighlightSq = lastMove ? Square.newByUSI(lastMove.slice(2, 4)) : null;
    this.#render();
  }

  showPlayPosition(sfen: string, lastMove?: string, flip = false, interactive = true): void {
    const pos = Position.newBySFEN(sfen);
    if (!pos) return;
    this.#clearTimers();
    // Play mode owns speech across board redraws (including an immediate AI reply).
    this.#review = true;
    this.#playInteractive = interactive;
    this.#guide = undefined;
    this.#reviewFlip = flip;
    this.#pos = pos;
    this.#selectedFrom = null;
    this.#legalTargets.clear();
    this.#solvedOutcome = null;
    this.#lastHighlightSq = lastMove ? Square.newByUSI(lastMove.slice(2, 4)) : null;
    this.#render();
  }
  #loadId = 0;
  #pendingPromotionResolve: ((promote: boolean | null) => void) | null = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    if (typeof this.attachInternals === 'function') {
      try {
        this.#internals = this.attachInternals();
      } catch {
        this.#internals = null;
      }
    }
  }

  get cardData(): NextMoveCard {
    return this.#card;
  }

  set cardData(value: NextMoveCard) {
    this.#loadId++;
    this.#card = normalizeCard(value);
    this.#resetToStart(false);
  }

  get audioEngine(): ShogiBroadcastAudio {
    return this.#audio;
  }

  get langMode(): Language {
    return this.getAttribute('lang') === 'en' ? 'en' : 'ja';
  }

  set langMode(val: Language) {
    this.setAttribute('lang', val);
  }

  get intlPieces(): boolean {
    return this.hasAttribute('intl-pieces');
  }

  set intlPieces(on: boolean) {
    this.toggleAttribute('intl-pieces', on);
  }

  connectedCallback(): void {
    if (!this.#mounted) {
      this.#mounted = true;
      this.#buildInitialDom();
    }
    this.#audio.muted = this.hasAttribute('muted');
    const token = this.getAttribute('card');
    if (token) {
      void this.#loadToken(token);
    } else {
      this.#resetToStart(false);
    }
  }

  disconnectedCallback(): void {
    this.#clearTimers();
    this.#audio.stopSpeech();
  }

  attributeChangedCallback(name: string, oldVal: string | null, newVal: string | null): void {
    if (oldVal === newVal || !this.#mounted) return;
    if (name === 'card' && newVal) {
      void this.#loadToken(newVal);
    } else if (name === 'persona' && newVal) {
      const p = newVal as PersonaId;
      if (PERSONAS[p] && this.#card.persona !== p) {
        this.#card = { ...this.#card, persona: p };
        this.#refreshDialogueOnly();
      }
    } else if (name === 'lang' || name === 'intl-pieces') {
      this.#refreshDialogueOnly();
    } else if (name === 'muted') {
      this.#audio.muted = this.hasAttribute('muted');
      this.#render();
    }
  }

  async #loadToken(token: string): Promise<void> {
    const id = ++this.#loadId;
    try {
      const decoded = await decodeCard(token);
      if (id !== this.#loadId) return;
      const overridePersona = this.getAttribute('persona') as PersonaId | null;
      if (overridePersona && PERSONAS[overridePersona]) {
        decoded.persona = overridePersona;
      }
      this.#card = decoded;
      this.#resetToStart(false);
    } catch {
      if (id !== this.#loadId) return;
      this.#resetToStart(false);
      this.dispatchEvent(new CustomEvent('sc-error'));
    }
  }

  #clearTimers(): void {
    for (const id of this.#animTimers) {
      window.clearTimeout(id);
    }
    this.#animTimers = [];
  }

  #setCustomState(state: string, active: boolean): void {
    if (!this.#internals?.states) return;
    if (active) this.#internals.states.add(state);
    else this.#internals.states.delete(state);
  }

  #resetToStart(autoSpeak = false): void {
    this.#review = false;
    this.#guide = undefined;
    this.#waitingCell = null;
    this.#playInteractive = false;
    this.#clearTimers();
    this.#audio.stopSpeech();
    const fresh = Position.newBySFEN(this.#card.sfen);
    if (!fresh) return;
    this.#pos = fresh;
    this.#selectedFrom = null;
    this.#legalTargets.clear();
    this.#solvedOutcome = null;
    this.#chosenUsi = null;
    this.#speakingLineIdx = -1;
    this.#setCustomState('solved', false);

    // Highlight opponent's last move destination square
    this.#lastHighlightSq = null;
    if (this.#card.lastMove) {
      const destStr = this.#card.lastMove.slice(2, 4);
      this.#lastHighlightSq = Square.newByUSI(destStr);
    }

    this.#lines = composePromptDialogue(this.#card, this.langMode);
    this.#render();
    if (autoSpeak) {
      void this.#speakCurrentLines();
    }
  }

  #refreshDialogueOnly(): void {
    if (this.#solvedOutcome && this.#chosenUsi) {
      const res = composeResultDialogue(this.#card, this.#chosenUsi, this.langMode);
      this.#lines = res.lines;
    } else {
      this.#lines = composePromptDialogue(this.#card, this.langMode);
    }
    this.#render();
  }

  async #speakCurrentLines(): Promise<void> {
    this.#setCustomState('speaking', true);
    await this.#audio
      .speakDialogue(this.#lines, this.langMode, (idx) => {
        this.#speakingLineIdx = idx;
        this.#updateSpeakingHighlight();
      })
      .catch(() => {
        this.#speakingLineIdx = -1;
        this.#updateSpeakingHighlight();
      });
    this.#setCustomState('speaking', false);
  }

  #selectSource(source: Square | PieceType): void {
    if (!this.#interactive) return;
    if (
      this.#selectedFrom &&
      ((source instanceof Square &&
        this.#selectedFrom instanceof Square &&
        source.equals(this.#selectedFrom)) ||
        source === this.#selectedFrom)
    ) {
      this.#selectedFrom = null;
      this.#legalTargets.clear();
      this.#render();
      return;
    }

    this.#selectedFrom = source;
    this.#legalTargets.clear();

    for (const sq of Square.all) {
      const base = this.#pos.createMove(source, sq);
      if (!base) continue;
      const entry: { base?: Move; prom?: Move } = {};
      if (source instanceof Square) {
        const piece = this.#pos.board.at(source);
        if (piece && isPromotable(piece.type)) {
          const prom = base.withPromote();
          if (this.#pos.isValidMove(prom)) entry.prom = prom;
        }
      }
      if (this.#pos.isValidMove(base)) entry.base = base;
      if (entry.base || entry.prom) {
        this.#legalTargets.set(sq.index, entry);
      }
    }
    this.#render();
  }

  async #handleSquareTap(sq: Square): Promise<void> {
    if (!this.#interactive) return;

    const targetMovePair = this.#legalTargets.get(sq.index);
    if (this.#selectedFrom && targetMovePair) {
      let chosen: Move | undefined;
      if (targetMovePair.prom && targetMovePair.base) {
        const wantPromote = await this.#askPromotionDialog();
        if (wantPromote === null) return;
        chosen = wantPromote ? targetMovePair.prom : targetMovePair.base;
      } else {
        chosen = targetMovePair.prom ?? targetMovePair.base;
      }
      if (chosen) {
        this.#commitPlayerMove(chosen);
      }
      return;
    }

    const piece = this.#pos.board.at(sq);
    if (piece && piece.color === this.#pos.color) {
      this.#selectSource(sq);
    } else {
      this.#selectedFrom = null;
      this.#legalTargets.clear();
      this.#render();
    }
  }

  #commitPlayerMove(move: Move): void {
    this.#clearTimers();
    this.#selectedFrom = null;
    this.#legalTargets.clear();

    if (this.#review && this.#playInteractive) {
      this.#pos.doMove(move);
      this.#lastHighlightSq = move.to;
      this.#audio.playKomaSnap(move.promote || !!move.capturedPieceType);
      this.#render();
      this.dispatchEvent(
        new CustomEvent('sc-play-move', {
          detail: { usi: move.usi },
          bubbles: true,
          composed: true,
        }),
      );
      return;
    }

    const usi = move.usi;
    this.#chosenUsi = usi;
    const result = composeResultDialogue(this.#card, usi, this.langMode);
    this.#solvedOutcome = result.outcome;
    this.#lines = result.lines;
    this.#setCustomState('solved', true);

    if (this.#card.persona === 'hot') {
      this.#audio.playByoyomiBeep(true);
    }

    // Step 1: Execute user's chosen move immediately
    this.#pos.doMove(move);
    this.#lastHighlightSq = move.to;
    this.#audio.playKomaSnap(move.promote || !!move.capturedPieceType);
    this.#render();

    // Start broadcast commentary speech immediately!
    void this.#speakCurrentLines();

    // Step 2: Animate 1-2 ply continuation sequence (opponent reply & follow-up)
    const remaining = result.replayUsi.slice(1);
    remaining.forEach((replyUsi, idx) => {
      const timerId = window.setTimeout(
        () => {
          const nextMove = this.#pos.createMoveByUSI(replyUsi);
          if (nextMove && this.#pos.isValidMove(nextMove)) {
            this.#pos.doMove(nextMove);
            this.#lastHighlightSq = nextMove.to;
            this.#audio.playKomaSnap(nextMove.promote || !!nextMove.capturedPieceType);
            this.#render();
          }
        },
        650 * (idx + 1),
      );
      this.#animTimers.push(timerId);
    });

    this.dispatchEvent(
      new CustomEvent('sc-move', {
        detail: { usi, outcome: result.outcome },
        bubbles: true,
        composed: true,
      }),
    );
  }

  #playSolutionLine(which: 'actual' | 'alt'): void {
    this.#resetToStart(false);
    const seq = which === 'alt' && this.#card.alt?.length ? this.#card.alt : this.#card.actual;
    if (!seq.length) return;
    const m = this.#pos.createMoveByUSI(seq[0]);
    if (m && this.#pos.isValidMove(m)) {
      this.#commitPlayerMove(m);
    }
  }

  #askPromotionDialog(): Promise<boolean | null> {
    const dlg = this.#shadow.querySelector('dialog') as HTMLDialogElement | null;
    if (!dlg || typeof dlg.showModal !== 'function') {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      this.#pendingPromotionResolve = resolve;
      dlg.returnValue = '';
      dlg.showModal();
    });
  }

  #buildInitialDom(): void {
    const style = document.createElement('style');
    style.textContent = COMPONENT_STYLES;

    const root = document.createElement('div');
    root.className = 'card-shell';
    root.setAttribute('part', 'card');

    const dlg = document.createElement('dialog');
    dlg.setAttribute('aria-labelledby', 'prom-heading');
    dlg.innerHTML = `
      <h1 id="prom-heading" class="prom-title">成りますか？ / Promote?</h1>
      <form method="dialog" class="prom-actions">
        <button type="submit" value="promote" class="ctrl-btn primary" autofocus>成る (Promote)</button>
        <button type="submit" value="unpromote" class="ctrl-btn">不成 (Stay)</button>
      </form>
    `;
    dlg.addEventListener('close', () => {
      const val = dlg.returnValue;
      dlg.returnValue = '';
      const res = this.#pendingPromotionResolve;
      this.#pendingPromotionResolve = null;
      if (res) {
        if (val === 'promote') res(true);
        else if (val === 'unpromote') res(false);
        else res(null);
      }
    });

    this.#shadow.replaceChildren(style, root, dlg);
  }

  #updateSpeakingHighlight(): void {
    const lineEls = this.#shadow.querySelectorAll('.dialogue-line');
    lineEls.forEach((el, idx) => {
      el.setAttribute('data-speaking', idx === this.#speakingLineIdx ? 'true' : 'false');
    });
  }

  #renderKomadai(color: Color, isInteractive: boolean, lang: Language): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'komadai';
    bar.part.add('hand');
    if (color === this.#pos.color) bar.part.add('turn');

    const label = document.createElement('span');
    label.className = 'komadai-label';
    if (lang === 'en') {
      label.textContent = color === Color.BLACK ? '☗ Black Hand' : '☖ White Hand';
    } else {
      label.textContent = color === Color.BLACK ? '▲先手 持駒' : '△後手 持駒';
    }
    bar.appendChild(label);

    const wrap = document.createElement('div');
    wrap.className = 'komadai-pieces';
    const hand = this.#pos.hand(color);
    let hasAny = false;

    for (const pt of handPieceTypes) {
      const cnt = hand.count(pt);
      if (cnt <= 0) continue;
      hasAny = true;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hand-btn';
      btn.disabled = !isInteractive;
      if (isInteractive && this.#selectedFrom === pt) {
        btn.setAttribute('data-selected', 'true');
      }
      const kanji = document.createElement('span');
      kanji.textContent = PIECE_KANJI_TV[pt];
      btn.appendChild(kanji);
      if (this.intlPieces) {
        const sub = document.createElement('span');
        sub.className = 'koma-intl';
        sub.textContent = PIECE_INTL_SUB[pt].slice(0, 1);
        btn.appendChild(sub);
      }
      if (cnt > 1) {
        const cEl = document.createElement('span');
        cEl.className = 'hand-count';
        cEl.textContent = String(cnt);
        btn.appendChild(cEl);
      }
      if (isInteractive) {
        btn.addEventListener('click', () => this.#selectSource(pt));
      }
      wrap.appendChild(btn);
    }

    if (!hasAny) {
      const none = document.createElement('span');
      none.style.fontSize = '0.75rem';
      none.style.color = 'var(--_muted)';
      none.textContent = lang === 'en' ? 'None' : 'なし';
      wrap.appendChild(none);
    }

    bar.appendChild(wrap);
    return bar;
  }

  /** Toggle an analysis overlay without interrupting a spoken line. */
  showGuide(guide?: BoardGuide) {
    const grid = this.#shadow.querySelector('.board-grid');
    if (!grid || !this.#review) return;
    this.#guide = guide;
    grid.querySelector('.guide-arrows')?.remove();
    if (!guide || this.#selectedFrom) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.classList.add('guide-arrows');
    svg.setAttribute('viewBox', '0 0 900 900');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', guide.text);
    const point = (usi: string) => {
      const s = Square.newByUSI(usi)!;
      return [
        (this.#reviewFlip ? s.file : 10 - s.file) * 100 - 50,
        (this.#reviewFlip ? 10 - s.rank : s.rank) * 100 - 50,
      ];
    };
    const draw = (d: string, ink: string, width: number) => {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke', ink);
      path.setAttribute('stroke-width', String(width));
      svg.append(path);
      return path;
    };
    for (const [start, end] of guide.arrows) {
      const [x, y] = point(start),
        [a, b] = point(end);
      const len = Math.hypot(a - x, b - y);
      if (!len) continue;
      const u = (a - x) / len,
        v = (b - y) / len;
      const tipX = a - 29 * u,
        tipY = b - 29 * v;
      const d = [
        'M',
        x + 31 * u,
        y + 31 * v,
        'L',
        tipX,
        tipY,
        'm',
        -18 * u + 13 * v,
        -18 * v - 13 * u,
        'L',
        tipX,
        tipY,
        'l',
        -18 * u - 13 * v,
        -18 * v + 13 * u,
      ].join(' ');
      draw(d, '#fff8e7', 15);
      draw(
        d,
        guide.kind === 'guard' ||
          (guide.kind === 'check' && guide.arrows.some(([from]) => from === end))
          ? '#07655d'
          : guide.kind === 'move'
            ? '#2455a1'
            : '#b12e20',
        9,
      );
    }
    for (const destination of [...(guide.escapes ?? []), ...(guide.blocks ?? [])]) {
      const [x, y] = point(destination);
      const d = ['M', x - 41, y - 41, 'h82v82h-82Z'].join(' ');
      draw(d, '#fff8e7', 10);
      draw(d, guide.escapes?.includes(destination) ? '#1756a2' : '#006444', 6).setAttribute(
        'stroke-dasharray',
        '15 12',
      );
    }
    grid.append(svg);
  }

  #render(): void {
    const root = this.#shadow.querySelector('.card-shell');
    if (!root) return;

    const lang = this.langMode;
    const meta = PERSONAS[this.#card.persona] ?? PERSONAS.tv;
    const flip = this.#review ? this.#reviewFlip : Boolean(this.#card.flip);
    const topColor = flip ? Color.BLACK : Color.WHITE;
    const bottomColor = flip ? Color.WHITE : Color.BLACK;

    const focus = this.#shadow.activeElement;
    // Retain the keyboard square through the temporary read-only board during an AI move.
    const previousCell = focus?.classList.contains('sq')
      ? focus.getAttribute('aria-label')
      : this.#review && document.activeElement === document.body
        ? this.#waitingCell
        : null;
    this.#waitingCell = this.#review && !this.#playInteractive ? previousCell : null;
    root.replaceChildren();

    // 1. TV Broadcast Header
    const header = document.createElement('div');
    header.className = 'tv-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'tv-title-wrap';

    const badge = document.createElement('span');
    badge.className = 'tv-badge';
    badge.textContent = lang === 'en' ? meta.badgeEn : meta.badgeJa;

    const title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent =
      this.#card.title ||
      (lang === 'en' ? 'What would you play here?' : '次の一手・あなたならどう指す？');

    titleWrap.append(badge, title);

    const turnPill = document.createElement('span');
    turnPill.className = 'turn-pill';
    const startPos = Position.newBySFEN(this.#card.sfen);
    const questionColor = startPos ? startPos.color : this.#pos.color;
    if (lang === 'en') {
      turnPill.textContent = questionColor === Color.BLACK ? '☗ Black to move' : '☖ White to move';
    } else {
      turnPill.textContent = questionColor === Color.BLACK ? '▲先手番' : '△後手番';
    }

    header.append(titleWrap, turnPill);
    if (!this.#review) root.appendChild(header);

    // 2. Persona Switcher Pills (4 broadcast vibes!)
    const personaBar = document.createElement('div');
    personaBar.className = 'persona-bar';
    personaBar.setAttribute('role', 'group');
    personaBar.setAttribute('aria-label', lang === 'en' ? 'Commentary Style' : '解説の雰囲気切替');

    for (const pId of ['tv', 'study', 'hot', 'class'] as PersonaId[]) {
      const pMeta = PERSONAS[pId];
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'persona-btn';
      pBtn.setAttribute('aria-pressed', this.#card.persona === pId ? 'true' : 'false');
      pBtn.textContent = lang === 'en' ? pMeta.badgeEn : pMeta.badgeJa;
      pBtn.addEventListener('click', () => {
        this.#card = { ...this.#card, persona: pId };
        this.dispatchEvent(new CustomEvent('sc-persona', { detail: pId }));
        this.#refreshDialogueOnly();
        void this.#speakCurrentLines();
      });
      personaBar.appendChild(pBtn);
    }
    if (!this.#review) root.appendChild(personaBar);

    // 3. Top Komadai
    const interactive = this.#interactive;
    root.appendChild(
      this.#renderKomadai(topColor, interactive && this.#pos.color === topColor, lang),
    );

    // 4. Shogi Board Grid
    const boardFrame = document.createElement('div');
    boardFrame.className = 'board-frame';
    boardFrame.setAttribute('part', 'board');

    const fileRow = document.createElement('div');
    fileRow.className = 'file-coords';
    const files = flip ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
    for (const f of files) {
      const sp = document.createElement('span');
      sp.textContent = String(f);
      fileRow.appendChild(sp);
    }
    fileRow.appendChild(document.createElement('span'));
    boardFrame.appendChild(fileRow);

    const boardMain = document.createElement('div');
    boardMain.className = 'board-main';

    const grid = document.createElement('div');
    grid.className = 'board-grid';
    grid.part.add('grid');
    grid.setAttribute('role', 'group');
    grid.setAttribute(
      'aria-label',
      lang === 'ja'
        ? '将棋盤。矢印キーで移動、Enterで選択'
        : 'Board. Arrow keys move, Enter selects.',
    );
    if (interactive)
      grid.addEventListener('keydown', (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const cell = (event.target as HTMLElement).closest('button');
        if (!cell) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          this.#selectedFrom = null;
          this.#legalTargets.clear();
          this.#render();
          return;
        }
        const index = Array.prototype.indexOf.call(grid.children, cell);
        const delta: Record<string, number> = {
          ArrowUp: -9,
          ArrowDown: 9,
          ArrowLeft: index % 9 ? -1 : 0,
          ArrowRight: index % 9 === 8 ? 0 : 1,
        };
        if (!Object.hasOwn(delta, event.key)) return;
        event.preventDefault();
        (grid.children[index + delta[event.key]] as HTMLElement | undefined)?.focus();
      });

    // Ensure clean 1..9 or 9..1
    const cleanRanks = flip ? [9, 8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];

    for (const r of cleanRanks) {
      for (const f of files) {
        const sq = new Square(f, r);
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'sq';
        cell.setAttribute('aria-label', `${f}${RANK_KANJI[r - 1]}`);

        if (this.#lastHighlightSq?.equals(sq)) {
          cell.setAttribute('data-last', 'true');
        }
        if (this.#selectedFrom instanceof Square && this.#selectedFrom.equals(sq)) {
          cell.setAttribute('data-selected', 'true');
        }
        if (this.#legalTargets.has(sq.index)) {
          cell.setAttribute('data-legal', 'true');
        }

        const piece = this.#pos.board.at(sq);
        if (piece) {
          cell.setAttribute('data-has-piece', 'true');
          const koma = document.createElement('div');
          koma.className = 'koma';
          koma.part.add('piece');
          if (PROMOTED_TYPES.has(piece.type)) {
            koma.setAttribute('data-promoted', 'true');
          }
          const isUpsideDown = flip ? piece.color === Color.BLACK : piece.color === Color.WHITE;
          if (isUpsideDown) {
            koma.setAttribute('data-gote', 'true');
          }
          const kText = document.createElement('span');
          kText.textContent = PIECE_KANJI_TV[piece.type];
          koma.appendChild(kText);

          if (this.intlPieces) {
            const sub = document.createElement('span');
            sub.className = 'koma-intl';
            sub.textContent = PIECE_INTL_SUB[piece.type];
            koma.appendChild(sub);
          }
          cell.appendChild(koma);
        }

        const owner =
          piece?.color === Color.BLACK
            ? lang === 'ja'
              ? '先手'
              : 'Black'
            : lang === 'ja'
              ? '後手'
              : 'White';
        const accessible = document.createElement('span');
        accessible.id = 'square-' + sq.usi;
        accessible.hidden = true;
        accessible.textContent =
          cell.getAttribute('aria-label') +
          ' ' +
          [
            piece
              ? owner + ' ' + (lang === 'ja' ? PIECE_KANJI_TV[piece.type] : piece.type)
              : lang === 'ja'
                ? '空き'
                : 'Empty',
            cell.dataset.last && (lang === 'ja' ? '直前の手' : 'Last move'),
            cell.dataset.selected && (lang === 'ja' ? '選択中' : 'Selected'),
            cell.dataset.legal && (lang === 'ja' ? '移動可能' : 'Legal target'),
          ]
            .filter(Boolean)
            .join(' ');
        cell.append(accessible);
        cell.setAttribute('aria-labelledby', accessible.id);
        if (interactive) cell.setAttribute('aria-pressed', String(!!cell.dataset.selected));
        if (!interactive) {
          cell.tabIndex = -1;
          cell.style.cursor = 'default';
        } else {
          cell.tabIndex = (
            previousCell
              ? cell.getAttribute('aria-label') === previousCell
              : f === 5 && r === 5
          )
            ? 0
            : -1;
          cell.onfocus = () => {
            const old = grid.querySelector<HTMLElement>('[tabindex="0"]');
            if (old) old.tabIndex = -1;
            cell.tabIndex = 0;
          };
          cell.onclick = () => {
            void this.#handleSquareTap(sq);
          };
        }
        grid.appendChild(cell);
      }
    }

    const rankCol = document.createElement('div');
    rankCol.className = 'rank-coords';
    for (const r of cleanRanks) {
      const sp = document.createElement('span');
      sp.textContent = lang === 'en' ? String(r) : RANK_KANJI[r - 1];
      rankCol.appendChild(sp);
    }

    boardMain.append(grid, rankCol);
    boardFrame.appendChild(boardMain);
    root.appendChild(boardFrame);
    if (this.#guide) this.showGuide(this.#guide);
    if (previousCell && interactive)
      grid.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });

    // 5. Bottom Komadai
    root.appendChild(
      this.#renderKomadai(bottomColor, interactive && this.#pos.color === bottomColor, lang),
    );
    if (this.#review) return;

    // 6. TV Commentary Ticker Box
    const ticker = document.createElement('div');
    ticker.className = 'tv-ticker';
    ticker.setAttribute('part', 'commentary');
    ticker.setAttribute('aria-live', 'polite');

    if (this.#solvedOutcome) {
      const outBadge = document.createElement('div');
      outBadge.className = 'outcome-banner';
      outBadge.setAttribute('data-kind', this.#solvedOutcome);
      if (this.#solvedOutcome === 'actual') {
        outBadge.textContent = lang === 'en' ? '★ Card continuation' : '★ カードの本譜';
      } else if (this.#solvedOutcome === 'alt') {
        outBadge.textContent =
          lang === 'en' ? '◆ Featured Study Continuation' : '◆ 注目の検討手（別案ルート）';
      } else {
        outBadge.textContent = lang === 'en' ? '● Legal Move Played' : '● その他の合法手';
      }
      ticker.appendChild(outBadge);
    }

    this.#lines.forEach((line, idx) => {
      const row = document.createElement('div');
      row.className = 'dialogue-line';
      row.setAttribute('data-speaking', idx === this.#speakingLineIdx ? 'true' : 'false');

      const chip = document.createElement('span');
      chip.className = 'speaker-chip';
      chip.setAttribute('data-role', line.role);
      chip.textContent = line.speakerLabel;

      const body = document.createElement('span');
      body.textContent = line.text;

      row.append(chip, body);
      ticker.appendChild(row);
    });
    root.appendChild(ticker);

    // 7. Interactive Controls Bar
    const controls = document.createElement('div');
    controls.className = 'controls-bar';

    const leftBtns = document.createElement('div');
    leftBtns.className = 'btn-group';

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'ctrl-btn';
    speakBtn.textContent = lang === 'en' ? '🔊 Play Voice' : '🔊 解説を聴く';
    speakBtn.addEventListener('click', async () => {
      if (!(await this.#audio.ready(lang))) {
        speakBtn.textContent =
          lang === 'en' ? 'No local English voice' : '端末の日本語音声が見つかりません';
        return;
      }
      this.removeAttribute('muted');
      this.#audio.muted = false;
      void this.#speakCurrentLines();
    });

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'ctrl-btn';
    muteBtn.textContent = this.#audio.muted
      ? lang === 'en'
        ? '🔇 Muted'
        : '🔇 消音中'
      : lang === 'en'
        ? '🔈 Sound ON'
        : '🔈 音ON';
    muteBtn.addEventListener('click', () => {
      this.#audio.muted = !this.#audio.muted;
      this.toggleAttribute('muted', this.#audio.muted);
      this.#render();
    });

    leftBtns.append(speakBtn, muteBtn);

    const rightBtns = document.createElement('div');
    rightBtns.className = 'btn-group';

    if (this.#solvedOutcome) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ctrl-btn primary';
      resetBtn.textContent = lang === 'en' ? '↺ Try Another Move' : '↺ 局面を戻して別手を指す';
      resetBtn.addEventListener('click', () => this.#resetToStart(false));
      rightBtns.appendChild(resetBtn);

      if (this.#solvedOutcome !== 'actual') {
        const showActual = document.createElement('button');
        showActual.type = 'button';
        showActual.className = 'ctrl-btn';
        showActual.textContent = lang === 'en' ? '▶ Main line' : '▶ 本譜の手';
        showActual.addEventListener('click', () => this.#playSolutionLine('actual'));
        rightBtns.appendChild(showActual);
      }
      if (this.#solvedOutcome !== 'alt' && this.#card.alt?.length) {
        const showAlt = document.createElement('button');
        showAlt.type = 'button';
        showAlt.className = 'ctrl-btn';
        showAlt.textContent = lang === 'en' ? '◆ Study Move' : '◆ 検討手';
        showAlt.addEventListener('click', () => this.#playSolutionLine('alt'));
        rightBtns.appendChild(showAlt);
      }
    } else {
      const hintBtn = document.createElement('button');
      hintBtn.type = 'button';
      hintBtn.className = 'ctrl-btn';
      hintBtn.textContent = lang === 'en' ? '▶ Reveal line' : '▶ 本譜の進行を見る';
      hintBtn.addEventListener('click', () => this.#playSolutionLine('actual'));
      rightBtns.appendChild(hintBtn);
    }

    controls.append(leftBtns, rightBtns);
    root.appendChild(controls);

    // 8. Viral Loop Footer
    const footer = document.createElement('div');
    footer.className = 'footer-credit';

    const brand = document.createElement('span');
    brand.textContent =
      lang === 'en' ? 'Next-Move Broadcast Card (MIT)' : '次の一手・大盤解説カード';

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'create-link';
    createBtn.textContent = lang === 'en' ? 'Create from your game →' : '自分の棋譜から作る →';
    createBtn.addEventListener('click', () => {
      const handled = !this.dispatchEvent(
        new CustomEvent('sc-open-creator', {
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
      if (!handled && typeof window !== 'undefined') {
        const base = this.getAttribute('creator-url') || window.location.pathname;
        if (!/^https?:$/.test(new URL(base, document.baseURI).protocol)) return;
        window.open(`${base}#create=1`, '_blank', 'noopener');
      }
    });

    footer.appendChild(brand);
    if (this.hasAttribute('creator-url')) footer.appendChild(createBtn);
    root.appendChild(footer);
  }
}

export function registerShogiCastElement(tagName = 'shogi-cast'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tagName)) {
    customElements.define(tagName, ShogiCastElement);
  }
}

registerShogiCastElement();

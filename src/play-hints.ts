import { Position } from 'tsshogi';
import type { Frame } from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { listLegalMoves } from './moves';
import { quickMove } from './play-cpu';
import { type HintStep, hintSteps } from './play-tools';

export function createHints(
  player: ShogiCastElement,
  byId: <T extends HTMLElement = HTMLElement>(id: string) => T,
  hooks: {
    position: () => string;
    recorded: () => Frame | undefined;
    flip: () => boolean;
    search: (
      sfen: string,
      usi: string,
      budget: number,
      depth: number,
    ) => Promise<DeepResult | null>;
    cancel: () => void;
    board: () => void;
    judgement: typeof import('./broadcast').judgement;
  },
) {
  const { position, flip, search, cancel, board, judgement } = hooks;
  const button = byId<HTMLButtonElement>('hint');
  const panel = byId('lesson');
  const text = byId('idea');
  const explain = byId('explain');
  const reveal = byId<HTMLButtonElement>('reveal');
  const preview = byId('preview');
  const sequence = byId('sequence');
  const comparison = byId('comparison');
  let steps: HintStep[] = [];
  let previewPly = 0;
  let request = 0;
  let thinking = false;

  function reset() {
    request++;
    if (thinking) cancel();
    thinking = false;
    steps = [];
    previewPly = 0;
    panel.hidden = true;
    button.setAttribute('aria-pressed', 'false');
    player.showGuide();
  }
  function redraw() {
    if (panel.hidden || !steps.length || !reveal.hidden) return;
    byId('guide-text').hidden = true;
    if (previewPly) {
      const step = steps[previewPly - 1];
      player.showPlayPosition(step.sfen, step.usi, flip(), false);
    } else player.showGuide(steps[0].guide);
  }
  function view(ply: number) {
    previewPly = ply;
    const step = steps[Math.max(0, ply - 1)];
    text.textContent = (ply ? '読み筋 ' + ply + '手目　' : '候補手　') + step.move;
    explain.textContent = step.effect;
    byId('preview-note').hidden = !ply;
    Array.from(sequence.children).forEach((b, i) =>
      b.setAttribute('aria-pressed', String(i === ply)),
    );
    board();
  }
  reveal.onclick = () => {
    reveal.hidden = true;
    preview.hidden = false;
    sequence.replaceChildren();
    ['現在の盤', ...steps.map((s) => s.move)].forEach((label, i) => {
      const b = document.createElement('button');
      b.className = 'pill-btn';
      b.textContent = label;
      b.onclick = () => view(i);
      sequence.append(b);
    });
    view(0);
  };
  function close() {
    reset();
    board();
  }
  byId('close-hint').onclick = close;
  button.onclick = async () => {
    if (!panel.hidden) return close();
    const sfen = position();
    const pos = Position.newBySFEN(sfen)!;
    const legal = listLegalMoves(pos);
    if (!legal.length) return;
    const id = ++request;
    const recorded = hooks.recorded();
    button.setAttribute('aria-pressed', 'true');
    panel.hidden = false;
    byId('hint-depth').textContent = '次の一手';
    reveal.hidden = preview.hidden = true;
    text.textContent = '内蔵AIが候補を読んでいます…';
    thinking = true;
    const result =
      legal.length > 1 ? await search(sfen, recorded?.usi ?? legal[0].usi, 1100, 6) : null;
    if (id !== request) return;
    thinking = false;
    steps = hintSteps(sfen, result?.bestLine ?? []);
    const deep = steps.length > 0;
    if (!deep) steps = hintSteps(sfen, [quickMove(pos, legal).usi]);
    if (!steps.length) return close();
    comparison.hidden = !recorded;
    if (recorded) {
      let detail = '';
      if (steps[0].usi === recorded.usi) detail = '候補手と一致';
      else if (result && deep) {
        const reason = judgement(result);
        detail =
          result.actualMateDistance || result.bestMateDistance
            ? reason
            : '候補手との差 ' + result.loss + (reason ? ' · ' + reason : '');
      }
      comparison.textContent = '実際の手　' + recorded.move + (detail ? '　' + detail : '');
    }
    text.textContent = steps[0].idea;
    byId('hint-depth').textContent = deep
      ? '内蔵AI · 深さ' + result!.depth
      : legal.length === 1
        ? '応手は1通り'
        : '簡易評価';
    reveal.hidden = false;
  };
  return { reset, redraw, previewing: () => previewPly > 0 };
}

import { Color, formatMove, Position, standardPieceName } from 'tsshogi';
import { analyse, type Evaluation } from './analysis';
import type { Frame } from './broadcast';
import type { ShogiCastElement } from './element';
import { highlights } from './highlights';
import { type ModelHub, postJson, remoteAnalyze, remoteDeepSearch } from './model-client';
import { listLegalMoves } from './moves';
import { createPlay } from './play';
import { parseAndSanitizeGame as parse } from './sanitizer';
import { callback, profile, remember } from './story';
import { createStrategyTracker } from './strategy';
import { drawScene, movie, paper, report, sceneSteps } from './studio-media';
import type { DialogueLine, SanitizedGameTimeline as Game } from './types';
import { setupVoices } from './voice-settings';

interface Session {
  game: Game;
  frames: Frame[];
  scores: (Evaluation | undefined)[];
  hub?: ModelHub;
  memory: ReturnType<typeof remember>;
  ply: number;
  show: (ply: number) => void;
  tv: () => void;
  resume?: () => void;
}

let broadcast: (game: Game) => void;
function init(play: typeof broadcast) {
  broadcast = play;
}
function verified(sfen: string, usi: string, line: DialogueLine) {
  const pos = Position.newBySFEN(sfen)!;
  const m = pos.createMoveByUSI(usi)!;
  const facts = [formatMove(pos, m) + 'です。'];
  if (!pos.doMove(m)) return false;
  if (m.capturedPieceType) facts.push(standardPieceName(m.capturedPieceType) + 'を取りました。');
  if (m.promote) facts.push('駒を成りました。');
  if (pos.checked)
    facts.push('王手です。', '合法な応手は' + listLegalMoves(pos).length + '通りです。');
  return facts.includes(line.text);
}

function open({ game, frames, scores, hub, memory, ply, show, tv, resume }: Session) {
  const dialog = document.querySelector<HTMLDialogElement>('#story')!;
  const body = dialog.querySelector<HTMLElement>('#story-content')!;
  const output = dialog.querySelector('output')!;
  const tabs = dialog.querySelectorAll<HTMLButtonElement>('nav button');
  const index = ply - 1,
    f = frames[index],
    sfen = game.positions[index].sfen;
  let controller = new AbortController();
  const status = (text: string) => {
    output.textContent = text;
  };
  function add<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const el = document.createElement(tag);
    el.textContent = text;
    body.append(el);
    return el;
  }
  function button(text: string, run: (signal: AbortSignal) => unknown, primary = false) {
    const b = add('button', text);
    if (primary) b.className = 'primary';
    b.onclick = async () => {
      const signal = controller.signal;
      const controls = body.querySelectorAll<HTMLButtonElement>('button:enabled');
      controls.forEach((c) => {
        c.disabled = true;
      });
      try {
        await run(signal);
      } catch (e) {
        if (!signal.aborted) status(e instanceof Error ? e.message : '処理に失敗しました。');
      } finally {
        controls.forEach((c) => {
          c.disabled = false;
        });
      }
    };
    return b;
  }
  function select(label: string, values: string[], initial = 0) {
    const menu = add('select');
    menu.setAttribute('aria-label', label);
    values.forEach((v, i) => menu.add(new Option(v, String(i))));
    menu.selectedIndex = initial;
    return menu;
  }
  function jump(n: number) {
    dialog.close();
    show(n);
  }
  function history() {
    add('h3', ply + '手目　' + f.move);
    add('p', memory.links[index] || f.explanation);
    const menu = select(
      '駒を選ぶ',
      memory.pieces.map((p) => p.label + ' ・ ' + p.events.length + '場面'),
      memory.pieces.indexOf(memory.actors[index]),
    );
    const timeline = add('div');
    timeline.className = 'trail';
    const note = add('p');
    function draw() {
      timeline.replaceChildren();
      const piece = memory.pieces[menu.selectedIndex];
      for (const e of piece.events) {
        const b = button(e.ply + '　' + frames[e.ply - 1].move + '　' + e.label, () => jump(e.ply));
        b.setAttribute('aria-pressed', String(e.ply === ply));
        timeline.append(b);
      }
      note.textContent =
        '初期位置で駒を識別。各場面を押すとその手へ移動します。' +
        (piece.ambiguous ? ' 同種の持ち駒は先に入った順で追跡した推定です。' : '');
    }
    menu.onchange = draw;
    draw();
    const links = memory.links.flatMap((t, i) => (t ? [i + 1] : []));
    if (links.length) button('次の伏線回収へ', () => jump(links.find((n) => n > ply) ?? links[0]));
  }
  const ids = ['attack', 'fortress', 'greedy', 'novice'];
  const options = ['攻撃型', '守備型', '駒得優先', '遠い利きを見落とす初級型'];
  const branchLine: string[] = [];
  let branchOpponent = 0;
  function play(branch: boolean) {
    let n = ply;
    const heading = add('h3');
    const opponent =
      branch && hub?.connected
        ? select('対戦相手', ['端末内のAI', ...options.map((t) => 'Runner・' + t)], branchOpponent)
        : undefined;
    const signal = controller.signal;
    let revision = 0;
    const board = document.createElement('shogi-cast') as ShogiCastElement;
    body.append(board);
    board.setAttribute('muted', '');
    const feedback = add('p');
    feedback.className = 'answer';
    feedback.tabIndex = -1;
    feedback.setAttribute('role', 'status');
    body.insertBefore(feedback, board);
    let pos = Position.newBySFEN(sfen)!;
    let moves: string[] = [];
    const seen = new Map<string, number>();
    function start() {
      revision++;
      const entry = game.positions[n - 1];
      pos = Position.newBySFEN(entry.sfen)!;
      moves = [];
      seen.clear();
      seen.set(pos.sfen.split(' ').slice(0, 3).join(' '), 1);
      heading.textContent = n + '手目　' + (branch ? 'ここからAIと指す' : '本譜の一手を予想');
      feedback.textContent = '盤上の駒または持ち駒を選んで指してください。';
      board.showPlayPosition(entry.sfen, entry.lastMoveUsi, pos.color === Color.WHITE);
    }
    start();
    const flip = pos.color === Color.WHITE;
    function apply(usi: string) {
      const move = pos.createMoveByUSI(usi)!;
      moves.push(formatMove(pos, move));
      pos.doMove(move);
      const key = pos.sfen.split(' ').slice(0, 3).join(' ');
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      const end = !listLegalMoves(pos).length ? '終局' : count >= 4 ? '同一局面4回' : '';
      board.showPlayPosition(pos.sfen, usi, flip, !end);
      feedback.textContent =
        '本譜　' +
        frames
          .slice(index, index + moves.length)
          .map((x) => x.move)
          .join(' ') +
        '\n分岐　' +
        moves.join(' ') +
        ' ' +
        end;
      return !end;
    }
    function restoreBranch() {
      start();
      for (const m of branchLine) apply(m);
    }
    if (branch) restoreBranch();
    if (opponent)
      opponent.onchange = () => {
        branchOpponent = opponent.selectedIndex;
        branchLine.length = 0;
        start();
      };
    board.addEventListener('sc-play-move', async (e) => {
      const usi = (e as CustomEvent).detail.usi;
      if (branch) {
        if (!apply(usi)) {
          branchLine.push(usi);
          return;
        }
        const respond = (reply: string) => {
          branchLine.push(usi, reply);
          apply(reply);
        };
        const ticket = revision;
        board.showPlayPosition(pos.sfen, usi, flip, false);
        if (opponent?.selectedIndex) {
          try {
            const res = await postJson(
              hub!.endpoint,
              '/v1/studio/move',
              { sfen: pos.sfen, style: ids[opponent.selectedIndex - 1] },
              6000,
              signal,
            );
            const reply = await res.json();
            if (ticket !== revision || signal.aborted) return;
            if (!listLegalMoves(pos).some((m) => m.usi === reply.usi)) throw Error();
            respond(reply.usi);
            return;
          } catch {
            if (ticket !== revision || signal.aborted) return;
            status('Runner から応手が届かなかったため、端末内のAIで続行します。');
            branchOpponent = opponent.selectedIndex = 0;
          }
        }
        respond(analyse(pos.sfen, listLegalMoves(pos)[0].usi).best);
        return;
      }
      const frame = frames[n - 1],
        ai = scores[n - 1];
      pos.doMove(pos.createMoveByUSI(usi)!);
      board.showReviewPosition(pos.sfen, usi, pos.color === Color.BLACK);
      feedback.textContent =
        (usi === frame.usi
          ? '本譜と一致！'
          : usi === ai?.best
            ? 'AIの第一候補です。'
            : '本譜は ' + frame.move + '。') +
        (ai ? '　AI候補 ' + ai.bestText : '') +
        '\n' +
        frame.explanation;
      feedback.focus({ preventScroll: true });
      if (board.getBoundingClientRect().bottom > dialog.getBoundingClientRect().bottom)
        dialog.scrollTop +=
          feedback.getBoundingClientRect().top -
          dialog.querySelector('header')!.getBoundingClientRect().bottom -
          6;
      else feedback.scrollIntoView({ block: 'nearest' });
    });
    button('指し直す', () => {
      if (branch) branchLine.length = 0;
      start();
    });
    if (branch) {
      button('待った', () => {
        if (moves.length === branchLine.length) branchLine.splice(-(branchLine.length % 2 || 2));
        restoreBranch();
      });
      button('分岐をコピー', async () => {
        if (!branchLine.length) {
          status('分岐の手を指してください。');
          return;
        }
        const record = 'position sfen ' + sfen + ' moves ' + branchLine.join(' ');
        try {
          await navigator.clipboard.writeText(record);
          status('分岐をUSIでコピーしました。');
        } catch {
          status(record);
        }
      });
      add('small', 'この画面を閉じるまで、応手が完了した分岐を保持します。');
    }
    if (resume && !branch)
      button(
        '本譜を見て放送を続ける',
        () => {
          dialog.close();
          resume();
        },
        true,
      );
    else if (!branch)
      button('次の見どころで出題', () => {
        n = highlights(frames, scores).find((p) => p > n) ?? 1;
        start();
      });
    button('本譜に戻る', () => jump(n));
    if (branch && opponent)
      add('p', 'Runner を選ぶと応手のたびに局面を送ります。相手を変えると分岐の最初に戻ります。');
  }
  const engines = hub?.modelsFor('engine') ?? [];
  function local() {
    if (!hub?.connected) {
      add('p', '画面上部の「ローカルモデル」から ShogiCast-Runner に接続してください。');
      return false;
    }
    return true;
  }
  function research() {
    add('h3', ply + '手目　' + f.move);
    add('p', '選んだ局面と着手を接続先のローカルモデルに送ります。');
    if (!local()) return;
    const endpoint = hub!.endpoint;
    const data = { sfen, usi: f.usi };
    button(
      '評価の内訳',
      async (signal) => {
        const res = await postJson(endpoint, '/v1/studio/inspect', data, 8000, signal);
        const { before, after, facts } = await res.json();
        signal.throwIfAborted();
        status(
          'Alpha 静的評価（先手視点）　着手前 → 後（差）\n' +
            Object.entries({
              material: '駒の損得',
              activity: '前進',
              guard: '玉の守り',
              pressure: '寄せの圧力',
              total: '合計',
            })
              .map(
                ([k, label]) =>
                  label +
                  '　' +
                  before[k] +
                  ' → ' +
                  after[k] +
                  '（' +
                  (after[k] - before[k]) +
                  '）',
              )
              .join('\n') +
            '\n盤面確認済み　' +
            facts.join(' '),
        );
      },
      true,
    );
    if (!engines.length) return;
    function reading(moves: string[]) {
      const pos = Position.newBySFEN(sfen)!;
      const text: string[] = [];
      for (const usi of moves.slice(0, 12)) {
        const m = pos.createMoveByUSI(usi);
        if (!m || !pos.isValidMove(m)) break;
        text.push(formatMove(pos, m));
        pos.doMove(m);
      }
      return text.join(' → ');
    }
    button('全エンジンで比較', async (signal) => {
      const votes = new Map<string, number>();
      const lines: string[] = [];
      for (const model of engines) {
        status('検討中　' + model.name);
        try {
          const a = await remoteAnalyze(endpoint, model.id, sfen, f.usi, signal);
          votes.set(a.best, (votes.get(a.best) ?? 0) + 1);
          const pos = Position.newBySFEN(sfen)!;
          const choice = pos.createMoveByUSI(a.best);
          const reason =
            choice && pos.doMove(choice)
              ? pos.checked
                ? '王手をかけます。'
                : choice.capturedPieceType
                  ? standardPieceName(choice.capturedPieceType) + 'を取ります。'
                  : choice.promote
                    ? '成りを選びます。'
                    : a.bestReply
                      ? '応手は' + a.bestReply + 'の予想です。'
                      : ''
              : '';
          lines.push(
            model.name +
              '　' +
              a.bestText +
              (a.best === f.usi ? '（本譜）' : '') +
              '　' +
              reason +
              '\n' +
              reading(a.bestLine),
          );
        } catch {
          lines.push(model.name + '　解析失敗');
        }
        signal.throwIfAborted();
      }
      const count = [...votes.values()].reduce((a, b) => a + b, 0);
      status(
        (count < 2
          ? '比較には2つ以上の解析結果が必要です。'
          : (votes.size === 1 ? '全員一致' : '意見が分かれました') +
            '　最多票 ' +
            Math.max(...votes.values()) +
            ' / ' +
            count) +
          '\n' +
          lines.join('\n'),
      );
    });
    const model = select(
      '深読みするAI',
      engines.map((m) => m.name),
    );
    button('読みの変化を追う（3秒）', async (signal) => {
      const lines: string[] = [];
      status('探索中…');
      await remoteDeepSearch(
        endpoint,
        engines[model.selectedIndex].id,
        sfen,
        f.usi,
        3000,
        (r) => {
          if (signal.aborted) return;
          lines.push('深さ ' + r.depth + '　' + r.bestText + '　' + reading(r.bestLine));
          status(lines.join('\n'));
        },
        signal,
      );
      if (!signal.aborted && !lines.length) status('探索履歴がありません。');
    });
  }
  type ExtraGame = { name: string; size: number; data: Game };
  let extras: ExtraGame[] = [];
  let profileSide = 0;
  let loadFailure = '';
  function diagnosis() {
    add('h3', '着手の傾向');
    add(
      'p',
      '同じ側の棋譜を追加します。追加分は合計8 MiB・30局まで。同じ局面と手順の重複は除きます。',
    );
    const side = select('対象の手番', ['先手', '後手'], profileSide);
    const mode = select('追加方法', ['一覧に追加', '追加分を置き換える']);
    const files = add('input');
    files.type = 'file';
    files.multiple = true;
    files.setAttribute('aria-label', '追加の棋譜');
    const list = add('div');
    list.className = 'files';
    let title = '',
      lines: string[] = [];
    const save = button('診断画像を保存', () => report(title, lines), true);
    const usePrevious = add('button', '直前の一覧で再集計');
    usePrevious.onclick = () => {
      loadFailure = '';
      update();
    };
    const key = (g: Game) => g.initialSfen + ' ' + g.positions.map((p) => p.lastMoveUsi).join(' ');
    function update(message = '') {
      list.replaceChildren('現在の一局');
      extras.forEach(({ name }, i) => {
        const row = document.createElement('div');
        const remove = document.createElement('button');
        remove.textContent = '削除';
        remove.disabled = files.disabled;
        remove.onclick = () => {
          extras.splice(i, 1);
          update();
        };
        row.append(name, ' ', remove);
        list.append(row);
      });
      save.disabled = files.disabled || !!loadFailure;
      usePrevious.hidden = !loadFailure || files.disabled;
      if (files.disabled || loadFailure) {
        status(files.disabled ? '読み込み中…' : loadFailure);
        return;
      }
      const games = [game, ...extras.map((e) => e.data)];
      const r = profile(games, profileSide ? Color.WHITE : Color.BLACK);
      title = r.title;
      lines = [
        games.length + '局 ・ ' + side.selectedOptions[0].text + ' ' + r.moves + '手',
        ...Object.entries(r.counts).map(
          ([k, v]) => k + '　' + v + '回　' + Math.round((v * 100) / (r.moves || 1)) + '%',
        ),
      ];
      status(message + title + '\n' + lines.join('\n'));
    }
    side.onchange = () => {
      profileSide = side.selectedIndex;
      update();
    };
    const signal = controller.signal;
    files.onchange = async () => {
      const incoming = Array.from(files.files ?? []);
      if (!incoming.length) return;
      const next = mode.selectedIndex ? [] : [...extras];
      const keys = new Set([key(game), ...next.map((e) => key(e.data))]);
      let failed = '',
        duplicates = 0;
      files.disabled = mode.disabled = true;
      update();
      try {
        if (
          incoming.length > 30 ||
          [...next, ...incoming].reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024
        )
          throw Error('合計8 MiB・30局以内で選んでください。');
        for (const file of incoming) {
          failed = file.name + '　';
          const data = parse(await file.arrayBuffer());
          signal.throwIfAborted();
          if (!data.totalPlies) throw Error('指し手がありません。');
          const id = key(data);
          if (keys.has(id)) {
            duplicates++;
            continue;
          }
          keys.add(id);
          if (next.length >= 30) throw Error('追加は30局までです。');
          next.push({ data, name: file.name, size: file.size });
        }
        extras = next;
        loadFailure = '';
      } catch (err) {
        if (!signal.aborted)
          loadFailure =
            failed +
            (err instanceof Error ? err.message : '読み込み失敗') +
            '　追加分は変更していません。';
      } finally {
        if (!signal.aborted) {
          files.disabled = mode.disabled = false;
          files.value = '';
          update(duplicates ? '重複 ' + duplicates + '局を除外。\n' : '');
        }
      }
    };
    update();
  }
  function media() {
    add('h3', '一局を持ち帰る');
    const reel = highlights(frames, scores);
    add(
      'p',
      '新聞は' +
        ply +
        '手目の直前の盤面と最大3手を復元できます。映像は全' +
        reel.length +
        '場面の字幕付き・音声なし。録画中は画面を開いたままにしてください。',
    );
    button('新聞PNGを保存', () => paper(game, ply, f, memory.links[index]), true);
    button('出題用PNGを保存（答えを隠す）', () => paper(game, ply, f, '', true));
    const duration = (short: boolean) => Math.ceil((reel.length * sceneSteps(short)) / 10);
    add('p', '録画の目安　正方形 約' + duration(false) + '秒 ／ 縦型 約' + duration(true) + '秒');
    const preview = add('details');
    const summary = document.createElement('summary');
    summary.textContent = '動画の各場面をプレビュー';
    const format = select('プレビュー形式', ['正方形', '縦型']);
    const scene = select(
      'プレビュー場面',
      reel.map((p) => p + '手目'),
    );
    const canvas = add('canvas');
    preview.append(summary, format, scene, canvas);
    const draw = () => {
      if (!preview.open) return;
      canvas.width = 1080;
      canvas.height = format.selectedIndex ? 1920 : 1080;
      drawScene(
        canvas,
        game,
        frames,
        memory.links,
        reel,
        !!format.selectedIndex,
        scene.selectedIndex,
      );
    };
    preview.ontoggle = draw;
    format.onchange = scene.onchange = draw;
    for (const short of [false, true])
      button(short ? '縦型ショート' : 'ダイジェスト映像', async (signal) => {
        const cancel = add('button', '録画を中止');
        const job = new AbortController();
        cancel.onclick = () => job.abort();
        try {
          await movie(
            game,
            frames,
            memory.links,
            reel,
            short,
            AbortSignal.any([signal, job.signal]),
            status,
          );
          status('映像を保存しました。');
        } catch (e) {
          if (signal.aborted) return;
          if (!job.signal.aborted) throw e;
          status('録画を中止しました。');
        } finally {
          cancel.remove();
        }
      });
    add('p', 'タブを切り替えるか閉じると録画を中止します。');
  }
  function tvPanel() {
    add('h3', 'ShogiCast TV');
    button(
      'この一局の見どころを放送',
      () => {
        dialog.close();
        tv();
      },
      true,
    );
    if (!local()) return;
    add(
      'p',
      '先手と後手を選びます。Alpha が創作した3局から、王手や駒取り、静的評価の逆転が多い一局を選び、現在の棋譜を置き換えて放送します。',
    );

    const black = select(
        '先手',
        options.map((t) => '先手・' + t),
      ),
      white = select(
        '後手',
        options.map((t) => '後手・' + t),
        1,
      );
    button('創作対局を生成して放送', async (signal) => {
      status('対局を生成しています…');
      const res = await postJson(
        hub!.endpoint,
        '/v1/studio/generate',
        { black: ids[black.selectedIndex], white: ids[white.selectedIndex] },
        60000,
        signal,
      );
      const { moves } = await res.json();
      signal.throwIfAborted();
      if (
        !Array.isArray(moves) ||
        !moves.length ||
        moves.length > 160 ||
        !moves.every((m) => typeof m === 'string' && /^[1-9A-Z*a-i]{4}\+?$/.test(m))
      )
        throw Error('生成された棋譜が不正です。');
      const game = parse('position startpos moves ' + moves.join(' '));
      dialog.close();
      broadcast(game);
    });
  }
  function switchTo(i: number) {
    controller.abort();
    controller = new AbortController();
    status('');
    dialog.scrollTop = 0;
    body.replaceChildren();
    tabs.forEach((t, j) => t.setAttribute('aria-pressed', String(i === j)));
    [history, () => play(false), () => play(true), research, diagnosis, media, tvPanel][i]();
  }
  tabs.forEach((t, i) => {
    t.onclick = () => switchTo(i);
  });
  dialog.onclose = () => {
    controller.abort();
    tabs.forEach((t) => {
      t.onclick = null;
    });
    dialog.onclose = null;
    body.replaceChildren();
  };
  dialog.querySelector<HTMLButtonElement>('#story-close')!.onclick = () => dialog.close();
  switchTo(resume ? 1 : 0);
  dialog.showModal();
}
const studio = {
  analyse,
  setupVoices,
  parse,
  init,
  remember,
  callback,
  verified,
  open,
  createPlay,
  createStrategyTracker,
};
declare global {
  interface Window {
    storyStudio: typeof studio;
  }
}
window.storyStudio = studio;

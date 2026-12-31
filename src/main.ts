import { matchCues } from './audio/cues';
import { Sound } from './audio/sound';
import { createSoundPanel } from './audio/soundPanel';
import { clampAim, courseOf, depthOf, type AimPoint } from './core/aim';
import { STEPS_PER_SECOND } from './core/ball';
import { HALF_LENGTH } from './core/court';
import { SERVE_HEIGHT, accepts, createMatch, step, type MatchState, type PlayerInput } from './core/match';
import {
  STAGES,
  createPractice,
  isCleared,
  stepPractice,
  type Practice,
} from './core/practice';
import { addBeaten, addPractice, addResult } from './core/progress';
import { isCrucial } from './core/score';
import type { ShotType } from './core/shots';
import { randomSkills, type Skills } from './core/skills';
import { createCpu } from './cpu/cpu';
import { Dressing } from './dressing';
import { Controls } from './input/controls';
import { TOUCH } from './input/device';
import { TouchPad } from './input/touchPad';
import { MenuHero } from './menuHero';
import { OnlineMatch } from './net/onlineMatch';
import { fromSnapshot, type ServerMessage } from './net/protocol';
import { ONLINE, enterRoom, type Entry, type Room } from './net/room';
import { newlyOpen, rivalLook, type Look } from './render/look';
import { MatchView } from './render/matchView';
import { prefetchModels } from './render/model';
import { CourtScene } from './render/scene';
import { SHOT_COLORS } from './render/style';
import {
  loadBeaten,
  loadFriendSkills,
  loadProgress,
  loadSurface,
  saveBeaten,
  saveFriendSkills,
  saveProgress,
  saveSurface,
} from './save/storage';
import { Hud } from './ui/hud';
import { SERVES, STROKES } from './ui/labels';
import { Lobby } from './ui/lobby';
import { Menu } from './ui/menu';
import { createSurfacePicker } from './ui/surfacePicker';

// マウスの左右をコースに変える基準の奥行き
const AIM_LINE_Z = -8;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = element<HTMLCanvasElement>('view');
const scene = new CourtScene(canvas);
const controls = new Controls(canvas);
const sound = new Sound();
const matchView = new MatchView(scene);
const hud = new Hud(element('hud'), () => page());
const pad = TOUCH ? new TouchPad(element('pad'), controls, (x, y) => hud.slotAt(x, y)) : null;
// 選ぶとすぐに背景へ反映
const surfacePicker = () =>
  createSurfacePicker(surface, (next) => {
    surface = next;
    saveSurface(surface);
    scene.setSurface(surface);
  });
const menu = new Menu(
  element('menu'),
  showCpu,
  startMatch,
  startPractice,
  showStages,
  showDressing,
  showSettings,
  showMenu,
  (next) => {
    progress = next;
    return saveProgress(progress);
  },
  surfacePicker,
  ONLINE ? () => showLobby() : null,
);
const lobby = new Lobby(element('menu'), {
  onCreate: (tiebreak) => enter({ tiebreak, surface }),
  onJoin: (code) => enter({ code }),
  onLeave: () => showLobby(),
  onAgain: () => showLobby(),
  onBack: showMenu,
  onSkills: (next) => {
    friendSkills = next;
    return saveFriendSkills(friendSkills);
  },
  surfacePicker,
});
const dressing = new Dressing(element('dressing'), scene, () => beaten, () => {
  showMenu();
  document.querySelector<HTMLElement>('#menu .dress')!.focus();
});
const hero = new MenuHero(element('menu'), scene);

let progress = loadProgress();
let beaten = loadBeaten();
let friendSkills = loadFriendSkills();
let surface = loadSurface();
let mode: 'menu' | 'match' | 'practice' | 'dressing' = 'menu';
// 試合か練習の進行。nextは1ステップ分の進行で、finishedは終わって画面を切り替えたか
type Game = {
  state: MatchState;
  previous: MatchState;
  behind: number;
  next: (state: MatchState, input: PlayerInput) => MatchState;
  finished: (state: MatchState) => boolean;
};
let game: Game | null = null;
let practice: Practice | null = null;
let online: OnlineMatch | null = null;
// 友だちとの対戦で、どちらかの再接続を待っているか
let suspended = false;
let room: Room | null = null;
let aimX = 0;
// 画面の深さ。0が最初の画面、1がモードごとの画面とキャラクターと設定、2が対戦待ち、試合、練習、結果
let depth = 0;
// 深さ2から戻る先
let page: () => void = showCpu;

// 画面の深さに合わせた、ブラウザの履歴の増減
function moveTo(next: number): void {
  if (next > depth) history.pushState({ depth: next }, '');
  if (next < depth) history.go(next - depth);
  depth = next;
}

function show(next: typeof mode): void {
  const playing = next === 'match' || next === 'practice';
  mode = next;
  sound.hush();
  if (!playing) sound.setTense(false);
  controls.takeSlot();
  controls.resetHold();
  menu.hide();
  lobby.hide();
  hero.hide();
  hud.show(mode === 'match' || mode === 'practice' ? mode : null, online ? '相手' : 'CPU');
  pad?.setVisible(playing);
  dressing.setActive(mode === 'dressing');
  matchView.setVisible(playing, mode === 'match');
  scene.setSurface(game?.state.surface ?? surface);
  scene.setAim(null);
  scene.setTarget(null);
  scene.setPanel(mode === 'dressing');
  scene.camera.position.set(0, 8, 21.5);
  scene.camera.lookAt(0, 0, -1.5);
}

function openMenu(): void {
  game = null;
  practice = null;
  online = null;
  suspended = false;
  room?.close();
  room = null;
  show('menu');
}

function showMenu(): void {
  moveTo(0);
  openMenu();
  menu.showStart();
  hero.show(dressing.look, 'cheer');
}

function showCpu(): void {
  moveTo(1);
  page = showCpu;
  openMenu();
  menu.showCpu(progress);
  hero.show(dressing.look, 'still');
}

function showStages(): void {
  moveTo(1);
  page = showStages;
  openMenu();
  menu.showStages(progress);
  hero.show(dressing.look, 'still');
}

function showDressing(): void {
  moveTo(1);
  show('dressing');
}

function showSettings(): void {
  moveTo(1);
  openMenu();
  menu.showSettings(createSoundPanel(sound));
  hero.show(dressing.look, 'still');
}

function showLobby(error = '', code = ''): void {
  moveTo(1);
  page = showLobby;
  openMenu();
  lobby.showEntry(friendSkills, error, code);
  hero.show(dressing.look, 'cheer');
}

function start(
  name: 'match' | 'practice',
  state: MatchState,
  rules: Pick<Game, 'next' | 'finished'>,
  rival: Look = rivalLook(dressing.look, Math.random, beaten),
): void {
  moveTo(2);
  game = { state, previous: state, behind: 0, ...rules };
  matchView.setLooks([dressing.look, rival]);
  show(name);
}

function startMatch(opponentLevel: number): void {
  const cpu = createCpu(1, opponentLevel, Math.random);
  const skills: [Skills, Skills] = [progress.skills, randomSkills(opponentLevel, Math.random)];
  const state = createMatch([progress.level, opponentLevel], 0, skills, false, surface);
  start('match', state, {
    next: (state, input) => step(state, [input, cpu(state)], Math.random),
    finished: (state) => {
      state.events.forEach((event) => hud.handle(event));
      if (state.phase.name !== 'over') return false;
      finishMatch(state, state.phase.winner === 0, opponentLevel);
      return true;
    },
  });
}

function startPractice(shot: ShotType): void {
  let current = createPractice(STAGES.find((stage) => stage.shot === shot)!, progress.skills, surface);
  practice = current;
  start('practice', current.match, {
    next: (_, input) => {
      practice = current = stepPractice(current, input, Math.random);
      return current.match;
    },
    finished: ({ events }) => {
      for (const event of events) {
        hud.handle(event);
        if (event.kind === 'hit' && event.hit.player === 0) hud.showShot(event.hit, current.match.surface);
      }
      if (current.judged) {
        hud.showVerdict(current.judged);
        controls.resetHold();
        if (current.judged.verdict === 'success') sound.play({ kind: 'applause', game: false });
      }
      if (current.phase.name !== 'over') return false;
      finishPractice(current);
      return true;
    },
  });
}

function enter(entry: Entry): void {
  const entered = enterRoom(
    entry,
    dressing.look,
    friendSkills,
    (message) => {
      if (room !== entered) return;
      if (message.kind === 'room') showWaiting('相手を待っています', undefined, message.code);
      if (message.kind === 'start') startOnline(message, entered);
      if (message.kind === 'state') receive(message);
      if (message.kind === 'wait') {
        if (online) suspend(`相手の再接続を待っています（最長${Math.ceil(message.left / 60)}分）`);
        else showWaiting('相手が戻るのを待っています', message.left);
      }
    },
    () => (online ? suspend('再接続しています') : showWaiting('再接続しています')),
    (reason) => {
      if (room === entered) showLobby(reason, 'code' in entry && !online ? entry.code : '');
    },
  );
  room = entered;
}

// 試合が始まるまでの画面。つなぎ直している間も表示したまま
function showWaiting(status: string, left?: number, code: string | null = null): void {
  if (depth < 2) {
    moveTo(2);
    lobby.showWaiting(code);
    hero.show(dressing.look, 'swing');
  }
  lobby.setStatus(status, left);
}

// ページを閉じたことを、相手にすぐ伝えるための切断
window.addEventListener('pagehide', () => room?.leave());

// tick単位の端末の時計
const clock = () => (performance.now() / 1000) * STEPS_PER_SECOND;

function startOnline({ look, skills, state }: ServerMessage & { kind: 'start' }, { send }: Room): void {
  const match = new OnlineMatch(fromSnapshot(state, skills), send);
  const resumed = online !== null;
  online = match;
  suspended = false;
  start(
    'match',
    match.state,
    { next: (_, input) => match.next(input, clock()), finished: () => false },
    look,
  );
  if (resumed) return hud.say('このポイントの最初から再開します');
  // 待っている人への合図
  sound.play({ kind: 'applause', game: false });
  if (document.hidden) {
    const { title } = document;
    document.title = '相手が来ました！';
    document.addEventListener('visibilitychange', () => (document.title = title), { once: true });
  }
}

// 再開までの試合の停止
function suspend(message: string): void {
  suspended = true;
  hud.say(message);
}

// サーバーで決まった結果の反映
function receive({ state, gap }: ServerMessage & { kind: 'state' }): void {
  if (!online || !game) return;
  const [me, rival] = game.state.players;
  const official = fromSnapshot(state, [me.skills, rival.skills]);
  const { retraced, undone, events } = online.receive(official, gap, clock());
  game.state = online.state;
  game.previous = online.previous;
  if (undone) matchView.clearTrail();
  retraced.forEach((past) => matchView.record(past));
  for (const event of official.events) {
    hud.handle(event);
    if (event.kind === 'point') matchView.celebrate(event.winner);
    if (event.kind === 'point' || event.kind === 'fault') controls.resetHold();
  }
  matchCues(official, { ...official, events }).forEach((cue) => sound.play(cue));
  if (official.phase.name === 'over') finishOnline(official, official.phase.winner === 0);
}

function finishOnline({ score }: MatchState, won: boolean): void {
  openMenu();
  sound.play({ kind: 'result', won });
  lobby.showResult(won, score);
  hero.show(dressing.look, won ? 'cheer' : 'still');
}

function finishMatch({ score }: MatchState, won: boolean, opponentLevel: number): void {
  const before = progress;
  const result = addResult(progress, won);
  progress = result.progress;
  // 別のタブで解放した記録を、古い値で上書きしないための読み直し
  const known = Math.max(beaten, loadBeaten());
  beaten = addBeaten(known, opponentLevel, won);
  const unlocked = newlyOpen(known, beaten);
  const saved = saveProgress(progress) && saveBeaten(beaten);
  openMenu();
  sound.play({ kind: 'result', won });
  menu.showResult({ ...result, before, won, score, saved, unlocked });
  hero.show(dressing.look, won ? 'cheer' : 'still');
}

function finishPractice(finished: Practice): void {
  const before = progress;
  const cleared = isCleared(finished);
  const result = addPractice(progress, cleared, finished.points);
  progress = result.progress;
  const saved = saveProgress(progress);
  openMenu();
  sound.play({ kind: 'result', won: cleared });
  menu.showPracticeResult({ ...result, before, saved }, finished, cleared);
  hero.show(dressing.look, cleared ? 'cheer' : 'still');
}

const isServing = (state: MatchState) => state.phase.name === 'serve' && state.server === 0;

// マウスか指の左右でコース、長押しで深さ
const aimFor = (type: ShotType): AimPoint => ({ x: aimX, z: -depthOf(type, controls.hold) });

function readInput(state: MatchState): PlayerInput {
  const slot = controls.takeSlot();
  // サーブの練習では、打った後もストロークを選ばない
  const shots = isServing(state) || practice?.stage.feed === null ? SERVES : STROKES;
  const chosen = slot === null ? null : (shots[slot] ?? null);
  const shot = chosen && accepts(state, 0, chosen) ? chosen : null;
  if (shot) controls.startHold();
  return { move: controls.move, aim: aimFor(shot ?? nextShot(state)), shot };
}

// これから打つ球種。未定なら練習中の球種か基本の球種
function nextShot(state: MatchState): ShotType {
  if (isServing(state)) return practice?.stage.shot ?? 'flatServe';
  return state.players[0].reserved ?? practice?.stage.shot ?? 'topspin';
}

function updateAim(state: MatchState): void {
  const { position, reserved } = state.players[0];
  const type = nextShot(state);
  const from = { x: position.x, y: SERVE_HEIGHT, z: HALF_LENGTH };
  const x = TOUCH
    ? courseOf(type, from, controls.shift)
    : controls.pointer && scene.pickX(controls.pointer.x, AIM_LINE_Z);
  // 画面の幅や高さが0のときはNaN
  if (x !== null && Number.isFinite(x)) aimX = x;
  scene.setAim(clampAim(type, from, aimFor(type)), reserved ? SHOT_COLORS[reserved] : '#ffffff');
}

function updateGame(seconds: number): void {
  if (!game || suspended) return;
  updateAim(game.state);
  game.behind += seconds * STEPS_PER_SECOND * (online?.rate ?? 1);
  for (; game.behind >= 1; game.behind--) {
    const previous = game.state;
    const state = game.next(previous, readInput(previous));
    game.previous = previous;
    game.state = state;
    matchView.record(state);
    for (const event of state.events) {
      // 自分が打つかポイントが終わったら、浅い狙いに戻す
      const done = event.kind === 'hit' ? event.hit.player === 0 : event.kind !== 'bounce';
      if (done) controls.resetHold();
    }
    matchCues(previous, state).forEach((cue) => sound.play(cue));
    if (game.finished(state)) return;
  }
  const shown = online ? { ...game.state, players: online.players } : game.state;
  matchView.render(game.previous, shown, game.behind, seconds);
  if (practice) {
    hud.renderPractice(practice);
    scene.setTarget(practice.target, SHOT_COLORS[practice.stage.shot]);
  } else {
    // 得点は、決まるまで先に見せない
    const { score, server } = online?.official ?? shown;
    sound.setTense(isCrucial(score, server));
    hud.render(online ? { ...online.official, players: shown.players } : shown);
  }
}

window.addEventListener('popstate', ({ state }) => {
  const to: number = state?.depth ?? 0;
  // 「進む」の取り消し。終わった試合には戻れないため
  if (to > depth) history.go(depth - to);
  // 画面内のボタンで戻ったときは、表示済み
  if (to >= depth) return;
  depth = to;
  if (to === 0) showMenu();
  else page();
});
// 再読み込みの前に残った履歴の巻き戻し
if (history.state?.depth) history.go(-history.state.depth);

showMenu();
prefetchModels();
scene.start((seconds) => {
  if (mode === 'match' || mode === 'practice') updateGame(seconds);
  if (mode === 'dressing') dressing.update(seconds);
  if (mode === 'menu') hero.update(seconds);
});

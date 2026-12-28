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
import { addPractice, addResult } from './core/progress';
import type { ShotType } from './core/shots';
import { randomSkills } from './core/skills';
import { createCpu } from './cpu/cpu';
import { Dressing } from './dressing';
import { Controls } from './input/controls';
import { TOUCH, isUpright } from './input/device';
import { TouchPad } from './input/touchPad';
import { MenuHero } from './menuHero';
import { rivalLook } from './render/look';
import { MatchView } from './render/matchView';
import { prefetchModels } from './render/model';
import { CourtScene } from './render/scene';
import { SHOT_COLORS } from './render/style';
import { loadProgress, saveProgress } from './save/storage';
import { Hud } from './ui/hud';
import { SERVES, STROKES } from './ui/labels';
import { Menu } from './ui/menu';

// マウスの左右をコースに変える基準の奥行き
const AIM_LINE_Z = -8;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = element<HTMLCanvasElement>('view');
const scene = new CourtScene(canvas);
const controls = new Controls(canvas);
const sound = new Sound();
const matchView = new MatchView(scene);
const hud = new Hud(element('hud'), () => (practice ? showStages() : showMenu()));
const pad = TOUCH ? new TouchPad(element('pad'), controls, (x, y) => hud.slotAt(x, y)) : null;
const menu = new Menu(
  element('menu'),
  startMatch,
  startPractice,
  showStages,
  () => show('dressing'),
  showMenu,
  (next) => {
    progress = next;
    return saveProgress(progress);
  },
);
const dressing = new Dressing(element('dressing'), scene, () => {
  showMenu();
  document.querySelector<HTMLElement>('#menu .dress')!.focus();
});
const hero = new MenuHero(element('menu'), scene);

let progress = loadProgress();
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
let aimX = 0;

function show(next: typeof mode): void {
  const playing = next === 'match' || next === 'practice';
  mode = next;
  sound.hush();
  controls.takeSlot();
  controls.resetHold();
  menu.hide();
  hero.hide();
  hud.show(mode === 'match' || mode === 'practice' ? mode : null);
  pad?.setVisible(playing);
  dressing.setActive(mode === 'dressing');
  matchView.setVisible(playing);
  scene.setAim(null);
  scene.setTarget(null);
  scene.setPanel(mode === 'dressing');
  scene.camera.position.set(0, 8, 21.5);
  scene.camera.lookAt(0, 0, -1.5);
}

function openMenu(): void {
  game = null;
  practice = null;
  show('menu');
}

function showMenu(): void {
  openMenu();
  menu.showStart(progress);
  hero.show(dressing.look, 'cheer');
}

function showStages(): void {
  openMenu();
  menu.showStages(progress);
  hero.show(dressing.look, 'still');
}

function start(name: 'match' | 'practice', state: MatchState, rules: Pick<Game, 'next' | 'finished'>): void {
  game = { state, previous: state, behind: 0, ...rules };
  matchView.setLooks([dressing.look, rivalLook(dressing.look, Math.random)]);
  show(name);
}

function startMatch(opponentLevel: number): void {
  const cpu = createCpu(1, opponentLevel, Math.random);
  const state = createMatch([progress.level, opponentLevel], 0, [
    progress.skills,
    randomSkills(opponentLevel, Math.random),
  ]);
  start('match', state, {
    next: (state, input) => step(state, [input, cpu(state)], Math.random),
    finished: (state) => {
      state.events.forEach((event) => hud.handle(event));
      if (state.phase.name !== 'over') return false;
      finishMatch(state, state.phase.winner === 0);
      return true;
    },
  });
}

function startPractice(shot: ShotType): void {
  let current = createPractice(STAGES.find((stage) => stage.shot === shot)!, progress.skills);
  practice = current;
  start('practice', current.match, {
    next: (_, input) => {
      practice = current = stepPractice(current, input, Math.random);
      return current.match;
    },
    finished: ({ events }) => {
      for (const event of events) {
        hud.handle(event);
        if (event.kind === 'hit' && event.hit.player === 0) hud.showShot(event.hit);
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

function finishMatch({ score }: MatchState, won: boolean): void {
  const before = progress;
  const result = addResult(progress, won);
  progress = result.progress;
  const saved = saveProgress(progress);
  openMenu();
  sound.play({ kind: 'result', won });
  menu.showResult({ ...result, before, won, score, saved });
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
  // 試合と練習は横向きのみ
  if (!game || isUpright()) return;
  updateAim(game.state);
  game.behind += seconds * STEPS_PER_SECOND;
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
  matchView.render(game.previous, game.state, game.behind, seconds);
  if (practice) {
    hud.renderPractice(practice);
    scene.setTarget(practice.target, SHOT_COLORS[practice.stage.shot]);
  } else {
    hud.render(game.state);
  }
}

document.body.append(createSoundPanel(sound));
showMenu();
prefetchModels();
scene.start((seconds) => {
  if (mode === 'match' || mode === 'practice') updateGame(seconds);
  if (mode === 'dressing') dressing.update(seconds);
  if (mode === 'menu') hero.update(seconds);
});

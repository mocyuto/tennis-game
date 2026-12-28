import { matchCues } from './audio/cues';
import { Sound } from './audio/sound';
import { createSoundPanel } from './audio/soundPanel';
import { clampAim, courseOf, depthOf, type AimPoint } from './core/aim';
import { STEPS_PER_SECOND } from './core/ball';
import { HALF_LENGTH } from './core/court';
import { SERVE_HEIGHT, accepts, createMatch, step, type MatchState, type PlayerInput } from './core/match';
import { addResult } from './core/progress';
import type { ShotType } from './core/shots';
import { randomSkills } from './core/skills';
import { createCpu, type Controller } from './cpu/cpu';
import { Dressing } from './dressing';
import { Controls } from './input/controls';
import { TOUCH, isUpright } from './input/device';
import { TouchPad } from './input/touchPad';
import { MenuHero } from './menuHero';
import { Practice } from './practice';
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
const hud = new Hud(element('hud'), showMenu);
const pad = TOUCH ? new TouchPad(element('pad'), controls, (x, y) => hud.slotAt(x, y)) : null;
const menu = new Menu(
  element('menu'),
  startMatch,
  () => show('practice'),
  () => show('dressing'),
  showMenu,
  (next) => {
    progress = next;
    return saveProgress(progress);
  },
);
const practice = new Practice(element('panel'), scene, controls, sound, showMenu);
const dressing = new Dressing(element('dressing'), scene, () => {
  showMenu();
  document.querySelector<HTMLElement>('#menu .dress')!.focus();
});
const hero = new MenuHero(element('menu'), scene);

let progress = loadProgress();
let mode: 'menu' | 'match' | 'practice' | 'dressing' = 'menu';
let match: { state: MatchState; previous: MatchState; cpu: Controller; behind: number } | null = null;
let aimX = 0;

function show(next: typeof mode): void {
  mode = next;
  sound.hush();
  controls.takeSlot();
  controls.resetHold();
  menu.hide();
  hero.hide();
  hud.setVisible(mode === 'match');
  pad?.setVisible(mode === 'match');
  practice.setActive(mode === 'practice');
  dressing.setActive(mode === 'dressing');
  matchView.setVisible(mode === 'match');
  scene.setAim(null);
  scene.setPanel(mode === 'practice' || mode === 'dressing');
  scene.camera.position.set(0, 8, 21.5);
  scene.camera.lookAt(0, 0, -1.5);
}

function showMenu(): void {
  match = null;
  show('menu');
  menu.showStart(progress);
  hero.show(dressing.look, true);
}

function startMatch(opponentLevel: number): void {
  const state = createMatch([progress.level, opponentLevel], 0, [
    progress.skills,
    randomSkills(opponentLevel, Math.random),
  ]);
  match = { state, previous: state, cpu: createCpu(1, opponentLevel, Math.random), behind: 0 };
  matchView.setLooks([dressing.look, rivalLook(dressing.look, Math.random)]);
  show('match');
}

function finishMatch({ score }: MatchState, won: boolean): void {
  const before = progress.level;
  const result = addResult(progress, won);
  progress = result.progress;
  const saved = saveProgress(progress);
  match = null;
  show('menu');
  sound.play({ kind: 'result', won });
  menu.showResult({ ...result, won, score, levelsUp: progress.level - before, saved });
  hero.show(dressing.look, won);
}

const isServing = (state: MatchState) => state.phase.name === 'serve' && state.server === 0;

// マウスか指の左右でコース、長押しで深さ
const aimFor = (type: ShotType): AimPoint => ({ x: aimX, z: -depthOf(type, controls.hold) });

function readInput(state: MatchState): PlayerInput {
  const slot = controls.takeSlot();
  const shots: ShotType[] = isServing(state) ? SERVES : STROKES;
  const chosen = slot === null ? null : (shots[slot] ?? null);
  const shot = chosen && accepts(state, 0, chosen) ? chosen : null;
  if (shot) controls.startHold();
  return { move: controls.move, aim: aimFor(shot ?? nextShot(state)), shot };
}

// これから打つ球種。未定なら基本の球種
function nextShot(state: MatchState): ShotType {
  return isServing(state) ? 'flatServe' : (state.players[0].reserved ?? 'topspin');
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

function updateMatch(seconds: number): void {
  // 試合は横向きのみ
  if (!match || isUpright()) return;
  updateAim(match.state);
  match.behind += seconds * STEPS_PER_SECOND;
  for (; match.behind >= 1; match.behind--) {
    match.previous = match.state;
    match.state = step(match.state, [readInput(match.state), match.cpu(match.state)], Math.random);
    matchView.record(match.state);
    for (const event of match.state.events) {
      hud.handle(event);
      // 自分が打つかポイントが終わったら、浅い狙いに戻す
      const done = event.kind === 'hit' ? event.hit.player === 0 : event.kind !== 'bounce';
      if (done) controls.resetHold();
    }
    matchCues(match.previous, match.state).forEach((cue) => sound.play(cue));
    if (match.state.phase.name === 'over') {
      finishMatch(match.state, match.state.phase.winner === 0);
      return;
    }
  }
  matchView.render(match.previous, match.state, match.behind, seconds);
  hud.render(match.state);
}

document.body.append(createSoundPanel(sound));
showMenu();
prefetchModels();
scene.start((seconds) => {
  if (mode === 'match') updateMatch(seconds);
  if (mode === 'practice') practice.update(seconds);
  if (mode === 'dressing') dressing.update(seconds);
  if (mode === 'menu') hero.update(seconds);
});

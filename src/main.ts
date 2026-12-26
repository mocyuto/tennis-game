import { matchCues } from './audio/cues';
import { Sound } from './audio/sound';
import { createSoundPanel } from './audio/soundPanel';
import { clampAim, type AimPoint } from './core/aim';
import { STEPS_PER_SECOND } from './core/ball';
import { HALF_LENGTH } from './core/court';
import { SERVE_HEIGHT, createMatch, step, type MatchState, type PlayerInput } from './core/match';
import { addResult } from './core/progress';
import type { ShotType } from './core/shots';
import { createCpu, type Controller } from './cpu/cpu';
import { Dressing } from './dressing';
import { Controls } from './input/controls';
import { Practice } from './practice';
import { rivalLook } from './render/look';
import { MatchView } from './render/matchView';
import { CourtScene } from './render/scene';
import { SHOT_COLORS } from './render/style';
import { loadProgress, saveProgress } from './save/storage';
import { Hud } from './ui/hud';
import { SERVES, STROKES } from './ui/labels';
import { Menu } from './ui/menu';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = element<HTMLCanvasElement>('view');
const scene = new CourtScene(canvas);
const controls = new Controls(canvas);
const sound = new Sound();
const matchView = new MatchView(scene);
const hud = new Hud(element('hud'), showMenu);
const menu = new Menu(element('menu'), startMatch, () => show('practice'), () => show('dressing'));
const practice = new Practice(element('panel'), scene, controls, sound, showMenu);
const dressing = new Dressing(element('dressing'), scene, () => {
  showMenu();
  document.querySelector<HTMLElement>('#menu .dress')!.focus();
});

let progress = loadProgress();
let mode: 'menu' | 'match' | 'practice' | 'dressing' = 'menu';
let match: { state: MatchState; previous: MatchState; cpu: Controller; behind: number } | null = null;
let aim: AimPoint = { x: 0, z: -8 };

function show(next: typeof mode): void {
  mode = next;
  sound.hush();
  controls.takeSlot();
  menu.hide();
  hud.setVisible(mode === 'match');
  practice.setActive(mode === 'practice');
  dressing.setActive(mode === 'dressing');
  matchView.setVisible(mode === 'match');
  scene.setAim(null);
  scene.camera.position.set(0, 8, 21.5);
  scene.camera.lookAt(0, 0, -1.5);
}

function showMenu(): void {
  match = null;
  show('menu');
  menu.showStart(progress);
}

function startMatch(opponentLevel: number): void {
  const state = createMatch([progress.level, opponentLevel]);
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
}

const isServing = (state: MatchState) => state.phase.name === 'serve' && state.server === 0;

function readInput(state: MatchState): PlayerInput {
  const slot = controls.takeSlot();
  const shots: ShotType[] = isServing(state) ? SERVES : STROKES;
  return { move: controls.move, aim, shot: slot === null ? null : (shots[slot] ?? null) };
}

function updateAim(state: MatchState): void {
  if (controls.pointer) aim = scene.pick(controls.pointer) ?? aim;
  const { position, reserved } = state.players[0];
  const type = isServing(state) ? 'flatServe' : (reserved ?? 'topspin');
  const from = { x: position.x, y: SERVE_HEIGHT, z: HALF_LENGTH };
  scene.setAim(clampAim(type, from, aim), reserved ? SHOT_COLORS[reserved] : '#ffffff');
}

function updateMatch(seconds: number): void {
  if (!match) return;
  updateAim(match.state);
  match.behind += seconds * STEPS_PER_SECOND;
  for (; match.behind >= 1; match.behind--) {
    match.previous = match.state;
    match.state = step(match.state, [readInput(match.state), match.cpu(match.state)], Math.random);
    matchView.record(match.state);
    match.state.events.forEach((event) => hud.handle(event));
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
scene.start((seconds) => {
  if (mode === 'match') updateMatch(seconds);
  if (mode === 'practice') practice.update(seconds);
  if (mode === 'dressing') dressing.update(seconds);
});

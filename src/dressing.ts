import type { ShotType } from './core/shots';
import type { HitKind } from './core/swing';
import { isUpright } from './input/device';
import { Character, type Motion, type Relative } from './render/character';
import { randomLook, type Look } from './render/look';
import type { CourtScene } from './render/scene';
import { loadLook, saveLook } from './save/storage';
import { LookPanel } from './ui/lookPanel';

const STAND_Z = 14;
export const STILL: Motion = {
  forward: 0,
  right: 0,
  ball: null,
  stroke: null,
  serving: false,
  split: null,
  result: null,
};

const RIGHT_BALL: Relative = { right: 0.62, up: 0.95, forward: 0.08 };
const LEFT_BALL: Relative = { right: -0.6, up: 0.95, forward: 0.07 };

// 動きを切り替える秒数。真ん中が打つ瞬間
export const MOVE_SECONDS = 2;

const swing = (type: ShotType, at: Relative, kind: HitKind = 'stroke') => (time: number): Motion => ({
  ...STILL,
  stroke: { type, kind, at, side: at.right >= 0 ? 1 : -1, time: time - MOVE_SECONDS / 2 },
});

// 対戦待ちの素振り
export const PRACTICE_SWING = swing('topspin', RIGHT_BALL);

// 順に見せる動き
const MOVES: ((time: number) => Motion)[] = [
  swing('topspin', RIGHT_BALL),
  swing('topspin', LEFT_BALL),
  swing('slice', { right: -0.76, up: 0.95, forward: 0.13 }),
  swing('topspin', { right: 0.61, up: 1.22, forward: 0.18 }, 'volley'),
  swing('topspin', { right: -0.6, up: 1.22, forward: 0.16 }, 'volley'),
  swing('flatServe', { right: 0, up: 2.7, forward: 0.4 }, 'serve'),
  () => ({ ...STILL, right: 5 }),
  () => ({ ...STILL, result: 'won' }),
  () => ({ ...STILL, result: 'lost' }),
];

// キャラクターを選ぶ画面
export class Dressing {
  look: Look = loadLook();
  private readonly panel: LookPanel;
  private readonly character = new Character();
  private time = 0;
  private turn = Math.PI;
  private saved = true;

  constructor(
    private readonly root: HTMLElement,
    private readonly scene: CourtScene,
    // 勝ったことのあるCPUの最高レベル
    private readonly beaten: () => number,
    onClose: () => void,
  ) {
    this.panel = new LookPanel(root, {
      onChange: (look) => this.change(look),
      onRandom: () => this.change(randomLook(Math.random, this.beaten())),
      onClose,
    });
    this.character.object.position.set(0, 0, STAND_Z);
    this.character.object.visible = false;
    scene.root.add(this.character.object);
  }

  setActive(active: boolean): void {
    this.root.hidden = !active;
    this.character.object.visible = active;
    if (!active) return;
    this.time = 0;
    this.panel.unlock(this.beaten());
    this.panel.show(this.look, this.saved);
    this.panel.focus();
    this.character.setLook(this.look);
  }

  update(seconds: number): void {
    this.time += seconds;
    const { camera } = this.scene;
    // 左側の欄を避けた位置。縦向きのスマホでは欄が下側
    const x = isUpright() ? 0 : -0.35;
    camera.position.set(x, 1.3, STAND_Z + 3.7);
    camera.lookAt(x, 1.05, STAND_Z);

    const index = Math.floor(this.time / MOVE_SECONDS) % MOVES.length;
    const motion = this.panel.showsMoves ? MOVES[index]!(this.time % MOVE_SECONDS) : STILL;
    this.character.update(motion, seconds);

    const target = (this.panel.backView ? 0 : Math.PI) + Math.sin(this.time * 0.8) * 0.35;
    this.turn += (target - this.turn) * (1 - Math.exp(-seconds * 6));
    this.character.object.rotation.y = this.turn;
  }

  private change(look: Look): void {
    this.look = look;
    this.saved = saveLook(look);
    this.panel.show(look, this.saved);
    this.character.setLook(look);
  }
}

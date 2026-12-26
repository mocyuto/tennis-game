import type { HitKind } from './core/match';
import type { ShotType } from './core/shots';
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
  prepare: null,
  tossing: false,
  hit: null,
  result: null,
};

const RIGHT_BALL: Relative = { right: 0.8, up: 0.9, forward: 0.5 };
const LEFT_BALL: Relative = { right: -0.8, up: 0.9, forward: 0.5 };

const swing = (type: ShotType, at: Relative, kind: HitKind = 'stroke') => (time: number): Motion => ({
  ...STILL,
  prepare: time < 0.7 && kind !== 'serve' ? (at.right >= 0 ? 1 : -1) : null,
  tossing: time < 0.7 && kind === 'serve',
  hit: time < 0.7 ? null : { type, kind, at, age: time - 0.7 },
});

// 順に見せる動き
const MOVES: ((time: number) => Motion)[] = [
  swing('topspin', RIGHT_BALL),
  swing('topspin', LEFT_BALL),
  swing('slice', LEFT_BALL),
  swing('flatServe', { right: 0, up: 2.6, forward: 0.4 }, 'serve'),
  () => ({ ...STILL, right: 5 }),
  () => ({ ...STILL, result: 'won' }),
  () => ({ ...STILL, result: 'lost' }),
];
const MOVE_SECONDS = 1.7;

// キャラクターを選ぶ画面
export class Dressing {
  look: Look = loadLook();
  private readonly panel: LookPanel;
  private character: Character | null = null;
  private time = 0;
  private turn = Math.PI;
  private saved = true;

  constructor(
    private readonly root: HTMLElement,
    private readonly scene: CourtScene,
    onClose: () => void,
  ) {
    this.panel = new LookPanel(root, {
      onChange: (look) => this.change(look),
      onRandom: () => this.change(randomLook(Math.random)),
      onClose,
    });
  }

  setActive(active: boolean): void {
    this.root.hidden = !active;
    this.character?.dispose();
    this.character = null;
    if (!active) return;
    this.time = 0;
    this.panel.show(this.look, this.saved);
    this.panel.focus();
    this.dress();
  }

  update(seconds: number): void {
    if (!this.character) return;
    this.time += seconds;
    const { camera } = this.scene;
    camera.position.set(-0.35, 1.25, STAND_Z + 3.6);
    camera.lookAt(-0.35, 0.82, STAND_Z);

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
    this.dress();
  }

  private dress(): void {
    // 描画の準備を使い回すため、新しい人物を描いた後に解放
    const previous = this.character;
    if (previous) {
      previous.object.removeFromParent();
      requestAnimationFrame(() => previous.dispose());
    }
    this.character = new Character(this.look);
    this.character.object.position.set(0, 0, STAND_Z);
    this.scene.root.add(this.character.object);
  }
}

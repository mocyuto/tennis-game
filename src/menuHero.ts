import { STILL } from './dressing';
import { Character } from './render/character';
import type { Look } from './render/look';
import type { CourtScene } from './render/scene';

const STAND_Z = 9;
const DISTANCE = 3.6;
const EYE_HEIGHT = 0.95;

// スタート画面と結果画面で、見出しの下に立つ自分のキャラクター
export class MenuHero {
  private character: Character | null = null;
  private look: Look | null = null;
  private cheering = false;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // style.cssの1列表示と同じ幅
  private readonly narrow = window.matchMedia('(max-width: 859px)');

  constructor(
    private readonly menu: HTMLElement,
    private readonly scene: CourtScene,
  ) {}

  show(look: Look, cheering: boolean): void {
    this.cheering = cheering;
    if (look !== this.look) this.dress(look);
  }

  hide(): void {
    if (this.character) this.character.object.visible = false;
  }

  update(seconds: number): void {
    if (!this.character) return;
    this.character.object.visible = !this.narrow.matches;
    const still = this.reducedMotion.matches;
    const motion = this.cheering && !still ? { ...STILL, result: 'won' as const } : STILL;
    this.character.update(motion, still ? 0 : seconds);
    this.moveCamera();
  }

  // 見出しの中央の真下に立って見えるカメラの横位置
  private moveCamera(): void {
    const { camera } = this.scene;
    const { left, width } = this.menu.querySelector('h1')!.getBoundingClientRect();
    const metersPerPixel =
      (2 * DISTANCE * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, window.innerHeight);
    const x = (window.innerWidth / 2 - (left + width / 2)) * metersPerPixel;
    camera.position.set(x, EYE_HEIGHT, STAND_Z + DISTANCE);
    camera.lookAt(x, EYE_HEIGHT, STAND_Z);
  }

  private dress(look: Look): void {
    // 描画の準備を使い回すため、新しい人物を描いた後に解放
    const previous = this.character;
    if (previous) {
      previous.object.removeFromParent();
      requestAnimationFrame(() => previous.dispose());
    }
    this.look = look;
    this.character = new Character(look);
    this.character.object.position.set(0, 0, STAND_Z);
    this.character.object.rotation.y = Math.PI + 0.1;
    this.scene.root.add(this.character.object);
  }
}

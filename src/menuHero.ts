import { MOVE_SECONDS, PRACTICE_SWING, STILL } from './dressing';
import { Character, type Motion } from './render/character';
import type { Look } from './render/look';
import type { CourtScene } from './render/scene';

const STAND_Z = 9;
const DISTANCE = 4.9;
const EYE_HEIGHT = 1.2;

type Pose = 'still' | 'cheer' | 'swing';

// スタート画面、結果画面、対戦待ちの画面で、見出しの下に立つ自分のキャラクター
export class MenuHero {
  private readonly character = new Character();
  private pose: Pose = 'still';
  private time = 0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // style.cssの1列表示と同じ幅
  private readonly narrow = window.matchMedia('(max-width: 859px)');

  constructor(
    private readonly menu: HTMLElement,
    private readonly scene: CourtScene,
  ) {
    this.character.object.position.set(0, 0, STAND_Z);
    this.character.object.rotation.y = Math.PI + 0.1;
    scene.root.add(this.character.object);
  }

  show(look: Look, pose: Pose): void {
    this.pose = pose;
    this.time = 0;
    this.character.setLook(look);
  }

  hide(): void {
    this.character.object.visible = false;
  }

  update(seconds: number): void {
    this.character.object.visible = !this.narrow.matches;
    const still = this.reducedMotion.matches;
    this.time = (this.time + seconds) % MOVE_SECONDS;
    this.character.update(still ? STILL : this.motion(), still ? 0 : seconds);
    this.moveCamera();
  }

  private motion(): Motion {
    if (this.pose === 'swing') return PRACTICE_SWING(this.time);
    return this.pose === 'cheer' ? { ...STILL, result: 'won' } : STILL;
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
}

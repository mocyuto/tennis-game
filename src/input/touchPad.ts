import type { Controls, Slot } from './controls';

// 全速になるまでに、スティックの中心から指を動かす距離 (px)
const STICK_RADIUS = 44;
// 指を置いただけで動き出すのを防ぐ割合
const DEAD_ZONE = 0.2;
// コースの端を狙うまでに、指を左右にずらす距離 (px)
const FULL_DRAG = 56;

type Touch = { id: number; x: number; y: number };

const sourceOf = ({ id }: Touch) => `touch${id}`;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// 試合と練習での指での操作。画面の左半分がスティック、右半分が球種
export class TouchPad {
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private stick: Touch | null = null;
  private shot: Touch | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly controls: Controls,
    // 画面上の位置にある球種
    private readonly slotAt: (x: number, y: number) => Slot | null,
  ) {
    root.innerHTML = `
      <div class="stick"><i></i></div>
      <p class="turn">画面を横向きにしてください</p>
    `;
    this.base = root.querySelector('.stick')!;
    this.knob = root.querySelector('i')!;
    root.addEventListener('pointerdown', (event) => this.press(event));
    root.addEventListener('pointermove', (event) => this.move(event));
    root.addEventListener('pointerup', (event) => this.release(event));
    root.addEventListener('pointercancel', (event) => this.release(event));
    window.addEventListener('blur', () => this.reset());
    root.addEventListener('contextmenu', (event) => event.preventDefault());
    // iPhoneの画面の端からのスワイプで、試合が終わるのを防止
    root.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    this.reset();
  }

  private reset(): void {
    this.shot = null;
    this.controls.releaseAll();
    this.dropStick();
  }

  private press({ pointerId: id, clientX: x, clientY: y }: PointerEvent): void {
    this.root.setPointerCapture(id);
    if (x < window.innerWidth / 2) {
      // 移動中に触れた別の指は無視
      if (this.stick && this.root.hasPointerCapture(this.stick.id)) return;
      this.stick = { id, x, y };
      this.base.style.left = `${x}px`;
      this.base.style.top = `${y}px`;
      return;
    }
    const slot = this.slotAt(x, y);
    if (slot === null) return;
    if (this.shot) this.controls.release(sourceOf(this.shot));
    this.shot = { id, x, y };
    this.controls.choose(slot, sourceOf(this.shot));
  }

  private move({ pointerId, clientX, clientY }: PointerEvent): void {
    if (pointerId === this.stick?.id) this.tilt(clientX, clientY);
    if (pointerId === this.shot?.id) {
      const shift = clamp((clientX - this.shot.x) / FULL_DRAG, -1, 1);
      this.controls.drag(sourceOf(this.shot), shift);
    }
  }

  private release({ pointerId }: PointerEvent): void {
    if (pointerId === this.stick?.id) this.dropStick();
    if (pointerId === this.shot?.id) {
      this.controls.release(sourceOf(this.shot));
      this.shot = null;
    }
  }

  private tilt(clientX: number, clientY: number): void {
    if (!this.stick) return;
    const x = (clientX - this.stick.x) / STICK_RADIUS;
    const z = (clientY - this.stick.y) / STICK_RADIUS;
    const amount = Math.hypot(x, z);
    const k = 1 / Math.max(1, amount);
    this.controls.stick = amount < DEAD_ZONE ? { x: 0, z: 0 } : { x: x * k, z: z * k };
    this.knob.style.translate = `${x * k * STICK_RADIUS}px ${z * k * STICK_RADIUS}px`;
  }

  private dropStick(): void {
    this.stick = null;
    this.controls.stick = { x: 0, z: 0 };
    // CSSで決めた位置への復帰
    this.base.removeAttribute('style');
    this.knob.removeAttribute('style');
  }
}

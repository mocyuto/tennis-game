import type { Point } from '../core/player';

const MOVES: Record<string, Point> = {
  KeyW: { x: 0, z: -1 },
  KeyS: { x: 0, z: 1 },
  KeyA: { x: -1, z: 0 },
  KeyD: { x: 1, z: 0 },
};

// 球種の割り当て番号。0が左クリック、1が右クリック、Shiftで+2。4がスペース
export type Slot = 0 | 1 | 2 | 3 | 4;

// 長押しが最大になるまでの秒数。サーブの準備時間より短い値
const FULL_HOLD = 0.5;

function slotOf({ code, target }: KeyboardEvent): Slot | null {
  // 選択中のボタンは、スペースで押されるため対象外
  if (code === 'Space') return target instanceof HTMLButtonElement ? null : 4;
  const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code);
  return digit && ((Number(digit[1]) - 1) as Slot);
}

// shiftは、指を左右にずらした割合 (-1〜1)
type Press = { source: string; from: number; to: number | null; shift: number };

export class Controls {
  // 画面上のマウス位置
  pointer: { x: number; y: number } | null = null;
  // 指で操作するスティックの傾き (-1〜1)
  stick: Point = { x: 0, z: 0 };
  private readonly pressed = new Set<string>();
  private slot: Slot | null = null;
  private clicked = false;
  private press: Press | null = null;
  // 球種の選択に使われた押し方。深さの計算に使用
  private held: Press | null = null;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      this.pressed.add(event.code);
      const slot = slotOf(event);
      if (slot !== null && !event.repeat) this.choose(slot, event.code);
    });
    window.addEventListener('keyup', (event) => {
      this.pressed.delete(event.code);
      this.release(event.code);
      // Macでは、Cmdを押している間に離したキーのkeyupが届かない
      if (event.key === 'Meta') this.releaseAll();
    });
    window.addEventListener('blur', () => this.releaseAll());

    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('pointermove', (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
    });
    // pointerdownは、別のボタンを押したままだと届かない
    canvas.addEventListener('mousedown', (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
      if (event.button !== 0 && event.button !== 2) return;
      this.clicked = event.button === 0;
      const slot = ((event.button === 2 ? 1 : 0) + (event.shiftKey ? 2 : 0)) as Slot;
      this.choose(slot, `mouse${event.button}`);
    });
    window.addEventListener('mouseup', (event) => this.release(`mouse${event.button}`));
  }

  choose(slot: Slot, source: string): void {
    this.slot = slot;
    this.press = { source, from: performance.now(), to: null, shift: 0 };
  }

  drag(source: string, shift: number): void {
    for (const press of [this.press, this.held]) {
      if (press?.source === source) press.shift = shift;
    }
  }

  release(source: string): void {
    for (const press of [this.press, this.held]) {
      if (press?.source === source) press.to ??= performance.now();
    }
  }

  releaseAll(): void {
    this.pressed.clear();
    this.stick = { x: 0, z: 0 };
    for (const press of [this.press, this.held]) if (press) this.release(press.source);
  }

  // 直近に押したボタンやキーを、深さの計算に使用
  startHold(): void {
    this.held = this.press;
  }

  // 長押しの割合。離した後は、次のstartHoldかresetHoldまで保持
  get hold(): number {
    if (!this.held) return 0;
    const { from, to } = this.held;
    return Math.min(1, ((to ?? performance.now()) - from) / 1000 / FULL_HOLD);
  }

  // 指を左右にずらした割合。長押しの割合と同じ間だけ保持
  get shift(): number {
    return this.held?.shift ?? 0;
  }

  resetHold(): void {
    this.held = null;
  }

  get move(): Point {
    const move = { ...this.stick };
    for (const [code, { x, z }] of Object.entries(MOVES)) {
      if (!this.pressed.has(code)) continue;
      move.x += x;
      move.z += z;
    }
    return move;
  }

  // 押された球種の取り出し。1回押すごとに1度だけ
  takeSlot(): Slot | null {
    const { slot } = this;
    this.slot = null;
    this.clicked = false;
    return slot;
  }

  takeClick(): boolean {
    const { clicked } = this;
    this.takeSlot();
    return clicked;
  }
}

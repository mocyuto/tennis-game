import type { Point } from '../core/player';

const MOVES: Record<string, Point> = {
  KeyW: { x: 0, z: -1 },
  KeyS: { x: 0, z: 1 },
  KeyA: { x: -1, z: 0 },
  KeyD: { x: 1, z: 0 },
};

// 球種の割り当て番号。0が左クリック、1が右クリック、Shiftで+2
export type Slot = 0 | 1 | 2 | 3;

export class Controls {
  // 画面上のマウス位置
  pointer: { x: number; y: number } | null = null;
  private readonly pressed = new Set<string>();
  private slot: Slot | null = null;
  private clicked = false;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      this.pressed.add(event.code);
      const digit = /^(?:Digit|Numpad)([1-4])$/.exec(event.code);
      if (digit && !event.repeat) this.slot = (Number(digit[1]) - 1) as Slot;
    });
    window.addEventListener('keyup', (event) => {
      this.pressed.delete(event.code);
      // Macでは、Cmdを押している間に離したキーのkeyupが届かない
      if (event.key === 'Meta') this.pressed.clear();
    });
    window.addEventListener('blur', () => this.pressed.clear());

    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('pointermove', (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointerdown', (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
      if (event.button !== 0 && event.button !== 2) return;
      this.clicked = event.button === 0;
      this.slot = ((event.button === 2 ? 1 : 0) + (event.shiftKey ? 2 : 0)) as Slot;
    });
  }

  get move(): Point {
    const move = { x: 0, z: 0 };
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

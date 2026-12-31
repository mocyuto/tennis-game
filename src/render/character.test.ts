import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Frame } from './body';
import { Character, type Motion, type Stroke } from './character';

// 渡された姿勢と位置を記録するだけの体
type Shown = { hips: number; chest: number; arm: THREE.Quaternion; x: number; touch: number };
const shown = vi.hoisted(() => [] as Shown[]);
vi.mock('./body', async () => {
  const { parseMoves } = await import('./moves');
  const { default: file } = await import('./models/moves.json');
  return {
    Body: class {
      readonly object = new THREE.Object3D();
      readonly moves = parseMoves(file as unknown as Parameters<typeof parseMoves>[0]);
      racketCenter = () => new THREE.Vector3(0.62, 0.95, -0.08);

      update({ pose, shift, touch }: Frame): void {
        const arm = pose.turn('rightLowerArm', new THREE.Quaternion());
        shown.push({ hips: pose.yaw('hips'), chest: pose.yaw('upperChest'), arm, x: shift.x, touch: touch.x });
      }
    },
  };
});

const STILL: Motion = { forward: 0, right: 0, ball: null, stroke: null, serving: false, split: null, result: null };
const FPS = 60;

// startからendまでの秒数の動き。rightは走る速さ、ballは時刻ごとの足元から見た打点の右で、振り出す前はnull
function swing(character: Character, start: number, end: number, right: number, ball: (time: number) => number | null) {
  for (let time = start; time < end; time += 1 / FPS) {
    const at = ball(time);
    const stroke: Stroke | null =
      at === null ? null : { kind: 'stroke', type: 'topspin', side: 1, time, at: { right: at, up: 0.95, forward: 0.08 } };
    character.update({ ...STILL, right, stroke }, 1 / FPS);
  }
}

// 足元から見た、体の速さ
const speeds = () => shown.slice(1).map(({ x }, i) => (x - shown[i]!.x) * FPS);
// 1コマごとの変化の最大
const jump = (values: number[]) => Math.max(...values.slice(1).map((value, i) => Math.abs(value - values[i]!)));

describe('走りながらの振り', () => {
  beforeEach(() => void (shown.length = 0));

  it('走る向きと逆側へ構えても、胸が1コマで裏返らない', () => {
    swing(new Character(), -1.5, -0.1, -5.4, (time) => (time > -0.45 ? 0.62 : null));
    expect(jump(shown.map(({ chest }) => chest))).toBeLessThan(0.5);
  });

  it('走り抜けながら打っても、打つ直前に体が急に止まらない', () => {
    swing(new Character(), -1.2, 0, 5.4, (time) => 0.62 - 5.4 * time);
    expect(5.4 + Math.min(...speeds().slice(-20))).toBeGreaterThan(5.4 / 2);
  });

  it.each([0, 5.4])('体が寄りきれない遠い球でも、打つ直前に体が急に動かない (走る速さ %s m/s)', (right) => {
    swing(new Character(), -1.2, 0, right, (time) => 1.52 - right * time);
    expect(jump(speeds().slice(-10))).toBeLessThan(0.6);
  });

  it('球の横を走り過ぎても、体が急に引っ張られない', () => {
    swing(new Character(), -1.2, 0, 5.4, (time) => -0.4 - 5.4 * time);
    expect(jump(speeds())).toBeLessThan(1.5);
  });

  it('打つ直前に振り出しても、体が急に飛び出さない', () => {
    swing(new Character(), -0.5, 0, 0, (time) => (time > -0.07 ? 1.82 : null));
    expect(jump(speeds())).toBeLessThan(4);
  });

  it.each([0, 5.4])('届く球へは、腕を伸ばさず体で寄って打つ (走る速さ %s m/s)', (right) => {
    swing(new Character(), -1.2, 0.001, right, (time) => 0.92 - right * time);
    expect(Math.abs(shown.at(-1)!.touch)).toBeLessThan(0.1);
  });

  it('離れた球にも、体と腕を寄せて面が届く', () => {
    swing(new Character(), -1.2, 0.001, 0, () => 1.42);
    const { x, touch } = shown.at(-1)!;
    expect(0.62 + x + touch).toBeCloseTo(1.42);
  });

  it('打った直後に足が止まっても、体が急に止まらない', () => {
    const character = new Character();
    swing(character, -1.2, 0, 5.4, (time) => 1.12 - 5.4 * time);
    swing(character, 0, 0.3, 0, () => 1.12);
    expect(jump(speeds().slice(-17))).toBeLessThan(1);
  });

  it('体が離れた所で打っても、はじき返されない', () => {
    swing(new Character(), -1, 0.3, 1, (time) => (time > -0.2 ? -time : null));
    expect(jump(shown.slice(FPS).map(({ x }) => x)) * FPS).toBeLessThan(3);
  });

  it('描画が遅くても、止まった後の体の位置が振動しない', () => {
    const character = new Character();
    for (let i = 0; i < 40; i++) character.update({ ...STILL, right: i < 10 ? 5 : 0 }, 0.1);
    expect(Math.max(...shown.slice(-10).map(({ x }) => Math.abs(x)))).toBeLessThan(0.01);
  });

  it('サーブの知らせが遅れて届いても、腕が1コマで飛ばない', () => {
    const character = new Character();
    for (let i = 0; i < 30; i++) character.update({ ...STILL, serving: true }, 1 / FPS);
    for (let time = -0.8; time < -0.4; time += 1 / FPS) {
      const stroke: Stroke = { kind: 'serve', type: 'flatServe', side: 1, time, at: { right: 0, up: 2.7, forward: 0.4 } };
      character.update({ ...STILL, serving: true, stroke }, 1 / FPS);
    }
    expect(Math.max(...shown.slice(1).map(({ arm }, i) => arm.angleTo(shown[i]!.arm)))).toBeLessThan(0.3);
  });

  it('次の試合へ、前の動きを持ち越さない', () => {
    const character = new Character();
    swing(character, -1, 0.1, 5.4, () => 0.62);
    character.reset();
    character.update(STILL, 1 / FPS);
    new Character().update(STILL, 1 / FPS);
    const [kept, fresh] = shown.slice(-2);
    expect(kept!.x).toBe(0);
    expect(kept!.hips).toBeCloseTo(fresh!.hips, 1);
  });
});

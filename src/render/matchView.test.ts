import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createMatch, endOf, step } from '../core/match';
import { seededRng } from '../core/rng';
import { randomSkills } from '../core/skills';
import { createCpu } from '../cpu/cpu';
import type { Motion, Stroke } from './character';
import { MatchView } from './matchView';
import type { CourtScene } from './scene';

vi.mock('../input/device', () => ({ TOUCH: false, isUpright: () => false }));
// 渡された動きを記録するだけの人物
const logs = vi.hoisted(() => [] as (Stroke | null)[][]);
vi.mock('./character', () => ({
  Character: class {
    readonly object = new THREE.Object3D();
    readonly ground = new THREE.Vector3();
    readonly palm = null;
    private readonly log: (Stroke | null)[] = [];

    constructor() {
      logs.push(this.log);
    }

    update({ stroke }: Motion): void {
      this.log.push(stroke);
    }
  },
}));

// xはコートでの打点の左右
type Frame = Stroke & { x: number };
// 打つまでの動きと、打ってからの動き
type Swing = { before: Frame[]; after: Frame[] };

type Cpu = ReturnType<typeof createCpu>;

// 同じ所へ、0.1秒ごとに押し直す8方向のキーで走る人。keepは、走り出したら打つまでキーを離さない人
const withKeys = (keep: boolean) => (cpu: Cpu): Cpu => {
  let move = { x: 0, z: 0 };
  let shot = 0;
  return (state) => {
    const input = cpu(state);
    if (state.phase.name !== 'rally') return input;
    const size = Math.hypot(input.move.x, input.move.z);
    const key = (value: number) => (size > 0.55 && Math.abs(value) > size * 0.38 ? Math.sign(value) : 0);
    const held = keep && state.ball?.shot === shot && Math.hypot(move.x, move.z) > 0;
    if ((keep || state.tick % 12 === 0) && !held) {
      move = { x: key(input.move.x), z: key(input.move.z) };
      shot = state.ball?.shot ?? 0;
    }
    return { ...input, move };
  };
};

// CPU同士の1試合
function play(level: number, seed: number, control = (cpu: Cpu) => cpu): Swing[] {
  logs.length = 0;
  const scene = { root: new THREE.Group(), camera: new THREE.PerspectiveCamera() };
  const view = new MatchView(scene as unknown as CourtScene);
  const rng = seededRng(seed);
  let state = createMatch([level, level], 0, [randomSkills(level, rng), randomSkills(level, rng)]);
  const cpus = [control(createCpu(0, level, rng)), control(createCpu(1, level, rng))] as const;
  const frames: (Frame | null)[][] = [[], []];
  for (let i = 0; i < 120 * 600 && state.phase.name !== 'over'; i++) {
    const last = state;
    state = step(state, [cpus[0](state), cpus[1](state)], rng);
    view.record(state);
    if (i % 2 === 1) continue;
    view.render(last, state, 1, 1 / 60);
    for (const side of [0, 1] as const) {
      const stroke = logs[side]!.at(-1)!;
      frames[side]!.push(stroke && { ...stroke, x: state.players[side].position.x + stroke.at.right * endOf(side) });
    }
  }
  return frames.flatMap((list) => {
    const swings: Swing[] = [{ before: [], after: [] }];
    for (const frame of list) {
      if (!frame || (frame.time < 0 && swings.at(-1)!.after.length > 0)) swings.push({ before: [], after: [] });
      if (frame) swings.at(-1)![frame.time < 0 ? 'before' : 'after'].push(frame);
    }
    return swings.filter(({ before, after }) => before.length > 0 && after.length > 0 && after[0]!.kind !== 'serve');
  });
}

describe('走り回るラリー', () => {
  // from秒より後に、フォアとバックが入れ替わった回数
  const turns = ({ before }: Swing, from = -Infinity) =>
    before.filter(({ side, time }, i) => i > 0 && time > from && side !== before[i - 1]!.side).length;
  const rate = (list: Swing[], found: (swing: Swing) => boolean) => list.filter(found).length / list.length;
  let swings: Swing[] = [];
  beforeAll(() => {
    swings = [42, 43].flatMap((seed) => play(9, seed));
    expect(swings.length).toBeGreaterThan(50);
  });

  it('打つ前に、フォアとバックがほとんど入れ替わらない', () => {
    expect(rate(swings, (swing) => turns(swing) > 0)).toBeLessThan(0.02);
  });

  it('キーを押し直しながら走っても、フォアとバックを行き来しない', () => {
    expect(rate(play(5, 1, withKeys(false)), (swing) => turns(swing) > 1)).toBe(0);
  });

  it('打つまでキーを離さなくても、打つ直前の入れ替わりと、体の逆側での打球は少ない', () => {
    const kept = Array.from({ length: 16 }, (_, seed) => play(5, seed, withKeys(true))).flat();
    expect(rate(kept, (swing) => turns(swing, -0.4) > 0)).toBeLessThan(0.2);
    expect(rate(kept, ({ after: [hit] }) => hit!.at.right * hit!.side < -0.6)).toBeLessThan(0.15);
    // GitHub Actionsでの、16試合の計算にかかる時間の余裕
  }, 60_000);

  it('球のある側で打つ', () => {
    expect(rate(swings, ({ after: [hit] }) => hit!.at.right * hit!.side < -0.2)).toBeLessThan(0.02);
  });

  it('ぎりぎり届く球も、振り出してから打つ', () => {
    expect(rate(swings, ({ before }) => before.at(-1)!.waiting === true)).toBe(0);
  });

  it('打った後の打点は、コートの同じ所に残る', () => {
    expect(rate(swings, ({ after }) => after.some(({ x }) => Math.abs(x - after[0]!.x) > 0.1))).toBe(0);
  });
});

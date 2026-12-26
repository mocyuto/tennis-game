import { describe, expect, it } from 'vitest';
import type { AimPoint } from './aim';
import { findLanding } from './ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import { moveBody, runRatio, type Runner } from './player';
import { seededRng } from './rng';
import { SHOTS, type ShotType } from './shots';
import { plan, scatter, type Swing } from './swing';

const DEEP: AimPoint = { x: 2, z: -9.5 };
const TARGETS: Partial<Record<ShotType, { z: number; y: number; aim: AimPoint }>> = {
  topspin: { z: HALF_LENGTH, y: 1, aim: DEEP },
  slice: { z: HALF_LENGTH, y: 0.9, aim: DEEP },
  lob: { z: HALF_LENGTH, y: 0.9, aim: { x: 1.5, z: -9.8 } },
  drop: { z: 6, y: 0.9, aim: { x: 1.5, z: -2.8 } },
  flat: { z: HALF_LENGTH, y: 1.5, aim: DEEP },
};

function missRate(swing: Swing, count = 3000): number {
  const rng = seededRng(1);
  const launch = plan(swing);
  const { serve } = SHOTS[swing.type];
  let misses = 0;
  for (let i = 0; i < count; i++) {
    const { position, netClearance } = findLanding(scatter(launch, swing, rng));
    const out = serve
      ? position.z < -SERVICE_LINE || position.x > 0 || position.x < -SINGLES_HALF_WIDTH
      : position.z < -HALF_LENGTH || Math.abs(position.x) > SINGLES_HALF_WIDTH;
    if (netClearance === null || netClearance < 0 || out) misses++;
  }
  return (misses / count) * 100;
}

const stroke = (type: ShotType, power: number, control: number, moving: number): Swing => {
  const { z, y, aim } = TARGETS[type]!;
  const position = { x: 0, y, z };
  return { type, skills: { power, control }, position, aim, moving, volley: false, secondServe: false };
};
const serve = (
  type: ShotType,
  power: number,
  control: number,
  aim: AimPoint,
  secondServe = false,
): Swing => ({
  type,
  skills: { power, control },
  position: { x: 0.8, y: type === 'flatServe' ? 2.75 : 2.7, z: HALF_LENGTH },
  aim,
  moving: 0,
  volley: false,
  secondServe,
});

describe('設計書のミス率との一致 (差4ポイント以内)', () => {
  it.each<[ShotType, number, number, number, number]>([
    ['topspin', 0, 0, 13, 33],
    ['topspin', 5, 0, 7, 31],
    ['topspin', 0, 5, 3, 12],
    ['topspin', 5, 5, 1, 15],
    ['slice', 0, 0, 16, 25],
    ['slice', 5, 0, 11, 17],
    ['slice', 0, 5, 6, 10],
    ['slice', 5, 5, 2, 7],
    ['lob', 0, 0, 14, 41],
    ['lob', 0, 5, 5, 28],
    ['drop', 0, 0, 22, 48],
    ['drop', 0, 5, 10, 36],
    ['flat', 0, 0, 12, 41],
    ['flat', 5, 0, 8, 33],
    ['flat', 0, 5, 3, 26],
    ['flat', 5, 5, 2, 15],
  ])('%s 球威%i 安定感%i 停止%i%% 全速%i%%', (type, power, control, still, running) => {
    expect(Math.abs(missRate(stroke(type, power, control, 0)) - still)).toBeLessThan(4);
    expect(Math.abs(missRate(stroke(type, power, control, 1)) - running)).toBeLessThan(4);
  });

  it.each<[ShotType, number, number, number, number]>([
    ['flatServe', 0, 0, 18, 59],
    ['flatServe', 5, 0, 35, 63],
    ['flatServe', 5, 5, 17, 48],
    ['sliceServe', 0, 5, 3, 52],
    ['kickServe', 5, 5, 1, 40],
  ])('%s 球威%i 安定感%i 中央%i%% ぎりぎり%i%%', (type, power, control, center, edge) => {
    const at = (aim: AimPoint) => missRate(serve(type, power, control, aim));
    expect(Math.abs(at({ x: -2.05, z: -5 }) - center)).toBeLessThan(4);
    expect(Math.abs(at({ x: -3.9, z: -6.1 }) - edge)).toBeLessThan(4);
  });

  it.each([2, 5])('球威%iのフラットは、打点が高いほどミスしにくい', (power) => {
    const at = (y: number) => {
      const swing = stroke('flat', power, 0, 0);
      return missRate({ ...swing, position: { ...swing.position, y } });
    };
    expect(at(1.8)).toBeLessThan(at(1.3));
    expect(at(1.3)).toBeLessThan(at(0.9));
  });

  it('球威を上げてもロブのミス率は変わらない', () => {
    expect(missRate(stroke('lob', 5, 2, 0))).toBe(missRate(stroke('lob', 0, 2, 0)));
  });

  it('セカンドサーブは入りやすい', () => {
    const aim = { x: -2.05, z: -5 };
    expect(missRate(serve('flatServe', 0, 0, aim, true))).toBeLessThan(20);
  });
});

it('フラットは打てるどの打点からもネットを越えて狙いに届く', () => {
  for (const power of [0, 5]) {
    for (const z of [0.7, 1.5, 4, 8, 17]) {
      for (const y of [1.3, 2, 2.7]) {
        for (const aim of [{ x: 0, z: -6.5 }, { x: 3.8, z: -10.3 }]) {
          const { position, netClearance } = findLanding(
            plan({ ...stroke('flat', power, 0, 0), position: { x: -2, y, z }, aim }),
          );
          const label = `球威${power} z=${z} y=${y} 深さ${-aim.z}`;
          expect(netClearance, label).toBeGreaterThan(0);
          expect(Math.hypot(position.x - aim.x, position.z - aim.z), label).toBeLessThan(0.3);
        }
      }
    }
  }
});

describe('ボレー', () => {
  const volley = (type: ShotType, z: number, y: number, moving = 0): Swing => ({
    ...stroke('topspin', 2, 2, moving),
    type,
    position: { x: 0, y, z },
    aim: type === 'drop' ? { x: 1.5, z: -2.5 } : { x: 2.2, z: -8.5 },
    volley: true,
  });

  it('走りながらはスライスのほうがミスしにくい', () => {
    const slice = missRate(volley('slice', 2.5, 1.2, 1));
    expect(slice).toBeLessThan(missRate(volley('topspin', 2.5, 1.2, 1)));
    expect(missRate(volley('slice', 2.5, 1.2))).toBeLessThan(slice);
  });

  it.each<ShotType>(['topspin', 'slice', 'lob', 'drop'])(
    '%s はネット際のどの打点からもネットを越えて狙いに届く',
    (type) => {
      for (const z of [0.4, 0.7, 1.5, 4]) {
        for (const y of [0.05, 0.3, 1, 2.6]) {
          const swing = volley(type, z, y);
          const { position, netClearance } = findLanding(plan(swing));
          const label = `z=${z} y=${y}`;
          expect(netClearance, label).toBeGreaterThan(0);
          expect(Math.hypot(position.x - swing.aim.x, position.z - swing.aim.z), label).toBeLessThan(0.3);
        }
      }
    },
  );
});

describe('移動', () => {
  const run = (runner: Runner, x: number, steps: number): Runner => {
    for (let i = 0; i < steps; i++) runner = { ...runner, ...moveBody(runner, { x, z: 0 }, 1) };
    return runner;
  };
  const still: Runner = {
    position: { x: -5, z: 12 },
    velocity: { x: 0, z: 0 },
    skills: { speed: 0, stop: 0 },
  };
  const withSkills = (speed: number, stop: number): Runner => ({ ...still, skills: { speed, stop } });

  it('0.5秒で全速になり、0.5秒で止まる', () => {
    const running = run(still, 1, 61);
    expect(runRatio(running)).toBeCloseTo(1);
    expect(runRatio(run(running, 0, 30))).toBeGreaterThan(0.4);
    expect(runRatio(run(running, 0, 61))).toBe(0);
  });

  it('足の速さを上げると、同じ時間で全速になり最高速度が上がる', () => {
    expect(run(still, 1, 61).velocity.x).toBeCloseTo(6);
    expect(run(withSkills(5, 0), 1, 61).velocity.x).toBeCloseTo(8);
    expect(runRatio(run(withSkills(5, 0), 1, 61))).toBeCloseTo(1);
  });

  it('ストップを上げると、短い時間と距離で止まる', () => {
    const running = run(withSkills(0, 5), 1, 61);
    const stopped = run(running, 0, 25);
    expect(runRatio(run(running, 0, 12))).toBeGreaterThan(0.4);
    expect(runRatio(stopped)).toBe(0);
    expect(stopped.position.x - running.position.x).toBeLessThan(0.65);
    // 走り出しは変わらない
    expect(running.position).toEqual(run(still, 1, 61).position);
  });

  it('コートの外周とネットを越えない', () => {
    expect(run(still, 1, 1000).position.x).toBe(7.5);
    let runner = still;
    for (let i = 0; i < 1000; i++) runner = { ...runner, ...moveBody(runner, { x: 0, z: -1 }, 1) };
    expect(runner.position.z).toBe(0.7);
  });
});

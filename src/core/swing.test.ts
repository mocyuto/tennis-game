import { describe, expect, it } from 'vitest';
import type { AimPoint } from './aim';
import { findLanding } from './ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import { moveBody, runRatio, type Runner } from './player';
import { seededRng } from './rng';
import { SHOTS, type ShotType } from './shots';
import { plan, scatter, type Swing } from './swing';
import { length } from './vec';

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

// フォアハンドかバックハンドの段階が、球威と安定感を兼ねるストローク
const stroke = (type: ShotType, stage: number, moving: number): Swing => {
  const { z, y, aim } = TARGETS[type]!;
  const position = { x: 0, y, z };
  const skills = { power: stage, control: stage };
  return { type, skills, position, aim, moving, tired: 0, kind: 'stroke', shotStage: 0, secondServe: false };
};
const smash = (stage: number, z: number, y: number, moving = 0): Swing => ({
  ...stroke('flat', stage, moving),
  kind: 'smash',
  position: { x: 0, y, z },
  aim: { x: 2.2, z: -8.5 },
});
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
  tired: 0,
  kind: 'serve',
  shotStage: 0,
  secondServe,
});

describe('設計書のミス率との一致 (差4ポイント以内)', () => {
  it.each<[ShotType, number, number, number]>([
    ['topspin', 0, 16, 45],
    ['topspin', 2, 11, 38],
    ['topspin', 5, 3, 21],
    ['slice', 0, 18, 31],
    ['slice', 2, 13, 22],
    ['slice', 5, 3, 8],
    ['lob', 0, 15, 42],
    ['lob', 2, 11, 36],
    ['lob', 5, 5, 28],
    ['drop', 0, 21, 47],
    ['drop', 2, 17, 43],
    ['drop', 5, 10, 36],
    ['flat', 0, 15, 44],
    ['flat', 2, 12, 40],
    ['flat', 5, 4, 24],
  ])('%s %i段階 停止%i%% 全速%i%%', (type, stage, still, running) => {
    expect(Math.abs(missRate(stroke(type, stage, 0)) - still)).toBeLessThan(4);
    expect(Math.abs(missRate(stroke(type, stage, 1)) - running)).toBeLessThan(4);
  });

  it.each<[ShotType, number, number, number, number]>([
    ['flatServe', 0, 0, 18, 59],
    ['flatServe', 5, 0, 35, 67],
    ['flatServe', 5, 5, 17, 52],
    ['sliceServe', 0, 5, 3, 52],
    ['kickServe', 5, 5, 1, 40],
  ])('%s 球威%i 安定感%i 中央%i%% ぎりぎり%i%%', (type, power, control, center, edge) => {
    const at = (aim: AimPoint) => missRate(serve(type, power, control, aim));
    expect(Math.abs(at({ x: -2.05, z: -5 }) - center)).toBeLessThan(4);
    expect(Math.abs(at({ x: -3.9, z: -6.1 }) - edge)).toBeLessThan(4);
  });

  it.each<[ShotType, number, number]>([
    ['topspin', 6, 32],
    ['slice', 9, 19],
    ['lob', 6, 29],
    ['drop', 11, 37],
    ['flat', 6, 30],
  ])('球種の段階が5の %s 停止%i%% 全速%i%%', (type, still, running) => {
    const at = (moving: number) => missRate({ ...stroke(type, 0, moving), shotStage: 5 });
    expect(Math.abs(at(0) - still)).toBeLessThan(4);
    expect(Math.abs(at(1) - running)).toBeLessThan(4);
  });

  it.each<[ShotType, number]>([
    ['flatServe', 8],
    ['sliceServe', 4],
    ['kickServe', 2],
  ])('球種の段階が5の %s 中央%i%%', (type, center) => {
    const swing = { ...serve(type, 0, 0, { x: -2.05, z: -5 }), shotStage: 5 };
    expect(Math.abs(missRate(swing) - center)).toBeLessThan(4);
  });

  it.each<[string, number, number, number, number]>([
    ['ネット前', 4, 0, 6, 33],
    ['ネット前', 4, 2, 2, 24],
    ['ネット前', 4, 5, 0, 6],
    ['ベースライン', HALF_LENGTH, 0, 19, 56],
    ['ベースライン', HALF_LENGTH, 2, 12, 50],
    ['ベースライン', HALF_LENGTH, 5, 2, 25],
  ])('%sのスマッシュ (ネットから%f m) %i段階 停止%i%% 全速%i%%', (_, z, stage, still, running) => {
    const at = (moving: number) => missRate(smash(stage, z, 2.4, moving));
    expect(Math.abs(at(0) - still)).toBeLessThan(4);
    expect(Math.abs(at(1) - running)).toBeLessThan(4);
  });

  it.each([2, 5])('%i段階のフラットは、打点が高いほどミスしにくい', (stage) => {
    const at = (y: number) => {
      const swing = stroke('flat', stage, 0);
      return missRate({ ...swing, position: { ...swing.position, y } });
    };
    expect(at(1.8)).toBeLessThan(at(1.3));
    expect(at(1.3)).toBeLessThan(at(0.9));
  });

  it('球威を上げてもロブのミス率は変わらない', () => {
    const lob = (power: number) => missRate({ ...stroke('lob', 2, 0), skills: { power, control: 2 } });
    expect(lob(5)).toBe(lob(0));
  });

  it.each<[ShotType, number, number]>([
    ['topspin', 0, 16],
    ['topspin', 5, 3],
  ])('疲れると、%s %i段階の停止%i%%からミスが増える', (type, stage, fresh) => {
    const at = (tired: number) => missRate({ ...stroke(type, stage, 0), tired });
    expect(Math.abs(at(0) - fresh)).toBeLessThan(4);
    expect(at(0.5)).toBeGreaterThan(at(0));
    expect(at(1)).toBeGreaterThan(at(0.5) + 4);
  });

  it('セカンドサーブは入りやすい', () => {
    const aim = { x: -2.05, z: -5 };
    expect(missRate(serve('flatServe', 0, 0, aim, true))).toBeLessThan(20);
  });
});

it('フラットは打てるどの打点からもネットを越えて狙いに届く', () => {
  for (const stage of [0, 5]) {
    for (const z of [0.7, 1.5, 4, 8, 17]) {
      for (const y of [1.3, 2, 2.7]) {
        for (const aim of [{ x: 0, z: -6.5 }, { x: 3.8, z: -10.3 }]) {
          const { position, netClearance } = findLanding(
            plan({ ...stroke('flat', stage, 0), position: { x: -2, y, z }, aim }),
          );
          const label = `${stage}段階 z=${z} y=${y} 深さ${-aim.z}`;
          expect(netClearance, label).toBeGreaterThan(0);
          expect(Math.hypot(position.x - aim.x, position.z - aim.z), label).toBeLessThan(0.3);
        }
      }
    }
  }
});

describe('ボレー', () => {
  const volley = (type: ShotType, z: number, y: number, moving = 0): Swing => ({
    ...stroke('topspin', 2, moving),
    type,
    position: { x: 0, y, z },
    aim: type === 'drop' ? { x: 1.5, z: -2.5 } : { x: 2.2, z: -8.5 },
    kind: 'volley',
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

describe('スマッシュ', () => {
  it.each([0, 5])('球威%iでは、同じ打点のボレーやフラットより速い', (stage) => {
    const swing = smash(stage, 4, 2.4);
    const speed = (other: Partial<Swing>) => length(plan({ ...swing, ...other }).velocity);
    expect(speed({})).toBeGreaterThan(speed({ kind: 'stroke' }) * 1.15);
    expect(speed({})).toBeGreaterThan(speed({ kind: 'volley', type: 'topspin' }) * 1.8);
  });

  it('どの打点からもネットを越えて狙いに届く', () => {
    for (const stage of [0, 5]) {
      for (const z of [0.7, 1.5, 4, 8, 17]) {
        for (const y of [1.95, 2.7]) {
          for (const aim of [{ x: 0, z: -6.5 }, { x: 3.8, z: -10.3 }]) {
            const { position, netClearance } = findLanding(plan({ ...smash(stage, z, y), aim }));
            const label = `${stage}段階 z=${z} y=${y} 深さ${-aim.z}`;
            expect(netClearance, label).toBeGreaterThan(0);
            expect(Math.hypot(position.x - aim.x, position.z - aim.z), label).toBeLessThan(0.3);
          }
        }
      }
    }
  });
});

describe('移動', () => {
  const run = (runner: Runner, x: number, steps: number): Runner => {
    for (let i = 0; i < steps; i++) runner = { ...runner, ...moveBody(runner, { x, z: 0 }, 1) };
    return runner;
  };
  const still: Runner = {
    position: { x: -5, z: 12 },
    velocity: { x: 0, z: 0 },
    skills: { speed: 0, stop: 0, stamina: 0 },
    stamina: 1,
  };
  const withSkills = (speed: number, stop: number): Runner => ({ ...still, skills: { ...still.skills, speed, stop } });

  it('0.5秒で全速になり、0.2秒で止まる', () => {
    const running = run(still, 1, 61);
    const stopped = run(running, 0, 25);
    expect(runRatio(running)).toBeCloseTo(1);
    expect(runRatio(run(running, 0, 12))).toBeGreaterThan(0.4);
    expect(runRatio(stopped)).toBe(0);
    expect(stopped.position.x - running.position.x).toBeLessThan(0.65);
  });

  it('足の速さを上げると、同じ時間で全速になり最高速度が上がる', () => {
    expect(run(still, 1, 61).velocity.x).toBeCloseTo(5.4);
    expect(run(withSkills(5, 0), 1, 61).velocity.x).toBeCloseTo(6.4);
    expect(runRatio(run(withSkills(5, 0), 1, 61))).toBeCloseTo(1);
  });

  it('ストップがONなら、0.08秒で止まる', () => {
    const running = run(withSkills(0, 1), 1, 61);
    const stopped = run(running, 0, 10);
    expect(runRatio(run(running, 0, 5))).toBeGreaterThan(0.4);
    expect(runRatio(stopped)).toBe(0);
    expect(stopped.position.x - running.position.x).toBeLessThan(0.25);
    // 走り出しは変わらない
    expect(running.position).toEqual(run(still, 1, 61).position);
  });

  it('体力が半分を切ると遅くなり、空では25%落ちる', () => {
    const top = (stamina: number) => run({ ...still, stamina }, 1, 61).velocity.x;
    expect(top(0.5)).toBeCloseTo(5.4);
    expect(top(0.25)).toBeCloseTo(5.4 * 0.875);
    expect(top(0)).toBeCloseTo(5.4 * 0.75);
  });

  it('コートの外周とネットを越えない', () => {
    expect(run(still, 1, 1000).position.x).toBe(7.5);
    let runner = still;
    for (let i = 0; i < 1000; i++) runner = { ...runner, ...moveBody(runner, { x: 0, z: -1 }, 1) };
    expect(runner.position.z).toBe(0.7);
  });
});

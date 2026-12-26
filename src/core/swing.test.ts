import { describe, expect, it } from 'vitest';
import type { AimPoint } from './aim';
import { findLanding } from './ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import { moveBody, runRatio, type Body } from './player';
import { seededRng } from './rng';
import { SHOTS, type ShotType } from './shots';
import { plan, scatter, type Swing } from './swing';

const DEEP: AimPoint = { x: 2, z: -9.5 };
const TARGETS: Partial<Record<ShotType, { z: number; y: number; aim: AimPoint }>> = {
  topspin: { z: HALF_LENGTH, y: 1, aim: DEEP },
  slice: { z: HALF_LENGTH, y: 0.9, aim: DEEP },
  lob: { z: HALF_LENGTH, y: 0.9, aim: { x: 1.5, z: -9.8 } },
  drop: { z: 6, y: 0.9, aim: { x: 1.5, z: -2.8 } },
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

const stroke = (type: ShotType, level: number, moving: number): Swing => {
  const { z, y, aim } = TARGETS[type]!;
  return { type, level, position: { x: 0, y, z }, aim, moving, volley: false, secondServe: false };
};
const serve = (type: ShotType, level: number, aim: AimPoint, secondServe = false): Swing => ({
  type,
  level,
  position: { x: 0.8, y: type === 'flatServe' ? 2.75 : 2.7, z: HALF_LENGTH },
  aim,
  moving: 0,
  volley: false,
  secondServe,
});

describe('設計書のミス率との一致 (差4ポイント以内)', () => {
  it.each<[ShotType, number, number, number]>([
    ['topspin', 1, 17, 46],
    ['topspin', 5, 10, 37],
    ['topspin', 10, 2, 15],
    ['slice', 1, 18, 33],
    ['slice', 5, 12, 24],
    ['slice', 10, 2, 6],
    ['lob', 1, 14, 41],
    ['lob', 5, 5, 27],
    ['lob', 10, 0, 6],
    ['drop', 1, 22, 48],
    ['drop', 5, 12, 37],
    ['drop', 10, 0, 17],
  ])('%s Lv%i 停止%i%% 全速%i%%', (type, level, still, running) => {
    expect(Math.abs(missRate(stroke(type, level, 0)) - still)).toBeLessThan(4);
    expect(Math.abs(missRate(stroke(type, level, 1)) - running)).toBeLessThan(4);
  });

  it.each<[ShotType, number, number, number]>([
    ['flatServe', 1, 44, 66],
    ['flatServe', 10, 16, 50],
    ['sliceServe', 5, 30, 56],
    ['kickServe', 10, 1, 42],
  ])('%s Lv%i 中央%i%% ぎりぎり%i%%', (type, level, center, edge) => {
    expect(Math.abs(missRate(serve(type, level, { x: -2.05, z: -5 })) - center)).toBeLessThan(4);
    expect(Math.abs(missRate(serve(type, level, { x: -3.9, z: -6.1 })) - edge)).toBeLessThan(4);
  });

  it('セカンドサーブは入りやすい', () => {
    const aim = { x: -2.05, z: -5 };
    expect(missRate(serve('flatServe', 1, aim, true))).toBeLessThan(20);
  });
});

describe('ボレー', () => {
  const volley = (type: ShotType, z: number, y: number, moving = 0): Swing => ({
    ...stroke('topspin', 5, moving),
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
  const run = (body: Body, x: number, steps: number) => {
    for (let i = 0; i < steps; i++) body = moveBody(body, { x, z: 0 }, 1);
    return body;
  };
  const still: Body = { position: { x: -5, z: 12 }, velocity: { x: 0, z: 0 } };

  it('0.5秒で全速になり、0.5秒で止まる', () => {
    const running = run(still, 1, 61);
    expect(runRatio(running)).toBeCloseTo(1);
    expect(runRatio(run(running, 0, 30))).toBeGreaterThan(0.4);
    expect(runRatio(run(running, 0, 61))).toBe(0);
  });

  it('コートの外周とネットを越えない', () => {
    expect(run(still, 1, 1000).position.x).toBe(7.5);
    let body = still;
    for (let i = 0; i < 1000; i++) body = moveBody(body, { x: 0, z: -1 }, 1);
    expect(body.position.z).toBe(0.7);
  });
});

import { describe, expect, it } from 'vitest';
import { aimShot, clampAim, depthOf, type AimPoint } from './aim';
import { simulateFlight, summarizeFlight } from './ball';
import { HALF_LENGTH } from './court';
import { SHOT_TYPES, type ShotType } from './shots';
import { groundDistance, length, type Vec3 } from './vec';

const BASELINE = (y: number): Vec3 => ({ x: 0, y, z: HALF_LENGTH });
const SERVE = (y: number): Vec3 => ({ x: 0.8, y, z: HALF_LENGTH });

type Case = { type: ShotType; from: Vec3; aim: AimPoint };
const CASES: Record<ShotType, Case> = {
  topspin: { type: 'topspin', from: BASELINE(1), aim: { x: 2, z: -9.5 } },
  slice: { type: 'slice', from: BASELINE(0.9), aim: { x: 2, z: -9.5 } },
  lob: { type: 'lob', from: BASELINE(0.9), aim: { x: 1.5, z: -9.8 } },
  drop: { type: 'drop', from: { x: 0, y: 0.9, z: 6 }, aim: { x: 1.5, z: -2.8 } },
  flatServe: { type: 'flatServe', from: SERVE(2.75), aim: { x: -2, z: -5.6 } },
  sliceServe: { type: 'sliceServe', from: SERVE(2.7), aim: { x: -2, z: -5.6 } },
  kickServe: { type: 'kickServe', from: SERVE(2.7), aim: { x: -2, z: -5.6 } },
};

function play({ type, from, aim }: Case, level: number) {
  const launch = aimShot(type, level, from, aim);
  const flight = simulateFlight(launch, 2);
  return { launch, flight, kmh: length(launch.velocity) * 3.6, ...summarizeFlight(flight) };
}

describe('設計書の試算との一致', () => {
  // [球種, レベル, 初速 km/h, 跳ねる高さ m, 2バウンド目までの距離 m]
  it.each<[ShotType, number, number, number, number]>([
    ['topspin', 1, 72, 2.29, 10.3],
    ['topspin', 10, 120, 1.16, 13],
    ['slice', 1, 65, 1.32, 5.22],
    ['slice', 5, 75, 0.75, 5.88],
    ['slice', 10, 88, 0.41, 6.36],
    ['lob', 10, 65, 3.33, 6.65],
    ['drop', 10, 37, 0.3, 1.29],
    ['flatServe', 1, 85, 1.25, 10.18],
    ['flatServe', 10, 185, 1.33, 20.01],
    ['sliceServe', 10, 165, 0.72, 13.22],
    ['kickServe', 10, 140, 1.83, 17.44],
  ])('%s Lv%i', (type, level, kmh, height, distance) => {
    const result = play(CASES[type], level);
    expect(Math.abs(result.kmh - kmh)).toBeLessThan(1);
    expect(Math.abs(result.bounceHeight / height - 1)).toBeLessThan(0.05);
    expect(Math.abs(result.bounceDistance / distance - 1)).toBeLessThan(0.05);
  });
});

describe('球種の違い', () => {
  it.each([1, 5, 10])('Lv%iのトップスピンはスライスより高く跳ねて伸びる', (level) => {
    const topspin = play(CASES.topspin, level);
    const slice = play(CASES.slice, level);
    expect(topspin.bounceHeight).toBeGreaterThan(slice.bounceHeight * 1.5);
    expect(topspin.bounceDistance).toBeGreaterThan(slice.bounceDistance * 1.5);
  });

  const straight = (type: ShotType, level: number, hold: number) =>
    play({ type, from: BASELINE(0.9), aim: { x: 0, z: -depthOf(type, hold) } }, level);

  it.each([1, 5, 10])('Lv%iのスライスはドロップの2倍以上伸びる', (level) => {
    for (const hold of [0, 1]) {
      const slice = straight('slice', level, hold);
      const drop = straight('drop', level, hold);
      expect(slice.bounceDistance, `長押し ${hold}`).toBeGreaterThan(drop.bounceDistance * 2);
    }
  });

  it.each([0, 1])('スライスはレベルが上がるほど低く伸びる (長押し %i)', (hold) => {
    for (let level = 2; level <= 10; level++) {
      const before = straight('slice', level - 1, hold);
      const after = straight('slice', level, hold);
      expect(after.bounceHeight, `Lv${level}`).toBeLessThan(before.bounceHeight);
      expect(after.bounceDistance, `Lv${level}`).toBeGreaterThan(before.bounceDistance);
    }
  });

  // 打点から着地点への直線に対し、2バウンド目が右なら正
  const drift = (type: ShotType) => {
    const [first, second] = play(CASES[type], 5).flight.bounces.map((b) => b.position);
    const { from } = CASES[type];
    const a = { x: first!.x - from.x, z: first!.z - from.z };
    const b = { x: second!.x - first!.x, z: second!.z - first!.z };
    return a.x * b.z - a.z * b.x;
  };

  it('スライスサーブは左、キックサーブは右へ跳ねる', () => {
    expect(drift('sliceServe')).toBeLessThan(0);
    expect(drift('kickServe')).toBeGreaterThan(0);
  });
});

describe('狙い', () => {
  it.each([...Object.values(CASES), { ...CASES.drop, from: BASELINE(0.9) }])('$type は狙える範囲のどこでもネットを越えて届く', ({ type, from }) => {
    for (const level of [1, 10]) {
      for (const x of [-9, 0, 9]) {
        for (const z of [0, -4, -8, -99]) {
          const aim = clampAim(type, from, { x, z });
          const flight = simulateFlight(aimShot(type, level, from, aim), 1);
          const landing = flight.bounces[0]!.position;
          const label = `Lv${level} (${aim.x}, ${aim.z})`;
          expect(groundDistance(landing, { ...aim, y: 0 }), label).toBeLessThan(0.1);
          expect(flight.netClearance, label).toBeGreaterThan(0);
        }
      }
    }
  });

  it.each<[ShotType, AimPoint]>([
    ['flatServe', { x: -4, z: -4 }],
    ['slice', { x: 2, z: -6 }],
  ])('%s は浅く狙ってもレベル順に球速が下がらない', (type, aim) => {
    let previous = 0;
    for (let level = 1; level <= 10; level++) {
      const { kmh } = play({ ...CASES[type], aim }, level);
      expect(kmh, `Lv${level}`).toBeGreaterThan(previous - 0.2);
      previous = kmh;
    }
  });

  it.each(SHOT_TYPES)('%s は長く押すほど深くなり、相手コートに収まる', (type) => {
    const depths = [0, 0.5, 1, 2].map((hold) => depthOf(type, hold));
    expect(depths[1]).toBeGreaterThan(depths[0]!);
    expect(depths[2]).toBeGreaterThan(depths[1]!);
    expect(depths[3]).toBe(depths[2]);
    for (const depth of depths) {
      const aim = { x: 0, z: -depth };
      expect(clampAim(type, BASELINE(1), aim).z).toBe(aim.z);
    }
  });

  it('不正なレベルでも計算が終わる', () => {
    expect(() => aimShot('topspin', NaN, BASELINE(1), { x: 0, z: -9 })).not.toThrow();
  });

  it('奥側からも同じように打てる', () => {
    const near = play(CASES.kickServe, 5).flight.bounces[1]!.position;
    const mirrored = play(
      { type: 'kickServe', from: { x: -0.8, y: 2.7, z: -HALF_LENGTH }, aim: { x: 2, z: 5.6 } },
      5,
    ).flight.bounces[1]!.position;
    expect(mirrored.x).toBeCloseTo(-near.x, 3);
    expect(mirrored.z).toBeCloseTo(-near.z, 3);
  });
});

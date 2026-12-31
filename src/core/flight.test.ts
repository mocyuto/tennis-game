import { describe, expect, it } from 'vitest';
import { aimShot, clampAim, courseOf, depthOf, type AimPoint } from './aim';
import { STEPS_PER_SECOND, simulateFlight, summarizeFlight } from './ball';
import { HALF_LENGTH, SINGLES_HALF_WIDTH } from './court';
import { SHOT_TYPES, type ShotType } from './shots';
import { MAX_STAGE } from './skills';
import { SURFACES, type Surface } from './surface';
import { groundDistance, length, type Vec3 } from './vec';

const BASELINE = (y: number): Vec3 => ({ x: 0, y, z: HALF_LENGTH });
const SERVE = (y: number): Vec3 => ({ x: 0.8, y, z: HALF_LENGTH });

type Case = { type: ShotType; from: Vec3; aim: AimPoint };
const CASES: Record<ShotType, Case> = {
  topspin: { type: 'topspin', from: BASELINE(1), aim: { x: 2, z: -9.5 } },
  slice: { type: 'slice', from: BASELINE(0.9), aim: { x: 2, z: -9.5 } },
  lob: { type: 'lob', from: BASELINE(0.9), aim: { x: 1.5, z: -9.8 } },
  drop: { type: 'drop', from: { x: 0, y: 0.9, z: 6 }, aim: { x: 1.5, z: -2.8 } },
  flat: { type: 'flat', from: BASELINE(1.5), aim: { x: 2, z: -9.5 } },
  flatServe: { type: 'flatServe', from: SERVE(2.75), aim: { x: -2, z: -5.6 } },
  sliceServe: { type: 'sliceServe', from: SERVE(2.7), aim: { x: -2, z: -5.6 } },
  kickServe: { type: 'kickServe', from: SERVE(2.7), aim: { x: -2, z: -5.6 } },
};

function play({ type, from, aim }: Case, power: number, surface: Surface = 'hard') {
  const launch = aimShot(type, power, from, aim);
  const flight = simulateFlight(launch, 2, surface);
  return { launch, flight, kmh: length(launch.velocity) * 3.6, ...summarizeFlight(flight) };
}

describe('設計書の試算との一致', () => {
  // [球種, 球威の段階, 初速 km/h, 跳ねる高さ m, 2バウンド目までの距離 m]
  it.each<[ShotType, number, number, number, number]>([
    ['topspin', 0, 83, 1.88, 11.4],
    ['topspin', 2, 105, 1.41, 12.6],
    ['topspin', 5, 138, 1.12, 14.3],
    ['slice', 0, 70, 1.06, 5.2],
    ['slice', 2, 79, 0.67, 5.8],
    ['slice', 5, 92, 0.37, 6.4],
    ['lob', 5, 65, 3.33, 6.65],
    ['drop', 5, 37, 0.3, 1.29],
    ['flat', 0, 98, 1.03, 8.9],
    ['flat', 2, 123, 0.84, 10.1],
    ['flat', 5, 161, 0.71, 11.8],
    ['flatServe', 0, 85, 1.25, 10.18],
    // ネットを越えるため、設定の200 km/hから少し落ちた初速
    ['flatServe', 5, 198, 1.38, 21.66],
    ['sliceServe', 5, 165, 0.72, 13.22],
    ['kickServe', 5, 140, 1.83, 17.44],
  ])('%s 球威%i', (type, power, kmh, height, distance) => {
    const result = play(CASES[type], power);
    expect(Math.abs(result.kmh - kmh)).toBeLessThan(1);
    expect(Math.abs(result.bounceHeight / height - 1)).toBeLessThan(0.05);
    expect(Math.abs(result.bounceDistance / distance - 1)).toBeLessThan(0.05);
  });
});

describe('コートの違い', () => {
  // [コート, 球種, 跳ねる高さ m, 2バウンド目までの距離 m]。球威は2段階
  it.each<[Surface, ShotType, number, number]>([
    ['clay', 'topspin', 1.66, 11.9],
    ['clay', 'slice', 0.76, 5.2],
    ['clay', 'flat', 0.97, 9.3],
    ['clay', 'flatServe', 1.33, 13.4],
    ['grass', 'topspin', 1.18, 12.6],
    ['grass', 'slice', 0.58, 5.9],
    ['grass', 'flat', 0.71, 10.1],
    ['grass', 'flatServe', 0.96, 14.4],
  ])('%s の %s は設計書の試算と一致する', (surface, type, height, distance) => {
    const result = play(CASES[type], 2, surface);
    expect(Math.abs(result.bounceHeight / height - 1)).toBeLessThan(0.05);
    expect(Math.abs(result.bounceDistance / distance - 1)).toBeLessThan(0.05);
  });

  it.each(SHOT_TYPES)('%s は、クレーで高く遅く、グラスで低く速く弾み、落ちる場所は同じ', (type) => {
    const [hard, clay, grass] = SURFACES.map((surface) => {
      const { flight, bounceHeight } = play(CASES[type], 2, surface);
      const [first, second] = flight.bounces;
      const seconds = (second!.step - first!.step) / STEPS_PER_SECOND;
      const speed = groundDistance(first!.position, second!.position) / seconds;
      return { landing: first!.position, bounceHeight, speed };
    });
    expect([clay!.landing, grass!.landing]).toEqual([hard!.landing, hard!.landing]);
    expect(clay!.bounceHeight).toBeGreaterThan(hard!.bounceHeight * 1.05);
    expect(grass!.bounceHeight).toBeLessThan(hard!.bounceHeight * 0.95);
    expect(clay!.speed).toBeLessThan(hard!.speed * 0.95);
    expect(grass!.speed).toBeGreaterThan(hard!.speed * 1.05);
  });
});

describe('球種の違い', () => {
  it.each([0, 2, 5])('球威%iのトップスピンはスライスより高く跳ねて伸びる', (power) => {
    const topspin = play(CASES.topspin, power);
    const slice = play(CASES.slice, power);
    expect(topspin.bounceHeight).toBeGreaterThan(slice.bounceHeight * 1.4);
    expect(topspin.bounceDistance).toBeGreaterThan(slice.bounceDistance * 1.5);
  });

  it.each([0, 2, 5])('球威%iのフラットは、同じ打点のトップスピンより速く、低く飛んで早く落ちる', (power) => {
    const flat = play(CASES.flat, power);
    const topspin = play({ ...CASES.flat, type: 'topspin' }, power);
    expect(flat.kmh).toBeGreaterThan(topspin.kmh * 1.1);
    expect(flat.flight.netClearance).toBeLessThan(topspin.flight.netClearance!);
    expect(flat.flight.bounces[0]!.step).toBeLessThan(topspin.flight.bounces[0]!.step * 0.95);
    expect(flat.bounceHeight).toBeLessThan(topspin.bounceHeight);
  });

  const straight = (type: ShotType, power: number, hold: number) =>
    play({ type, from: BASELINE(0.9), aim: { x: 0, z: -depthOf(type, hold) } }, power);

  it.each([0, 2, 5])('球威%iのスライスはドロップの2倍以上伸びる', (power) => {
    for (const hold of [0, 1]) {
      const slice = straight('slice', power, hold);
      const drop = straight('drop', power, hold);
      expect(slice.bounceDistance, `長押し ${hold}`).toBeGreaterThan(drop.bounceDistance * 2);
    }
  });

  it.each([0, 1])('スライスは球威が上がるほど低く伸びる (長押し %i)', (hold) => {
    for (let power = 1; power <= MAX_STAGE; power++) {
      const before = straight('slice', power - 1, hold);
      const after = straight('slice', power, hold);
      expect(after.bounceHeight, `球威${power}`).toBeLessThan(before.bounceHeight);
      expect(after.bounceDistance, `球威${power}`).toBeGreaterThan(before.bounceDistance);
    }
  });

  // 打点から着地点への直線に対し、2バウンド目が右なら正
  const drift = (type: ShotType) => {
    const [first, second] = play(CASES[type], 2).flight.bounces.map((b) => b.position);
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
    for (const power of [0, MAX_STAGE]) {
      for (const x of [-9, 0, 9]) {
        for (const z of [0, -4, -8, -99]) {
          const aim = clampAim(type, from, { x, z });
          const flight = simulateFlight(aimShot(type, power, from, aim), 1, 'hard');
          const landing = flight.bounces[0]!.position;
          const label = `球威${power} (${aim.x}, ${aim.z})`;
          expect(groundDistance(landing, { ...aim, y: 0 }), label).toBeLessThan(0.1);
          expect(flight.netClearance, label).toBeGreaterThan(0);
        }
      }
    }
  });

  it.each<[ShotType, AimPoint]>([
    ['flatServe', { x: -4, z: -4 }],
    ['slice', { x: 2, z: -6 }],
  ])('%s は浅く狙っても球威の段階順に球速が下がらない', (type, aim) => {
    let previous = 0;
    for (let power = 0; power <= MAX_STAGE; power++) {
      const { kmh } = play({ ...CASES[type], aim }, power);
      expect(kmh, `球威${power}`).toBeGreaterThan(previous - 0.2);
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

  it('不正な段階でも計算が終わる', () => {
    expect(() => aimShot('topspin', NaN, BASELINE(1), { x: 0, z: -9 })).not.toThrow();
  });

  it('奥側からも同じように打てる', () => {
    const near = play(CASES.kickServe, 2).flight.bounces[1]!.position;
    const mirrored = play(
      { type: 'kickServe', from: { x: -0.8, y: 2.7, z: -HALF_LENGTH }, aim: { x: 2, z: 5.6 } },
      2,
    ).flight.bounces[1]!.position;
    expect(mirrored.x).toBeCloseTo(-near.x, 3);
    expect(mirrored.z).toBeCloseTo(-near.z, 3);
  });
});

describe('左右の割合によるコース', () => {
  const W = SINGLES_HALF_WIDTH;

  it.each<[string, ShotType, number, number[]]>([
    ['ストロークはコートの幅全体', 'topspin', 3, [-W, 0, W]],
    ['右からのサーブは左のサービスボックス', 'flatServe', 1, [-W, -W / 2, 0]],
    ['左からのサーブは右のサービスボックス', 'flatServe', -1, [0, W / 2, W]],
  ])('%s', (_, type, x, expected) => {
    [-1, 0, 1].forEach((shift, i) => {
      expect(courseOf(type, { x, z: HALF_LENGTH }, shift)).toBeCloseTo(expected[i]!);
    });
  });

  it('割合が範囲を超えても、コートの端まで', () => {
    expect(courseOf('topspin', BASELINE(1), 5)).toBeCloseTo(W);
    expect(courseOf('topspin', BASELINE(1), -5)).toBeCloseTo(-W);
  });
});

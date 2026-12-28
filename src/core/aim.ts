import { findLanding, spinVector, type Launch } from './ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import type { Point } from './player';
import { SHOTS, type ShotType } from './shots';
import { atStage } from './skills';
import { groundDistance, type Vec3 } from './vec';

export type AimPoint = { x: number; z: number };

const MIN_NET_CLEARANCE = 0.15;
const REACH_TOLERANCE = 0.3;
const SLOWDOWN = 0.94;
const MIN_SPEED = 3;
const MAX_SPEED = 45;
const MIN_ANGLE = -20;
const MAX_ANGLE = 40;
const ANGLE_STEP = 2;
const MAX_LOFT = 80;

const STROKE_DEPTHS = [6.5, 10.3] as const;
const SERVE_DEPTHS = [4.5, 6] as const;
const DEPTHS: Partial<Record<ShotType, readonly [number, number]>> = {
  lob: [7.5, 10.3],
  drop: [2.5, 4.5],
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const toRad = (deg: number) => (deg * Math.PI) / 180;

// 狙える左右の範囲。サーブは対角のサービスボックス内
function courseRange(type: ShotType, from: Point): [number, number] {
  const { serve } = SHOTS[type];
  return [
    serve && from.x < 0 ? 0 : -SINGLES_HALF_WIDTH,
    serve && from.x >= 0 ? 0 : SINGLES_HALF_WIDTH,
  ];
}

// 相手コート内への補正
export function clampAim(type: ShotType, from: Vec3, aim: AimPoint): AimPoint {
  const side = from.z >= 0 ? -1 : 1;
  const minDepth = type === 'drop' ? 1.5 : 3;
  const depth = clamp(aim.z * side, minDepth, SHOTS[type].serve ? SERVICE_LINE : HALF_LENGTH);
  return { x: clamp(aim.x, ...courseRange(type, from)), z: depth * side };
}

// 左右の割合 (-1〜1) に応じた狙いのx座標。0で狙える範囲の中央
export function courseOf(type: ShotType, from: Point, shift: number): number {
  const [min, max] = courseRange(type, from);
  return min + ((max - min) * (clamp(shift, -1, 1) + 1)) / 2;
}

// 長押しの割合 (0〜1) に応じた狙いの深さ。ネットからの距離 (m)
export function depthOf(type: ShotType, hold: number): number {
  const [shallow, deep] = DEPTHS[type] ?? (SHOTS[type].serve ? SERVE_DEPTHS : STROKE_DEPTHS);
  return shallow + (deep - shallow) * clamp(hold, 0, 1);
}

// 初速と回転の倍率。ボレーや走りながらの打球で使用
export type Power = { speed: number; spin: number };
const FULL_POWER: Power = { speed: 1, spin: 1 };

export function launchOf(
  type: ShotType,
  // 打球に使う球威の段階
  stage: number,
  position: Vec3,
  speed: number,
  angle: number,
  turn: number,
  spinScale: number,
): Launch {
  const flat = speed * Math.cos(angle);
  const velocity = {
    x: flat * Math.sin(turn),
    y: speed * Math.sin(angle),
    z: flat * Math.cos(turn),
  };
  return { type, power: stage, position, velocity, spin: spinVector(type, velocity, spinScale) };
}

// 狙った場所に落ちる打ち出しの計算
export function aimShot(
  type: ShotType,
  // 打球に使う球威の段階
  stage: number,
  position: Vec3,
  aim: AimPoint,
  power = FULL_POWER,
): Launch {
  const { launch } = SHOTS[type];
  const target = { x: aim.x, y: 0, z: aim.z };
  const distance = groundDistance(position, target);
  const direction = Math.atan2(target.x - position.x, target.z - position.z);

  const solve = (build: (value: number, turn: number) => Launch, min: number, max: number) => {
    let turn = direction;
    for (let i = 0; ; i++) {
      let lo = min;
      let hi = max;
      for (let j = 0; j < 22; j++) {
        const mid = (lo + hi) / 2;
        if (groundDistance(position, findLanding(build(mid, turn)).position) < distance) lo = mid;
        else hi = mid;
      }
      const result = build((lo + hi) / 2, turn);
      const { position: landing, netClearance } = findLanding(result);
      const dx = landing.x - position.x;
      const dz = landing.z - position.z;
      // 横に曲がる分の向きの補正
      const drift = Math.sin(direction - Math.atan2(dx, dz));
      if (Math.abs(drift) < 1e-4 || i === 3) {
        return {
          launch: result,
          clears: netClearance !== null && netClearance >= MIN_NET_CLEARANCE,
          reaches: Math.hypot(dx, dz) > distance - REACH_TOLERANCE,
        };
      }
      turn += drift;
    }
  };

  // ネットを越えるまで打ち出し角度を上げ、初速で距離を調整
  const solveByLoft = (startDeg: number): Launch => {
    for (let deg = startDeg; ; deg += ANGLE_STEP) {
      const result = solve(
        (speed, turn) => launchOf(type, stage, position, speed, toRad(deg), turn, power.spin),
        MIN_SPEED,
        MAX_SPEED,
      );
      if (result.clears || deg + ANGLE_STEP > MAX_LOFT) return result.launch;
    }
  };
  if ('angleDeg' in launch) return solveByLoft(launch.angleDeg);

  const solveAt = (speed: number) =>
    solve(
      (angle, turn) => launchOf(type, stage, position, speed, angle, turn, power.spin),
      toRad(MIN_ANGLE),
      toRad(MAX_ANGLE),
    );
  const fullSpeed = (atStage(launch.speedKmh, stage) / 3.6) * power.speed;
  let speed = fullSpeed;
  let best = solveAt(speed);
  // ネットを越えるまで初速を落とす
  while (!best.clears && best.reaches && speed * SLOWDOWN >= MIN_SPEED) {
    speed *= SLOWDOWN;
    best = solveAt(speed);
  }
  // ネット際の低い打点では、初速を落としても越えられない
  if (!best.clears) return solveByLoft(MAX_ANGLE);
  if (speed === fullSpeed) return best.launch;

  // ネットを越えられる上限の初速の探索。段階間の球速の逆転防止
  let tooFast = speed / SLOWDOWN;
  for (let i = 0; i < 6; i++) {
    const mid = (speed + tooFast) / 2;
    const candidate = solveAt(mid);
    if (candidate.clears) {
      speed = mid;
      best = candidate;
    } else {
      tooFast = mid;
    }
  }
  return best.launch;
}

import { netHeightAt } from './court';
import { SHOTS, type ShotType } from './shots';
import { atStage } from './skills';
import { SURFACE_BOUNCE, type Surface } from './surface';
import { add, cross, groundDistance, length, lerp, scale, type Vec3 } from './vec';

export const STEPS_PER_SECOND = 120;
export const BALL_RADIUS = 0.0335;

const DT = 1 / STEPS_PER_SECOND;
const GRAVITY = 9.81;
const MASS = 0.0577;
const AIR_DENSITY = 1.2;
const DRAG = 0.55;
// 0.5 * 空気密度 * 断面積 / 質量
const AIR_FACTOR = (0.5 * AIR_DENSITY * Math.PI * BALL_RADIUS ** 2) / MASS;
const SPIN_KEPT_AFTER_BOUNCE = 0.5;

export type Ball = {
  type: ShotType;
  // 打球に使った球威の段階。ストロークではフォアハンドかバックハンドの段階
  power: number;
  position: Vec3;
  velocity: Vec3;
  // 回転軸の向きと速さ (rad/s)
  spin: Vec3;
  bounces: number;
};

export type Launch = Pick<Ball, 'type' | 'power' | 'position' | 'velocity' | 'spin'>;

export type Flight = {
  // 1ステップごとの位置。先頭が打点
  points: Vec3[];
  bounces: { step: number; position: Vec3 }[];
  // ネット上端との隙間。ネットを通過しない場合はnull
  netClearance: number | null;
};

const UP: Vec3 = { x: 0, y: 1, z: 0 };

const heading = (v: Vec3): Vec3 => {
  const h = Math.hypot(v.x, v.z);
  return h === 0 ? { x: 0, y: 0, z: 0 } : { x: v.x / h, y: 0, z: v.z / h };
};

export function spinVector(type: ShotType, velocity: Vec3, spinScale = 1): Vec3 {
  const { topRpm, sideRpm } = SHOTS[type];
  const rpm = ((2 * Math.PI) / 60) * spinScale;
  return add(scale(cross(UP, heading(velocity)), topRpm * rpm), scale(UP, sideRpm * rpm));
}

function acceleration(velocity: Vec3, spin: Vec3): Vec3 {
  const speed = length(velocity);
  const drag = scale(velocity, -AIR_FACTOR * DRAG * speed);
  const gravity = { x: 0, y: -GRAVITY, z: 0 };
  const spinSpeed = length(spin);
  if (speed === 0 || spinSpeed === 0) return add(gravity, drag);

  const lift = 1 / (2 + speed / (BALL_RADIUS * spinSpeed));
  const direction = scale(cross(spin, velocity), 1 / (spinSpeed * speed));
  return add(add(gravity, drag), scale(direction, AIR_FACTOR * lift * speed ** 2));
}

function bounce(ball: Ball, position: Vec3, surface: Surface): Ball {
  const { vertical, forward, sideways } = SHOTS[ball.type].bounce;
  const up = atStage(vertical, ball.power) * SURFACE_BOUNCE[surface].vertical;
  const ahead = atStage(forward, ball.power) * SURFACE_BOUNCE[surface].forward;
  const v = ball.velocity;
  // 横への跳ねは最初のバウンドのみ
  const side = scale(cross(heading(v), UP), ball.bounces === 0 ? sideways : 0);
  return {
    ...ball,
    position,
    velocity: add({ x: v.x * ahead, y: -v.y * up, z: v.z * ahead }, side),
    spin: scale({ ...ball.spin, y: 0 }, SPIN_KEPT_AFTER_BOUNCE),
    bounces: ball.bounces + 1,
  };
}

export function stepBall(ball: Ball, surface: Surface): Ball {
  const velocity = add(ball.velocity, scale(acceleration(ball.velocity, ball.spin), DT));
  const position = add(ball.position, scale(velocity, DT));
  const moved = { ...ball, position, velocity };
  if (position.y > BALL_RADIUS || velocity.y >= 0) return moved;

  // 接地点の補間
  const fall = ball.position.y - position.y;
  const t = fall === 0 ? 1 : Math.max(0, (ball.position.y - BALL_RADIUS) / fall);
  return bounce(moved, { ...lerp(ball.position, position, t), y: BALL_RADIUS }, surface);
}

// ネットの面を通過した瞬間の位置と、ネット上端との隙間。通過していなければnull
export function crossNet(from: Vec3, to: Vec3): { position: Vec3; clearance: number } | null {
  if (from.z === to.z || from.z * to.z > 0) return null;
  const position = lerp(from, to, from.z / (from.z - to.z));
  return { position, clearance: position.y - BALL_RADIUS - netHeightAt(position.x) };
}

// 最初の着地点とネットの隙間だけの計算。どのコートでも同じ結果
export function findLanding(launch: Launch): { position: Vec3; netClearance: number | null } {
  let ball: Ball = { ...launch, bounces: 0 };
  let netClearance: number | null = null;
  while (ball.bounces === 0) {
    const next = stepBall(ball, 'hard');
    netClearance ??= crossNet(ball.position, next.position)?.clearance ?? null;
    ball = next;
  }
  return { position: ball.position, netClearance };
}

export function simulateFlight(launch: Launch, maxBounces: number, surface: Surface, maxSeconds = 10): Flight {
  let ball: Ball = { ...launch, bounces: 0 };
  const flight: Flight = { points: [ball.position], bounces: [], netClearance: null };

  for (let step = 1; step <= maxSeconds * STEPS_PER_SECOND; step++) {
    const from = ball.position;
    const next = stepBall(ball, surface);
    const to = next.position;
    flight.points.push(to);

    flight.netClearance ??= crossNet(from, to)?.clearance ?? null;
    if (next.bounces > ball.bounces) {
      flight.bounces.push({ step, position: to });
      if (next.bounces >= maxBounces) break;
    }
    ball = next;
  }
  return flight;
}

export function summarizeFlight(flight: Flight): { bounceHeight: number; bounceDistance: number } {
  const [first, second] = flight.bounces;
  if (!first || !second) return { bounceHeight: 0, bounceDistance: 0 };
  let bounceHeight = 0;
  for (const p of flight.points.slice(first.step, second.step + 1)) {
    bounceHeight = Math.max(bounceHeight, p.y);
  }
  return { bounceHeight, bounceDistance: groundDistance(first.position, second.position) };
}

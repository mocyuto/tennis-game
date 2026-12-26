import { STEPS_PER_SECOND } from './ball';
import { HALF_LENGTH } from './court';

export type Point = { x: number; z: number };
export type Body = { position: Point; velocity: Point };

export const MAX_RUN_SPEED = 6;
export const RUN_ACCELERATION = 12;
// ネットに触れない距離とコート周囲の余白
export const MIN_NET_DISTANCE = 0.7;
export const MAX_NET_DISTANCE = HALF_LENGTH + 6;
export const MAX_SIDE = 7.5;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// 入力方向への加速。入力がなければ減速
export function moveBody(body: Body, move: Point, end: 1 | -1): Body {
  const amount = Math.hypot(move.x, move.z);
  const k = MAX_RUN_SPEED / Math.max(1, amount);
  const dvx = move.x * k - body.velocity.x;
  const dvz = move.z * k - body.velocity.z;
  const change = Math.hypot(dvx, dvz);
  const step = Math.min(1, RUN_ACCELERATION / STEPS_PER_SECOND / (change || 1));
  const velocity = { x: body.velocity.x + dvx * step, z: body.velocity.z + dvz * step };

  const x = body.position.x + velocity.x / STEPS_PER_SECOND;
  const depth = (body.position.z + velocity.z / STEPS_PER_SECOND) * end;
  const position = {
    x: clamp(x, -MAX_SIDE, MAX_SIDE),
    z: clamp(depth, MIN_NET_DISTANCE, MAX_NET_DISTANCE) * end,
  };
  // 端に当たった向きの速度の打ち消し
  if (position.x !== x) velocity.x = 0;
  if (position.z !== depth * end) velocity.z = 0;
  return { position, velocity };
}

export const runRatio = ({ velocity }: Body): number =>
  Math.min(1, Math.hypot(velocity.x, velocity.z) / MAX_RUN_SPEED);

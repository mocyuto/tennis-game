import { STEPS_PER_SECOND } from './ball';
import { HALF_LENGTH } from './court';
import { atStage, type Skills } from './skills';

export type Point = { x: number; z: number };
export type Body = { position: Point; velocity: Point };

export type Runner = Body & { skills: Pick<Skills, 'speed' | 'stop'> };

// 段階0と最大での最高速度 (m/s)
const RUN_SPEED = [5.4, 6.4] as const;
// 全速から止まるまでの秒数。ストップがOFFとONのとき
const STOP_SECONDS = [0.2, 0.08] as const;
const START_SECONDS = 0.5;
// ネットに触れない距離とコート周囲の余白
export const MIN_NET_DISTANCE = 0.7;
export const MAX_NET_DISTANCE = HALF_LENGTH + 6;
export const MAX_SIDE = 7.5;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// 最高速度 (m/s) と、加速と減速の大きさ (m/s²)
export function runPower({ skills }: Runner): { speed: number; start: number; stop: number } {
  const speed = atStage(RUN_SPEED, skills.speed);
  return { speed, start: speed / START_SECONDS, stop: speed / STOP_SECONDS[skills.stop > 0 ? 1 : 0] };
}

// 入力方向への加速。入力がなければ減速
export function moveBody(body: Runner, move: Point, end: 1 | -1): Body {
  const { speed, start, stop } = runPower(body);
  const amount = Math.hypot(move.x, move.z);
  const k = speed / Math.max(1, amount);
  const dvx = move.x * k - body.velocity.x;
  const dvz = move.z * k - body.velocity.z;
  const change = Math.hypot(dvx, dvz);
  // 今の勢いを打ち消す向きなら減速
  const slowing = dvx * body.velocity.x + dvz * body.velocity.z < 0;
  const step = Math.min(1, (slowing ? stop : start) / STEPS_PER_SECOND / (change || 1));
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

export const runRatio = (runner: Runner): number =>
  Math.min(1, Math.hypot(runner.velocity.x, runner.velocity.z) / runPower(runner).speed);

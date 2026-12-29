import { STEPS_PER_SECOND } from './ball';
import { HALF_LENGTH } from './court';
import { atStage, type Skills } from './skills';

export type Point = { x: number; z: number };
export type Body = { position: Point; velocity: Point };

// 体力の残り。1で満タン、0で空
export type Runner = Body & { skills: Pick<Skills, 'speed' | 'stop' | 'stamina'>; stamina: number };

// 段階0と最大での最高速度 (m/s)
const RUN_SPEED = [5.4, 6.4] as const;
// 全速から止まるまでの秒数。ストップがOFFとONのとき
const STOP_SECONDS = [0.2, 0.08] as const;
const START_SECONDS = 0.5;
// 打つたびと、1 m走るたびに減る体力。段階0と最大での倍率
const HIT_COST = 0.045;
const RUN_COST = 0.012;
const STAMINA_COST = [1, 0.5] as const;
// ポイントが終わるたびに戻る体力
const POINT_REST = 0.3;
// 疲れ始める体力の残りと、空になったときに落ちる速さの割合
export const TIRED_BELOW = 0.5;
const TIRED_SLOWDOWN = 0.25;
// ネットに触れない距離とコート周囲の余白
export const MIN_NET_DISTANCE = 0.7;
export const MAX_NET_DISTANCE = HALF_LENGTH + 6;
export const MAX_SIDE = 7.5;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// 疲れの度合い (0〜1)。体力が半分を切ると増え始め、空で1
export const tiredness = ({ stamina }: Pick<Runner, 'stamina'>): number => clamp(1 - stamina / TIRED_BELOW, 0, 1);

// 打つか走った後の体力。effortは打った球種の倍率、distanceは走った距離 (m)
export function spendStamina({ stamina, skills }: Runner, { effort = 0, distance = 0 }): number {
  const cost = effort * HIT_COST + distance * RUN_COST;
  return Math.max(0, stamina - cost * atStage(STAMINA_COST, skills.stamina));
}

// ポイントが終わった後の体力。ゲームが終わると満タン
export const restStamina = ({ stamina }: Runner, gameWon: boolean): number =>
  gameWon ? 1 : Math.min(1, stamina + POINT_REST);

// 最高速度 (m/s) と、加速と減速の大きさ (m/s²)
export function runPower(runner: Runner): { speed: number; start: number; stop: number } {
  const { skills } = runner;
  const speed = atStage(RUN_SPEED, skills.speed) * (1 - TIRED_SLOWDOWN * tiredness(runner));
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

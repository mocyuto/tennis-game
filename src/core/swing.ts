import { aimShot, clampAim, launchOf, type AimPoint } from './aim';
import type { Launch } from './ball';
import { gaussian, type Rng } from './rng';
import { MAX_LEVEL, MIN_LEVEL, SHOTS, type ShotType } from './shots';
import { length, type Vec3 } from './vec';

const ERROR_SCALE_AT_MIN_LEVEL = 3;
const VOLLEY = { speed: 0.75, spin: 0.3, error: 1.6 };
const SECOND_SERVE = { speed: 0.8, error: 0.7 };

export type Swing = {
  type: ShotType;
  level: number;
  position: Vec3;
  aim: AimPoint;
  // 打つ瞬間の速さの割合。0で停止、1で全速
  moving: number;
  volley: boolean;
  secondServe: boolean;
};

const errorScale = (level: number) =>
  ERROR_SCALE_AT_MIN_LEVEL -
  ((ERROR_SCALE_AT_MIN_LEVEL - 1) * (level - MIN_LEVEL)) / (MAX_LEVEL - MIN_LEVEL);

// ばらつきのない打球
export function plan({ type, level, position, aim, moving, volley, secondServe }: Swing): Launch {
  const speed =
    (1 - SHOTS[type].moving.slowdown * moving) *
    (volley ? VOLLEY.speed : 1) *
    (secondServe ? SECOND_SERVE.speed : 1);
  return aimShot(type, level, position, clampAim(type, position, aim), {
    speed,
    spin: volley ? VOLLEY.spin : 1,
  });
}

// レベルと動きに応じたばらつきの適用
export function scatter(launch: Launch, swing: Swing, rng: Rng): Launch {
  const { error, moving } = SHOTS[swing.type];
  const scale =
    errorScale(swing.level) *
    (1 + moving.error * swing.moving) *
    (swing.secondServe ? SECOND_SERVE.error : 1);
  const degrees = (Math.PI / 180) * scale * (swing.volley ? VOLLEY.error : 1);

  const v = launch.velocity;
  const speed = length(v) * (1 + gaussian(rng) * error.speed * scale);
  const angle = Math.asin(v.y / length(v)) + gaussian(rng) * error.angleDeg * degrees;
  const turn = Math.atan2(v.x, v.z) + gaussian(rng) * error.turnDeg * degrees;
  const spinScale = swing.volley ? VOLLEY.spin : 1;
  return launchOf(swing.type, swing.level, launch.position, speed, angle, turn, spinScale);
}

export const hitBall = (swing: Swing, rng: Rng): Launch => scatter(plan(swing), swing, rng);

import { aimShot, clampAim, launchOf, type AimPoint } from './aim';
import type { Launch } from './ball';
import { gaussian, type Rng } from './rng';
import { SHOTS, type ShotType } from './shots';
import { atStage, type Skills } from './skills';
import { length, type Vec3 } from './vec';

// 段階0と最大でのばらつきの倍率。球威の側は、速い球ほど外れやすい分の打ち消し
const CONTROL_ERROR = [3, 2] as const;
const POWER_ERROR = [1, 0.5] as const;
const SHOT_ERROR = [1, 0.7] as const;
const VOLLEY = { speed: 0.75, spin: 0.3, error: 1.6 };
const SECOND_SERVE = { speed: 0.8, error: 0.7 };

export type Swing = {
  type: ShotType;
  skills: Pick<Skills, 'power' | 'control'>;
  // 練習で上がる球種の段階
  shotStage: number;
  position: Vec3;
  aim: AimPoint;
  // 打つ瞬間の速さの割合。0で停止、1で全速
  moving: number;
  volley: boolean;
  secondServe: boolean;
};

// ばらつきのない打球
export function plan({ type, skills, position, aim, moving, volley, secondServe }: Swing): Launch {
  const speed =
    (1 - SHOTS[type].moving.slowdown * moving) *
    (volley ? VOLLEY.speed : 1) *
    (secondServe ? SECOND_SERVE.speed : 1);
  return aimShot(type, skills.power, position, clampAim(type, position, aim), {
    speed,
    spin: volley ? VOLLEY.spin : 1,
  });
}

// 安定感、球種の段階、動きに応じたばらつきの適用
export function scatter(launch: Launch, swing: Swing, rng: Rng): Launch {
  const { launch: base, error, moving } = SHOTS[swing.type];
  const scale =
    atStage(CONTROL_ERROR, swing.skills.control) *
    atStage(SHOT_ERROR, swing.shotStage) *
    ('speedKmh' in base ? atStage(POWER_ERROR, swing.skills.power) : 1) *
    (1 + moving.error * swing.moving) *
    (swing.secondServe ? SECOND_SERVE.error : 1);
  const degrees = (Math.PI / 180) * scale * (swing.volley ? VOLLEY.error : 1);

  const v = launch.velocity;
  const speed = length(v) * (1 + gaussian(rng) * error.speed * scale);
  const angle = Math.asin(v.y / length(v)) + gaussian(rng) * error.angleDeg * degrees;
  const turn = Math.atan2(v.x, v.z) + gaussian(rng) * error.turnDeg * degrees;
  const spinScale = swing.volley ? VOLLEY.spin : 1;
  return launchOf(swing.type, swing.skills.power, launch.position, speed, angle, turn, spinScale);
}

export const hitBall = (swing: Swing, rng: Rng): Launch => scatter(plan(swing), swing, rng);

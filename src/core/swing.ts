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
const SECOND_SERVE = { speed: 0.8, error: 0.7 };
// 体力が空になったときに増えるばらつきの割合
const TIRED_ERROR = 0.8;

export type HitKind = 'stroke' | 'volley' | 'smash' | 'serve';

// 打ち方による、初速、回転、角度のばらつきの倍率
const KINDS: Record<HitKind, { speed: number; spin: number; error: number }> = {
  stroke: { speed: 1, spin: 1, error: 1 },
  volley: { speed: 0.75, spin: 0.3, error: 1.6 },
  smash: { speed: 1.2, spin: 1, error: 1.2 },
  serve: { speed: 1, spin: 1, error: 1 },
};

export type Swing = {
  type: ShotType;
  kind: HitKind;
  skills: Pick<Skills, 'power' | 'control'>;
  // 練習で上がる球種の段階
  shotStage: number;
  position: Vec3;
  aim: AimPoint;
  // 打つ瞬間の速さの割合。0で停止、1で全速
  moving: number;
  // 疲れの度合い (0〜1)
  tired: number;
  secondServe: boolean;
};

// ばらつきのない打球
export function plan({ type, kind, skills, position, aim, moving, secondServe }: Swing): Launch {
  const speed =
    (1 - SHOTS[type].moving.slowdown * moving) *
    KINDS[kind].speed *
    (secondServe ? SECOND_SERVE.speed : 1);
  return aimShot(type, skills.power, position, clampAim(type, position, aim), {
    speed,
    spin: KINDS[kind].spin,
  });
}

// 安定感、球種の段階、動き、疲れに応じたばらつきの適用
export function scatter(launch: Launch, swing: Swing, rng: Rng): Launch {
  const { launch: base, error, moving } = SHOTS[swing.type];
  const scale =
    atStage(CONTROL_ERROR, swing.skills.control) *
    atStage(SHOT_ERROR, swing.shotStage) *
    ('speedKmh' in base ? atStage(POWER_ERROR, swing.skills.power) : 1) *
    (1 + moving.error * swing.moving) *
    (1 + TIRED_ERROR * swing.tired) *
    (swing.secondServe ? SECOND_SERVE.error : 1);
  const degrees = (Math.PI / 180) * scale * KINDS[swing.kind].error;

  const v = launch.velocity;
  const speed = length(v) * (1 + gaussian(rng) * error.speed * scale);
  const angle = Math.asin(v.y / length(v)) + gaussian(rng) * error.angleDeg * degrees;
  const turn = Math.atan2(v.x, v.z) + gaussian(rng) * error.turnDeg * degrees;
  return launchOf(swing.type, swing.skills.power, launch.position, speed, angle, turn, KINDS[swing.kind].spin);
}

export const hitBall = (swing: Swing, rng: Rng): Launch => scatter(plan(swing), swing, rng);

import * as THREE from 'three';
import type { HitKind } from '../core/match';
import type { ShotType } from '../core/shots';
import { Body, HIP_HEIGHT, LEG_LENGTH, armOpen } from './body';
import type { Look } from './look';

// 体の向きを基準にした位置 (m)
export type Relative = { right: number; up: number; forward: number };

type Hit = { kind: HitKind; type: ShotType; at: Relative; age: number };

export type Motion = {
  // 体の向きを基準にした速度 (m/s)
  forward: number;
  right: number;
  // 目で追う球の位置
  ball: Relative | null;
  // 構え。1で右側、-1で左側に球が来る
  prepare: 1 | -1 | null;
  tossing: boolean;
  // 直近の打球。ageは打ってからの秒数
  hit: Hit | null;
  result: 'won' | 'lost' | null;
};

const CONTACT_SECONDS = 0.07;
const SWING_SECONDS = 0.5;
const { degToRad: deg, radToDeg, clamp } = THREE.MathUtils;

// 角度は度。腕のpitchは0で真下、90で前、180で真上。yawは正で左
type Pose = {
  twist: number;
  lean: number;
  crouch: number;
  hop: number;
  armYaw: number;
  armPitch: number;
  elbow: number;
  racket: number;
  // ラケット面の向き。0で腕の正面、90で横
  face: number;
  offYaw: number;
  offPitch: number;
  offElbow: number;
};

const READY: Pose = {
  twist: 0, lean: 12, crouch: 0.05, hop: 0,
  armYaw: -28, armPitch: 32, elbow: 62, racket: 30, face: 90,
  offYaw: 5, offPitch: 35, offElbow: 65,
};
const FOREHAND_BACK: Pose = {
  twist: -55, lean: 6, crouch: 0.07, hop: 0,
  armYaw: -75, armPitch: 72, elbow: 35, racket: 45, face: 90,
  offYaw: -45, offPitch: 85, offElbow: 15,
};
const BACKHAND_BACK: Pose = {
  twist: 60, lean: 8, crouch: 0.07, hop: 0,
  armYaw: 40, armPitch: 58, elbow: 40, racket: 40, face: 90,
  offYaw: 35, offPitch: 55, offElbow: 50,
};
const TOSS: Pose = {
  twist: -35, lean: -14, crouch: 0.08, hop: 0,
  armYaw: -65, armPitch: 118, elbow: 95, racket: 35, face: 0,
  offYaw: 10, offPitch: 172, offElbow: 0,
};
const SERVE_CONTACT: Pose = {
  twist: 12, lean: 10, crouch: -0.02, hop: 0.52,
  armYaw: -8, armPitch: 174, elbow: 0, racket: 0, face: 0,
  offYaw: 0, offPitch: 50, offElbow: 80,
};
const SERVE_FINISH: Pose = {
  twist: 50, lean: 34, crouch: 0.05, hop: 0,
  armYaw: 45, armPitch: 35, elbow: 15, racket: 0, face: 40,
  offYaw: 0, offPitch: 20, offElbow: 70,
};
const WON: Pose = {
  twist: 0, lean: -8, crouch: 0, hop: 0,
  armYaw: -65, armPitch: 118, elbow: 58, racket: 8, face: 0,
  offYaw: 70, offPitch: 66, offElbow: 118,
};
const LOST: Pose = {
  twist: 0, lean: 24, crouch: 0.03, hop: 0,
  armYaw: -5, armPitch: 2, elbow: 5, racket: 0, face: 90,
  offYaw: 5, offPitch: 0, offElbow: 5,
};

// 球のある方向へ腕を伸ばす打点の姿勢。近い球では肘を曲げてラケットの中心を合わせる
function contactPose({ right, up, forward }: Relative, body: Body): Pose {
  const side = right >= 0 ? 1 : -1;
  const [twist, lean] = [side * -12, 10];
  const crouch = up < 0.6 ? 0.12 : 0.03;
  const hop = up > 2.1 ? 0.16 : 0;
  const pose: Pose = {
    twist, lean, crouch, hop,
    armYaw: 0, armPitch: 60, elbow: 0, racket: 0,
    // 高い打点ほど正面に向ける面
    face: up > 1.6 ? 20 : 90,
    offYaw: side < 0 ? 40 : 0, offPitch: side < 0 ? 70 : 45, offElbow: side < 0 ? 15 : 70,
  };
  if (!body.arm) return pose;

  // 上体の向きから見た、肩から球への向き
  const { chest, shoulder, upper, lower } = body.arm;
  const torso = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(-lean), deg(twist), 0, 'YXZ'));
  const toBall = new THREE.Vector3(right, up - hop + body.drop(crouch), -forward)
    .sub(chest)
    .applyQuaternion(torso.invert())
    .sub(shoulder);
  const distance = toBall.length() || 1;
  const cos = (distance ** 2 - upper ** 2 - lower ** 2) / (2 * upper * lower);
  const elbow = Math.acos(clamp(cos, -0.5, 1));
  const lead = Math.atan2(lower * Math.sin(elbow), upper + lower * Math.cos(elbow));
  pose.elbow = radToDeg(elbow);
  // 脇の開きは腕の上げ方で変わるため、繰り返しで合わせる
  for (let i = 0; i < 3; i++) {
    const to = toBall.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), -armOpen(deg(pose.armPitch)));
    const yaw = radToDeg(Math.atan2(-to.x, Math.max(0.05, -to.z)));
    pose.armYaw = side * -clamp(side * -yaw, 0, 100);
    pose.armPitch = clamp(radToDeg(Math.acos(clamp(-to.y / distance, -1, 1)) - lead), -40, 172);
  }
  return pose;
}

// 球種ごとの振り抜き。sideは1でフォアハンド、-1でバックハンド
function finishPose({ type, kind, at }: Hit, body: Body): Pose {
  const side = at.right >= 0 ? 1 : -1;
  const base: Pose = { ...READY, lean: 8, crouch: 0.02, offYaw: 20 * side, offPitch: 45 };
  if (kind === 'volley') {
    return { ...base, twist: side * 6, armYaw: side * -25, armPitch: 85, elbow: 12, racket: 25 };
  }
  switch (type) {
    case 'slice':
      return {
        ...base,
        twist: side * 22, lean: 18, crouch: 0.09,
        armYaw: side * 5, armPitch: Math.min(62, contactPose(at, body).armPitch - 5), elbow: 5, racket: 20, face: 60,
      };
    case 'lob':
      return { ...base, twist: side * 15, lean: -4, armYaw: side * 5, armPitch: 160, elbow: 12, racket: 0 };
    case 'drop':
      return { ...base, twist: side * 5, crouch: 0.08, armYaw: side * -20, armPitch: 65, elbow: 25, racket: 45 };
    case 'flat':
      return { ...base, twist: side * 55, lean: 20, armYaw: side * 50, armPitch: 80, elbow: 35, racket: 15 };
    default:
      return { ...base, twist: side * 48, armYaw: side * 62, armPitch: 128, elbow: 75, racket: 10 };
  }
}

function poseFor({ prepare, tossing, hit, result }: Motion, body: Body): Pose {
  if (hit && hit.age < SWING_SECONDS) {
    const contact = hit.age < CONTACT_SECONDS;
    if (hit.kind === 'serve') return contact ? SERVE_CONTACT : SERVE_FINISH;
    return contact ? contactPose(hit.at, body) : finishPose(hit, body);
  }
  if (result) return result === 'won' ? WON : LOST;
  if (tossing) return TOSS;
  if (prepare) return prepare === 1 ? FOREHAND_BACK : BACKHAND_BACK;
  return READY;
}

// 見た目の組み合わせと動きを持つ、右利きの人物。-zが正面
export class Character {
  private readonly body = new Body();
  readonly object = this.body.object;
  private pose: Pose = { ...READY };
  private stride = 0;
  private time = Math.random() * 10;
  private heading = 0;
  private run = 0;
  private armSwing = 0;
  private cheering = 0;
  private cheerSize = 0;
  private gaze = { yaw: 0, pitch: 0 };

  setLook(look: Look): void {
    this.body.setLook(look);
  }

  get palm(): THREE.Vector3 | null {
    return this.body.palm;
  }

  update(current: Motion, seconds: number): void {
    this.time += seconds;
    const swinging = current.hit !== null && current.hit.age < SWING_SECONDS;
    // 喜びと落ち込みは振り終わってから
    const motion = swinging ? { ...current, result: null } : current;
    const size = motion.result === 'won' ? 1 : 0;
    this.cheerSize += (size - this.cheerSize) * (1 - Math.exp(-seconds * 12));
    this.cheering = this.cheerSize > 0.01 ? this.cheering + seconds : 0;
    const contact = swinging && motion.hit!.age < CONTACT_SECONDS;
    const target = poseFor(motion, this.body);
    const blend = 1 - Math.exp(-seconds * (contact ? 55 : swinging ? 17 : 11));
    for (const key of Object.keys(target) as (keyof Pose)[]) {
      this.pose[key] += (target[key] - this.pose[key]) * blend;
    }

    const speed = Math.hypot(motion.forward, motion.right);
    this.run += (Math.min(1, speed / 5) - this.run) * (1 - Math.exp(-seconds * 14));
    const { run } = this;
    this.stride += seconds * (4 + speed * 2.3) * Math.min(1, speed);
    this.moveUpperBody(motion, swinging, seconds);
    this.moveLegs(motion, run, seconds);
    this.lookAtBall(motion, seconds);

    const mood = swinging ? 'effort' : motion.result === 'won' ? 'happy' : motion.result === 'lost' ? 'sad' : 'normal';
    this.body.update(mood, seconds);
  }

  private moveUpperBody(motion: Motion, swinging: boolean, seconds: number): void {
    const { pose, body } = this;
    // 走るときの腕振り。構えと打球の間は止める
    const free = !swinging && !motion.prepare && !motion.tossing;
    this.armSwing += ((free ? this.run : 0) - this.armSwing) * (1 - Math.exp(-seconds * 14));
    const pump = Math.sin(this.stride) * 22 * this.armSwing;
    const open = 0.3 * this.armSwing;
    body.torso.rotation.set(
      deg(-pose.lean) - clamp(motion.forward, -4, 4) * 0.03,
      deg(pose.twist),
      -motion.right * 0.025,
    );
    body.racketArm.shoulder.rotation.set(deg(pose.armPitch - pump), deg(pose.armYaw), open);
    body.racketArm.elbow.rotation.x = deg(pose.elbow);
    body.wrist.rotation.x = deg(pose.racket);
    body.racket.rotation.y = deg(pose.face);
    body.offArm.shoulder.rotation.set(deg(pose.offPitch + pump), deg(pose.offYaw), -open);
    body.offArm.elbow.rotation.x = deg(pose.offElbow);
  }

  private moveLegs(motion: Motion, run: number, seconds: number): void {
    const { body, pose } = this;
    // 脚は進む方向へ向け、後ろへ下がるときは前を向いたまま逆に振る
    const backward = motion.forward < -0.5 ? -1 : 1;
    const heading = run > 0.05 ? Math.atan2(-motion.right * backward, Math.abs(motion.forward)) : 0;
    this.heading += (clamp(heading, -1.2, 1.2) * run - this.heading) * (1 - Math.exp(-seconds * 12));
    body.lower.rotation.y = this.heading + deg(pose.twist) * 0.25;

    const cheer = Math.abs(Math.sin(this.cheering * 7)) * 0.14 * this.cheerSize;
    // 待つ間の小刻みな弾みと、走るときの上下
    const idle = (1 - run) * (motion.result ? 0 : 0.012 * (1 + Math.sin(this.time * 9)));
    const bob = Math.abs(Math.cos(this.stride)) * 0.05 * run;
    const drop = clamp(pose.crouch + idle, 0, 0.16);
    body.pelvis.position.y = HIP_HEIGHT - drop + bob;
    this.object.position.y = pose.hop + cheer;

    const bend = Math.acos(clamp((LEG_LENGTH - drop) / LEG_LENGTH, 0, 1));
    body.legs.forEach(({ hip, knee, ankle }, i) => {
      const side = i === 0 ? 1 : -1;
      const phase = this.stride + i * Math.PI;
      const swing = Math.sin(phase) * 0.85 * run * backward;
      const lift = Math.max(0, Math.cos(phase)) * 1.25 * run;
      const spread = 0.13 * (1 - run);
      hip.rotation.set(bend + swing + lift * 0.35, 0, side * spread);
      knee.rotation.x = -2 * bend - lift;
      ankle.rotation.set(bend - swing * 0.4 + lift * 0.3, 0, -side * spread);
    });
  }

  private lookAtBall({ ball, result }: Motion, seconds: number): void {
    const follow = 1 - Math.exp(-seconds * 14);
    const flat = ball ? Math.hypot(ball.right, ball.forward) : 1;
    const { twist, lean } = this.pose;
    let yaw = ball && flat > 0.3 ? Math.atan2(-ball.right, ball.forward) : 0;
    let pitch = ball ? Math.atan2(ball.up - 1.2, Math.max(1, flat)) : 0;
    if (result) [yaw, pitch] = [0, result === 'lost' ? -0.8 : 0];
    this.gaze.yaw += (clamp(yaw, -1.2, 1.2) - this.gaze.yaw) * follow;
    this.gaze.pitch += (clamp(pitch, result ? -0.8 : -0.5, 0.7) - this.gaze.pitch) * follow;

    // 体のひねりと前傾の打ち消し
    this.body.head.rotation.set(
      this.gaze.pitch + deg(lean) * 0.9,
      this.gaze.yaw - deg(twist),
      0,
    );
  }
}

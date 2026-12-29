import * as THREE from 'three';
import { SMASH_HEIGHT } from '../core/match';
import type { ShotType } from '../core/shots';
import type { HitKind } from '../core/swing';
import { Body } from './body';
import type { Look } from './look';
import { Pose, sampleStroke, type LoopName, type Moves, type StrokeName } from './moves';

// 体の向きを基準にした位置 (m)
export type Relative = { right: number; up: number; forward: number };

export type Stroke = {
  kind: HitKind;
  type: ShotType;
  at: Relative;
  // 1でフォアハンド側、-1でバックハンド側
  side: 1 | -1;
  // 打点からの秒数。負は打つ前
  time: number;
  // 打つと決まらず、引いたまま待つ間
  waiting?: boolean;
};

export type Motion = {
  // 体の向きを基準にした速度 (m/s)
  forward: number;
  right: number;
  // 目で追う球の位置
  ball: Relative | null;
  // これから打つか、打ったばかりの球
  stroke: Stroke | null;
  // サーブの前の立ち姿
  serving: boolean;
  // 相手が打ってからの秒数
  split: number | null;
  result: 'won' | 'lost' | null;
};

// 振り抜いた姿勢を保つ秒数。サーブは着地まで
const FINISH_SECONDS = { stroke: 0.46, volley: 0.32, smash: 0.46, serve: 0.6 } satisfies Record<HitKind, number>;
// 走り出すときに振り抜きを切り上げる秒数
const CUT_SECONDS = 0.28;
const SPLIT_SECONDS = 0.5;
const WALK_FADE = 0.3;
// 予測が揺れても振り方を変えない高さの幅 (m)
const SMASH_MARGIN = 0.15;
const SERVE_START = -0.6;
const SMASH_START = -0.24;
// 体ごと球へ寄る距離と、跳ぶ高さの上限 (m)
const MAX_SHIFT = 0.6;
const MAX_JUMP = 0.5;
const MAX_TOUCH = 0.45;
// 動き1周で進む距離 (m)
const RUN_STRIDE = 2.3;
const SHUFFLE_STRIDE = 0.95;
const MAX_CADENCE = 3;

const { clamp, smoothstep, lerp, euclideanModulo } = THREE.MathUtils;
// 時刻0で1になり、前後で0へ下がる強さ
const near = (time: number, width: number) => Math.exp(-((time / width) ** 2));
const follow = (rate: number, seconds: number) => 1 - Math.exp(-seconds * rate);
const toVector = ({ right, up, forward }: Relative) => new THREE.Vector3(right, up, -forward);

function strokeName({ kind, type, side: facing }: Stroke): StrokeName {
  const side = facing > 0 ? 'forehand' : 'backhand';
  if (type === 'lob') return `${side}Lob`;
  if (kind === 'volley') return `${side}Volley`;
  return type === 'slice' || type === 'drop' ? `${side}Slice` : side;
}

type Action = {
  key: string;
  // 前の動きから移る秒数
  fade: number;
  pose: (target: Pose, moves: Moves, time: number) => Pose;
  time: number;
};

// 見た目の組み合わせと動きを持つ、右利きの人物。-zが正面
export class Character {
  private readonly body = new Body();
  readonly object = this.body.object;
  private readonly pose = new Pose();
  // 動きが切り替わったときの姿勢
  private readonly from = new Pose();
  private key: string | null = null;
  private played = 0;
  private changed = 0;
  private fromJump = 0;
  private time = Math.random() * 10;
  // 走り方ごとの割合
  private readonly gait: [LoopName, number][] = [['run', 0], ['back', 0], ['shuffleRight', 0], ['shuffleLeft', 0]]; // prettier-ignore
  private step = 0;
  private heading = 0;
  private run = 0;
  private readonly shift = new THREE.Vector3();
  private gaze = { yaw: 0, pitch: 0 };

  setLook(look: Look): void {
    this.body.setLook(look);
  }

  get palm(): THREE.Vector3 | null {
    return this.body.palm;
  }

  // 打つときに球へ寄った分を含む、体の真下の位置
  get ground(): THREE.Vector3 {
    return this.object.localToWorld(this.shift.clone().setY(0));
  }

  update(motion: Motion, seconds: number): void {
    const { moves } = this.body;
    if (!moves) return;
    this.time += seconds;
    const stroke = this.activeStroke(motion);
    const walk = this.walk(moves, motion, seconds);
    const action = this.choose(motion, stroke);
    const target = action ? action.pose(new Pose(), moves, action.time).blend(walk, this.run, 'legs') : walk;
    const key = action?.key ?? 'walk';
    // 同じ振りが続くときは、時刻が戻ったところで次の振りに移る
    const time = action?.time ?? 0;
    if (key !== this.key || time < this.played - 0.1) {
      this.from.copy(this.key === null ? target : this.pose);
      this.fromJump = this.shift.y;
      this.key = key;
      this.changed = this.time;
    }
    this.played = time;
    const mixed = smoothstep(this.time - this.changed, 0, action?.fade ?? WALK_FADE);
    this.pose.copy(this.from).blend(target, mixed);
    const touch = this.approach(moves, stroke, action, mixed, seconds);
    this.lookAtBall(motion, seconds);

    const swinging = stroke !== null && stroke.time > -0.1;
    const { result } = motion;
    const mood = swinging ? 'effort' : result === 'won' ? 'happy' : result === 'lost' ? 'sad' : 'normal';
    this.body.update({ pose: this.pose, gaze: this.gaze, shift: this.shift, touch }, mood, seconds);
  }

  // 振り終わったか、走り出した後はnull
  private activeStroke({ stroke, forward, right }: Motion): Stroke | null {
    if (!stroke) return null;
    const running = Math.hypot(forward, right) > 2 && stroke.kind !== 'serve';
    return stroke.time < (running ? CUT_SECONDS : FINISH_SECONDS[stroke.kind]) ? stroke : null;
  }

  private choose({ serving, split, result, forward, right }: Motion, stroke: Stroke | null): Action | null {
    if (stroke) {
      const { kind, at, time } = stroke;
      // 待つ間は別の動きとし、振り出しで姿勢が飛ぶのを防止
      const suffix = stroke.waiting ? ':wait' : '';
      // 振り始めが遅れたときは、打点に間に合う速さで移る
      const fade = time < 0 ? clamp(-time * 0.8, 0.05, 0.24) : 0.05;
      if (kind === 'serve') return { key: 'serve', fade, time, pose: (p, m, t) => p.sample(m, 'serve', t) };
      if (at.up > SMASH_HEIGHT - (this.key?.startsWith('smash') ? SMASH_MARGIN : 0)) {
        return { key: `smash${suffix}`, fade, time: Math.max(time, SMASH_START), pose: (p, m, t) => p.sample(m, 'serve', t) };
      }
      const name = strokeName(stroke);
      return { key: name + suffix, fade, time, pose: (p, m, t) => sampleStroke(p, m, name, at.up, t) };
    }
    // 喜びと落ち込みは振り終わってから
    if (result) {
      const time = this.key === result ? this.time - this.changed : 0;
      return { key: result, fade: 0.3, time, pose: (p, m, t) => p.sample(m, result, t) };
    }
    if (serving) return { key: 'serve', fade: 0.3, time: SERVE_START, pose: (p, m, t) => p.sample(m, 'serve', t) };
    if (split !== null && split < SPLIT_SECONDS && Math.hypot(forward, right) < 1.5) {
      return { key: 'split', fade: 0.08, time: split, pose: (p, m, t) => p.sample(m, 'split', t) };
    }
    return null;
  }

  // 構えと足運び
  private walk(moves: Moves, { forward, right }: Motion, seconds: number): Pose {
    const speed = Math.hypot(forward, right);
    const angle = Math.atan2(right, forward);
    const backward = Math.abs(angle) > 2;
    // 遅い横移動は前を向いたままの送り足、速ければ体を向けて走る
    const side = Math.abs(Math.sin(angle)) * (1 - smoothstep(speed, 2.2, 4));
    const moving = smoothstep(speed, 0.2, 1.6);
    const goals: Partial<Record<LoopName, number>> = {
      [backward ? 'back' : 'run']: 1 - side,
      [right > 0 ? 'shuffleRight' : 'shuffleLeft']: side,
    };
    const blend = follow(14, seconds);
    for (const gait of this.gait) gait[1] += ((goals[gait[0]] ?? 0) * moving - gait[1]) * blend;
    this.run += (smoothstep(speed, 0.8, 3) - this.run) * blend;
    const turn = backward ? angle - Math.sign(angle) * Math.PI : angle;
    this.heading += (clamp(turn, -1.5, 1.5) * (1 - side) * moving - this.heading) * follow(12, seconds);
    this.step += seconds * Math.min(MAX_CADENCE, speed / lerp(RUN_STRIDE, SHUFFLE_STRIDE, side));
    this.step = euclideanModulo(this.step, 1);

    const pose = new Pose().sample(moves, 'ready', this.time);
    let total = Math.max(0.001, 1 - this.gait.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [name, weight] of this.gait) {
      if (weight < 0.001) continue;
      total += weight;
      pose.blend(new Pose().sample(moves, name, this.step), weight / total);
    }
    return pose.twist(-this.heading, -this.heading * 0.45);
  }

  // 打点に合わせて体を寄せる。戻り値は、残りを腕で合わせる量
  private approach(
    moves: Moves,
    stroke: Stroke | null,
    action: Action | null,
    mixed: number,
    seconds: number,
  ): THREE.Vector3 {
    const touch = new THREE.Vector3();
    const wanted = new THREE.Vector3();
    let jump = 0;
    if (stroke && action) {
      const { time } = stroke;
      const contact = this.body.racketCenter(action.pose(new Pose(), moves, 0).blend(this.pose, this.run, 'legs'));
      touch.copy(toVector(stroke.at)).sub(contact);
      jump = clamp(touch.y, 0, MAX_JUMP) * near(time, 0.17);
      wanted.set(touch.x, 0, touch.z).clampLength(0, MAX_SHIFT);
      wanted.multiplyScalar(time < 0 ? 1 - smoothstep(-time, 0.05, 0.45) : 1 - smoothstep(time, 0.15, 0.6));
    }
    this.shift.setY(0).lerp(wanted, follow(22, seconds)).setY(lerp(this.fromJump, jump, mixed));
    if (!stroke) return touch;
    return touch.sub(this.shift).clampLength(0, MAX_TOUCH).multiplyScalar(near(stroke.time, 0.08) * mixed);
  }

  private lookAtBall({ ball, result }: Motion, seconds: number): void {
    const amount = follow(14, seconds);
    const flat = ball ? Math.hypot(ball.right, ball.forward) : 1;
    let yaw = ball && flat > 0.3 ? Math.atan2(-ball.right, ball.forward) : 0;
    let pitch = ball ? Math.atan2(ball.up - 1.4, Math.max(1, flat)) : 0;
    if (result) [yaw, pitch] = [0, result === 'lost' ? -0.6 : 0.05];
    // 首が回る範囲
    const chest = this.pose.turn('upperChest', new THREE.Quaternion());
    const front = new THREE.Vector3(0, 0, -1).applyQuaternion(chest);
    const facing = Math.atan2(-front.x, -front.z);
    this.gaze.yaw += (clamp(yaw, facing - 1.25, facing + 1.25) - this.gaze.yaw) * amount;
    this.gaze.pitch += (clamp(pitch, -0.6, 0.7) - this.gaze.pitch) * amount;
  }
}

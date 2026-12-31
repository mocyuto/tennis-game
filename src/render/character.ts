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
  // 今の足元から見た打点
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

// 打ってから構えに戻るまでの秒数
const FINISH_SECONDS = { stroke: 0.75, volley: 0.6, smash: 0.7, serve: 0.96 } satisfies Record<HitKind, number>;
// 走り出すときに振り抜きを切り上げる秒数
const CUT_SECONDS = 0.4;
const SPLIT_SECONDS = 0.5;
const WALK_FADE = 0.3;
// 予測が揺れても振り方を変えない高さの幅 (m)
const SMASH_MARGIN = 0.15;
const SERVE_START = -1;
// 体ごと球へ寄る距離、跳ぶ高さ、腰を落とす深さの上限 (m)
const MAX_SHIFT = 0.6;
const MAX_JUMP = 0.5;
const MAX_SINK = 0.2;
const MAX_TOUCH = 0.45;
// 動き1周で進む距離 (m) と、1秒に繰り返す回数の上限
const STRIDE = { run: 2.3, back: 1.85, shuffleRight: 0.95, shuffleLeft: 0.95 };
const MAX_CADENCE = 3.2;
// 横への送り足から、体を向けた走りへ移る速さ (m/s)。打った直後は、前を向いたままの戻り
const TURN_PACE = [1.4, 2.8] as const;
const TURN_PACE_AFTER_HIT = [4.2, 6] as const;
// 足を地面に固定しない速さ (m/s)
const RUN_SPEED = 1.3;
// 引ききる時刻 (秒)
const DRAWN = -0.4;
// 走る体を横へ向ける角度と、1秒に向きを変える角度の上限 (ラジアン)
const MAX_HEADING = 2.1;
const TURN_SPEED = 8;
// 体を回さず、後ろ向きに下がる角度 (ラジアン)。2つ目は、振る前に胸を向ける側によらない真後ろの範囲
const BACKWARD = 2.4;
const STRAIGHT_BACK = 2.8;
// 走る脚から腰、腰から胸へのねじれの上限 (ラジアン)
const HIP_TWIST = 0.5;
const CHEST_TWIST = 0.8;
// 見た目の体を足元の位置へ戻す強さ (1/秒)。打った直後は、勢いが残る弱さ
const SETTLE = 10;
const SETTLE_AFTER_HIT = 4;
// 打つ瞬間に残す、走る速さの割合
const THROUGH = 0.5;
// 位置よりも速さを合わせる、打つ直前の秒数
const LAST_SECONDS = 0.08;
// 打点へ寄せるときの速さの上限 (m/s)
const TOP_SPEED = 6.5;
// 描画が遅くても体の位置が振動しない、1回に進める時間の上限 (秒)
const MAX_STEP = 0.05;
// 加速する向きへ体を傾ける角度。1 m/s²あたりと上限 (ラジアン)
const LEAN = 0.008;
const MAX_LEAN = 0.16;

const { clamp, smoothstep, lerp, euclideanModulo } = THREE.MathUtils;
// 時刻0で1になり、前後で0へ下がる強さ
const near = (time: number, width: number) => Math.exp(-((time / width) ** 2));
// 走る足を止め、振りの足で踏ん張る割合
const planted = (time: number) => smoothstep(time, -0.28, -0.1) * (1 - smoothstep(time, 0.1, 0.3));
const follow = (rate: number, seconds: number) => 1 - Math.exp(-seconds * rate);
const toVector = ({ right, up, forward }: Relative) => new THREE.Vector3(right, up, -forward);
// -πからπに収めた角度
const wrap = (angle: number) => euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI;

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
  // 動きが切り替わったときの、前の姿勢と次の姿勢
  private readonly from = new Pose();
  private readonly start = new Pose();
  private key: string | null = null;
  private played = 0;
  // 続いている振り
  private swing: Stroke | null = null;
  // 走り出して、振り終わりを切り上げたか
  private cut = false;
  private changed = 0;
  private fromJump = 0;
  private time = Math.random() * 10;
  // 走り方ごとの割合
  private readonly gait: [keyof typeof STRIDE, number][] = [['run', 0], ['back', 0], ['shuffleRight', 0], ['shuffleLeft', 0]]; // prettier-ignore
  private step = 0;
  private heading = 0;
  private run = 0;
  // 見た目の体の、足元の位置からのずれと、コートでの速度、傾き
  private readonly shift = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly lean = new THREE.Vector3();
  private gaze = { yaw: 0, pitch: 0 };

  setLook(look: Look): void {
    this.body.setLook(look);
  }

  get palm(): THREE.Vector3 | null {
    return this.body.palm;
  }

  // 腰の真下の位置
  get ground(): THREE.Vector3 {
    return this.object.localToWorld(this.pose.hipsAt(new THREE.Vector3()).add(this.shift).setY(0));
  }

  // 前の試合の動きの持ち越しを防止
  reset(): void {
    this.key = null;
    this.swing = null;
    this.heading = this.run = 0;
    for (const gait of this.gait) gait[1] = 0;
    for (const offset of [this.shift, this.velocity, this.lean]) offset.set(0, 0, 0);
    this.gaze = { yaw: 0, pitch: 0 };
  }

  update(motion: Motion, seconds: number): void {
    const { moves } = this.body;
    if (!moves) return;
    this.time += seconds;
    const stroke = this.activeStroke(motion, seconds);
    const action = this.choose(motion, stroke);
    const drawn = stroke && action && stroke.time < 0 ? action.pose(new Pose(), moves, DRAWN).yaw('upperChest') : 0;
    const walk = this.walk(moves, drawn, stroke, seconds);
    const key = action?.key ?? 'walk';
    const time = action?.time ?? 0;
    const target = (action ? this.overlay(action.pose(new Pose(), moves, time), walk, stroke) : walk).tilt(this.lean);
    // 同じ振りが続くときは、時刻が戻ったところで次の振りに移る
    if (key !== this.key || time < this.played - 0.1) {
      this.start.copy(target);
      this.from.copy(this.key === null ? target : this.pose);
      this.fromJump = this.shift.y;
      this.key = key;
      this.changed = this.time;
    }
    this.played = time;
    const mixed = smoothstep(this.time - this.changed, 0, action?.fade ?? WALK_FADE);
    this.pose.copy(target).follow(this.from, this.start, mixed);
    const contact = stroke && action && this.body.racketCenter(action.pose(new Pose(), moves, 0).tilt(this.lean));
    const touch = this.place(motion, stroke, contact, mixed, Math.min(seconds, MAX_STEP));
    this.lookAtBall(motion, seconds);

    const swinging = stroke !== null && stroke.time > -0.1;
    const { result } = motion;
    const mood = swinging ? 'effort' : result === 'won' ? 'happy' : result === 'lost' ? 'sad' : 'normal';
    const moved = new THREE.Vector3(motion.right, 0, -motion.forward).multiplyScalar(seconds);
    const running = this.velocity.length() > RUN_SPEED;
    const { pose, gaze, shift } = this;
    this.body.update({ pose, gaze, shift, touch, moved, running }, mood, seconds);
  }

  // 振り終わったか、走り出した後はnull
  private activeStroke({ stroke, forward, right }: Motion, seconds: number): Stroke | null {
    const { swing } = this;
    // 空振りでも、最後までの振り抜き
    if (!stroke && swing && !swing.waiting && swing.time > -0.1) stroke = { ...swing, time: swing.time + seconds };
    if (!stroke) return (this.swing = null);
    const running = Math.hypot(forward, right) > 2 && stroke.kind !== 'serve';
    this.cut = stroke.time > CUT_SECONDS && (this.cut || running);
    this.swing = !this.cut && stroke.time < FINISH_SECONDS[stroke.kind] ? stroke : null;
    return this.swing;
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
        return { key: `smash${suffix}`, fade, time, pose: (p, m, t) => p.sample(m, 'smash', t) };
      }
      const name = strokeName(stroke);
      return { key: name + suffix, fade, time, pose: (p, m, t) => sampleStroke(p, m, name, at.up, t) };
    }
    // 喜びと落ち込みは振り終わってから
    if (result) {
      const time = this.key === result ? this.time - this.changed : 0;
      return { key: result, fade: 0.5, time, pose: (p, m, t) => p.sample(m, result, t) };
    }
    // 通信の遅れで振り出しの途中から始まるときの、姿勢の飛びを防止する別の名前
    if (serving) return { key: 'serve:wait', fade: 0.3, time: SERVE_START, pose: (p, m, t) => p.sample(m, 'serve', t) };
    if (split !== null && split < SPLIT_SECONDS && Math.hypot(forward, right) < 1.5) {
      return { key: 'split', fade: 0.08, time: split, pose: (p, m, t) => p.sample(m, 'split', t) };
    }
    return null;
  }

  // 構えと足運び。drawnは、これから振るときに引ききる胸の向き
  private walk(moves: Moves, drawn: number, stroke: Stroke | null, seconds: number): Pose {
    const { x: right, z: back } = this.velocity;
    const speed = Math.hypot(right, back);
    // 振る前は、胸を向ける側へは走り、逆側へは後ろ向きのまま
    const course = Math.atan2(right, -back);
    const angle = wrap(course + drawn * 0.6);
    const backward = Math.abs(angle) > BACKWARD || Math.abs(course) > STRAIGHT_BACK;
    // 遅い横移動は前を向いたままの送り足、速ければ体を向けて走る
    const [slow, fast] = stroke && stroke.time > 0 && Math.abs(this.heading) < 0.5 ? TURN_PACE_AFTER_HIT : TURN_PACE;
    const side = Math.abs(right) / Math.max(speed, 0.01) * (1 - smoothstep(speed, slow, fast));
    const moving = smoothstep(speed, 0.2, 1);
    const goals: Partial<Record<LoopName, number>> = {
      // 遅いほど狭く、細かい歩幅
      [backward ? 'back' : 'run']: (1 - side) * clamp(0.4 + speed * 0.1, 0, 1),
      [right > 0 ? 'shuffleRight' : 'shuffleLeft']: side,
    };
    // 進む側の足からの踏み出し
    if (this.gait.every(([, weight]) => weight < 0.02)) this.step = right > 0 ? 0.5 : 0;
    const blend = follow(14, seconds);
    for (const gait of this.gait) gait[1] += ((goals[gait[0]] ?? 0) * moving - gait[1]) * blend;
    // 打つときの、足を止めた踏ん張り
    const free = stroke ? 1 - planted(stroke.time) : 1;
    this.run += (smoothstep(speed, 0.6, 2.4) * free - this.run) * blend;
    const turn = backward ? wrap(angle + Math.PI) : angle;
    const heading = clamp(turn - drawn * 0.6, -MAX_HEADING, MAX_HEADING) * (1 - side) * moving;
    const most = TURN_SPEED * seconds;
    this.heading += clamp((heading - this.heading) * follow(12, seconds), -most, most);
    const stride = this.gait.reduce((sum, [name, weight]) => sum + weight * STRIDE[name], 0);
    this.step = euclideanModulo(this.step + seconds * Math.min(MAX_CADENCE, speed / Math.max(stride, 0.3)), 1);

    const pose = new Pose().sample(moves, 'ready', this.time);
    let total = Math.max(0.001, 1 - this.gait.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [name, weight] of this.gait) {
      if (weight < 0.001) continue;
      total += weight;
      // 後ろへは逆回し。左への送り足は、走りと同じく左足から
      const step = name === 'back' ? -this.step : name === 'shuffleLeft' ? this.step + 0.5 : this.step;
      pose.blend(new Pose().sample(moves, name, step), weight / total);
    }
    return pose.twist(-this.heading, -this.heading * 0.6);
  }

  // 走る脚と、動きの上体の重ね合わせ。ねじれは腰と胸で分け合い、上限を超える分は胸の戻し
  private overlay(pose: Pose, walk: Pose, stroke: Stroke | null): Pose {
    // 打った後は、走る向きへの胸の早い戻り
    const most = CHEST_TWIST * (1 - 0.4 * smoothstep(stroke?.time ?? 0, 0.1, 0.35));
    // 差が半周を超えたときの、背中側への回転を防止
    const turn = pose.yaw('upperChest') - walk.yaw('hips');
    const hips = clamp(turn * 0.4, -HIP_TWIST, HIP_TWIST);
    const over = turn - hips - clamp(turn - hips, -most, most);
    return pose.blend(walk.twistHips(hips), this.run, 'legs').twist(0, -over * this.run);
  }

  // 見た目の体の位置。打つと決まったら打点へ寄りながらの減速、急に止まるときは勢いの残る流れ。
  // contactは打つ瞬間の面の中心。戻り値は、残りを腕で合わせる量
  private place(
    { forward, right }: Motion,
    stroke: Stroke | null,
    contact: THREE.Vector3 | null,
    mixed: number,
    seconds: number,
  ): THREE.Vector3 {
    const { shift, velocity } = this;
    const pace = new THREE.Vector3(right, 0, -forward);
    const touch = new THREE.Vector3();
    const settle = stroke && stroke.time >= 0 ? lerp(SETTLE_AFTER_HIT, SETTLE, smoothstep(stroke.time, 0, 0.6)) : SETTLE;
    const push = shift.clone().setY(0).multiplyScalar(-(settle ** 2));
    push.addScaledVector(velocity.clone().sub(pace), -2 * settle);
    let jump = 0;
    if (stroke && contact) {
      const { time } = stroke;
      touch.copy(toVector(stroke.at)).sub(contact);
      jump = clamp(touch.y, -MAX_SINK, MAX_JUMP) * near(time, 0.17);
      if (time < 0 && !stroke.waiting) push.lerp(this.steer(touch, pace, -time, seconds), 1 - smoothstep(-time, 0.35, 0.75));
    }
    if (seconds > 0) {
      const [before, last] = [shift.clone().setY(0), velocity.clone()];
      velocity.addScaledVector(push, seconds).clampLength(0, Math.max(TOP_SPEED, pace.length())).sub(pace);
      // 上限の距離へ近づくほど離れる速さを抑え、急な停止を防止
      const out = before.clone().normalize();
      velocity.addScaledVector(out, Math.min(0, (MAX_SHIFT - before.length()) * SETTLE - velocity.dot(out)));
      shift.setY(0).addScaledVector(velocity, seconds).clampLength(0, MAX_SHIFT);
      velocity.subVectors(shift, before).divideScalar(seconds).add(pace);
      const lean = last.subVectors(velocity, last).multiplyScalar(LEAN / seconds).clampLength(0, MAX_LEAN);
      this.lean.lerp(lean, follow(10, seconds));
    }
    shift.setY(lerp(this.fromJump, jump, mixed));
    if (!stroke) return touch;
    return touch.sub(shift).clampLength(0, MAX_TOUCH).multiplyScalar(near(stroke.time, 0.08) * mixed);
  }

  // left秒後に、打つ位置へ着くための加速度。wayは足元からそこまで
  private steer(way: THREE.Vector3, pace: THREE.Vector3, left: number, seconds: number): THREE.Vector3 {
    const least = Math.max(LAST_SECONDS, seconds * 3);
    if (left < least) {
      // そのまま進んだときのずれを直しながら、走る速さの半分へゆるやかに減速
      const miss = way.clone().sub(this.shift).setY(0).addScaledVector(this.velocity, -left).clampLength(0, MAX_SHIFT);
      return miss
        .multiplyScalar(2 / least ** 2)
        .addScaledVector(this.velocity, -1 / least)
        .addScaledVector(pace, THROUGH / least);
    }
    const goal = way.clone().setY(0);
    // 走る向きへ間に合う所までは足で進むとみなした、体を寄せる残り
    const speed = pace.length();
    const course = pace.clone().normalize();
    const ahead = clamp(goal.dot(course), 0, left * Math.min(speed + 6 * left, 6)) * smoothstep(speed, 0.2, 1.2);
    goal.addScaledVector(course, -ahead).clampLength(0, MAX_SHIFT).addScaledVector(course, ahead);
    return goal
      .sub(this.shift)
      .setY(0)
      .multiplyScalar(6 / left ** 2)
      .addScaledVector(this.velocity, -4 / left)
      .addScaledVector(pace, (-2 * THROUGH) / left);
  }

  private lookAtBall({ ball, result }: Motion, seconds: number): void {
    const amount = follow(14, seconds);
    const flat = ball ? Math.hypot(ball.right, ball.forward) : 1;
    let yaw = ball && flat > 0.3 ? Math.atan2(-ball.right, ball.forward) : 0;
    let pitch = ball ? Math.atan2(ball.up - 1.4, Math.max(1, flat)) : 0;
    if (result) [yaw, pitch] = [0, result === 'lost' ? -0.6 : 0.05];
    // 首が回る範囲
    const facing = this.pose.yaw('upperChest');
    this.gaze.yaw += (clamp(yaw, facing - 1.25, facing + 1.25) - this.gaze.yaw) * amount;
    this.gaze.pitch += (clamp(pitch, -0.6, 0.7) - this.gaze.pitch) * amount;
  }
}

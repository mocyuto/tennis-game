import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import file from './models/moves.json';
import { Pose, parseMoves, sampleStroke, type ClipName } from './moves';

const moves = parseMoves(file as unknown as Parameters<typeof parseMoves>[0]);
const names = Object.keys(moves.clips) as ClipName[];
const sample = (name: ClipName, time: number) => [...new Pose().sample(moves, name, time).values];
const distance = (a: number[], b: number[]) => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)));

describe('Blenderで作った動き', () => {
  it.each(names)('%s は、どの時刻でも数値がそろう', (name) => {
    const { start, frames } = moves.clips[name];
    for (let time = start - 0.1; time < start + frames / moves.fps + 0.1; time += 0.05) {
      const values = sample(name, time);
      expect(values.every(Number.isFinite)).toBe(true);
    }
  });

  it('繰り返す動きは、つなぎ目で飛ばない', () => {
    for (const name of names.filter((name) => moves.clips[name].loop)) {
      const { start, frames, data } = moves.clips[name];
      const size = data.length / frames;
      const [first, last] = [data.slice(0, size), data.slice(-size)];
      expect(distance([...first], [...last]) / 32767, name).toBeLessThan(0.01);
      expect(distance(sample(name, start), sample(name, start + (frames - 1) / moves.fps)), name).toBeLessThan(0.01);
    }
  });

  it.each(names)('%s は、手首が曲がりすぎない', (name) => {
    const { start, frames } = moves.clips[name];
    const pose = new Pose();
    for (let i = 0; i < frames; i++) {
      pose.sample(moves, name, start + i / moves.fps);
      for (const [joint, out] of [['rightHand', 1], ['leftHand', -1]] as const) {
        const forearm = new THREE.Vector3(out, 0, 0);
        const hand = forearm.clone().applyQuaternion(pose.turn(joint, new THREE.Quaternion()));
        expect(THREE.MathUtils.radToDeg(hand.angleTo(forearm)), `${joint} ${i}`).toBeLessThan(70);
      }
    }
  });

  it.each(names)('%s は、手の向きが1コマで裏返らない', (name) => {
    const { start, frames } = moves.clips[name];
    const pose = new Pose();
    for (const side of ['right', 'left'] as const) {
      const last = new THREE.Quaternion();
      for (let i = 0; i < frames; i++) {
        pose.sample(moves, name, start + i / moves.fps);
        const hand = new THREE.Quaternion();
        for (const joint of ['hips', 'upperChest', `${side}Shoulder`, `${side}UpperArm`, `${side}LowerArm`, `${side}Hand`] as const) {
          hand.multiply(pose.turn(joint, new THREE.Quaternion()));
        }
        if (i > 0) expect(THREE.MathUtils.radToDeg(hand.angleTo(last)), `${side} ${i}`).toBeLessThan(90);
        last.copy(hand);
      }
    }
  });

  it('左手の握りは、ラケットに添えている動きに合わせる', () => {
    const [ready, serve] = [new Pose().sample(moves, 'ready', 0), new Pose().sample(moves, 'serve', 0)];
    expect(serve.hold).toBeCloseTo(0);
    expect(serve.blend(ready, 0.1).grip[1]).toBeCloseTo(ready.grip[1]);
  });

  it('喜ぶ動きだけは、ラケットを左手で持つ', () => {
    expect(names.filter((name) => new Pose().sample(moves, name, 0).carry > 0)).toEqual(['won']);
    const half = new Pose().sample(moves, 'ready', 0).blend(new Pose().sample(moves, 'won', 0), 0.5);
    expect(half.carry).toBeCloseTo(0.5);
  });

  it('右向きから左向きへ混ぜる間に、腰と胸が逆回りにねじれない', () => {
    const [right, left] = [new Pose().sample(moves, 'ready', 0), new Pose().sample(moves, 'ready', 0)];
    right.twist(-1.5, -1.8);
    left.twist(1.5, 1.6);
    for (let amount = 0; amount <= 1; amount += 0.1) {
      const mixed = new Pose().copy(right).blend(left, amount);
      const twist = mixed.yaw('upperChest') - mixed.yaw('hips');
      expect(Math.abs(Math.atan2(Math.sin(twist), Math.cos(twist))), `${amount}`).toBeLessThan(0.4);
    }
  });

  it('腰だけを回しても、体を傾けても、脚の向きは変わらない', () => {
    const pose = new Pose().sample(moves, 'run', 0);
    const thigh = () => pose.turn('hips', new THREE.Quaternion()).multiply(pose.turn('leftUpperLeg', new THREE.Quaternion()));
    const [before, yaw] = [thigh(), pose.yaw('hips')];
    pose.twistHips(0.4);
    expect(pose.yaw('hips') - yaw).toBeCloseTo(0.4, 1);
    expect(thigh().angleTo(before)).toBeLessThan(0.01);

    // 右へ倒したときの、頭の側の右への動き
    const head = () => new THREE.Vector3(0, 1, 0).applyQuaternion(pose.turn('upperChest', new THREE.Quaternion())).x;
    const upright = head();
    pose.tilt(new THREE.Vector3(0.2, 0, 0));
    expect(head() - upright).toBeGreaterThan(0.1);
    expect(thigh().angleTo(before)).toBeLessThan(0.01);
  });

  it('前の動きから移る間も、脚の動きは縮まない', () => {
    const run = (time: number) => new Pose().sample(moves, 'run', time);
    const thigh = (pose: Pose) => pose.turn('leftUpperLeg', new THREE.Quaternion());
    const [from, start] = [new Pose().sample(moves, 'ready', 0), run(0)];
    expect(distance([...run(0).follow(from, start, 0).values], [...from.values])).toBeLessThan(1e-3);
    expect(distance([...run(0.2).follow(from, start, 1).values], [...run(0.2).values])).toBe(0);
    const swing = thigh(run(0)).angleTo(thigh(run(0.2)));
    expect(swing).toBeGreaterThan(0.2);
    const moved = [0, 0.2].map((time) => thigh(run(time).follow(from, start, 0.3)));
    expect(moved[0]!.angleTo(moved[1]!)).toBeCloseTo(swing, 3);
  });

  it('打点の高さに合わせて、低い球と高い球の動きを混ぜる', () => {
    const at = (up: number) => [...sampleStroke(new Pose(), moves, 'forehand', up, 0).values];
    expect(distance(at(0.95), sample('forehandMid', 0))).toBeLessThan(1e-6);
    expect(distance(at(0.1), sample('forehandLow', 0))).toBeLessThan(1e-6);
    expect(distance(at(1.9), sample('forehandHigh', 0))).toBeLessThan(1e-6);
    const between = at(1.2);
    expect(distance(between, sample('forehandMid', 0))).toBeGreaterThan(0.01);
    expect(distance(between, sample('forehandHigh', 0))).toBeGreaterThan(0.01);
  });
});

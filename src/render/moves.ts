import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import * as THREE from 'three';

// tools/build_moves.py と同じ並び。腰と胸は人物の向きから、ほかは親の関節から見た回転
const JOINTS = [
  'hips', 'upperChest',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
] as const satisfies readonly VRMHumanBoneName[]; // prettier-ignore
export type Joint = (typeof JOINTS)[number];

// 腰の位置3、関節の回転、左手をラケットに添える強さと位置、右手と左手の握りの角度、左手だけで持つ割合
const HIPS_AT = 0;
const TURNS = 3;
const HOLD = TURNS + JOINTS.length * 4;
const HOLD_AT = HOLD + 1;
const STORED = HOLD + 2;
const GRIP = STORED;
const CARRY = GRIP + 2;
const SIZE = CARRY + 1;
const LEGS = TURNS + JOINTS.indexOf('rightUpperLeg') * 4;

const HEIGHTS = ['Low', 'Mid', 'High'] as const;
type Height = (typeof HEIGHTS)[number];
export type StrokeName =
  | 'forehand' | 'backhand'
  | 'forehandSlice' | 'backhandSlice'
  | 'forehandVolley' | 'backhandVolley'
  | 'forehandLob' | 'backhandLob'; // prettier-ignore
export type LoopName = 'ready' | 'run' | 'back' | 'shuffleRight' | 'shuffleLeft' | 'won' | 'lost';
export type ClipName = `${StrokeName}${Height}` | LoopName | 'serve' | 'split';

type Clip = {
  start: number;
  frames: number;
  loop: boolean;
  grip: [number, number];
  // ラケットを左手だけで持つ動きか
  carry: boolean;
  data: Int16Array;
};
type Turn = [number, number, number, number];

type File = {
  fps: number;
  hipHeight: number;
  // 手首から見たグリップの中心と、手に対する柄の傾き
  hold: { point: [number, number, number]; angle: number };
  fingers: Record<string, Turn>;
  clips: Record<ClipName, Omit<Clip, 'data'> & { data: string }>;
};

export type Moves = Omit<File, 'clips'> & { clips: Record<ClipName, Clip> };

function decode(text: string): Int16Array {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return Int16Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true));
}

export function parseMoves(file: File): Moves {
  const clips = Object.entries(file.clips).map(([name, clip]) => {
    const data = decode(clip.data);
    if (data.length !== clip.frames * STORED) throw new Error(`動きの長さの不一致: ${name}`);
    return [name, { ...clip, data }];
  });
  return { ...file, clips: Object.fromEntries(clips) as Moves['clips'] };
}

// 1つの姿勢。回転は最短の向きで混ぜる
export class Pose {
  readonly values = new Float32Array(SIZE);

  constructor() {
    for (let i = 0; i < JOINTS.length; i++) this.values[TURNS + i * 4 + 3] = 1;
  }

  copy(other: Pose): this {
    this.values.set(other.values);
    return this;
  }

  // 動きの、ある時刻の姿勢
  sample({ fps, clips }: Moves, name: ClipName, time: number): this {
    const { start, frames, loop, grip, carry, data } = clips[name];
    const last = frames - 1;
    let at = (time - start) * fps;
    at = loop ? THREE.MathUtils.euclideanModulo(at, last) : THREE.MathUtils.clamp(at, 0, last);
    const from = Math.min(Math.floor(at), last - 1);
    const read = (i: number) => data[from * STORED + i]! / 32767;
    const next = (i: number) => data[(from + 1) * STORED + i]! / 32767;
    this.mix(read, next, at - from);
    [this.values[GRIP], this.values[GRIP + 1]] = grip;
    this.values[CARRY] = carry ? 1 : 0;
    return this;
  }

  // otherへ近づける。partがlegsなら腰と脚だけ
  blend(other: Pose, amount: number, part: 'all' | 'legs' = 'all'): this {
    if (amount <= 0) return this;
    const mine = this.values.slice();
    this.mix((i) => mine[i]!, (i) => other.values[i]!, amount, part === 'legs');
    if (part === 'all') {
      // 左手の角度は、ラケットに添えている強さに応じて混ぜる
      const held = other.hold * amount;
      const total = mine[HOLD]! * (1 - amount) + held;
      for (const [i, share] of [[GRIP, amount], [GRIP + 1, total > 0 ? held / total : amount]] as const) {
        const turn = THREE.MathUtils.euclideanModulo(other.values[i]! - mine[i]! + 180, 360) - 180;
        this.values[i] = mine[i]! + turn * share;
      }
      this.values[CARRY] = THREE.MathUtils.lerp(mine[CARRY]!, other.values[CARRY]!, amount);
    }
    return this;
  }

  private mix(a: (i: number) => number, b: (i: number) => number, t: number, legs = false): void {
    const { values } = this;
    const lerp = (i: number) => (values[i] = a(i) + (b(i) - a(i)) * t);
    for (let i = HIPS_AT; i < TURNS; i++) lerp(i);
    for (let i = TURNS; i < HOLD; i += 4) {
      if (legs && i !== TURNS && i < LEGS) continue;
      let dot = 0;
      for (let k = i; k < i + 4; k++) dot += a(k) * b(k);
      const sign = dot < 0 ? -1 : 1;
      let length = 0;
      for (let k = i; k < i + 4; k++) length += (values[k] = a(k) + (b(k) * sign - a(k)) * t) ** 2;
      length = Math.sqrt(length) || 1;
      for (let k = i; k < i + 4; k++) values[k]! /= length;
    }
    if (!legs) for (let i = HOLD; i < STORED; i++) lerp(i);
  }

  // 元の身長でのメートル
  hipsAt(target: THREE.Vector3): THREE.Vector3 {
    return target.fromArray(this.values, HIPS_AT);
  }

  turn(joint: Joint, target: THREE.Quaternion): THREE.Quaternion {
    return target.fromArray(this.values, TURNS + JOINTS.indexOf(joint) * 4);
  }

  // 人物の向きを軸にした、腰と胸の横回転 (ラジアン)
  twist(hips: number, chest: number): this {
    const turn = new THREE.Quaternion();
    for (const [joint, angle] of [['hips', hips], ['upperChest', chest]] as const) {
      this.turn(joint, turn).premultiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, angle));
      turn.toArray(this.values, TURNS + JOINTS.indexOf(joint) * 4);
    }
    return this;
  }

  get hold(): number {
    return this.values[HOLD]!;
  }

  // 右手から見た、左手を添える位置 (m)
  get holdAt(): number {
    return this.values[HOLD_AT]!;
  }

  // ラケットを左手だけで持つ割合
  get carry(): number {
    return this.values[CARRY]!;
  }

  // 面に対する手のひらの角度 (度)。右手、左手の順
  get grip(): [number, number] {
    return [this.values[GRIP]!, this.values[GRIP + 1]!];
  }
}

// 元の動きの打点の高さ (m)
const CONTACT: Record<'stroke' | 'volley', number> = { stroke: 0.95, volley: 1.22 };
const LOW = 0.48;
const HIGH = 0.52;

// 打点の高さに近い2つを混ぜた、打つ動き
export function sampleStroke(target: Pose, moves: Moves, name: StrokeName, up: number, time: number): Pose {
  const middle = CONTACT[name.endsWith('Volley') ? 'volley' : 'stroke'];
  const away = THREE.MathUtils.clamp(up < middle ? (up - middle) / LOW : (up - middle) / HIGH, -1, 1);
  target.sample(moves, `${name}Mid`, time);
  if (away === 0) return target;
  return target.blend(new Pose().sample(moves, `${name}${away < 0 ? 'Low' : 'High'}`, time), Math.abs(away));
}

let loading: Promise<Moves> | null = null;

export function loadMoves(): Promise<Moves> {
  loading ??= fetch(new URL('./models/moves.json', import.meta.url).href)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status} ${response.url}`);
      return response.json() as Promise<File>;
    })
    .then(parseMoves);
  // 次に使うときの再取得
  loading.catch(() => (loading = null));
  return loading;
}

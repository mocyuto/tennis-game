import type { VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];
type Panel = 'Front' | 'Back' | 'Side';

// 反対側の脚に引かれる割合
const PULL = 0.5;
// 太ももに載った布が、脚より低く垂れる割合と上がる限度 (ラジアン)
const DRAPE = 0.8;
const MAX_PITCH = 0.95;
// 脚が下りた後に、布が戻る速さ
const FALL_RATE = 14;
const DOWN = new THREE.Vector3(0, -1, 0);

// 太ももに沿って動くスカート。揺れの計算だと、走ったときに裾がめくれる
export class Skirt {
  private readonly panels: { bone: THREE.Object3D; side: Side; panel: Panel; pitch: number; spread: number }[] = [];

  constructor(private readonly vrm: VRM) {
    for (const side of SIDES) {
      for (const panel of ['Front', 'Back', 'Side'] as const) {
        const bone = vrm.scene.getObjectByName(`J_Sec_${side === 'left' ? 'L' : 'R'}_Skirt${panel}`);
        if (bone) this.panels.push({ bone, side, panel, pitch: 0, spread: 0 });
      }
    }
    if (this.panels.length === 0) return;
    const bones = new Set(this.panels.map(({ bone }) => bone));
    const springs = vrm.springBoneManager;
    for (const joint of [...(springs?.joints ?? [])]) if (bones.has(joint.bone)) springs!.deleteJoint(joint);
  }

  update(seconds: number): void {
    if (this.panels.length === 0) return;
    const legs = { left: this.thigh('left'), right: this.thigh('right') };
    const fall = 1 - Math.exp(-seconds * FALL_RATE);
    // 押し上げはすぐ、戻りは遅れて
    const follow = (now: number, goal: number) => (Math.abs(goal) > Math.abs(now) ? goal : now + (goal - now) * fall);
    for (const item of this.panels) {
      const own = legs[item.side];
      const other = legs[item.side === 'left' ? 'right' : 'left'];
      const pitch = {
        Front: Math.min(MAX_PITCH, Math.max(0, own.pitch, other.pitch * PULL) * DRAPE),
        Back: Math.min(0, own.pitch, other.pitch * PULL),
        Side: own.pitch * PULL,
      }[item.panel];
      item.pitch = follow(item.pitch, pitch);
      item.spread = follow(item.spread, Math.max(0, own.spread) * (item.panel === 'Side' ? 1 : PULL));
      item.bone.rotation.set(item.pitch, 0, item.side === 'left' ? -item.spread : item.spread);
    }
  }

  // 腰から見た太ももの、前と外への傾き
  private thigh(side: Side): { pitch: number; spread: number } {
    const bone = this.vrm.humanoid.getNormalizedBoneNode(`${side}UpperLeg`)!;
    const { x, y, z } = DOWN.clone().applyQuaternion(bone.quaternion);
    return { pitch: Math.atan2(-z, -y), spread: Math.asin(THREE.MathUtils.clamp(side === 'left' ? -x : x, -1, 1)) };
  }
}

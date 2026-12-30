import type { VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';

// 押される深さと、押し始めてから押し切るまでの、体の中心からひじまでの距離 (m)
const DEPTH = 0.04;
const START = 0.12;
const END = 0.05;

// 前へ回した腕に押される胸。押さないと、二の腕が服に隠れる
export class Bust {
  private readonly sides: { bone: THREE.Object3D; elbow: THREE.Object3D; sign: 1 | -1; rest: number }[] = [];
  private readonly chest: THREE.Object3D;

  constructor({ scene, humanoid }: VRM) {
    this.chest = humanoid.getNormalizedBoneNode('upperChest')!;
    for (const [side, sign] of [['right', 1], ['left', -1]] as const) {
      const bone = scene.getObjectByName(`J_Sec_${side === 'left' ? 'L' : 'R'}_Bust1`);
      const elbow = humanoid.getNormalizedBoneNode(`${side}LowerArm`)!;
      if (bone) this.sides.push({ bone, elbow, sign, rest: bone.position.z });
    }
  }

  update(): void {
    for (const { bone, elbow, sign, rest } of this.sides) {
      const { x } = this.chest.worldToLocal(elbow.getWorldPosition(new THREE.Vector3()));
      bone.position.z = rest + DEPTH * (1 - THREE.MathUtils.smoothstep(x * sign, END, START));
    }
  }
}

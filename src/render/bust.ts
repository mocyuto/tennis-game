import type { VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { placeOf, setWorldTurn, turnOf } from './bones';

const { smoothstep } = THREE.MathUtils;

// 腕に押されて胸がへこむ深さ (m)
const DEPTH = 0.055;
// 体の中心まで回したひじを、背骨から離す距離 (m)。中心を越えた分は、PASTを掛けて足す
const AHEAD = 0.125;
const PAST = 0.6;
export const BUST_BONES = { right: 'J_Sec_R_Bust1', left: 'J_Sec_L_Bust1' };

type Arm = Record<'bust' | 'upper' | 'lower' | 'hand', THREE.Object3D> & { rest: number; sign: 1 | -1 };

// 女の子の胸と、その前を通る腕。何もしないと、二の腕が胸に埋まる
export class Bust {
  private readonly arms: Arm[] = [];
  private readonly chest: THREE.Object3D;

  constructor({ scene, humanoid }: VRM) {
    this.chest = humanoid.getNormalizedBoneNode('upperChest')!;
    for (const [side, sign] of [['right', 1], ['left', -1]] as const) {
      const bust = scene.getObjectByName(BUST_BONES[side]);
      const [upper, lower, hand] = (['UpperArm', 'LowerArm', 'Hand'] as const).map(
        (part) => humanoid.getNormalizedBoneNode(`${side}${part}`)!,
      ) as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
      if (bust) this.arms.push({ bust, rest: bust.position.z, upper, lower, hand, sign });
    }
  }

  // 胸に入るひじを前へ出す。手の向きは保ち、位置もほぼ変えない
  clearArms(): void {
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(this.chest.matrixWorld);
    for (const arm of this.arms) {
      const place = this.elbow(arm);
      const lack = Math.max(0, place.z + AHEAD + PAST * Math.max(0, -place.x)) * inFront(place, 0.02, 0.07);
      if (lack === 0) continue;
      const { upper, lower, hand } = arm;
      const [elbow, wrist, turn] = [placeOf(lower), placeOf(hand), turnOf(hand)];
      aim(upper, elbow, elbow.clone().addScaledVector(forward, lack));
      aim(lower, placeOf(hand), wrist);
      setWorldTurn(hand, turn);
    }
  }

  // 腕に押された分の、胸のへこみ
  update(): void {
    for (const arm of this.arms) arm.bust.position.z = arm.rest + DEPTH * inFront(this.elbow(arm), 0.08, 0.13);
  }

  // 胸から見たひじの位置。xは腕の側が正
  private elbow({ lower, sign }: Arm): THREE.Vector3 {
    const place = this.chest.worldToLocal(placeOf(lower));
    return place.setX(place.x * sign);
  }
}

// fromに向いた骨を、toへ向ける
function aim(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  const root = placeOf(bone);
  const swing = new THREE.Quaternion().setFromUnitVectors(from.clone().sub(root).normalize(), to.clone().sub(root).normalize());
  setWorldTurn(bone, swing.multiply(turnOf(bone)));
}

// ひじが胸の前にある度合い。中心からの距離がnearで1、farで0。上や後ろに外れても0
const inFront = ({ x, y, z }: THREE.Vector3, near: number, far: number): number =>
  (1 - smoothstep(x, near, far)) * (1 - smoothstep(y, 0.06, 0.14)) * (1 - smoothstep(z, -0.05, 0));

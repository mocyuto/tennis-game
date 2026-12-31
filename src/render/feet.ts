import * as THREE from 'three';

// 踏み直すまで許す、体とのずれ (m)
const SLACK = 0.12;
const STEP_SECONDS = 0.18;
const STEP_HEIGHT = 0.05;
// 反対の足が踏み直しを始められる、進み具合
const OVERLAP = 0.6;
// 浮いた足が、動きの中の位置へ戻る速さ (1/秒)
const RETURN = 24;

export type Leg = {
  // 人物の向きから見た、動きの中の関節の位置
  hip: THREE.Vector3;
  ankle: THREE.Vector3;
  toes: THREE.Vector3;
  // 伸ばした長さ (m)
  length: number;
  // 地面から離れているか
  lifted: boolean;
};

class Foot {
  // 動きの中の位置からのずれと、前のコマのつま先の位置
  readonly away = new THREE.Vector3();
  toes: THREE.Vector3 | null = null;
  // 踏み直しを始めた位置と、進み具合。踏み直していなければ1
  readonly from = new THREE.Vector3();
  step = 1;
}

// 脚が届く所までの割合
function within({ hip, ankle, length }: Leg, away: THREE.Vector3): number {
  const leg = ankle.clone().sub(hip);
  const [a, b, c] = [away.lengthSq(), leg.dot(away), leg.lengthSq() - length ** 2];
  if (a < 1e-10) return 1;
  return THREE.MathUtils.clamp((Math.sqrt(Math.max(0, b * b - a * c)) - b) / a, 0, 1);
}

// 体が動いても地面に残り、離れたら片足ずつ踏み直す足
export class Feet {
  private readonly feet = { right: new Foot(), left: new Foot() };

  // movedはこのコマで体が進んだ距離。戻り値は、動きの中の位置からのずれ
  plant(side: 'right' | 'left', leg: Leg, moved: THREE.Vector3, seconds: number): THREE.Vector3 {
    const foot = this.feet[side];
    const other = this.feet[side === 'right' ? 'left' : 'right'];
    const { away, from } = foot;
    if (leg.lifted) {
      foot.step = 1;
      away.multiplyScalar(Math.exp(-RETURN * seconds));
    } else if (foot.step < 1) {
      foot.step = Math.min(1, foot.step + seconds / STEP_SECONDS);
      away.subVectors(from.sub(moved), leg.toes).multiplyScalar(1 - THREE.MathUtils.smoothstep(foot.step, 0, 1));
    } else {
      away.add(foot.toes ?? leg.toes).sub(leg.toes).sub(moved);
      if (Math.hypot(away.x, away.z) > SLACK && other.step > OVERLAP) {
        foot.step = 0;
        from.addVectors(leg.toes, away);
      }
    }
    away.setY(0).multiplyScalar(within(leg, away));
    foot.toes = leg.toes.clone();
    return away.clone().setY(Math.sin(foot.step * Math.PI) * STEP_HEIGHT);
  }
}

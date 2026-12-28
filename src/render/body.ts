import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import * as THREE from 'three';
import type { Look } from './look';
import { loadModel, type ArmSize, type Model } from './model';

// 動きの計算に使う脚の長さ。モデルの長さへは描画時に換算
export const LEG_LENGTH = 0.44;
export const HIP_HEIGHT = LEG_LENGTH + 0.06;

export type Mood = 'normal' | 'effort' | 'happy' | 'sad';

// 気分ごとの表情の強さ
const FACES = {
  happy: { effort: 0, happy: 1, sad: 0 },
  angry: { effort: 0.5, happy: 0, sad: 0 },
  sad: { effort: 0, happy: 0, sad: 1 },
};
const BLINK_EVERY = 3.4;
const BLINK_SECONDS = 0.12;
// 位置が飛んだとみなす、1フレームの移動 (m)
const JUMP = 0.5;
const RETRY_MS = 3000;
// 腕を下ろしたときに脇を開ける角度
const ARM_OPEN = 0.16;

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const;
const FINGER_JOINTS = ['Proximal', 'Intermediate', 'Distal'] as const;

const Z = new THREE.Vector3(0, 0, 1);

const turn = (x: number, y: number, z: number) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
const roll = (angle: number) => new THREE.Quaternion().setFromAxisAngle(Z, angle);

function joint(): THREE.Object3D {
  const object = new THREE.Object3D();
  object.rotation.order = 'YXZ';
  return object;
}

export const armOpen = (pitch: number) => ARM_OPEN * Math.max(0, Math.cos(pitch));

const arm = () => ({ shoulder: joint(), elbow: joint() });
const leg = () => ({ hip: joint(), knee: joint(), ankle: joint() });

// 腕を下ろした姿勢を基準にした関節の回転と、それを写すモデル。-zが正面
export class Body {
  readonly object = new THREE.Group();
  readonly pelvis = joint();
  // 脚全体の向き
  readonly lower = joint();
  readonly torso = joint();
  readonly head = joint();
  readonly racketArm = arm();
  readonly offArm = arm();
  readonly wrist = joint();
  readonly racket = joint();
  // 右、左の順
  readonly legs = [leg(), leg()];
  private model: Model | null = null;
  private look: Look | null = null;
  // 読み込み中と再試行待ちの種類
  private readonly loading = new Set<Look['model']>();
  private time = Math.random() * BLINK_EVERY;
  private readonly lastPosition = new THREE.Vector3();
  // 髪とスカートの揺れを止めて始める印
  private unsettled = false;
  // 左手の握り。0で軽く開き、1で拳
  private fist = 0;

  // 読み込みが終わるまでは前の見た目のまま
  setLook(look: Look): void {
    if (look === this.look) return;
    this.look = look;
    if (this.model?.kind === look.model) this.model.paint(look);
    else if (!this.loading.has(look.model)) void this.load(look.model);
  }

  get arm(): ArmSize | null {
    return this.model?.arm ?? null;
  }

  // 左手に載せた球の中心。読み込み前はnull
  get palm(): THREE.Vector3 | null {
    const palm = this.model?.bone('leftMiddleProximal').getWorldPosition(new THREE.Vector3());
    return palm ? palm.setY(palm.y + 0.08) : null;
  }

  // 腰を落とした姿勢での、モデルの下がり (m)
  drop(crouch: number): number {
    return (crouch / LEG_LENGTH) * (this.model?.legLength ?? 0);
  }

  private async load(kind: Look['model']): Promise<void> {
    let model: Model;
    this.loading.add(kind);
    try {
      model = await loadModel(kind);
    } catch (error) {
      console.error('モデルの読み込みに失敗', error);
      setTimeout(() => {
        this.loading.delete(kind);
        if (this.look?.model === kind && this.model?.kind !== kind) void this.load(kind);
      }, RETRY_MS);
      return;
    }
    this.loading.delete(kind);
    // 待つ間に別の見た目が選ばれた場合
    if (this.look?.model !== kind || this.model?.kind === kind) {
      model.dispose();
      return;
    }
    model.paint(this.look);
    this.model?.dispose();
    this.model = model;
    this.poseRacketHand(model);
    this.object.add(model.vrm.scene);
    this.unsettled = true;
  }

  update(mood: Mood, seconds: number): void {
    if (!this.model) return;
    this.time += seconds;
    this.applyPose(this.model);
    this.applyFace(this.model, mood, seconds);
    this.fist += ((mood === 'happy' ? 1 : 0) - this.fist) * (1 - Math.exp(-seconds * 12));
    this.poseOffHand(this.model);
    const { vrm } = this.model;
    // 読み込み直後とサーブ位置へ飛んだときに、髪が暴れるのを防止
    if (this.unsettled || this.lastPosition.distanceTo(this.object.position) > JUMP) {
      vrm.humanoid.update();
      this.object.updateWorldMatrix(true, true);
      vrm.springBoneManager?.reset();
      this.unsettled = false;
    }
    this.lastPosition.copy(this.object.position);
    vrm.update(seconds);
  }

  private applyPose(model: Model): void {
    const set = (name: VRMHumanBoneName, rotation: THREE.Quaternion) =>
      model.bone(name).quaternion.copy(rotation);
    const share = (rotation: THREE.Quaternion, amount: number) =>
      new THREE.Quaternion().slerp(rotation, amount);
    const { lower, torso, head } = this;

    model.bone('hips').position.y =
      model.hipHeight - ((HIP_HEIGHT - this.pelvis.position.y) / LEG_LENGTH) * model.legLength;
    set('hips', lower.quaternion);
    // ひねりと前傾は背骨の2か所、首の動きは首と頭に分配
    const bend = share(lower.quaternion.clone().invert().multiply(torso.quaternion), 0.5);
    set('spine', bend);
    set('chest', bend);
    const neck = share(head.quaternion, 0.35);
    set('neck', neck);
    set('head', neck.clone().invert().multiply(head.quaternion));

    // モデルの基準は腕を横に伸ばした姿勢
    for (const [side, { shoulder, elbow }, sign] of [
      ['right', this.racketArm, -1],
      ['left', this.offArm, 1],
    ] as const) {
      const down = roll((sign * Math.PI) / 2);
      const back = down.clone().invert();
      // 腕を下ろすほど脇を開け、袖のめり込みを防止
      const open = roll(-sign * armOpen(shoulder.rotation.x));
      set(`${side}UpperArm`, open.multiply(shoulder.quaternion).multiply(down));
      set(`${side}LowerArm`, back.clone().multiply(elbow.quaternion).multiply(down));
      if (side === 'left') continue;
      set('rightHand', back.clone().multiply(this.wrist.quaternion).multiply(down));
      model.hold.quaternion.copy(back).multiply(this.racket.quaternion).multiply(down);
    }
    this.legs.forEach(({ hip, knee, ankle }, i) => {
      const side = i === 0 ? 'right' : 'left';
      set(`${side}UpperLeg`, hip.quaternion);
      set(`${side}LowerLeg`, knee.quaternion);
      set(`${side}Foot`, ankle.quaternion);
    });
  }

  private applyFace({ vrm }: Model, mood: Mood, seconds: number): void {
    const faces = vrm.expressionManager;
    if (!faces) return;
    const blend = 1 - Math.exp(-seconds * 12);
    for (const [name, strength] of Object.entries(FACES)) {
      const target = mood === 'normal' ? 0 : strength[mood];
      const now = faces.getValue(name) ?? 0;
      faces.setValue(name, now + (target - now) * blend);
    }
    const blinking = mood === 'normal' && this.time % BLINK_EVERY < BLINK_SECONDS;
    faces.setValue('blink', blinking ? 1 : 0);
  }

  private poseRacketHand(model: Model): void {
    this.curlFingers(model, 'right', -1.25);
    model.bone('rightThumbMetacarpal').quaternion.copy(turn(0, -0.5, -0.35));
    model.bone('rightThumbProximal').quaternion.copy(turn(0, -0.5, -0.2));
    model.bone('rightThumbDistal').quaternion.copy(turn(0, -0.7, 0));
  }

  private poseOffHand(model: Model): void {
    const { fist } = this;
    this.curlFingers(model, 'left', 0.35 + fist);
    model.bone('leftThumbMetacarpal').quaternion.copy(turn(0, 0.35 + 0.15 * fist, 0.2 + 0.15 * fist));
    model.bone('leftThumbProximal').quaternion.copy(turn(0, 0.5 * fist, 0.2 * fist));
    model.bone('leftThumbDistal').quaternion.copy(turn(0, 0.7 * fist, 0));
  }

  private curlFingers(model: Model, side: 'left' | 'right', angle: number): void {
    for (const finger of FINGERS) {
      for (const part of FINGER_JOINTS) model.bone(`${side}${finger}${part}`).quaternion.copy(roll(angle));
    }
  }
}

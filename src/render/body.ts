import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { placeOf, setWorldTurn, turnOf } from './bones';
import { Feet } from './feet';
import type { Look } from './look';
import { loadModel, type Model } from './model';
import { loadMoves, type Joint, type Moves, type Pose } from './moves';
import { RACKET_CENTER_Y } from './racket';

export type Mood = 'normal' | 'effort' | 'happy' | 'sad';

const BLINK_EVERY = 3.4;
const BLINK_SECONDS = 0.12;
// 位置が飛んだとみなす、1フレームの移動 (m)
const JUMP = 0.5;
const RETRY_MS = 3000;
// 添えていない左手の、指の曲げの割合
const RELAXED = 0.35;
// 首と頭で、顔の向きを分け合う割合
const NECK = 0.4;
// 足が浮いているとみなす、地面からの高さ (m)
const LIFTED = 0.03;

const LIMBS = ['right', 'left'].flatMap((side) =>
  ['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map((part) => side + part),
) as Joint[];
const SPINE = ['spine', 'chest', 'upperChest'] as const;

const IDENTITY = new THREE.Quaternion();
const PALM = new THREE.Vector3(0, -1, 0);

type Vectors = [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

// yとzの向きから求める回転
function facing(y: THREE.Vector3, z: THREE.Vector3): THREE.Quaternion {
  const basis = new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z);
  return new THREE.Quaternion().setFromRotationMatrix(basis);
}

// 肘か膝の曲がる向きを保ち、手首か足首をtargetへ届かせる。手か足はturnの向き
function reach(bones: THREE.Object3D[], target: THREE.Vector3, turn: THREE.Quaternion): void {
  const [upper, lower, hand] = bones as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
  const [root, elbow, wrist] = [placeOf(upper), placeOf(lower), placeOf(hand)];
  const [first, second] = [root.distanceTo(elbow), elbow.distanceTo(wrist)];
  const along = target.clone().sub(root);
  const distance = THREE.MathUtils.clamp(along.length(), Math.abs(first - second) + 0.01, (first + second) * 0.999);
  along.normalize();

  const aim = new THREE.Quaternion().setFromUnitVectors(wrist.clone().sub(root).normalize(), along);
  const aimedUpper = elbow.clone().sub(root).applyQuaternion(aim);
  const aimedLower = wrist.clone().sub(elbow).applyQuaternion(aim);
  const out = aimedUpper.clone().addScaledVector(along, -aimedUpper.dot(along));
  if (out.lengthSq() < 1e-8) out.set(0, -1, 0).addScaledVector(along, along.y);
  const ahead = (first ** 2 - second ** 2 + distance ** 2) / (2 * distance);
  const bent = along
    .clone()
    .multiplyScalar(ahead)
    .addScaledVector(out.normalize(), Math.sqrt(Math.max(0, first ** 2 - ahead ** 2)));
  const rest = along.clone().multiplyScalar(distance).sub(bent);

  const swing = (from: THREE.Vector3, to: THREE.Vector3) =>
    new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize()).multiply(aim);
  const lowerTurn = swing(aimedLower, rest).multiply(turnOf(lower));
  setWorldTurn(upper, swing(aimedUpper, bent).multiply(turnOf(upper)));
  setWorldTurn(lower, lowerTurn);
  setWorldTurn(hand, turn);
}

export type Frame = {
  pose: Pose;
  // 人物の向きから見た顔の向き (ラジアン)
  gaze: { yaw: number; pitch: number };
  // 足元の位置からの、体全体のずれ (m)
  shift: THREE.Vector3;
  // ラケットを球へ寄せる量 (m)
  touch: THREE.Vector3;
  // このコマで進んだ距離 (m) と、足を地面に固定しない速さか
  moved: THREE.Vector3;
  running: boolean;
};

// 姿勢を写すモデル。-zが正面
export class Body {
  readonly object = new THREE.Group();
  moves: Moves | null = null;
  private model: Model | null = null;
  private look: Look | null = null;
  // 読み込み中と再試行待ちの種類
  private readonly loading = new Set<Look['model']>();
  private time = Math.random() * BLINK_EVERY;
  private readonly lastPosition = new THREE.Vector3();
  // 髪の揺れを止めて始める印
  private unsettled = false;
  private readonly feet = new Feet();

  // 読み込みが終わるまでは前の見た目のまま
  setLook(look: Look): void {
    if (look === this.look) return;
    this.look = look;
    if (this.model?.kind === look.model) this.model.paint(look);
    else if (!this.loading.has(look.model)) void this.load(look.model);
  }

  // 左手に載せた球の中心。読み込み前はnull
  get palm(): THREE.Vector3 | null {
    const palm = this.model && placeOf(this.model.bone('leftMiddleProximal'));
    return palm && palm.setY(palm.y + 0.05);
  }

  private async load(kind: Look['model']): Promise<void> {
    let model: Model;
    this.loading.add(kind);
    try {
      [model, this.moves] = await Promise.all([loadModel(kind), loadMoves()]);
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
    this.curlFingers('right', 1);
    this.object.add(model.vrm.scene);
    this.unsettled = true;
  }

  update(frame: Frame, mood: Mood, seconds: number): void {
    const { model } = this;
    if (!model) return;
    this.time += seconds;
    const { vrm } = model;
    vrm.scene.position.copy(frame.shift);
    this.applyPose(frame.pose);
    this.turnHead(frame);
    this.updateRig();
    this.plantFeet(frame, seconds);
    model.bust.clearArms();
    this.holdRacket(frame);
    this.applyFace(mood, seconds);
    this.curlFingers('left', Math.max(RELAXED, frame.pose.hold));
    // 読み込み直後とサーブ位置へ飛んだときに、髪が暴れるのを防止
    if (this.unsettled || this.lastPosition.distanceTo(this.object.position) > JUMP) {
      vrm.humanoid.update();
      this.object.updateWorldMatrix(true, true);
      vrm.springBoneManager?.reset();
      this.unsettled = false;
    }
    this.lastPosition.copy(this.object.position);
    model.update(seconds);
  }

  // その姿勢での、足元から見た面の中心
  racketCenter(pose: Pose): THREE.Vector3 {
    if (!this.model) return new THREE.Vector3();
    this.applyPose(pose);
    this.updateRig();
    const center = this.model.racket.localToWorld(new THREE.Vector3(0, RACKET_CENTER_Y, 0));
    return this.model.vrm.scene.worldToLocal(center);
  }

  private updateRig(): void {
    this.model!.vrm.humanoid.normalizedHumanBonesRoot.updateWorldMatrix(true, true);
  }

  private applyPose(pose: Pose): void {
    const model = this.model!;
    const { scale } = this;
    const set = (name: VRMHumanBoneName, turn: THREE.Quaternion) => model.bone(name).quaternion.copy(turn);
    const turn = new THREE.Quaternion();

    pose.hipsAt(model.bone('hips').position).multiplyScalar(scale).add(model.hips);
    const hips = pose.turn('hips', new THREE.Quaternion());
    const chest = pose.turn('upperChest', new THREE.Quaternion());
    set('hips', hips);
    // ひねりと前傾は、背骨の3か所に分配
    const bend = new THREE.Quaternion().slerpQuaternions(IDENTITY, hips.invert().multiply(chest), 1 / 3);
    for (const name of SPINE) set(name, bend);
    for (const name of LIMBS) set(name, pose.turn(name, turn));

    const { tip, point } = this.holdOf('right');
    const face = PALM.clone().applyAxisAngle(tip, THREE.MathUtils.degToRad(-pose.grip[0]));
    model.racket.position.copy(point);
    model.racket.quaternion.copy(facing(tip, face));
  }

  // 動きを作った人物に対する大きさ
  private get scale(): number {
    return this.model!.hips.y / this.moves!.hipHeight;
  }

  // 手首から見た、グリップの中心と先端の向き。ラケットは人物の大きさによらず実寸
  private holdOf(side: 'left' | 'right'): { point: THREE.Vector3; tip: THREE.Vector3 } {
    const { point, angle } = this.moves!.hold;
    const sign = side === 'right' ? 1 : -1;
    return {
      point: new THREE.Vector3(point[0] * sign, point[1], point[2]).multiplyScalar(this.scale),
      tip: new THREE.Vector3(Math.sin(angle) * sign, 0, -Math.cos(angle)),
    };
  }

  private turnHead({ pose, gaze }: Frame): void {
    const chest = pose.turn('upperChest', new THREE.Quaternion());
    const head = new THREE.Quaternion().setFromEuler(new THREE.Euler(gaze.pitch, gaze.yaw, 0, 'YXZ'));
    const neck = chest.clone().slerp(head, NECK);
    this.model!.bone('neck').quaternion.copy(chest.invert().multiply(neck));
    this.model!.bone('head').quaternion.copy(neck.invert().multiply(head));
  }

  // 足を地面に固定した分の、脚の曲げ伸ばし
  private plantFeet({ shift, moved, running }: Frame, seconds: number): void {
    const model = this.model!;
    const { scene } = model.vrm;
    for (const side of ['right', 'left'] as const) {
      const bones = (['UpperLeg', 'LowerLeg', 'Foot', 'Toes'] as const).map((part) => model.bone(`${side}${part}`));
      const [hip, knee, ankle, toes] = bones.map((bone) => scene.worldToLocal(placeOf(bone)).add(shift)) as Vectors;
      const raise = Math.min(ankle.y - model.footHeight.Foot, toes.y - model.footHeight.Toes);
      const leg = { hip, ankle, toes, length: hip.distanceTo(knee) + knee.distanceTo(ankle), lifted: running || raise > LIFTED };
      const away = this.feet.plant(side, leg, moved, seconds);
      // 地面へのめり込みを防止
      away.y += Math.max(0, -raise);
      if (away.lengthSq() < 1e-8) continue;
      const foot = bones[2]!;
      reach(bones, placeOf(foot).add(away.applyQuaternion(turnOf(scene))), turnOf(foot));
    }
  }

  // 打点へ右腕を寄せ、左手をラケットに添える
  private holdRacket({ pose, touch }: Frame): void {
    const model = this.model!;
    const arm = (side: 'left' | 'right') =>
      (['UpperArm', 'LowerArm', 'Hand'] as const).map((part) => model.bone(`${side}${part}`));
    const [right, left] = [arm('right'), arm('left')];
    if (touch.lengthSq() > 1e-8) {
      const away = touch.clone().applyQuaternion(turnOf(model.vrm.scene));
      reach(right, placeOf(right[2]!).add(away), turnOf(right[2]!));
    }
    // 持ち替えの前半で左手を添え、後半でラケットを移す
    const hold = Math.max(pose.hold, Math.min(1, pose.carry * 2));
    if (hold < 0.01) return;

    const { racket } = model;
    const { point, tip } = this.holdOf('left');
    if (pose.carry > 0) this.passRacket(pose);
    const along = new THREE.Vector3(0, 1, 0).applyQuaternion(turnOf(racket));
    const palm = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(turnOf(racket))
      .applyAxisAngle(along, THREE.MathUtils.degToRad(pose.grip[1]));
    const turn = facing(along, palm).multiply(facing(tip, PALM).invert());
    const wrist = placeOf(racket)
      .addScaledVector(along, pose.holdAt)
      .sub(point.applyQuaternion(turn));
    const hand = left[2]!;
    reach(left, placeOf(hand).lerp(wrist, hold), turnOf(hand).slerp(turn, hold));
  }

  // 右手から左手へラケットを移す
  private passRacket(pose: Pose): void {
    const share = THREE.MathUtils.smoothstep(pose.carry, 0.5, 1);
    const { racket } = this.model!;
    const hand = this.model!.bone('leftHand');
    const turn = turnOf(hand);
    const { point, tip } = this.holdOf('left');
    const along = tip.applyQuaternion(turn);
    const face = PALM.clone()
      .applyQuaternion(turn)
      .applyAxisAngle(along, THREE.MathUtils.degToRad(-pose.grip[1]))
      .negate();
    const grip = hand.localToWorld(point).addScaledVector(along, -pose.holdAt);
    const inside = turnOf(racket.parent!).invert();
    racket.position.lerp(racket.parent!.worldToLocal(grip), share);
    racket.quaternion.slerp(inside.multiply(facing(along, face)), share);
    racket.updateWorldMatrix(false, true);
  }

  private applyFace(mood: Mood, seconds: number): void {
    const model = this.model!;
    const blinking = mood === 'normal' && this.time % BLINK_EVERY < BLINK_SECONDS;
    model.showFace(blinking ? 'blink' : mood);
    // 笑うと顎が下がる
    const faces = model.vrm.expressionManager;
    const smile = faces?.getValue('happy') ?? 0;
    faces?.setValue('happy', smile + (Number(mood === 'happy') - smile) * (1 - Math.exp(-seconds * 20)));
  }

  // 1でグリップを握る形
  private curlFingers(side: 'left' | 'right', amount: number): void {
    const closed = new THREE.Quaternion();
    for (const [name, turn] of Object.entries(this.moves!.fingers)) {
      if (!name.startsWith(side)) continue;
      closed.fromArray(turn);
      this.model!.bone(name as VRMHumanBoneName).quaternion.slerpQuaternions(IDENTITY, closed, amount);
    }
  }
}

import * as THREE from 'three';
import { LOOK_PARTS, type Look } from './look';
import { ellipsoid, lathe, pivot, toon, tube } from './shapes';

const R = 0.27;
const SKULL = new THREE.Vector3(R, R * 0.96, R * 0.97);
const HAIR = 0.288;
const BLINK_EVERY = 3.4;
const BLINK_SECONDS = 0.12;
const deg = THREE.MathUtils.degToRad;

export type Mood = 'normal' | 'effort' | 'happy' | 'sad';

// 頭の表面に貼る部品の置き場所。yawは左右、pitchは上下の角度
function onFace(head: THREE.Object3D, yaw: number, pitch: number, lift = 0): THREE.Group {
  const group = new THREE.Group();
  const direction = new THREE.Vector3(
    Math.sin(deg(yaw)) * Math.cos(deg(pitch)),
    Math.sin(deg(pitch)),
    -Math.cos(deg(yaw)) * Math.cos(deg(pitch)),
  );
  const radius = 1 / direction.clone().divide(SKULL).length();
  group.position.copy(direction).multiplyScalar(radius + lift);
  group.lookAt(direction.multiplyScalar(2));
  head.add(group);
  return group;
}

// 上向きの弧。turnをπにすると下向き
function arc(color: string, radius: number, turn = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.TorusGeometry(radius, 0.0055, 8, 20, Math.PI * 0.8),
    new THREE.MeshBasicMaterial({ color }),
  );
  mesh.rotation.z = turn + Math.PI * 0.1;
  return mesh;
}

export class Head {
  readonly object = new THREE.Group();
  private readonly eyes: THREE.Group[] = [];
  private readonly smilingEyes: THREE.Group[] = [];
  private readonly brows: THREE.Group[] = [];
  private readonly smile: THREE.Object3D;
  private readonly frown: THREE.Object3D;
  private readonly openMouth: THREE.Object3D;
  private readonly tail: THREE.Group | null = null;
  private readonly hair: THREE.Material;
  private time = Math.random() * BLINK_EVERY;

  constructor(look: Look, wear: string) {
    const skinColor = LOOK_PARTS.skin.choices[look.skin].color!;
    const hairColor = LOOK_PARTS.hairColor.choices[look.hairColor].color!;
    const skin = toon(skinColor);
    this.hair = toon(hairColor);
    this.object.rotation.order = 'YXZ';

    this.object.add(ellipsoid(skin, SKULL.toArray()));
    for (const side of [-1, 1]) {
      this.object.add(ellipsoid(skin, [0.035, 0.055, 0.045], [side * (R + 0.005), -0.03, 0.01]));
    }
    this.addFace(skinColor, hairColor);
    this.smile = this.addMouth(Math.PI);
    this.frown = this.addMouth(0);
    this.openMouth = onFace(this.object, 0, -29, 0.002);
    this.openMouth.add(
      ellipsoid(new THREE.MeshBasicMaterial({ color: '#7a2430' }), [0.036, 0.03, 0.008]),
      ellipsoid(new THREE.MeshBasicMaterial({ color: '#ef8a8f' }), [0.022, 0.012, 0.009], [0, -0.014, 0.002]),
    );

    this.addHair(look);
    if (look.hairStyle === 'ponytail') this.tail = this.addTail(wear);
    if (look.headwear === 'cap') this.addCap(wear);
    if (look.headwear === 'headband') this.addHeadband(wear);
  }

  private addFace(skinColor: string, hairColor: string): void {
    const dark = new THREE.MeshBasicMaterial({ color: '#2a2024' });
    const shine = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const cheek = new THREE.MeshBasicMaterial({ color: '#f0706a', transparent: true, opacity: 0.35 });
    const brow = new THREE.MeshBasicMaterial({ color: new THREE.Color(hairColor).multiplyScalar(0.7) });
    const nose = toon(`#${new THREE.Color(skinColor).multiplyScalar(0.88).getHexString()}`);

    for (const side of [-1, 1]) {
      const eye = onFace(this.object, side * 23, -5, 0.004);
      eye.add(
        ellipsoid(dark, [0.034, 0.054, 0.012]),
        ellipsoid(shine, [0.012, 0.016, 0.006], [0.01, 0.022, 0.01]),
        ellipsoid(shine, [0.006, 0.008, 0.005], [-0.01, -0.02, 0.011]),
      );
      this.eyes.push(eye);

      const smiling = onFace(this.object, side * 23, -8, 0.003);
      smiling.add(arc('#2a2024', 0.034));
      this.smilingEyes.push(smiling);

      const line = onFace(this.object, side * 23, 13, 0.004);
      line.add(ellipsoid(brow, [0.042, 0.009, 0.008]));
      this.brows.push(line);
      onFace(this.object, side * 38, -20, 0.001).add(ellipsoid(cheek, [0.036, 0.022, 0.006]));
    }
    onFace(this.object, 0, -15, 0.004).add(ellipsoid(nose, [0.014, 0.011, 0.014]));
  }

  private addMouth(turn: number): THREE.Object3D {
    const mouth = onFace(this.object, 0, turn ? -24 : -31, 0.003);
    mouth.add(arc('#7a2430', 0.034, turn));
    return mouth;
  }

  private lump(size: [number, number, number], at: [number, number, number], tilt = 0): void {
    const mesh = ellipsoid(this.hair, size, at);
    mesh.rotation.z = deg(tilt);
    this.object.add(mesh);
  }

  private addHair({ hairStyle, headwear }: Look): void {
    const long = hairStyle === 'bob';
    // 額を出して後頭部まで覆う髪。後ろへ傾けた半球
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(HAIR, 32, 24, 0, Math.PI * 2, 0, Math.PI * (long ? 0.62 : 0.55)),
      this.hair,
    );
    cap.rotation.x = deg(34);
    this.object.add(cap);
    this.lump([0.255, 0.2, 0.14], [0, -0.05, 0.15]);

    if (long) {
      for (const side of [-1, 1]) this.lump([0.075, 0.2, 0.15], [side * 0.255, -0.12, 0.05], side * 6);
      this.lump([0.27, 0.2, 0.13], [0, -0.13, 0.17]);
    } else {
      for (const side of [-1, 1]) this.lump([0.035, 0.085, 0.05], [side * 0.262, 0.0, -0.06], side * 4);
    }

    // 前髪。キャップでは中に収まる
    const bangs: [number, number, number, number][] = headwear === 'cap' ? [] : [
      [-0.19, 0.115, -0.155, 38],
      [-0.1, 0.15, -0.215, 22],
      [0.0, 0.165, -0.235, 6],
      [0.1, 0.15, -0.215, -20],
      [0.19, 0.115, -0.155, -38],
    ];
    for (const [x, y, z, tilt] of bangs) this.lump([0.052, 0.082, 0.042], [x, y, z], tilt);

    if (hairStyle === 'spiky' && headwear !== 'cap') this.addSpikes();
    if (hairStyle === 'bun') {
      const at: [number, number, number] = headwear === 'cap' ? [0, 0.02, 0.34] : [0, 0.29, 0.13];
      this.lump([0.115, 0.105, 0.115], at);
    }
  }

  private addSpikes(): void {
    const spikes: [number, number][] = [
      [0, 78], [-45, 62], [45, 62], [-100, 55], [100, 55], [180, 60], [-145, 40], [145, 40], [-20, 50], [20, 50], [180, 25],
    ];
    for (const [yaw, pitch] of spikes) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.17, 12), this.hair);
      spike.rotation.x = Math.PI / 2;
      spike.position.z = 0.055;
      onFace(this.object, yaw, pitch).add(spike);
    }
  }

  private addTail(tieColor: string): THREE.Group {
    const tail = pivot(this.object, [0, 0.13, 0.25]);
    tail.add(
      ellipsoid(toon(tieColor), [0.05, 0.05, 0.035]),
      ellipsoid(this.hair, [0.075, 0.11, 0.075], [0, -0.05, 0.07]),
      ellipsoid(this.hair, [0.07, 0.14, 0.065], [0, -0.18, 0.09]),
      ellipsoid(this.hair, [0.04, 0.1, 0.04], [0, -0.3, 0.075]),
    );
    return tail;
  }

  private addCap(color: string): void {
    const material = toon(color);
    const cap = pivot(this.object, [0, 0.05, 0.01]);
    cap.rotation.x = deg(6);
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.302, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5),
      material,
    );
    crown.scale.y = 0.92;
    const brim = tube(material, 0.19, 0.2, 0.018);
    brim.scale.z = 0.95;
    brim.position.set(0, 0.015, -0.27);
    brim.rotation.x = deg(-8);
    cap.add(crown, brim, ellipsoid(material, [0.022, 0.016, 0.022], [0, 0.28, 0]));
  }

  private addHeadband(color: string): void {
    const band = lathe(toon(color), [
      [0.293, -0.024],
      [0.302, 0],
      [0.293, 0.026],
    ]);
    band.position.set(0, 0.095, 0.005);
    band.rotation.x = deg(8);
    band.scale.set(0.985, 1, 1);
    (band.material as THREE.Material).side = THREE.DoubleSide;
    this.object.add(band);
  }

  update(mood: Mood, sway: number, seconds: number): void {
    this.time += seconds;
    const blinking = this.time % BLINK_EVERY < BLINK_SECONDS;
    const open = blinking ? 0.1 : mood === 'effort' ? 0.8 : 1;
    for (const eye of this.eyes) {
      eye.scale.y = open;
      eye.visible = mood !== 'happy';
    }
    for (const eye of this.smilingEyes) eye.visible = mood === 'happy';
    this.brows.forEach((brow, i) => {
      const side = i === 0 ? -1 : 1;
      const tilt = mood === 'effort' ? 16 : mood === 'sad' ? -16 : 0;
      brow.children[0]!.rotation.z = deg(-side * tilt);
    });
    this.smile.visible = mood === 'normal';
    this.frown.visible = mood === 'sad';
    this.openMouth.visible = mood === 'happy' || mood === 'effort';
    if (this.tail) this.tail.rotation.x = sway;
  }
}

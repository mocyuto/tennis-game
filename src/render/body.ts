import * as THREE from 'three';
import { Head } from './head';
import { LOOK_PARTS, type Look } from './look';
import { ellipsoid, lathe, pivot, ring, toon, tube } from './shapes';

export const LEG_LENGTH = 0.44;
const FOOT_HEIGHT = 0.06;
export const HIP_HEIGHT = LEG_LENGTH + FOOT_HEIGHT;

// ウェアの差し色と下の色
const WEAR: Record<Look['wear'], { accent: string; bottom: string }> = {
  white: { accent: '#2f7dd1', bottom: '#27405f' },
  red: { accent: '#ffffff', bottom: '#2c2f3a' },
  blue: { accent: '#ffffff', bottom: '#f3f6f9' },
  green: { accent: '#f6e27a', bottom: '#1f4a3a' },
  yellow: { accent: '#3a3f4b', bottom: '#3a3f4b' },
  purple: { accent: '#ffd9f2', bottom: '#33275a' },
};

export type Arm = { shoulder: THREE.Group; elbow: THREE.Group };
export type Leg = { hip: THREE.Group; knee: THREE.Group; ankle: THREE.Group };

export type Body = {
  object: THREE.Group;
  pelvis: THREE.Group;
  // 脚全体の向き
  lower: THREE.Group;
  torso: THREE.Group;
  head: Head;
  racketArm: Arm;
  offArm: Arm;
  wrist: THREE.Group;
  racket: THREE.Group;
  legs: [Leg, Leg];
  skirt: Skirt | null;
};

const SKIRT_TOP = 0.03;
const SKIRT_LENGTH = 0.18;

// 腰の太さを保ち、裾だけが前後に広がるスカート
class Skirt {
  readonly object = new THREE.Group();
  private readonly cloth: THREE.Mesh;
  private readonly hem: THREE.Mesh;
  private readonly depths: number[] = [];

  constructor(material: THREE.Material, trim: THREE.Material) {
    const profile = Array.from({ length: 9 }, (_, i): [number, number] => [
      0.165 + 0.097 * (i / 8) ** 0.8,
      SKIRT_TOP - (SKIRT_LENGTH * i) / 8,
    ]);
    material.side = THREE.DoubleSide;
    this.cloth = lathe(material, profile);
    this.hem = ring(trim, 0.262, 0.008, SKIRT_TOP - SKIRT_LENGTH);
    const position = this.cloth.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) this.depths.push(position.getZ(i));
    this.object.add(this.cloth, this.hem);
  }

  spread(amount: number): void {
    const position = this.cloth.geometry.getAttribute('position');
    this.depths.forEach((z, i) => {
      const down = Math.max(0, SKIRT_TOP - position.getY(i)) / SKIRT_LENGTH;
      position.setZ(i, z * (0.86 + amount * Math.sqrt(down)));
    });
    position.needsUpdate = true;
    this.hem.scale.y = 0.86 + amount;
  }
}

function createRacket(color: string): THREE.Group {
  const racket = new THREE.Group();
  const frame = toon(color);
  const grip = tube(toon('#2a2d36'), 0.017, 0.02, 0.15, 0.05);
  const throat = tube(frame, 0.012, 0.014, 0.12, -0.1);
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.015, 10, 36), frame);
  const strings = new THREE.Mesh(
    new THREE.CircleGeometry(0.133, 36),
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  for (const part of [hoop, strings]) {
    part.position.y = -0.38;
    part.scale.y = 1.22;
  }
  racket.add(grip, throat, hoop, strings);
  return racket;
}

export function createBody(look: Look): Body {
  const color = LOOK_PARTS.wear.choices[look.wear].color!;
  const skin = toon(LOOK_PARTS.skin.choices[look.skin].color!);
  const shirt = toon(color);
  const accent = toon(WEAR[look.wear].accent);
  const bottom = toon(WEAR[look.wear].bottom);
  const white = toon('#ffffff');

  const object = new THREE.Group();
  const pelvis = pivot(object, [0, HIP_HEIGHT, 0]);
  const lower = pivot(pelvis, [0, 0, 0]);
  const torso = pivot(pelvis, [0, 0.02, 0]);

  // 裾が少し広がるポロシャツ
  const trunk = new THREE.Group();
  trunk.scale.z = 0.8;
  trunk.add(
    lathe(shirt, [
      [0, 0.0],
      [0.178, 0.0],
      [0.172, 0.06],
      [0.158, 0.16],
      [0.162, 0.26],
      [0.15, 0.34],
      [0.105, 0.39],
      [0.06, 0.41],
      [0, 0.41],
    ]),
    ring(accent, 0.175, 0.011, 0.02),
    lathe(accent, [
      [0.1605, 0.2],
      [0.1645, 0.23],
      [0.1645, 0.26],
    ]),
  );
  torso.add(trunk, ring(accent, 0.075, 0.02, 0.4), tube(skin, 0.055, 0.06, 0.08, 0.46));

  const head = new Head(look, look.wear === 'white' ? WEAR.white.accent : color);
  head.object.position.y = 0.68;
  torso.add(head.object);

  const createArm = (side: 1 | -1): Arm => {
    const shoulder = pivot(torso, [side * 0.165, 0.335, 0]);
    const sleeve = tube(shirt, 0.058, 0.075, 0.12, 0.025);
    shoulder.add(
      ellipsoid(shirt, [0.062, 0.055, 0.062]),
      sleeve,
      ring(accent, 0.07, 0.009, -0.09),
      tube(skin, 0.042, 0.038, 0.17),
    );
    const elbow = pivot(shoulder, [0, -0.17, 0]);
    elbow.add(
      ellipsoid(skin, [0.039, 0.039, 0.039]),
      tube(skin, 0.038, 0.033, 0.16),
      tube(accent, 0.043, 0.043, 0.045, -0.1),
      ellipsoid(skin, [0.05, 0.052, 0.05], [0, -0.185, 0]),
    );
    return { shoulder, elbow };
  };
  const racketArm = createArm(1);
  const offArm = createArm(-1);
  const wrist = pivot(racketArm.elbow, [0, -0.185, 0]);
  const racket = createRacket(look.wear === 'white' ? WEAR.white.accent : color);
  wrist.add(racket);

  const createLeg = (side: 1 | -1): Leg => {
    const hip = pivot(lower, [side * 0.085, 0, 0]);
    const knee = pivot(hip, [0, -LEG_LENGTH / 2, 0]);
    const ankle = pivot(knee, [0, -LEG_LENGTH / 2, 0]);
    hip.add(tube(skin, 0.068, 0.056, LEG_LENGTH / 2));
    if (look.bottoms === 'shorts') {
      hip.add(tube(bottom, 0.088, 0.1, 0.16, 0.02), ring(accent, 0.099, 0.007, -0.135));
    } else {
      // スカートの下のインナー
      hip.add(tube(bottom, 0.076, 0.066, 0.17, 0.01));
    }
    knee.add(
      ellipsoid(skin, [0.056, 0.056, 0.056]),
      tube(skin, 0.055, 0.046, LEG_LENGTH / 2),
      tube(white, 0.053, 0.05, 0.085, -0.135),
    );
    ankle.add(
      ellipsoid(white, [0.068, 0.055, 0.075], [0, -0.005, 0.01]),
      ellipsoid(white, [0.07, 0.045, 0.085], [0, -0.02, -0.065]),
      ellipsoid(accent, [0.074, 0.02, 0.13], [0, -0.045, -0.03]),
      ellipsoid(accent, [0.045, 0.014, 0.03], [0, 0.014, -0.075]),
    );
    return { hip, knee, ankle };
  };

  const waist = lathe(bottom, [
    [0, -0.06],
    [0.13, -0.05],
    [0.17, 0.0],
    [0.16, 0.04],
  ]);
  waist.scale.z = 0.82;
  lower.add(waist);
  const skirt = look.bottoms === 'skirt' ? new Skirt(bottom, accent) : null;
  if (skirt) lower.add(skirt.object);

  return {
    object,
    pelvis,
    lower,
    torso,
    head,
    racketArm,
    offArm,
    wrist,
    racket,
    legs: [createLeg(1), createLeg(-1)],
    skirt,
  };
}

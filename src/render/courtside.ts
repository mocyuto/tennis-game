import * as THREE from 'three';
import { HALF_LENGTH, SERVICE_LINE } from '../core/court';
import { instances, type Block, type Size } from './shapes';

// 選手が走れる範囲 (core/player.ts) の外側。審判台だけは、選手が入らないネットの真横
const UMPIRE_X = -6.7;
const SIDE_X = 8.9;
// 奥に立つ線審。相手選手と重なって見えない、左右の隅
const BACK = { x: 6.4, z: -19.8 };

const SEAT_HEIGHT = 0.46;
const UMPIRE_SEAT_HEIGHT = 1.85;
const STANDING_HIP = 0.88;

// 球と弾道が見分けられるよう、黄色や鮮やかな色を避けた配色
const FRAME = '#c9d3dc';
const SEAT = '#2f6fb3';
const UMPIRE_SHIRT = '#c3cfdc';
const JUDGE_SHIRT = '#8fb0d4';
const TROUSERS = '#33415a';
const SHOES = '#d5dae0';
const CAP = '#1c3154';
const TOWEL = '#d9dee4';
const BAG = '#9c4146';
const COOLER = '#b9c4ce';
const SKINS = ['#cda58a', '#95684c', '#b98d70', '#6b4836'];

const GEOMETRIES = {
  box: () => new THREE.BoxGeometry(),
  ball: () => new THREE.SphereGeometry(1, 14, 10),
  dome: () => new THREE.SphereGeometry(1, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2),
  tube: () => new THREE.CylinderGeometry(1, 1, 1, 10),
  shadow: () => new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
};
type Part = Block & { shape: keyof typeof GEOMETRIES };

const UP = new THREE.Vector3(0, 1, 0);

const part = (shape: Part['shape'], size: Size, at: Size, color: string): Part => ({ shape, size, at, color });

const shadow = (width: number, depth: number, z = 0): Part =>
  part('shadow', [width / 2, 1, depth / 2], [0, 0.005, z], '#000000');

// 2点を結ぶ棒。toの端は丸い関節
function limb(from: Size, to: Size, radius: number, color: string): Part[] {
  const start = new THREE.Vector3(...from);
  const along = new THREE.Vector3(...to).sub(start);
  const length = along.length();
  const turn = new THREE.Quaternion().setFromUnitVectors(UP, along.clone().normalize());
  const at = start.addScaledVector(along, 0.5).toArray();
  return [
    { ...part('tube', [radius, length, radius], at, color), turn },
    part('ball', [radius, radius, radius], to, color),
  ];
}

// z > 0 を向いて原点に置いた物の、向きと位置の変更
function place(parts: Part[], x: number, z: number, facing: number): Part[] {
  const spin = new THREE.Quaternion().setFromAxisAngle(UP, facing);
  const offset = new THREE.Vector3(x, 0, z);
  return parts.map((p) => ({
    ...p,
    at: new THREE.Vector3(...p.at).applyQuaternion(spin).add(offset).toArray(),
    turn: spin.clone().multiply(p.turn ?? new THREE.Quaternion()),
  }));
}

// 腰の高さを基準にした人。座っていれば手はひざの上、立っていれば体の後ろ
function person(hip: number, seated: boolean, shirt: string, skin: string): Part[] {
  const parts = [
    part('ball', [0.17, 0.13, 0.14], [0, hip, 0], TROUSERS),
    part('ball', [0.2, 0.32, 0.14], [0, hip + 0.32, 0], shirt),
    part('tube', [0.05, 0.12, 0.05], [0, hip + 0.64, 0], skin),
    part('ball', [0.115, 0.14, 0.125], [0, hip + 0.78, 0.01], skin),
    part('dome', [0.13, 0.13, 0.14], [0, hip + 0.81, 0], CAP),
    part('box', [0.17, 0.02, 0.12], [0, hip + 0.82, 0.17], CAP),
  ];
  for (const side of [-1, 1]) {
    const shoulder: Size = [side * 0.19, hip + 0.52, 0];
    const elbow: Size = [side * 0.27, hip + 0.26, seated ? 0.08 : -0.08];
    const hand: Size = seated ? [side * 0.13, hip + 0.1, 0.36] : [side * 0.05, hip + 0.1, -0.17];
    const knee: Size = [side * 0.11, seated ? hip : hip / 2, seated ? 0.42 : 0.02];
    const ankle: Size = [side * 0.12, seated ? hip - 0.44 : 0.08, seated ? 0.44 : 0];
    parts.push(
      part('ball', [0.075, 0.075, 0.075], shoulder, shirt),
      ...limb(shoulder, elbow, 0.055, shirt),
      ...limb(elbow, hand, 0.04, skin),
      ...limb([side * 0.09, hip, 0], knee, 0.08, TROUSERS),
      ...limb(knee, ankle, 0.06, TROUSERS),
      part('ball', [0.055, 0.05, 0.13], [ankle[0], ankle[1] - 0.03, ankle[2] + 0.06], SHOES),
    );
  }
  return parts;
}

function chair(): Part[] {
  const parts = [
    shadow(0.66, 0.7),
    part('box', [0.5, 0.05, 0.46], [0, SEAT_HEIGHT - 0.03, 0], SEAT),
    part('box', [0.5, 0.36, 0.02], [0, SEAT_HEIGHT + 0.32, -0.24], SEAT),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      ...limb([side * 0.23, 0, 0.2], [side * 0.23, SEAT_HEIGHT - 0.04, 0.2], 0.02, FRAME),
      ...limb([side * 0.23, 0, -0.24], [side * 0.23, SEAT_HEIGHT + 0.5, -0.24], 0.02, FRAME),
    );
  }
  return parts;
}

// はしごを上って座る、高い審判台
function umpireChair(): Part[] {
  const top = UMPIRE_SEAT_HEIGHT;
  const parts = [
    shadow(1.2, 1.7, 0.08),
    part('box', [0.6, 0.06, 0.52], [0, top - 0.03, 0], SEAT),
    part('box', [0.6, 0.55, 0.05], [0, top + 0.36, -0.26], SEAT),
    part('box', [0.62, 0.05, 0.3], [0, top - 0.48, 0.5], SEAT),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      ...limb([side * 0.42, 0, 0.66], [side * 0.3, top - 0.03, 0.26], 0.035, FRAME),
      ...limb([side * 0.42, 0, -0.5], [side * 0.3, top - 0.03, -0.26], 0.035, FRAME),
      ...limb([side * 0.41, 0.3, 0.6], [side * 0.41, 0.3, -0.46], 0.025, FRAME),
      ...limb([side * 0.33, top + 0.24, -0.26], [side * 0.33, top + 0.24, 0.26], 0.03, FRAME),
      ...limb([side * 0.33, top - 0.03, 0.24], [side * 0.33, top + 0.24, 0.24], 0.025, FRAME),
    );
  }
  for (const y of [0.3, 0.65, 1]) {
    const half = 0.42 - (0.12 * y) / top;
    const z = 0.66 - (0.4 * y) / top;
    parts.push(...limb([-half, y, z], [half, y, z], 0.025, FRAME));
  }
  return parts;
}

const seated = (seat: number, shirt: string, skin: string) => person(seat + 0.09, true, shirt, skin);

// 選手1人分の休む場所。椅子2つと、タオル、かばん、飲み物の箱
const playerSeats = (z: number, end: 1 | -1): Part[] => [
  ...place(chair(), -SIDE_X, z - 0.35, Math.PI / 2),
  ...place(chair(), -SIDE_X, z + 0.35, Math.PI / 2),
  part('box', [0.3, 0.03, 0.34], [-SIDE_X, SEAT_HEIGHT + 0.01, z + 0.35 * end], TOWEL),
  part('box', [0.34, 0.3, 0.8], [-SIDE_X, 0.15, z + 1.25 * end], BAG),
  part('box', [0.42, 0.4, 0.42], [-SIDE_X, 0.2, z - end], COOLER),
];

// 線の延長上に座る線審と、奥に立つ線審。手前の後ろは、カメラをふさぐため無人
function lineJudges(): Part[] {
  const sides = [-1, 1].flatMap((side) =>
    [-HALF_LENGTH, -SERVICE_LINE, SERVICE_LINE, HALF_LENGTH].map((z) => ({ x: side * SIDE_X, z, side })),
  );
  return [
    ...sides.flatMap(({ x, z, side }, i) =>
      place([...chair(), ...seated(SEAT_HEIGHT, JUDGE_SHIRT, SKINS[i % SKINS.length]!)], x, z, (-side * Math.PI) / 2),
    ),
    ...[-1, 1].flatMap((side, i) =>
      place([shadow(0.6, 0.5), ...person(STANDING_HIP, false, JUDGE_SHIRT, SKINS[i]!)], side * BACK.x, BACK.z, 0),
    ),
  ];
}

// コートサイドの審判台、審判、椅子。選手や球と同じ奥行きで描く、動かない物
export function createCourtside(): THREE.Object3D {
  const umpire = [...umpireChair(), ...seated(UMPIRE_SEAT_HEIGHT, UMPIRE_SHIRT, SKINS[0]!)];
  const parts = [
    ...place(umpire, UMPIRE_X, 0, Math.PI / 2),
    ...playerSeats(2.4, 1),
    ...playerSeats(-2.4, -1),
    ...lineJudges(),
  ];
  const shade = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
  return new THREE.Group().add(
    ...Object.entries(GEOMETRIES).map(([shape, geometry]) =>
      instances(geometry(), parts.filter((p) => p.shape === shape), shape === 'shadow' ? shade : undefined),
    ),
  );
}

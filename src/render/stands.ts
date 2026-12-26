import * as THREE from 'three';
import { toon, type Size } from './shapes';

// 選手が走れる範囲より外側の壁の位置
const WALL_X = 11;
const WALL_Z = 21;
const WALL_HEIGHT = 1.1;

const ROWS = 10;
const ROW_DEPTH = 1;
const ROW_RISE = 0.65;
const FIRST_ROW_HEIGHT = 0.6;
const SEAT_WIDTH = 0.9;
const OCCUPANCY = 0.86;

// 昼の屋外の色。球と弾道が見分けられるよう、中間の明るさで彩度は控えめ
const SKY = '#3a8dd4';
const FLOOR = '#2f6096';
const WALL = '#1f4f8c';
const WALL_TOP = '#9db7d2';
const STEPS = ['#6f8198', '#7b8da4'];
const SHIRTS = ['#a3626a', '#5b7fae', '#64907a', '#4f8c96', '#8474a8', '#a6afba', '#4c5f7d'];
const SKINS = ['#cda58a', '#b98d70', '#95684c', '#6b4836'];
const HAIRS = ['#2b2730', '#5a3d2c', '#94784f', '#84473a', '#8a92a0'];

type Block = { size: Size; at: Size; color: string };

const pick = (colors: string[]) => colors[Math.floor(Math.random() * colors.length)]!;

function instances(geometry: THREE.BufferGeometry, blocks: Block[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, toon('#ffffff'), blocks.length);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  blocks.forEach(({ size, at, color: name }, i) => {
    mesh.setMatrixAt(i, matrix.makeScale(...size).setPosition(...at));
    mesh.setColorAt(i, color.set(name));
  });
  return mesh;
}

// 1辺分の観客席。壁が z = 0、客席が z < 0。上の段ほど長い、角まで続く形
function createStand(halfWidth: number): THREE.Group {
  const blocks: Block[] = [
    { size: [halfWidth * 2, WALL_HEIGHT, 0.2], at: [0, WALL_HEIGHT / 2, 0], color: WALL },
    { size: [halfWidth * 2, 0.1, 0.3], at: [0, WALL_HEIGHT, 0], color: WALL_TOP },
  ];
  const bodies: Block[] = [];
  const heads: Block[] = [];
  const hairs: Block[] = [];

  for (let row = 0; row < ROWS; row++) {
    const half = halfWidth + row * ROW_DEPTH;
    const top = FIRST_ROW_HEIGHT + row * ROW_RISE;
    const z = -(row + 0.5) * ROW_DEPTH;
    blocks.push({
      // 角のすき間を埋める長さ
      size: [(half + ROW_DEPTH) * 2, top, ROW_DEPTH],
      at: [0, top / 2, z],
      color: STEPS[row % STEPS.length]!,
    });
    // 前後の段で席を半分ずらした配置
    for (let x = -half + (row % 2 ? 0.8 : 0.3) * SEAT_WIDTH; x < half; x += SEAT_WIDTH) {
      if (Math.random() > OCCUPANCY) continue;
      const at = x + (Math.random() - 0.5) * 0.3;
      const y = top + Math.random() * 0.1;
      bodies.push({ size: [0.31, 0.36, 0.24], at: [at, y + 0.28, z], color: pick(SHIRTS) });
      heads.push({ size: [0.23, 0.22, 0.22], at: [at, y + 0.78, z], color: pick(SKINS) });
      hairs.push({ size: [0.25, 0.2, 0.25], at: [at, y + 0.82, z - 0.03], color: pick(HAIRS) });
    }
  }

  const stand = new THREE.Group();
  stand.add(
    instances(new THREE.BoxGeometry(), blocks),
    instances(new THREE.SphereGeometry(1, 8, 5), bodies),
    instances(new THREE.SphereGeometry(1, 8, 6), heads),
    instances(new THREE.SphereGeometry(1, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), hairs),
  );
  return stand;
}

// コートを囲む観客席。球や選手より先に描く背景
export class Stands {
  readonly root = new THREE.Scene();
  private readonly stands: THREE.Group[];

  constructor() {
    this.root.background = new THREE.Color(SKY);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 120),
      new THREE.MeshBasicMaterial({ color: FLOOR }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;

    this.stands = ([
      [0, -WALL_Z, 0, WALL_X],
      [0, WALL_Z, Math.PI, WALL_X],
      [-WALL_X, 0, Math.PI / 2, WALL_Z],
      [WALL_X, 0, -Math.PI / 2, WALL_Z],
    ] as const).map(([x, z, turn, halfWidth]) => {
      const stand = createStand(halfWidth);
      stand.position.set(x, 0, z);
      stand.rotation.y = turn;
      stand.updateMatrixWorld();
      return stand;
    });

    const sun = new THREE.DirectionalLight('#ffffff', 1.8);
    sun.position.set(6, 14, 8);
    this.root.add(floor, new THREE.HemisphereLight('#e8f2ff', '#5f7488', 1.7), sun, ...this.stands);
  }

  // 視点の手前をふさぐ辺は非表示
  update(camera: THREE.Camera): void {
    for (const stand of this.stands) {
      stand.visible = stand.worldToLocal(camera.position.clone()).z > 0;
    }
  }
}

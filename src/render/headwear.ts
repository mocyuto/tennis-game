import * as THREE from 'three';
import type { Look } from './look';

const BAND_Y = 0.125;
const BAND_HEIGHT = 0.034;
const BRIM_ANGLE = 1.15;
// 輪の半径に対する、つばの長さ
const BRIM_LENGTH = 0.6;

// 髪の上から巻く輪の、横と前後の半径と中心
type Fit = { x: number; z: number; center: number };
const PONY: Fit = { x: 0.127, z: 0.144, center: 0.005 };
const FIT: Record<Look['model'], Record<Look['hairStyle'], Fit>> = {
  boy: { short: { x: 0.133, z: 0.142, center: -0.007 }, ponytail: PONY },
  girl: { short: { x: 0.136, z: 0.149, center: 0.001 }, ponytail: PONY },
};

// 前へ向かって張り出し、両端が下がるつば
function createBrim(material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(1, 1, 24, 6);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const angle = position.getX(i) * 2 * BRIM_ANGLE;
    const across = angle / BRIM_ANGLE;
    // 両端で0になる張り出し
    const out = (position.getY(i) + 0.5) * Math.max(0, Math.cos((across * Math.PI) / 2)) ** 0.6;
    const radius = 1 + BRIM_LENGTH * out;
    const drop = (0.018 + 0.03 * across ** 2) * out;
    position.setXYZ(i, Math.sin(angle) * radius, -BAND_HEIGHT * 0.4 - drop, -Math.cos(angle) * radius);
  }
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

// 頭の骨を原点にしたヘアバンドとサンバイザー
export class Headwear {
  readonly object = new THREE.Group();
  private readonly brim: THREE.Mesh;

  constructor(material: THREE.Material) {
    material.side = THREE.DoubleSide;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 1, BAND_HEIGHT, 40, 1, true), material);
    this.brim = createBrim(material);
    this.object.add(band, this.brim);
    // 後ろを下げた、額に沿う傾き
    this.object.rotation.x = 0.12;
  }

  wear({ headwear, hairStyle, model }: Look): void {
    const { x, z, center } = FIT[model][hairStyle];
    this.object.visible = headwear !== 'none';
    this.brim.visible = headwear === 'visor';
    this.object.position.set(0, BAND_Y, center);
    this.object.scale.set(x, 1, z);
  }
}

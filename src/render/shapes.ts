import * as THREE from 'three';

// 影の境目をはっきりさせる3段階の明るさ
const STEPS = new THREE.DataTexture(new Uint8Array([150, 215, 255]), 3, 1, THREE.RedFormat);
STEPS.needsUpdate = true;

export const toon = (color: string): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: STEPS });

export type Size = [number, number, number];

// 上の半径、下の半径、長さ。原点から下向き
export function tube(
  material: THREE.Material,
  top: number,
  bottom: number,
  length: number,
  y = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, length, 20), material);
  mesh.position.y = y - length / 2;
  return mesh;
}

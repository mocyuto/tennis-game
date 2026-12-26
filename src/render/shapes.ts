import * as THREE from 'three';

// 影の境目をはっきりさせる3段階の明るさ
const STEPS = new THREE.DataTexture(new Uint8Array([150, 215, 255]), 3, 1, THREE.RedFormat);
STEPS.needsUpdate = true;

export const toon = (color: string): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: STEPS });

export type Size = [number, number, number];

export function ellipsoid(material: THREE.Material, size: Size, at: Size = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), material);
  mesh.scale.set(...size);
  mesh.position.set(...at);
  return mesh;
}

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

// [半径, 高さ] の輪郭を回した立体
export function lathe(material: THREE.Material, profile: [number, number][]): THREE.Mesh {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.Mesh(new THREE.LatheGeometry(points, 28), material);
}

export function ring(material: THREE.Material, radius: number, thickness: number, y: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, thickness, 10, 32), material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

export function pivot(parent: THREE.Object3D, at: Size): THREE.Group {
  const group = new THREE.Group();
  group.position.set(...at);
  group.rotation.order = 'YXZ';
  parent.add(group);
  return group;
}

export function disposeAll(object: THREE.Object3D): void {
  object.removeFromParent();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    for (const material of [child.material].flat()) material.dispose();
  });
}

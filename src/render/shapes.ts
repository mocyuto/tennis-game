import * as THREE from 'three';

// 影の境目をはっきりさせる3段階の明るさ
const STEPS = new THREE.DataTexture(new Uint8Array([150, 215, 255]), 3, 1, THREE.RedFormat);
STEPS.needsUpdate = true;

export const toon = (color: string): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: STEPS });

export type Size = [number, number, number];
export type Block = { size: Size; at: Size; color: string; turn?: THREE.Quaternion };

const UPRIGHT = new THREE.Quaternion();

// 同じ形をまとめて描くメッシュ
export function instances(
  geometry: THREE.BufferGeometry,
  blocks: Block[],
  material: THREE.Material = toon('#ffffff'),
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, blocks.length);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  blocks.forEach(({ size, at, color: name, turn = UPRIGHT }, i) => {
    mesh.setMatrixAt(i, matrix.compose(position.set(...at), turn, scale.set(...size)));
    mesh.setColorAt(i, color.set(name));
  });
  return mesh;
}

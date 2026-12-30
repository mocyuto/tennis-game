import * as THREE from 'three';

// 影の境目をはっきりさせる3段階の明るさ
const STEPS = new THREE.DataTexture(new Uint8Array([150, 215, 255]), 3, 1, THREE.RedFormat);
STEPS.needsUpdate = true;

export const toon = (color: string): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: STEPS });

export type Size = [number, number, number];

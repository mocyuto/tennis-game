import * as THREE from 'three';
import { toon, tube } from './shapes';

export const RACKET_CENTER_Y = -0.375;
const HOOP = { x: 0.118, y: 0.15 };

// 握る位置を原点に、-yへ伸びるラケット
export function createRacket(frame: THREE.Material): THREE.Group {
  const racket = new THREE.Group();
  racket.add(tube(toon('#2b2c34'), 0.0155, 0.018, 0.17, 0.085), tube(frame, 0.0165, 0.0165, 0.02, -0.08));
  for (const side of [1, -1]) {
    const throat = tube(frame, 0.008, 0.009, 0.15, 0.075);
    const arm = new THREE.Group();
    arm.position.set(side * 0.028, -0.165, 0);
    arm.rotation.z = side * 0.32;
    arm.add(throat);
    racket.add(arm);
  }
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(HOOP.x, 0.0095, 10, 48), frame);
  hoop.position.y = RACKET_CENTER_Y;
  hoop.scale.y = 1.3;

  const points: number[] = [];
  for (let i = -7; i <= 7; i++) {
    const at = i / 8;
    const end = Math.sqrt(1 - at * at);
    points.push(at * HOOP.x, RACKET_CENTER_Y - end * HOOP.y, 0, at * HOOP.x, RACKET_CENTER_Y + end * HOOP.y, 0);
    points.push(-end * HOOP.x, RACKET_CENTER_Y + at * HOOP.y, 0, end * HOOP.x, RACKET_CENTER_Y + at * HOOP.y, 0);
  }
  const strings = new THREE.BufferGeometry();
  strings.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  racket.add(hoop, new THREE.LineSegments(strings, new THREE.LineBasicMaterial({ color: '#f4f6f0' })));
  return racket;
}

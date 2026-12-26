import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { Vec3 } from '../core/vec';

const MAX_SEGMENTS = 1500;

// 打球のたびに描き直す弾道の線
export class Trail {
  readonly object: Line2;
  private readonly material = new LineMaterial({ linewidth: 4 });
  private readonly data: THREE.InstancedInterleavedBuffer;
  private last: Vec3 | null = null;
  private count = 0;

  constructor() {
    const geometry = new LineGeometry();
    geometry.setPositions(new Float32Array((MAX_SEGMENTS + 1) * 3));
    const start = geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
    this.data = start.data as THREE.InstancedInterleavedBuffer;
    this.data.setUsage(THREE.DynamicDrawUsage);
    this.object = new Line2(geometry, this.material);
    // 線の範囲が毎フレーム変わるため、画面外判定は不使用
    this.object.frustumCulled = false;
    this.clear();
  }

  clear(): void {
    this.last = null;
    this.count = 0;
    this.object.visible = false;
  }

  begin(from: Vec3, color: string): void {
    this.clear();
    this.last = from;
    this.material.color.set(color);
  }

  add(to: Vec3): void {
    if (!this.last || this.count >= MAX_SEGMENTS) return;
    const { last } = this;
    this.data.array.set([last.x, last.y, last.z, to.x, to.y, to.z], this.count * 6);
    this.data.needsUpdate = true;
    this.last = to;
    this.count++;
    this.object.geometry.instanceCount = this.count;
    this.object.visible = true;
  }
}

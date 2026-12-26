import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { BALL_RADIUS, STEPS_PER_SECOND, type Flight } from '../core/ball';
import { lerp } from '../core/vec';

// 遠くの球も見えるよう、実物より大きく表示
const BALL_SCALE = 2.2;

// 1打分の球、弾道の線、最初の着地点
export class ShotView {
  readonly object = new THREE.Group();
  private readonly ball: THREE.Mesh;
  private readonly trail: Line2;
  private readonly mark: THREE.Mesh;
  private readonly flight: Flight;
  private elapsed = 0;

  constructor(flight: Flight, color: string) {
    this.flight = flight;
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS * BALL_SCALE, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#e6ff3f' }),
    );

    const geometry = new LineGeometry();
    geometry.setPositions(flight.points.flatMap((p) => [p.x, p.y, p.z]));
    this.trail = new Line2(geometry, new LineMaterial({ color, linewidth: 4 }));

    this.mark = new THREE.Mesh(
      new THREE.CircleGeometry(0.16, 24),
      new THREE.MeshBasicMaterial({ color }),
    );
    this.mark.rotation.x = -Math.PI / 2;
    const landing = flight.bounces[0]?.position;
    if (landing) this.mark.position.set(landing.x, 0.02, landing.z);

    this.object.add(this.trail, this.mark, this.ball);
    this.update(0);
  }

  update(seconds: number): void {
    this.elapsed += seconds;
    const { points, bounces } = this.flight;
    const last = points.length - 1;
    const progress = Math.min(this.elapsed * STEPS_PER_SECOND, last);
    const step = Math.floor(progress);
    const from = points[step]!;
    const at = lerp(from, points[Math.min(step + 1, last)]!, progress - step);

    this.ball.position.set(at.x, at.y, at.z);
    this.ball.visible = progress < last;
    this.trail.geometry.instanceCount = step;
    this.mark.visible = bounces[0] !== undefined && progress >= bounces[0].step;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const mesh of [this.ball, this.trail, this.mark]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

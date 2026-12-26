import * as THREE from 'three';
import type { AimPoint } from '../core/aim';
import { createCourt } from './court';
import { Stands } from './stands';

// 描画の土台。コート、観客席、カメラ、狙いの印
export class CourtScene {
  readonly root = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly stands = new Stands();
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly aimMark: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.autoClear = false;
    this.root.add(createCourt());

    const sun = new THREE.DirectionalLight('#ffffff', 2);
    sun.position.set(6, 14, 8);
    this.root.add(new THREE.HemisphereLight('#dfeaff', '#3a4a5c', 2), sun);

    this.aimMark = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.5, 32),
      new THREE.MeshBasicMaterial(),
    );
    this.aimMark.rotation.x = -Math.PI / 2;
    this.root.add(this.aimMark);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setAim(aim: AimPoint | null, color = '#ffffff'): void {
    this.aimMark.visible = aim !== null;
    if (aim) this.aimMark.position.set(aim.x, 0.03, aim.z);
    this.aimMark.material.color.set(color);
  }

  // 画面上の位置に対応するコート上の座標。空を指す場合はnull
  pick({ x, y }: { x: number; y: number }): AimPoint | null {
    const rect = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((x - rect.left) / rect.width) * 2 - 1,
      -((y - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, new THREE.Vector3());
    return hit && { x: hit.x, z: hit.z };
  }

  // 画面の横位置に対応する、奥行きzでのコート上のx座標
  pickX(clientX: number, z: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.camera.updateMatrixWorld();
    const matrix = new THREE.Matrix4().multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    const at = (x: number) => new THREE.Vector4(x, 0, z, 1).applyMatrix4(matrix);
    const origin = at(0);
    const step = at(1).sub(origin);
    return (ratio * origin.w - origin.x) / (step.x - ratio * step.w);
  }

  start(onFrame: (seconds: number) => void): void {
    let previous = performance.now();
    this.renderer.setAnimationLoop(() => {
      const now = performance.now();
      // タブ復帰時の早送り防止
      const seconds = Math.min(0.1, (now - previous) / 1000);
      previous = now;
      onFrame(seconds);
      this.render();
    });
  }

  // 奥行きを消してから球と選手を重ね、観客席に隠れるのを防止
  private render(): void {
    this.stands.update(this.camera);
    this.renderer.render(this.stands.root, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.root, this.camera);
  }

  private resize(): void {
    const { innerWidth: width, innerHeight: height } = window;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}

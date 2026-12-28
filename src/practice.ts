import * as THREE from 'three';
import { bounceCue, hitCue, type Cue } from './audio/cues';
import type { Sound } from './audio/sound';
import { aimShot, clampAim, type AimPoint } from './core/aim';
import { STEPS_PER_SECOND, simulateFlight, summarizeFlight, type Flight } from './core/ball';
import { HALF_LENGTH } from './core/court';
import { SHOTS, SHOT_TYPES, type ShotType } from './core/shots';
import { length, type Vec3 } from './core/vec';
import type { Controls } from './input/controls';
import { isUpright } from './input/device';
import type { CourtScene } from './render/scene';
import { ShotView } from './render/shotView';
import { SHOT_COLORS } from './render/style';
import { PracticePanel, type CameraMode, type PanelState } from './ui/practicePanel';

const BOUNCES_SHOWN = 3;
const TRAILS_KEPT = 8;
const CAMERAS: Record<CameraMode, { from: [number, number, number]; to: [number, number, number] }> = {
  behind: { from: [0, 8, 21.5], to: [0, 0, -1.5] },
  side: { from: [38, 7, 1], to: [0, 2, 1] },
};

function hitPosition(type: ShotType): Vec3 {
  if (SHOTS[type].serve) return { x: 0.8, y: 2.7, z: HALF_LENGTH };
  return { x: 0, y: type === 'flat' ? 1.5 : 0.9, z: type === 'drop' ? 6 : HALF_LENGTH };
}

// 打ってから各バウンドまでの秒数と音
const bounceCues = ({ points, bounces }: Flight): { wait: number; cues: Cue[] }[] =>
  bounces.map(({ step, position }) => {
    const fall = (points[step - 2]?.y ?? 0) - (points[step - 1]?.y ?? 0);
    return { wait: step / STEPS_PER_SECOND, cues: bounceCue(position, fall * STEPS_PER_SECOND) };
  });

// 球種ごとの弾道を打ち比べる画面
export class Practice {
  private readonly state: PanelState = {
    shot: 'topspin',
    power: 0,
    camera: 'behind',
    keepTrails: false,
  };
  private readonly panel: PracticePanel;
  private shots: { view: ShotView; bounces: ReturnType<typeof bounceCues> }[] = [];
  private aim: AimPoint = { x: 2, z: -9.5 };
  private active = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly scene: CourtScene,
    private readonly controls: Controls,
    private readonly sound: Sound,
    onClose: () => void,
  ) {
    this.panel = new PracticePanel(root, this.state, () => this.trim(), onClose);
    window.addEventListener('keydown', (event) => {
      if (!this.active || event.ctrlKey || event.metaKey || event.altKey) return;
      const shot = SHOT_TYPES[Number(event.key) - 1];
      if (shot) this.panel.update({ shot });
    });
  }

  setActive(active: boolean): void {
    this.active = active;
    this.root.hidden = !active;
    if (!active) this.trim(0);
  }

  update(seconds: number): void {
    const { shot, camera } = this.state;
    const { from, to } = CAMERAS[camera];
    const { camera: view } = this.scene;
    view.position.set(...from);
    view.lookAt(...to);
    // 縦向きのスマホでも、コートの横幅が収まる距離
    if (isUpright()) view.translateZ(view.position.distanceTo(new THREE.Vector3(...to)) * (1 / view.aspect - 1));

    if (this.controls.pointer) this.aim = this.scene.pick(this.controls.pointer) ?? this.aim;
    this.scene.setAim(clampAim(shot, hitPosition(shot), this.aim), SHOT_COLORS[shot]);
    // 数字キーは球種の変更に使うため、クリックのみで打つ
    if (this.controls.takeClick()) this.hit();
    for (const { view, bounces } of this.shots) {
      view.update(seconds);
      for (const bounce of bounces) bounce.wait -= seconds;
      while (bounces[0] && bounces[0].wait <= 0) {
        bounces.shift()!.cues.forEach((cue) => this.sound.play(cue));
      }
    }
  }

  private hit(): void {
    const { shot, power } = this.state;
    const from = hitPosition(shot);
    const launch = aimShot(shot, power, from, clampAim(shot, from, this.aim));
    const flight = simulateFlight(launch, BOUNCES_SHOWN);
    const view = new ShotView(flight, SHOT_COLORS[shot]);
    this.shots.push({ view, bounces: bounceCues(flight) });
    this.sound.play(hitCue(shot, from, launch.velocity));
    this.scene.root.add(view.object);
    this.trim();
    this.panel.showResult({ speedKmh: length(launch.velocity) * 3.6, ...summarizeFlight(flight) });
  }

  private trim(keep = this.state.keepTrails ? TRAILS_KEPT : 1): void {
    while (this.shots.length > keep) this.shots.shift()!.view.dispose();
  }
}

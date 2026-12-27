import * as THREE from 'three';
import { BALL_RADIUS, STEPS_PER_SECOND } from '../core/ball';
import { HALF_LENGTH } from '../core/court';
import {
  REACH,
  SERVE_HEIGHT,
  endOf,
  isForehand,
  predictLanding,
  timeOf,
  type MatchState,
} from '../core/match';
import { runRatio, type Point } from '../core/player';
import type { Side } from '../core/score';
import type { ShotType } from '../core/shots';
import { lerp, type Vec3 } from '../core/vec';
import { Character, type Motion, type Relative } from './character';
import { DEFAULT_LOOK, type Look } from './look';
import type { CourtScene } from './scene';
import { SHOT_COLORS } from './style';
import { Trail } from './trail';

const BALL_SCALE = 2.2;
const PREPARE_DISTANCE = 11;
const TOSS_SECONDS = 0.6;

type Hit = { type: ShotType; at: Relative };

// 選手の向きを基準にした球の位置
function relativeTo(player: Point, end: 1 | -1, at: Vec3): Relative {
  return { right: (at.x - player.x) * end, up: at.y, forward: (player.z - at.z) * end };
}

function disc(radius: number, color: string, opacity: number, y: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

export class MatchView {
  private readonly root = new THREE.Group();
  private characters: [Character, Character];
  private readonly playerShadows = [0, 1].map(() => disc(0.3, '#000000', 0.35, 0.014));
  private hits: [Hit | null, Hit | null] = [null, null];
  private winner: Side | null = null;
  private readonly ballShadow = disc(BALL_RADIUS * BALL_SCALE * 1.3, '#000000', 0.55, 0.018);
  private readonly bounceMark = disc(0.16, '#ffffff', 0.9, 0.016);
  // 相手の球の落下予測点
  private readonly landing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.36, 32),
    new THREE.MeshBasicMaterial(),
  );
  private readonly ball = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_RADIUS * BALL_SCALE, 16, 12),
    new THREE.MeshBasicMaterial({ color: '#e6ff3f' }),
  );
  // 自分の球が届く範囲。止まっていれば白、動いていればオレンジ
  private readonly reach = new THREE.Mesh(
    new THREE.RingGeometry(REACH - 0.05, REACH, 48),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, depthWrite: false }),
  );
  private readonly trail = new Trail();
  private readonly focus = new THREE.Vector3(0, 0, HALF_LENGTH);

  constructor(private readonly scene: CourtScene) {
    this.reach.rotation.x = -Math.PI / 2;
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.add(new THREE.Mesh(new THREE.CircleGeometry(0.08, 20), new THREE.MeshBasicMaterial()));
    this.characters = this.createCharacters([DEFAULT_LOOK, DEFAULT_LOOK]);
    this.root.add(
      this.trail.object,
      this.ball,
      this.ballShadow,
      this.bounceMark,
      this.landing,
      this.reach,
      ...this.playerShadows,
    );
    scene.root.add(this.root);
    this.setVisible(false);
  }

  private createCharacters([own, rival]: [Look, Look]): [Character, Character] {
    const characters: [Character, Character] = [new Character(own), new Character(rival)];
    characters[1].object.rotation.y = Math.PI;
    this.root.add(...characters.map((c) => c.object));
    return characters;
  }

  setLooks(looks: [Look, Look]): void {
    for (const character of this.characters) character.dispose();
    this.characters = this.createCharacters(looks);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    if (visible) this.reset();
  }

  private reset(): void {
    this.trail.clear();
    this.bounceMark.visible = false;
    this.landing.visible = false;
    this.hits = [null, null];
    this.winner = null;
  }

  // 1ステップごとの弾道と着地点の記録
  record(state: MatchState): void {
    for (const event of state.events) {
      if (event.kind === 'hit') {
        const { player, type, position } = event.hit;
        this.hits[player] = {
          type,
          at: relativeTo(state.players[player].position, endOf(player), position),
        };
        this.trail.begin(position, SHOT_COLORS[type]);
        this.bounceMark.visible = false;
        const at = player === 1 && state.ball ? predictLanding(state.ball) : null;
        this.landing.visible = at !== null;
        if (at) this.landing.position.set(at.x, 0.017, at.z);
        this.landing.material.color.set(SHOT_COLORS[type]);
      }
      if (event.kind === 'bounce') this.landing.visible = false;
      if (event.kind === 'bounce' && state.ball?.bounces === 1) {
        this.bounceMark.position.set(event.position.x, 0.016, event.position.z);
        const material = this.bounceMark.material as THREE.MeshBasicMaterial;
        material.color.set(SHOT_COLORS[state.ball.type]);
        this.bounceMark.visible = true;
      }
    }
    for (const event of state.events) if (event.kind === 'point') this.winner = event.winner;
    if (!state.ball) this.reset();
    else if (state.ball.bounces < 4) this.trail.add(state.ball.position);
  }

  // stepの間を補間した描画。alphaは次のstepまでの割合
  render(previous: MatchState, state: MatchState, alpha: number, seconds: number): void {
    ([0, 1] as const).forEach((side) => this.renderPlayer(previous, state, side, alpha, seconds));
    this.renderBall(previous, state, alpha);
    this.moveCamera(seconds);
  }

  private renderPlayer(
    previous: MatchState,
    state: MatchState,
    side: Side,
    alpha: number,
    seconds: number,
  ): void {
    const player = state.players[side];
    const from = previous.players[side].position;
    const to = player.position;
    const moved = Math.hypot(to.x - from.x, to.z - from.z);
    // サーブ位置への移動は補間なし
    const t = moved > 0.5 ? 1 : alpha;
    const x = from.x + (to.x - from.x) * t;
    const z = from.z + (to.z - from.z) * t;

    const character = this.characters[side];
    character.update(this.motionOf(state, side), seconds);
    character.object.position.setX(x).setZ(z);
    this.playerShadows[side]!.position.set(x, 0.014, z);

    if (side === 0) {
      this.reach.position.set(x, 0.015, z);
      const material = this.reach.material;
      material.color.set('#ffffff').lerp(new THREE.Color('#ff8a3d'), runRatio(player));
      this.focus.set(x, 0, z);
    }
  }

  private motionOf(state: MatchState, side: Side): Motion {
    const player = state.players[side];
    const end = endOf(side);
    const { ball, phase } = state;
    const { lastHit } = player;
    const hit = this.hits[side];

    let prepare: Motion['prepare'] = null;
    if (phase.name === 'rally' && ball && ball.hitter !== side && player.reserved) {
      const { position } = player;
      const distance = Math.hypot(ball.position.x - position.x, ball.position.z - position.z);
      if (distance < PREPARE_DISTANCE) prepare = isForehand(position, ball.position, side) ? 1 : -1;
    }
    return {
      forward: -player.velocity.z * end,
      right: player.velocity.x * end,
      prepare,
      tossing: phase.name === 'serve' && phase.windup !== null && state.server === side,
      ball: ball && relativeTo(player.position, end, ball.position),
      hit: hit && lastHit && { ...hit, kind: lastHit.kind, age: timeOf(state) - lastHit.time },
      result: this.winner === null ? null : this.winner === side ? 'won' : 'lost',
    };
  }

  private renderBall(previous: MatchState, state: MatchState, alpha: number): void {
    const at = this.ballPosition(previous, state, alpha);
    this.ball.visible = at !== null;
    this.ballShadow.visible = at !== null;
    if (!at) return;
    this.ball.position.set(at.x, at.y, at.z);
    this.ballShadow.position.set(at.x, 0.018, at.z);
  }

  private ballPosition(previous: MatchState, state: MatchState, alpha: number): Vec3 | null {
    const { ball, phase, server } = state;
    if (ball) {
      const from = previous.ball;
      return from && from.shot === ball.shot ? lerp(from.position, ball.position, alpha) : ball.position;
    }
    if (phase.name !== 'serve') return null;

    // サーブ前は手元、トス中は打点まで上昇
    const end = endOf(server);
    const { position } = state.players[server];
    const hand = { x: position.x - 0.18 * end, y: 0.85, z: position.z - 0.38 * end };
    if (!phase.windup) return hand;
    const left = (phase.windup.until - state.tick) / STEPS_PER_SECOND / TOSS_SECONDS;
    const contact = { x: position.x, y: SERVE_HEIGHT, z: HALF_LENGTH * end };
    const rise = 1 - Math.max(0, left) ** 2;
    return { ...lerp(hand, contact, 1 - left), y: hand.y + (contact.y - hand.y) * rise };
  }

  // 自分の後方上からの追従
  private moveCamera(seconds: number): void {
    const { camera } = this.scene;
    // 前に出ているときも、背後の落下予測点が映る位置まで後退
    const landing = this.landing.visible ? Math.min(this.landing.position.z - 1.5, 12) : 0;
    const depth = Math.max(this.focus.z, 9, landing);
    const position = new THREE.Vector3(this.focus.x * 0.45, 7.2, depth + 11);
    camera.position.lerp(position, 1 - Math.exp(-seconds * 4));
    camera.lookAt(camera.position.x * 0.6, 0.4, camera.position.z - 21);
  }
}

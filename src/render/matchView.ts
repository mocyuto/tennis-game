import * as THREE from 'three';
import { BALL_RADIUS, STEPS_PER_SECOND } from '../core/ball';
import { HALF_LENGTH } from '../core/court';
import {
  REACH,
  SERVE_HEIGHT,
  endOf,
  predictHit,
  predictLanding,
  timeOf,
  type MatchState,
} from '../core/match';
import { runRatio, type Point } from '../core/player';
import { other, type Side } from '../core/score';
import { lerp, type Vec3 } from '../core/vec';
import { TOUCH, isUpright } from '../input/device';
import { Character, type Motion, type Relative, type Stroke } from './character';
import type { Look } from './look';
import type { CourtScene } from './scene';
import { SHOT_COLORS, staminaColor } from './style';
import { Trail } from './trail';

const BALL_SCALE = 2.2;
// 球が届くどれだけ前から体を横に向けるか (秒)
const PREPARE_SECONDS = 0.95;
// 打つと決まるまで、引いたまま待つ姿勢 (秒)
const WAIT_SECONDS = 0.4;
// ぎりぎり届く球にも間に合うように振り出す、届く範囲の外の幅 (m)
const STRETCH = 0.5;
const STROKE_SECONDS = 1;
// サーブの球が左手を離れてから、打つまでの秒数
const TOSS_SECONDS = 0.7;
const GRAVITY = 9.81;
// カメラの高さ、選手から後ろへの距離、見下ろす点までの奥行き (m) と、選手の左右の動きを追う割合
const VIEW = {
  // 指での操作では、右下の球種に選手が隠れない割合
  wide: { height: 7.2, back: 11, ahead: 21, follow: TOUCH ? 0.7 : 0.45 },
  // 縦長の画面にコートの幅が収まる、高く離れた位置
  upright: { height: 17, back: 19, ahead: 27, follow: 0.45 },
};

// 体の正面とみなし、打つ側を変えない幅 (m)
const CENTER = 0.4;
// ストップなしの選手が、全速から止まるまでの秒数
const STOP_SECONDS = 0.2;
// 打つ直前の、フォアとバックを変えない時間
const COMMIT_SECONDS = 0.15;
// 次の球に備えて振り終わりを切り上げる、打ってからの秒数。次の打点が近いほど早い
const cutAt = (next: number) => THREE.MathUtils.clamp(next - 0.2, 0.1, 0.4);

// atはコートでの打点
type Hit = Pick<Stroke, 'type' | 'side'> & { shot: number; at: Vec3 };

// 選手の向きを基準にした球の位置
function relativeTo(player: Point, end: 1 | -1, at: Vec3): Relative {
  return { right: (at.x - player.x) * end, up: at.y, forward: (player.z - at.z) * end };
}

// 足元の体力の弧を分ける数と、見込む角度。画面の下の球種に隠れない、ネット側に表示
const GAUGE_PARTS = 40;
const GAUGE_ANGLE = (Math.PI * 5) / 6;

function gauge(side: Side, opacity: number): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
  const start = (Math.PI / 2) * endOf(side) - GAUGE_ANGLE / 2;
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(REACH + 0.07, REACH + 0.2, GAUGE_PARTS, 1, start, GAUGE_ANGLE),
    new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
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
  private readonly characters: [Character, Character] = [new Character(), new Character()];
  private readonly playerShadows = [0, 1].map(() => disc(0.3, '#000000', 0.35, 0.014));
  // 体力の残りと、減った分を見せる下地
  private readonly gauges = ([0, 1] as const).map((side) => {
    const rest = gauge(side, 0.95);
    const base = gauge(side, 0.45);
    base.material.color.set('#0c1826');
    return { rest, base };
  });
  private hits: [Hit | null, Hit | null] = [null, null];
  private winner: Side | null = null;
  // 直前に向けていた側。1で右、-1で左
  private readonly turned: [1 | -1 | 0, 1 | -1 | 0] = [0, 0];
  // トスで球が手を離れた位置
  private readonly release = new THREE.Vector3();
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
    this.characters[1].object.rotation.y = Math.PI;
    this.root.add(
      this.trail.object,
      this.ball,
      this.ballShadow,
      this.bounceMark,
      this.landing,
      this.reach,
      ...this.playerShadows,
      ...this.gauges.flatMap(({ base, rest }) => [base, rest]),
      ...this.characters.map((c) => c.object),
    );
    scene.root.add(this.root);
    this.setVisible(false);
  }

  setLooks(looks: [Look, Look]): void {
    looks.forEach((look, side) => this.characters[side]!.setLook(look));
  }

  // staminaは、体力を表示するか
  setVisible(visible: boolean, stamina = false): void {
    this.root.visible = visible;
    for (const { rest, base } of this.gauges) rest.visible = base.visible = stamina;
    if (!visible) return;
    this.reset();
    this.characters.forEach((character) => character.reset());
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
    this.recordSwing(state);
    for (const event of state.events) {
      if (event.kind === 'hit') {
        const { player, type, position } = event.hit;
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
    for (const event of state.events) if (event.kind === 'point') this.celebrate(event.winner);
    if (!state.ball) this.reset();
    else if (state.ball.bounces < 4) this.trail.add(state.ball.position);
  }

  // 打球ごとに1度だけの、振る向きの決定。友だちとの対戦では、打球の結果より先に表示
  private recordSwing({ ball, players }: MatchState): void {
    if (!ball || this.hits[ball.hitter]?.shot === ball.shot) return;
    const { hitter, type, shot } = ball;
    const side = this.sideOf(hitter, relativeTo(players[hitter].position, endOf(hitter), ball.position), 0);
    this.hits[hitter] = { type, at: ball.position, side, shot };
  }

  celebrate(winner: Side): void {
    this.winner = winner;
  }

  clearTrail(): void {
    this.trail.clear();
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
    const { ground } = character;
    this.playerShadows[side]!.position.set(ground.x, 0.014, ground.z);

    const { rest, base } = this.gauges[side]!;
    base.position.set(x, 0.013, z);
    rest.position.set(x, 0.015, z);
    // 得点板と同じく、画面の右側から減る向き
    const parts = Math.ceil(player.stamina * GAUGE_PARTS);
    rest.geometry.setDrawRange(side === 0 ? (GAUGE_PARTS - parts) * 6 : 0, parts * 6);
    rest.material.color.set(staminaColor(player.stamina));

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
    const serving = phase.name === 'serve' && state.server === side;
    const against = state.players[other(side)].lastHit;
    const seen = ball?.position ?? (serving ? this.ball.position : null);
    return {
      forward: -player.velocity.z * end,
      right: player.velocity.x * end,
      ball: seen && relativeTo(player.position, end, seen),
      stroke: this.strokeOf(state, side),
      serving,
      split: against && phase.name === 'rally' ? timeOf(state) - against.time : null,
      result: this.winner === null ? null : this.winner === side ? 'won' : 'lost',
    };
  }

  // 体の正面に来る球と打つ直前で、向きが左右に入れ替わるのを防止
  private sideOf(player: Side, { right }: Relative, seconds: number): 1 | -1 {
    const turned = this.turned[player];
    const keep = seconds < COMMIT_SECONDS || Math.abs(right) < CENTER;
    return turned !== 0 && keep ? turned : right >= 0 ? 1 : -1;
  }

  private strokeOf(state: MatchState, side: Side): Stroke | null {
    const { phase } = state;
    const { position, velocity, lastHit, reserved } = state.players[side];
    const hit = this.hits[side];
    const age = lastHit ? timeOf(state) - lastHit.time : Infinity;
    const next = predictHit(state, side);
    const until = next && next.seconds < PREPARE_SECONDS ? cutAt(next.seconds) : STROKE_SECONDS;
    const from = (at: Vec3) => relativeTo(position, endOf(side), at);
    if (hit && lastHit && age < until) {
      this.turned[side] = 0;
      return { ...hit, at: from(hit.at), kind: lastHit.kind, time: age };
    }

    if (phase.name === 'serve' && phase.windup && state.server === side) {
      const time = (state.tick - phase.windup.until) / STEPS_PER_SECOND;
      const contact = { x: position.x, y: SERVE_HEIGHT, z: HALF_LENGTH * endOf(side) };
      return { kind: 'serve', type: phase.windup.type, at: from(contact), side: 1, time };
    }

    if (!next || next.seconds > PREPARE_SECONDS) {
      this.turned[side] = 0;
      return null;
    }
    // 今すぐ止まったときの位置から見た側。直前の持ち替えと、体の逆側での打球の両方を少なくする目安
    const ahead = Math.min(next.seconds, STOP_SECONDS) / 2;
    const stopped = { x: position.x + velocity.x * ahead, z: position.z + velocity.z * ahead };
    const facing = this.sideOf(side, relativeTo(stopped, endOf(side), next.position), next.seconds);
    this.turned[side] = facing;
    const swings = reserved && next.distance < REACH + STRETCH;
    const waiting = !swings && next.seconds < WAIT_SECONDS;
    const time = waiting ? -WAIT_SECONDS : -next.seconds;
    return { kind: next.kind, type: reserved ?? 'topspin', at: from(next.position), side: facing, time, waiting };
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

    // サーブ前は左手の上。トスは、手を離れてから打点までの放物線
    const end = endOf(server);
    const { position } = state.players[server];
    const { palm } = this.characters[server];
    const left = phase.windup ? (phase.windup.until - state.tick) / STEPS_PER_SECOND : Infinity;
    if (left > TOSS_SECONDS) {
      return this.release.copy(palm ?? new THREE.Vector3(position.x, 1.1, position.z - 0.4 * end));
    }
    const contact = { x: position.x, y: SERVE_HEIGHT, z: HALF_LENGTH * end };
    const time = TOSS_SECONDS - Math.max(0, left);
    const rise = (GRAVITY / 2) * time * (TOSS_SECONDS - time);
    const at = lerp(this.release, contact, time / TOSS_SECONDS);
    return { ...at, y: at.y + rise };
  }

  // 自分の後方上からの追従
  private moveCamera(seconds: number): void {
    const { camera } = this.scene;
    // 前に出ているときも、背後の落下予測点が映る位置まで後退
    const landing = this.landing.visible ? Math.min(this.landing.position.z - 1.5, 12) : 0;
    const depth = Math.max(this.focus.z, 9, landing);
    const { height, back, ahead, follow } = isUpright() ? VIEW.upright : VIEW.wide;
    const position = new THREE.Vector3(this.focus.x * follow, height, depth + back);
    camera.position.lerp(position, 1 - Math.exp(-seconds * 4));
    camera.lookAt(camera.position.x * 0.6, 0.4, camera.position.z - ahead);
  }
}

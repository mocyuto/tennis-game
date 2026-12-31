import type { AimPoint } from './aim';
import { BALL_RADIUS, STEPS_PER_SECOND, crossNet, stepBall, type Ball } from './ball';
import { HALF_LENGTH, NET_POST_X, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import { moveBody, restStamina, runRatio, spendStamina, tiredness, type Body, type Point } from './player';
import type { Rng } from './rng';
import {
  NEW_SCORE,
  isMatchWon,
  other,
  servesFromRight,
  winPoint,
  type Score,
  type Side,
} from './score';
import { SHOTS, type ShotType } from './shots';
import { NEW_SKILLS, isUnlocked, shotStage, type Skills } from './skills';
import type { Surface } from './surface';
import { hitBall, type HitKind, type Swing } from './swing';
import type { Vec3 } from './vec';

export const REACH = 1.3;
export const MAX_CONTACT_HEIGHT = 2.7;
const LOW_BALL = 0.3;
// フラットで打てる打点の高さの下限
export const FLAT_HEIGHT = 1.3;
// トップスピンとフラットがスマッシュになる打点の高さの下限
export const SMASH_HEIGHT = 1.95;
// 高く弾むクレーで、バウンド後の球に使う下限。ハードの1.95 mに当たる高さ
const CLAY_SMASH_HEIGHT = 2.3;
// ネットを越えて打つのを防ぐ、打点とネットの最小距離
const MIN_CONTACT_DEPTH = 0.2;
export const SERVE_HEIGHT = 2.7;
const SERVE_WINDUP = 1;
const PAUSE_AFTER_FAULT = 1.3;
const PAUSE_AFTER_POINT = 2;
// 着地点の計算を打ち切る秒数
const LONGEST_FLIGHT = 10;
// 打点の予測を打ち切る秒数と、走り続けるとみなす秒数
const LONGEST_PREDICTION = 3;
const RUN_ON = 0.2;

export type PlayerInput = { move: Point; aim: AimPoint; shot: ShotType | null };

export type Player = Body & {
  level: number;
  skills: Skills;
  // 体力の残り (0〜1)
  stamina: number;
  // 予約済みの球種。球が届いた瞬間に使用
  reserved: ShotType | null;
  // 直近に打った時刻と打ち方
  lastHit: { time: number; kind: HitKind } | null;
};

export type MatchBall = Ball & {
  hitter: Side;
  serve: boolean;
  touchedNet: boolean;
  // 打球ごとの通し番号
  shot: number;
};

export type Phase =
  | { name: 'serve'; windup: { type: ShotType; until: number } | null }
  | { name: 'rally' }
  | { name: 'pause'; until: number }
  | { name: 'over'; winner: Side };

export type ShotEvent = {
  player: Side;
  type: ShotType;
  power: number;
  time: number;
  position: Vec3;
  velocity: Vec3;
  spin: Vec3;
};

export type LossReason = 'out' | 'net' | 'doubleFault' | 'notReturned';

export type MatchEvent =
  | { kind: 'hit'; hit: ShotEvent }
  | { kind: 'bounce'; position: Vec3 }
  | { kind: 'fault'; reason: 'out' | 'net' }
  | { kind: 'point'; winner: Side; reason: LossReason; gameWon: boolean };

export type MatchState = {
  tick: number;
  surface: Surface;
  players: [Player, Player];
  ball: MatchBall | null;
  phase: Phase;
  score: Score;
  server: Side;
  secondServe: boolean;
  shots: number;
  // 直前のstepで起きたこと
  events: MatchEvent[];
};

// ネットから見た自分側の向き。0が手前 (z > 0)
export const endOf = (side: Side): 1 | -1 => (side === 0 ? 1 : -1);
export const timeOf = (state: MatchState): number => state.tick / STEPS_PER_SECOND;

// サーバーから見て右側なら1、左側なら-1をコートのx座標へ変換
const serveSideX = (score: Score, server: Side): 1 | -1 =>
  servesFromRight(score) === (server === 0) ? 1 : -1;

export function setUpServe(state: MatchState): MatchState {
  const { score, server } = state;
  const x = serveSideX(score, server);
  const place = (side: Side): Player => ({
    ...state.players[side],
    position:
      side === server
        ? { x, z: endOf(side) * (HALF_LENGTH + 0.4) }
        : { x: -x * 3.3, z: endOf(side) * (HALF_LENGTH + 1) },
    velocity: { x: 0, z: 0 },
    reserved: null,
    lastHit: null,
  });
  return { ...state, players: [place(0), place(1)], ball: null, phase: { name: 'serve', windup: null } };
}

export function createMatch(
  levels: [number, number],
  server: Side = 0,
  skills: [Skills, Skills] = [NEW_SKILLS, NEW_SKILLS],
  tiebreak = false,
  surface: Surface = 'hard',
): MatchState {
  const player = (side: Side): Player => ({
    position: { x: 0, z: 0 },
    velocity: { x: 0, z: 0 },
    level: levels[side],
    skills: skills[side],
    stamina: 1,
    reserved: null,
    lastHit: null,
  });
  return setUpServe({
    tick: 0,
    surface,
    players: [player(0), player(1)],
    ball: null,
    phase: { name: 'serve', windup: null },
    score: { ...NEW_SCORE, tiebreak },
    server,
    secondServe: false,
    shots: 0,
    events: [],
  });
}

function movePlayer(state: MatchState, side: Side, input: PlayerInput): Player {
  const player = state.players[side];
  if (state.phase.name !== 'serve' || side !== state.server) {
    const moved = { ...player, ...moveBody(player, input.move, endOf(side)) };
    if (state.phase.name !== 'rally') return moved;
    const distance = Math.hypot(moved.velocity.x, moved.velocity.z) / STEPS_PER_SECOND;
    return { ...moved, stamina: spendStamina(moved, { distance }) };
  }
  // サーブ前は、ベースラインの後ろでの左右調整のみ
  if (state.phase.windup) return { ...player, velocity: { x: 0, z: 0 } };
  const body = moveBody(player, { x: input.move.x, z: 0 }, endOf(side));
  const sideX = serveSideX(state.score, side);
  const x = Math.min(SINGLES_HALF_WIDTH, Math.max(0.2, body.position.x * sideX)) * sideX;
  const velocity = x === body.position.x ? body.velocity : { x: 0, z: 0 };
  return { ...player, position: { x, z: player.position.z }, velocity };
}

// 今その球種を選べるか
export function accepts({ phase, players, server }: MatchState, side: Side, shot: ShotType): boolean {
  if (!isUnlocked(shot, players[side].skills)) return false;
  const serving = phase.name === 'serve' && side === server;
  if (SHOTS[shot].serve) return serving && !phase.windup;
  return phase.name === 'rally' || (phase.name === 'serve' && !serving);
}

// ストロークの予約。押し直すと上書き
function reserve(state: MatchState, side: Side, shot: ShotType | null): ShotType | null {
  const { phase, players, server } = state;
  const playing = phase.name === 'rally' || (phase.name === 'serve' && side !== server);
  if (!playing) return null;
  if (shot && !SHOTS[shot].serve && accepts(state, side, shot)) return shot;
  return players[side].reserved;
}

export const smashHeight = (surface: Surface, bounced: boolean): number =>
  surface === 'clay' && bounced ? CLAY_SMASH_HEIGHT : SMASH_HEIGHT;

// 球種と打点に応じた打ち方
function kindOf(type: ShotType, { bounces, position }: MatchBall, surface: Surface): HitKind {
  const high = position.y >= smashHeight(surface, bounces > 0);
  if (high && (type === 'topspin' || type === 'flat')) return 'smash';
  return bounces === 0 ? 'volley' : 'stroke';
}

// 実際に打つ球種。スマッシュはフラット。フラットは、打点が低いかボレーならトップスピン
function shotAt(type: ShotType, kind: HitKind, height: number): ShotType {
  if (kind === 'smash') return 'flat';
  return type === 'flat' && (kind !== 'stroke' || height < FLAT_HEIGHT) ? 'topspin' : type;
}

// 体の右側の球ならフォアハンド、左側ならバックハンド
export const isForehand = (player: Point, ball: Point, side: Side): boolean =>
  (ball.x - player.x) * endOf(side) >= 0;

// 打球に使う段階。ストロークはフォアハンドかバックハンド、ほかは球威と安定感
export function hitSkills(skills: Skills, kind: HitKind, forehand: boolean): Swing['skills'] {
  if (kind !== 'stroke') return skills;
  const stage = forehand ? skills.forehand : skills.backhand;
  return { power: stage, control: stage };
}

function launchBall(
  state: MatchState,
  side: Side,
  type: ShotType,
  kind: HitKind,
  position: Vec3,
  aim: AimPoint,
  rng: Rng,
): MatchState {
  const player = state.players[side];
  const launch = hitBall(
    {
      type,
      kind,
      skills: hitSkills(player.skills, kind, isForehand(player.position, position, side)),
      shotStage: shotStage(type, player.skills),
      position,
      aim,
      moving: kind === 'serve' ? 0 : runRatio(player),
      tired: tiredness(player),
      secondServe: kind === 'serve' && state.secondServe,
    },
    rng,
  );
  const time = timeOf(state);
  const players: [Player, Player] = [...state.players];
  players[side] = {
    ...player,
    stamina: spendStamina(player, { effort: SHOTS[type].effort }),
    reserved: null,
    lastHit: { time, kind },
  };
  const shots = state.shots + 1;
  return {
    ...state,
    players,
    shots,
    phase: { name: 'rally' },
    ball: { ...launch, bounces: 0, hitter: side, serve: kind === 'serve', touchedNet: false, shot: shots },
    events: [...state.events, { kind: 'hit', hit: { player: side, time, ...launch } }],
  };
}

function moveBall(ball: MatchBall, surface: Surface): MatchBall {
  const next = { ...ball, ...stepBall(ball, surface) };
  const crossing = crossNet(ball.position, next.position);
  if (!crossing || crossing.clearance >= 0 || Math.abs(crossing.position.x) > NET_POST_X) return next;
  // ネットに当たった球の落下
  const near = Math.sign(ball.position.z) || 1;
  return {
    ...ball,
    position: { ...crossing.position, y: Math.max(BALL_RADIUS, crossing.position.y), z: near * 0.1 },
    velocity: { x: next.velocity.x * 0.2, y: Math.min(0, next.velocity.y), z: near * 0.8 },
    spin: { x: 0, y: 0, z: 0 },
    touchedNet: true,
  };
}

// 飛んでいる球の、どのコートでも同じ最初の着地点。ネットにかかる球やバウンド後はnull
export function predictLanding(ball: MatchBall): Vec3 | null {
  if (ball.bounces > 0) return null;
  for (let i = 0; i < LONGEST_FLIGHT * STEPS_PER_SECOND; i++) {
    ball = moveBall(ball, 'hard');
    if (ball.touchedNet) return null;
    if (ball.bounces > 0) return ball.position;
  }
  return null;
}

const distanceTo = (ball: MatchBall, player: Pick<Player, 'position'>) =>
  Math.hypot(ball.position.x - player.position.x, ball.position.z - player.position.z);

// 体に最も近づいた瞬間を打点とする判定
function canHit(
  ball: MatchBall,
  next: MatchBall,
  player: Pick<Player, 'position'>,
  end: 1 | -1,
  reach = REACH,
): boolean {
  if (next.touchedNet || ball.position.z * end < MIN_CONTACT_DEPTH) return false;
  if (distanceTo(ball, player) > reach || ball.position.y > MAX_CONTACT_HEIGHT) return false;
  const aboutToBounce = ball.velocity.y < 0 && ball.position.y < LOW_BALL;
  if (ball.bounces === 0) {
    // サーブはバウンド前に打てない。足元に落ちる球はバウンドを待つ
    if (ball.serve || aboutToBounce || next.bounces > 0) return false;
  } else if (aboutToBounce) {
    return true;
  }
  return distanceTo(next, player) >= distanceTo(ball, player);
}

export type Prediction = {
  // 打つまでの秒数
  seconds: number;
  position: Vec3;
  kind: HitKind;
  // 打つときに立つ位置から打点までの水平距離 (m)
  distance: number;
};

// 今の動きのまま進んだときに、sideの選手へ来る球の打点。来なければnull
export function predictHit(state: MatchState, side: Side): Prediction | null {
  if (state.phase.name !== 'rally' || !state.ball || state.ball.hitter === side) return null;
  const { position, velocity, reserved } = state.players[side];
  let { ball } = state;
  for (let i = 0; i < LONGEST_PREDICTION * STEPS_PER_SECOND; i++) {
    const next = moveBall(ball, state.surface);
    if (next.touchedNet || next.bounces > 1) return null;
    // 走っていても、すぐに止まれるものとして計算
    const run = Math.min(i / STEPS_PER_SECOND, RUN_ON);
    const player = { position: { x: position.x + velocity.x * run, z: position.z + velocity.z * run } };
    if (canHit(ball, next, player, endOf(side), Infinity)) {
      const distance = distanceTo(ball, player);
      // 通り過ぎた球
      if (i === 0 && distance > REACH) return null;
      const kind = kindOf(reserved ?? 'topspin', ball, state.surface);
      return { seconds: i / STEPS_PER_SECOND, position: ball.position, kind, distance };
    }
    ball = next;
  }
  return null;
}

function isIn(state: MatchState, ball: MatchBall): boolean {
  const { x, z } = ball.position;
  const depth = -z * endOf(ball.hitter);
  const length = ball.serve ? SERVICE_LINE : HALF_LENGTH;
  if (depth < 0 || depth > length + BALL_RADIUS) return false;
  if (Math.abs(x) > SINGLES_HALF_WIDTH + BALL_RADIUS) return false;
  // サーブは対角のサービスボックスのみ
  return !ball.serve || x * -serveSideX(state.score, ball.hitter) >= -BALL_RADIUS;
}

function pauseUntil(state: MatchState, seconds: number): Phase {
  return { name: 'pause', until: state.tick + seconds * STEPS_PER_SECOND };
}

function endPoint(state: MatchState, winner: Side, reason: LossReason): MatchState {
  const { score, gameWon } = winPoint(state.score, winner);
  // タイブレークは、最初の1ポイントの後、2ポイントごとに交代
  const serverChanges = score.tiebreak ? !servesFromRight(score) : gameWon;
  const rest = (player: Player): Player => ({ ...player, stamina: restStamina(player, gameWon) });
  return {
    ...state,
    players: [rest(state.players[0]), rest(state.players[1])],
    score,
    server: serverChanges ? other(state.server) : state.server,
    secondServe: false,
    phase: pauseUntil(state, PAUSE_AFTER_POINT),
    events: [...state.events, { kind: 'point', winner, reason, gameWon }],
  };
}

function judgeBounce(state: MatchState, ball: MatchBall): MatchState {
  if (ball.bounces >= 2) return endPoint(state, ball.hitter, 'notReturned');
  if (isIn(state, ball)) return state;

  const reason = ball.touchedNet ? 'net' : 'out';
  if (!ball.serve) return endPoint(state, other(ball.hitter), reason);
  if (state.secondServe) return endPoint(state, other(ball.hitter), 'doubleFault');
  return {
    ...state,
    secondServe: true,
    phase: pauseUntil(state, PAUSE_AFTER_FAULT),
    events: [...state.events, { kind: 'fault', reason }],
  };
}

function stepServe(state: MatchState, inputs: [PlayerInput, PlayerInput], rng: Rng): MatchState {
  if (state.phase.name !== 'serve') return state;
  const { server } = state;
  const { shot, aim } = inputs[server];
  const { windup } = state.phase;
  const player = state.players[server];

  if (!windup) {
    if (!shot || !SHOTS[shot].serve || !accepts(state, server, shot)) return state;
    const until = state.tick + SERVE_WINDUP * STEPS_PER_SECOND;
    return { ...state, phase: { name: 'serve', windup: { type: shot, until } } };
  }
  if (state.tick < windup.until) return state;
  const position = { x: player.position.x, y: SERVE_HEIGHT, z: endOf(server) * HALF_LENGTH };
  return launchBall(state, server, windup.type, 'serve', position, aim, rng);
}

function stepRally(state: MatchState, inputs: [PlayerInput, PlayerInput], rng: Rng): MatchState {
  const { ball } = state;
  if (!ball) return state;
  const next = moveBall(ball, state.surface);
  const receiver = other(ball.hitter);
  const { reserved } = state.players[receiver];
  if (reserved && canHit(ball, next, state.players[receiver], endOf(receiver))) {
    const kind = kindOf(reserved, ball, state.surface);
    const type = shotAt(reserved, kind, ball.position.y);
    return launchBall(state, receiver, type, kind, ball.position, inputs[receiver].aim, rng);
  }
  if (next.bounces === ball.bounces) return { ...state, ball: next };
  const bounced: MatchState = {
    ...state,
    ball: next,
    events: [...state.events, { kind: 'bounce', position: next.position }],
  };
  return judgeBounce(bounced, next);
}

function stepPause(state: MatchState): MatchState {
  if (state.phase.name !== 'pause') return state;
  if (state.tick < state.phase.until) {
    return { ...state, ball: state.ball && moveBall(state.ball, state.surface) };
  }
  const winner = ([0, 1] as const).find((side) => isMatchWon(state.score, side));
  if (winner !== undefined) return { ...state, phase: { name: 'over', winner } };
  return setUpServe(state);
}

// 1/120秒分の進行
export function step(
  previous: MatchState,
  inputs: [PlayerInput, PlayerInput],
  rng: Rng,
): MatchState {
  if (previous.phase.name === 'over') return { ...previous, events: [] };

  const base: MatchState = { ...previous, tick: previous.tick + 1, events: [] };
  const act = (side: Side): Player => ({
    ...movePlayer(base, side, inputs[side]),
    reserved: reserve(base, side, inputs[side].shot),
  });
  const state: MatchState = { ...base, players: [act(0), act(1)] };

  switch (state.phase.name) {
    case 'serve':
      return stepServe(state, inputs, rng);
    case 'rally':
      return stepRally(state, inputs, rng);
    default:
      return stepPause(state);
  }
}

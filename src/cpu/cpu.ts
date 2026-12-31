import type { AimPoint } from '../core/aim';
import { STEPS_PER_SECOND, simulateFlight } from '../core/ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from '../core/court';
import {
  FLAT_HEIGHT,
  MAX_CONTACT_HEIGHT,
  endOf,
  hitSkills,
  isForehand,
  smashHeight,
  type MatchBall,
  type MatchState,
  type PlayerInput,
} from '../core/match';
import { MIN_NET_DISTANCE, runPower, type Point, type Runner } from '../core/player';
import type { Rng } from '../core/rng';
import { other, servesFromRight, type Side } from '../core/score';
import { MAX_LEVEL, MIN_LEVEL, type ShotType } from '../core/shots';
import { atStage, isUnlocked } from '../core/skills';

const REACTION = { slowest: 1, fastest: 0.3 };
const SERVE_WAIT = 1.2;
const IDEAL_HEIGHT = 1;
// フラットを狙うときの打点の高さと割合
const FLAT_IDEAL_HEIGHT = 1.5;
const FLAT_RATE = 0.35;
// スマッシュを狙う打点の高さ、ネットからの距離の上限、普通に打つより優先する度合い
const SMASH_IDEAL_HEIGHT = 2.3;
const SMASH_AREA = 8;
const SMASH_BONUS = 0.6;
// 球の通り道から体までの横の距離
const BODY_OFFSET = 0.6;
const DECIDE_BEFORE = 0.35;
const NET_AREA = 6;
// 左右に振るときの中央からの距離。打つときの安定感の段階0と最大
const WIDE = [2.2, 2.9] as const;
// 浅い球とスマッシュで攻めるときの、中央からの距離と、浅い球とみなすネットからの距離
const ATTACK = [2.9, 3.3] as const;
const ATTACK_AREA = 10;
// 判断を誤る割合。最低と最高のレベル
const MISTAKES = {
  // 間に合わなくても、ライン際への強打
  reckless: [0.15, 0.1],
  // 中央への浅い球
  weak: [0.2, 0.1],
  // 相手のいる側
  sameSide: [0.15, 0.05],
} as const;

type Intercept = {
  stand: Point;
  tick: number;
  late: boolean;
  flat: boolean;
  smash: boolean;
  // 打つときの安定感の段階
  control: number;
};

// 止まるまでを含めた移動時間
function runTime(runner: Runner, distance: number): number {
  const { speed, start, stop } = runPower(runner);
  // 加速と減速にかかる、速さ1 m/sあたりの秒数
  const change = 1 / start + 1 / stop;
  return distance < (speed ** 2 * change) / 2
    ? Math.sqrt(2 * distance * change)
    : distance / speed + (speed * change) / 2;
}

// 打点の候補から、余裕を持って届く場所の選択
function findIntercept(
  state: MatchState,
  side: Side,
  ball: MatchBall,
  idealHeight: number,
): Intercept | null {
  const player = state.players[side];
  const { position } = player;
  const end = endOf(side);
  const { points, bounces } = simulateFlight(ball, 2 - ball.bounces, state.surface);
  const firstBounce = ball.bounces > 0 ? 0 : (bounces[0]?.step ?? 0);
  let best: { cost: number; intercept: Intercept } | null = null;

  for (let i = 4; i < points.length - 1; i += 4) {
    const at = points[i]!;
    const depth = at.z * end;
    if (at.y < 0.25 || at.y > MAX_CONTACT_HEIGHT || depth < MIN_NET_DISTANCE) continue;
    const beforeBounce = i <= firstBounce;
    const high = at.y >= smashHeight(state.surface, !beforeBounce);
    const smash = high && depth < SMASH_AREA;
    if (beforeBounce && (ball.serve || (depth > SERVICE_LINE && !smash))) continue;

    const next = points[i + 1]!;
    const dx = next.x - at.x;
    const dz = next.z - at.z;
    const speed = Math.hypot(dx, dz) || 1;
    for (const offset of [-BODY_OFFSET, BODY_OFFSET]) {
      const stand = { x: at.x + (dz / speed) * offset, z: at.z - (dx / speed) * offset };
      const distance = Math.hypot(stand.x - position.x, stand.z - position.z);
      const slack = i / STEPS_PER_SECOND - runTime(player, distance);
      const height = smash ? Math.abs(at.y - SMASH_IDEAL_HEIGHT) - SMASH_BONUS : Math.abs(at.y - idealHeight);
      const cost = height + distance * 0.1 + (slack < 0 ? 5 - slack * 10 : 0);
      if (!best || cost < best.cost) {
        const flat = !beforeBounce && at.y >= FLAT_HEIGHT;
        const kind = high ? 'smash' : beforeBounce ? 'volley' : 'stroke';
        const { control } = hitSkills(player.skills, kind, isForehand(stand, at, side));
        best = { cost, intercept: { stand, tick: state.tick + i, late: slack < 0, flat, smash, control } };
      }
    }
  }
  return best?.intercept ?? null;
}

function moveTo(runner: Runner, to: Point): Point {
  const { position: from } = runner;
  const power = runPower(runner);
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.04) return { x: 0, z: 0 };
  // 行き過ぎずに止まれる速さ
  const speed = Math.min(1, Math.sqrt(1.6 * power.stop * distance) / power.speed);
  return { x: (dx / distance) * speed, z: (dz / distance) * speed };
}

export type Controller = (state: MatchState) => PlayerInput;

export function createCpu(side: Side, level: number, rng: Rng): Controller {
  const end = endOf(side);
  const growth = (level - MIN_LEVEL) / (MAX_LEVEL - MIN_LEVEL);
  const byLevel = ([lowest, highest]: readonly [number, number]) => lowest + (highest - lowest) * growth;
  // 球の遅い低レベルだけ大きく遅延
  const reaction = REACTION.fastest + (REACTION.slowest - REACTION.fastest) * (1 - growth) ** 2;

  let seenShot = 0;
  let seenAt = 0;
  let intercept: Intercept | null = null;
  let decided = false;
  let serveAt: number | null = null;
  let aim: AimPoint = { x: 0, z: -end * 8 };

  const home: Point = { x: 0, z: end * (HALF_LENGTH + 0.8) };
  const wait = (): PlayerInput => ({ move: { x: 0, z: 0 }, aim, shot: null });

  function chooseServe(state: MatchState): ShotType {
    const can = (type: ShotType) => isUnlocked(type, state.players[side].skills);
    if (state.secondServe) {
      if (can('kickServe')) return 'kickServe';
      return can('sliceServe') ? 'sliceServe' : 'flatServe';
    }
    return can('sliceServe') && rng() < 0.45 ? 'sliceServe' : 'flatServe';
  }

  function serve(state: MatchState): PlayerInput {
    if (state.phase.name !== 'serve' || state.phase.windup) return wait();
    serveAt ??= state.tick + SERVE_WAIT * STEPS_PER_SECOND;
    if (state.tick < serveAt) return wait();
    serveAt = null;

    // セカンドサーブは中央、ファーストサーブは左右どちらかへ
    const width = state.secondServe ? 0.5 : rng() < 0.5 ? 0.25 : 0.75;
    const toRight = servesFromRight(state.score) === (side === 0) ? -1 : 1;
    aim = { x: toRight * SINGLES_HALF_WIDTH * width, z: -end * 5.2 };
    return { ...wait(), shot: chooseServe(state) };
  }

  function chooseStroke(state: MatchState, { stand, late, flat, smash, control }: Intercept): ShotType {
    const { skills } = state.players[side];
    const can = (type: ShotType) => isUnlocked(type, skills);
    const rival = state.players[other(side)].position;
    const rivalDepth = Math.abs(rival.z);
    // 相手から遠い側。中央にいるときは無作為
    const away = Math.abs(rival.x) > 0.7 ? -Math.sign(rival.x) : rng() < 0.5 ? -1 : 1;
    const wide = away * atStage(WIDE, control);
    const fast = flat && can('flat') ? 'flat' : 'topspin';

    const { reckless, weak, sameSide } = MISTAKES;
    const mistake = rng();
    if (mistake < byLevel(reckless)) {
      aim = { x: away * 3.6, z: -end * 10.3 };
      return fast;
    }
    if (mistake < byLevel(reckless) + byLevel(weak)) {
      aim = { x: (rng() * 2 - 1) * 1.2, z: -end * 6.5 };
      return late ? 'slice' : 'topspin';
    }
    if (late) {
      aim = { x: 0, z: -end * 8.5 };
      return 'slice';
    }
    if (mistake < byLevel(reckless) + byLevel(weak) + byLevel(sameSide)) {
      aim = { x: -wide, z: -end * 9 };
      return fast;
    }
    if (smash || (rivalDepth >= NET_AREA && Math.abs(stand.z) < ATTACK_AREA)) {
      aim = { x: away * atStage(ATTACK, control), z: -end * 8.5 };
      return fast;
    }
    if (rivalDepth < NET_AREA) {
      const lob = can('lob') && rng() < 0.5;
      aim = lob ? { x: away, z: -end * 9.8 } : { x: away * 3.1, z: -end * 8 };
      return lob ? 'lob' : fast;
    }
    if (can('drop') && rivalDepth > HALF_LENGTH + 1.5 && rng() < 0.2) {
      aim = { x: away * 2, z: -end * 2.8 };
      return 'drop';
    }
    aim = { x: wide, z: -end * 9 };
    return fast;
  }

  function rally(state: MatchState, ball: MatchBall): PlayerInput {
    const player = state.players[side];
    if (ball.shot !== seenShot) {
      seenShot = ball.shot;
      seenAt = state.tick;
      intercept = null;
      decided = false;
    }
    if (ball.hitter === side) return { ...wait(), move: moveTo(player, home) };
    if (state.tick < seenAt + reaction * STEPS_PER_SECOND) return wait();

    if (!intercept) {
      const high = isUnlocked('flat', player.skills) && rng() < FLAT_RATE;
      intercept = findIntercept(state, side, ball, high ? FLAT_IDEAL_HEIGHT : IDEAL_HEIGHT);
    }
    if (!intercept) return wait();
    const move = moveTo(player, intercept.stand);
    if (decided || state.tick < intercept.tick - DECIDE_BEFORE * STEPS_PER_SECOND) {
      return { ...wait(), move };
    }
    decided = true;
    return { move, shot: chooseStroke(state, intercept), aim };
  }

  return (state) => {
    if (state.phase.name === 'serve' && state.server === side) return serve(state);
    if (state.phase.name === 'rally' && state.ball) return rally(state, state.ball);
    return wait();
  };
}


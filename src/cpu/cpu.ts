import type { AimPoint } from '../core/aim';
import { STEPS_PER_SECOND, simulateFlight } from '../core/ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from '../core/court';
import {
  MAX_CONTACT_HEIGHT,
  endOf,
  type MatchBall,
  type MatchState,
  type PlayerInput,
} from '../core/match';
import { MAX_RUN_SPEED, MIN_NET_DISTANCE, RUN_ACCELERATION, type Point } from '../core/player';
import type { Rng } from '../core/rng';
import { other, servesFromRight, type Side } from '../core/score';
import { MAX_LEVEL, MIN_LEVEL, isUnlocked, type ShotType } from '../core/shots';

const REACTION = { slowest: 1, fastest: 0.15 };
const SERVE_WAIT = 1.2;
const IDEAL_HEIGHT = 1;
// 球の通り道から体までの横の距離
const BODY_OFFSET = 0.6;
const DECIDE_BEFORE = 0.35;
const NET_AREA = 6;

type Intercept = { stand: Point; tick: number; late: boolean };

// 止まるまでを含めた移動時間
function runTime(distance: number): number {
  const full = MAX_RUN_SPEED ** 2 / RUN_ACCELERATION;
  return distance < full
    ? 2 * Math.sqrt(distance / RUN_ACCELERATION)
    : distance / MAX_RUN_SPEED + MAX_RUN_SPEED / RUN_ACCELERATION;
}

// 打点の候補から、余裕を持って届く場所の選択
function findIntercept(state: MatchState, side: Side, ball: MatchBall): Intercept | null {
  const { position } = state.players[side];
  const end = endOf(side);
  const { points, bounces } = simulateFlight(ball, 2 - ball.bounces);
  const firstBounce = ball.bounces > 0 ? 0 : (bounces[0]?.step ?? 0);
  let best: { cost: number; intercept: Intercept } | null = null;

  for (let i = 4; i < points.length - 1; i += 4) {
    const at = points[i]!;
    const depth = at.z * end;
    if (at.y < 0.25 || at.y > MAX_CONTACT_HEIGHT || depth < MIN_NET_DISTANCE) continue;
    const beforeBounce = i <= firstBounce;
    if (beforeBounce && (ball.serve || depth > SERVICE_LINE)) continue;

    const next = points[i + 1]!;
    const dx = next.x - at.x;
    const dz = next.z - at.z;
    const speed = Math.hypot(dx, dz) || 1;
    for (const offset of [-BODY_OFFSET, BODY_OFFSET]) {
      const stand = { x: at.x + (dz / speed) * offset, z: at.z - (dx / speed) * offset };
      const distance = Math.hypot(stand.x - position.x, stand.z - position.z);
      const slack = i / STEPS_PER_SECOND - runTime(distance);
      const cost =
        Math.abs(at.y - IDEAL_HEIGHT) + distance * 0.1 + (slack < 0 ? 5 - slack * 10 : 0);
      if (!best || cost < best.cost) {
        best = { cost, intercept: { stand, tick: state.tick + i, late: slack < 0 } };
      }
    }
  }
  return best?.intercept ?? null;
}

function moveTo(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.04) return { x: 0, z: 0 };
  // 行き過ぎずに止まれる速さ
  const speed = Math.min(1, Math.sqrt(1.6 * RUN_ACCELERATION * distance) / MAX_RUN_SPEED);
  return { x: (dx / distance) * speed, z: (dz / distance) * speed };
}

export type Controller = (state: MatchState) => PlayerInput;

export function createCpu(side: Side, level: number, rng: Rng): Controller {
  const end = endOf(side);
  const growth = (level - MIN_LEVEL) / (MAX_LEVEL - MIN_LEVEL);
  // 球の遅い低レベルだけ大きく遅延
  const reaction = REACTION.fastest + (REACTION.slowest - REACTION.fastest) * (1 - growth) ** 2;
  const can = (type: ShotType) => isUnlocked(type, level);

  let seenShot = 0;
  let seenAt = 0;
  let intercept: Intercept | null = null;
  let decided = false;
  let serveAt: number | null = null;
  let aim: AimPoint = { x: 0, z: -end * 8 };

  const home: Point = { x: 0, z: end * (HALF_LENGTH + 0.8) };
  const wait = (): PlayerInput => ({ move: { x: 0, z: 0 }, aim, shot: null });

  function chooseServe(second: boolean): ShotType {
    if (second) {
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
    return { ...wait(), shot: chooseServe(state.secondServe) };
  }

  function chooseStroke(state: MatchState, late: boolean): ShotType {
    const rival = state.players[other(side)].position;
    const rivalDepth = Math.abs(rival.z);
    // 相手から遠い側。中央にいるときは無作為
    const away = Math.abs(rival.x) > 0.7 ? -Math.sign(rival.x) : rng() < 0.5 ? -1 : 1;
    const wide = away * (1.8 + growth * 1.2);

    if (late) {
      aim = { x: 0, z: -end * 8.5 };
      return 'slice';
    }
    if (rivalDepth < NET_AREA) {
      const lob = can('lob') && rng() < 0.5;
      aim = lob ? { x: away, z: -end * 9.8 } : { x: away * 3.1, z: -end * 8 };
      return lob ? 'lob' : 'topspin';
    }
    if (can('drop') && rivalDepth > HALF_LENGTH + 1.5 && rng() < 0.2) {
      aim = { x: away * 2, z: -end * 2.8 };
      return 'drop';
    }
    aim = { x: wide, z: -end * 9 };
    return 'topspin';
  }

  function rally(state: MatchState, ball: MatchBall): PlayerInput {
    const { position } = state.players[side];
    if (ball.shot !== seenShot) {
      seenShot = ball.shot;
      seenAt = state.tick;
      intercept = null;
      decided = false;
    }
    if (ball.hitter === side) return { ...wait(), move: moveTo(position, home) };
    if (state.tick < seenAt + reaction * STEPS_PER_SECOND) return wait();

    intercept ??= findIntercept(state, side, ball);
    if (!intercept) return wait();
    const move = moveTo(position, intercept.stand);
    if (decided || state.tick < intercept.tick - DECIDE_BEFORE * STEPS_PER_SECOND) {
      return { ...wait(), move };
    }
    decided = true;
    return { move, shot: chooseStroke(state, intercept.late), aim };
  }

  return (state) => {
    if (state.phase.name === 'serve' && state.server === side) return serve(state);
    if (state.phase.name === 'rally' && state.ball) return rally(state, state.ball);
    return wait();
  };
}


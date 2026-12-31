import { aimShot } from './aim';
import { BALL_RADIUS, STEPS_PER_SECOND } from './ball';
import { HALF_LENGTH, SERVICE_LINE, SINGLES_HALF_WIDTH } from './court';
import {
  createMatch,
  setUpServe,
  step,
  timeOf,
  type MatchState,
  type PlayerInput,
} from './match';
import type { Point } from './player';
import type { Rng } from './rng';
import { NEW_SCORE } from './score';
import { MIN_LEVEL, type ShotType } from './shots';
import { LEARNABLE_SHOTS, NEW_SKILLS, type ShotPoints, type Skills } from './skills';
import type { Surface } from './surface';
import type { Vec3 } from './vec';

// 1回の球数と、クリアに必要な成功数
export const BALLS = 10;
export const GOAL = 6;
const POINTS_ON_TARGET = 2;
const POINTS_IN_COURT = 1;

const START_SECONDS = 2;
const RESULT_SECONDS = 1.2;
const READY_SECONDS = 0.5;
const FEED_HEIGHT = 1;

type Range = readonly [number, number];

// コート上の範囲。depthはネットからの距離
export type Area = { x: Range; depth: Range };

// 相手からの球。widthは落とす場所の中央からの距離で、左右は1球ごとに無作為
type Feed = { shot: ShotType; from: Point; width: Range; depth: number };

export type Stage = {
  shot: ShotType;
  // サーブの練習ではnull
  feed: Feed | null;
  // 入れる枠のネットからの距離。サーブの枠はサービスボックス
  depth: Range;
};

const BASELINE: Point = { x: 0, z: -HALF_LENGTH };
// 狙いの印が相手に隠れないよう、中央を避けた位置
const NET: Point = { x: 1.5, z: -3 };
const serveStage = (shot: ShotType): Stage => ({ shot, feed: null, depth: [0, SERVICE_LINE] });

export const STAGES: readonly Stage[] = [
  {
    shot: 'topspin',
    feed: { shot: 'flat', from: BASELINE, width: [0.5, 1.5], depth: 8 },
    depth: [SERVICE_LINE, HALF_LENGTH],
  },
  {
    shot: 'slice',
    feed: { shot: 'flat', from: BASELINE, width: [2.8, 3.6], depth: 8.5 },
    depth: [4, HALF_LENGTH],
  },
  {
    shot: 'lob',
    feed: { shot: 'slice', from: NET, width: [0.5, 2], depth: 9 },
    depth: [7.5, HALF_LENGTH],
  },
  {
    shot: 'drop',
    feed: { shot: 'slice', from: BASELINE, width: [0.5, 1.5], depth: 5.5 },
    depth: [0, 5.5],
  },
  {
    shot: 'flat',
    feed: { shot: 'topspin', from: BASELINE, width: [0.5, 1.5], depth: 8 },
    depth: [5, HALF_LENGTH],
  },
  serveStage('flatServe'),
  serveStage('sliceServe'),
  serveStage('kickServe'),
];

// 枠に入った、枠の外、違う球種、ネット、アウト、返せなかった
export type Verdict = 'success' | 'offTarget' | 'otherShot' | 'net' | 'out' | 'missed';
export type Judged = { verdict: Verdict; shot: ShotType; points: number };

type PracticePhase =
  | { name: 'ready'; until: number }
  | { name: 'play' }
  | { name: 'result'; until: number }
  | { name: 'over' };

export type Practice = {
  stage: Stage;
  match: MatchState;
  phase: PracticePhase;
  target: Area;
  // 終わった球の判定
  results: readonly Verdict[];
  points: ShotPoints;
  // 直前のstepで決まった判定
  judged: Judged | null;
};

const IDLE: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: 0 }, shot: null };

export const isCleared = ({ results }: Practice): boolean =>
  results.filter((verdict) => verdict === 'success').length >= GOAL;

const after = (match: MatchState, seconds: number) => match.tick + seconds * STEPS_PER_SECOND;

// サーブは1球ごとに左右を入れ替え、対角のサービスボックスが枠
function targetOf(stage: Stage, balls: number): Area {
  const right = balls % 2 === 0;
  const half: Range = right ? [-SINGLES_HALF_WIDTH, 0] : [0, SINGLES_HALF_WIDTH];
  return { x: stage.feed ? [-SINGLES_HALF_WIDTH, SINGLES_HALF_WIDTH] : half, depth: stage.depth };
}

function prepare(practice: Practice, seconds: number): Practice {
  const { stage, results } = practice;
  const [player, feeder] = practice.match.players;
  const match: MatchState = {
    ...practice.match,
    // 球が出る前に押した球種は、試合と同じく取り消し。体力は1球ごとに満タン
    players: [{ ...player, stamina: 1, reserved: null }, feeder],
    ball: null,
    phase: { name: 'rally' },
    score: { ...NEW_SCORE, points: [results.length % 2, 0] },
    secondServe: false,
    events: [],
  };
  const next = { ...practice, target: targetOf(stage, results.length) };
  return stage.feed
    ? { ...next, match, phase: { name: 'ready', until: after(match, seconds) } }
    : { ...next, match: setUpServe(match), phase: { name: 'play' } };
}

// 習得前の球種もすべて使える練習の開始
export function createPractice(stage: Stage, skills: Skills, surface: Surface = 'hard'): Practice {
  const known = { ...skills, shots: LEARNABLE_SHOTS };
  const match = createMatch([MIN_LEVEL, MIN_LEVEL], 0, [known, NEW_SKILLS], false, surface);
  if (stage.feed) {
    match.players[0].position = { x: 0, z: HALF_LENGTH + 0.8 };
    match.players[1].position = stage.feed.from;
  }
  const practice: Practice = {
    stage,
    match,
    phase: { name: 'play' },
    target: targetOf(stage, 0),
    results: [],
    points: {},
    judged: null,
  };
  return prepare(practice, START_SECONDS);
}

function feedBall(match: MatchState, { shot, from, width, depth }: Feed, rng: Rng): MatchState {
  const side = rng() < 0.5 ? -1 : 1;
  const aim = { x: side * (width[0] + (width[1] - width[0]) * rng()), z: depth };
  const launch = aimShot(shot, 0, { ...from, y: FEED_HEIGHT }, aim);
  const time = timeOf(match);
  const shots = match.shots + 1;
  const [player, feeder] = match.players;
  return {
    ...match,
    players: [player, { ...feeder, lastHit: { time, kind: 'stroke' } }],
    ball: { ...launch, bounces: 0, hitter: 1, serve: false, touchedNet: false, shot: shots },
    shots,
    events: [{ kind: 'hit', hit: { player: 1, time, ...launch } }],
  };
}

function contains({ x, depth }: Area, at: Vec3): boolean {
  const within = (value: number, [min, max]: Range) =>
    value >= min - BALL_RADIUS && value <= max + BALL_RADIUS;
  return within(at.x, x) && within(-at.z, depth);
}

// 自分の球が落ちるか、返せずに終わったときの判定
function judge({ stage, target }: Practice, { ball, events }: MatchState): Judged | null {
  if (!ball) return null;
  const { type: shot, touchedNet, position } = ball;
  const ended = events.find((event) => event.kind === 'point' || event.kind === 'fault');
  if (ball.hitter === 1) return ended ? { verdict: 'missed', shot: stage.shot, points: 0 } : null;
  if (!events.some((event) => event.kind === 'bounce')) return null;
  if (touchedNet) return { verdict: 'net', shot, points: 0 };
  if (ended) return { verdict: 'out', shot, points: 0 };
  if (shot !== stage.shot) return { verdict: 'otherShot', shot, points: POINTS_IN_COURT };
  return contains(target, position)
    ? { verdict: 'success', shot, points: POINTS_ON_TARGET }
    : { verdict: 'offTarget', shot, points: POINTS_IN_COURT };
}

// 1/120秒分の進行
export function stepPractice(previous: Practice, input: PlayerInput, rng: Rng): Practice {
  const { stage, phase, results, points } = previous;
  const moved = step(previous.match, [input, IDLE], rng);
  const judged = phase.name === 'play' ? judge(previous, moved) : null;
  // 得点とフォルトは練習では不使用
  const events = moved.events.filter(({ kind }) => kind === 'hit' || kind === 'bounce');
  const match: MatchState = { ...moved, events };
  const practice: Practice = { ...previous, match, judged };

  if (judged) {
    const { shot } = judged;
    return {
      ...practice,
      phase: { name: 'result', until: after(match, RESULT_SECONDS) },
      results: [...results, judged.verdict],
      points: { ...points, [shot]: (points[shot] ?? 0) + judged.points },
    };
  }
  if (phase.name === 'ready' && match.tick >= phase.until && stage.feed) {
    return { ...practice, match: feedBall(match, stage.feed, rng), phase: { name: 'play' } };
  }
  if (phase.name === 'result' && match.tick >= phase.until) {
    return results.length >= BALLS
      ? { ...practice, phase: { name: 'over' } }
      : prepare(practice, READY_SECONDS);
  }
  return practice;
}

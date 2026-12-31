import type { LossReason, MatchBall, MatchEvent, MatchState, Phase, Player, ShotEvent } from '../core/match';
import type { Point } from '../core/player';
import type { Score, Side } from '../core/score';
import { SHOT_TYPES } from '../core/shots';
import { FRIEND_LEVEL, parseFriendSkills, type Skills } from '../core/skills';
import { parseSurface } from '../core/surface';
import type { Vec3 } from '../core/vec';
import { DEFAULT_LOOK, parseLook, type Look } from '../render/look';
import type { Checkpoint, TimedInput } from './hostedMatch';
import {
  boolean,
  integer,
  list,
  matching,
  nullable,
  number,
  object,
  oneOf,
  pair,
  tagged,
  within,
  type Parser,
} from './parse';

type MovingPlayer = Omit<Player, 'level' | 'skills'>;
// 試合中に変わらないレベルとスキルを除いた状態
type Snapshot = Omit<MatchState, 'players'> & { players: [MovingPlayer, MovingPlayer] };

// 端末とサーバーの間でやり取りするデータ
export type ClientMessage = { kind: 'input' } & TimedInput;
export type ServerMessage =
  | { kind: 'room'; code: string }
  // lookは相手の見た目。skillsは、受け取る人、相手の順
  | { kind: 'start'; look: Look; skills: [Skills, Skills]; state: Snapshot }
  // gapは、受け取る端末の時計とのずれ
  | { kind: 'state'; gap: number | null; state: Snapshot }
  // 相手が戻るのを待っている間。leftは残りの秒数。試合の開始か再開は、次のstart
  | { kind: 'wait'; left: number };

// 切断するときの理由
export const CLOSE = {
  over: 1000,
  // 端末から。つなぎ直すための切断
  retry: 4000,
  invalid: 4400,
  notFound: 4404,
  expired: 4408,
  timeUp: 4409,
  left: 4410,
  silent: 4411,
  busy: 4429,
} as const;

// 読み間違えやすい I O 0 1 を除いた32文字
export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE = /^[A-HJ-NP-Z2-9]{6}$/;

// 相手の参加と、2人がそろって始めるのを待つ時間、1試合の上限
export const WAIT_MS = 5 * 60_000;
export const MATCH_MS = 30 * 60_000;
// 何も届かない相手を切れたとみなすまでと、再接続を待つ時間
export const SILENCE_MS = 5_000;
export const RETURN_MS = 60_000;
// 電波の回復後にまとめて届く分を見込んだ、1人から10秒間に受け付ける数
export const MAX_MESSAGES = 600;

const MAX_CLIENT_LENGTH = 1_000;
const MAX_SERVER_LENGTH = 10_000;
// 狙いとして受け付ける、コート中央からの距離 (m)
const MAX_AIM = 30;

const side = oneOf<Side>(0, 1);
const shot = oneOf(...SHOT_TYPES);
const point = object<Point>({ x: number, z: number });
const vec = object<Vec3>({ x: number, y: number, z: number });

const flying = { type: shot, power: number, position: vec, velocity: vec, spin: vec };

const score = object<Score>({ tiebreak: boolean, points: pair(integer), games: pair(integer) });

const snapshot = object<Snapshot>({
  tick: integer,
  surface: parseSurface,
  players: pair(
    object<MovingPlayer>({
      position: point,
      velocity: point,
      stamina: number,
      reserved: nullable(shot),
      lastHit: nullable(object({ time: number, kind: oneOf('stroke', 'volley', 'smash', 'serve') })),
    }),
  ),
  ball: nullable(
    object<MatchBall>({
      ...flying,
      bounces: integer,
      hitter: side,
      serve: boolean,
      touchedNet: boolean,
      shot: integer,
    }),
  ),
  phase: tagged<Phase, 'name'>('name', {
    serve: object({ windup: nullable(object({ type: shot, until: number })) }),
    rally: object({}),
    pause: object({ until: number }),
    over: object({ winner: side }),
  }),
  score,
  server: side,
  secondServe: boolean,
  shots: integer,
  events: list(
    tagged<MatchEvent, 'kind'>('kind', {
      hit: object({ hit: object<ShotEvent>({ ...flying, player: side, time: number }) }),
      bounce: object({ position: vec }),
      fault: object({ reason: oneOf('out', 'net') }),
      point: object({
        winner: side,
        reason: oneOf<LossReason>('out', 'net', 'doubleFault', 'notReturned'),
        gameWon: boolean,
      }),
    }),
  ),
});

const move = within(1);
const aim = within(MAX_AIM);

const clientMessage = tagged<ClientMessage, 'kind'>('kind', {
  input: object({
    tick: integer,
    at: number,
    input: object({
      move: object<Point>({ x: move, z: move }),
      aim: object<Point>({ x: aim, z: aim }),
      shot: nullable(shot),
    }),
  }),
});

const look: Parser<Look> = (value) => parseLook(value) ?? DEFAULT_LOOK;
const skills: Parser<Skills> = (value) => {
  const parsed = parseFriendSkills(value);
  if (!parsed) throw new TypeError('unexpected skills');
  return parsed;
};

const serverMessage = tagged<ServerMessage, 'kind'>('kind', {
  room: object({ code: matching(CODE) }),
  start: object({ look, skills: pair(skills), state: snapshot }),
  state: object({ gap: nullable(number), state: snapshot }),
  wait: object({ left: integer }),
});

const checkpoint = object<Checkpoint>({ score, server: side, stamina: pair(number) });

// 届いたデータの検査。想定外の形はnull
function parse<T>(data: unknown, parser: Parser<T>, maxLength: number): T | null {
  if (typeof data !== 'string' || data.length > maxLength) return null;
  try {
    return parser(JSON.parse(data));
  } catch {
    return null;
  }
}

export const parseClientMessage = (data: unknown): ClientMessage | null =>
  parse(data, clientMessage, MAX_CLIENT_LENGTH);
// 接続するときに送る、自分の振り分け
export const parseSentSkills = (data: unknown): Skills | null => parse(data, skills, MAX_CLIENT_LENGTH);
// サーバーが保存した途中経過。更新で形が変わった場合はnull
export const parseCheckpoint = (data: unknown): Checkpoint | null => parse(data, checkpoint, MAX_CLIENT_LENGTH);
export const parseServerMessage = (data: unknown): ServerMessage | null =>
  parse(data, serverMessage, MAX_SERVER_LENGTH);

export function toSnapshot(state: MatchState): Snapshot {
  const strip = ({ level: _, skills: __, ...moving }: Player): MovingPlayer => moving;
  return { ...state, players: [strip(state.players[0]), strip(state.players[1])] };
}

export function fromSnapshot(state: Snapshot, skills: [Skills, Skills]): MatchState {
  const player = (side: Side): Player => ({ ...state.players[side], level: FRIEND_LEVEL, skills: skills[side] });
  return { ...state, players: [player(0), player(1)] };
}

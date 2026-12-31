import { STEPS_PER_SECOND } from '../core/ball';
import { createMatch, setUpServe, step, type MatchState, type Player, type PlayerInput } from '../core/match';
import { mirror, mirrorInput } from '../core/mirror';
import type { Rng } from '../core/rng';
import type { Score, Side } from '../core/score';
import { FRIEND_LEVEL, type Skills } from '../core/skills';
import type { Surface } from '../core/surface';
import { SILENCE_MS } from './protocol';

// tickは、操作を使う時点。atは、送った端末の時計
export type TimedInput = { tick: number; at: number; input: PlayerInput };

export const IDLE: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -9 }, shot: null };

// 先の時点の操作として受け付ける上限
const MAX_LEAD = STEPS_PER_SECOND;
// 操作が届かない選手を止めるまでと、切れたとみなすまで
const STOP_AFTER = STEPS_PER_SECOND;
const SILENT_AFTER = (SILENCE_MS / 1000) * STEPS_PER_SECOND;
// 再開してから、サーブを打てるようになるまで
const RESTART_AFTER = 2 * STEPS_PER_SECOND;

export const createFriendMatch = (skills: [Skills, Skills], tiebreak = false, surface?: Surface): MatchState =>
  createMatch([FRIEND_LEVEL, FRIEND_LEVEL], 0, skills, tiebreak, surface);

// 途中から始めるための、ポイントの始まりの状態
export type Checkpoint = { score: Score; server: Side; stamina: [number, number] };

// ポイントの前か、決まった直後の試合の記録
export const checkpointOf = ({ score, server, players }: MatchState): Checkpoint => ({
  score,
  server,
  stamina: [players[0].stamina, players[1].stamina],
});

// 決着がついていれば、すぐに終わる試合
export function resumeFriendMatch(
  skills: [Skills, Skills],
  { score, server, stamina }: Checkpoint,
  surface?: Surface,
): MatchState {
  const first = createFriendMatch(skills, score.tiebreak, surface);
  const player = (side: Side): Player => ({ ...first.players[side], stamina: stamina[side] });
  const state = setUpServe({ ...first, players: [player(0), player(1)], score, server });
  return { ...state, phase: { name: 'pause', until: RESTART_AFTER } };
}

// サーバーで進める試合。nowは、試合開始からの経過をtickで表した時刻
export class HostedMatch {
  state: MatchState;
  private readonly waiting: [TimedInput[], TimedInput[]] = [[], []];
  private readonly current: [PlayerInput, PlayerInput] = [IDLE, mirrorInput(IDLE)];
  // 最後に操作が届いた時刻
  private readonly heardAt: [number, number] = [0, 0];
  // 端末の時計とのずれ。通信の遅れを含む。操作が届くまではnull
  private readonly gaps: [number | null, number | null] = [null, null];

  constructor(
    skills: [Skills, Skills],
    private readonly rng: Rng,
    tiebreak = false,
    checkpoint?: Checkpoint,
    surface?: Surface,
  ) {
    this.state = checkpoint
      ? resumeFriendMatch(skills, checkpoint, surface)
      : createFriendMatch(skills, tiebreak, surface);
  }

  // 2人とも画面にいて、操作が届き始めたか
  get ready(): boolean {
    return !this.gaps.includes(null);
  }

  receive(side: Side, { tick, at, input }: TimedInput, now: number): void {
    this.heardAt[side] = now;
    this.gaps[side] = now - at;
    this.waiting[side].push({
      tick: Math.min(tick, now + MAX_LEAD),
      at,
      input: side === 0 ? input : mirrorInput(input),
    });
  }

  // 現在までの進行。返すのは、何かが起きた時点と最新の状態
  advance(now: number): MatchState[] {
    const states: MatchState[] = [];
    while (this.state.tick + 1 <= now && this.state.phase.name !== 'over') {
      if (states.at(-1)?.events.length === 0) states.pop();
      this.state = step(this.state, [this.take(0), this.take(1)], this.rng);
      states.push(this.state);
    }
    return states;
  }

  // その選手に送る内容。どちらも、自分が0で手前
  viewFor(side: Side, state: MatchState): { state: MatchState; gap: number | null } {
    return { state: side === 0 ? state : mirror(state), gap: this.gaps[side] };
  }

  // 操作が届かなくなった選手
  silentSides(now: number): Side[] {
    return ([0, 1] as const).filter((side) => now - this.heardAt[side] > SILENT_AFTER);
  }

  private take(side: Side): PlayerInput {
    const tick = this.state.tick + 1;
    const waiting = this.waiting[side];
    let shot: PlayerInput['shot'] = null;
    while (waiting[0] && waiting[0].tick <= tick) {
      const { input } = waiting.shift()!;
      shot = input.shot ?? shot;
      this.current[side] = input;
    }
    const { move, aim } = this.current[side];
    const stopped = tick - this.heardAt[side] > STOP_AFTER;
    // 相手が画面に戻る前のサーブは無効
    return { move: stopped ? IDLE.move : move, aim, shot: this.ready ? shot : null };
  }
}

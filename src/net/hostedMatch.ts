import { STEPS_PER_SECOND } from '../core/ball';
import { createMatch, step, type MatchState, type PlayerInput } from '../core/match';
import { mirror, mirrorInput } from '../core/mirror';
import type { Rng } from '../core/rng';
import type { Side } from '../core/score';
import { FRIEND_LEVEL, type Skills } from '../core/skills';
import { WAIT_MS } from './protocol';

// tickは、操作を使う時点。atは、送った端末の時計
export type TimedInput = { tick: number; at: number; input: PlayerInput };

export const IDLE: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -9 }, shot: null };

// 先の時点の操作として受け付ける上限
const MAX_LEAD = STEPS_PER_SECOND;
// 操作が届かない選手を止めるまでと、試合を終えるまで
const STOP_AFTER = STEPS_PER_SECOND;
const LEAVE_AFTER = 30 * STEPS_PER_SECOND;
// 合言葉を送るために画面を離れている人を待つ時間
const ARRIVE_AFTER = (WAIT_MS / 1000) * STEPS_PER_SECOND;

export const createFriendMatch = (skills: [Skills, Skills], tiebreak = false): MatchState =>
  createMatch([FRIEND_LEVEL, FRIEND_LEVEL], 0, skills, tiebreak);

// サーバーで進める試合。nowは、試合開始からの経過をtickで表した時刻
export class HostedMatch {
  state: MatchState;
  private readonly waiting: [TimedInput[], TimedInput[]] = [[], []];
  private readonly current: [PlayerInput, PlayerInput] = [IDLE, mirrorInput(IDLE)];
  // 最後に操作が届いた時刻
  private readonly heardAt: [number | null, number | null] = [null, null];
  // 端末の時計とのずれ。通信の遅れを含む
  private readonly gaps: [number | null, number | null] = [null, null];

  constructor(
    skills: [Skills, Skills],
    private readonly rng: Rng,
    tiebreak = false,
  ) {
    this.state = createFriendMatch(skills, tiebreak);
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

  isAbandoned(now: number): boolean {
    return this.heardAt.some((at) => (at === null ? now > ARRIVE_AFTER : now - at > LEAVE_AFTER));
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
    const stopped = tick - (this.heardAt[side] ?? tick) > STOP_AFTER;
    return { move: stopped ? IDLE.move : move, aim, shot };
  }
}

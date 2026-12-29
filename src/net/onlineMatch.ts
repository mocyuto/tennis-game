import { STEPS_PER_SECOND } from '../core/ball';
import { step, type MatchEvent, type MatchState, type Player, type PlayerInput } from '../core/match';
import { runPower } from '../core/player';
import type { ShotType } from '../core/shots';
import { IDLE, type TimedInput } from './hostedMatch';

// 操作を送る間隔
const SEND_EVERY = 4;
// 操作がサーバーでの出番より先に届くようにする余裕
const LEAD = 5;
// 早送りや巻き戻しで合わせる、時刻のずれの下限
const JUMP = STEPS_PER_SECOND / 2;
// 確定した状態から先読みする上限
const MAX_AHEAD = 2 * STEPS_PER_SECOND;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// 相手の操作は届かないため、今の速さのまま進み、中央へ打ち返すものとして予測
function guess(player: Player): PlayerInput {
  const { speed } = runPower(player);
  const { x, z } = player.velocity;
  return { move: { x: x / speed, z: z / speed }, aim: { x: 0, z: 9 }, shot: null };
}

export type Update = {
  // 打球が決まったときの、打った時点から今までの状態。弾道の描き直しに使用
  retraced: MatchState[];
  // 打てたと予測した球が、打てていなかった
  undone: boolean;
  // サーバーで決まり、まだ見せていない出来事
  events: MatchEvent[];
};

// 端末で先に進める試合。自分が常に0。時刻はtick単位の端末の時計
export class OnlineMatch {
  // 先読みした状態と、その1つ前
  state: MatchState;
  previous: MatchState;
  // サーバーで決まった最新の状態
  official: MatchState;
  // 進める速さの倍率
  rate = 1;
  private readonly inputs: TimedInput[] = [];
  private shot: ShotType | null = null;
  private gap: number | null = null;
  // 見せた最後の打球
  private shown = 0;
  // 結果を待たずに自分の打球を見せた時点
  private shownAt = 0;

  constructor(
    first: MatchState,
    private readonly send: (timed: TimedInput) => void,
  ) {
    this.state = this.previous = this.official = first;
  }

  // 画面に出す2人。ポイントの後の体力の回復は、サーバーで決まるまで先に見せない
  get players(): [Player, Player] {
    const { players, phase } = this.state;
    if (this.official.phase.name !== 'rally' || phase.name === 'rally') return players;
    const [me, rival] = this.official.players;
    return [
      { ...players[0], stamina: me.stamina },
      { ...players[1], stamina: rival.stamina },
    ];
  }

  // 1ステップの先読み。eventsは、結果を待たずに見せてよいものだけ
  next(input: PlayerInput, now: number): MatchState {
    this.shot = input.shot ?? this.shot;
    const tick = this.state.tick + 1;
    if (tick % SEND_EVERY === 0) {
      const timed = { tick, at: now, input: { ...input, shot: this.shot } };
      this.shot = null;
      this.inputs.push(timed);
      this.send(timed);
    }
    this.previous = this.state;
    this.state = this.predict(this.state);

    const { events, shots } = this.state;
    const hit = events.some((event) => event.kind === 'hit' && event.hit.player === 0) && shots > this.shown;
    if (hit) {
      this.shown = shots;
      this.shownAt = tick;
    }
    return { ...this.state, events: events.filter(({ kind }) => kind === 'bounce' || (kind === 'hit' && hit)) };
  }

  // 確定した状態からの先読みのやり直し
  receive(official: MatchState, gap: number | null, now: number): Update {
    this.official = official;
    const until = Math.max(official.tick, this.catchUp(gap, now));
    while (this.inputs[1] && this.inputs[1].tick <= official.tick) this.inputs.shift();

    this.state = this.previous = official;
    const states = [official];
    for (let tick = official.tick; tick < Math.min(until, official.tick + MAX_AHEAD); tick++) {
      this.previous = this.state;
      this.state = this.predict(this.state);
      states.push({ ...this.state, events: this.state.events.filter(({ kind }) => kind === 'bounce') });
    }

    const hit = official.events.some(({ kind }) => kind === 'hit');
    const known = hit && official.shots <= this.shown;
    if (hit && !known) this.shown = official.shots;
    // 操作が遅れて届き、少し後で打つことになる場合があるため、しばらく待ってからの判断
    const undone = this.state.shots < this.shown && official.tick > this.shownAt + 3 * SEND_EVERY;
    if (undone) this.shown = this.state.shots;
    return {
      retraced: hit ? states : [],
      undone,
      events: official.events.filter(({ kind }) => kind !== 'bounce' && !(kind === 'hit' && known)),
    };
  }

  // 時計のずれに応じた、進める速さの調整。返すのは、先読みで進める先
  private catchUp(gap: number | null, now: number): number {
    const { tick } = this.state;
    if (gap === null) return tick;
    // 遅れが増えたらすぐに、減ったらゆっくり反映
    this.gap ??= gap;
    this.gap += (gap - this.gap) * (gap > this.gap ? 0.2 : 0.02);
    const target = Math.round(now + this.gap + LEAD);
    this.rate = 1 + clamp((target - tick) / 60, -0.1, 0.1);
    return Math.abs(target - tick) > JUMP ? target : tick;
  }

  private predict(state: MatchState): MatchState {
    const tick = state.tick + 1;
    const latest = this.inputs.filter((timed) => timed.tick <= tick).at(-1);
    const input = latest?.input ?? IDLE;
    const mine = { ...input, shot: latest?.tick === tick ? input.shot : null };
    // ばらつきはサーバーが決めるため、狙いどおりの打球
    return step(state, [mine, guess(state.players[1])], () => 0);
  }
}

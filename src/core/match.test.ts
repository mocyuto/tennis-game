import { describe, expect, it } from 'vitest';
import { createCpu } from '../cpu/cpu';
import { spinVector } from './ball';
import { HALF_LENGTH } from './court';
import {
  FLAT_HEIGHT,
  MAX_CONTACT_HEIGHT,
  REACH,
  SMASH_HEIGHT,
  accepts,
  createMatch,
  hitSkills,
  isForehand,
  predictHit,
  predictLanding,
  step,
  timeOf,
  type MatchEvent,
  type MatchState,
  type PlayerInput,
} from './match';
import { addResult, xpToNext } from './progress';
import { seededRng, type Rng } from './rng';
import type { ShotType } from './shots';
import { NEW_SKILLS, type Skills } from './skills';
import { SURFACES, type Surface } from './surface';
import { plan } from './swing';
import { length, type Vec3 } from './vec';
import { NEW_SCORE, isCrucial, isMatchWon, pointLabel, winPoint, type Score, type Side } from './score';

// ばらつきなし / 上振れで必ずアウト
const PERFECT: Rng = () => 0;
const WILD: Rng = () => 0.99999;
// CPUが判断を誤らない値
const WISE: Rng = () => 0.9;
const IDLE: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: -2, z: -5 }, shot: null };
const FLAT: Skills = { ...NEW_SKILLS, shots: ['flat'] };
const SERVE: PlayerInput = { ...IDLE, shot: 'flatServe' };

function run(
  state: MatchState,
  inputs: (state: MatchState) => [PlayerInput, PlayerInput],
  rng: Rng,
  until: (state: MatchState) => boolean,
) {
  const events: MatchEvent[] = [];
  for (let i = 0; i < 120 * 60 * 60 && !until(state); i++) {
    state = step(state, inputs(state), rng);
    events.push(...state.events);
  }
  expect(until(state)).toBe(true);
  return { state, events };
}
const paused = (s: MatchState) => s.phase.name === 'pause';

describe('得点', () => {
  const play = (winners: Side[]) =>
    winners.reduce<Score>((score, side) => winPoint(score, side).score, NEW_SCORE);

  it('15 / 30 / 40 / デュース / アドバンテージ', () => {
    expect(pointLabel(play([0, 0, 1]), 0)).toBe('30');
    const deuce = play([0, 0, 0, 1, 1, 1]);
    expect([pointLabel(deuce, 0), pointLabel(deuce, 1)]).toEqual(['40', '40']);
    const advantage = winPoint(deuce, 1).score;
    expect([pointLabel(advantage, 0), pointLabel(advantage, 1)]).toEqual(['40', 'Ad']);
    expect(winPoint(advantage, 1)).toEqual({ score: { ...NEW_SCORE, games: [0, 1] }, gameWon: true });
    const again = winPoint(advantage, 0).score;
    expect([pointLabel(again, 0), pointLabel(again, 1)]).toEqual(['40', '40']);
  });

  it('ブレイクポイントとマッチポイントを見分ける', () => {
    const at = (points: [number, number], games: [number, number] = [0, 0], tiebreak = false): Score => ({
      tiebreak,
      points,
      games,
    });
    expect(isCrucial(NEW_SCORE, 0)).toBe(false);
    // 30-40、デュース、レシーブ側のアドバンテージ
    expect(isCrucial(at([2, 3]), 0)).toBe(true);
    expect(isCrucial(at([3, 3]), 0)).toBe(false);
    expect(isCrucial(at([3, 4]), 0)).toBe(true);
    // サーブ側のゲームポイントは、試合が決まるときだけ
    expect(isCrucial(at([3, 0]), 0)).toBe(false);
    expect(isCrucial(at([3, 0], [2, 0]), 0)).toBe(true);
    expect(isCrucial(at([3, 0], [0, 2]), 0)).toBe(false);
    for (const server of [0, 1] as const) {
      expect(isCrucial(at([5, 5], [0, 0], true), server)).toBe(false);
      expect(isCrucial(at([6, 5], [0, 0], true), server)).toBe(true);
      expect(isCrucial(at([6, 6], [0, 0], true), server)).toBe(false);
      // 決着後
      expect(isCrucial(at([7, 5], [0, 0], true), server)).toBe(false);
    }
  });

  it('タイブレークは7ポイント先取で、2点差がつくまで続く', () => {
    const at = (points: [number, number]): Score => ({ ...NEW_SCORE, tiebreak: true, points });
    expect([pointLabel(at([4, 6]), 0), pointLabel(at([4, 6]), 1)]).toEqual(['4', '6']);
    expect(winPoint(at([3, 0]), 0)).toEqual({ score: at([4, 0]), gameWon: false });
    expect(winPoint(at([6, 5]), 0)).toEqual({ score: at([7, 5]), gameWon: true });
    expect(winPoint(at([6, 6]), 0).gameWon).toBe(false);
    expect(isMatchWon(at([7, 6]), 0)).toBe(false);
    expect(winPoint(at([7, 8]), 1).gameWon).toBe(true);
    expect([isMatchWon(at([7, 9]), 0), isMatchWon(at([7, 9]), 1)]).toEqual([false, true]);
  });
});

describe('サーブ', () => {
  it('返せなければサーブ側のポイントになり、次は左側から打つ', () => {
    const start = createMatch([5, 5]);
    expect(start.players[0].position.x).toBeGreaterThan(0);
    const { state, events } = run(start, () => [SERVE, IDLE], PERFECT, paused);
    expect(events.at(-1)).toMatchObject({ kind: 'point', winner: 0, reason: 'notReturned' });
    const next = run(state, () => [IDLE, IDLE], PERFECT, (s) => s.phase.name === 'serve').state;
    expect(next.players[0].position.x).toBeLessThan(0);
    expect(next.score.points).toEqual([1, 0]);
  });

  it('2回続けて入らなければダブルフォルト', () => {
    const first = run(createMatch([1, 1]), () => [SERVE, IDLE], WILD, paused);
    expect(first.events.at(-1)?.kind).toBe('fault');
    expect(first.state.secondServe).toBe(true);
    const second = run(first.state, () => [SERVE, IDLE], WILD, (s) => s.score.points[1] === 1);
    expect(second.events.at(-1)).toMatchObject({ kind: 'point', winner: 1, reason: 'doubleFault' });
    expect(second.state.secondServe).toBe(false);
  });

  it('サーブは、押してから1秒で打つ', () => {
    const { state } = run(createMatch([1, 1]), () => [SERVE, IDLE], PERFECT, (s) => s.ball !== null);
    expect(timeOf(state)).toBeCloseTo(1, 1);
  });

  it('覚えていないサーブは打てない', () => {
    const kick = { ...IDLE, shot: 'kickServe' as const };
    const state = step(createMatch([10, 10]), [kick, IDLE], PERFECT);
    expect(state.phase).toEqual({ name: 'serve', windup: null });
    const learned = createMatch([10, 10], 0, [{ ...NEW_SKILLS, shots: ['kickServe'] }, NEW_SKILLS]);
    expect(step(learned, [kick, IDLE], PERFECT).phase).toMatchObject({ windup: { type: 'kickServe' } });
  });

  it('選べない球種は受け付けない', () => {
    const start = createMatch([1, 1]);
    expect(accepts(start, 0, 'flatServe')).toBe(true);
    expect(accepts(start, 0, 'sliceServe')).toBe(false);
    expect(accepts(start, 0, 'topspin')).toBe(false);
    expect(accepts(start, 1, 'topspin')).toBe(true);
    expect(accepts(start, 1, 'lob')).toBe(false);
    expect(accepts(start, 1, 'flat')).toBe(false);
    expect(accepts(createMatch([1, 1], 0, [NEW_SKILLS, FLAT]), 1, 'flat')).toBe(true);
    const windup = step(start, [SERVE, IDLE], PERFECT);
    expect(accepts(windup, 0, 'flatServe')).toBe(false);
    const { state } = run(windup, () => [IDLE, IDLE], PERFECT, paused);
    expect(accepts(state, 0, 'topspin')).toBe(false);
  });

  it('タイブレークのサーブは、最初の1ポイントの後、2ポイントごとに交代する', () => {
    const serve = (z: number): PlayerInput => ({ ...SERVE, aim: { x: 0, z } });
    let state = createMatch([5, 5], 0, [NEW_SKILLS, NEW_SKILLS], true);
    const servers: Side[] = [];
    // サーバーから見て右なら1、左なら-1
    const sides: number[] = [];
    for (let i = 0; i < 8; i++) {
      const { server, players } = state;
      servers.push(server);
      sides.push(Math.sign(players[server].position.x) * (server === 0 ? 1 : -1));
      state = run(state, () => [serve(-5), serve(5)], PERFECT, paused).state;
      state = run(state, () => [IDLE, IDLE], PERFECT, (s) => !paused(s)).state;
    }
    expect(servers).toEqual([0, 1, 1, 0, 0, 1, 1, 0]);
    expect(sides).toEqual([1, -1, 1, -1, 1, -1, 1, -1]);
    // どちらもサーブを返さないため、サーブした側のポイント
    expect(state.score).toEqual({ tiebreak: true, points: [4, 4], games: [0, 0] });
  });

  it('奥側のサーブも対角のボックスに入る', () => {
    const serve = { ...SERVE, aim: { x: 2, z: 5 } };
    const { events } = run(createMatch([5, 5], 1), () => [IDLE, serve], PERFECT, paused);
    expect(events.at(-1)).toMatchObject({ kind: 'point', winner: 1, reason: 'notReturned' });
  });
});

describe('返球', () => {
  const rally = (receiver: PlayerInput, z: number, skills = NEW_SKILLS) => {
    const start = createMatch([5, 5], 0, [NEW_SKILLS, skills]);
    const x = -3.3;
    start.players[1] = { ...start.players[1], position: { x, z } };
    return run(start, () => [SERVE, receiver], PERFECT, (s) => paused(s) || s.shots === 2);
  };

  it('予約しておくと届いた瞬間に打つ', () => {
    const { state } = rally({ ...IDLE, shot: 'topspin', aim: { x: 0, z: 8 } }, -HALF_LENGTH - 1, { ...NEW_SKILLS, forehand: 3, backhand: 3 });
    expect(state.ball).toMatchObject({ type: 'topspin', power: 3, hitter: 1, serve: false });
    expect(state.players[1].lastHit?.kind).toBe('stroke');
  });

  it('相手へ球が飛んでいる間も予約できる', () => {
    let { state } = rally({ ...IDLE, shot: 'topspin', aim: { x: 0, z: 8 } }, -HALF_LENGTH - 1);
    state = step(state, [IDLE, { ...IDLE, shot: 'slice' }], PERFECT);
    expect(state.players[1].reserved).toBe('slice');
  });

  it('予約しなければ打たない', () => {
    expect(rally(IDLE, -HALF_LENGTH - 1).state.shots).toBe(1);
  });

  it('覚えていない球種は予約できない', () => {
    const drop: PlayerInput = { ...IDLE, shot: 'drop' };
    expect(rally(drop, -HALF_LENGTH - 1).state.shots).toBe(1);
    expect(rally(drop, -HALF_LENGTH - 1, { ...NEW_SKILLS, shots: ['drop'] }).state.shots).toBe(2);
  });

  it('サーブはバウンド前に打てない', () => {
    const { events } = rally({ ...IDLE, shot: 'slice' }, -4);
    expect(events.slice(0, 2).map((e) => e.kind)).toEqual(['hit', 'bounce']);
  });

  it('ネット前ではボレーになる', () => {
    const skills: Skills = { ...NEW_SKILLS, power: 2, forehand: 2, backhand: 2 };
    const start = createMatch([5, 5], 0, [skills, skills]);
    const back = { ...IDLE, shot: 'topspin' as const, aim: { x: 0, z: 9 } };
    const { state } = run(
      start,
      (s) => {
        // サーブ直後に前へ詰める
        if (s.shots === 1) s.players[0].position = { x: 0, z: 3 };
        return [s.shots === 0 ? SERVE : { ...IDLE, shot: 'slice' }, back];
      },
      PERFECT,
      (s) => paused(s) || s.shots === 3,
    );
    expect(state.players[0].lastHit?.kind).toBe('volley');
  });

  it.each(SURFACES)('止まっていれば、先読みした打点と時刻で打つ (%s)', (surface) => {
    const start = createMatch([5, 5], 0, undefined, false, surface);
    start.players[1].position = { x: -3.3, z: -HALF_LENGTH - 1 };
    const back = { ...IDLE, shot: 'topspin' as const, aim: { x: 0, z: 8 } };
    const served = run(start, () => [SERVE, back], PERFECT, (s) => s.shots === 1).state;
    expect(predictHit(start, 1)).toBeNull();
    expect(predictHit(served, 0)).toBeNull();
    const predicted = predictHit(served, 1)!;
    const { state, events } = run(served, () => [IDLE, back], PERFECT, (s) => s.shots === 2);
    const hit = events.find((e) => e.kind === 'hit')!.hit;
    expect(predicted).toMatchObject({ kind: 'stroke', position: hit.position });
    expect(predicted.distance).toBeLessThan(REACH);
    expect(predicted.seconds).toBeCloseTo((state.tick - served.tick) / 120, 1);
  });

  it('届かない位置なら、先読みした打点は届く範囲の外になる', () => {
    const start = createMatch([5, 5]);
    start.players[1].position = { x: 4, z: -HALF_LENGTH - 1 };
    const { state } = run(start, () => [SERVE, IDLE], PERFECT, (s) => s.shots === 1);
    expect(predictHit(state, 1)!.distance).toBeGreaterThan(REACH);
  });
});

describe('スキル', () => {
  it('球威を上げるとサーブが速くなる', () => {
    const serveSpeed = (power: number) => {
      const start = createMatch([10, 10], 0, [{ ...NEW_SKILLS, power }, NEW_SKILLS]);
      const { state } = run(start, () => [SERVE, IDLE], () => 0.5, (s) => s.shots === 1);
      return length(state.ball!.velocity) * 3.6;
    };
    expect(serveSpeed(5)).toBeGreaterThan(serveSpeed(0) * 1.8);
  });

  it('足の速さを上げると同じ時間で遠くまで動く', () => {
    const start = createMatch([10, 10], 0, [NEW_SKILLS, { ...NEW_SKILLS, speed: 5 }]);
    const slow = createMatch([10, 10]);
    const moved = (state: MatchState) => {
      const from = state.players[1].position.x;
      for (let i = 0; i < 120; i++) state = step(state, [IDLE, { ...IDLE, move: { x: 1, z: 0 } }], PERFECT);
      return state.players[1].position.x - from;
    };
    expect(moved(start)).toBeGreaterThan(moved(slow) * 1.15);
  });
});

describe('体力', () => {
  const RUN: PlayerInput = { ...IDLE, move: { x: 1, z: 0 } };
  // ラリー中の、奥の選手が1球返した直後の体力
  const afterHit = (shot: ShotType, stamina = 0) => {
    const start = createMatch([10, 10], 0, [NEW_SKILLS, { ...NEW_SKILLS, stamina, shots: ['lob', 'drop'] }]);
    start.players[1].position = { x: -3.3, z: -HALF_LENGTH - 1 };
    const back = { ...IDLE, shot, aim: { x: 0, z: 8 } };
    return run(start, () => [SERVE, back], PERFECT, (s) => s.shots === 2).state.players[1].stamina;
  };

  it('打つと減り、ロブはほかの球種の3割で済む', () => {
    const cost = 1 - afterHit('topspin');
    expect(cost).toBeCloseTo(0.045);
    expect(1 - afterHit('slice')).toBeCloseTo(cost);
    expect(1 - afterHit('lob')).toBeCloseTo(cost * 0.3);
  });

  it('スキルを最大にすると、減り方が半分になる', () => {
    expect(1 - afterHit('topspin', 5)).toBeCloseTo((1 - afterHit('topspin')) / 2);
  });

  it('ラリー中に走った距離だけ減り、サーブを待つ間は減らない', () => {
    const start = createMatch([1, 1]);
    const waiting = run(start, () => [IDLE, RUN], PERFECT, (s) => s.tick === 60).state;
    expect(waiting.players[1].stamina).toBe(1);
    const from = run(start, () => [SERVE, IDLE], PERFECT, (s) => s.shots === 1).state;
    const to = run(from, () => [IDLE, RUN], PERFECT, (s) => s.tick === from.tick + 60).state;
    const distance = to.players[1].position.x - from.players[1].position.x;
    expect(distance).toBeGreaterThan(1);
    expect(1 - to.players[1].stamina).toBeCloseTo(distance * 0.012);
  });

  it('ポイントが終わると一部、ゲームが終わると全部戻り、フォルトでは戻らない', () => {
    const tired = (points: [number, number]) => {
      const start = createMatch([1, 1]);
      start.score = { ...start.score, points };
      start.players = [{ ...start.players[0], stamina: 0.2 }, { ...start.players[1], stamina: 0.9 }];
      return start;
    };
    const staminaOf = (state: MatchState) => state.players.map(({ stamina }) => stamina);
    // サーブで打つ1回分の減り
    const point = run(tired([0, 0]), () => [SERVE, IDLE], PERFECT, paused).state;
    expect(staminaOf(point)[0]).toBeCloseTo(0.2 - 0.045 + 0.3);
    expect(staminaOf(point)[1]).toBe(1);
    const game = run(tired([3, 0]), () => [SERVE, IDLE], PERFECT, paused).state;
    expect(game.score.games).toEqual([1, 0]);
    expect(staminaOf(game)).toEqual([1, 1]);
    const fault = run(tired([0, 0]), () => [SERVE, IDLE], WILD, paused).state;
    expect(fault.secondServe).toBe(true);
    expect(staminaOf(fault)[0]).toBeCloseTo(0.2 - 0.045);
  });
});

describe('途中の球', () => {
  // 手前 (0) か奥 (1) の選手が打った直後の状態
  const flying = (hitter: Side, from: Vec3, velocity: Vec3, rival: { x: number; z: number }) => {
    const start = createMatch([5, 3]);
    start.phase = { name: 'rally' };
    start.shots = 1;
    start.players[hitter === 0 ? 1 : 0].position = rival;
    start.ball = {
      type: 'topspin',
      power: 2,
      position: from,
      velocity,
      spin: spinVector('topspin', velocity),
      bounces: 0,
      hitter,
      serve: false,
      touchedNet: false,
      shot: 1,
    };
    return start;
  };

  it.each([0.7, 1, 1.2])('相手のネットミスは、ネットから%f mにいても打ち返さない', (z) => {
    const start = flying(1, { x: 0, y: 1, z: -8 }, { x: 0, y: 2.2, z: 20 }, { x: 0.3, z });
    const { state, events } = run(start, () => [{ ...IDLE, shot: 'slice' }, IDLE], PERFECT, paused);
    expect(state.shots).toBe(1);
    expect(events.at(-1)).toMatchObject({ kind: 'point', winner: 0, reason: 'net' });
  });

  it.each([[0, 2.2], [5, 2.9]])('CPUが左右に振る幅は、レベルでなくストロークの段階で決まる: %i段階', (stage, width) => {
    for (const level of [1, 10]) {
      // 相手はベースライン付近
      let state = flying(0, { x: 0, y: 1, z: 11 }, { x: 0, y: 6, z: -17 }, { x: 0, z: -12.7 });
      state.players[0].position = { x: 2, z: 12 };
      state.players[1].skills = { ...NEW_SKILLS, forehand: stage, backhand: stage };
      const cpu = createCpu(1, level, WISE);
      let input = cpu(state);
      for (let i = 0; i < 400 && !input.shot; i++) {
        state = step(state, [IDLE, input], PERFECT);
        input = cpu(state);
      }
      expect(input.shot).toBe('topspin');
      expect(input.aim.x).toBeCloseTo(-width);
    }
  });

  it.each<[string, Partial<Skills>, number, 'stroke' | 'volley']>([
    ['フォアハンドだけ最大のストローク', { forehand: 5 }, -12.7, 'stroke'],
    ['バックハンドだけ最大のストローク', { backhand: 5 }, -12.7, 'stroke'],
    ['安定感だけ最大のボレー', { control: 5 }, -3, 'volley'],
    ['フォアハンドとバックハンドだけ最大のボレー', { forehand: 5, backhand: 5 }, -3, 'volley'],
  ])('CPUが左右に振る幅は、実際の打ち方の段階に合う: %s', (_, raised, z, kind) => {
    const skills: Skills = { ...NEW_SKILLS, ...raised };
    const velocity = { x: 0, y: 6, z: kind === 'volley' ? -22 : -17 };
    const start = flying(0, { x: 0, y: 1, z: 11 }, velocity, { x: 0, z });
    start.players[0].position = { x: 2, z: 12 };
    start.players[1].skills = skills;
    const cpu = createCpu(1, 10, WISE);
    let aimX = 0;
    const act = (s: MatchState): [PlayerInput, PlayerInput] => {
      const input = cpu(s);
      if (input.shot) aimX = input.aim.x;
      return [IDLE, input];
    };
    const { state } = run(start, act, PERFECT, (s) => paused(s) || s.shots === 2);
    const player = state.players[1];
    expect(player.lastHit?.kind).toBe(kind);
    const { control } = hitSkills(skills, kind, isForehand(player.position, state.ball!.position, 1));
    // ネット前では厳しいコース
    const [narrow, wide] = kind === 'volley' ? [-2.9, -3.3] : [-2.2, -2.9];
    expect(aimX).toBeCloseTo(control === 5 ? wide : narrow);
  });

  it('サーブ、ボレー、スマッシュは球威と安定感、ストロークは打つ側の段階を使う', () => {
    const skills: Skills = { ...NEW_SKILLS, forehand: 1, backhand: 2, power: 3, control: 4 };
    for (const kind of ['serve', 'volley', 'smash'] as const) {
      expect(hitSkills(skills, kind, true)).toMatchObject({ power: 3, control: 4 });
      expect(hitSkills(skills, kind, false)).toMatchObject({ power: 3, control: 4 });
    }
    expect(hitSkills(skills, 'stroke', true)).toEqual({ power: 1, control: 1 });
    expect(hitSkills(skills, 'stroke', false)).toEqual({ power: 2, control: 2 });
  });

  // ボレーは球威2、フォアハンドは3段階、バックハンドは4段階
  it.each<[string, Side, number, number, boolean, number]>([
    ['手前の右側はフォアハンド', 0, 0.5, 12.5, true, 3],
    ['手前の左側はバックハンド', 0, -0.5, 12.5, false, 4],
    ['奥の右側はフォアハンド', 1, -0.5, 12.5, true, 3],
    ['奥の左側はバックハンド', 1, 0.5, 12.5, false, 4],
    ['ボレーは右側でも球威', 0, 0.5, 3, true, 2],
    ['ボレーは左側でも球威', 0, -0.5, 3, false, 2],
  ])('打球に使う段階: %s', (_, side, ballX, depth, forehand, power) => {
    const end = side === 0 ? 1 : -1;
    const start = flying(side === 0 ? 1 : 0, { x: ballX, y: 1.8, z: -6 * end }, { x: 0, y: 2.5, z: 20 * end }, { x: 0, z: depth * end });
    start.players[side].skills = { ...NEW_SKILLS, power: 2, forehand: 3, backhand: 4 };
    const hit: PlayerInput = { ...IDLE, shot: 'topspin', aim: { x: 0, z: -9 * end } };
    const { state } = run(start, () => [hit, hit], () => 0.5, (s) => paused(s) || s.shots === 2);
    expect(state.ball).toMatchObject({ hitter: side, power });
    expect(isForehand(state.players[side].position, state.ball!.position, side)).toBe(forehand);
    expect(state.players[side].lastHit?.kind).toBe(depth === 3 ? 'volley' : 'stroke');
  });

  // 高く弾む相手のトップスピンを、立つ深さを変えて打つ
  const returnHigh = (z: number, shot: 'flat' | 'topspin', surface: Surface = 'hard', depth = 9) => {
    const { position, velocity } = plan({
      type: 'topspin',
      skills: { power: 0, control: 0 },
      position: { x: 0, y: 1, z: -HALF_LENGTH },
      aim: { x: 0, z: depth },
      moving: 0,
      tired: 0,
      kind: 'stroke',
      shotStage: 0,
      secondServe: false,
    });
    const start = flying(1, position, velocity, { x: 0.5, z });
    start.surface = surface;
    start.players[0].skills = FLAT;
    const input = { ...IDLE, shot, aim: { x: 0, z: -9.5 } };
    const { events } = run(start, () => [input, IDLE], () => 0.5, (s) => paused(s) || s.shots === 2);
    const hit = events.find((event) => event.kind === 'hit');
    return hit?.kind === 'hit' ? hit.hit : null;
  };

  it('フラットは、バウンド後の打点が高いときだけ打てて、低ければトップスピンになる', () => {
    const types = new Set<string>();
    for (let z = 9.6; z < 17; z += 0.4) {
      const flat = returnHigh(z, 'flat')!;
      const { y } = flat.position;
      types.add(flat.type);
      expect(flat.type, `打点 ${y}`).toBe(y >= FLAT_HEIGHT ? 'flat' : 'topspin');
      expect(y).toBeLessThanOrEqual(MAX_CONTACT_HEIGHT);
      // 低い打点では、トップスピンを選んだときと同じ球
      if (y < FLAT_HEIGHT) expect(flat).toEqual(returnHigh(z, 'topspin'));
    }
    expect(types.size).toBe(2);
  });

  it('高い打点でも、ボレーではフラットにならない', () => {
    const start = flying(1, { x: 0, y: 1.8, z: -6 }, { x: 0, y: 2.5, z: 20 }, { x: 0.5, z: 3 });
    start.players[0].skills = FLAT;
    const { state } = run(start, () => [{ ...IDLE, shot: 'flat' }, IDLE], () => 0.5, (s) => paused(s) || s.shots === 2);
    expect(state.players[0].lastHit?.kind).toBe('volley');
    expect(state.ball!.type).toBe('topspin');
  });

  // ネット前で、頭上へ来た球を打つ
  const hitHigh = (shot: ShotType, height: number, bounces = 0, surface: Surface = 'hard') => {
    const start = flying(1, { x: 0.5, y: height, z: 3 }, { x: 0, y: 0, z: 12 }, { x: 0, z: 3.5 });
    start.ball = { ...start.ball!, bounces };
    start.surface = surface;
    start.players[0].skills = { ...NEW_SKILLS, shots: ['lob', 'drop', 'flat'], power: 1, forehand: 3, backhand: 3 };
    start.players[0].reserved = shot;
    const input = { ...IDLE, aim: { x: 2, z: -8.5 } };
    const { kind } = predictHit(start, 0)!;
    const { state } = run(start, () => [input, IDLE], () => 0.5, (s) => paused(s) || s.shots === 2);
    // 構えに使う先読みと、実際の打ち方の一致
    expect(state.players[0].lastHit?.kind).toBe(kind);
    return { kind, type: state.ball!.type, power: state.ball!.power, speed: length(state.ball!.velocity) };
  };

  it.each([0, 1])('頭上の球をトップスピンかフラットで打つと、球威の段階を使うスマッシュになる (バウンド%i回)', (bounces) => {
    for (const shot of ['topspin', 'flat'] as const) {
      const smash = hitHigh(shot, SMASH_HEIGHT + 0.3, bounces);
      expect(smash).toMatchObject({ kind: 'smash', type: 'flat', power: 1 });
      expect(smash.speed).toBeGreaterThan(hitHigh('slice', SMASH_HEIGHT + 0.3, bounces).speed * 1.5);
    }
  });

  it('低い球と、スライス、ロブ、ドロップではスマッシュにならない', () => {
    expect(hitHigh('topspin', SMASH_HEIGHT - 0.1)).toMatchObject({ kind: 'volley', type: 'topspin' });
    for (const shot of ['slice', 'lob', 'drop'] as const) {
      expect(hitHigh(shot, SMASH_HEIGHT + 0.3)).toMatchObject({ kind: 'volley', type: shot });
    }
  });

  it('クレーで弾んだ後の球は、2.3 m以上でスマッシュになる', () => {
    expect(hitHigh('topspin', 2.2, 1, 'clay')).toMatchObject({ kind: 'stroke', type: 'topspin' });
    expect(hitHigh('topspin', 2.4, 1, 'clay')).toMatchObject({ kind: 'smash', type: 'flat' });
    expect(hitHigh('topspin', 2.2, 0, 'clay')).toMatchObject({ kind: 'smash', type: 'flat' });
    expect(hitHigh('topspin', 2.2, 1, 'grass')).toMatchObject({ kind: 'smash', type: 'flat' });
  });

  it.each(SURFACES)('ベースラインの後ろで返す普通のトップスピンは、スマッシュにならない (%s)', (surface) => {
    const heights: number[] = [];
    for (let z = 12.7; z <= 14.5; z += 0.3) {
      const hit = returnHigh(z, 'topspin', surface)!;
      expect(hit.type, `ネットから${z} m`).toBe('topspin');
      heights.push(hit.position.y);
    }
    // クレーでは、ほかのコートの下限より高い打点
    expect(Math.max(...heights) > SMASH_HEIGHT).toBe(surface === 'clay');
  });

  it('CPUは浅いロブを前に出てスマッシュし、深いロブでは減る', () => {
    const smashed = (depth: number) => {
      let count = 0;
      for (let i = 0; i < 40; i++) {
        const rng = seededRng(i);
        const { position, velocity } = plan({
          type: 'lob',
          kind: 'stroke',
          skills: { power: 5, control: 5 },
          position: { x: 0, y: 1, z: HALF_LENGTH },
          aim: { x: (i % 5) - 2, z: -depth },
          moving: 0,
          tired: 0,
          shotStage: 5,
          secondServe: false,
        });
        const start = flying(0, position, velocity, { x: 0, z: -12.7 });
        start.ball = { ...start.ball!, type: 'lob', spin: spinVector('lob', velocity) };
        const cpu = createCpu(1, 10, rng);
        const { state } = run(start, (s) => [IDLE, cpu(s)], rng, (s) => paused(s) || s.shots === 2);
        if (state.players[1].lastHit?.kind === 'smash') count++;
      }
      return count / 40;
    };
    expect(smashed(6)).toBeGreaterThan(0.7);
    expect(smashed(10.3)).toBeLessThan(0.5);
  });

  // 0.9では判断を誤らず、小さい値から順に、強引、甘い球、相手のいる側
  it.each<[string, number, number, { x: number; z: number }]>([
    ['Lv1で強引に打つ', 1, 0.14, { x: -3.6, z: 10.3 }],
    ['Lv1で甘い球を返す', 1, 0.34, { x: -0.38, z: 6.5 }],
    ['Lv1で相手のいる側に打つ', 1, 0.49, { x: 2.2, z: 9 }],
    ['Lv1で相手から遠い側に打つ', 1, 0.51, { x: -2.2, z: 9 }],
    ['Lv10で強引に打つ', 10, 0.09, { x: -3.6, z: 10.3 }],
    ['Lv10で甘い球を返す', 10, 0.19, { x: -0.74, z: 6.5 }],
    ['Lv10で相手のいる側に打つ', 10, 0.24, { x: 2.2, z: 9 }],
    ['Lv10で相手から遠い側に打つ', 10, 0.26, { x: -2.2, z: 9 }],
  ])('CPUの判断: %s', (_, level, value, aim) => {
    let state = flying(0, { x: 0, y: 1, z: 11 }, { x: 0, y: 6, z: -17 }, { x: 0, z: -12.7 });
    state.players[0].position = { x: 2, z: 12 };
    const cpu = createCpu(1, level, () => value);
    let input = cpu(state);
    for (let i = 0; i < 400 && !input.shot; i++) {
      state = step(state, [IDLE, input], PERFECT);
      input = cpu(state);
    }
    expect(input.shot).toBe('topspin');
    expect(input.aim.x).toBeCloseTo(aim.x, 1);
    expect(input.aim.z).toBeCloseTo(aim.z);
  });

  it('CPUは反応前にバウンドした浅いボレーも半分以上返す', () => {
    const rng = seededRng(2);
    let returned = 0;
    for (let i = 0; i < 40; i++) {
      const { position, velocity } = plan({
        type: 'topspin',
        skills: { power: 2, control: 2 },
        position: { x: 0, y: 1.2, z: 2 },
        aim: { x: ((i % 5) - 2) / 2, z: -5 },
        moving: 0,
        tired: 0,
        kind: 'volley',
        shotStage: 0,
        secondServe: false,
      });
      const start = flying(0, position, velocity, { x: 0, z: -12.7 });
      const cpu = createCpu(1, 3, rng);
      const { state } = run(start, (s) => [IDLE, cpu(s)], rng, (s) => paused(s) || s.shots === 2);
      if (state.shots === 2) returned++;
    }
    expect(returned).toBeGreaterThan(20);
  });
});

describe('CPU同士の試合', () => {
  const playAll = (levels: [number, number], seed: number, tiebreak = false, surface?: Surface) => {
    const rng = seededRng(seed);
    const cpus = [createCpu(0, levels[0], rng), createCpu(1, levels[1], rng)] as const;
    return run(
      createMatch(levels, 0, undefined, tiebreak, surface),
      (s) => [cpus[0](s), cpus[1](s)],
      rng,
      (s) => s.phase.name === 'over',
    );
  };
  const play = (...args: Parameters<typeof playAll>) => playAll(...args).state;

  it.each([1, 10])('Lv%i同士で最後まで進む', (level) => {
    const { score, phase } = play([level, level], 3);
    expect(Math.max(...score.games)).toBe(3);
    expect(phase).toMatchObject({ winner: score.games[0] === 3 ? 0 : 1 });
  });

  it('タイブレークだけの試合も最後まで進む', () => {
    const { score, phase } = play([5, 5], 3, true);
    const [winner, loser] = [Math.max(...score.points), Math.min(...score.points)];
    expect(winner).toBeGreaterThanOrEqual(7);
    expect(winner - loser).toBeGreaterThanOrEqual(2);
    expect(score.games).toEqual([0, 0]);
    expect(phase).toMatchObject({ winner: score.points[0] === winner ? 0 : 1 });
  });

  it('クレーでは、グラスより返せない球で決まりにくく、打ち合いが長い', () => {
    const [clay, grass] = (['clay', 'grass'] as const).map((surface) => {
      const events = [1, 2, 3, 4].flatMap((seed) => playAll([1, 1], seed, false, surface).events);
      const points = events.filter((event) => event.kind === 'point');
      return {
        shots: events.filter(({ kind }) => kind === 'hit').length / points.length,
        winners: points.filter(({ reason }) => reason === 'notReturned').length / points.length,
      };
    });
    expect(clay!.shots).toBeGreaterThan(grass!.shots);
    expect(clay!.winners).toBeLessThan(grass!.winners);
  });

  it('落下予測点は実際の着地点と一致し、ネットにかかる球では出ない', () => {
    const rng = seededRng(5);
    const cpus = [createCpu(0, 10, rng), createCpu(1, 10, rng)] as const;
    const skills = { ...NEW_SKILLS, power: 5, control: 4, forehand: 3, backhand: 3 };
    let state = createMatch([10, 10], 0, [skills, skills]);
    let predicted: Vec3 | null = null;
    let landed = 0;
    let netted = 0;
    for (let i = 0; i < 120 * 60 * 60 && state.phase.name !== 'over'; i++) {
      state = step(state, [cpus[0](state), cpus[1](state)], rng);
      for (const event of state.events) {
        if (event.kind === 'hit') predicted = predictLanding(state.ball!);
        if (event.kind !== 'bounce' || state.ball?.bounces !== 1) continue;
        if (state.ball.touchedNet) netted++;
        else landed++;
        expect(predicted).toEqual(state.ball.touchedNet ? null : event.position);
        expect(predictLanding(state.ball)).toBeNull();
      }
    }
    expect(state.phase.name).toBe('over');
    expect(landed).toBeGreaterThan(50);
    expect(netted).toBeGreaterThan(0);
  });

  it('CPUは、覚えていればバウンド後の高い打点でだけフラットを打つ', () => {
    const rng = seededRng(6);
    const cpus = [createCpu(0, 5, rng), createCpu(1, 5, rng)] as const;
    let state = createMatch([5, 5], 0, [FLAT, NEW_SKILLS]);
    let flats = 0;
    for (let i = 0; i < 120 * 60 * 60 && state.phase.name !== 'over'; i++) {
      const bounces = state.ball?.bounces;
      const inputs: [PlayerInput, PlayerInput] = [cpus[0](state), cpus[1](state)];
      for (const side of [0, 1] as const) {
        const { shot } = inputs[side];
        // 未習得の球種を選ぶと、打たずに見送り
        if (shot) expect(accepts(state, side, shot), shot).toBe(true);
      }
      state = step(state, inputs, rng);
      for (const event of state.events) {
        if (event.kind !== 'hit' || event.hit.type !== 'flat') continue;
        if (state.players[event.hit.player].lastHit?.kind === 'smash') continue;
        flats++;
        expect(event.hit.player).toBe(0);
        expect(event.hit.position.y).toBeGreaterThanOrEqual(FLAT_HEIGHT);
        expect(bounces).toBe(1);
      }
    }
    expect(flats).toBeGreaterThan(5);
  });

  it.each([1, 5, 10])('Lv%i同士のラリーは、平均10球より短い', (level) => {
    let points = 0;
    let shots = 0;
    for (const seed of [1, 2, 3, 4]) {
      const { state, events } = playAll([level, level], seed);
      expect(state.phase.name).toBe('over');
      points += events.filter(({ kind }) => kind === 'point').length;
      shots += state.shots;
    }
    expect(shots / points).toBeLessThan(10);
  });

  it('同じ乱数なら同じ結果になる', () => {
    expect(play([4, 5], 9)).toEqual(play([4, 5], 9));
  });
});

describe('成長', () => {
  it('経験値でレベルが上がり、振り分けは残る', () => {
    const skills: Skills = { ...NEW_SKILLS, power: 1 };
    expect(addResult({ level: 1, xp: 0, skills: NEW_SKILLS }, false)).toEqual({
      progress: { level: 2, xp: 0, skills: NEW_SKILLS },
      gained: 50,
    });
    expect(addResult({ level: 4, xp: 150, skills }, true).progress).toEqual({ level: 5, xp: 50, skills });
    expect(addResult({ level: 9, xp: 400, skills }, true).progress).toEqual({ level: 10, xp: 0, skills });
    expect(addResult({ level: 10, xp: 0, skills }, true).gained).toBe(0);
    expect(xpToNext(1)).toBe(50);
  });
});

it('サーブの立ち位置の端では止まる', () => {
  let state = createMatch([1, 1]);
  const still: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -5 }, shot: null };
  for (let i = 0; i < 240; i++) {
    state = step(state, [{ ...still, move: { x: 1, z: 0 } }, still], () => 0.5);
  }
  expect(state.players[0].position.x).toBeGreaterThan(4);
  expect(state.players[0].velocity).toEqual({ x: 0, z: 0 });
});

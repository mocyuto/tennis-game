import { describe, expect, it } from 'vitest';
import type { MatchState, PlayerInput } from '../core/match';
import { seededRng } from '../core/rng';
import type { Side } from '../core/score';
import { FRIEND_LEVEL, randomSkills, type Skills } from '../core/skills';
import type { Surface } from '../core/surface';
import { groundDistance } from '../core/vec';
import { createCpu } from '../cpu/cpu';
import { HostedMatch, checkpointOf, createFriendMatch, type Checkpoint, type TimedInput } from './hostedMatch';
import { OnlineMatch, type Update } from './onlineMatch';

const LEVEL = 6;
const SKILLS: [Skills, Skills] = [randomSkills(FRIEND_LEVEL, seededRng(4)), randomSkills(FRIEND_LEVEL, seededRng(5))];
const FRAME = 2;
const BATCH = 4;

type Client = {
  match: OnlineMatch;
  read: (state: MatchState) => PlayerInput;
  behind: number;
  // 端末ごとに異なる時計
  clock: number;
  updates: Update[];
  jumps: number[];
  // 打球が決まった後の、球の位置のやり直しの幅
  bends: number[];
  // 結果を待たずに見せた、自分の打球
  shown: number;
  // ポイントが決まる前に見せた、体力の回復
  rested: number;
  // 取り消した打球の番号
  taken: number[];
  // 取り消した後に確定した、自分の打球
  wronged: number;
};

// 片道delayの遅れ (tick) で通信する、2人とサーバーの試合
function play(delay: (now: number) => number, until: (host: HostedMatch, now: number) => boolean, surface?: Surface) {
  const host = new HostedMatch(SKILLS, seededRng(7), false, undefined, surface);
  const mail: { at: number; open: () => void }[] = [];
  // 順番は入れ替わらない
  const lastAt = [0, 0, 0, 0];
  let now = 0;
  const post = (line: number, open: () => void) => {
    lastAt[line] = Math.max(lastAt[line]!, now + delay(now));
    mail.push({ at: lastAt[line]!, open });
  };
  const clients = ([0, 1] as const).map((side): Client => {
    const send = (timed: TimedInput) => post(side, () => host.receive(side, timed, now));
    return {
      match: new OnlineMatch(createFriendMatch(SKILLS, false, surface), send),
      read: createCpu(0, LEVEL, seededRng(side + 1)),
      behind: 0,
      clock: side * 5000,
      updates: [],
      jumps: [],
      bends: [],
      shown: 0,
      rested: 0,
      taken: [],
      wronged: 0,
    };
  });
  // 参加した人から見ると、相手のサーブで始まる
  clients[1]!.match.state = clients[1]!.match.previous = host.viewFor(1, host.state).state;

  for (; !until(host, now) && now < 120 * 60 * 40; now++) {
    for (const { open } of mail.filter(({ at }) => at <= now)) open();
    mail.splice(0, mail.length, ...mail.filter(({ at }) => at > now));
    if (now % BATCH === 0) {
      for (const state of host.advance(now)) {
        clients.forEach((client, i) => {
          const { match, updates, clock, jumps, bends, taken } = client;
          const view = host.viewFor(i as Side, state);
          post(2 + i, () => {
            const before = match.state.players[0].position;
            const { ball } = match.state;
            const settled = ball && ball.shot === match.official.shots;
            const serving = match.state.phase.name !== 'rally';
            const update = match.receive(view.state, view.gap, now + clock);
            updates.push(update);
            const late = update.events.some((event) => event.kind === 'hit' && event.hit.player === 0);
            if (late && taken.includes(view.state.shots)) client.wronged++;
            if (update.undone) taken.push(match.state.shots + 1);
            const after = match.state.players[0].position;
            const moved = match.state.ball;
            if (settled && moved?.shot === ball.shot) bends.push(groundDistance(ball.position, moved.position));
            if (!serving) jumps.push(Math.hypot(after.x - before.x, after.z - before.z));
          });
        });
      }
    }
    if (now % FRAME !== 0) continue;
    clients.forEach((client) => {
      const { match } = client;
      for (client.behind += FRAME * match.rate; client.behind >= 1; client.behind--) {
        const { events } = match.next(client.read(match.state), now + client.clock);
        client.shown += events.filter(({ kind }) => kind === 'hit').length;
        const { phase, players } = match.official;
        const rested = match.players.some(({ stamina }, i) => stamina > players[i]!.stamina);
        if (phase.name === 'rally' && rested) client.rested++;
      }
    });
  }
  return { host, clients, now };
}

const steady = (ticks: number) => () => ticks;
const switching = (a: number, b: number) => (now: number) => (Math.floor(now / 1800) % 2 ? b : a);
const uneven = (from: number, to: number, rng = seededRng(3)) => () => from + rng() * (to - from);

describe('通信に遅れがある試合', () => {
  const over = (host: HostedMatch) => host.state.phase.name === 'over';

  it.each<[string, (now: number) => number, Surface]>([
    ['なし', steady(0), 'hard'],
    ['片道50〜150ミリ秒', uneven(6, 18), 'hard'],
    ['片道50〜150ミリ秒', uneven(6, 18), 'clay'],
    ['片道25ミリ秒と300ミリ秒の交互', switching(3, 36), 'grass'],
  ])('遅れ%sで、最後まで同じ結果になる %#', (_, delay, surface) => {
    let ended = 0;
    const { host, clients } = play(delay, (host, now) => {
      if (over(host)) ended ||= now;
      return ended > 0 && now > ended + 60;
    }, surface);
    const { score } = host.state;
    expect(clients[0]!.match.official.score).toEqual(score);
    expect(clients[1]!.match.official.score.games).toEqual([score.games[1], score.games[0]]);
    for (const { match, jumps, bends, shown, rested, updates, taken, wronged } of clients) {
      expect(match.official.phase.name).toBe('over');
      // 自分の位置は、ほぼ先読みどおり
      const moved = jumps.filter((distance) => distance > 0.05).length;
      expect(moved / jumps.length).toBeLessThan(0.05);
      expect(Math.max(...bends)).toBeLessThan(1e-6);
      // どちらの打球も1度ずつ見せる。取り消しは、実際には打てていなかった打球だけ
      const heard = updates.flatMap(({ events }) => events).filter(({ kind }) => kind === 'hit').length;
      expect(shown + heard - taken.length).toBe(host.state.shots);
      expect(wronged).toBe(0);
      expect(shown).toBeGreaterThan(host.state.shots / 3);
      expect(rested).toBe(0);
    }
    // GitHub Actionsでは、1試合の計算に5秒以上かかる場合あり
  }, 30_000);

  it('操作が届かない選手を1秒で止め、5秒で切れたとみなす', () => {
    const host = new HostedMatch(SKILLS, seededRng(1));
    const input: PlayerInput = { move: { x: 1, z: 0 }, aim: { x: 0, z: -9 }, shot: null };
    host.receive(0, { tick: 1, at: 0, input }, 0);
    host.receive(1, { tick: 1, at: 0, input }, 0);
    host.advance(100);
    expect(host.state.players[1].velocity.x).toBeLessThan(0);
    host.advance(240);
    expect(host.state.players[1].velocity.x).toBeCloseTo(0);
    host.receive(0, { tick: 600, at: 0, input }, 600);
    expect([host.silentSides(600), host.silentSides(601)]).toEqual([[], [1]]);
  });

  it('相手の操作が届き始めるまで、サーブを打てない', () => {
    const host = new HostedMatch(SKILLS, seededRng(1));
    const serve = (now: number) => {
      const input: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -5 }, shot: 'flatServe' };
      host.receive(0, { tick: now, at: 0, input }, now);
      host.advance(now + 10);
      return [host.ready, host.state.phase];
    };
    expect(serve(1)).toEqual([false, { name: 'serve', windup: null }]);
    host.receive(1, { tick: 20, at: 0, input: { move: { x: 0, z: 0 }, aim: { x: 0, z: -9 }, shot: null } }, 20);
    expect(serve(21)).toMatchObject([true, { name: 'serve', windup: { type: 'flatServe' } }]);
  });

  it('先の時点を名乗る操作も、1秒以内に使う', () => {
    const host = new HostedMatch(SKILLS, seededRng(1));
    const input: PlayerInput = { move: { x: 1, z: 0 }, aim: { x: 0, z: -9 }, shot: null };
    host.receive(0, { tick: 1e9, at: 0, input }, 0);
    host.advance(119);
    expect(host.state.players[0].velocity.x).toBe(0);
    host.receive(0, { tick: 1e9, at: 0, input }, 119);
    host.advance(125);
    expect(host.state.players[0].velocity.x).toBeGreaterThan(0);
  });
});

describe('途中からの再開', () => {
  const resume = (checkpoint: Checkpoint) => new HostedMatch(SKILLS, seededRng(1), false, checkpoint);
  const phaseAfter = (host: HostedMatch, now: number) => {
    host.advance(now);
    return host.state.phase;
  };

  it('ポイントが決まった直後の記録から、得点、サーブ、体力を引き継ぐ', () => {
    const host = new HostedMatch(SKILLS, seededRng(7), true);
    const cpus = [createCpu(0, LEVEL, seededRng(1)), createCpu(0, LEVEL, seededRng(2))] as const;
    let checkpoint: Checkpoint | null = null;
    // どちらかの体力が減ったまま終わったポイントまで
    for (let now = 0; !checkpoint?.stamina.some((left) => left < 1) && now < 120 * 600; now++) {
      ([0, 1] as const).forEach((side) => {
        host.receive(side, { tick: now + 1, at: now, input: cpus[side](host.viewFor(side, host.state).state) }, now);
      });
      const scored = host.advance(now + 1).some(({ events }) => events.some(({ kind }) => kind === 'point'));
      if (scored) checkpoint = checkpointOf(host.state);
    }
    // 途切れずに続けた試合の、次のサーブの時点との比較
    while (host.state.phase.name !== 'serve') host.advance(host.state.tick + 1);
    const resumed = resume(checkpoint!);
    expect(phaseAfter(resumed, 239)).toEqual({ name: 'pause', until: 240 });
    expect(phaseAfter(resumed, 240)).toEqual({ name: 'serve', windup: null });
    const { players, score, server, secondServe, ball } = resumed.state;
    expect({ players, score, server, secondServe, ball }).toEqual({
      players: host.state.players,
      score: host.state.score,
      server: host.state.server,
      secondServe: false,
      ball: null,
    });
  });

  it('コートの種類を引き継ぐ', () => {
    const checkpoint = checkpointOf(createFriendMatch(SKILLS));
    expect(new HostedMatch(SKILLS, seededRng(1), false, checkpoint, 'clay').state.surface).toBe('clay');
  });

  it('決着がついた直後の記録からは、ポイントを増やさずに終わる', () => {
    const score = { tiebreak: false, points: [0, 0] as [number, number], games: [1, 3] as [number, number] };
    const host = resume({ score, server: 0, stamina: [1, 1] });
    expect(phaseAfter(host, 240)).toEqual({ name: 'over', winner: 1 });
    expect(host.state.score).toEqual(score);
  });

  it('始まってから操作が届かない人も、5秒で切れたとみなす', () => {
    const host = resume(checkpointOf(createFriendMatch(SKILLS)));
    expect([host.silentSides(600), host.silentSides(601)]).toEqual([[], [0, 1]]);
  });
});

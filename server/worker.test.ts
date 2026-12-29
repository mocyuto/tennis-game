import { env, exports } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { MatchState } from '../src/core/match';
import { NEW_SKILLS, type Skills } from '../src/core/skills';
import type { HostedMatch } from '../src/net/hostedMatch';
import { CLOSE, MAX_MESSAGES, fromSnapshot, parseServerMessage, type ServerMessage } from '../src/net/protocol';
import { DEFAULT_LOOK } from '../src/render/look';

const INPUT = { move: { x: 1, z: 0 }, aim: { x: 2, z: -9 }, shot: 'slice' };
const input = (value: unknown = INPUT, tick = 0) => JSON.stringify({ kind: 'input', tick, at: 0, input: value });

const HOST: Skills = { ...NEW_SKILLS, speed: 5, stop: 1, forehand: 4, power: 5, shots: ['lob', 'drop', 'flat'] };
const GUEST: Skills = { ...NEW_SKILLS, backhand: 3 };
const query = (skills: unknown) => `skills=${encodeURIComponent(JSON.stringify(skills))}`;

let clients = 0;

// 回数制限を避けるため、接続ごとに別の接続元
function request(path: string, headers: Record<string, string> = {}): Promise<Response> {
  return exports.default.fetch(`https://server${path}`, {
    headers: {
      upgrade: 'websocket',
      origin: env.ORIGIN,
      'cf-connecting-ip': `client${clients++}`,
      ...headers,
    },
  });
}

async function connect(path: string, headers?: Record<string, string>) {
  const socket = (await request(path, headers)).webSocket!;
  const received: ServerMessage[] = [];
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener('close', ({ code }) => resolve(code));
  });
  socket.addEventListener('message', ({ data }) => {
    received.push(parseServerMessage(data)!);
  });
  socket.accept();
  const next = async () => {
    await expect.poll(() => received.length).toBeGreaterThan(0);
    return received.shift()!;
  };
  // 条件に合う試合の状態が届くまでの待機
  const seen = async (test: (state: MatchState) => boolean) => {
    const states = () => received.flatMap((message) => (message.kind === 'state' ? [fromSnapshot(message.state, [HOST, GUEST])] : []));
    await expect.poll(() => states().some(test), { timeout: 3000 }).toBe(true);
    return states().find(test)!;
  };
  return { socket, received, closed, next, seen };
}

async function createRoom(format = '') {
  const host = await connect(`/rooms?${query(HOST)}&model=girl&wear=red${format}`);
  const { code } = (await host.next()) as { code: string };
  return { host, code };
}

async function startRoom(format = '') {
  const { host, code } = await createRoom(format);
  const guest = await connect(`/rooms/${code}?${query(GUEST)}&wear=blue&hairColor=<b>`);
  const starts = [await host.next(), await guest.next()] as Extract<ServerMessage, { kind: 'start' }>[];
  return { host, guest, code, starts };
}

describe('部屋', () => {
  it('合言葉で参加すると、それぞれの振り分けと、部屋を作った人のサーブで試合が始まる', async () => {
    const { code, starts } = await startRoom();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    // どちらも、自分の振り分けが先
    expect(starts.map(({ kind, skills, state }) => [kind, skills, state.server])).toEqual([
      ['start', [HOST, GUEST], 0],
      ['start', [GUEST, HOST], 1],
    ]);
    // 相手の見た目。選べない値は初期値
    expect(starts[0]!.look).toEqual({ ...DEFAULT_LOOK, wear: 'blue' });
    expect(starts[1]!.look).toEqual({ ...DEFAULT_LOOK, model: 'girl', wear: 'red' });
  });

  it.each([
    ['', false],
    ['&tiebreak=1', true],
    ['&tiebreak=x', false],
  ])('部屋を作った人の指定 %s で、2人の試合の形式が決まる', async (format, tiebreak) => {
    const { starts } = await startRoom(format);
    expect(starts.map(({ state }) => state.score.tiebreak)).toEqual([tiebreak, tiebreak]);
  });

  it('2人の操作を1つの試合に反映し、それぞれから見た状態を送る', async () => {
    const { host, guest } = await startRoom();
    host.socket.send(input({ ...INPUT, shot: 'flatServe' }));
    guest.socket.send(input({ ...INPUT, shot: null }));
    const served = await guest.seen(({ events }) => events.some(({ kind }) => kind === 'hit'));
    // 参加した人から見ると、奥の相手が打ち、自分は手前で右に動く
    expect(served.events).toMatchObject([{ kind: 'hit', hit: { player: 1, type: 'flatServe' } }]);
    expect(served.ball!.position.z).toBeLessThan(0);
    expect(served.players[0].position.z).toBeGreaterThan(0);
    expect(served.players[0].velocity.x).toBeGreaterThan(0);
    const same = await host.seen(({ tick }) => tick === served.tick);
    expect(same.events).toMatchObject([{ kind: 'hit', hit: { player: 0 } }]);
    expect(same.players[1].position.x).toBeCloseTo(-served.players[0].position.x);
  });

  it('決着がついたら切断する', async () => {
    const { host, guest, code } = await startRoom();
    await runInDurableObject(env.ROOMS.getByName(code), (room) => {
      const { match } = room as unknown as { match: HostedMatch };
      match.state = { ...match.state, phase: { name: 'over', winner: 1 } };
    });
    expect(await host.closed).toBe(CLOSE.over);
    expect(await guest.closed).toBe(CLOSE.over);
  });

  it('30分で試合を終える', async () => {
    const { host, guest, code } = await startRoom();
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(code))).toBe(true);
    expect(await host.closed).toBe(CLOSE.timeUp);
    expect(await guest.closed).toBe(CLOSE.timeUp);
  });

  it('3人目を断る', async () => {
    const { code } = await startRoom();
    expect(await (await connect(`/rooms/${code}?${query(GUEST)}`)).closed).toBe(CLOSE.notFound);
  });

  it.each(['/rooms/AAAAAA', '/rooms/aaaaaa', '/rooms/'])('ない部屋 %s を断る', async (path) => {
    expect(await (await connect(`${path}?${query(GUEST)}`)).closed).toBe(CLOSE.notFound);
  });

  it('相手が来なければ5分で閉じ、合言葉を無効にする', async () => {
    const { host, code } = await createRoom();
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(code))).toBe(true);
    expect(await host.closed).toBe(CLOSE.expired);
    expect(await (await connect(`/rooms/${code}?${query(GUEST)}`)).closed).toBe(CLOSE.notFound);
  });

  it('1人が抜けたら、もう1人も切断して部屋を閉じる', async () => {
    const { host, guest, code } = await startRoom();
    guest.socket.close(1000);
    expect(await host.closed).toBe(CLOSE.left);
    expect(await (await connect(`/rooms/${code}?${query(GUEST)}`)).closed).toBe(CLOSE.notFound);
  });

  it('終わった部屋の保存領域を消す', async () => {
    const size = (code: string) =>
      runInDurableObject(env.ROOMS.getByName(code), (_, { storage }) => storage.sql.databaseSize);
    const { host, guest, code } = await startRoom();
    const used = await size(code);
    guest.socket.close(1000);
    await host.closed;
    await expect.poll(() => size(code)).toBeLessThan(used);
  });

  it('想定外のデータを送った人を切断する', async () => {
    const { host, guest } = await startRoom();
    guest.socket.send(input({ ...INPUT, shot: 'constructor' }));
    expect(await guest.closed).toBe(CLOSE.invalid);
    expect(await host.closed).toBe(CLOSE.left);
  });

  it('大量に送る人を切断する', async () => {
    const { guest } = await startRoom();
    for (let i = 0; i <= MAX_MESSAGES; i++) guest.socket.send(input());
    expect(await guest.closed).toBe(CLOSE.invalid);
  });
});

describe('入口', () => {
  it.each([
    '',
    'skills=x',
    query(null),
    query({ ...HOST, control: 1 }),
    query({ ...NEW_SKILLS, speed: 6 }),
  ])('使えない振り分け %s を、部屋を作る人と参加する人の両方で断る', async (search) => {
    expect(await (await connect(`/rooms?${search}`)).closed).toBe(CLOSE.invalid);
    const { code } = await createRoom();
    expect(await (await connect(`/rooms/${code}?${search}`)).closed).toBe(CLOSE.invalid);
    // 断った後も、部屋は参加を待ったまま
    const guest = await connect(`/rooms/${code}?${query(GUEST)}`);
    expect(await guest.next()).toMatchObject({ kind: 'start' });
  });

  it('ほかのサイトと、WebSocket以外を断る', async () => {
    expect((await request('/rooms', { origin: 'https://example.com' })).status).toBe(403);
    expect((await request('/rooms', { upgrade: '' })).status).toBe(426);
    expect((await request('/other')).status).toBe(404);
  });

  it('総当たりを接続元ごとに止める', async () => {
    const headers = { 'cf-connecting-ip': 'attacker' };
    const reasons = [];
    for (let i = 0; i < 35; i++) reasons.push(await (await connect(`/rooms/AAAAAA?${query(GUEST)}`, headers)).closed);
    expect(reasons[0]).toBe(CLOSE.notFound);
    expect(reasons.at(-1)).toBe(CLOSE.busy);
  });

  it('同じ回線のIPv6アドレスをまとめて数える', async () => {
    const reasons = [];
    for (let i = 0; i < 35; i++) {
      const headers = { 'cf-connecting-ip': `2001:db8:1:2:${i}::1` };
      reasons.push(await (await connect(`/rooms/AAAAAA?${query(GUEST)}`, headers)).closed);
    }
    expect(reasons.at(-1)).toBe(CLOSE.busy);
  });
});

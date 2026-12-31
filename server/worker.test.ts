import { env, exports } from 'cloudflare:workers';
import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { MatchBall, MatchState } from '../src/core/match';
import type { Side } from '../src/core/score';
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

const KEYS = ['00000000-0000-4000-8000-000000000000', '11111111-1111-4111-8111-111111111111'] as const;

async function createRoom(format = '') {
  const host = await connect(`/rooms?${query(HOST)}&key=${KEYS[0]}&model=girl&wear=red${format}`);
  const { code } = (await host.next()) as { code: string };
  return { host, code };
}

async function startRoom(format = '') {
  const { host, code } = await createRoom(format);
  const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}&clothes=tee&wear=blue&hairColor=<b>`);
  const starts = [await host.next(), await guest.next()] as Extract<ServerMessage, { kind: 'start' }>[];
  return { host, guest, code, starts };
}

type Client = Awaited<ReturnType<typeof connect>>;

const roomOf = (code: string) => env.ROOMS.getByName(code);
const inRoom = <T>(code: string, act: (match: HostedMatch) => T) =>
  runInDurableObject(roomOf(code), (room) => act((room as unknown as { match: HostedMatch }).match));
const alarmOf = (code: string) => runInDurableObject(roomOf(code), (_, { storage }) => storage.getAlarm());

// 2人の操作が届き始めた試合
async function playRoom(format = '') {
  const room = await startRoom(format);
  for (const { socket } of [room.host, room.guest]) socket.send(input({ ...INPUT, shot: null }));
  await expect.poll(() => inRoom(room.code, ({ ready }) => ready)).toBe(true);
  return room;
}

// 切れた人が、同じ合い鍵で戻る接続
const comeBack = (code: string, side: Side) =>
  connect(`/rooms/${code}?${query(side === 0 ? HOST : GUEST)}&key=${KEYS[side]}`);

// 届いている分を読み飛ばし、決まった種類の知らせを待つ
async function until<K extends ServerMessage['kind']>({ next }: Client, kind: K) {
  for (;;) {
    const message = await next();
    if (message.kind === kind) return message as Extract<ServerMessage, { kind: K }>;
  }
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
    expect(starts[0]!.look).toEqual({ ...DEFAULT_LOOK, clothes: 'tee', wear: 'blue' });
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

  it.each([
    ['', 'hard'],
    ['&surface=clay', 'clay'],
    ['&surface=x', 'hard'],
  ])('部屋を作った人の指定 %s で、2人のコートが %s に決まる', async (format, surface) => {
    const { host, code } = await createRoom(format);
    const guest = await connect(`/rooms/${code}?${query(GUEST)}&surface=grass`);
    expect(await host.next()).toMatchObject({ kind: 'start', state: { surface } });
    expect(await guest.next()).toMatchObject({ kind: 'start', state: { surface } });
  });

  it('2人の操作を1つの試合に反映し、それぞれから見た状態を送る', async () => {
    const { host, guest } = await playRoom();
    host.socket.send(input({ ...INPUT, shot: 'flatServe' }));
    const served = await guest.seen(({ events }) => events.some(({ kind }) => kind === 'hit'));
    // 参加した人から見た、奥の相手のサーブと、最初の位置 (3.3 m) より右へ動いた手前の自分
    expect(served.events).toMatchObject([{ kind: 'hit', hit: { player: 1, type: 'flatServe' } }]);
    expect(served.ball!.position.z).toBeLessThan(0);
    expect(served.players[0].position.z).toBeGreaterThan(0);
    expect(served.players[0].position.x).toBeGreaterThan(3.3);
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
    const { host, guest, code } = await playRoom();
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

  describe('試合が始まる前の切断', () => {
    // 接続が切れたことが、サーバーに伝わるまでの待機
    const cut = async (client: Client, code: string) => {
      client.socket.close(CLOSE.retry);
      await expect
        .poll(() => runInDurableObject(roomOf(code), (_, ctx) => ctx.getWebSockets().filter((s) => s.readyState === 1).length))
        .toBe(0);
    };

    it('待っている人が切れても部屋は残り、戻ると同じ合言葉で待ち続ける', async () => {
      const { host, code } = await createRoom();
      const limit = await alarmOf(code);
      await cut(host, code);
      const back = await comeBack(code, 0);
      expect(await back.next()).toEqual({ kind: 'room', code });
      expect(await alarmOf(code)).toBe(limit);
      const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}`);
      expect(await until(guest, 'start')).toMatchObject({ skills: [GUEST, HOST], state: { server: 1 } });
      expect(await until(back, 'start')).toMatchObject({ skills: [HOST, GUEST], state: { server: 0 } });
    });

    it('サーバーが再起動しても、待っている人は戻れる', async () => {
      const { host, code } = await createRoom('&tiebreak=1');
      await abortAllDurableObjects();
      expect(await host.closed).toBe(1006);
      expect(await (await comeBack(code, 0)).next()).toEqual({ kind: 'room', code });
      const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}`);
      expect(await until(guest, 'start')).toMatchObject({ state: { score: { tiebreak: true } } });
    });

    it('作った人が切れている間に参加した人は、戻るまで5分待つ', async () => {
      const { host, code } = await createRoom();
      await cut(host, code);
      await runInDurableObject(roomOf(code), (_, { storage }) => storage.setAlarm(Date.now() + 10_000));
      const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}`);
      expect((await until(guest, 'wait')).left).toBe(300);
      const limit = await alarmOf(code);
      expect(limit! - Date.now()).toBeGreaterThan(290_000);
      await cut(guest, code);
      const again = await comeBack(code, 1);
      await until(again, 'wait');
      expect(await alarmOf(code)).toBe(limit);
      const back = await comeBack(code, 0);
      expect(await until(back, 'start')).toMatchObject({ skills: [HOST, GUEST], state: { phase: { name: 'serve' } } });
      expect(await until(again, 'start')).toMatchObject({ skills: [GUEST, HOST] });
    });

    it('2人とも切れたら、知らせを止めて部屋を休ませる', async () => {
      const { host, guest, code } = await startRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      const stop = vi.spyOn(globalThis, 'clearInterval');
      await cut(host, code);
      const timer = await runInDurableObject(roomOf(code), (room) => (room as unknown as { timer: unknown }).timer);
      await expect.poll(() => stop.mock.calls.flat(), { timeout: 3000 }).toContain(timer);
      stop.mockRestore();
      await until(await comeBack(code, 1), 'wait');
    });

    it('作った人が戻らなければ、参加した人も終わる', async () => {
      const { host, code } = await createRoom();
      await cut(host, code);
      const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}`);
      await until(guest, 'wait');
      expect(await runDurableObjectAlarm(roomOf(code))).toBe(true);
      expect(await guest.closed).toBe(CLOSE.left);
      expect(await (await comeBack(code, 0)).closed).toBe(CLOSE.notFound);
    });

    it('つながったまま画面を離れている人も、5秒で切断して、5分の期限まで待つ', async () => {
      const { host, guest, code } = await startRoom();
      const limit = await alarmOf(code);
      guest.socket.send(input());
      await expect.poll(() => inRoom(code, (match) => (match as unknown as { gaps: unknown[] }).gaps[1])).not.toBeNull();
      await inRoom(code, (match) => {
        (match as unknown as { heardAt: number[] }).heardAt[0] = -600;
      });
      expect(await host.closed).toBe(CLOSE.silent);
      const { left } = await until(guest, 'wait');
      expect(left).toBeGreaterThan(290);
      expect(left).toBeLessThanOrEqual(300);
      expect(await alarmOf(code)).toBe(limit);
      await until(await comeBack(code, 0), 'start');
      await until(guest, 'start');
    });

    it('そろわないまま5分たったら、相手が来なかったものとして終わる', async () => {
      const { host, guest, code } = await startRoom();
      expect(await runDurableObjectAlarm(roomOf(code))).toBe(true);
      expect([await host.closed, await guest.closed]).toEqual([CLOSE.left, CLOSE.left]);
    });

    it('始まる前は、何度でも戻れる', async () => {
      const { host, code } = await createRoom();
      await cut(host, code);
      for (let i = 0; i < 12; i++) expect((await (await comeBack(code, 0)).next()).kind).toBe('room');
    });

    it.each(['作った人', '参加した人'])('%sがやめたら、すぐに部屋を閉じる', async (name) => {
      const { host, code } = await createRoom();
      if (name === '参加した人') {
        await cut(host, code);
        const guest = await connect(`/rooms/${code}?${query(GUEST)}&key=${KEYS[1]}`);
        await until(guest, 'wait');
        guest.socket.close();
      } else host.socket.close();
      await expect
        .poll(() => runInDurableObject(roomOf(code), (_, { storage }) => storage.kv.get('room')))
        .toBeUndefined();
      expect(await (await comeBack(code, 0)).closed).toBe(CLOSE.notFound);
    });
  });

  describe('試合中の切断', () => {
    // 参加した人が1ポイント取った直後
    const score = async (code: string) => {
      await inRoom(code, (match) => {
        const ball: MatchBall = {
          ...{ type: 'topspin', power: 1, position: { x: 0, y: 0.1, z: 5 }, velocity: { x: 0, y: -3, z: 1 } },
          ...{ spin: { x: 0, y: 0, z: 0 }, bounces: 1, hitter: 1, serve: false, touchedNet: false, shot: 1 },
        };
        match.state = { ...match.state, phase: { name: 'rally' }, ball };
      });
      await expect.poll(() => inRoom(code, ({ state }) => state.score.points)).toEqual([0, 1]);
    };
    it.each([0, 1] as const)('切れた人(%i)が戻るまで待ち、得点を引き継いで再開する', async (side) => {
      const { host, guest, code } = await playRoom();
      await score(code);
      const [lost, rest] = side === 0 ? [host, guest] : [guest, host];
      lost.socket.close(CLOSE.retry);
      await until(rest, 'wait');
      const back = await comeBack(code, side);
      const starts = [await until(back, 'start'), await until(rest, 'start')] as Extract<ServerMessage, { kind: 'start' }>[];
      const own = side === 0 ? [0, 1] : [1, 0];
      expect(starts.map(({ state }) => state.score.points)).toEqual([own, [...own].reverse()]);
      expect(starts[0]!.skills).toEqual(side === 0 ? [HOST, GUEST] : [GUEST, HOST]);
      expect(starts[0]!.look).toEqual({ ...DEFAULT_LOOK, ...(side === 0 ? { clothes: 'tee', wear: 'blue' } : { model: 'girl', wear: 'red' }) });
    });

    it('サーバーでは切れたと分からないうちに戻っても、再開する', async () => {
      const { host, guest, code } = await playRoom();
      await score(code);
      const back = await comeBack(code, 1);
      expect(await guest.closed).toBe(CLOSE.silent);
      expect(await until(back, 'start')).toMatchObject({ state: { score: { points: [1, 0] } } });
      expect(await until(host, 'start')).toMatchObject({ state: { score: { points: [0, 1] } } });
      expect(await until(back, 'state')).toMatchObject({ state: { phase: { name: 'pause' } } });
    });

    it('操作が届かなくなった人を切断して待つ', async () => {
      const { host, guest, code } = await playRoom();
      host.socket.send(input());
      await inRoom(code, (match) => {
        (match as unknown as { heardAt: number[] }).heardAt[1] = -600;
      });
      expect(await guest.closed).toBe(CLOSE.silent);
      await until(host, 'wait');
      const start = await until(await comeBack(code, 1), 'start');
      expect(start).toMatchObject({ state: { phase: { name: 'pause' }, score: { points: [0, 0] } } });
    });

    it('1分以内に戻らなければ終わる', async () => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      const stub = env.ROOMS.getByName(code);
      const alarm = await runInDurableObject(stub, (_, { storage }) => storage.getAlarm());
      expect(alarm! - Date.now()).toBeGreaterThan(55_000);
      expect(alarm! - Date.now()).toBeLessThanOrEqual(60_000);
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await host.closed).toBe(CLOSE.left);
      expect(await (await comeBack(code, 1)).closed).toBe(CLOSE.notFound);
    });

    const setSaved = (code: string, changed: object) =>
      runInDurableObject(env.ROOMS.getByName(code), (_, { storage }) => {
        storage.kv.put('room', { ...storage.kv.get<object>('room'), ...changed });
      });

    it('止まっている時間も含めて、30分で終える', async () => {
      const { host, guest, code } = await playRoom();
      const endsAt = Date.now() + 40_000;
      await setSaved(code, { endsAt });
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      const back = await comeBack(code, 1);
      await until(back, 'start');
      for (const { socket } of [host, back]) socket.send(input());
      await expect.poll(() => alarmOf(code)).toBe(endsAt);
      back.socket.close(CLOSE.retry);
      await until(host, 'start');
      await until(host, 'wait');
      expect(await alarmOf(code)).toBe(endsAt);
    });

    it('期限の直前に戻っても、相手の操作を待たずに、待つ期限をなくす', async () => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      const endsAt = Date.now() + 100_000;
      await setSaved(code, { endsAt });
      await until(await comeBack(code, 1), 'start');
      expect(await alarmOf(code)).toBe(endsAt);
    });

    it('待っている人が入り直しても、待つ期限は延びない', async () => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      const limit = await alarmOf(code);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await until(await comeBack(code, 0), 'wait');
      expect(await alarmOf(code)).toBe(limit);
    });

    it('戻れるのは10回まで', async () => {
      const { host, code } = await playRoom();
      for (let i = 0; i < 10; i++) await until(await comeBack(code, 1), 'start');
      expect(await (await comeBack(code, 1)).closed).toBe(CLOSE.notFound);
      expect(await host.closed).toBe(CLOSE.left);
    });

    it('接続だけが残り、進めていた試合が失われても再開する', async () => {
      const { host, guest, code } = await playRoom();
      await score(code);
      await runInDurableObject(env.ROOMS.getByName(code), (room) => {
        const lost = room as unknown as { match: null; timer: number };
        clearInterval(lost.timer);
        lost.match = null;
      });
      host.socket.send(input());
      expect(await until(guest, 'start')).toMatchObject({ state: { score: { points: [1, 0] } } });
    });

    it('合い鍵を送らない古いページが切れたら、待たずに終わる', async () => {
      const { host, code } = await createRoom();
      const old = await connect(`/rooms/${code}?${query(GUEST)}`);
      await until(host, 'start');
      old.socket.close(CLOSE.retry);
      expect(await host.closed).toBe(CLOSE.left);
    });

    it('待っている人がやめたら、すぐに終わる', async () => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      host.socket.close();
      await expect.poll(async () => (await comeBack(code, 1)).closed).toBe(CLOSE.notFound);
    });

    it('サーバーが再起動しても、2人が戻れば再開する', async () => {
      const { host, guest, code } = await playRoom('&tiebreak=1&surface=grass');
      await score(code);
      await abortAllDurableObjects();
      expect(await Promise.all([host.closed, guest.closed])).toEqual([1006, 1006]);
      const first = await comeBack(code, 1);
      await until(first, 'wait');
      const second = await comeBack(code, 0);
      expect(await until(first, 'start')).toMatchObject({ state: { surface: 'grass', score: { tiebreak: true, points: [1, 0] } } });
      expect(await until(second, 'start')).toMatchObject({ state: { surface: 'grass', score: { tiebreak: true, points: [0, 1] } } });
    });

    it('合い鍵が違う人は、空いた席に入れない', async () => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      for (const key of ['', '&key=', `&key=${KEYS[1].replaceAll('1', '2')}`]) {
        expect(await (await connect(`/rooms/${code}?${query(GUEST)}${key}`)).closed).toBe(CLOSE.notFound);
      }
    });

    it.each([
      {
        entries: [
          { key: KEYS[0], skills: '{}', returns: 0 },
          { key: KEYS[1], skills: JSON.stringify(GUEST), returns: 0 },
        ],
      },
      { checkpoint: '{"score":{"tiebreak":false,"points":[0,0],"games":[0,0]},"server":0}' },
    ])('更新で保存した内容の形が変わっていたら、終わる %#', async (changed) => {
      const { host, guest, code } = await playRoom();
      guest.socket.close(CLOSE.retry);
      await until(host, 'wait');
      await setSaved(code, changed);
      await comeBack(code, 1);
      expect(await host.closed).toBe(CLOSE.invalid);
    });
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

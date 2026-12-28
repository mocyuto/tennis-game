import { env, exports } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CLOSE, MAX_MESSAGES } from '../src/net/protocol';

const INPUT = { move: { x: 1, z: 0 }, aim: { x: 2, z: -9 }, shot: 'slice' };
const input = (value: unknown = INPUT) => JSON.stringify({ kind: 'input', input: value });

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
  const received: unknown[] = [];
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener('close', ({ code }) => resolve(code));
  });
  socket.addEventListener('message', ({ data }) => {
    received.push(JSON.parse(data as string));
  });
  socket.accept();
  const next = () => expect.poll(() => received.length).toBeGreaterThan(0).then(() => received.shift());
  return { socket, received, closed, next };
}

async function createRoom() {
  const host = await connect('/rooms');
  const { code } = (await host.next()) as { code: string };
  return { host, code };
}

async function startRoom() {
  const { host, code } = await createRoom();
  const guest = await connect(`/rooms/${code}`);
  expect(await host.next()).toEqual({ kind: 'ready' });
  expect(await guest.next()).toEqual({ kind: 'ready' });
  return { host, guest, code };
}

describe('部屋', () => {
  it('合言葉で参加し、2人の操作が両方に届く', async () => {
    const { host, guest, code } = await startRoom();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    host.socket.send(input());
    expect(await host.next()).toEqual({ kind: 'input', side: 0, input: INPUT });
    expect(await guest.next()).toEqual({ kind: 'input', side: 0, input: INPUT });
    guest.socket.send(input());
    expect(await host.next()).toEqual({ kind: 'input', side: 1, input: INPUT });
  });

  it('3人目を断る', async () => {
    const { code } = await startRoom();
    expect(await (await connect(`/rooms/${code}`)).closed).toBe(CLOSE.notFound);
  });

  it.each(['/rooms/AAAAAA', '/rooms/aaaaaa', '/rooms/'])('ない部屋 %s を断る', async (path) => {
    expect(await (await connect(path)).closed).toBe(CLOSE.notFound);
  });

  it('相手が来なければ5分で閉じ、合言葉を無効にする', async () => {
    const { host, code } = await createRoom();
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(code))).toBe(true);
    expect(await host.closed).toBe(CLOSE.expired);
    expect(await (await connect(`/rooms/${code}`)).closed).toBe(CLOSE.notFound);
  });

  it('参加後は時間切れにならない', async () => {
    const { code } = await startRoom();
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(code))).toBe(false);
  });

  it('1人が抜けたら、もう1人も切断して部屋を閉じる', async () => {
    const { host, guest, code } = await startRoom();
    guest.socket.close(1000);
    expect(await host.closed).toBe(CLOSE.left);
    expect(await (await connect(`/rooms/${code}`)).closed).toBe(CLOSE.notFound);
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
    expect(host.received).toEqual([]);
  });

  it('大量に送る人を切断する', async () => {
    const { guest } = await startRoom();
    for (let i = 0; i <= MAX_MESSAGES; i++) guest.socket.send(input());
    expect(await guest.closed).toBe(CLOSE.invalid);
  });
});

describe('入口', () => {
  it('ほかのサイトと、WebSocket以外を断る', async () => {
    expect((await request('/rooms', { origin: 'https://example.com' })).status).toBe(403);
    expect((await request('/rooms', { upgrade: '' })).status).toBe(426);
    expect((await request('/other')).status).toBe(404);
  });

  it('総当たりを接続元ごとに止める', async () => {
    const headers = { 'cf-connecting-ip': 'attacker' };
    const reasons = [];
    for (let i = 0; i < 35; i++) reasons.push(await (await connect('/rooms/AAAAAA', headers)).closed);
    expect(reasons[0]).toBe(CLOSE.notFound);
    expect(reasons.at(-1)).toBe(CLOSE.busy);
  });

  it('同じ回線のIPv6アドレスをまとめて数える', async () => {
    const reasons = [];
    for (let i = 0; i < 35; i++) {
      const headers = { 'cf-connecting-ip': `2001:db8:1:2:${i}::1` };
      reasons.push(await (await connect('/rooms/AAAAAA', headers)).closed);
    }
    expect(reasons.at(-1)).toBe(CLOSE.busy);
  });
});

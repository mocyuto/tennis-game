import { DurableObject } from 'cloudflare:workers';
import type { Side } from '../src/core/score';
import {
  CLOSE,
  CODE,
  CODE_LETTERS,
  MAX_MESSAGES,
  parseClientMessage,
  type ServerMessage,
} from '../src/net/protocol';

// 相手を待つ時間
const WAIT_MS = 5 * 60_000;
const COUNT_MS = 10_000;

const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => CODE_LETTERS[byte % 32]).join('');

// IPv6は、1つの回線に割り当てられる先頭4区切りまで
const lineOf = (ip: string) => ip.split('::')[0]!.split(':').slice(0, 4).join(':');

const upgrade = (webSocket: WebSocket) => new Response(null, { status: 101, webSocket });

// ブラウザに理由が伝わる、接続直後の切断
function refuse(reason: number): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(reason);
  return upgrade(client);
}

export default {
  async fetch(request, env): Promise<Response> {
    if (request.headers.get('origin') !== env.ORIGIN) return new Response(null, { status: 403 });
    if (request.headers.get('upgrade') !== 'websocket') return new Response(null, { status: 426 });

    const line = lineOf(request.headers.get('cf-connecting-ip') ?? '');
    if (!(await env.ENTRIES.limit({ key: line })).success) return refuse(CLOSE.busy);

    const enter = (code: string, side: Side) =>
      env.ROOMS.getByName(code).fetch(new Request(`https://room/${side}/${code}`, request));

    const [, root, code, ...rest] = new URL(request.url).pathname.split('/');
    if (root !== 'rooms' || rest.length > 0) return new Response(null, { status: 404 });
    if (code !== undefined) {
      const response = CODE.test(code) ? await enter(code, 1) : null;
      return response?.webSocket ? response : refuse(CLOSE.notFound);
    }
    // 使用中の合言葉なら作り直し
    for (let i = 0; i < 3; i++) {
      const response = await enter(newCode(), 0);
      if (response.webSocket) return response;
    }
    return refuse(CLOSE.busy);
  },
} satisfies ExportedHandler<Env>;

// 合言葉ごとに1つ。部屋を作った人が0、参加した人が1
export class Room extends DurableObject<Env> {
  private countUntil = 0;
  private counts: [number, number] = [0, 0];

  override async fetch(request: Request): Promise<Response> {
    const [, side, code = ''] = new URL(request.url).pathname.split('/');
    const host = this.player(0);
    const guest = this.player(1);
    if (guest || (side === '0') === (host !== undefined)) return new Response(null, { status: 409 });

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [side === '0' ? '0' : '1']);
    if (side === '0') {
      await this.ctx.storage.setAlarm(Date.now() + WAIT_MS);
      this.send({ kind: 'room', code });
    } else {
      await this.ctx.storage.deleteAlarm();
      this.send({ kind: 'ready' });
    }
    return upgrade(client);
  }

  override alarm(): void {
    if (!this.player(1)) this.end(CLOSE.expired);
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const side: Side = this.ctx.getTags(socket)[0] === '0' ? 0 : 1;
    const tooMany = this.tooMany(side);
    if (socket.readyState !== WebSocket.OPEN) {
      // 切断に応じず大量に送り続ける相手の強制切断
      if (tooMany) this.ctx.abort();
      return;
    }
    const message = tooMany ? null : parseClientMessage(data);
    if (!message) {
      socket.close(CLOSE.invalid);
      return this.leave();
    }
    if (this.player(0) && this.player(1)) this.send({ kind: 'input', side, input: message.input });
  }

  override webSocketClose(socket: WebSocket): Promise<void> {
    // 切断への返事
    socket.close();
    return this.leave();
  }

  override webSocketError(): Promise<void> {
    return this.leave();
  }

  private player(side: Side): WebSocket | undefined {
    return this.ctx.getWebSockets(String(side)).find(({ readyState }) => readyState === WebSocket.OPEN);
  }

  private tooMany(side: Side): boolean {
    if (Date.now() >= this.countUntil) {
      this.countUntil = Date.now() + COUNT_MS;
      this.counts = [0, 0];
    }
    return ++this.counts[side] > MAX_MESSAGES;
  }

  private send(message: ServerMessage): void {
    for (const side of [0, 1] as const) this.player(side)?.send(JSON.stringify(message));
  }

  private async leave(): Promise<void> {
    this.end(CLOSE.left);
    // アラームも含めた消去
    await this.ctx.storage.deleteAll();
  }

  private end(reason: number): void {
    for (const side of [0, 1] as const) this.player(side)?.close(reason);
  }
}

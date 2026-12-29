import { DurableObject } from 'cloudflare:workers';
import { STEPS_PER_SECOND } from '../src/core/ball';
import type { MatchState } from '../src/core/match';
import type { Side } from '../src/core/score';
import { NEW_SKILLS, type Skills } from '../src/core/skills';
import { HostedMatch } from '../src/net/hostedMatch';
import {
  CLOSE,
  CODE,
  CODE_LETTERS,
  MATCH_MS,
  MAX_MESSAGES,
  WAIT_MS,
  parseClientMessage,
  parseSentSkills,
  toSnapshot,
  type ServerMessage,
} from '../src/net/protocol';
import { DEFAULT_LOOK, parseLook, type Look } from '../src/render/look';

const COUNT_MS = 10_000;
// 試合を進めて結果を送る間隔
const ADVANCE_MS = 1000 / 30;

// 接続ごとに、休止しても残す内容
type Entry = { skills: Skills; tiebreak: boolean; look: Look };

const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => CODE_LETTERS[byte % 32]).join('');

// IPv6は、1つの回線に割り当てられる先頭4区切りまで
const lineOf = (ip: string) => ip.split('::')[0]!.split(':').slice(0, 4).join(':');

const skillsOf = (params: URLSearchParams) => parseSentSkills(params.get('skills'));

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

    const { pathname, search, searchParams } = new URL(request.url);
    const enter = (code: string, side: Side) =>
      env.ROOMS.getByName(code).fetch(new Request(`https://room/${side}/${code}${search}`, request));

    const [, root, code, ...rest] = pathname.split('/');
    if (root !== 'rooms' || rest.length > 0) return new Response(null, { status: 404 });
    if (!skillsOf(searchParams)) return refuse(CLOSE.invalid);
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
  private match: HostedMatch | null = null;
  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private countUntil = 0;
  private counts: [number, number] = [0, 0];

  override async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const [, side, code = ''] = pathname.split('/');
    const host = this.player(0);
    const guest = this.player(1);
    if (guest || (side === '0') === (host !== undefined)) return new Response(null, { status: 409 });

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [side === '0' ? '0' : '1']);
    const look = parseLook(Object.fromEntries(searchParams)) ?? DEFAULT_LOOK;
    const tiebreak = searchParams.get('tiebreak') === '1';
    server.serializeAttachment({ skills: skillsOf(searchParams) ?? NEW_SKILLS, tiebreak, look } satisfies Entry);
    if (host) this.start(host, server);
    else this.send(0, { kind: 'room', code });
    await this.ctx.storage.setAlarm(Date.now() + (host ? MATCH_MS : WAIT_MS));
    return upgrade(client);
  }

  override async alarm(): Promise<void> {
    this.end(this.player(1) ? CLOSE.timeUp : CLOSE.expired);
    await this.ctx.storage.deleteAll();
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
    if (this.match) this.match.receive(side, message, this.now());
    // サーバーの再起動で、進めていた試合が失われた部屋
    else if (this.player(0) && this.player(1)) await this.leave();
  }

  override webSocketClose(socket: WebSocket): Promise<void> {
    // 切断への返事
    socket.close();
    return this.leave();
  }

  override webSocketError(): Promise<void> {
    return this.leave();
  }

  // 部屋を作った人が選んだ形式の試合
  private start(host: WebSocket, guest: WebSocket): void {
    const entries: [Entry, Entry] = [host.deserializeAttachment(), guest.deserializeAttachment()];
    const match = new HostedMatch([entries[0].skills, entries[1].skills], Math.random, entries[0].tiebreak);
    this.match = match;
    this.startedAt = Date.now();
    this.sendEach((side) => {
      const { state } = match.viewFor(side, match.state);
      const [me, rival] = state.players;
      return {
        kind: 'start',
        look: entries[1 - side]!.look,
        skills: [me.skills, rival.skills],
        state: toSnapshot(state),
      };
    });
    this.timer = setInterval(() => this.advance(match), ADVANCE_MS);
  }

  private advance(match: HostedMatch): void {
    const now = this.now();
    const send = (official: MatchState) =>
      this.sendEach((side) => {
        const { state, gap } = match.viewFor(side, official);
        return { kind: 'state', gap, state: toSnapshot(state) };
      });
    match.advance(now).forEach(send);
    if (match.state.phase.name === 'over') this.end(CLOSE.over);
    else if (match.isAbandoned(now)) this.end(CLOSE.left);
  }

  // 試合開始からの経過 (tick)
  private now(): number {
    return ((Date.now() - this.startedAt) / 1000) * STEPS_PER_SECOND;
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

  private send(side: Side, message: ServerMessage): void {
    this.player(side)?.send(JSON.stringify(message));
  }

  private sendEach(messageFor: (side: Side) => ServerMessage): void {
    for (const side of [0, 1] as const) this.send(side, messageFor(side));
  }

  private async leave(): Promise<void> {
    this.end(CLOSE.left);
    // アラームも含めた消去
    await this.ctx.storage.deleteAll();
  }

  private end(reason: number): void {
    clearInterval(this.timer);
    this.match = null;
    for (const side of [0, 1] as const) this.player(side)?.close(reason);
  }
}

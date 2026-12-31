import { DurableObject } from 'cloudflare:workers';
import { STEPS_PER_SECOND } from '../src/core/ball';
import type { Side } from '../src/core/score';
import { parseSurface, type Surface } from '../src/core/surface';
import { HostedMatch, checkpointOf } from '../src/net/hostedMatch';
import {
  CLOSE,
  CODE,
  CODE_LETTERS,
  MATCH_MS,
  MAX_MESSAGES,
  RETURN_MS,
  WAIT_MS,
  parseCheckpoint,
  parseClientMessage,
  parseSentSkills,
  toSnapshot,
  type ServerMessage,
} from '../src/net/protocol';
import { DEFAULT_LOOK, parseLook, type Look } from '../src/render/look';

const COUNT_MS = 10_000;
// 試合を進めて結果を送る間隔
const ADVANCE_MS = 1000 / 30;

// 相手が戻るのを待っていることを伝える間隔
const TELL_MS = 1000;
// 1試合に1人が戻れる回数。負けそうなポイントのやり直しを繰り返すのを防ぐ上限
const MAX_RETURNS = 10;

// keyは、切れた人が戻るときの合い鍵。送らない古いページは戻れない
type Entry = { key: string | null; skills: string; look: Look; returns: number };
// 切断やサーバーの再起動の後も、続きから始めるための保存内容。試合が終われば消去。
// checkpointは、2人がそろって始めるまでnull。
// サーバーの更新をまたぐため、skillsとcheckpointはJSONのまま残し、使うときに検査
// surfaceは、コートを選べるようになる前に作った部屋ではなし
type Saved = { entries: Entry[]; tiebreak: boolean; surface?: Surface; checkpoint: string | null; endsAt: number };
const NOBODY: Saved = { entries: [], tiebreak: false, checkpoint: null, endsAt: 0 };

const KEY = /^[0-9a-f-]{36}$/;
const keyOf = (params: URLSearchParams) => KEY.exec(params.get('key') ?? '')?.[0] ?? null;
// 「やめる」を押したときと、ページを閉じたときの切断
const LEAVING = [1000, 1005];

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

    const { pathname, search, searchParams } = new URL(request.url);
    const enter = (code: string, side: Side) =>
      env.ROOMS.getByName(code).fetch(new Request(`https://room/${side}/${code}${search}`, request));

    const [, root, code, ...rest] = pathname.split('/');
    if (root !== 'rooms' || rest.length > 0) return new Response(null, { status: 404 });
    if (!parseSentSkills(searchParams.get('skills'))) return refuse(CLOSE.invalid);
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
    const [, path, code = ''] = pathname.split('/');
    const { saved } = this;
    const key = keyOf(searchParams);
    const known = key ? saved.entries.findIndex((entry) => entry.key === key) : -1;
    // 戻った人のほかは、まだ誰もいない部屋を作るか、1人が待つ部屋に入るだけ
    if (known < 0 && saved.entries.length !== Number(path)) return new Response(null, { status: 409 });
    if (known >= 0 && saved.entries[known]!.returns >= MAX_RETURNS) {
      await this.end(CLOSE.left);
      return new Response(null, { status: 409 });
    }
    const side: Side = (known < 0 ? path : String(known)) === '0' ? 0 : 1;

    // サーバーでは切れたことが分からずに残っている、前の接続
    this.player(side)?.close(CLOSE.silent);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [String(side)]);
    if (known < 0) {
      const look = parseLook(Object.fromEntries(searchParams)) ?? DEFAULT_LOOK;
      const entry: Entry = { key, skills: searchParams.get('skills') ?? '', look, returns: 0 };
      const tiebreak = side === 0 ? searchParams.get('tiebreak') === '1' : saved.tiebreak;
      const surface = side === 0 ? parseSurface(searchParams.get('surface')) : saved.surface;
      this.save({ ...saved, entries: [...saved.entries, entry], tiebreak, surface, endsAt: Date.now() + MATCH_MS });
      await this.ctx.storage.setAlarm(Date.now() + WAIT_MS);
    } else if (saved.checkpoint !== null) {
      const count = (entry: Entry, i: number) => (i === side ? { ...entry, returns: entry.returns + 1 } : entry);
      this.save({ ...saved, entries: saved.entries.map(count) });
    }
    if (this.saved.entries.length === 1) this.send(0, { kind: 'room', code });
    else if (this.player(0) && this.player(1)) await this.start();
    else await this.pause();
    return upgrade(client);
  }

  override alarm(): Promise<void> {
    if (this.match?.ready) return this.end(CLOSE.timeUp);
    return this.end(this.saved.entries.length > 1 ? CLOSE.left : CLOSE.expired);
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const side = this.sideOf(socket);
    const tooMany = this.tooMany(side);
    if (socket.readyState !== WebSocket.OPEN) {
      // 切断に応じず大量に送り続ける相手の強制切断
      if (tooMany) this.ctx.abort();
      return;
    }
    const message = tooMany ? null : parseClientMessage(data);
    if (!message) {
      socket.close(CLOSE.invalid);
      return this.end(CLOSE.left);
    }
    if (this.match) {
      const { ready } = this.match;
      this.match.receive(side, message, this.now());
      if (ready || !this.match.ready) return;
      const { checkpoint, endsAt } = this.saved;
      if (checkpoint !== null) return;
      this.saveCheckpoint(this.match);
      await this.ctx.storage.setAlarm(endsAt);
    }
    // 接続だけが残り、進めていた試合が失われた部屋
    else if (this.player(0) && this.player(1)) await this.start();
  }

  override async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    // 切断への返事
    socket.close();
    await this.lose(socket, code);
  }

  override webSocketError(socket: WebSocket): Promise<void> {
    return this.lose(socket);
  }

  private async lose(socket: WebSocket, code?: number): Promise<void> {
    // 新しい接続に切り替わった後の、前の接続
    if (this.player(this.sideOf(socket))) return;
    if (code !== undefined && LEAVING.includes(code)) await this.end(CLOSE.left);
    else if (this.match) await this.pause();
  }

  // 試合の開始か、最後に保存したポイントからの再開
  private async start(): Promise<void> {
    const { entries, tiebreak, surface, checkpoint, endsAt } = this.saved;
    const [host, guest] = entries.map(({ skills }) => parseSentSkills(skills));
    const from = checkpoint === null ? undefined : parseCheckpoint(checkpoint);
    // 更新で形が変わり、保存した内容から続けられない部屋
    if (!host || !guest || from === null) return this.end(CLOSE.invalid);

    const match = new HostedMatch([host, guest], Math.random, tiebreak, from, surface);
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
    this.repeat(() => this.advance(match), ADVANCE_MS);
    // 初めての開始では、2人の操作が届くまで、参加したときに決めた期限のまま
    if (from) await this.ctx.storage.setAlarm(endsAt);
  }

  // 切れた人が戻るまでの中断
  private async pause(): Promise<void> {
    const { entries, checkpoint, endsAt } = this.saved;
    // 合い鍵がなく、戻れない人
    if (entries.some(({ key }, side) => !key && !this.player(side as Side))) return this.end(CLOSE.left);
    this.match = null;
    // 始まる前と、中断中に入り直したときは、先に決まった期限のまま
    let limit = (await this.ctx.storage.getAlarm()) ?? endsAt;
    if (checkpoint !== null) limit = Math.min(Date.now() + RETURN_MS, limit);
    const tell = () => {
      // 誰もいない間は、無料枠を使わないための休止
      if (!this.player(0) && !this.player(1)) return clearInterval(this.timer);
      this.sendEach(() => ({ kind: 'wait', left: Math.ceil((limit - Date.now()) / 1000) }));
    };
    this.repeat(tell, TELL_MS);
    tell();
    await this.ctx.storage.setAlarm(limit);
  }

  private advance(match: HostedMatch): void {
    const now = this.now();
    const states = match.advance(now);
    const scored = states.some(({ events }) => events.some(({ kind }) => kind === 'point'));
    if (scored) this.saveCheckpoint(match);
    for (const official of states) {
      this.sendEach((side) => {
        const { state, gap } = match.viewFor(side, official);
        return { kind: 'state', gap, state: toSnapshot(state) };
      });
    }
    if (match.state.phase.name === 'over') return void this.end(CLOSE.over);
    const silent = match.silentSides(now);
    for (const side of silent) this.player(side)?.close(CLOSE.silent);
    if (silent.length > 0) void this.pause();
  }

  // 試合開始からの経過 (tick)
  private now(): number {
    return ((Date.now() - this.startedAt) / 1000) * STEPS_PER_SECOND;
  }

  private sideOf(socket: WebSocket): Side {
    return this.ctx.getTags(socket)[0] === '0' ? 0 : 1;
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

  private get saved(): Saved {
    return this.ctx.storage.kv.get<Saved>('room') ?? NOBODY;
  }

  private save(saved: Saved): void {
    this.ctx.storage.kv.put('room', saved);
  }

  private saveCheckpoint({ state }: HostedMatch): void {
    this.save({ ...this.saved, checkpoint: JSON.stringify(checkpointOf(state)) });
  }

  private repeat(work: () => void, ms: number): void {
    clearInterval(this.timer);
    this.timer = setInterval(work, ms);
  }

  private async end(reason: number): Promise<void> {
    clearInterval(this.timer);
    this.match = null;
    for (const side of [0, 1] as const) this.player(side)?.close(reason);
    // アラームも含めた消去
    await this.ctx.storage.deleteAll();
  }
}

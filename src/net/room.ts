import type { Skills } from '../core/skills';
import type { Look } from '../render/look';
import type { TimedInput } from './hostedMatch';
import {
  CLOSE,
  RETURN_MS,
  SILENCE_MS,
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from './protocol';

// 開発中は手元のサーバー。公開版は、接続先を指定してビルドしたときだけ対戦可能
const SERVER_URL: string | undefined = import.meta.env.DEV
  ? 'ws://localhost:8787'
  : import.meta.env.VITE_SERVER_URL;
export const ONLINE = Boolean(SERVER_URL);

const CONNECT_TIMEOUT = 10_000;
// 再接続に失敗してから、次に試すまでの時間
const RETRY_MS = 3_000;

const OUTDATED = 'ゲームが更新されました。ページを再読み込みしてください。';
const REASONS: Record<number, string> = {
  [CLOSE.invalid]: OUTDATED,
  [CLOSE.notFound]: '部屋が見つかりません。合言葉が違うか、時間切れです。',
  [CLOSE.expired]: '5分以内に相手が来なかったため、部屋を閉じました。',
  [CLOSE.timeUp]: '30分たったため、試合を終わりました。',
  [CLOSE.left]: '相手との接続が切れました。',
  [CLOSE.busy]: '混み合っています。1分ほど待ってください。',
};
const TOO_LATE = '1分以内に再接続できなかったため、試合を終わりました。';
const GONE = '切れている間に部屋が閉じたため、試合を終わりました。';
// 試合中でも、つなぎ直さない切断
const FINAL: number[] = [CLOSE.over, CLOSE.invalid, CLOSE.notFound, CLOSE.expired, CLOSE.timeUp, CLOSE.left];

// 新しい部屋の形式、または相手の部屋の合言葉
export type Entry = { tiebreak: boolean } | { code: string };
export type Room = {
  send: (timed: TimedInput) => void;
  // 画面を切り替えた後の切断。onEndは呼ばない
  close: () => void;
  // ページを閉じるときの切断
  leave: () => void;
};

// 試合中に切れたら、自動でつなぎ直す。onLostは、つなぎ直している間に何度か呼ぶ
export function enterRoom(
  entry: Entry,
  look: Look,
  skills: Skills,
  onMessage: (message: ServerMessage) => void,
  onLost: () => void,
  onEnd: (reason: string) => void,
): Room {
  // keyは、切れた後に同じ人として戻るための合い鍵
  const params = new URLSearchParams({ ...look, skills: JSON.stringify(skills), key: crypto.randomUUID() });
  if ('tiebreak' in entry && entry.tiebreak) params.set('tiebreak', '1');
  let path = 'code' in entry ? `/rooms/${encodeURIComponent(entry.code)}` : '/rooms';
  let socket: WebSocket;
  let playing = false;
  let lostAt: number | null = null;
  let timer = 0;

  const drop = (code?: number) => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', connect);
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close(code);
  };
  const end = (reason: string) => {
    drop();
    onEnd(reason);
  };
  const lose = () => {
    drop(CLOSE.retry);
    const first = lostAt === null;
    lostAt ??= performance.now();
    if (performance.now() - lostAt >= RETURN_MS) return onEnd(TOO_LATE);
    onLost();
    if (first) connect();
    else timer = window.setTimeout(connect, RETRY_MS);
  };

  function connect(): void {
    // 画面を離れている間は操作を送れないため、戻ってからの再接続
    if (playing && document.hidden) {
      document.addEventListener('visibilitychange', connect, { once: true });
      return;
    }
    let opened = false;
    socket = new WebSocket(`${SERVER_URL}${path}?${params}`);
    timer = window.setTimeout(playing ? lose : () => socket.close(), CONNECT_TIMEOUT);
    socket.onopen = () => (opened = true);
    socket.onmessage = ({ data }) => {
      clearTimeout(timer);
      const message = parseServerMessage(data);
      if (!message) return end(OUTDATED);
      if (message.kind === 'room') path = `/rooms/${message.code}`;
      else {
        playing = true;
        lostAt = null;
        timer = window.setTimeout(lose, SILENCE_MS);
      }
      onMessage(message);
    };
    socket.onclose = ({ code }) => {
      if (playing && !FINAL.includes(code)) return lose();
      if (playing && code === CLOSE.notFound) return end(GONE);
      const lost = opened ? 'サーバーとの接続が切れました。' : 'サーバーにつながりません。通信の状態を確認してください。';
      end(REASONS[code] ?? lost);
    };
  }
  connect();

  return {
    send: (timed) => {
      const message: ClientMessage = { kind: 'input', ...timed };
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close: () => drop(),
    leave: () => socket.close(CLOSE.over),
  };
}

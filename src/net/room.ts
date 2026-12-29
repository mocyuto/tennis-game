import type { Skills } from '../core/skills';
import type { Look } from '../render/look';
import type { TimedInput } from './hostedMatch';
import { CLOSE, parseServerMessage, type ClientMessage, type ServerMessage } from './protocol';

// 開発中は手元のサーバー。公開版は、接続先を指定してビルドしたときだけ対戦可能
const SERVER_URL: string | undefined = import.meta.env.DEV
  ? 'ws://localhost:8787'
  : import.meta.env.VITE_SERVER_URL;
export const ONLINE = Boolean(SERVER_URL);

const CONNECT_TIMEOUT = 10_000;

const REASONS: Record<number, string> = {
  [CLOSE.notFound]: '部屋が見つかりません。合言葉が違うか、時間切れです。',
  [CLOSE.expired]: '5分以内に相手が来なかったため、部屋を閉じました。',
  [CLOSE.timeUp]: '30分たったため、試合を終わりました。',
  [CLOSE.left]: '相手との接続が切れました。',
  [CLOSE.busy]: '混み合っています。1分ほど待ってください。',
};

// 新しい部屋の形式、または相手の部屋の合言葉
export type Entry = { tiebreak: boolean } | { code: string };
export type Room = { send: (timed: TimedInput) => void; close: () => void };

export function enterRoom(
  entry: Entry,
  look: Look,
  skills: Skills,
  onMessage: (message: ServerMessage) => void,
  onEnd: (reason: string) => void,
): Room {
  const params = new URLSearchParams({ ...look, skills: JSON.stringify(skills) });
  if ('tiebreak' in entry && entry.tiebreak) params.set('tiebreak', '1');
  const path = 'code' in entry ? `/rooms/${encodeURIComponent(entry.code)}` : '/rooms';
  const socket = new WebSocket(`${SERVER_URL}${path}?${params}`);
  let opened = false;
  const timer = setTimeout(() => socket.close(), CONNECT_TIMEOUT);
  socket.onopen = () => {
    opened = true;
    clearTimeout(timer);
  };
  socket.onmessage = ({ data }) => {
    const message = parseServerMessage(data);
    if (message) onMessage(message);
    else socket.close();
  };
  socket.onclose = ({ code }) => {
    clearTimeout(timer);
    const lost = opened ? 'サーバーとの接続が切れました。' : 'サーバーにつながりません。通信の状態を確認してください。';
    onEnd(REASONS[code] ?? lost);
  };
  return {
    send: (timed) => {
      const message: ClientMessage = { kind: 'input', ...timed };
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close: () => socket.close(),
  };
}

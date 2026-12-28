import type { PlayerInput } from '../core/match';
import { CLOSE, parseServerMessage, type ClientMessage, type ServerMessage } from './protocol';

// 手元で動かすサーバー
const SERVER_URL = 'ws://localhost:8787';

const REASONS: Record<number, string> = {
  [CLOSE.notFound]: '部屋が見つかりません。合言葉が違うか、時間切れです。',
  [CLOSE.expired]: '5分以内に相手が来なかったため、部屋を閉じました。',
  [CLOSE.left]: '相手との接続が切れました。',
  [CLOSE.busy]: '混み合っています。1分ほど待ってください。',
};

export type Room = { send: (input: PlayerInput) => void; close: () => void };

// 合言葉がなければ、新しい部屋の作成
export function enterRoom(
  code: string | null,
  onMessage: (message: ServerMessage) => void,
  onEnd: (reason: string) => void,
): Room {
  const path = code === null ? '/rooms' : `/rooms/${encodeURIComponent(code)}`;
  const socket = new WebSocket(SERVER_URL + path);
  socket.onmessage = ({ data }) => {
    const message = parseServerMessage(data);
    if (message) onMessage(message);
    else socket.close();
  };
  socket.onclose = (event) => onEnd(REASONS[event.code] ?? 'サーバーとの接続が切れました。');
  return {
    send: (input) => {
      const message: ClientMessage = { kind: 'input', input };
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close: () => socket.close(),
  };
}

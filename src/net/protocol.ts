import type { PlayerInput } from '../core/match';
import type { Side } from '../core/score';
import { SHOT_TYPES, type ShotType } from '../core/shots';

// 端末とサーバーの間でやり取りするデータ
export type ClientMessage = { kind: 'input'; input: PlayerInput };
export type ServerMessage =
  | { kind: 'room'; code: string }
  | { kind: 'ready' }
  | { kind: 'input'; side: Side; input: PlayerInput };

// サーバーから切断するときの理由
export const CLOSE = { invalid: 4400, notFound: 4404, expired: 4408, left: 4410, busy: 4429 } as const;

// 読み間違えやすい I O 0 1 を除いた32文字
export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE = /^[A-HJ-NP-Z2-9]{6}$/;

// 相手を待つ時間
export const WAIT_MS = 5 * 60_000;
// 電波の回復後にまとめて届く分を見込んだ、1人から10秒間に受け付ける数
export const MAX_MESSAGES = 600;

const MAX_LENGTH = 1_000;
// 狙いとして受け付ける、コート中央からの距離 (m)
const MAX_AIM = 30;

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

function parsePoint(value: unknown, limit: number): { x: number; z: number } | null {
  if (!isFields(value)) return null;
  const { x, z } = value;
  if (typeof x !== 'number' || typeof z !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const clamp = (v: number) => Math.min(limit, Math.max(-limit, v));
  return { x: clamp(x), z: clamp(z) };
}

function parseInput(value: unknown): PlayerInput | null {
  if (!isFields(value)) return null;
  const move = parsePoint(value.move, 1);
  const aim = parsePoint(value.aim, MAX_AIM);
  const shot = value.shot as ShotType | null;
  if (!move || !aim || (shot !== null && !SHOT_TYPES.includes(shot))) return null;
  return { move, aim, shot };
}

function parseFields(data: unknown): Fields | null {
  if (typeof data !== 'string' || data.length > MAX_LENGTH) return null;
  try {
    const value: unknown = JSON.parse(data);
    return isFields(value) ? value : null;
  } catch {
    return null;
  }
}

// 届いたデータの検査。想定外の形はnull
export function parseClientMessage(data: unknown): ClientMessage | null {
  const fields = parseFields(data);
  const input = fields?.kind === 'input' ? parseInput(fields.input) : null;
  return input && { kind: 'input', input };
}

export function parseServerMessage(data: unknown): ServerMessage | null {
  const fields = parseFields(data);
  switch (fields?.kind) {
    case 'room': {
      const { code } = fields;
      return typeof code === 'string' && CODE.test(code) ? { kind: 'room', code } : null;
    }
    case 'ready':
      return { kind: 'ready' };
    case 'input': {
      const { side } = fields;
      const input = parseInput(fields.input);
      return input && (side === 0 || side === 1) ? { kind: 'input', side, input } : null;
    }
    default:
      return null;
  }
}

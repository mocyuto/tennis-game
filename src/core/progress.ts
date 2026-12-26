import { MAX_LEVEL, MIN_LEVEL, SHOTS, SHOT_TYPES, type ShotType } from './shots';

export type Progress = { level: number; xp: number };

export const NEW_PROGRESS: Progress = { level: MIN_LEVEL, xp: 0 };
const XP_WIN = 100;
const XP_LOSS = 50;

export const xpToNext = (level: number): number => level * 50;

// 試合結果による経験値の加算
export function addResult(
  { level, xp }: Progress,
  won: boolean,
): { progress: Progress; gained: number; unlocked: ShotType[] } {
  const gained = level < MAX_LEVEL ? (won ? XP_WIN : XP_LOSS) : 0;
  const from = level;
  xp += gained;
  while (level < MAX_LEVEL && xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level++;
  }
  if (level >= MAX_LEVEL) xp = 0;
  const unlocked = SHOT_TYPES.filter(
    (type) => SHOTS[type].unlockLevel > from && SHOTS[type].unlockLevel <= level,
  );
  return { progress: { level, xp }, gained, unlocked };
}

// 保存データの検証。壊れていればnull
export function parseProgress(value: unknown): Progress | null {
  if (typeof value !== 'object' || value === null) return null;
  const { level, xp } = value as Record<string, unknown>;
  if (!Number.isInteger(level) || !Number.isInteger(xp)) return null;
  const l = level as number;
  const x = xp as number;
  if (l < MIN_LEVEL || l > MAX_LEVEL || x < 0 || x >= xpToNext(l)) return null;
  return { level: l, xp: x };
}

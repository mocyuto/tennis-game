import { MAX_LEVEL, MIN_LEVEL } from './shots';
import { NEW_SKILLS, parseSkills, type Skills } from './skills';

export type Progress = { level: number; xp: number; skills: Skills };

export const NEW_PROGRESS: Progress = { level: MIN_LEVEL, xp: 0, skills: NEW_SKILLS };
const XP_WIN = 100;
const XP_LOSS = 50;

export const xpToNext = (level: number): number => level * 50;

// 試合結果による経験値の加算
export function addResult(
  { level, xp, skills }: Progress,
  won: boolean,
): { progress: Progress; gained: number } {
  const gained = level < MAX_LEVEL ? (won ? XP_WIN : XP_LOSS) : 0;
  xp += gained;
  while (level < MAX_LEVEL && xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level++;
  }
  if (level >= MAX_LEVEL) xp = 0;
  return { progress: { level, xp, skills }, gained };
}

// 保存データの検証。壊れていればnull、スキルだけが使えなければ未振り分け
export function parseProgress(value: unknown): Progress | null {
  if (typeof value !== 'object' || value === null) return null;
  const { level, xp, skills } = value as Record<string, unknown>;
  if (!Number.isInteger(level) || !Number.isInteger(xp)) return null;
  const l = level as number;
  const x = xp as number;
  if (l < MIN_LEVEL || l > MAX_LEVEL || x < 0 || x >= xpToNext(l)) return null;
  return { level: l, xp: x, skills: parseSkills(skills, l) ?? NEW_SKILLS };
}

import { MAX_LEVEL, MIN_LEVEL } from './shots';
import { NEW_SKILLS, addShotPoints, parseSkills, type ShotPoints, type Skills } from './skills';

export type Progress = { level: number; xp: number; skills: Skills };

export const NEW_PROGRESS: Progress = { level: MIN_LEVEL, xp: 0, skills: NEW_SKILLS };
const XP_WIN = 100;
const XP_LOSS = 50;
const XP_CLEAR = 30;
const XP_NOT_CLEAR = 10;

export const xpToNext = (level: number): number => level * 50;

type Growth = { progress: Progress; gained: number };

function addXp({ level, xp, skills }: Progress, amount: number): Growth {
  const gained = level < MAX_LEVEL ? amount : 0;
  xp += gained;
  while (level < MAX_LEVEL && xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level++;
  }
  if (level >= MAX_LEVEL) xp = 0;
  return { progress: { level, xp, skills }, gained };
}

// 試合結果による経験値の加算
export const addResult = (progress: Progress, won: boolean): Growth =>
  addXp(progress, won ? XP_WIN : XP_LOSS);

// 練習1回分の、球種ごとのポイントと経験値の加算
export const addPractice = (progress: Progress, cleared: boolean, points: ShotPoints): Growth =>
  addXp(
    { ...progress, skills: addShotPoints(progress.skills, points) },
    cleared ? XP_CLEAR : XP_NOT_CLEAR,
  );

// 勝ったことのあるCPUの最高レベル。まだなければ0
export const addBeaten = (beaten: number, level: number, won: boolean): number =>
  won ? Math.max(beaten, level) : beaten;

export const parseBeaten = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_LEVEL ? (value as number) : null;

// 保存データの検証。壊れていればnull、スキルだけが使えなければ未振り分け
export function parseProgress(value: unknown): Progress | null {
  if (typeof value !== 'object' || value === null) return null;
  const { level, xp, skills } = value as Record<string, unknown>;
  if (!Number.isInteger(level) || !Number.isInteger(xp)) return null;
  const l = level as number;
  const x = xp as number;
  if (l < MIN_LEVEL || l > MAX_LEVEL || x < 0 || x >= xpToNext(l)) return null;
  return { level: l, xp: x, skills: parseSkills(skills, l) };
}

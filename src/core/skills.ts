import type { Rng } from './rng';
import { MIN_LEVEL, SHOTS, SHOT_TYPES, type ByStage, type ShotType } from './shots';

export const MAX_STAGE = 5;
// 1レベル上がるごとにもらえるポイント
export const POINTS_PER_LEVEL = 2;
// 足の速さ、ストップ、フォアハンド、バックハンド、球威、安定感
export const ABILITIES = ['speed', 'stop', 'forehand', 'backhand', 'power', 'control'] as const;
export type Ability = (typeof ABILITIES)[number];

// 各能力の段階 (0〜5) と、覚えた球種
export type Skills = Record<Ability, number> & { shots: readonly ShotType[] };
export type SkillChoice = Ability | ShotType;

export const NEW_SKILLS: Skills = {
  speed: 0,
  stop: 0,
  forehand: 0,
  backhand: 0,
  power: 0,
  control: 0,
  shots: [],
};
export const LEARNABLE_SHOTS = SHOT_TYPES.filter((type) => !SHOTS[type].basic);

// 段階0と最大段階の値からの補間
export function atStage(value: ByStage, stage: number): number {
  if (typeof value === 'number') return value;
  const [from, to] = value;
  return from + ((to - from) * stage) / MAX_STAGE;
}

export const isUnlocked = (type: ShotType, { shots }: Skills): boolean =>
  SHOTS[type].basic || shots.includes(type);

const isAbility = (choice: SkillChoice): choice is Ability =>
  (ABILITIES as readonly string[]).includes(choice);

const spentPoints = (skills: Skills): number =>
  ABILITIES.reduce((sum, ability) => sum + skills[ability], skills.shots.length);

// 残りポイント
export const pointsLeft = (level: number, skills: Skills): number =>
  (level - MIN_LEVEL) * POINTS_PER_LEVEL - spentPoints(skills);

const canRaise = (skills: Skills, choice: SkillChoice): boolean =>
  isAbility(choice) ? skills[choice] < MAX_STAGE : !isUnlocked(choice, skills);

// 1ポイントの振り分け。振れないときはそのまま
export function raiseSkill(level: number, skills: Skills, choice: SkillChoice): Skills {
  if (pointsLeft(level, skills) < 1 || !canRaise(skills, choice)) return skills;
  return isAbility(choice)
    ? { ...skills, [choice]: skills[choice] + 1 }
    : { ...skills, shots: [...skills.shots, choice] };
}

// 全ポイントの無作為な振り分け。CPUで使用
export function randomSkills(level: number, rng: Rng): Skills {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
  let skills = NEW_SKILLS;
  while (pointsLeft(level, skills) > 0) {
    const shots = LEARNABLE_SHOTS.filter((type) => canRaise(skills, type));
    const abilities = ABILITIES.filter((ability) => canRaise(skills, ability));
    // 球種は全体で1項目としての抽選
    const choice = pick([...abilities, ...(shots.length > 0 ? (['shots'] as const) : [])]);
    skills = raiseSkill(level, skills, choice === 'shots' ? pick(shots) : choice);
  }
  return skills;
}

// 保存データの検証。壊れているかポイント超過ならnull
export function parseSkills(value: unknown, level: number): Skills | null {
  if (typeof value !== 'object' || value === null) return null;
  // フォアハンドとバックハンドがない頃の保存データは0段階
  const saved = { forehand: 0, backhand: 0, ...value } as Record<string, unknown>;
  const { speed, stop, forehand, backhand, power, control, shots } = saved;
  const stages = { speed, stop, forehand, backhand, power, control };
  const valid = Object.values(stages).every(
    (stage) => Number.isInteger(stage) && (stage as number) >= 0 && (stage as number) <= MAX_STAGE,
  );
  if (!valid || !Array.isArray(shots)) return null;
  const learned = LEARNABLE_SHOTS.filter((type) => shots.includes(type));
  // 知らない球種や重複の検出
  if (learned.length !== shots.length) return null;
  const skills = { ...stages, shots: learned } as Skills;
  return pointsLeft(level, skills) >= 0 ? skills : null;
}

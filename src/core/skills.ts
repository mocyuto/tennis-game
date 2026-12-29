import type { Rng } from './rng';
import { MAX_LEVEL, MIN_LEVEL, SHOTS, SHOT_TYPES, type ByStage, type ShotType } from './shots';

export const MAX_STAGE = 5;
// 1レベル上がるごとにもらえるポイント
export const POINTS_PER_LEVEL = 2;
// 足の速さ、ストップ、体力、フォアハンド、バックハンド、球威、安定感
export const ABILITIES = ['speed', 'stop', 'stamina', 'forehand', 'backhand', 'power', 'control'] as const;
export type Ability = (typeof ABILITIES)[number];

// 能力の最大段階。ストップはOFF (0) とON (1) だけ
export const maxStage = (ability: Ability): number => (ability === 'stop' ? 1 : MAX_STAGE);

// 練習でためた、球種ごとのポイント
export type ShotPoints = Readonly<Partial<Record<ShotType, number>>>;

// 各能力の段階、スキルポイントで覚えた球種、球種ごとのポイント
export type Skills = Record<Ability, number> & {
  shots: readonly ShotType[];
  shotPoints: ShotPoints;
};
export type SkillChoice = Ability | ShotType;

export const NEW_SKILLS: Skills = {
  speed: 0,
  stop: 0,
  stamina: 0,
  forehand: 0,
  backhand: 0,
  power: 0,
  control: 0,
  shots: [],
  shotPoints: {},
};
export const LEARNABLE_SHOTS = SHOT_TYPES.filter((type) => !SHOTS[type].basic);

// 段階0と最大段階の値からの補間
export function atStage(value: ByStage, stage: number): number {
  if (typeof value === 'number') return value;
  const [from, to] = value;
  return from + ((to - from) * stage) / MAX_STAGE;
}

// 球種の段階1〜5になる、ポイントの合計
const SHOT_STAGE_POINTS = [20, 60, 120, 200, 300] as const;
const MAX_SHOT_POINTS = SHOT_STAGE_POINTS[MAX_STAGE - 1]!;

// 球種の段階 (0〜5)
export const shotStage = (type: ShotType, { shotPoints }: Skills): number =>
  SHOT_STAGE_POINTS.filter((points) => (shotPoints[type] ?? 0) >= points).length;

// 球種の次の段階までのポイント。最大の段階では0
export const shotPointsLeft = (type: ShotType, skills: Skills): number =>
  (SHOT_STAGE_POINTS[shotStage(type, skills)] ?? MAX_SHOT_POINTS) - (skills.shotPoints[type] ?? 0);

export function addShotPoints(skills: Skills, gained: ShotPoints): Skills {
  const shotPoints = { ...skills.shotPoints };
  for (const type of SHOT_TYPES) {
    const points = (shotPoints[type] ?? 0) + (gained[type] ?? 0);
    if (points > 0) shotPoints[type] = Math.min(points, MAX_SHOT_POINTS);
  }
  return { ...skills, shotPoints };
}

// 最初から使えるか、スキルポイントか練習で覚えた球種
export const isUnlocked = (type: ShotType, skills: Skills): boolean =>
  SHOTS[type].basic || skills.shots.includes(type) || shotStage(type, skills) > 0;

const isAbility = (choice: SkillChoice): choice is Ability =>
  (ABILITIES as readonly string[]).includes(choice);

const spentPoints = (skills: Skills): number =>
  ABILITIES.reduce((sum, ability) => sum + skills[ability], skills.shots.length);

// 残りポイント
export const pointsLeft = (level: number, skills: Skills): number =>
  (level - MIN_LEVEL) * POINTS_PER_LEVEL - spentPoints(skills);

const canRaise = (skills: Skills, choice: SkillChoice): boolean =>
  isAbility(choice) ? skills[choice] < maxStage(choice) : !isUnlocked(choice, skills);

// 1ポイントの振り分け。振れないときはそのまま
export function raiseSkill(level: number, skills: Skills, choice: SkillChoice): Skills {
  if (pointsLeft(level, skills) < 1 || !canRaise(skills, choice)) return skills;
  return isAbility(choice)
    ? { ...skills, [choice]: skills[choice] + 1 }
    : { ...skills, shots: [...skills.shots, choice] };
}

// ストップのONとOFFの切り替え。OFFにすると1ポイント返却
export const toggleStop = (level: number, skills: Skills): Skills =>
  skills.stop > 0 ? { ...skills, stop: 0 } : raiseSkill(level, skills, 'stop');

// 振り分けの取り消し。練習でためたポイントはそのまま
export const resetSkills = ({ shotPoints }: Skills): Skills => ({ ...NEW_SKILLS, shotPoints });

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

// 友だちとの対戦で、2人が使えるポイントに相当するレベル
export const FRIEND_LEVEL = MAX_LEVEL;

// 球種を先に覚え、残りを能力へ均等に振り分け。友だちとの対戦の初期値
export function evenSkills(level: number): Skills {
  let skills = NEW_SKILLS;
  for (const shot of LEARNABLE_SHOTS) skills = raiseSkill(level, skills, shot);
  while (pointsLeft(level, skills) > 0) {
    for (const ability of ABILITIES) skills = raiseSkill(level, skills, ability);
  }
  return skills;
}

// 壊れた値を除いた、球種ごとのポイント
function parseShotPoints(value: unknown): ShotPoints {
  const saved = Object(value) as Record<string, unknown>;
  const valid = SHOT_TYPES.filter((type) => Number.isInteger(saved[type]) && (saved[type] as number) > 0);
  return Object.fromEntries(
    valid.map((type) => [type, Math.min(saved[type] as number, MAX_SHOT_POINTS)]),
  );
}

// 振り分けの検証。壊れているかポイント超過ならnull。球種ごとのポイントは対象外
function parseSpent(value: unknown, level: number): Skills | null {
  // 体力がない頃の保存データは0段階
  const { speed, stop, stamina = 0, forehand, backhand, power, control, shots } = Object(value) as Record<string, unknown>;
  const stages = { speed, stop, stamina, forehand, backhand, power, control };
  const valid = Object.values(stages).every(
    (stage) => Number.isInteger(stage) && (stage as number) >= 0 && (stage as number) <= MAX_STAGE,
  );
  if (!valid || !Array.isArray(shots)) return null;
  const learned = LEARNABLE_SHOTS.filter((type) => shots.includes(type));
  // 知らない球種や重複の検出
  if (learned.length !== shots.length) return null;
  const skills = { ...stages, shots: learned, shotPoints: {} } as Skills;
  // 5段階だった頃のストップは、1段階以上ならON
  skills.stop = Math.min(skills.stop, maxStage('stop'));
  return pointsLeft(level, skills) >= 0 ? skills : null;
}

// 保存データの検証。振り分けが使えなければ未振り分け
export function parseSkills(value: unknown, level: number): Skills {
  // フォアハンドとバックハンドがない頃の保存データは0段階
  const saved = { forehand: 0, backhand: 0, ...Object(value) } as Record<string, unknown>;
  return { ...(parseSpent(saved, level) ?? NEW_SKILLS), shotPoints: parseShotPoints(saved.shotPoints) };
}

// 友だちとの対戦の振り分けの検証。使えなければnull
export const parseFriendSkills = (value: unknown): Skills | null => parseSpent(value, FRIEND_LEVEL);

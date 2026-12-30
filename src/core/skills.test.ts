import { describe, expect, it } from 'vitest';
import { addBeaten, parseBeaten, parseProgress, xpToNext } from './progress';
import { seededRng } from './rng';
import { MAX_LEVEL } from './shots';
import {
  ABILITIES,
  FRIEND_LEVEL,
  LEARNABLE_SHOTS,
  MAX_STAGE,
  NEW_SKILLS,
  addShotPoints,
  evenSkills,
  isUnlocked,
  maxStage,
  parseFriendSkills,
  pointsLeft,
  raiseSkill,
  randomSkills,
  resetSkills,
  shotPointsLeft,
  shotStage,
  toggleStop,
  type SkillChoice,
  type Skills,
} from './skills';

const raise = (level: number, ...choices: SkillChoice[]) =>
  choices.reduce<Skills>((skills, choice) => raiseSkill(level, skills, choice), NEW_SKILLS);

describe('振り分け', () => {
  it('友だちとの対戦の初期値は、球種を先に覚え、残りを均等に振り分ける', () => {
    expect(evenSkills(1)).toEqual(NEW_SKILLS);
    for (let level = 1; level <= MAX_LEVEL; level++) {
      const skills = evenSkills(level);
      const stages = ABILITIES.filter((ability) => ability !== 'stop').map((ability) => skills[ability]);
      expect(pointsLeft(level, skills)).toBe(0);
      expect(Math.max(...stages) - Math.min(...stages)).toBeLessThanOrEqual(1);
      if (Math.max(...stages) > 0) expect(skills.shots).toEqual(LEARNABLE_SHOTS);
    }
    expect(evenSkills(MAX_LEVEL).stop).toBe(1);
  });

  it('友だちとの対戦では、18ポイントまでの振り分けを受け付ける', () => {
    expect(pointsLeft(FRIEND_LEVEL, NEW_SKILLS)).toBe(18);
    const full: Skills = { ...NEW_SKILLS, speed: 5, stop: 1, forehand: 5, control: 5, shots: ['lob', 'drop'] };
    expect(parseFriendSkills(full)).toEqual(full);
    expect(parseFriendSkills(NEW_SKILLS)).toEqual(NEW_SKILLS);
    // 練習でためたポイントの除外
    expect(parseFriendSkills({ ...full, shotPoints: { flat: 300 } })).toEqual(full);
    for (const broken of [
      null,
      {},
      { ...full, power: 1 },
      { ...NEW_SKILLS, speed: 6 },
      { ...NEW_SKILLS, speed: -1 },
      { ...NEW_SKILLS, shots: ['lob', 'lob'] },
      { ...NEW_SKILLS, shots: ['constructor'] },
    ]) {
      expect(parseFriendSkills(broken)).toBeNull();
    }
  });

  it('1レベル上がるごとに2ポイント使える', () => {
    expect(pointsLeft(1, NEW_SKILLS)).toBe(0);
    expect(raise(1, 'speed')).toEqual(NEW_SKILLS);
    const skills = raise(3, 'speed', 'drop', 'forehand', 'backhand', 'power');
    expect(skills).toEqual({ ...NEW_SKILLS, speed: 1, forehand: 1, backhand: 1, shots: ['drop'] });
    expect(pointsLeft(3, skills)).toBe(0);
    expect(pointsLeft(4, skills)).toBe(2);
  });

  it('最大段階と覚えた球種にはポイントを使わない', () => {
    const skills = raise(10, ...Array<SkillChoice>(7).fill('speed'), 'stop', 'stop', 'lob', 'lob', 'topspin');
    expect(skills).toEqual({ ...NEW_SKILLS, speed: MAX_STAGE, stop: 1, shots: ['lob'] });
    expect(pointsLeft(10, skills)).toBe(11);
  });

  it('ストップは、1ポイントでONになり、OFFに戻すと返ってくる', () => {
    const before = raise(2, 'speed');
    const on = toggleStop(2, before);
    expect(on).toEqual({ ...before, stop: 1 });
    expect(pointsLeft(2, on)).toBe(0);
    expect(toggleStop(2, on)).toEqual(before);
    // ポイントがなければOFFのまま
    const spent = raise(2, 'speed', 'power');
    expect(toggleStop(2, spent)).toBe(spent);
  });

  it('最初から使えるのは3球種', () => {
    expect(LEARNABLE_SHOTS).toEqual(['lob', 'drop', 'flat', 'sliceServe', 'kickServe']);
    expect(isUnlocked('topspin', NEW_SKILLS)).toBe(true);
    expect(isUnlocked('lob', NEW_SKILLS)).toBe(false);
    expect(isUnlocked('lob', raise(2, 'lob'))).toBe(true);
  });

  it('CPUの振り分けは範囲内で全ポイントを使い、試合ごとに違う', () => {
    const rng = seededRng(1);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const level = (i % MAX_LEVEL) + 1;
      const skills = randomSkills(level, rng);
      expect(pointsLeft(level, skills)).toBe(0);
      for (const ability of ABILITIES) expect(skills[ability]).toBeLessThanOrEqual(maxStage(ability));
      expect(new Set(skills.shots).size).toBe(skills.shots.length);
      if (level === MAX_LEVEL) seen.add(JSON.stringify(skills));
    }
    expect(seen.size).toBeGreaterThan(10);
  });
});

describe('球種の段階', () => {
  const withLob = (lob: number): Skills => ({ ...NEW_SKILLS, shotPoints: { lob } });

  it.each([
    [0, 0, 20],
    [19, 0, 1],
    [20, 1, 40],
    [119, 2, 1],
    [299, 4, 1],
    [300, 5, 0],
  ])('%iポイントで%i段階、次まで%iポイント', (points, stage, left) => {
    expect(shotStage('lob', withLob(points))).toBe(stage);
    expect(shotPointsLeft('lob', withLob(points))).toBe(left);
  });

  it('最大の段階で止まり、打っていない球種は変わらない', () => {
    expect(addShotPoints(withLob(290), { lob: 20, drop: 3 }).shotPoints).toEqual({ lob: 300, drop: 3 });
  });

  it('練習で覚えた球種はスキルポイントを使わず、振り直しても残る', () => {
    const skills = raiseSkill(2, withLob(20), 'speed');
    expect(isUnlocked('lob', skills)).toBe(true);
    expect(pointsLeft(2, skills)).toBe(1);
    expect(raiseSkill(2, skills, 'lob')).toBe(skills);
    expect(resetSkills(skills)).toEqual(withLob(20));
  });
});

describe('勝ったCPUの最高レベル', () => {
  it.each([
    [0, 6, true, 6],
    [6, 5, true, 6],
    [6, 9, false, 6],
  ])('Lv%iのときにLv%iと対戦して、勝ちが%sなら%i', (beaten, level, won, expected) => {
    expect(addBeaten(beaten, level, won)).toBe(expected);
  });

  it.each([0, 6, MAX_LEVEL])('保存した内容を読み戻せる: %i', (beaten) => {
    expect(parseBeaten(JSON.parse(JSON.stringify(beaten)))).toBe(beaten);
  });

  it.each([null, -1, MAX_LEVEL + 1, 6.5, '6', {}])('保存がないか、壊れていればnull: %j', (value) => {
    expect(parseBeaten(value)).toBeNull();
  });
});

describe('保存データの検証', () => {
  it('保存した内容を読み戻せる', () => {
    const progress = { level: 4, xp: 20, skills: raise(4, 'control', 'kickServe') };
    expect(parseProgress(JSON.parse(JSON.stringify(progress)))).toEqual(progress);
  });

  it('フラットがない頃の保存データは、レベルと振り分けを残して未習得になる', () => {
    const skills = { ...NEW_SKILLS, speed: 1, power: 2, control: 2, shots: ['lob', 'kickServe'] as const };
    const progress = parseProgress(JSON.parse(JSON.stringify({ level: 9, xp: 120, skills })))!;
    expect(progress).toEqual({ level: 9, xp: 120, skills });
    expect(isUnlocked('flat', progress.skills)).toBe(false);
    const learned = { ...progress, skills: raiseSkill(9, progress.skills, 'flat') };
    expect(isUnlocked('flat', learned.skills)).toBe(true);
    expect(pointsLeft(9, learned.skills)).toBe(8);
    // 球種は決まった順で読み戻し
    const loaded = parseProgress(JSON.parse(JSON.stringify(learned)))!;
    expect(loaded).toEqual({ ...learned, skills: { ...skills, shots: ['lob', 'flat', 'kickServe'] } });
  });

  it('フォアハンドとバックハンドがない頃の保存データは、振り分けを残して0段階になる', () => {
    const skills = { speed: 1, power: 2, stop: 0, control: 2, shots: ['lob'] };
    const progress = parseProgress({ level: 7, xp: 10, skills })!;
    expect(progress).toEqual({ level: 7, xp: 10, skills: { ...NEW_SKILLS, ...skills } });
    expect(pointsLeft(7, progress.skills)).toBe(6);
  });

  it('体力がない頃の保存データは、CPU戦も友だちとの対戦も、振り分けを残して0段階になる', () => {
    const { stamina: _, ...skills } = { ...NEW_SKILLS, speed: 2, forehand: 3, shots: ['lob'] };
    expect(parseProgress({ level: 7, xp: 10, skills })!.skills).toEqual({ ...skills, stamina: 0 });
    expect(parseFriendSkills(skills)).toEqual({ ...skills, stamina: 0 });
    expect(parseFriendSkills({ ...skills, stamina: null })).toBeNull();
  });

  it.each([
    [0, 0, 16],
    [1, 1, 15],
    [5, 1, 15],
  ])('ストップが%i段階の保存データは%iになり、残りは%iポイント', (stop, on, left) => {
    const skills = parseProgress({ level: 10, xp: 0, skills: { ...NEW_SKILLS, speed: 2, stop } })!.skills;
    expect(skills).toEqual({ ...NEW_SKILLS, speed: 2, stop: on });
    expect(pointsLeft(10, skills)).toBe(left);
  });

  it('スキルのない保存データは、レベルに見合うポイントが未使用になる', () => {
    const progress = parseProgress({ level: 6, xp: 20 })!;
    expect(progress).toEqual({ level: 6, xp: 20, skills: NEW_SKILLS });
    expect(pointsLeft(progress.level, progress.skills)).toBe(10);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['配列', []],
    ['項目の不足', { speed: 1, shots: [] }],
    ['負の段階', { ...NEW_SKILLS, speed: -1 }],
    ['最大を超える段階', { ...NEW_SKILLS, speed: 6 }],
    ['最大を超えるストップ', { ...NEW_SKILLS, stop: 6 }],
    ['整数でない段階', { ...NEW_SKILLS, power: 1.5 }],
    ['最大を超えるフォアハンド', { ...NEW_SKILLS, forehand: 6 }],
    ['nullのバックハンド', { ...NEW_SKILLS, backhand: null }],
    ['文字列の段階', { ...NEW_SKILLS, power: '1' }],
    ['ポイントの使いすぎ', { ...NEW_SKILLS, speed: 5, forehand: 5, backhand: 5, power: 4 }],
    ['配列でない球種', { ...NEW_SKILLS, shots: 'lob' }],
    ['知らない球種', { ...NEW_SKILLS, shots: ['smash'] }],
    ['最初から使える球種', { ...NEW_SKILLS, shots: ['topspin'] }],
    ['球種の重複', { ...NEW_SKILLS, shots: ['lob', 'lob'] }],
  ])('スキルが壊れていても、レベルは残して未振り分けに戻す: %s', (_, skills) => {
    expect(parseProgress({ level: 10, xp: 0, skills })).toEqual({ level: 10, xp: 0, skills: NEW_SKILLS });
  });

  it('球種のポイントは、壊れた値だけを除いて残す', () => {
    const shotPoints = { lob: 25, drop: 999, flat: -1, slice: '3', topspin: 1.5, smash: 4 };
    const skills = { ...NEW_SKILLS, speed: 9, shotPoints };
    expect(parseProgress({ level: 3, xp: 0, skills })?.skills).toEqual({
      ...NEW_SKILLS,
      shotPoints: { lob: 25, drop: 300 },
    });
    expect(parseProgress({ level: 3, xp: 0, skills: { ...NEW_SKILLS, shotPoints: 5 } })?.skills).toEqual(NEW_SKILLS);
  });

  it('壊れたレベルと経験値を受け付けない', () => {
    for (const bad of [null, 5, {}, { level: 11, xp: 0 }, { level: 2.5, xp: 0 }, { level: '3', xp: 0 },
      { level: 2, xp: xpToNext(2) }, { level: 2, xp: -1 }, { level: NaN, xp: 0 }]) {
      expect(parseProgress(bad)).toBeNull();
    }
  });
});

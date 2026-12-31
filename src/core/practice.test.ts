import { describe, expect, it } from 'vitest';
import { createCpu } from '../cpu/cpu';
import { depthOf } from './aim';
import type { PlayerInput } from './match';
import {
  BALLS,
  STAGES,
  createPractice,
  isCleared,
  stepPractice,
  type Judged,
  type Practice,
  type Stage,
} from './practice';
import { addPractice } from './progress';
import { seededRng, type Rng } from './rng';
import { SHOT_TYPES, type ShotType } from './shots';
import { NEW_SKILLS, isUnlocked, shotStage } from './skills';
import { SURFACES, type Surface } from './surface';

const PERFECT: Rng = () => 0;
// 成功率を調べるときの練習の回数
const ROUNDS = 20;
const IDLE: PlayerInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -9 }, shot: null };
const stageOf = (shot: ShotType): Stage => STAGES.find((stage) => stage.shot === shot)!;

// CPUの動きで球に追いつき、決まった球種と深さで打つ操作
function player(stage: Stage, shot = stage.shot, hold = 0.7, x = 0) {
  // 0.9ではフラット用の高い打点を不使用
  const cpu = createCpu(0, 7, () => (stage.shot === 'flat' ? 0 : 0.9));
  return ({ match }: Practice): PlayerInput => {
    const { move, shot: chosen } = cpu(match);
    const serving = match.phase.name === 'serve';
    const course = serving ? -Math.sign(match.players[0].position.x) * 2 : x;
    return { move, aim: { x: course, z: -depthOf(shot, hold) }, shot: serving || chosen ? shot : null };
  };
}

function run(stage: Stage, input: (practice: Practice) => PlayerInput, rng: Rng, surface: Surface = 'hard') {
  let practice = createPractice(stage, NEW_SKILLS, surface);
  const judged: Judged[] = [];
  for (let i = 0; i < 120 * 120 && practice.phase.name !== 'over'; i++) {
    practice = stepPractice(practice, input(practice), rng);
    if (practice.judged) judged.push(practice.judged);
  }
  expect(practice.phase.name).toBe('over');
  return { practice, judged };
}

describe('練習', () => {
  it('球種ごとに1つずつある', () => {
    expect(STAGES.map(({ shot }) => shot)).toEqual(SHOT_TYPES);
  });

  const everywhere = SURFACES.flatMap((surface) => SHOT_TYPES.map((shot) => [surface, shot] as const));
  it.each(everywhere)('%s の %s は、覚えていなくても狙いどおりに打てばすべて成功する', (surface, shot) => {
    const { practice, judged } = run(stageOf(shot), player(stageOf(shot), shot, 0.6), PERFECT, surface);
    expect(judged).toEqual(Array(BALLS).fill({ verdict: 'success', shot, points: 2 }));
    expect(practice.points).toEqual({ [shot]: BALLS * 2 });
    expect(isCleared(practice)).toBe(true);
  });

  it.each(SHOT_TYPES)('%s は、スキル0段階でもばらつきを含めて6割以上成功する', (shot) => {
    const rng = seededRng(1);
    const hits = Array.from({ length: ROUNDS }, () => run(stageOf(shot), player(stageOf(shot), shot, 0.5), rng))
      .flatMap(({ practice }) => practice.results)
      .filter((verdict) => verdict === 'success').length;
    expect(hits / (ROUNDS * BALLS)).toBeGreaterThan(0.6);
  });

  it('打たなければポイントは入らず、サーブは打つまで待つ', () => {
    const { practice } = run(stageOf('topspin'), () => IDLE, seededRng(1));
    expect(practice.results).toEqual(Array(BALLS).fill('missed'));
    expect(practice.points).toEqual({ topspin: 0 });
    let serve = createPractice(stageOf('flatServe'), NEW_SKILLS);
    for (let i = 0; i < 120 * 20; i++) serve = stepPractice(serve, IDLE, PERFECT);
    expect(serve.results).toEqual([]);
    expect(serve.match.phase).toEqual({ name: 'serve', windup: null });
  });

  it('体力は1球ごとに満タンに戻る', () => {
    const stage = stageOf('topspin');
    const input = player(stage);
    let practice = createPractice(stage, NEW_SKILLS);
    while (practice.phase.name !== 'result') practice = stepPractice(practice, input(practice), PERFECT);
    expect(practice.match.players[0].stamina).toBeLessThan(1);
    while (practice.phase.name === 'result') practice = stepPractice(practice, IDLE, PERFECT);
    expect(practice.match.players[0].stamina).toBe(1);
  });

  it('次の球が出る前に押した球種は取り消す', () => {
    const stage = stageOf('lob');
    const input = player(stage);
    let practice = createPractice(stage, NEW_SKILLS);
    while (practice.phase.name !== 'result') practice = stepPractice(practice, input(practice), PERFECT);
    practice = stepPractice(practice, { ...IDLE, shot: 'lob' }, PERFECT);
    expect(practice.match.players[0].reserved).toBe('lob');
    while (practice.phase.name === 'result') practice = stepPractice(practice, IDLE, PERFECT);
    expect(practice.match.players[0].reserved).toBeNull();
  });

  it('枠の外と違う球種は成功にならず、打った球種に1ポイント入る', () => {
    const topspin = stageOf('topspin');
    const shallow = (practice: Practice) => ({ ...player1(practice), aim: { x: 0, z: -5 } });
    const player1 = player(topspin);
    expect(run(topspin, shallow, PERFECT).judged[0]).toEqual({ verdict: 'offTarget', shot: 'topspin', points: 1 });
    const { practice, judged } = run(topspin, player(topspin, 'lob'), PERFECT);
    expect(judged[0]).toEqual({ verdict: 'otherShot', shot: 'lob', points: 1 });
    expect(practice.points).toEqual({ lob: BALLS });
    expect(isCleared(practice)).toBe(false);
  });

  it('ネットとアウトにはポイントが入らない', () => {
    const { judged } = run(stageOf('topspin'), player(stageOf('topspin'), 'topspin', 1, 4), seededRng(3));
    const missed = judged.filter(({ verdict }) => verdict === 'out' || verdict === 'net');
    expect(missed.length).toBeGreaterThan(0);
    expect(missed.every(({ points }) => points === 0)).toBe(true);
  });

  it('得点は動かず、サーブは1球ごとに左右を入れ替える', () => {
    let practice = createPractice(stageOf('kickServe'), NEW_SKILLS);
    const input = player(practice.stage);
    const sides: number[] = [];
    while (practice.phase.name !== 'over') {
      practice = stepPractice(practice, input(practice), PERFECT);
      expect(practice.match.score.games).toEqual([0, 0]);
      expect(practice.match.events.every(({ kind }) => kind === 'hit' || kind === 'bounce')).toBe(true);
      if (practice.judged) sides.push(Math.sign(practice.match.players[0].position.x));
    }
    expect(sides).toEqual(Array.from({ length: BALLS }, (_, i) => (i % 2 === 0 ? 1 : -1)));
  });
});

describe('練習の成長', () => {
  const start = { level: 1, xp: 0, skills: NEW_SKILLS };

  it('クリア2回でレベル2になり、球種の段階が上がって覚える', () => {
    const once = addPractice(start, true, { lob: 14, topspin: 1 });
    expect(once).toMatchObject({ gained: 30, progress: { level: 1, xp: 30 } });
    expect(isUnlocked('lob', once.progress.skills)).toBe(false);
    const { progress } = addPractice(once.progress, true, { lob: 14 });
    expect(progress).toMatchObject({ level: 2, xp: 10, skills: { shotPoints: { lob: 28, topspin: 1 } } });
    expect(shotStage('lob', progress.skills)).toBe(1);
    expect(isUnlocked('lob', progress.skills)).toBe(true);
  });

  it('クリアできなくても経験値が入り、最大レベルでは球種のポイントだけ増える', () => {
    expect(addPractice(start, false, {}).gained).toBe(10);
    const { gained, progress } = addPractice({ ...start, level: 10 }, true, { drop: 20 });
    expect(gained).toBe(0);
    expect(shotStage('drop', progress.skills)).toBe(1);
  });
});

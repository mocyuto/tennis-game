import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCpu } from '../cpu/cpu';
import { createMatch, step, type MatchState } from '../core/match';
import { seededRng } from '../core/rng';
import { bounceCue, hitCue, matchCues, type Cue } from './cues';
import { NORMAL, STEPS_PER_BAR, TENSE, parseMelody } from './song';
import { DEFAULT_SETTINGS, loadSettings, parseSettings, saveSettings } from './settings';

const level = (cue: Cue | undefined) => (cue && 'level' in cue ? cue.level : 0);
const pan = (cue: Cue | undefined) => (cue && 'pan' in cue ? cue.pan : 0);
const hit = (x: number, z: number, speed: number) =>
  hitCue('topspin', { x, y: 1, z }, { x: 0, y: 0, z: speed });

describe('音の強さと位置', () => {
  it('球速が速いほど強い', () => {
    expect(level(hit(0, 11, 40))).toBeGreaterThan(level(hit(0, 11, 20)));
  });

  it('球速が速いほど威力があり、遠さでは変わらない', () => {
    const power = (cue: Cue) => (cue.kind === 'hit' ? cue.power : 0);
    expect(power(hit(0, 11, 40))).toBeGreaterThan(power(hit(0, 11, 20)));
    expect(power(hit(0, -11, 30))).toBe(power(hit(0, 11, 30)));
    expect(power(hit(0, 11, 0))).toBeGreaterThan(0);
    expect(power(hit(0, 11, 90))).toBe(1);
  });

  it('遠い側は小さい', () => {
    expect(level(hit(0, -11, 30))).toBeLessThan(level(hit(0, 11, 30)) * 0.6);
  });

  it('左右の位置に応じて振り分ける', () => {
    expect(pan(hit(-3, 0, 30))).toBeLessThan(0);
    expect(pan(hit(3, 0, 30))).toBeGreaterThan(0);
    expect(Math.abs(pan(hit(50, 0, 30)))).toBeLessThanOrEqual(1);
  });

  it('転がる球の細かい接地は鳴らさない', () => {
    expect(bounceCue({ x: 0, y: 0, z: 0 }, 0.3)).toEqual([]);
    expect(bounceCue({ x: 0, y: 0, z: 0 }, 5)).toHaveLength(1);
  });
});

describe('試合の音', () => {
  it('1試合を通して、起きたことと音の数が一致する', () => {
    const rng = seededRng(4);
    const cpus = [createCpu(0, 10, rng), createCpu(1, 10, rng)] as const;
    let state: MatchState = createMatch([10, 10]);
    const expected = { hit: 0, net: 0, applause: 0 };
    const actual = { hit: 0, net: 0, applause: 0, bounce: 0, result: 0, click: 0 };
    let bounceEvents = 0;
    for (let i = 0; i < 120 * 60 * 60 && state.phase.name !== 'over'; i++) {
      const previous = state;
      state = step(state, [cpus[0](state), cpus[1](state)], rng);
      for (const cue of matchCues(previous, state)) actual[cue.kind]++;
      for (const { kind } of state.events) {
        if (kind === 'hit') expected.hit++;
        if (kind === 'point') expected.applause++;
        if (kind === 'bounce') bounceEvents++;
      }
      if (state.ball?.touchedNet && !previous.ball?.touchedNet) expected.net++;
    }
    expect(state.phase.name).toBe('over');
    expect(actual).toMatchObject(expected);
    expect(expected.net).toBeGreaterThan(0);
    // eventsに入らない、ポイント後に弾む球の分
    expect(actual.bounce).toBeGreaterThan(bounceEvents);
  });
});

describe('BGM', () => {
  it('どの小節の旋律も、ちょうど1小節の長さになる', () => {
    for (const { melody } of [...NORMAL.bars, ...TENSE.bars]) {
      const steps = melody.split(' ').reduce((sum, token) => sum + Number(token.split(':')[1]), 0);
      expect(steps, melody).toBe(STEPS_PER_BAR);
    }
  });

  it('音名を音の高さと位置に変える', () => {
    expect(parseMelody('A4:4 -:2 G#5:10')).toEqual([
      { step: 0, length: 4, pitch: 69 },
      { step: 6, length: 10, pitch: 80 },
    ]);
    expect(() => parseMelody('H4:4')).toThrow();
  });
});

describe('音の設定', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('壊れた値は初期値に置き換える', () => {
    for (const channel of ['x', 3, [], {}, { volume: 2, muted: 'yes' }, { volume: null }]) {
      expect(parseSettings(channel)).toEqual(DEFAULT_SETTINGS);
      expect(parseSettings({ bgm: channel, se: channel })).toEqual(DEFAULT_SETTINGS);
    }
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ bgm: { volume: 0, muted: true }, se: 'x' })).toEqual({
      bgm: { volume: 0, muted: true },
      se: DEFAULT_SETTINGS.se,
    });
  });

  it('分かれていない以前の値は、BGMとSEの両方に引き継ぐ', () => {
    const old = { volume: 0.2, muted: true };
    expect(parseSettings(old)).toEqual({ bgm: old, se: old });
  });

  it('保存した値を読み戻す', () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    });
    const settings = { bgm: { volume: 0.3, muted: true }, se: { volume: 0.9, muted: false } };
    saveSettings(settings);
    expect(loadSettings()).toEqual(settings);
    items.forEach((_, key) => items.set(key, '{壊れた値'));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('保存できない環境でも動く', () => {
    const fail = () => {
      throw new Error('使用不可');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

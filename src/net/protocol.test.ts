import { describe, expect, it } from 'vitest';
import type { MatchState } from '../core/match';
import { mirrorInput } from '../core/mirror';
import { seededRng } from '../core/rng';
import { FRIEND_LEVEL, NEW_SKILLS, evenSkills, randomSkills, type Skills } from '../core/skills';
import { createCpu } from '../cpu/cpu';
import { DEFAULT_LOOK } from '../render/look';
import { HostedMatch, createFriendMatch } from './hostedMatch';
import { fromSnapshot, parseClientMessage, parseServerMessage, toSnapshot } from './protocol';

const SKILLS: [Skills, Skills] = [evenSkills(FRIEND_LEVEL), randomSkills(FRIEND_LEVEL, seededRng(4))];
const INPUT = { move: { x: 0, z: -1 }, aim: { x: 2, z: -9 }, shot: 'topspin' };
const message = (input: unknown) => JSON.stringify({ kind: 'input', tick: 8, at: 1.5, input });

describe('端末から届くデータ', () => {
  it('操作を受け取り、余分な項目を捨てる', () => {
    expect(parseClientMessage(message({ ...INPUT, level: 10 }))).toEqual({
      kind: 'input',
      tick: 8,
      at: 1.5,
      input: INPUT,
    });
    expect(parseClientMessage(message({ ...INPUT, shot: null }))?.input.shot).toBeNull();
  });

  it('大きすぎる値を範囲内に収める', () => {
    const wild = { ...INPUT, move: { x: 99, z: -99 }, aim: { x: 1e300, z: 0 } };
    expect(parseClientMessage(message(wild))?.input).toMatchObject({ move: { x: 1, z: -1 }, aim: { x: 30, z: 0 } });
  });

  it.each([
    'こわれた文字列',
    'null',
    '[]',
    '{"kind":"other"}',
    message(null),
    message({ ...INPUT, move: undefined }),
    message({ ...INPUT, move: { x: '1', z: 0 } }),
    message({ ...INPUT, shot: 'constructor' }),
    message({ ...INPUT, shot: undefined }),
    JSON.stringify({ kind: 'input', input: INPUT }),
    JSON.stringify({ kind: 'input', tick: 1.5, at: 0, input: INPUT }),
    '{"kind":"input","tick":8,"at":0,"input":{"move":{"x":1e999,"z":0},"aim":{"x":0,"z":0},"shot":null}}',
    message({ ...INPUT, note: 'x'.repeat(1_000) }),
    new ArrayBuffer(8),
  ])('想定外のデータ %s を断る', (data) => {
    expect(parseClientMessage(data)).toBeNull();
  });
});

describe('サーバーから届くデータ', () => {
  const play = () => {
    const match = new HostedMatch(SKILLS, seededRng(1));
    const cpus = [createCpu(0, 5, seededRng(2)), createCpu(1, 5, seededRng(3))] as const;
    const states: MatchState[] = [];
    for (let now = 1; now < 120 * 60; now++) {
      match.receive(0, { tick: now, at: 0, input: cpus[0](match.state) }, now);
      match.receive(1, { tick: now, at: 0, input: mirrorInput(cpus[1](match.state)) }, now);
      states.push(...match.advance(now));
    }
    const over: MatchState = { ...match.state, phase: { name: 'over', winner: 1 } };
    return [...states, over];
  };

  it('試合の状態を、そのまま受け取る', () => {
    const kinds = new Set<string>();
    for (const state of play()) {
      const sent = { kind: 'state', gap: 1.5, state: toSnapshot(state) };
      const text = JSON.stringify(sent);
      expect(parseServerMessage(text)).toEqual(JSON.parse(text));
      expect(fromSnapshot(sent.state, SKILLS)).toEqual(state);
      for (const { kind } of [...state.events, { kind: state.phase.name }]) kinds.add(kind);
    }
    expect([...kinds].sort()).toEqual(['bounce', 'fault', 'hit', 'over', 'pause', 'point', 'rally', 'serve']);
  });

  it('打ち方は、決まった種類だけを受け取る', () => {
    const state = toSnapshot(createFriendMatch(SKILLS));
    const lastHit = (kind: string) => {
      const players = [{ ...state.players[0], lastHit: { time: 1, kind } }, state.players[1]];
      return parseServerMessage(JSON.stringify({ kind: 'state', gap: 0, state: { ...state, players } }));
    };
    for (const kind of ['stroke', 'volley', 'smash', 'serve']) {
      expect(lastHit(kind)).toMatchObject({ state: { players: [{ lastHit: { time: 1, kind } }, {}] } });
    }
    expect(lastHit('other')).toBeNull();
  });

  it('試合の形式を受け取る', () => {
    const state = toSnapshot(createFriendMatch(SKILLS, true));
    const start = parseServerMessage(JSON.stringify({ kind: 'start', look: DEFAULT_LOOK, skills: SKILLS, state }));
    expect(start).toMatchObject({ state: { score: { tiebreak: true } } });
  });

  it.each([
    ['clay', 'clay'],
    ['grass', 'grass'],
    ['<b>', 'hard'],
    [undefined, 'hard'],
  ])('コート %s は %s として受け取る', (surface, expected) => {
    const state = { ...toSnapshot(createFriendMatch(SKILLS)), surface };
    const start = parseServerMessage(JSON.stringify({ kind: 'start', look: DEFAULT_LOOK, skills: SKILLS, state }));
    expect(start).toMatchObject({ state: { surface: expected } });
  });

  it('相手の見た目は選べるものだけを、振り分けは2人分を受け取る', () => {
    const state = toSnapshot(new HostedMatch(SKILLS, seededRng(1)).state);
    const look = { ...DEFAULT_LOOK, clothes: 'tee', wear: 'red', hairColor: '<b>' };
    const skills = [evenSkills(FRIEND_LEVEL), { ...NEW_SKILLS, speed: 5 }];
    const start = parseServerMessage(JSON.stringify({ kind: 'start', look, skills, state }));
    expect(start).toMatchObject({ look: { ...DEFAULT_LOOK, clothes: 'tee', wear: 'red' }, skills });
  });

  it.each([
    '{"kind":"room","code":"<b>"}',
    '{"kind":"ready"}',
    '{"kind":"toString"}',
    '{"kind":"state","gap":0,"state":{}}',
    JSON.stringify({
      kind: 'start',
      look: DEFAULT_LOOK,
      skills: [NEW_SKILLS, { ...NEW_SKILLS, speed: 6 }],
      state: toSnapshot(createFriendMatch(SKILLS)),
    }),
  ])('想定外のデータ %s を断る', (data) => {
    expect(parseServerMessage(data)).toBeNull();
  });
});

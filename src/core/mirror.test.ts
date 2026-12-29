import { expect, it } from 'vitest';
import { createCpu } from '../cpu/cpu';
import { createMatch, step, type MatchState } from './match';
import { mirror, mirrorInput } from './mirror';
import { seededRng } from './rng';
import { randomSkills } from './skills';

// -0と0の区別と、計算の順序による誤差を除いた値
const rounded = (state: MatchState) =>
  JSON.parse(JSON.stringify(state, (_, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)));

it.each([false, true])('どちらから見ても、試合の進み方が同じ（タイブレークだけ: %s）', (tiebreak) => {
  let state = createMatch([6, 6], 0, [randomSkills(6, seededRng(1)), randomSkills(6, seededRng(2))], tiebreak);
  expect(mirror(mirror(state))).toEqual(state);
  const cpus = [createCpu(0, 6, seededRng(1)), createCpu(1, 6, seededRng(2))] as const;
  const kinds = new Set<string>();
  for (let i = 0; i < 120 * 60 * 30 && state.phase.name !== 'over'; i++) {
    const inputs = [cpus[0](state), cpus[1](state)] as const;
    const next = step(state, [...inputs], seededRng(i));
    const turned = step(mirror(state), [mirrorInput(inputs[1]), mirrorInput(inputs[0])], seededRng(i));
    if (next.events.length > 0 || i % 60 === 0) expect(rounded(turned)).toEqual(rounded(mirror(next)));
    next.events.forEach(({ kind }) => kinds.add(kind));
    state = next;
  }
  expect(state.phase.name).toBe('over');
  expect([...kinds].sort()).toEqual(['bounce', 'fault', 'hit', 'point']);
});

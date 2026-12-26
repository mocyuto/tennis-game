import { describe, expect, it } from 'vitest';
import { seededRng } from '../core/rng';
import { DEFAULT_LOOK, parseLook, randomLook, rivalLook } from './look';

describe('見た目の保存データ', () => {
  it('選べる組み合わせはそのまま読み込む', () => {
    const rng = seededRng(1);
    for (let i = 0; i < 50; i++) {
      const look = randomLook(rng);
      expect(parseLook(JSON.parse(JSON.stringify(look)))).toEqual(look);
    }
  });

  it.each([
    null,
    'short',
    [],
    {},
    { ...DEFAULT_LOOK, wear: undefined },
    { ...DEFAULT_LOOK, wear: 'pink' },
    { ...DEFAULT_LOOK, hairStyle: 'constructor' },
    { ...DEFAULT_LOOK, skin: 1 },
  ])('壊れたデータはnull: %j', (value) => {
    expect(parseLook(value)).toBeNull();
  });

  it('余分な項目は取り除く', () => {
    expect(parseLook({ ...DEFAULT_LOOK, extra: 1 })).toEqual(DEFAULT_LOOK);
  });
});

it('相手のウェアの色は自分と重ならない', () => {
  const rng = seededRng(2);
  for (let i = 0; i < 100; i++) expect(rivalLook(DEFAULT_LOOK, rng).wear).not.toBe(DEFAULT_LOOK.wear);
});

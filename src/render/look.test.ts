import { describe, expect, it } from 'vitest';
import { seededRng } from '../core/rng';
import { DEFAULT_LOOK, parseLook, randomLook, rivalLook, type Look, type LookPart } from './look';

describe('見た目の保存データ', () => {
  it('選べる組み合わせはそのまま読み込む', () => {
    const rng = seededRng(1);
    for (let i = 0; i < 50; i++) {
      const look = randomLook(rng);
      expect(parseLook(JSON.parse(JSON.stringify(look)))).toEqual(look);
    }
  });

  it.each([null, 'short', 1])('形が違うデータはnull: %j', (value) => {
    expect(parseLook(value)).toBeNull();
  });

  it.each([
    { wear: undefined },
    { wear: 'orange' },
    { hairStyle: 'constructor' },
    { skin: 1 },
  ])('選べない項目だけ初期値にする: %j', (broken) => {
    const own: Look = { ...DEFAULT_LOOK, model: 'girl', hairColor: 'red' };
    const fixed = { ...own };
    for (const part of Object.keys(broken) as LookPart[]) Object.assign(fixed, { [part]: DEFAULT_LOOK[part] });
    expect(parseLook({ ...own, ...broken })).toEqual(fixed);
  });

  it('余分な項目は取り除く', () => {
    expect(parseLook({ ...DEFAULT_LOOK, extra: 1 })).toEqual(DEFAULT_LOOK);
  });
});

it.each(['white', 'pink'] as const)('相手のウェアの上は自分と重ならない: %s', (wear) => {
  const rng = seededRng(2);
  for (let i = 0; i < 100; i++) {
    expect(['white', 'pink']).not.toContain(rivalLook({ ...DEFAULT_LOOK, wear }, rng).wear);
  }
});

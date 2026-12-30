import { describe, expect, it } from 'vitest';
import { seededRng } from '../core/rng';
import { MAX_LEVEL } from '../core/shots';
import {
  DEFAULT_LOOK,
  LOOK_PARTS,
  isOpen,
  newlyOpen,
  openLook,
  parseLook,
  randomLook,
  rivalLook,
  type Look,
  type LookPart,
} from './look';

describe('見た目の保存データ', () => {
  it('選べる組み合わせはそのまま読み込む', () => {
    const rng = seededRng(1);
    for (let i = 0; i < 50; i++) {
      const look = randomLook(rng, MAX_LEVEL);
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

  it('服装がない頃の保存データは、ほかの項目を残して襟付きシャツになる', () => {
    const { clothes: _, ...old } = { ...DEFAULT_LOOK, model: 'girl', wear: 'red' } satisfies Look;
    expect(parseLook(old)).toEqual({ ...old, clothes: 'polo' });
  });

  it('余分な項目は取り除く', () => {
    expect(parseLook({ ...DEFAULT_LOOK, extra: 1 })).toEqual(DEFAULT_LOOK);
  });
});

describe('服装の解放', () => {
  const { polo, tee, sleeveless } = LOOK_PARTS.clothes.choices;

  it.each([
    [0, [true, false, false]],
    [5, [true, false, false]],
    [6, [true, true, false]],
    [8, [true, true, false]],
    [9, [true, true, true]],
    [10, [true, true, true]],
  ])('Lv%iまでのCPUに勝ったとき、襟付きシャツ、Tシャツ、ノースリーブを選べるか: %j', (beaten, open) => {
    expect([polo, tee, sleeveless].map((choice) => isOpen(choice, beaten))).toEqual(open);
  });

  it.each([
    [0, 5, []],
    [0, 6, ['Tシャツ']],
    [6, 7, []],
    [8, 9, ['ノースリーブ']],
    [0, 9, ['Tシャツ', 'ノースリーブ']],
    [9, 9, []],
  ])('最高レベルがLv%iからLv%iになって選べるようになる服装: %j', (before, after, names) => {
    expect(newlyOpen(before, after)).toEqual(names);
  });

  it('保存した見た目に解放前の服装があれば、服装だけ襟付きシャツにする', () => {
    const own: Look = { ...DEFAULT_LOOK, model: 'girl', clothes: 'tee', wear: 'red' };
    expect(openLook(own, 5)).toEqual({ ...own, clothes: 'polo' });
    expect(openLook(own, 6)).toEqual(own);
  });

  it.each([
    [0, ['polo']],
    [6, ['polo', 'tee']],
    [9, ['polo', 'sleeveless', 'tee']],
  ])('おまかせと相手の服装は、解放済みのものだけ: Lv%i %j', (beaten, names) => {
    const rng = seededRng(3);
    const looks = Array.from({ length: 100 }, () => [
      randomLook(rng, beaten),
      rivalLook(DEFAULT_LOOK, rng, beaten),
    ]).flat();
    expect([...new Set(looks.map(({ clothes }) => clothes))].sort()).toEqual(names);
  });
});

it.each(['white', 'pink'] as const)('相手のウェアの上は自分と重ならない: %s', (wear) => {
  const rng = seededRng(2);
  for (let i = 0; i < 100; i++) {
    expect(['white', 'pink']).not.toContain(rivalLook({ ...DEFAULT_LOOK, wear }, rng, MAX_LEVEL).wear);
  }
});

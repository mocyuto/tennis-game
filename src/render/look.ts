import type { Rng } from '../core/rng';

// unlockは、選べるようになるCPUのレベル。そのレベル以上に勝つと解放
type Choice = { label: string; color?: string; unlock?: number };

const choices = <K extends string>(items: Record<K, Choice>) => items;

// キャラクターの組み合わせ。colorがあるものは色見本で選択
export const LOOK_PARTS = {
  model: {
    label: 'タイプ',
    choices: choices({
      boy: { label: '男の子' },
      girl: { label: '女の子' },
    }),
  },
  hairStyle: {
    label: '髪型',
    choices: choices({
      short: { label: 'ショート' },
      ponytail: { label: 'ポニーテール' },
    }),
  },
  hairColor: {
    label: '髪の色',
    choices: choices({
      navy: { label: '紺', color: '#303d78' },
      black: { label: '黒', color: '#2b2730' },
      brown: { label: '茶', color: '#8f4e3a' },
      blond: { label: '金', color: '#e6b754' },
      red: { label: '赤', color: '#b8432f' },
      silver: { label: '銀', color: '#b9c2cf' },
      blue: { label: '青', color: '#3c62a8' },
    }),
  },
  skin: {
    label: '肌の色',
    choices: choices({
      light: { label: '明るめ', color: '#ffdcc2' },
      medium: { label: '普通', color: '#f1bd95' },
      tan: { label: '小麦色', color: '#c98a5e' },
      dark: { label: '濃いめ', color: '#8a5638' },
    }),
  },
  clothes: {
    label: '服装',
    choices: choices({
      polo: { label: '襟付きシャツ' },
      tee: { label: 'Tシャツ', unlock: 6 },
      sleeveless: { label: 'ノースリーブ', unlock: 9 },
    }),
  },
  wear: {
    label: 'ウェアの色',
    choices: choices({
      white: { label: '白', color: '#f7f9fb' },
      red: { label: '赤', color: '#e2483d' },
      blue: { label: '青', color: '#2f7dd1' },
      green: { label: '緑', color: '#2fa36b' },
      yellow: { label: '黄', color: '#f6c445' },
      purple: { label: '紫', color: '#7e57c2' },
      pink: { label: 'ピンク', color: '#ff8fa9' },
    }),
  },
};

type Parts = typeof LOOK_PARTS;
export type LookPart = keyof Parts;
export type Look = { [K in LookPart]: keyof Parts[K]['choices'] };

export const LOOK_PART_NAMES = Object.keys(LOOK_PARTS) as LookPart[];

export const choicesOf = (part: LookPart): [string, Choice][] => Object.entries(LOOK_PARTS[part].choices);

// beatenは、勝ったことのあるCPUの最高レベル
export const isOpen = ({ unlock = 0 }: Choice, beaten: number): boolean => beaten >= unlock;

// 最高レベルが上がって、新しく選べるようになった項目の名前
export const newlyOpen = (before: number, after: number): string[] =>
  LOOK_PART_NAMES.flatMap(choicesOf)
    .filter(([, choice]) => !isOpen(choice, before) && isOpen(choice, after))
    .map(([, { label }]) => label);

export const DEFAULT_LOOK: Look = {
  model: 'boy',
  hairStyle: 'short',
  hairColor: 'navy',
  skin: 'light',
  clothes: 'polo',
  wear: 'white',
};

// 保存データの検証。選べない項目は初期値にし、形が違えばnull
export function parseLook(value: unknown): Look | null {
  if (typeof value !== 'object' || value === null) return null;
  const source = value as Record<string, unknown>;
  const look: Record<string, string> = {};
  for (const part of LOOK_PART_NAMES) {
    const choice = source[part];
    const valid = typeof choice === 'string' && Object.hasOwn(LOOK_PARTS[part].choices, choice);
    look[part] = valid ? choice : DEFAULT_LOOK[part];
  }
  return look as Look;
}

// 解放前の項目を初期値に戻した見た目
export function openLook(look: Look, beaten: number): Look {
  const closed = LOOK_PART_NAMES.filter((part) =>
    choicesOf(part).some(([name, choice]) => name === look[part] && !isOpen(choice, beaten)),
  );
  return { ...look, ...Object.fromEntries(closed.map((part) => [part, DEFAULT_LOOK[part]])) };
}

// 解放済みの項目だけの組み合わせ
export function randomLook(rng: Rng, beaten: number): Look {
  const look: Record<string, string> = {};
  for (const part of LOOK_PART_NAMES) {
    const open = choicesOf(part).filter(([, choice]) => isOpen(choice, beaten));
    look[part] = open[Math.floor(rng() * open.length)]![0];
  }
  return look as Look;
}

// ピンクのウェアの上は白
const shirtOf = ({ wear }: Look) => (wear === 'pink' ? 'white' : wear);

// ウェアの上の色が相手と重ならない見た目
export function rivalLook(own: Look, rng: Rng, beaten: number): Look {
  for (;;) {
    const look = randomLook(rng, beaten);
    if (shirtOf(look) !== shirtOf(own)) return look;
  }
}

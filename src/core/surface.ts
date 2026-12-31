export const SURFACES = ['hard', 'clay', 'grass'] as const;
export type Surface = (typeof SURFACES)[number];

// 球種ごとのバウンドの係数に掛ける、上方向と前方向の倍率
export const SURFACE_BOUNCE: Record<Surface, { vertical: number; forward: number }> = {
  hard: { vertical: 1, forward: 1 },
  clay: { vertical: 1.07, forward: 0.85 },
  grass: { vertical: 0.92, forward: 1.1 },
};

// 選べない値はハードコート
export const parseSurface = (value: unknown): Surface => SURFACES.find((surface) => surface === value) ?? 'hard';

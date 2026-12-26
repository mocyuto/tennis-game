export type ShotType =
  | 'topspin'
  | 'slice'
  | 'lob'
  | 'drop'
  | 'flatServe'
  | 'sliceServe'
  | 'kickServe';

// 全レベル共通の値、または (Lv1, Lv10) の値
type ByLevel = number | readonly [number, number];

export type ShotSpec = {
  serve: boolean;
  // 初速固定 (Lv1, Lv10 の km/h) または打ち出し角度固定 (度)
  launch: { speedKmh: readonly [number, number] } | { angleDeg: number };
  // 回転数 (rpm)。topは正で順回転、sideは正で打者から見て左へ曲がる向き
  topRpm: number;
  sideRpm: number;
  bounce: {
    vertical: ByLevel;
    forward: ByLevel;
    // 横への跳ね (m/s)。正で打者から見て右
    sideways: number;
  };
  // 打つ瞬間のばらつき (標準偏差)
  error: { turnDeg: number; angleDeg: number; speed: number };
  // 全速で走りながら打ったときの影響。ばらつきの増え方と初速低下の割合
  moving: { error: number; slowdown: number };
  unlockLevel: number;
};

export const SHOTS: Record<ShotType, ShotSpec> = {
  topspin: {
    serve: false,
    launch: { speedKmh: [72, 120] },
    topRpm: 2800,
    sideRpm: 0,
    bounce: { vertical: 0.82, forward: 0.8, sideways: 0 },
    error: { turnDeg: 1.1, angleDeg: 0.85, speed: 0.02 },
    moving: { error: 1.6, slowdown: 0.2 },
    unlockLevel: 1,
  },
  slice: {
    serve: false,
    launch: { speedKmh: [65, 88] },
    topRpm: -1800,
    sideRpm: 0,
    bounce: { vertical: [0.75, 0.6], forward: [0.5, 0.75], sideways: 0 },
    error: { turnDeg: 1.0, angleDeg: 0.8, speed: 0.02 },
    moving: { error: 0.6, slowdown: 0.1 },
    unlockLevel: 1,
  },
  lob: {
    serve: false,
    launch: { angleDeg: 48 },
    topRpm: 1200,
    sideRpm: 0,
    bounce: { vertical: 0.75, forward: 0.65, sideways: 0 },
    error: { turnDeg: 1.2, angleDeg: 1.0, speed: 0.022 },
    moving: { error: 1.2, slowdown: 0 },
    unlockLevel: 2,
  },
  drop: {
    serve: false,
    launch: { angleDeg: 22 },
    topRpm: -2200,
    sideRpm: 0,
    bounce: { vertical: 0.45, forward: 0.35, sideways: 0 },
    error: { turnDeg: 1.0, angleDeg: 1.2, speed: 0.022 },
    moving: { error: 1.6, slowdown: 0 },
    unlockLevel: 5,
  },
  flatServe: {
    serve: true,
    launch: { speedKmh: [85, 185] },
    topRpm: 600,
    sideRpm: 0,
    bounce: { vertical: 0.72, forward: 0.72, sideways: 0 },
    error: { turnDeg: 0.75, angleDeg: 0.62, speed: 0.012 },
    moving: { error: 0, slowdown: 0 },
    unlockLevel: 1,
  },
  sliceServe: {
    serve: true,
    launch: { speedKmh: [78, 165] },
    topRpm: 600,
    sideRpm: 2200,
    bounce: { vertical: 0.55, forward: 0.68, sideways: -1.5 },
    error: { turnDeg: 0.75, angleDeg: 0.52, speed: 0.012 },
    moving: { error: 0, slowdown: 0 },
    unlockLevel: 3,
  },
  kickServe: {
    serve: true,
    launch: { speedKmh: [72, 140] },
    topRpm: 3000,
    sideRpm: 900,
    bounce: { vertical: 0.84, forward: 0.72, sideways: 2.5 },
    error: { turnDeg: 0.75, angleDeg: 0.55, speed: 0.012 },
    moving: { error: 0, slowdown: 0 },
    unlockLevel: 7,
  },
};

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

export function valueAtLevel(value: ByLevel, level: number): number {
  if (typeof value === 'number') return value;
  const [first, last] = value;
  return first + ((last - first) * (level - MIN_LEVEL)) / (MAX_LEVEL - MIN_LEVEL);
}

export const SHOT_TYPES = Object.keys(SHOTS) as ShotType[];

export const isUnlocked = (type: ShotType, level: number): boolean =>
  level >= SHOTS[type].unlockLevel;

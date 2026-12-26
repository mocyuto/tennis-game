import type { ShotType } from '../core/shots';

export const SHOT_LABELS: Record<ShotType, string> = {
  topspin: 'トップスピン',
  slice: 'スライス',
  lob: 'ロブ',
  drop: 'ドロップ',
  flatServe: 'フラットサーブ',
  sliceServe: 'スライスサーブ',
  kickServe: 'キックサーブ',
};

export const STROKES: ShotType[] = ['topspin', 'slice', 'lob', 'drop'];
export const SERVES: ShotType[] = ['flatServe', 'sliceServe', 'kickServe'];
export const SLOT_KEYS = ['左クリック / 1', '右クリック / 2', 'Shift+左 / 3', 'Shift+右 / 4'];

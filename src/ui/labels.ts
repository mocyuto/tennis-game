import type { ShotType } from '../core/shots';
import type { Surface } from '../core/surface';

export const SHOT_LABELS: Record<ShotType, string> = {
  topspin: 'トップスピン',
  slice: 'スライス',
  lob: 'ロブ',
  drop: 'ドロップ',
  flat: 'フラット',
  flatServe: 'フラットサーブ',
  sliceServe: 'スライスサーブ',
  kickServe: 'キックサーブ',
};

export const STROKES: ShotType[] = ['topspin', 'slice', 'lob', 'drop', 'flat'];
export const SERVES: ShotType[] = ['flatServe', 'sliceServe', 'kickServe'];

// 練習の内容とコツ
export const STAGE_TIPS: Record<ShotType, { goal: string; tip: string }> = {
  topspin: { goal: '奥の枠に入れる', tip: '長く押すと深くなる' },
  slice: { goal: '左右に振られた球を返す', tip: '走りながらでもミスしにくい' },
  lob: { goal: '前に出た相手の後ろへ落とす', tip: '長く押して奥へ上げる' },
  drop: { goal: 'ネットの近くに落とす', tip: '短く押すと浅くなる' },
  flat: { goal: '高く弾んだ球を打ち込む', tip: '低い球やボレーではトップスピンになる' },
  flatServe: { goal: '対角の枠に速い球を入れる', tip: '短く押すとアウトになりにくい' },
  sliceServe: { goal: '対角の枠に曲げて入れる', tip: '曲がった方向へ低く逃げる' },
  kickServe: { goal: '対角の枠に高く弾ませる', tip: '入りやすく、曲がりと逆へ跳ねる' },
};

export const SURFACE_LABELS: Record<Surface, { name: string; effect: string }> = {
  hard: { name: 'ハード', effect: '標準の弾み方' },
  clay: { name: 'クレー', effect: '遅く、高く弾む' },
  grass: { name: 'グラス', effect: '速く、低く弾む' },
};

export const SLOT_KEYS = ['左クリック / 1', '右クリック / 2', 'Shift+左 / 3', 'Shift+右 / 4', 'スペース / 5'];

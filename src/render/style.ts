import { TIRED_BELOW } from '../core/player';
import type { ShotType } from '../core/shots';

export const SHOT_COLORS: Record<ShotType, string> = {
  topspin: '#FF8A3D',
  slice: '#4FC3F7',
  lob: '#FFE45C',
  drop: '#E58BFF',
  flat: '#FF5252',
  flatServe: '#FF5252',
  sliceServe: '#4FC3F7',
  kickServe: '#7CE577',
};

// 体力の残りの色。疲れ始めるとオレンジ、残りわずかで赤
export const staminaColor = (stamina: number): string =>
  stamina > TIRED_BELOW ? '#7ce577' : stamina > 0.2 ? '#ff8a3d' : '#ff5252';

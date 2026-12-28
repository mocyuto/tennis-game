import type * as THREE from 'three';

// 表情のコマの並び。絵を描く tools/models/drawing.py と同じ順
const FACES = ['normal', 'blink', 'happy', 'effort', 'sad'] as const;
export type Face = (typeof FACES)[number];
const COLUMNS = 3;
const ROWS = 2;

// 画像の中で表示するコマへずらす
export function showFace(texture: THREE.Texture, face: Face): void {
  const index = FACES.indexOf(face);
  texture.offset.set((index % COLUMNS) / COLUMNS, Math.floor(index / COLUMNS) / ROWS);
}

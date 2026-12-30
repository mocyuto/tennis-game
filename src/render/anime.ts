import { MToonMaterial, type VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';

type Tone = {
  // 影の境目のはっきりさ (0〜1) と、影の範囲。負で広い
  edge: number;
  shift: number;
  // 影の部分に掛ける色
  shade: string;
  // 輪郭線の太さ (m)
  line: number;
  // 日なたの明るさ
  lit?: number;
};

const CLOTH: Tone = { edge: 0.93, shift: -0.12, shade: '#a9b4e2', line: 0.0016 };
const BODY: Tone = { edge: 0.94, shift: -0.08, shade: '#e8a58c', line: 0.0014, lit: 1.1 };
const HAIR: Tone = { edge: 0.95, shift: -0.1, shade: '#8f8cc0', line: 0.0011 };
// 顔に載せる絵。影も輪郭線もなし
const DRAWING: Tone = { edge: 1, shift: 1, shade: '#ffffff', line: 0 };
const TONES: Record<string, Tone> = {
  Top: CLOTH,
  TopPlain: CLOTH,
  Bottom: CLOTH,
  Shoes: CLOTH,
  Socks: CLOTH,
  Skin: BODY,
  // 口元まで影が広がらないよう、体より狭い影
  FaceSkin: { ...BODY, shift: 0.1 },
  FaceInk: DRAWING,
  FaceBrow: DRAWING,
  HairShort: HAIR,
  HairPony: HAIR,
};
const LINE_COLOR = '#3a1a2c';

// 影の境目と輪郭線をはっきりさせる
export function toAnime(vrm: VRM): void {
  vrm.scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    for (const material of [child.material].flat()) {
      const tone = TONES[material.name.split(' ')[0]!];
      if (!tone || !(material instanceof MToonMaterial)) continue;
      material.shadingToonyFactor = tone.edge;
      material.shadingShiftFactor = tone.shift;
      material.shadeColorFactor.set(tone.shade);
      material.color.setScalar(tone.lit ?? 1);
      // 布や肌に斑に出る光沢の打ち消し
      material.matcapFactor.set(0);
      if (tone.line === 0) {
        // 肌の面に埋もれるのを防止
        material.polygonOffset = true;
        material.polygonOffsetFactor = -1;
        material.polygonOffsetUnits = -4;
        continue;
      }
      material.outlineWidthMode = 'worldCoordinates';
      material.outlineWidthFactor = tone.line;
      material.outlineColorFactor.set(LINE_COLOR);
      material.outlineLightingMixFactor = 0;
    }
  });
}

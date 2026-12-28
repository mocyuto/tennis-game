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
};

const CLOTH: Tone = { edge: 0.93, shift: -0.12, shade: '#a9b4e2', line: 0.0016 };
const BODY: Tone = { edge: 0.94, shift: -0.08, shade: '#f2b9ac', line: 0.0014 };
const HAIR: Tone = { edge: 0.9, shift: -0.15, shade: '#a5a3d8', line: 0.0014 };
const TONES: Record<string, Tone> = {
  Top: CLOTH,
  Bottom: CLOTH,
  Shoes: CLOTH,
  Socks: CLOTH,
  Skin: BODY,
  // 顔は鼻や頬に影の角が出ないよう、日なたを広く
  FaceSkin: { ...BODY, edge: 0.9, shift: 0.25 },
  HairShort: HAIR,
  HairPony: HAIR,
};
const LINE_COLOR = '#3a1a2c';

// 目を大きくする割合と、周りへなじませる範囲 (m)
const EYE_SCALE = new THREE.Vector2(0.07, 0.17);
const EYE_INNER = 0.022;
const EYE_OUTER = 0.05;

// 影の境目と輪郭線をはっきりさせ、目を少し大きくする
export function toAnime(vrm: VRM): void {
  const meshes: THREE.Mesh[] = [];
  vrm.scene.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child);
  });
  for (const mesh of meshes) {
    for (const material of [mesh.material].flat()) {
      const tone = TONES[material.name.split(' ')[0]!];
      if (!tone || !(material instanceof MToonMaterial)) continue;
      material.shadingToonyFactor = tone.edge;
      material.shadingShiftFactor = tone.shift;
      material.shadeColorFactor.set(tone.shade);
      // 布や肌に斑に出る光沢の打ち消し
      material.matcapFactor.set(0);
      material.outlineWidthMode = 'worldCoordinates';
      material.outlineWidthFactor = tone.line;
      material.outlineColorFactor.set(LINE_COLOR);
      material.outlineLightingMixFactor = 0;
    }
    addOutline(vrm, mesh);
  }
  widenEyes(meshes);
}

// 髪は元のモデルに輪郭線がないため追加
function addOutline(vrm: VRM, mesh: THREE.Mesh): void {
  const surface = mesh.material;
  if (Array.isArray(surface) || !(surface instanceof MToonMaterial) || surface.outlineWidthMode === 'none') return;
  const outline = surface.clone();
  outline.name += ' (Outline)';
  outline.isOutline = true;
  outline.side = THREE.BackSide;
  mesh.material = [surface, outline];
  vrm.materials?.push(outline);
  const { index, attributes } = mesh.geometry;
  const count = (index ?? attributes.position!).count;
  mesh.geometry.addGroup(0, count, 0);
  mesh.geometry.addGroup(0, count, 1);
}

function widenEyes(meshes: THREE.Mesh[]): void {
  const iris = meshes.find((mesh) => nameOf(mesh) === 'EyeIris');
  if (!iris) return;
  const eyes = [-1, 1].map((side) => {
    const box = new THREE.Box3();
    const at = new THREE.Vector3();
    const { index, attributes } = iris.geometry;
    for (let i = 0; i < index!.count; i++) {
      at.fromBufferAttribute(attributes.position!, index!.getX(i));
      if (at.x * side > 0) box.expandByPoint(at);
    }
    return box.getCenter(new THREE.Vector3());
  });
  // 顔の部品は頂点を共有
  const faces = new Set(meshes.filter(({ parent }) => parent === iris.parent).map(({ geometry }) => geometry));
  const done = new Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  for (const { attributes, morphAttributes } of faces) {
    const positions = attributes.position!;
    if (done.has(positions)) continue;
    done.add(positions);
    const moves = morphAttributes.position ?? [];
    for (let i = 0; i < positions.count; i++) {
      const [x, y] = [positions.getX(i), positions.getY(i)];
      const eye = eyes[x < 0 ? 0 : 1]!;
      const amount = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - eye.x, y - eye.y), EYE_INNER, EYE_OUTER);
      if (amount === 0) continue;
      const [wide, tall] = [EYE_SCALE.x * amount, EYE_SCALE.y * amount];
      positions.setXY(i, x + (x - eye.x) * wide, y + (y - eye.y) * tall);
      for (const move of moves) move.setXY(i, move.getX(i) * (1 + wide), move.getY(i) * (1 + tall));
    }
    positions.needsUpdate = true;
  }
}

const nameOf = ({ material }: THREE.Mesh): string => [material].flat()[0]!.name;

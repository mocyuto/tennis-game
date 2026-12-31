import { MToonMaterial, VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toAnime } from './anime';
import { placeOf } from './bones';
import { Bust } from './bust';
import { showFace, type Face } from './face';
import { LOOK_PARTS, type Look } from './look';
import { PaintedTexture, cloth, skin } from './paint';
import { createRacket } from './racket';
import { toon } from './shapes';
import { Skirt } from './skirt';

const HEAD_SCALE = 0.92;
// 首が襟に隠れないよう、頭を上げる量 (m)
const NECK_LENGTH = 0.03;

export type Kind = Look['model'];

type PaintableMaterial = THREE.Material & { map?: THREE.Texture; shadeMultiplyTexture?: THREE.Texture };
type Brush = Parameters<PaintedTexture['paint']>[0];

const MODEL_URLS: Record<Kind, string> = {
  boy: new URL('./models/boy.vrm', import.meta.url).href,
  girl: new URL('./models/girl.vrm', import.meta.url).href,
};

// ウェアの色ごとの上、差し色、下
const WEAR: Record<Look['wear'], { top: string; accent: string; bottom: string }> = {
  white: { top: '#ffffff', accent: '#2467c9', bottom: '#1f2f55' },
  red: { top: '#d93c38', accent: '#ffffff', bottom: '#2a2d38' },
  blue: { top: '#2f7dd1', accent: '#ffffff', bottom: '#f2f5fa' },
  green: { top: '#2fa36b', accent: '#ffffff', bottom: '#1f4a3a' },
  yellow: { top: '#f6c445', accent: '#3a3f4b', bottom: '#3a3f4b' },
  purple: { top: '#7e57c2', accent: '#ffffff', bottom: '#33275a' },
  pink: { top: '#ffffff', accent: '#ff6f91', bottom: '#ff8fa9' },
};

// 服装ごとの形の名前
export const CLOTHES: Record<Look['clothes'], string> = {
  polo: 'WearPolo',
  tee: 'WearTee',
  sleeveless: 'WearSleeveless',
};

// 元の肌に掛ける色
const SKIN_TONES: Record<Look['skin'], [number, number, number]> = {
  light: [1, 1, 1],
  medium: [0.95, 0.87, 0.79],
  tan: [0.82, 0.67, 0.54],
  dark: [0.6, 0.45, 0.36],
};

// 選んだ色で塗る材質
export const PARTS = ['Top', 'TopPlain', 'Bottom', 'Shoes', 'Socks', 'Skin', 'FaceSkin', 'FaceBrow', 'HairShort', 'HairPony'] as const;
type Part = (typeof PARTS)[number];

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));

const files = new Map<Kind, Promise<ArrayBuffer>>();

function fetchModel(kind: Kind): Promise<ArrayBuffer> {
  const known = files.get(kind);
  if (known) return known;
  const file = fetch(MODEL_URLS[kind]).then((response) => {
    if (!response.ok) throw new Error(`${response.status} ${response.url}`);
    return response.arrayBuffer();
  });
  files.set(kind, file);
  // 次に使うときの再取得
  file.catch(() => files.delete(kind));
  return file;
}

// 腕の断面に沿う楕円の輪。forearmは肘から手首
function wristband(material: THREE.Material, forearm: THREE.Vector3): THREE.Group {
  // 寸法は前腕の長さに対する割合。edgeの1つ目だけは、楕円の半径に対する割合
  // 両端は丸めて、肌の内側まで
  const edge = [[0.6, -0.06], [0.96, -0.06], [1, -0.05], [1, 0.05], [0.96, 0.06], [0.6, 0.06]] as const; // prettier-ignore
  const band = new THREE.Mesh(new THREE.LatheGeometry(edge.map(([x, y]) => new THREE.Vector2(x, y)), 40), material);
  band.scale.set(0.081, 1, 0.119);
  // 関節を結ぶ線に対する、腕の太さの中心のずれと傾き
  band.position.set(-0.006, 0, 0.004);
  band.rotation.y = -0.08;
  const wrist = new THREE.Group();
  wrist.position.copy(forearm).multiplyScalar(0.88);
  wrist.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), forearm.clone().normalize());
  wrist.scale.setScalar(forearm.length());
  wrist.add(band);
  return wrist;
}

// 読み込んだ1人分のモデル
export class Model {
  // 腰の関節の元の位置
  readonly hips: THREE.Vector3;
  // 立ったときの、足首とつま先の高さ
  readonly footHeight: { Foot: number; Toes: number };
  private readonly painted = new Map<Part, PaintedTexture>();
  // 表情を描いた画像
  private readonly drawings = new Set<THREE.Texture>();
  private readonly hairLines: MToonMaterial[] = [];
  private readonly hairTie: THREE.Mesh;
  private readonly skirt: Skirt;
  readonly bust: Bust;

  constructor(
    readonly kind: Kind,
    readonly vrm: VRM,
    private readonly accents: THREE.MeshToonMaterial,
    // 握る位置が原点
    readonly racket: THREE.Group,
  ) {
    this.hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.01, 10, 32), accents);
    toAnime(vrm);
    vrm.scene.traverse((child) => {
      child.frustumCulled = false;
      if (child instanceof THREE.Mesh) for (const m of [child.material].flat()) this.preparePaint(m);
    });
    const skull = vrm.humanoid.getRawBoneNode('head')!;
    skull.scale.setScalar(HEAD_SCALE);
    skull.position.y += NECK_LENGTH;
    this.bone('head').position.y += NECK_LENGTH;
    this.hips = this.bone('hips').position.clone();
    this.footHeight = { Foot: placeOf(this.bone('rightFoot')).y, Toes: placeOf(this.bone('rightToes')).y };
    this.skirt = new Skirt(vrm);
    this.bust = new Bust(vrm);
    this.bone('rightHand').add(racket);
    this.bone('rightLowerArm').add(wristband(accents, this.bone('rightHand').position));
    const head = new THREE.Group();
    head.scale.setScalar(HEAD_SCALE);
    // 房の根元の骨に、房の向きで通す輪
    const [knot, next] = ['HairTail0', 'HairTail1'].map((name) => vrm.scene.getObjectByName(name)!.position);
    this.hairTie.position.copy(knot!);
    this.hairTie.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), next!.clone().normalize());
    this.hairTie.scale.z = 1.5;
    head.add(this.hairTie);
    this.bone('head').add(head);
  }

  bone(name: VRMHumanBoneName): THREE.Object3D {
    return this.vrm.humanoid.getNormalizedBoneNode(name)!;
  }

  showFace(face: Face): void {
    for (const texture of this.drawings) showFace(texture, face);
  }

  // 姿勢を写し、髪と服を揺らす
  update(seconds: number): void {
    this.skirt.update(seconds);
    this.bust.update();
    this.vrm.update(seconds);
  }

  private preparePaint(material: PaintableMaterial): void {
    // 輪郭線の材質は名前の後ろに印が付く
    const name = material.name.split(' ')[0]!;
    const part = PARTS.find((painted) => painted === name);
    if (name.startsWith('Hair') && material instanceof MToonMaterial && material.isOutline) this.hairLines.push(material);
    if (name === 'FaceInk' && material.map) {
      material.shadeMultiplyTexture = material.map;
      this.drawings.add(material.map);
    }
    if (!part || !material.map) return;
    let painted = this.painted.get(part);
    if (!painted) this.painted.set(part, (painted = new PaintedTexture(material.map)));
    material.map = painted.texture;
    material.shadeMultiplyTexture = painted.texture;
    if (part === 'FaceBrow') this.drawings.add(painted.texture);
  }

  paint(look: Look): void {
    const { top, accent, bottom } = WEAR[look.wear];
    const hair = LOOK_PARTS.hairColor.choices[look.hairColor].color!;
    const body = skin(SKIN_TONES[look.skin], bottom);
    const brushes: Record<Part, Brush> = {
      Top: cloth(top, accent),
      TopPlain: cloth(top, accent),
      Bottom: cloth(bottom, accent),
      Shoes: cloth('#ffffff', accent),
      Socks: cloth('#ffffff', accent),
      HairShort: cloth(hair),
      HairPony: cloth(hair),
      FaceBrow: cloth(hair),
      Skin: body,
      FaceSkin: body,
    };
    for (const [part, painted] of this.painted) painted.paint(brushes[part]);
    // 髪の輪郭線は、髪の色を暗くした色
    for (const line of this.hairLines) line.outlineColorFactor.set(hair).multiplyScalar(0.12);
    this.accents.color.set(accent);
    const show = (name: string, visible: boolean) => (this.vrm.scene.getObjectByName(name)!.visible = visible);
    show('HairShort', look.hairStyle === 'short');
    show('HairPony', look.hairStyle === 'ponytail');
    for (const [clothes, name] of Object.entries(CLOTHES)) show(name, look.clothes === clothes);
    this.hairTie.visible = look.hairStyle === 'ponytail';
  }

  dispose(): void {
    this.vrm.scene.removeFromParent();
    VRMUtils.deepDispose(this.vrm.scene);
  }
}

export async function loadModel(kind: Kind): Promise<Model> {
  const accents = toon('#ffffff');
  const [file, racket] = await Promise.all([fetchModel(kind), createRacket(accents)]);
  const gltf = await loader.parseAsync(file, '');
  return new Model(kind, gltf.userData.vrm as VRM, accents, racket);
}

// 相手がどちらでもすぐ出せるよう、先に取得
export function prefetchModels(): void {
  for (const kind of Object.keys(MODEL_URLS) as Kind[]) fetchModel(kind).catch(() => {});
}

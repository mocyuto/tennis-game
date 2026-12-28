import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toAnime } from './anime';
import { Headwear } from './headwear';
import { LOOK_PARTS, type Look } from './look';
import { PaintedTexture, cloth, skin } from './paint';
import { createRacket } from './racket';
import { toon, tube } from './shapes';
import { Skirt } from './skirt';

const HEAD_SCALE = 1.12;
// 頭の骨から見た、ポニーテールの結び目
const KNOT = new THREE.Vector3(0, 0.197, 0.109);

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

// 元の肌に掛ける色
const SKIN_TONES: Record<Look['skin'], [number, number, number]> = {
  light: [1, 1, 1],
  medium: [0.95, 0.87, 0.79],
  tan: [0.82, 0.67, 0.54],
  dark: [0.6, 0.45, 0.36],
};

// 選んだ色で塗る材質
const PARTS = ['Top', 'Bottom', 'Shoes', 'Socks', 'Skin', 'FaceSkin', 'FaceBrow', 'HairShort', 'HairPony'] as const;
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

// 読み込んだ1人分のモデル
export class Model {
  // 腰の関節の元の位置
  readonly hips: THREE.Vector3;
  private readonly painted = new Map<Part, PaintedTexture>();
  private readonly headwear: Headwear;
  private readonly hairTie: THREE.Mesh;
  private readonly skirt: Skirt;

  constructor(
    readonly kind: Kind,
    readonly vrm: VRM,
    private readonly accents: THREE.MeshToonMaterial,
    // 握る位置が原点
    readonly racket: THREE.Group,
  ) {
    this.headwear = new Headwear(accents);
    this.hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0115, 10, 24), accents);
    toAnime(vrm);
    vrm.scene.traverse((child) => {
      child.frustumCulled = false;
      if (child instanceof THREE.Mesh) for (const m of [child.material].flat()) this.preparePaint(m);
    });
    vrm.humanoid.getRawBoneNode('head')!.scale.setScalar(HEAD_SCALE);
    this.hips = this.bone('hips').position.clone();
    this.skirt = new Skirt(vrm);
    this.bone('rightHand').add(racket);
    const band = tube(this.accents, 0.031, 0.033, 0.055, 0.0275);
    const wrist = new THREE.Group();
    wrist.rotation.z = Math.PI / 2;
    wrist.position.x = this.bone('rightHand').position.x * 0.86;
    wrist.add(band);
    this.bone('rightLowerArm').add(wrist);
    const head = new THREE.Group();
    head.scale.setScalar(HEAD_SCALE);
    this.hairTie.position.copy(KNOT);
    this.hairTie.rotation.x = -0.5;
    head.add(this.headwear.object, this.hairTie);
    this.bone('head').add(head);
  }

  bone(name: VRMHumanBoneName): THREE.Object3D {
    return this.vrm.humanoid.getNormalizedBoneNode(name)!;
  }

  // 姿勢を写し、髪と服を揺らす
  update(seconds: number): void {
    this.skirt.update(seconds);
    this.vrm.update(seconds);
  }

  private preparePaint(material: PaintableMaterial): void {
    // 輪郭線の材質は名前の後ろに印が付く
    const part = PARTS.find((name) => name === material.name.split(' ')[0]);
    if (!part || !material.map) return;
    let painted = this.painted.get(part);
    if (!painted) this.painted.set(part, (painted = new PaintedTexture(material.map)));
    material.map = painted.texture;
    material.shadeMultiplyTexture = painted.texture;
  }

  paint(look: Look): void {
    const { top, accent, bottom } = WEAR[look.wear];
    const hair = LOOK_PARTS.hairColor.choices[look.hairColor].color!;
    const body = skin(SKIN_TONES[look.skin], bottom);
    const brushes: Record<Part, Brush> = {
      Top: cloth(top, accent),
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
    this.accents.color.set(accent);
    this.headwear.wear(look);
    this.vrm.scene.getObjectByName('HairShort')!.visible = look.hairStyle === 'short';
    this.vrm.scene.getObjectByName('HairPony')!.visible = look.hairStyle === 'ponytail';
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

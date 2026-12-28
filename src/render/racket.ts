import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toon } from './shapes';

// 握る位置から面の中心まで (m)。+yが先端、+zがフォアハンド側の面
export const RACKET_CENTER_Y = 0.465;

let loading: Promise<THREE.Group> | null = null;

function loadRacket(): Promise<THREE.Group> {
  loading ??= new GLTFLoader()
    .loadAsync(new URL('./models/racket.glb', import.meta.url).href)
    .then((gltf) => gltf.scene);
  // 次に使うときの再取得
  loading.catch(() => (loading = null));
  return loading;
}

// tools/moves/racket.py の部品名ごとに塗り分けたラケット
export async function createRacket(frame: THREE.Material): Promise<THREE.Group> {
  const materials: Record<string, THREE.Material> = {
    RacketFrame: frame,
    RacketFrameDark: toon('#2b2c34'),
    RacketGrip: toon('#3a3f4b'),
    RacketStrings: new THREE.MeshBasicMaterial({ color: '#fbfdf2' }),
    RacketBed: new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    RacketOutline: new THREE.MeshBasicMaterial({ color: '#2a1a24' }),
  };
  const racket = (await loadRacket()).clone();
  racket.traverse((part) => {
    if (part instanceof THREE.Mesh) part.material = materials[part.name];
  });
  return racket;
}

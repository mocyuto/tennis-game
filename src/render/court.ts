import * as THREE from 'three';
import {
  DOUBLES_HALF_WIDTH,
  HALF_LENGTH,
  NET_POST_X,
  SERVICE_LINE,
  SINGLES_HALF_WIDTH,
  netHeightAt,
} from '../core/court';
import type { Surface } from '../core/surface';

type Draw = (context: CanvasRenderingContext2D) => void;

// 昼の屋外の色。弾道のどの色よりも暗い地面。drawは、全体に薄く重ねる模様
export const GROUNDS: Record<Surface, { court: string; surround: string; draw?: Draw }> = {
  hard: { court: '#2c5c9a', surround: '#35704c' },
  clay: { court: '#8f4529', surround: '#7f3e26', draw: drawClay },
  grass: { court: '#356b2e', surround: '#2f6129', draw: drawGrass },
};
const WIDTH = DOUBLES_HALF_WIDTH * 2 + 8;
const DEPTH = HALF_LENGTH * 2 + 14;
// 模様の1 mあたりの画素数
const DETAIL = 54;

const LINE_WIDTH = 0.05;
const BASELINE_WIDTH = 0.1;

function ground(width: number, depth: number, y: number, color: string): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshBasicMaterial({ color }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

// ベースラインの中央の、よく踏まれる場所の色むら。座標はメートルで、中央が原点
function drawWorn(context: CanvasRenderingContext2D, color: string): void {
  for (const side of [-1, 1]) {
    context.save();
    context.translate(0, side * (HALF_LENGTH + 0.3));
    context.scale(3.6, 1);
    const spot = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    spot.addColorStop(0, color);
    spot.addColorStop(1, 'transparent');
    context.fillStyle = spot;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  }
}

// ブラシで横にならした土の筋と粒
function drawClay(context: CanvasRenderingContext2D): void {
  const between = (min: number, max: number) => min + (max - min) * Math.random();
  const scatter = (count: number, opacity: number, width: () => number, depth: number) => {
    for (let i = 0; i < count; i++) {
      context.fillStyle = `rgb(${Math.random() < 0.5 ? '0 0 0' : '255 205 170'} / ${opacity}%)`;
      context.fillRect(between(-WIDTH / 2 - 1, WIDTH / 2), between(-DEPTH / 2, DEPTH / 2), width(), depth);
    }
  };
  scatter(1500, 3, () => between(2, 7), 0.12);
  scatter(24000, 9, () => between(0.03, 0.08), 0.04);
  drawWorn(context, 'rgb(255 205 170 / 14%)');
}

// 縦に刈った芝のしま
function drawGrass(context: CanvasRenderingContext2D): void {
  const stripe = DOUBLES_HALF_WIDTH / 6;
  context.fillStyle = 'rgb(210 255 160 / 9%)';
  for (let x = -12 * stripe; x < WIDTH / 2; x += stripe * 2) context.fillRect(x, -DEPTH / 2, stripe, DEPTH);
  drawWorn(context, 'rgb(190 160 95 / 45%)');
}

function pattern(draw: Draw): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * DETAIL;
  canvas.height = DEPTH * DETAIL;
  const context = canvas.getContext('2d')!;
  context.scale(DETAIL, DETAIL);
  context.translate(WIDTH / 2, DEPTH / 2);
  draw(context);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mesh = ground(WIDTH, DEPTH, 0.003, '#ffffff');
  mesh.material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  // 影や印より先の描画
  mesh.renderOrder = -1;
  return mesh;
}

function createGround(surface: Surface): THREE.Object3D {
  const { court, surround, draw } = GROUNDS[surface];
  const group = new THREE.Group();
  group.add(ground(WIDTH, DEPTH, -0.01, surround));
  group.add(ground(DOUBLES_HALF_WIDTH * 2, HALF_LENGTH * 2, 0, court));
  if (draw) group.add(pattern(draw));
  return group;
}

function line(x: number, z: number, width: number, depth: number): THREE.Mesh {
  const mesh = ground(width, depth, 0.01, '#ffffff');
  mesh.position.x = x;
  mesh.position.z = z;
  return mesh;
}

function net(): THREE.Object3D {
  const group = new THREE.Group();
  const shape = new THREE.Shape([
    new THREE.Vector2(-NET_POST_X, 0),
    new THREE.Vector2(NET_POST_X, 0),
    new THREE.Vector2(NET_POST_X, netHeightAt(NET_POST_X)),
    new THREE.Vector2(0, netHeightAt(0)),
    new THREE.Vector2(-NET_POST_X, netHeightAt(NET_POST_X)),
  ]);
  group.add(
    new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({
        color: '#0b1522',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    ),
  );

  const white = new THREE.MeshBasicMaterial({ color: '#f4f6f8' });
  const post = new THREE.CylinderGeometry(0.04, 0.04, netHeightAt(NET_POST_X));
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(post, white);
    pole.position.set(side * NET_POST_X, netHeightAt(NET_POST_X) / 2, 0);
    group.add(pole);

    // ネット上端の白帯
    const rise = netHeightAt(NET_POST_X) - netHeightAt(0);
    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(Math.hypot(NET_POST_X, rise), 0.06, 0.03),
      white,
    );
    tape.position.set((side * NET_POST_X) / 2, netHeightAt(NET_POST_X / 2) - 0.03, 0);
    tape.rotation.z = side * Math.atan2(rise, NET_POST_X);
    group.add(tape);
  }
  return group;
}

function lines(): THREE.Object3D {
  const court = new THREE.Group();
  // 線の外側の端がコート寸法に一致
  const inset = LINE_WIDTH / 2;
  for (const side of [-1, 1]) {
    court.add(line(side * (DOUBLES_HALF_WIDTH - inset), 0, LINE_WIDTH, HALF_LENGTH * 2));
    court.add(line(side * (SINGLES_HALF_WIDTH - inset), 0, LINE_WIDTH, HALF_LENGTH * 2));
    court.add(line(0, side * (HALF_LENGTH - BASELINE_WIDTH / 2), DOUBLES_HALF_WIDTH * 2, BASELINE_WIDTH));
    court.add(line(0, side * (SERVICE_LINE - inset), SINGLES_HALF_WIDTH * 2, LINE_WIDTH));
    court.add(line(0, side * (HALF_LENGTH - 0.1), LINE_WIDTH, 0.2));
  }
  court.add(line(0, 0, LINE_WIDTH, SERVICE_LINE * 2));
  return court;
}

// 種類によって地面だけが変わるコート
export class Court {
  readonly object = new THREE.Group().add(lines(), net());
  private readonly grounds = new Map<Surface, THREE.Object3D>();

  setSurface(surface: Surface): void {
    if (!this.grounds.has(surface)) {
      const added = createGround(surface);
      this.grounds.set(surface, added);
      this.object.add(added);
    }
    this.grounds.forEach((made, name) => (made.visible = name === surface));
  }
}

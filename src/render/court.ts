import * as THREE from 'three';
import {
  DOUBLES_HALF_WIDTH,
  HALF_LENGTH,
  NET_POST_X,
  SERVICE_LINE,
  SINGLES_HALF_WIDTH,
  netHeightAt,
} from '../core/court';

// 昼の屋外の色。弾道のどの色よりも暗い青と緑
const COURT_COLOR = '#2c5c9a';
const SURROUND_COLOR = '#35704c';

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

export function createCourt(): THREE.Object3D {
  const court = new THREE.Group();
  court.add(ground(DOUBLES_HALF_WIDTH * 2 + 8, HALF_LENGTH * 2 + 14, -0.01, SURROUND_COLOR));
  court.add(ground(DOUBLES_HALF_WIDTH * 2, HALF_LENGTH * 2, 0, COURT_COLOR));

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
  court.add(net());
  return court;
}

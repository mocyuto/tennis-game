import * as THREE from 'three';

export const placeOf = (object: THREE.Object3D) => object.getWorldPosition(new THREE.Vector3());
export const turnOf = (object: THREE.Object3D) => object.getWorldQuaternion(new THREE.Quaternion());

export function setWorldTurn(object: THREE.Object3D, turn: THREE.Quaternion): void {
  object.quaternion.copy(turnOf(object.parent!).invert().multiply(turn));
  object.updateWorldMatrix(false, true);
}

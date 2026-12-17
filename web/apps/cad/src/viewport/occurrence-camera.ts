import { Matrix4, Quaternion, Vector3 } from "three";
import type { CadCamera } from "../cad/navigation/camera-rig";

export function orientInOccurrence(camera: CadCamera, target: Vector3, pose: Matrix4) {
  const q = new Quaternion().setFromRotationMatrix(pose);
  camera.position.sub(target).applyQuaternion(q).add(target);
  camera.quaternion.premultiply(q);
  camera.up.applyQuaternion(q);
  camera.updateMatrixWorld(true);
}
export function followOccurrence(camera: CadCamera, target: Vector3, previous: Matrix4, current: Matrix4) {
  const delta = current.clone().multiply(previous.clone().invert());
  camera.applyMatrix4(delta);
  camera.up.transformDirection(delta);
  target.applyMatrix4(delta);
  camera.updateMatrixWorld(true);
}

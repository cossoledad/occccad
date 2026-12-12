import * as THREE from "three";
import type { ConstraintSymbol } from "../sketch/sketch-constraint-definition";
import { SKETCH_BADGE_SIZE, SketchAnnotationMaterial, sketchIconMask, type SketchAnnotationIssue } from "./sketch-annotation-material";
import { SKETCH_FEEDBACK_ORDER } from "./sketch-feedback-style";
import { registerScreenLineUpdate } from "./screen-space-lines";

type Badge = THREE.Points<THREE.BufferGeometry, SketchAnnotationMaterial>;
type ScreenPoint = {x: number; y: number};
type BadgeData = {anchors: THREE.Vector3[]; managed: boolean; width: number; height: number};
const data = new WeakMap<THREE.Object3D, BadgeData>();
const gap = SKETCH_BADGE_SIZE + 3;
const offset = 15;
const slots = [[0, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [2, 0], [2, -1], [0, -2], [1, -2], [-1, -2], [2, -2]];

export function makeSketchConstraintBadge(symbol: ConstraintSymbol, anchors: THREE.Vector3[],
  generated = false, issue?: SketchAnnotationIssue): Badge {
  const badge = new THREE.Points(new THREE.BufferGeometry().setFromPoints(anchors),
    new SketchAnnotationMaterial(sketchIconMask(symbol), SKETCH_BADGE_SIZE, SKETCH_BADGE_SIZE, generated ? "generated" : "constraint", issue));
  const info: BadgeData = {anchors, managed: false, width: 0, height: 0};
  data.set(badge, info);
  badge.renderOrder = SKETCH_FEEDBACK_ORDER.glyph;
  badge.raycast = (raycaster, intersections) => {
    const camera = raycaster.camera;
    if (!camera || !info.width || !info.height) return;
    const pointer = raycaster.ray.at(1, new THREE.Vector3()).project(camera);
    const point = new THREE.Vector3(), projected = new THREE.Vector3();
    const positions = badge.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(badge.matrixWorld);
      projected.copy(point).project(camera);
      const dx = Math.abs(projected.x - pointer.x) * info.width / 2;
      const dy = Math.abs(projected.y - pointer.y) * info.height / 2;
      const radius = SKETCH_BADGE_SIZE / 2 - 1;
      if (projected.z < -1 || projected.z > 1 || dx > radius || dy > radius || Math.hypot(Math.max(dx - radius + 3, 0), Math.max(dy - radius + 3, 0)) > 3) continue;
      const distance = raycaster.ray.origin.distanceTo(point);
      if (distance >= raycaster.near && distance <= raycaster.far) intersections.push({distance, point: point.clone(), index: i, object: badge});
    }
  };
  registerScreenLineUpdate(badge, (camera, width, height) => {
    if (!info.managed) placeBadges([badge], camera, width, height);
  });
  return badge;
}

/** Reserve slots for the whole sketch, including filtered badges, so revealing
 * related constraints during hover never moves an already visible target. */
export function arrangeSketchConstraintBadges(root: THREE.Object3D): void {
  const badges: Badge[] = [];
  root.traverse(object => {
    const info = data.get(object);
    if (info) { info.managed = true; badges.push(object as Badge); }
  });
  if (!badges.length) return;
  badges.sort((a, b) => Number(Boolean(b.material.issue)) - Number(Boolean(a.material.issue)));
  registerScreenLineUpdate(root, (camera, width, height) => {
    if (root.visible && badges.some(badge => badge.parent?.visible)) placeBadges(badges, camera, width, height, root);
  });
}

function placeBadges(badges: Badge[], camera: THREE.Camera, width: number, height: number, root?: THREE.Object3D): void {
  if (!width || !height) return;
  const cells = new Map<string, ScreenPoint[]>();
  const projected = new THREE.Vector3();
  const key = (x: number, y: number) => `${x}:${y}`;
  const cell = (value: number) => Math.floor(value / gap);
  const reserve = (x: number, y: number) => {
    const cellKey = key(cell(x), cell(y));
    const occupants = cells.get(cellKey) ?? [];
    occupants.push({x, y});
    cells.set(cellKey, occupants);
  };
  // Dimension groups can be replaced by a drag without rebuilding the
  // sketch. Sample their current baselines in the same CSS-pixel slot map.
  const axis = new THREE.Vector3();
  for (const group of root?.children ?? []) {
    if (!group.visible || !(group instanceof THREE.Group)) continue;
    const label = group.children.find(child => child.userData.sketchDimensionLabel);
    if (!label?.visible) continue;
    projected.setFromMatrixPosition(label.matrixWorld).project(camera);
    if (projected.z < -1 || projected.z > 1) continue;
    const x = (projected.x + 1) * width / 2, y = (1 - projected.y) * height / 2;
    axis.setFromMatrixColumn(label.matrixWorld, 0).transformDirection(camera.matrixWorldInverse);
    // Leave a short visible length of leader on both sides of the text.
    const span = label.userData.screenSize.width + SKETCH_BADGE_SIZE;
    const steps = Math.max(1, Math.ceil(span / (gap / 2)));
    for (let i = 0; i <= steps; i++) {
      const shift = span * (i / steps - .5);
      reserve(x + shift * axis.x, y - shift * axis.y);
    }
  }
  const available = (x: number, y: number) => {
    const cx = cell(x), cy = cell(y);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      if (cells.get(key(i, j))?.some(p => Math.abs(p.x - x) < gap && Math.abs(p.y - y) < gap)) return false;
    }
    return true;
  };
  for (const badge of badges) {
    const info = data.get(badge)!;
    info.width = width;
    info.height = height;
    const positions = badge.geometry.getAttribute("position");
    info.anchors.forEach((anchor, index) => {
      projected.copy(anchor).applyMatrix4(badge.matrixWorld).project(camera);
      if (!Number.isFinite(projected.z) || projected.z < -1 || projected.z > 1) {
        positions.setXYZ(index, anchor.x, anchor.y, anchor.z);
        return;
      }
      const anchorX = (projected.x + 1) * width / 2;
      const anchorY = (1 - projected.y) * height / 2;
      const inset = SKETCH_BADGE_SIZE / 2;
      const horizontal = anchorX + offset + inset <= width ? 1 : -1;
      const vertical = anchorY - offset >= inset ? 1 : -1;
      const baseX = anchorX + offset * horizontal, baseY = anchorY - offset * vertical;
      const stepX = horizontal * gap, stepY = vertical * gap;
      const slot = slots.find(([dx, dy]) => {
        const x = baseX + dx * stepX, y = baseY + dy * stepY;
        return x >= inset && x <= width - inset && y >= inset && y <= height - inset && available(x, y);
      }) ?? slots[0];
      const x = baseX + slot[0] * stepX, y = baseY + slot[1] * stepY;
      reserve(x, y);
      projected.set(x * 2 / width - 1, 1 - y * 2 / height, projected.z).unproject(camera);
      badge.worldToLocal(projected);
      positions.setXYZ(index, projected.x, projected.y, projected.z);
    });
    positions.needsUpdate = true;
    badge.geometry.computeBoundingSphere();
  }
}

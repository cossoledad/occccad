import * as THREE from "three";
import type { Vec2 } from "../../types";
import type { ConstraintSegment } from "../sketch/sketch-constraint-layout";
import { makeOcclusionVisibleSegments } from "./interaction-highlight";
import { registerScreenLineUpdate, screenSpaceEndpoint } from "./screen-space-lines";
import { SKETCH_ELEMENT_STYLE, SKETCH_FEEDBACK_ORDER } from "./sketch-feedback-style";

/** Subtract the text quad from each segment in the label's plane. The quad
 * already includes the font padding and zoom scale. This also clips curved
 * leaders, witness lines and arrow wings without masking the sketch beneath. */
export function makeDimensionLeader(segments: readonly ConstraintSegment[], label: THREE.Mesh,
  toWorld: (point: Vec2) => THREE.Vector3, color: number) {
  const source = segments.map(segment => ({
    a: toWorld(segment[0]), b: toWorld(segment[1]), wing: !!segment.screenAnchor,
  }));
  // Each segment contributes at most two visible pieces. Reuse the same
  // interleaved buffer across camera changes, drawing only its active prefix.
  const capacity = source.map(({a, b}) => [a, b] as const);
  const line = makeOcclusionVisibleSegments([...capacity, ...capacity], color, SKETCH_ELEMENT_STYLE.dimensionWidth);
  line.geometry.instanceCount = source.length;
  line.material.opacity = SKETCH_ELEMENT_STYLE.dimensionOpacity;
  line.material.userData.sketchDimensionLeader = true;
  line.renderOrder = SKETCH_FEEDBACK_ORDER.leader;
  line.frustumCulled = false;
  const starts = line.geometry.getAttribute("instanceStart"), ends = line.geometry.getAttribute("instanceEnd");
  const local = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Vector3();
  const start = new THREE.Vector3(), end = new THREE.Vector3();
  let count = 0;
  function emit(a: THREE.Vector3, b: THREE.Vector3, from: number, to: number) {
    if (to <= from) return;
    start.lerpVectors(a, b, from);
    end.lerpVectors(a, b, to);
    starts.setXYZ(count, start.x, start.y, start.z);
    ends.setXYZ(count, end.x, end.y, end.z);
    count++;
  }
  registerScreenLineUpdate(line, (camera, width, height) => {
    if (!line.parent?.visible) return;
    line.material.resolution.set(width, height);
    // The label is updated first. Both children have the same parent,
    // including when that parent belongs to a transformed occurrence.
    local.copy(label.matrix).invert();
    count = 0;
    for (const {a, b, wing} of source) {
      if (a.equals(b)) continue;
      const tip = wing ? line.worldToLocal(screenSpaceEndpoint(a.clone().applyMatrix4(line.matrixWorld),
        b.clone().applyMatrix4(line.matrixWorld), camera, width, height, 9)) : b;
      p.copy(a).applyMatrix4(local);
      q.copy(tip).applyMatrix4(local);
      let enter = 0, leave = 1;
      for (const axis of ["x", "y"] as const) {
        const delta = q[axis] - p[axis];
        if (Math.abs(delta) < 1e-12) {
          if (Math.abs(p[axis]) > .5) { enter = 1; break; }
          continue;
        }
        const near = (-.5 - p[axis]) / delta, far = (.5 - p[axis]) / delta;
        enter = Math.max(enter, Math.min(near, far));
        leave = Math.min(leave, Math.max(near, far));
      }
      if (enter >= leave) emit(a, tip, 0, 1);
      else {
        emit(a, tip, 0, enter);
        emit(a, tip, leave, 1);
      }
    }
    line.geometry.instanceCount = count;
    starts.needsUpdate = true;
    ends.needsUpdate = true;
  });
  return line;
}

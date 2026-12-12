import { formatDimensionLabelText } from "../sketch/dimension-value-format";
import { acquireDimensionLabelTextures } from "./dimension-label-textures";
import { colorNumber, palette } from "../../design/visual-tokens";
import { SKETCH_FEEDBACK_ORDER,SKETCH_ELEMENT_STYLE } from "./sketch-feedback-style";
import { registerScreenLineUpdate, screenSpaceEndpoint } from "./screen-space-lines";
import * as THREE from "three";
import type { SketchConstraint, SketchEntity, SketchFeature, Vec2 } from "../../types";
import { buildSketchConstraintLayout } from "../sketch/sketch-constraint-layout";
import { makeOcclusionVisibleSegments, updateHighlightLineResolution } from "./interaction-highlight";
import { perspectiveWorldUnitsPerCssPixel, worldUnitsPerCssPixel } from "./viewport-metrics";
import { SketchAnnotationMaterial, type SketchAnnotationIssue } from "./sketch-annotation-material";
import { makeSketchConstraintBadge } from "./sketch-constraint-badges";

export const perspectiveWorldUnitsPerPixel = perspectiveWorldUnitsPerCssPixel;

export function sketchAnnotationIssue(solve: SketchFeature["solve"], id: string): SketchAnnotationIssue | undefined {
  if (solve.conflictingConstraintIds?.includes(id)) return "CONFLICTING";
  if (solve.redundantConstraintIds?.includes(id)) return "REDUNDANT";
}

export function makeConstraintDimensionLabel(text: string, toWorld?: (point: Vec2) => THREE.Vector3, direction: Vec2 = [1, 0],
  role: "dimension" | "reference" | "preview" = "dimension", issue?: SketchAnnotationIssue): THREE.Mesh {
  const textures=acquireDimensionLabelTextures(formatDimensionLabelText(text));
  const material = new SketchAnnotationMaterial(textures.glyph, textures.width, textures.height, role, issue);
  material.addEventListener("dispose",textures.release);
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  // Position remains the layout/drag anchor. The plate gets a CSS-pixel gap
  // above the leader, also after the readable half-turn.
  label.geometry.translate(0,.5+SKETCH_ELEMENT_STYLE.labelGap/textures.height,0);
  if (toWorld) {
    // Keep the baseline aligned with its leader (or angular arc tangent),
    // choosing an upright equivalent in sketch coordinates, never camera facing.
    const sign = direction[0] < 0 || direction[0] === 0 && direction[1] < 0 ? -1 : 1;
    const d: Vec2 = [direction[0] * sign, direction[1] * sign];
    const origin = toWorld([0, 0]), u = toWorld(d).sub(origin).normalize(), v = toWorld([-d[1], d[0]]).sub(origin).normalize();
    label.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, u.clone().cross(v).normalize()));
  }
  const supportOrientation = label.quaternion.clone();
  const halfTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
  const baseline = new THREE.Vector3(), projectedStart = new THREE.Vector3(), projectedEnd = new THREE.Vector3();
  const screenWidth = textures.width, screenHeight = textures.height, worldPosition = new THREE.Vector3();
  label.userData.screenSize = { width: screenWidth, height: screenHeight };
  label.userData.sketchDimensionLabel = true;
  // Stay in the support plane and parallel to the leader. The only allowed
  // camera-dependent change is a half-turn to keep the text readable.
  registerScreenLineUpdate(label, (camera, width, height) => {
    label.getWorldPosition(worldPosition);
    const worldPerPixel = worldUnitsPerCssPixel(camera, worldPosition, { cssWidth: width, cssHeight: height, devicePixelRatio: 1 });
    if (toWorld) {
      baseline.set(1, 0, 0).applyQuaternion(supportOrientation);
      if (label.parent) baseline.transformDirection(label.parent.matrixWorld);
      projectedStart.copy(worldPosition).project(camera);
      projectedEnd.copy(worldPosition).addScaledVector(baseline, worldPerPixel * 16).project(camera);
      const dx = (projectedEnd.x - projectedStart.x) * width;
      const dy = (projectedEnd.y - projectedStart.y) * height;
      const length = Math.hypot(dx, dy);
      // Near vertical, prefer reading upwards; edge-on views keep the baseline.
      const flip = Number.isFinite(length) && length > 1e-9
        && (Math.abs(dx) <= length * 1e-6 ? dy < 0 : dx < 0);
      label.quaternion.copy(supportOrientation);
      if (flip) label.quaternion.multiply(halfTurn);
    }
    label.scale.set(screenWidth * worldPerPixel, screenHeight * worldPerPixel, 1);
    label.updateMatrix(); label.updateMatrixWorld(true);
  });
  return label;
}

export function makeSketchConstraintRenderable(
  constraint: SketchConstraint,
  entities: readonly SketchEntity[],
  toWorld: (point: Vec2) => THREE.Vector3,
  viewport: { width: number; height: number },
  issue?: SketchAnnotationIssue,
  preview = false,
): THREE.Group {
  const layout = buildSketchConstraintLayout(constraint, entities);
  const group = new THREE.Group();
  if (layout.anchors.length && !layout.label) group.add(makeSketchConstraintBadge(layout.symbol, layout.anchors.map(toWorld), constraint.internal, issue));
  const role = preview ? "preview" : constraint.reference ? "reference" : "dimension";
  const color = colorNumber(issue === "CONFLICTING" ? palette.invalid : issue === "REDUNDANT" ? palette.redundant
    : preview ? palette.preview : constraint.reference ? palette.dimensionReference : palette.dimensionText);
  const modelSegments = layout.segments.filter(segment => !segment.screenAnchor);
  if (modelSegments.length) {
    const leaders = makeOcclusionVisibleSegments(modelSegments.map(([first, second]) => [toWorld(first), toWorld(second)]),
      color, SKETCH_ELEMENT_STYLE.dimensionWidth);
    leaders.material.opacity=SKETCH_ELEMENT_STYLE.dimensionOpacity;
    leaders.material.userData.sketchDimensionLeader=true;
    leaders.renderOrder = SKETCH_FEEDBACK_ORDER.leader;
    updateHighlightLineResolution(leaders, viewport.width, viewport.height);
    group.add(leaders);
  }
  for (const segment of layout.segments.filter(segment => segment.screenAnchor)) {
    const anchor = toWorld(segment[0]), toward = toWorld(segment[1]);
    const arrow = makeOcclusionVisibleSegments([[anchor, toward]], color, SKETCH_ELEMENT_STYLE.dimensionWidth);
    arrow.material.opacity=SKETCH_ELEMENT_STYLE.dimensionOpacity;
    arrow.material.userData.sketchDimensionLeader=true;
    arrow.frustumCulled = false;
    arrow.renderOrder = SKETCH_FEEDBACK_ORDER.leader;
    registerScreenLineUpdate(arrow, (camera, cssWidth, cssHeight) => {
      arrow.material.resolution.set(cssWidth, cssHeight);
      const worldAnchor = anchor.clone().applyMatrix4(arrow.matrixWorld);
      const worldToward = toward.clone().applyMatrix4(arrow.matrixWorld);
      const end = arrow.worldToLocal(screenSpaceEndpoint(worldAnchor, worldToward, camera, cssWidth, cssHeight, 9));
      const ends = arrow.geometry.getAttribute("instanceEnd");
      ends.setXYZ(0, end.x, end.y, end.z); ends.needsUpdate = true;
      arrow.geometry.computeBoundingBox(); arrow.geometry.computeBoundingSphere();
    });
    updateHighlightLineResolution(arrow, viewport.width, viewport.height);
    group.add(arrow);
  }
  if (layout.label) {
    const label = makeConstraintDimensionLabel(layout.label.text, toWorld, layout.label.direction, role, issue);
    label.position.copy(toWorld(layout.label.position));
    label.renderOrder = SKETCH_FEEDBACK_ORDER.label;
    group.add(label);
  }
  return group;
}

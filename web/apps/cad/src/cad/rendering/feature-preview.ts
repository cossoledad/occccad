import { makeFeatureEdges } from "./feature-edges";
import * as THREE from "three";
import { colorNumber, palette } from "../../design/visual-tokens";
import type { MeshData } from "../../types";

export type FeaturePreviewOperation = "NEW_BODY" | "ADD" | "REMOVE" | "INTERSECT";
export const featurePreviewColors = {
  NEW_BODY: palette.previewNew, ADD: palette.previewAdd,
  REMOVE: palette.previewRemove, INTERSECT: palette.previewIntersect,
};

function previewEdges(geometry: THREE.BufferGeometry, edges?: MeshData["edges"]): THREE.BufferGeometry {
  if (edges == null) return makeFeatureEdges(geometry);
  const count = edges.reduce((sum, edge) => sum + Math.max(0, edge.points.length - 1), 0);
  const positions = new Float32Array(count * 6);
  let offset = 0;
  for (const edge of edges) for (let i = 1; i < edge.points.length; i++) {
    positions.set(edge.points[i - 1], offset); positions.set(edge.points[i], offset + 3); offset += 6;
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return result;
}

export type PreviewFaces={ids:ArrayLike<number>; changed:ReadonlySet<number>};

// Split only the throwaway preview index into at most two draws. The published
// visual, its triangle order and the raycast geometry remain immutable.
function separateContribution(result:THREE.BufferGeometry, faces:PreviewFaces) {
  const indices=result.index;
  if(!indices||indices.count!==faces.ids.length*3||!faces.changed.size)return false;
  const ordered=new Uint32Array(indices.count);
  let front=0,back=indices.count;
  for(let i=0;i<faces.ids.length;i++){
    const changed=faces.changed.has(faces.ids[i]);
    const to=changed?(back-=3):front;
    if(!changed)front+=3;
    for(let j=0;j<3;j++)ordered[to+j]=indices.getX(i*3+j);
  }
  if(back===indices.count)return false;
  result.setIndex(new THREE.BufferAttribute(ordered,1));
  result.clearGroups();
  if(front)result.addGroup(0,front,0);
  result.addGroup(back,ordered.length-back,1);
  return true;
}

/** The result owns the shaded surface; the borrowed original is outline-only.
 * Two independently tessellated copies of unchanged faces must not compete for
 * the depth buffer. No inferred Boolean topology or changes to exact geometry. */
export function makeFeaturePreview(result: THREE.BufferGeometry, operation: FeaturePreviewOperation,
  original?: THREE.BufferGeometry, edges?: { result: MeshData["edges"]; original?: MeshData["edges"] }, faces?:PreviewFaces): THREE.Group {
  const group = new THREE.Group();
  const accent = new THREE.Color(featurePreviewColors[operation]);
  const separate=operation!=="NEW_BODY"&&faces&&separateContribution(result,faces);
  const base=new THREE.MeshPhongMaterial({
    color: separate ? new THREE.Color(palette.solid) : operation==="NEW_BODY"?accent:new THREE.Color(palette.solid).lerp(accent, 0.22),
    specular: 0x343c47, shininess: 22, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const change=separate?base.clone():undefined;
  if(change){change.color.copy(accent);change.transparent=true;change.opacity=0.78;change.forceSinglePass=true;}
  const surface = new THREE.Mesh(result,change?[base,change]:base);
  const outline = new THREE.LineSegments(previewEdges(result, edges?.result),
    new THREE.LineBasicMaterial({ color: accent.clone().multiplyScalar(0.48), depthWrite: false }));
  surface.name = "feature-preview-result"; outline.name = "feature-preview-result-edges";
  surface.renderOrder = 30; outline.renderOrder = 31;
  group.add(surface, outline);
  if (original) {
    const bounds = original.boundingBox ?? (original.computeBoundingBox(), original.boundingBox!);
    const dash = Math.max(bounds.getSize(new THREE.Vector3()).length() / 90, 0.001);
    const reference = new THREE.LineSegments(previewEdges(original, edges?.original),
      new THREE.LineDashedMaterial({ color: colorNumber(palette.previewReference), transparent: true,
        opacity: 0.55, depthWrite: false, dashSize: dash, gapSize: dash * 0.7 }));
    reference.computeLineDistances();
    reference.name = "feature-preview-original-edges";
    reference.renderOrder = 33;
    group.add(reference);
  }
  return group;
}

/** Keep authorized upstream objects raycastable without drawing their mesh or
 * edges over the candidate. Visibility refreshes may change Object3D.visible,
 * so the suppression belongs to temporary materials, never model visibility. */
export function hideFeaturePreviewInput(root: THREE.Object3D): () => void {
  const inputs: Array<{object: THREE.Mesh; original: THREE.Material | THREE.Material[]; temporary: THREE.Material[]}> = [];
  root.traverse(child => {
    const object = child as THREE.Mesh;
    if (!object.material||object.userData.cadTopologyOverlay) return;
    const original = object.material;
    const temporary = (Array.isArray(original) ? original : [original]).map(material => {
      const copy = material.clone(); copy.visible = false; return copy;
    });
    object.material = Array.isArray(original) ? temporary : temporary[0];
    inputs.push({object, original, temporary});
  });
  return () => {
    for (const {object, original, temporary} of inputs) {
      object.material = original;
      for (const material of temporary) material.dispose();
    }
    inputs.length = 0;
  };
}

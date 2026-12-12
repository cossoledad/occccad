import { SPLINE_CONTROL_FEEDBACK } from "../rendering/sketch-feedback-style";
import type { SketchEntity, SketchGeometryRef, Vec2 } from "../../types";
import { DEFAULT_CAPTURE_SETTINGS, type SketchSnapCaptureKind } from "./capture-settings";
import { sampleSketchEntity, splineEditablePoints, splineEditablePointIDs } from "../sketch/sketch-geometry";

export type SketchSnapKind = "AXIS" | "ORIGIN" | "POINT" | "ENDPOINT" | "CENTER" | "MIDPOINT" | "CURVE" | "INTERSECTION" | "GRID";

export type SketchSnapResult = {
  intersection?:import("./sketch-intersections").SketchIntersection;
  axis?: "SKETCH_X_AXIS" | "SKETCH_Y_AXIS";
  draftPointIndex?: number;
  point: Vec2;
  kind: SketchSnapKind;
  distancePixels: number;
  entityId?: string;
  subElement?: "POINT" | "START" | "END" | "CENTER" | "DIRECTION" | "CONTROL";
  controlPointIndex?: number;
  controlPointId?: string;
};

type Candidate = SketchSnapResult & { priority: number };

const distance = (left: Vec2, right: Vec2): number => Math.hypot(left[0] - right[0], left[1] - right[1]);

function projectToLine(point: Vec2, start: Vec2, end: Vec2, infinite = false): Vec2 {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const denominator = dx * dx + dy * dy;
  const parameter = denominator === 0 ? 0 : ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / denominator;
  const t = infinite ? parameter : Math.max(0, Math.min(1, parameter));
  return [start[0] + dx * t, start[1] + dy * t];
}

function projectToCurve(point: Vec2, sampled: Vec2[]): Vec2 | undefined {
  let best: Vec2 | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 1; index < sampled.length; index += 1) {
    const candidate = projectToLine(point, sampled[index - 1], sampled[index]);
    const candidateDistance = distance(point, candidate);
    if (candidateDistance < bestDistance) { best = candidate; bestDistance = candidateDistance; }
  }
  return best;
}

type SnapLine = { start: Vec2; delta: Vec2; reference: SketchGeometryRef; infinite: boolean; distance: number };

// Straight supports have an analytic intersection available even on the first
// click. Only stable point-on-object references go to the authoritative solve.
// Trim, split and the explicit intersection command still use Worker parameters.
function offerLineCrossings(lines: SnapLine[], pixels: (point: Vec2) => number, candidates: Candidate[]) {
  lines.sort((a,b) => a.distance - b.distance || (a.reference.entityId ?? "").localeCompare(b.reference.entityId ?? ""));
  const cross = (a: Vec2, b: Vec2) => a[0]*b[1] - a[1]*b[0];
  const limit = Math.min(lines.length, 6);
  for (let i=0; i<limit; i++) for (let j=i+1; j<limit; j++) {
    const a=lines[i], b=lines[j];
    if (!a.reference.entityId && !b.reference.entityId) continue; // The origin owns this crossing.
    const determinant = cross(a.delta,b.delta);
    if (Math.abs(determinant) <= 1e-12 * Math.hypot(...a.delta) * Math.hypot(...b.delta)) continue;
    const d: Vec2=[b.start[0]-a.start[0], b.start[1]-a.start[1]];
    const t=cross(d,b.delta)/determinant, u=cross(d,a.delta)/determinant;
    if ((!a.infinite && (t<0 || t>1)) || (!b.infinite && (u<0 || u>1))) continue;
    const point: Vec2=[a.start[0]+t*a.delta[0], a.start[1]+t*a.delta[1]];
    const distancePixels=pixels(point);
    if (distancePixels <= 13) candidates.push({kind:"INTERSECTION",point,distancePixels,priority:480,
      intersection:{point,parameters:[t,u],references:[a.reference,b.reference],constraintSupported:true}});
  }
}

// Use the same rule for analytic lines and Worker crossings. At a shared
// vertex keep the existing point identity. Nearby but distinct points must
// not mask the crossing when the cursor is closer to it.
export function preferSketchCrossing(current:SketchSnapResult|undefined, distancePixels:number):boolean {
  if (!current || ["AXIS","GRID","CURVE","MIDPOINT"].includes(current.kind)) return true;
  const tie = current.kind==="INTERSECTION" ? 0 : 0.5;
  return distancePixels + tie < current.distancePixels;
}

export function resolveSketchSnap(raw: Vec2, entities: SketchEntity[], pixelsPerUnit: number,
  gridSpacing = 10, thresholdPixels = 11,
  enabled: readonly SketchSnapCaptureKind[] = DEFAULT_CAPTURE_SETTINGS.sketch,
  project?: (point: Vec2) => Vec2, draftPoints: readonly Vec2[] = []): SketchSnapResult | undefined {
  const scale = Math.max(pixelsPerUnit, 1.0e-6);
  const candidates: Candidate[] = [];
  const cursor = project?.(raw);
  const pixels = (point: Vec2) => project && cursor ? distance(cursor, project(point)) : distance(raw, point) * scale;
  const lines: SnapLine[] = [];
  const crossings = enabled.includes("INTERSECTION");
  if (enabled.includes("AXIS")) {
    for (const axis of ["SKETCH_X_AXIS","SKETCH_Y_AXIS"] as const) {
      const horizontal = axis === "SKETCH_X_AXIS";
      const point: Vec2 = horizontal ? [raw[0],0] : [0,raw[1]];
      const distancePixels = pixels(point);
      if (distancePixels <= 8) candidates.push({kind:"AXIS",axis,point,distancePixels,priority:290});
      if (crossings && distancePixels <= 13) lines.push({start:[0,0],delta:horizontal?[1,0]:[0,1],
        reference:{target:axis,subElement:"DIRECTION"},infinite:true,distance:distancePixels});
    }
  }
  const offer = (point: Vec2, kind: SketchSnapKind, priority: number, entityId?: string,
    subElement?: SketchSnapResult["subElement"], threshold = thresholdPixels, controlPointIndex?: number, controlPointId?: string) => {
    const distancePixels = pixels(point);
    if (distancePixels <= threshold) candidates.push({ point, kind, priority, distancePixels, entityId, subElement, controlPointIndex, controlPointId });
  };

  if (enabled.includes("ENDPOINT")) draftPoints.forEach((point, draftPointIndex) => {
    const distancePixels = pixels(point);
    if(distancePixels <= 13) candidates.push({point,kind:"ENDPOINT",priority:650,distancePixels,draftPointIndex});
  });
  if (enabled.includes("ORIGIN")) offer([0, 0], "ORIGIN", 600, undefined, undefined, 13);
  for (const entity of entities) {
    if (entity.suppressed) continue;
    if (entity.kind === "LINE" && entity.start && entity.end) {
      const a: Vec2=[entity.start.x,entity.start.y], b: Vec2=[entity.end.x,entity.end.y];
      const delta: Vec2=[b[0]-a[0],b[1]-a[1]];
      if (!delta[0] && !delta[1]) continue;
      const infinite=!!entity.infinite;
      const projected=projectToLine(raw,a,b,infinite);
      if (crossings) {
        const distance=pixels(projected);
        if (distance<=13) lines.push({start:a,delta,infinite,distance,
          reference:{target:"ENTITY",entityId:entity.id,subElement:"WHOLE"}});
      }
      if (enabled.includes("CURVE")) offer(projected,"CURVE",300,entity.id,"DIRECTION",8);
      if (!infinite && enabled.includes("ENDPOINT")) {
        offer(a,"ENDPOINT",550,entity.id,"START",13);
        offer(b,"ENDPOINT",550,entity.id,"END",13);
      }
      if (!infinite && enabled.includes("MIDPOINT"))
        offer([a[0]+delta[0]/2,a[1]+delta[1]/2],"MIDPOINT",420,entity.id,"DIRECTION");
      continue;
    }
    if (enabled.includes("POINT") && entity.kind === "POINT" && entity.point) {
      offer([entity.point.x, entity.point.y], "POINT", 550, entity.id, "POINT", 13);
      continue;
    }
    if (enabled.includes("POINT") && entity.kind === "SPLINE") {
      const ids = splineEditablePointIDs(entity);
      splineEditablePoints(entity).forEach((point, index) =>
        offer([point.x, point.y], "POINT", 540, entity.id, "CONTROL", SPLINE_CONTROL_FEEDBACK.pickRadius, index, ids[index]));
    }
    const sampled = sampleSketchEntity(entity, 64);
    if (sampled.length < 2) continue;
    const start = sampled[0], end = sampled.at(-1)!;
    const closed = entity.kind === "CIRCLE" || entity.kind === "ELLIPSE" || (entity.kind === "SPLINE" && entity.closed);
    if (enabled.includes("ENDPOINT")) {
      if (!closed) {
        offer(start, "ENDPOINT", 550, entity.id, "START", 13);
        offer(end, "ENDPOINT", 550, entity.id, "END", 13);
      }
    }
    if (enabled.includes("CENTER") && entity.center) offer([entity.center.x, entity.center.y], "CENTER", 520, entity.id, "CENTER", 13);
    const projected = enabled.includes("CURVE") && ["CIRCLE","ARC","ELLIPSE","ELLIPTICAL_ARC"].includes(entity.kind) ? projectToCurve(raw, sampled) : undefined;
    if (projected) offer(projected, "CURVE", 300, entity.id, "DIRECTION", 8);
  }

  if (lines.length > 1) offerLineCrossings(lines, pixels, candidates);
  if (enabled.includes("GRID")) {
    const grid: Vec2 = [Math.round(raw[0] / gridSpacing) * gridSpacing, Math.round(raw[1] / gridSpacing) * gridSpacing];
    offer(grid, "GRID", 100, undefined, undefined, 8);
  }
  candidates.sort((left, right) => right.priority - left.priority || left.distancePixels - right.distancePixels);
  let best = candidates[0];
  const crossing = candidates.find(candidate=>candidate.kind==="INTERSECTION");
  if (crossing && preferSketchCrossing(best,crossing.distancePixels)) best=crossing;
  if (!best) return undefined;
  const result: SketchSnapResult = { point: best.point, kind: best.kind, distancePixels: best.distancePixels };
  if (best.axis) result.axis = best.axis;
  if (best.intersection) result.intersection = best.intersection;
  if (best.draftPointIndex !== undefined) result.draftPointIndex = best.draftPointIndex;
  if (best.entityId !== undefined) result.entityId = best.entityId;
  if (best.subElement !== undefined) result.subElement = best.subElement;
  if (best.controlPointIndex !== undefined) result.controlPointIndex = best.controlPointIndex;
  if (best.controlPointId !== undefined) result.controlPointId = best.controlPointId;
  return result;
}

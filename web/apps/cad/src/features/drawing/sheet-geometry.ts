import {
  fmt,
  type Drawing,
  type DrawingView,
  type Entity,
  type Point,
  type Sheet,
  type Frame,
  add,
  sub,
  mul,
  rotated,
  projectionInk,
  supportKey,
  objectKey,
} from "./model";
import {
  directions,
  ellipseAnchors,
  type Projection,
  type Direction,
  type ProjectionCurve,
} from "./projection";
import { graphics } from "./vectors";

export const fromPaper = (s: Sheet, p: Point) => add(s.center, mul(p, 1 / s.scale));
export const toPaper = (s: Sheet, p: Point) => mul(sub(p, s.center), s.scale);

// A picked base is temporary. Never shift the persistent projection origin.
export function moveViewTo(
  view: DrawingView,
  base: Point,
  target: Point,
  changes: Partial<Pick<DrawingView, "scale" | "rotation">> = {},
) {
  const offset = mul(sub(base, view.position), 1 / view.scale);
  const next = { ...view, ...changes };
  const delta = (next.rotation ?? 0) - (view.rotation ?? 0);
  return { ...next, position: sub(target, mul(rotated(offset, delta), next.scale)) };
}

export type Placement = {
  base?: Point;
  candidates: Entity[];
  centers: Point[];
  accept: (p: Point, viewID?: string) => void;
  hover: (p: Point) => void;
  enter: (text: string, cursor: Point) => boolean;
};

// One plane per sheet. Keep hidden supports available for resolving saved references.
export function sheetGeometry(m: Drawing, projections: Map<Direction, Projection>) {
  const supports: Entity[] = [],
    pickable: Entity[] = [],
    snappable: Entity[] = [];
  const layers = projectionInk(m);
  // A side silhouette and a normal-view hole can share profile evidence.
  // Show the normal-view coordinates for disambiguation only.
  const relatedLabels = new Map<string, string>();
  for (const v of m.views ?? []) {
    const projection = projections.get(v.direction);
    for (const c of projection?.curves ?? []) {
      if (c.related && c.kind === "CIRCLE" && !c.hidden && !c.tangent && !relatedLabels.has(c.related))
        relatedLabels.set(
          c.related,
          directions[v.direction] + " (" + fmt(c.center.x) + ", " + fmt(c.center.y) + ")",
        );
    }
  }
  for (const v of m.views ?? []) {
    const basis = v.rotation ?? 0;
    const point = (p: Point) =>
      fromPaper(m.sheet, add(v.position, mul(rotated(sub(p, v.origin), basis), v.scale)));
    const projection = projections.get(v.direction);
    if (!projection) continue;
    const domains = new Map<string, Entity>();
    function emit(c: ProjectionCurve, domainOnly = false) {
      const l = layers.find((l) => l.dashed === !!c.hidden)!;
      const stable = c.kind !== "POLYLINE" && c.supportId;
      const base = {
        basis,
        sourceLabel: c.related ? (relatedLabels.get(c.related) ?? c.sourceLabel) : c.sourceLabel,
        related: c.related,
        sourceScale: v.scale,
        isometric: v.direction === "ISO",
        layerId: l.id,
        id: stable ? supportKey(v.id, stable) : "ink:" + v.id + ":" + pickable.length,
      };
      function include(e: Entity) {
        if (stable && !domains.has(e.id)) {
          domains.set(e.id, e);
          supports.push(e);
        }
        if (domainOnly) return;
        const domain = domains.get(e.id);
        if (domain && domain !== e) e = { ...e, domain };
        if ((c.tangent && !v.showTangent) || l.hidden || (l.dashed && !v.showHidden)) return;
        if (c.candidates?.length) {
          const alternatives = c.candidates.map((id) => supportKey(v.id, id)).filter((id) => domains.has(id));
          for (const id of alternatives) {
            const hit = {
              ...e,
              id,
              alternatives,
              domain: domains.get(id),
              related: domains.get(id)?.related,
            };
            pickable.push(hit);
            if (!l.noSnap) snappable.push(hit);
          }
          if (alternatives.length) return;
        }
        pickable.push(e);
        if (!l.noSnap) snappable.push(e);
      }
      if ("points" in c) {
        if (c.ellipse && !l.hidden && !l.noSnap && (!l.dashed || v.showHidden)) {
          for (const anchor of ellipseAnchors(c.ellipse)) {
            snappable.push({ ...base, kind: "POINT", point: point(anchor.point), snapLabel: anchor.label });
          }
        }
        for (let i = 1; i < c.points.length; i++)
          include({
            ...base,
            id: stable ? base.id : base.id + ":" + i,
            kind: "LINE",
            sampled: c.kind === "POLYLINE",
            start: point(c.points[i - 1]),
            end: point(c.points[i]),
          });
      } else
        include({
          ...base,
          kind: c.kind,
          center: point(c.center),
          radius: (c.radius * v.scale) / m.sheet.scale,
          startAngle: c.startAngle + basis,
          endAngle: c.endAngle + basis,
        });
    }
    for (const c of projection.supports ?? []) emit(c, true);
    for (const c of projection.curves ?? []) emit(c);
  }
  return { supports, pickable, snappable };
}

export function annotationTargets(m: Drawing, supports: Entity[], frame?: Frame) {
  const result: Entity[] = [];
  const point = (id: string, p: Point) => result.push({ id, kind: "POINT", layerId: "", point: p });
  for (const e of m.sheet.noFrame ? [] : (frame?.lines ?? []))
    result.push({
      ...e,
      id: "frame:" + e.id,
      start: fromPaper(m.sheet, e.start),
      end: fromPaper(m.sheet, e.end),
    });
  for (const n of m.sheet.noFrame ? [] : (frame?.text ?? []))
    point("frame:" + n.id, fromPaper(m.sheet, n.position));
  for (const n of m.sheet.notes ?? []) point("note:" + n.id, fromPaper(m.sheet, n.position));
  for (const { id, layer, mark } of graphics(m, supports)) {
    if (!mark.text || layer.noSnap) continue;
    point(id, mark.text.position);
    for (const { start, end, arc } of mark.alignment ?? mark.strokes) {
      if (arc) result.push({ id, layerId: layer.id, kind: "ARC", ...arc });
      else result.push({ id, layerId: layer.id, kind: "LINE", start, end });
    }
  }
  return result;
}
export function objectSelection(ids: Iterable<string>) {
  return new Set(Array.from(ids, objectKey));
}

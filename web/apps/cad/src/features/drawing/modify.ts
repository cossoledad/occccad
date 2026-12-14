import {
  type AnchorRole,
  type Entity,
  type Drawing,
  type Line,
  type Point,
  type Tool,
  add,
  sub,
  distance,
  unit,
  normal,
  cross,
  mul,
  polar,
  angle,
  newId,
  translate,
  rotated,
} from "./model";
import { intersections } from "./picking";

export const groupTools: Tool[] = ["move", "copy", "rotate", "mirror"];
export const inside = (a: Point, b: Point, p: Point, rotation = 0): boolean => {
  if (rotation) return inside(rotated(a, rotation), rotated(b, rotation), rotated(p, rotation));
  return (
    p.x >= Math.min(a.x, b.x) &&
    p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) &&
    p.y <= Math.max(a.y, b.y)
  );
};

export function transformPoint(tool: Tool, points: Point[], to: Point, rotation = 0) {
  const base = points.at(-1)!;
  const v = sub(to, base),
    t = angle(v);
  return (p: Point) => {
    if (tool === "stretch" && !inside(points[0], points[1], p, rotation)) return p;
    if (tool === "mirror" || tool === "rotate") {
      const dir = angle(sub(p, base));
      return add(base, polar(distance(p, base), tool === "rotate" ? dir + t : 2 * t - dir));
    }
    return add(p, v);
  };
}
export function transformEntity(tool: Tool, points: Point[], to: Point, e: Entity, rotation = 0): Entity {
  const change = transformPoint(tool, points, to, rotation);
  if (e.kind === "POINT") return { ...e, point: change(e.point) };
  if (e.kind === "LINE") return { ...e, start: change(e.start), end: change(e.end) };
  const result = { ...e, center: change(e.center) };
  if (e.kind === "ARC" && (tool === "mirror" || tool === "rotate")) {
    const t = angle(sub(to, points[0])),
      sweep = e.endAngle - e.startAngle;
    result.startAngle = tool === "rotate" ? e.startAngle + t : 2 * t - e.endAngle;
    result.endAngle = result.startAngle + sweep;
  }
  return result;
}

export function transformDrawing(
  m: Drawing,
  ids: Set<string>,
  tool: Tool,
  points: Point[],
  to: Point,
  rotation = 0,
): Drawing {
  const copy = tool === "copy" || tool === "mirror";
  const mapping = new Map(m.entities.filter((e) => ids.has(e.id)).map((e) => [e.id, copy ? newId() : e.id]));
  const entities = m.entities
    .filter((e) => mapping.has(e.id))
    .map((e) => ({ ...transformEntity(tool, points, to, e, rotation), id: mapping.get(e.id)! }));
  const change = transformPoint(tool, points, to, rotation);
  const dimensions = m.dimensions
    .filter(
      (d) =>
        ids.has(d.id) ||
        (copy
          ? mapping.has(d.entityId) && (!d.secondId || mapping.has(d.secondId))
          : mapping.has(d.entityId) || (!!d.secondId && mapping.has(d.secondId))),
    )
    .map((d) => {
      const reverse =
        tool === "mirror" &&
        d.kind === "ANGLE" &&
        d.secondId &&
        mapping.has(d.entityId) &&
        mapping.has(d.secondId);
      const mirrored = (role?: AnchorRole) =>
        tool !== "mirror" ? role : role === "ARC_START" ? "ARC_END" : role === "ARC_END" ? "ARC_START" : role;
      const first = reverse ? d.secondId! : d.entityId;
      const second = reverse ? d.entityId : d.secondId;
      return {
        ...d,
        id: copy ? newId() : d.id,
        anchor: mirrored(d.anchor),
        secondAnchor: mirrored(d.secondAnchor),
        entityId: mapping.get(first) ?? first,
        secondId: second ? (mapping.get(second) ?? second) : undefined,
        position: change(d.position),
      };
    });
  // A mirrored copy is independent. Directional relations such as horizontal
  // or vertical are not generally invariant under reflection.
  const constraints =
    tool === "copy"
      ? m.constraints
          .filter((c) => c.references.every((r) => mapping.has(r.entityId)))
          .map((c) => ({
            ...c,
            id: newId(),
            references: c.references.map((r) => ({ ...r, entityId: mapping.get(r.entityId)! })),
          }))
      : [];
  return {
    ...m,
    entities: [...m.entities.filter((e) => copy || !ids.has(e.id)), ...entities],
    dimensions: [
      ...m.dimensions.filter(
        (d) => copy || (!mapping.has(d.entityId) && (!d.secondId || !mapping.has(d.secondId)) && !ids.has(d.id)),
      ),
      ...dimensions,
    ],
    constraints: [...m.constraints, ...constraints],
  };
}
export function offsetEntity(e: Entity, p: Point, signedDistance?: number): Entity | undefined {
  if (e.kind === "POINT") return;
  if (e.kind === "LINE") {
    const dir = unit(sub(e.end, e.start)),
      offset = signedDistance ?? cross(dir, sub(p, e.start));
    if (Math.abs(offset) > 1e-7) return translate(e, mul(normal(dir), offset));
  } else {
    const radius = signedDistance === undefined ? distance(e.center, p) : e.radius + signedDistance;
    if (radius > 1e-7 && Math.abs(radius - e.radius) > 1e-7) return { ...e, radius };
  }
}

// The picked side determines what to remove or which end to extend. A split
// is not allowed to silently transfer dimensions or constraints to a fragment.
export function trimLine(m: Drawing, e: Line, p: Point, extend: boolean): Drawing | undefined {
  const dir = unit(sub(e.end, e.start)),
    len = distance(e.start, e.end),
    n = normal(dir);
  const at = (t: number) => add(e.start, mul(dir, t));
  const param = (q: Point) => cross(sub(q, e.start), n);
  const line = extend ? { ...e, start: at(-3e7), end: at(3e7) } : e;
  const visible = new Set(m.layers.filter((l) => !l.hidden).map((l) => l.id));
  const hits = m.entities
    .filter((o) => o.id !== e.id && visible.has(o.layerId))
    .flatMap((o) => intersections(line, o))
    .map(param);
  const t = param(p),
    eps = 1e-7;
  const rest = m.entities.filter((o) => o.id !== e.id);
  if (extend) {
    if (t < len / 2) {
      const a = Math.max(...hits.filter((v) => v < -eps));
      if (Number.isFinite(a)) return { ...m, entities: [...rest, { ...e, start: at(a) }] };
    } else {
      const b = Math.min(...hits.filter((v) => v > len + eps));
      if (Number.isFinite(b)) return { ...m, entities: [...rest, { ...e, end: at(b) }] };
    }
    return;
  }
  const inner = hits.filter((v) => v > eps && v < len - eps);
  const left = Math.max(0, ...inner.filter((v) => v < t)),
    right = Math.min(len, ...inner.filter((v) => v >= t));
  if (left === 0 && right === len) return;
  const parts: Entity[] = [];
  if (left > 0) parts.push({ ...e, end: at(left) });
  if (right < len) {
    if (
      left > 0 &&
      (m.dimensions.some((d) => d.entityId === e.id || d.secondId === e.id) ||
        m.constraints.some((c) => c.references.some((r) => r.entityId === e.id)))
    )
      throw new Error("分割将改变标注或约束的引用，请先移除相关引用");
    parts.push({ ...e, id: left > 0 ? newId() : e.id, start: at(right) });
  }
  return { ...m, entities: [...rest, ...parts] };
}

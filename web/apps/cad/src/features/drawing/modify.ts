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
  projectionOwner,
  viewKey,
  supportKey,
} from "./model";
import { fromPaper, toPaper, objectSelection } from "./sheet-geometry";
import { intersections, windowSelection } from "./picking";

export const groupTools: Tool[] = ["move", "copy", "rotate", "mirror", "stretch"];
export type EndMask = Map<string, "START" | "END">;
export type StretchSelection = { ids: string[]; ends: EndMask };
export function stretchSelection(
  m: Drawing,
  projection: Entity[],
  a: Point,
  b: Point,
  tol = 1e-8,
  annotations: string[] = [],
): StretchSelection {
  const editable = new Set(m.layers.filter((l) => !l.hidden && !l.locked).map((l) => l.id));
  const entities = m.entities.filter((e) => editable.has(e.layerId) && !e.construction);
  const left = { x: Math.min(a.x, b.x), y: a.y },
    right = { x: Math.max(a.x, b.x), y: b.y };
  const ids = windowSelection([...entities, ...projection], left, right, tol);
  const ends: EndMask = new Map();
  if (a.x > b.x) {
    const within = (p: Point) =>
      p.x >= b.x - tol &&
      p.x <= a.x + tol &&
      p.y >= Math.min(a.y, b.y) - tol &&
      p.y <= Math.max(a.y, b.y) + tol;
    for (const e of entities)
      if (e.kind === "LINE" && within(e.start) !== within(e.end)) {
        ends.set(e.id, within(e.start) ? "START" : "END");
        ids.push(e.id);
      }
  }
  const allowed = new Set(m.dimensions.filter((d) => editable.has(d.layerId)).map((d) => d.id));
  for (const key of annotations) if (key.startsWith("note:") || allowed.has(key)) ids.push(key);
  return { ids, ends };
}

export function transformPoint(tool: Tool, points: Point[], to: Point) {
  const base = points.at(-1)!;
  const v = sub(to, base),
    t = angle(v);
  return (p: Point) => {
    if (tool === "mirror" || tool === "rotate") {
      const dir = angle(sub(p, base));
      return add(base, polar(distance(p, base), tool === "rotate" ? dir + t : 2 * t - dir));
    }
    return add(p, v);
  };
}
export function transformEntity(
  tool: Tool,
  points: Point[],
  to: Point,
  e: Entity,
  end?: "START" | "END",
): Entity {
  const change = transformPoint(tool, points, to);
  if (e.kind === "POINT") return { ...e, point: change(e.point) };
  if (e.kind === "LINE")
    return {
      ...e,
      start: end === "END" ? e.start : change(e.start),
      end: end === "START" ? e.end : change(e.end),
    };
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
  ends: EndMask = new Map(),
): Drawing {
  ids = objectSelection(ids);
  const copy = tool === "copy" || tool === "mirror";
  const mapping = new Map(m.entities.filter((e) => ids.has(e.id)).map((e) => [e.id, copy ? newId() : e.id]));
  const change = transformPoint(tool, points, to);
  const onPaper = (p: Point) => toPaper(m.sheet, change(fromPaper(m.sheet, p)));
  const turn = tool === "rotate" ? angle(sub(to, points[0])) : 0;
  const views = m.views?.flatMap((v) => {
    if (!ids.has(viewKey(v.id))) return [v];
    const id = copy ? newId() : v.id;
    mapping.set(viewKey(v.id), id);
    const moved = {
      ...v,
      id,
      position: onPaper(v.position),
      rotation: ((v.rotation ?? 0) + turn) % (2 * Math.PI),
    };
    return copy ? [v, moved] : [moved];
  });
  function mapSupport(id: string) {
    const owner = projectionOwner(id),
      next = owner && mapping.get(viewKey(owner));
    if (next) mapping.set(id, supportKey(next, id.slice(id.indexOf(":") + 1)));
  }
  for (const e of m.entities)
    for (const r of e.construction?.inputs ?? []) if (r.entityId) mapSupport(r.entityId);
  for (const e of m.entities) {
    if (
      e.construction?.inputs.every((r) => r.entityId && mapping.has(r.entityId)) &&
      !mapping.has(e.id) &&
      !copy
    )
      mapping.set(e.id, e.id);
  }
  for (const d of m.dimensions) {
    mapSupport(d.entityId);
    if (d.secondId) mapSupport(d.secondId);
  }
  for (const c of m.constraints) for (const r of c.references) mapSupport(r.entityId);
  for (const l of m.links ?? []) mapSupport(l.supportId);
  const links =
    tool === "copy"
      ? m.links?.flatMap((l) => {
          const entityId = mapping.get(l.entityId),
            supportId = mapping.get(l.supportId);
          return entityId && supportId ? [l, { ...l, id: newId(), entityId, supportId }] : [l];
        })
      : m.links;
  const notes = m.sheet.notes?.flatMap((n) => {
    const owner = n.scaleFor && mapping.get(viewKey(n.scaleFor));
    if (!ids.has("note:" + n.id) && !owner) return [n];
    const moved = {
      ...n,
      id: copy ? newId() : n.id,
      position: onPaper(n.position),
      rotation: ((n.rotation ?? 0) + turn) % (2 * Math.PI),
      scaleFor: owner || (copy ? undefined : n.scaleFor),
    };
    return copy ? [n, moved] : [moved];
  });
  const entities = m.entities
    .filter((e) => mapping.has(e.id))
    .map((e) => {
      const result = {
        ...transformEntity(tool, points, to, e, tool === "stretch" ? ends.get(e.id) : undefined),
        id: mapping.get(e.id)!,
      };
      if (e.construction)
        result.construction = {
          ...e.construction,
          inputs: e.construction.inputs.map((r) =>
            r.point ? { point: change(r.point) } : { ...r, entityId: mapping.get(r.entityId!) ?? r.entityId },
          ),
        };
      return result;
    });
  const dimensions = m.dimensions
    .filter((d) => ids.has(d.id) || (mapping.has(d.entityId) && (!d.secondId || mapping.has(d.secondId))))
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
        source: copy ? undefined : d.source,
        anchor: mirrored(d.anchor),
        secondAnchor: mirrored(d.secondAnchor),
        entityId: mapping.get(first) ?? first,
        secondId: second ? (mapping.get(second) ?? second) : undefined,
        position:
          tool === "stretch" && !ids.has(d.id) && (ends.has(d.entityId) || ends.has(d.secondId ?? ""))
            ? d.position
            : change(d.position),
      };
    });
  // A mirrored copy is independent. Directional relations such as horizontal
  // or vertical are not generally invariant under reflection.
  const changedIds = new Set(dimensions.map((d) => d.id));
  const constraints =
    tool === "copy"
      ? m.constraints
          .filter((c) => !c.detached && c.references.every((r) => mapping.has(r.entityId)))
          .map((c) => ({
            ...c,
            id: newId(),
            references: c.references.map((r) => ({ ...r, entityId: mapping.get(r.entityId)! })),
          }))
      : [];
  return {
    ...m,
    views,
    links,
    sheet: { ...m.sheet, notes },
    entities: [...m.entities.filter((e) => copy || !mapping.has(e.id)), ...entities],
    dimensions: [...m.dimensions.filter((d) => copy || !changedIds.has(d.id)), ...dimensions],
    constraints: [...m.constraints, ...constraints],
  };
}
export function offsetEntity(
  e: Entity,
  p: Point,
  signedDistance?: number,
  magnitude?: number,
): Entity | undefined {
  if (e.kind === "POINT") return;
  if (magnitude !== undefined) {
    const side =
      e.kind === "LINE"
        ? cross(unit(sub(e.end, e.start)), sub(p, e.start))
        : distance(e.center, p) - e.radius;
    if (Math.abs(side) < 1e-7) return;
    signedDistance = Math.sign(side) * magnitude;
  }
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
export function trimLine(
  m: Drawing,
  e: Line,
  p: Point,
  extend: boolean,
  boundaries: Entity[] = [],
): Drawing | undefined {
  const dir = unit(sub(e.end, e.start)),
    len = distance(e.start, e.end),
    n = normal(dir);
  const at = (t: number) => add(e.start, mul(dir, t));
  const param = (q: Point) => cross(sub(q, e.start), n);
  const line = extend ? { ...e, start: at(-3e7), end: at(3e7) } : e;
  const visible = new Set(m.layers.filter((l) => !l.hidden).map((l) => l.id));
  const hits = [...boundaries, ...m.entities.filter((o) => o.id !== e.id && visible.has(o.layerId))]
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
        m.links?.some((l) => l.entityId === e.id) ||
        m.constraints.some((c) => c.references.some((r) => r.entityId === e.id)))
    )
      throw new Error("分割将改变标注或约束的引用，请先移除相关引用");
    parts.push({ ...e, id: left > 0 ? newId() : e.id, start: at(right) });
  }
  return { ...m, entities: [...rest, ...parts] };
}

import { lineRole } from "./picking";
import {
  projectionOwner,
  distance,
  newId,
  type Constraint,
  type Drawing,
  type Entity,
  type Point,
} from "./model";

export const relationNames = {
  HORIZONTAL: "水平",
  VERTICAL: "竖直",
  PARALLEL: "平行",
  PERPENDICULAR: "垂直",
  POINT_ON_OBJECT: "点在对象上",
  MIDPOINT: "中点",
  COINCIDENT: "重合",
  CONCENTRIC: "同心",
  EQUAL: "相等",
  TANGENT: "相切",
  FIXED: "固定",
};
export type Relation = keyof typeof relationNames;
export const relationKinds = Object.keys(relationNames) as Relation[];
export function singleRelation(kind: Relation) {
  return kind === "HORIZONTAL" || kind === "VERTICAL" || kind === "FIXED";
}
export function relationPoint(e: Entity, at: Point) {
  if (e.kind === "POINT") return "POINT";
  if (e.kind !== "LINE") return "CENTER";
  if (projectionOwner(e.id)) return lineRole(e, distance(at, e.start) <= distance(at, e.end));
  return distance(at, e.start) <= distance(at, e.end) ? "START" : "END";
}
export function accepts(kind: Relation, e: Entity, first?: Entity) {
  const line = e.kind === "LINE",
    round = e.kind === "CIRCLE" || e.kind === "ARC";
  switch (kind) {
    case "FIXED":
      return true;
    case "HORIZONTAL":
    case "VERTICAL":
    case "PARALLEL":
    case "PERPENDICULAR":
      return line;
    case "MIDPOINT":
      return first ? line : !projectionOwner(e.id);
    case "POINT_ON_OBJECT":
      return first ? line || round : !projectionOwner(e.id);
    case "COINCIDENT":
      return true;
    case "CONCENTRIC":
      return round;
    case "TANGENT":
      return round || (line && first?.kind !== "LINE");
    case "EQUAL":
      return e.kind !== "POINT" && (!first || line === (first.kind === "LINE"));
  }
}
export function planRelation(
  model: Drawing,
  kind: Relation,
  ids: string[],
  ends: Map<string, string>,
  supports: Entity[] = [],
) {
  const byID = new Map([...model.entities, ...supports].map((e) => [e.id, e]));
  const pointFirst = kind === "POINT_ON_OBJECT" || kind === "MIDPOINT";
  if (pointFirst && ids.length === 2 && projectionOwner(ids[0])) ids = [ids[1], ids[0]];
  const objects = ids.map((id) => byID.get(id));
  const single = singleRelation(kind);
  if (objects.length > 2 && !single) return { error: "请选择两个对象" };
  if (
    ids.some((id) => projectionOwner(id)) &&
    (single || (ids.length === 2 && ids.every((id) => projectionOwner(id))))
  )
    return { error: "约束需要可编辑图元" };
  const refs: Constraint["references"] = [];
  for (const e of objects) {
    if (e?.construction) return { error: "辅助标注跟随来源，无法添加驱动约束" };
    if (!e || !accepts(kind, e, objects[0] === e ? undefined : objects[0]))
      return { error: "所选对象不适用此约束" };
    if (model.layers.some((l) => l.id === e.layerId && (l.hidden || l.locked)))
      return { error: "请先显示并解锁图层" };
    const subElement =
      kind === "COINCIDENT" || (pointFirst && refs.length === 0)
        ? (ends.get(e.id) ?? (e.kind === "LINE" ? undefined : e.kind === "POINT" ? "POINT" : "CENTER"))
        : "WHOLE";
    if (!subElement) return { error: "请选择端点" };
    refs.push({ entityId: e.id, subElement });
  }
  if (!refs.length || (!single && refs.length === 1)) return { waiting: true };
  const added = (single ? refs.map((r) => [r]) : [refs])
    .filter(
      (rs) =>
        !model.constraints.some(
          (c) =>
            c.kind === kind &&
            rs.length === c.references.length &&
            rs.every((r) =>
              c.references.some((a) => a.entityId === r.entityId && a.subElement === r.subElement),
            ),
        ),
    )
    .map((references) => ({ id: newId(), kind, references }));
  if (added.length + model.constraints.length > 512) return { error: "图页约束数量超出上限" };
  if (!added.length) return { error: "已存在此约束" };
  return { model: { ...model, constraints: [...model.constraints, ...added] } };
}

import { distance, newId, type Constraint, type Drawing, type Entity, type Point } from "./model";

export const relationNames = {
  HORIZONTAL: "水平",
  VERTICAL: "竖直",
  PARALLEL: "平行",
  PERPENDICULAR: "垂直",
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
export function planRelation(model: Drawing, kind: Relation, ids: string[], ends: Map<string, string>) {
  const byID = new Map(model.entities.map((e) => [e.id, e]));
  const objects = ids.map((id) => byID.get(id));
  const single = singleRelation(kind);
  if (objects.length > 2 && !single) return { error: "请选择两个对象" };
  const refs: Constraint["references"] = [];
  for (const e of objects) {
    if (!e || !accepts(kind, e, objects[0] === e ? undefined : objects[0]))
      return { error: "所选对象不适用此约束" };
    if (model.layers.some((l) => l.id === e.layerId && (l.hidden || l.locked)))
      return { error: "请先显示并解锁图层" };
    const subElement =
      kind === "COINCIDENT"
        ? (ends.get(e.id) ?? (e.kind === "LINE" ? undefined : e.kind === "POINT" ? "POINT" : "CENTER"))
        : "WHOLE";
    if (!subElement) return { error: "请直接点击要重合的端点" };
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
            rs.every((r) => c.references.some((a) => a.entityId === r.entityId && a.subElement === r.subElement)),
        ),
    )
    .map((references) => ({ id: newId(), kind, references }));
  if (added.length + model.constraints.length > 512) return { error: "图页约束数量超出上限" };
  if (!added.length) return { error: "已存在此约束" };
  return { model: { ...model, constraints: [...model.constraints, ...added] } };
}

import {
  type Dimension,
  type Drawing,
  type Entity,
  type Point,
  add,
  sub,
  mul,
  normal,
  unit,
  polar,
  mid,
  supportKey,
  projectionOwner,
  newId,
  paper,
  distance,
} from "./model";
import { type Projection, type Direction, directions, projectionBounds } from "./projection";
import { measurement } from "./measure";
import { fromPaper, sheetGeometry } from "./sheet-geometry";

export type Candidate = {
  key: string;
  title: string;
  viewId: string;
  ownerId: string;
  ownerName: string;
  label: string;
  expression?: string;
  unit: string;
  unavailable?: boolean;
  prefix: string;
  options?: Point[];
  existingId?: string;
  source?: Dimension["source"];
  direction: Direction;
  value: number;
  status: "推荐" | "需确认" | "已有" | "跳过";
  reason?: string;
  dim?: Dimension;
};
const identity = (s: NonNullable<Dimension["source"]>) =>
  s.constraintId
    ? JSON.stringify(["sketch", s.sketchId, s.constraintId])
    : JSON.stringify(["parameter", s.featureId, s.parameterId, s.secondParameterId]);
const size = (kind: string) => kind === "RADIUS" || kind === "DIAMETER";
export function dimensionCandidates(
  model: Drawing,
  projections: Map<Direction, Projection>,
  layer: string,
  scope?: string,
  preferred?: Map<string, string>,
) {
  const { supports, pickable } = sheetGeometry(model, projections);
  const entities = new Map(supports.map((e) => [e.id, e]));
  const visible = new Set(pickable.map((e) => e.id));
  const rows = new Map<string, Candidate>();
  const k = 1 / model.sheet.scale;
  const concrete = new Set<string>();
  for (const p of projections.values())
    for (const s of p.suggestions ?? [])
      if (s.kind !== "PARAMETER" && s.source.parameterId && !s.source.secondParameterId)
        concrete.add(s.source.parameterId);
  for (const view of model.views ?? []) {
    const proj = projections.get(view.direction);
    if (!proj) continue;
    const keyFor = (id: string) => supportKey(view.id, id);
    const center = fromPaper(model.sheet, view.position);
    const bounds = projectionBounds(proj);
    const rot = view.rotation ?? 0;
    const half = (a: number, b: number) =>
      ((Math.abs(Math.cos(rot)) * a + Math.abs(Math.sin(rot)) * b) * view.scale * k) / 2;
    const dx = half(bounds.width, bounds.height),
      dy = half(bounds.height, bounds.width);
    for (const s of proj.suggestions ?? []) {
      if (s.kind === "PARAMETER" && s.source.parameterId && concrete.has(s.source.parameterId)) continue;
      const key = identity(s.source);
      const prior = rows.get(key);
      const row: Candidate = {
        key,
        viewId: view.id,
        ownerId: s.source.sketchId ?? s.source.featureId ?? "",
        ownerName: s.featureName ?? s.sketchName ?? s.name,
        unit: s.unit ?? (s.kind === "PARAMETER" ? "" : "mm"),
        expression: s.expression,
        unavailable: s.unavailable,
        source: s.source,
        label: s.name,
        prefix: s.kind === "RADIUS" ? "R" : s.kind === "DIAMETER" ? "Ø" : "",
        direction: view.direction,
        title:
          s.name +
          " · " +
          directions[view.direction] +
          (s.kind === "RADIUS" ? " R" : s.kind === "DIAMETER" ? " Ø" : ""),
        value: s.value,
        status: "跳过",
        reason: s.reason,
      };
      if (!prior || (prior.status === "跳过" && scope === view.id)) rows.set(key, row);
      if (
        s.kind === "PARAMETER" ||
        view.direction === "ISO" ||
        s.reason ||
        !s.entityId ||
        prior?.status === "已有"
      )
        continue;
      const d: Dimension = {
        id: newId(),
        layerId: layer,
        source: s.source,
        entityId: keyFor(s.entityId),
        secondId: s.secondId && keyFor(s.secondId),
        anchor: s.anchor,
        secondAnchor: s.secondAnchor,
        kind: s.kind,
        position: center,
      };
      const a = entities.get(d.entityId),
        b = d.secondId ? entities.get(d.secondId) : undefined;
      if (!a || !visible.has(a.id) || (d.secondId && !visible.has(d.secondId))) {
        row.reason = "支撑已隐藏";
        continue;
      }
      const g = measurement(a, d, b);
      if (!g) {
        row.reason = "几何退化";
        continue;
      }
      const role = (e: Entity | undefined, r?: string) => r ?? (e && "center" in e ? "CENTER" : "");
      const same = (x: string | undefined, y: string | undefined, l?: string, r?: string) =>
        x === a.id &&
        y === b?.id &&
        role(a, l) === role(a, d.anchor) &&
        role(b, r) === role(b, d.secondAnchor);
      const exists = model.dimensions.find((old) => {
        if (old.frozen) return false;
        if (old.source && identity(old.source) === key) return true;
        if (
          d.kind === "LENGTH" &&
          old.kind === "LENGTH" &&
          s.equivalent?.some((id) => keyFor(id) === old.entityId)
        )
          return true;
        if (size(d.kind) && size(old.kind))
          return old.entityId === a.id || s.equivalent?.some((id) => keyFor(id) === old.entityId);
        if (
          old.kind === d.kind &&
          (same(old.entityId, old.secondId, old.anchor, old.secondAnchor) ||
            same(old.secondId, old.entityId, old.secondAnchor, old.anchor))
        )
          return true;
        // A measured span between named endpoints can already dimension a full edge.
        if (
          g.kind !== "LINE" ||
          (d.kind !== "LENGTH" && !(d.kind === "DISTANCE" && d.source?.featureId)) ||
          old.kind !== "DISTANCE" ||
          projectionOwner(old.entityId) !== view.id ||
          !old.secondId ||
          projectionOwner(old.secondId) !== view.id
        )
          return false;
        const first = entities.get(old.entityId),
          second = entities.get(old.secondId);
        const other = first && second && measurement(first, old, second);
        // A manually dimensioned pair of extremal points can represent the
        // very same two cap planes. Only suppress the duplicate in this view.
        if (
          other?.kind === "LINE" &&
          d.source?.featureId &&
          d.kind === "DISTANCE" &&
          a.kind === "LINE" &&
          b?.kind === "LINE" &&
          old.anchor &&
          old.secondAnchor
        ) {
          const n = normal(unit(sub(a.end, a.start)));
          const span = (p: Point) => n.x * p.x + n.y * p.y;
          const u = span(a.start),
            v = span(b.start),
            x = span(other.start),
            y = span(other.end);
          if (
            Math.abs(distance(other.start, other.end) - Math.abs(u - v)) < 1e-7 &&
            Math.abs(Math.min(u, v) - Math.min(x, y)) < 1e-7 &&
            Math.abs(Math.max(u, v) - Math.max(x, y)) < 1e-7
          )
            return true;
        }
        return (
          other?.kind === "LINE" &&
          [g.start, g.end].every((p) => Math.min(distance(p, other.start), distance(p, other.end)) < 1e-7)
        );
      });
      if (exists) {
        row.status = "已有";
        row.existingId = exists.id;
        rows.set(key, row);
        continue;
      }
      const preferredView = preferred?.get(key) ?? scope;
      if (prior && prior.status !== "跳过" && preferredView !== view.id) continue;
      const options: Point[] = [];
      for (let i = 0; i < 6; i++) {
        if (g.kind === "LINE") {
          const n = normal(unit(sub(g.end, g.start))),
            pivot = mid(g.start, g.end);
          const t = (center.x - pivot.x) * n.x + (center.y - pivot.y) * n.y;
          const reach = Math.abs(n.x) * dx + Math.abs(n.y) * dy + (9 + i * 7) * k;
          for (const sign of t > 0 ? [-1, 1] : [1, -1]) options.push(add(pivot, mul(n, t + sign * reach)));
        } else if (g.kind === "ARC" || g.kind === "CIRCLE") {
          for (const t of g.kind === "ARC" ? [0.5, 0.25, 0.75] : [0.125, 0.375, 0.625, 0.875]) {
            const rad = g.kind === "ARC" ? g.startAngle + t * (g.endAngle - g.startAngle) : 2 * Math.PI * t;
            options.push(add(g.center, polar(g.radius + (10 + i * 6) * k, rad)));
          }
        }
      }
      row.options = options;
      if (!options.length) continue;
      d.position = options[0];
      row.dim = d;
      row.status = s.datum || s.kind === "RADIUS" || s.kind === "DIAMETER" ? "需确认" : "推荐";
      if (s.datum) row.reason = "草图基准轴与此边重合，请确认基准";
      rows.set(key, row);
    }
  }
  return [...rows.values()];
}

export function layoutCandidates(model: Drawing, rows: Candidate[], picked: Set<string>) {
  const reserved = [
    ...model.dimensions.map((d) => d.position),
    ...(model.sheet.notes ?? []).map((n) => fromPaper(model.sheet, n.position)),
  ];
  const k = 1 / model.sheet.scale;
  const [width, height] = paper(model.sheet);
  const free = (p: Point) => {
    const rel = sub(p, model.sheet.center);
    return (
      Math.abs(rel.x) < (width / 2 - 14) * k &&
      Math.abs(rel.y) < (height / 2 - 10) * k &&
      (model.sheet.noFrame || rel.x < (width / 2 - 192) * k || rel.y > (-height / 2 + 48) * k) &&
      !reserved.some((r) => Math.abs(p.x - r.x) < 14 * k && Math.abs(p.y - r.y) < 6 * k)
    );
  };
  const placed = new Map<string, Point>();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  // Insertion order keeps earlier selections fixed across search and hover.
  for (const key of picked) {
    const pos = byKey.get(key)?.options?.find(free);
    if (pos) {
      reserved.push(pos);
      placed.set(key, pos);
    }
  }
  return rows.map((r): Candidate => {
    if (!r.dim) return r;
    const position = placed.get(r.key) ?? r.options?.find(free);
    if (!position) return { ...r, dim: undefined, status: "跳过", reason: "没有可用的标注位置" };
    return { ...r, dim: { ...r.dim, position } };
  });
}

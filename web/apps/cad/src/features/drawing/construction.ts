import {
  add,
  sub,
  mul,
  unit,
  cross,
  distance,
  normal,
  polar,
  type Drawing,
  type Entity,
  type Construction,
  type Point,
  type ConstructionInput,
  type ConstructionKind,
} from "./model";
import { anchorPosition } from "./picking";

const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
export const numberOfInputs = (k: ConstructionKind) => (k === "mark" ? 1 : k === "pitch3" ? 3 : 2);
export function constructionPrompt(kind: ConstructionKind, n: number) {
  if (kind === "mark") return "选择圆或圆弧";
  if (kind === "bisector" && n === 2) return "选择角平分线";
  if (kind === "pitch2") return n ? "指定圆周点" : "指定圆心";
  if (kind === "sharp" || kind === "bisector") return n ? "选择第二条边" : "选择第一条边";
  return "指定第" + (n + 1) + "点";
}
// Pure interaction preview. The server resolves the same typed inputs after solving.
export function construct(
  c: Construction,
  find: (id: string) => Entity | undefined,
  at?: Point,
): Entity | undefined {
  const { inputs, kind } = c;
  if (inputs.length !== numberOfInputs(kind)) return;
  const [a, b] = inputs.map((r) => find(r.entityId ?? ""));
  const obj = { id: "", layerId: "", construction: c };
  const line = (start: Point, end: Point): Entity | undefined =>
    distance(start, end) > 1e-7 ? { ...obj, kind: "LINE", start, end } : undefined;
  if (kind === "mark") {
    if (a?.kind === "CIRCLE" || a?.kind === "ARC")
      return { ...obj, kind: "POINT", point: a.center, construction: { ...c, radius: a.radius } };
    return;
  }
  if (kind === "sharp" || kind === "bisector") {
    if (!a || !b || a.id === b.id) return;
    if (
      kind === "bisector" &&
      "center" in a &&
      "center" in b &&
      distance(a.center, b.center) < 1e-7 &&
      Math.abs(a.radius - b.radius) > 1e-7
    )
      return {
        ...obj,
        kind: a.kind,
        center: a.center,
        radius: (a.radius + b.radius) / 2,
        startAngle: a.startAngle,
        endAngle: a.endAngle,
      };
    if (a.kind !== "LINE" || b.kind !== "LINE") return;
    let u = unit(sub(a.end, a.start));
    const v = unit(sub(b.end, b.start)),
      det = cross(u, v),
      d = sub(b.start, a.start);
    let base = add(a.start, mul(d, 0.5));
    if (kind === "sharp") {
      if (Math.abs(det) < 1e-7) return;
      const point = add(a.start, mul(u, cross(d, v) / det));
      if (Math.max(Math.abs(point.x), Math.abs(point.y)) > 1e7) return;
      return { ...obj, kind: "POINT", point };
    }
    if (Math.abs(det) < 1e-8) {
      if (Math.abs(cross(d, u)) < 1e-7) return;
    } else {
      base = add(a.start, mul(u, cross(d, v) / det));
      if (at) {
        const delta = sub(at, base);
        obj.construction = {
          ...c,
          alternate: Math.abs(dot(unit(sub(u, v)), delta)) > Math.abs(dot(unit(add(u, v)), delta)),
        };
      }
      u = unit(add(u, mul(v, obj.construction.alternate ? -1 : 1)));
    }
    const t = [a.start, a.end, b.start, b.end].map((p) => dot(sub(p, base), u));
    return line(add(base, mul(u, Math.min(...t))), add(base, mul(u, Math.max(...t))));
  }
  const ps: Point[] = [];
  for (const r of inputs) {
    const e = r.entityId && find(r.entityId);
    const p =
      r.point || (e && (r.role ? anchorPosition(e, r.role) : e.kind === "POINT" ? e.point : undefined));
    if (!p) return;
    ps.push(p);
  }
  if (kind === "axis") return line(ps[0], ps[1]);
  let center = ps[0];
  if (kind === "pitch3") {
    const u = sub(ps[1], center),
      v = sub(ps[2], center),
      det = cross(u, v);
    if (Math.abs(det) <= 1e-8 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) return;
    center = add(center, mul(normal(sub(mul(u, dot(v, v)), mul(v, dot(u, u)))), 0.5 / det));
  }
  const radius = distance(center, ps[1]);
  if (radius > 1e-7 && radius <= 1e7)
    return { ...obj, kind: "CIRCLE", center, radius, startAngle: 0, endAngle: 0 };
}

export function makeConstruction(
  kind: ConstructionKind,
  inputs: ConstructionInput[],
  find: (id: string) => Entity | undefined,
  at?: Point,
) {
  return construct({ kind, inputs, arms: Array(4).fill(kind === "sharp" ? 1.8 : 2) }, find, at);
}
export function resolveConstructions(m: Drawing, supports: Entity[]) {
  const all = new Map([...supports, ...m.entities].map((e) => [e.id, e]));
  const seen = new Set<string>();
  function resolve(id: string): Entity | undefined {
    const e = all.get(id);
    if (!e?.construction || e.construction.detached || seen.has(id)) return e;
    seen.add(id);
    const next = construct(e.construction, resolve);
    if (!next) return e;
    const updated = { ...next, id: e.id, layerId: e.layerId };
    all.set(id, updated);
    return updated;
  }
  return { ...m, entities: m.entities.map((e) => resolve(e.id)!) };
}
export function centerStrokes(e: Entity, scale: number) {
  const c = e.construction!;
  if (e.kind === "LINE") {
    const u = unit(sub(e.end, e.start));
    return [{ start: sub(e.start, mul(u, c.arms[0] / scale)), end: add(e.end, mul(u, c.arms[1] / scale)) }];
  }
  if (e.kind === "POINT")
    return [0, 1].map((i) => {
      const dir = (c.rotation ?? 0) + (i * Math.PI) / 2;
      return {
        start: sub(e.point, polar((c.radius ?? 0) + c.arms[2 * i] / scale, dir)),
        end: add(e.point, polar((c.radius ?? 0) + c.arms[2 * i + 1] / scale, dir)),
      };
    });
  return [];
}

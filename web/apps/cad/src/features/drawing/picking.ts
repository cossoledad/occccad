import {
  type Point,
  type Line,
  type Entity,
  type Round,
  angle,
  normal,
  norm,
  unit,
  mid,
  distance,
  tau,
  add,
  sub,
  mul,
  cross,
  onCircle,
  origin,
} from "./model";

function onArc(e: Round, p: Point) {
  if (e.kind === "CIRCLE") return true;
  const sweep = e.endAngle - e.startAngle;
  const delta = (((Math.sign(sweep) * (angle(sub(p, e.center)) - e.startAngle)) % tau) + tau) % tau;
  return delta < Math.abs(sweep) + 1e-9 || tau - delta < 1e-9;
}
function lineRound(l: Line, c: Round) {
  const d = sub(l.end, l.start),
    u = unit(d);
  const h = cross(u, sub(c.center, l.start)),
    r2 = c.radius ** 2 - h * h;
  if (r2 < -1e-9) return [];
  const foot = sub(c.center, mul(normal(u), h));
  return [-1, 1]
    .map((k) => add(foot, mul(u, k * Math.sqrt(Math.max(0, r2)))))
    .filter((p) => distance(p, l.start) + distance(p, l.end) <= norm(d) + 1e-7 && onArc(c, p));
}
export function intersections(a: Entity, b: Entity): Point[] {
  if (a.kind === "POINT" || b.kind === "POINT") return [];
  if (a.kind === "LINE") {
    if (b.kind !== "LINE") return lineRound(a, b);
    const u = sub(a.end, a.start),
      v = sub(b.end, b.start),
      w = sub(b.start, a.start);
    const det = cross(u, v);
    if (Math.abs(det) < 1e-12 * norm(u) * norm(v)) return [];
    const t = cross(w, v) / det,
      s = cross(w, u) / det;
    return t >= 0 && t <= 1 && s >= 0 && s <= 1 ? [add(a.start, mul(u, t))] : [];
  }
  if (b.kind === "LINE") return lineRound(b, a);
  const d = distance(a.center, b.center);
  if (!d || d > a.radius + b.radius || d < Math.abs(a.radius - b.radius)) return [];
  const x = (a.radius ** 2 - b.radius ** 2 + d * d) / (2 * d),
    h = Math.sqrt(Math.max(0, a.radius ** 2 - x * x)),
    u = unit(sub(b.center, a.center));
  const foot = add(a.center, mul(u, x));
  return [-1, 1].map((k) => add(foot, mul(normal(u), k * h))).filter((p) => onArc(a, p) && onArc(b, p));
}
export function handles(e: Entity): Point[] {
  if (e.kind === "LINE") return [e.start, e.end];
  if (e.kind === "POINT") return [e.point];
  const quadrant = [0, 1, 2, 3].map((i) => onCircle(e, (i * Math.PI) / 2)).filter((p) => onArc(e, p));
  return e.kind === "CIRCLE" ? quadrant : [onCircle(e, e.startAngle), onCircle(e, e.endAngle), ...quadrant];
}
function near(e: Entity, p: Point, r: number) {
  if (e.kind === "POINT") return false;
  if (e.kind !== "LINE") return Math.abs(distance(e.center, p) - e.radius) <= r;
  const v = sub(e.end, e.start);
  return (
    Math.abs(cross(v, sub(p, e.start))) <= r * norm(v) &&
    p.x >= Math.min(e.start.x, e.end.x) - r &&
    p.x <= Math.max(e.start.x, e.end.x) + r &&
    p.y >= Math.min(e.start.y, e.end.y) - r &&
    p.y <= Math.max(e.start.y, e.end.y) + r
  );
}
export type SnapHit = { point: Point; label: string; supportId?: string; anchor?: string; owner?: string };
export function lineRole(e: Line, start: boolean) {
  const axis = Math.abs(e.end.x - e.start.x) >= Math.abs(e.end.y - e.start.y) ? "x" : "y";
  return axis.toUpperCase() + (e.start[axis] < e.end[axis] === start ? "_MIN" : "_MAX");
}
export function snapPoint(entities: Entity[], p: Point, r: number, draft: Point[] = [], includeOrigin = true) {
  let best: SnapHit | undefined;
  const candidate = (q: Point, label: string, e?: Entity, anchor?: string) => {
    const d = distance(q, p);
    const supportId = e?.id.startsWith("projected-") ? e.id : undefined;
    if (best?.supportId && supportId && best.supportId !== supportId && distance(q, best.point) < 1e-8) {
      best.supportId = undefined;
      best.anchor = undefined;
      return;
    }
    if (d < r) {
      r = d;
      best = { point: q, label, supportId, anchor: supportId ? anchor : undefined };
    }
  };
  const local: Entity[] = [];
  draft.forEach((q) => candidate(q, "端点"));
  for (const e of entities) {
    if (e.kind === "POINT") candidate(e.point, "点");
    else if (e.kind === "LINE") {
      candidate(e.start, "端点", e, lineRole(e, true));
      candidate(e.end, "端点", e, lineRole(e, false));
      candidate(mid(e.start, e.end), "中点", e, "MID");
    } else {
      candidate(e.center, "圆心", e, "CENTER");
      if (near(e, p, r))
        handles(e).forEach((q, i) => {
          if (e.kind === "ARC" && i < 2) candidate(q, "端点", e, i ? "ARC_END" : "ARC_START");
          else candidate(q, "象限点");
        });
    }
    if (near(e, p, r)) local.push(e);
  }
  // Restrict pair testing to objects near the cursor and cap dense overlaps.
  for (let i = 0; i < Math.min(64, local.length); i++)
    for (let j = 0; j < i; j++) for (const q of intersections(local[i], local[j])) candidate(q, "交点");
  if (includeOrigin) candidate(origin, "原点");
  return best;
}
export function windowSelection(entities: Entity[], a: Point, b: Point) {
  const left = Math.min(a.x, b.x),
    right = Math.max(a.x, b.x),
    low = Math.min(a.y, b.y),
    high = Math.max(a.y, b.y);
  const inside = (p: Point) => p.x >= left && p.x <= right && p.y >= low && p.y <= high;
  const corners = [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }];
  const edges = corners.map(
    (start, i): Line => ({ start, end: corners[(i + 1) % 4], id: "", layerId: "", kind: "LINE" }),
  );
  return entities
    .filter((e) =>
      a.x <= b.x
        ? handles(e).every(inside)
        : handles(e).some(inside) || edges.some((l) => intersections(l, e).length > 0),
    )
    .map((e) => e.id);
}

import {
  type AnchorRole,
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
  rotated,
  objectKey,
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
// Only roles of the analytic domain that are incident on the displayed
// interval can be picked. A centre is accessible from every visible arc.
function incident(ink: Entity, point: Point) {
  return !ink.domain || (near(ink, point, 1e-7) && (ink.kind !== "ARC" || onArc(ink, point)));
}
export function sourceChoices(entities: Entity[], hit: SnapHit, preferred?: string, tolerance = 1e-6) {
  const id = hit.entityId ?? preferred;
  if (!id || hit.choices) return hit;
  const alternatives =
    entities.find(
      (e) =>
        e.id === id &&
        e.alternatives &&
        near(e, hit.point, tolerance) &&
        (e.kind !== "ARC" || onArc(e, hit.point)),
    )?.alternatives ??
    entities.find(
      (e) => e.id === id && e.alternatives && "center" in e && distance(e.center, hit.point) < 1e-7,
    )?.alternatives;
  if (!alternatives) return hit;
  const choices: SnapHit[] = [];
  for (const entityId of alternatives) {
    const domain = entities.find((e) => e.id === entityId)?.domain;
    if (!domain) continue;
    if (hit.role) {
      const q = anchorPosition(domain, hit.role);
      if (!q || distance(q, hit.point) > 1e-7) continue;
    }
    choices.push({ ...hit, entityId, label: domain.sourceLabel || "来源" });
  }
  return choices.length > 1 ? { point: hit.point, label: "选择轮廓", choices } : (choices[0] ?? hit);
}
// The coincidence solver currently accepts line ends, explicit points and centres.
// Never advertise a midpoint or quadrant and then constrain an unrelated end.
export function constraintSnap(
  entities: Entity[],
  p: Point,
  r: number,
  preferred?: string,
): SnapHit | undefined {
  let best: SnapHit | undefined;
  const offer = (entityId: string, point: Point, label: string) => {
    const d = distance(p, point);
    if (d < r || (d === r && preferred === entityId)) {
      best = { entityId, point, label };
      r = d;
    }
  };
  for (const ink of entities) {
    const e = ink.domain ?? ink;
    if (e.kind === "LINE") {
      if (incident(ink, e.start)) offer(e.id, e.start, "端点");
      if (incident(ink, e.end)) offer(e.id, e.end, "端点");
    } else if (e.kind === "POINT") offer(e.id, e.point, "点");
    else offer(e.id, e.center, "圆心");
  }
  return best;
}
const quadrants = { QUAD_E: 0, QUAD_N: Math.PI / 2, QUAD_W: Math.PI, QUAD_S: -Math.PI / 2 };
export function anchorPosition(e: Entity, role: AnchorRole): Point | undefined {
  if (e.kind === "POINT") return;
  if (e.kind === "LINE") {
    if (role === "MID") return mid(e.start, e.end);
    if (role === "START" || role === "END")
      return e.id.startsWith("projected-") ? undefined : role === "START" ? e.start : e.end;
    if (!["X_MIN", "X_MAX", "Y_MIN", "Y_MAX"].includes(role)) return;
    const axis = role.startsWith("X") ? "x" : "y",
      delta = rotated(sub(e.start, e.end), -(e.basis ?? 0))[axis];
    if (Math.abs(delta) < 1e-7) return;
    return delta < 0 === role.endsWith("MIN") ? e.start : e.end;
  }
  if (role === "CENTER") return e.center;
  if (e.kind === "ARC" && (role === "ARC_START" || role === "ARC_END"))
    return onCircle(e, role === "ARC_START" ? e.startAngle : e.endAngle);
  if (role in quadrants) {
    const q = onCircle(e, quadrants[role as keyof typeof quadrants] + (e.basis ?? 0));
    if (onArc(e, q)) return q;
  }
}
// Keep the middle of short edges and the rim of small holes available for
// whole-object dimensions. Midpoints and quadrants have a separate point mode.
export function dimensionSnap(
  entities: Entity[],
  p: Point,
  radius: number,
  precise = false,
  preferred?: string,
): SnapHit | undefined {
  // The picked path owns its interior. A neighbouring long edge's endpoint
  // must not turn a short line into a point at sheet-fit zoom.
  const picked = entities.find((e) => e.id === preferred);
  const own = picked?.domain ?? picked;
  if (!precise && own && own.kind === "LINE") {
    const q = foot(own, p);
    if (q && Math.min(distance(q, own.start), distance(q, own.end)) > distance(own.start, own.end) * 0.25)
      return { point: p, entityId: own.id, label: "直线" };
  }
  let best: SnapHit | undefined;
  for (const ink of entities) {
    const e = ink.domain ?? ink;
    const offer = (point: Point, label: string, role?: AnchorRole, limit = radius) => {
      if (role !== "CENTER" && !incident(ink, point)) return;
      const dist = distance(p, point);
      if (dist > Math.min(radius, limit)) return;
      if (best && distance(point, best.point) < 1e-8 && best.entityId !== e.id) {
        if (preferred === e.id) best = { point, entityId: e.id, role, label };
        else if (!preferred || preferred !== best.entityId) {
          const choices = best.choices ?? [best];
          if (!choices.some((x) => x.entityId === e.id)) choices.push({ point, entityId: e.id, role, label });
          best = { point, label: "重叠点 · 选择轮廓", choices };
        }
      } else if (!best || dist < distance(best.point, p)) best = { point, entityId: e.id, role, label };
    };
    if (e.construction?.kind === "mark" && e.id !== preferred) continue;
    if (e.kind === "POINT") offer(e.point, "点");
    else if (e.kind === "LINE") {
      const limit = precise ? radius : distance(e.start, e.end) * 0.25;
      const projected = e.id.startsWith("projected-");
      offer(e.start, "端点", projected ? lineRole(e, true) : "START", limit);
      offer(e.end, "端点", projected ? lineRole(e, false) : "END", limit);
      if (precise) offer(mid(e.start, e.end), "中点", "MID");
    } else {
      offer(e.center, "圆心", "CENTER", e.radius * 0.45);
      if (e.kind === "ARC") {
        const limit = precise ? radius : e.radius * Math.min(0.45, Math.abs(e.endAngle - e.startAngle) / 4);
        offer(onCircle(e, e.startAngle), "端点", "ARC_START", limit);
        offer(onCircle(e, e.endAngle), "端点", "ARC_END", limit);
      }
      if (precise)
        for (const role of Object.keys(quadrants) as (keyof typeof quadrants)[]) {
          const q = anchorPosition(e, role);
          if (q) offer(q, "象限点", role);
        }
    }
  }
  return best;
}
export type SnapHit = {
  choices?: SnapHit[];
  role?: AnchorRole;
  entityId?: string;
  point: Point;
  label: string;
  supportId?: string;
  anchor?: string;
  direction?: Point;
};
export function lineRole(e: Line, start: boolean): AnchorRole {
  const d = rotated(sub(e.end, e.start), -(e.basis ?? 0));
  const axis = Math.abs(d.x) >= Math.abs(d.y) ? "x" : "y";
  return (axis.toUpperCase() + (d[axis] > 0 === start ? "_MIN" : "_MAX")) as AnchorRole;
}
function foot(e: Line, p: Point) {
  const v = sub(e.end, e.start),
    square = v.x * v.x + v.y * v.y;
  if (!square) return;
  const t = cross(sub(p, e.start), normal(v)) / square;
  if (t >= 0 && t <= 1) return add(e.start, mul(v, t));
}
// The wide pick path of an arrowhead must not mask the actual measured edge.
export function closestEdge(entities: Entity[], p: Point, tolerance: number) {
  let result: string | undefined;
  for (const e of entities) {
    if (e.kind === "POINT" || !near(e, p, tolerance)) continue;
    const q = e.kind === "LINE" ? foot(e, p) : onCircle(e, angle(sub(p, e.center)));
    if (!q || (e.kind !== "LINE" && !onArc(e, q))) continue;
    const d = distance(q, p);
    if (d <= tolerance) {
      tolerance = d;
      result = e.id;
    }
  }
  return result;
}
export function snapPoint(
  entities: Entity[],
  p: Point,
  r: number,
  draft: Point[] = [],
  includeOrigin = true,
  base = draft.at(-1),
) {
  let best: SnapHit | undefined,
    score = Infinity;
  const candidate = (q: Point, label: string, e?: Entity, anchor?: string, penalty = 0) => {
    const d = distance(q, p);
    if (d > r) return;
    const cost = d + penalty * r;
    const supportId = anchor && !e?.alternatives && e?.id.startsWith("projected-") ? e.id : undefined;
    if (best?.supportId && supportId && best.supportId !== supportId && distance(q, best.point) < 1e-8) {
      best.supportId = undefined;
      best.anchor = undefined;
      return;
    }
    if (cost < score) {
      score = cost;
      best = {
        point: q,
        label,
        supportId,
        anchor: supportId ? anchor : undefined,
        direction: e?.kind === "LINE" ? sub(e.end, e.start) : undefined,
      };
    }
  };
  const local: { entity: Entity; distance: number }[] = [];
  draft.forEach((q) => candidate(q, "端点"));
  for (const e of entities) {
    if (e.kind === "POINT") {
      candidate(e.point, e.snapLabel ?? "点");
      continue;
    }
    if (e.kind === "CIRCLE" || e.kind === "ARC") candidate(e.center, "圆心", e, "CENTER");
    if (!near(e, p, r)) continue;
    let nearest: Point | undefined;
    if (e.kind === "LINE") {
      if (e.sampled) {
        // Sampling chords do not imply real vertices, midpoints, or directions.
        const q = foot(e, p);
        if (q) candidate(q, "近似点", undefined, undefined, 0.85);
        continue;
      }
      const domain = e.domain?.kind === "LINE" ? e.domain : e;
      if (incident(e, domain.start)) candidate(domain.start, "端点", e, lineRole(domain, true));
      if (incident(e, domain.end)) candidate(domain.end, "端点", e, lineRole(domain, false));
      const middle = mid(domain.start, domain.end);
      if (incident(e, middle)) candidate(middle, "中点", e, "MID");
      nearest = foot(e, p);
      const q = base && foot(e, base);
      if (q && base && distance(q, base) > 1e-8) candidate(q, "垂足");
    } else {
      const domain = e.domain ?? e;
      if (domain.kind === "ARC") {
        const first = onCircle(domain, domain.startAngle),
          last = onCircle(domain, domain.endAngle),
          middle = onCircle(domain, (domain.startAngle + domain.endAngle) / 2);
        if (incident(e, first)) candidate(first, "端点", e, "ARC_START");
        if (incident(e, last)) candidate(last, "端点", e, "ARC_END");
        if (incident(e, middle)) candidate(middle, "弧中点");
      }
      for (const t of Object.values(quadrants)) {
        const q = onCircle(e, t + (e.basis ?? 0));
        if (onArc(e, q)) candidate(q, "象限点");
      }
      nearest = onCircle(e, angle(sub(p, e.center)));
      if (!onArc(e, nearest)) nearest = undefined;
      if (base) {
        const t = angle(sub(base, e.center)),
          d = distance(e.center, base);
        if (d > e.radius) {
          for (const k of [-1, 1]) {
            const q = onCircle(e, t + k * Math.acos(e.radius / d));
            if (onArc(e, q)) candidate(q, "切点");
          }
        }
        if (d > 1e-8)
          for (const a of [t, t + Math.PI]) {
            const q = onCircle(e, a);
            if (onArc(e, q) && distance(base, q) > 1e-8) candidate(q, "垂足");
          }
      }
    }
    if (nearest) candidate(nearest, "最近点", e, undefined, 0.75);
    local.push({ entity: e, distance: nearest ? distance(nearest, p) : r });
  }
  local.sort((a, b) => a.distance - b.distance || a.entity.id.localeCompare(b.entity.id));
  for (let i = 0; i < Math.min(64, local.length); i++)
    for (let j = 0; j < i; j++)
      for (const q of intersections(local[i].entity, local[j].entity)) candidate(q, "交点");
  if (includeOrigin) candidate(origin, "原点");
  return best;
}

export function windowSelection(entities: Entity[], a: Point, b: Point, tolerance = 1e-8) {
  const left = Math.min(a.x, b.x) - tolerance,
    right = Math.max(a.x, b.x) + tolerance,
    low = Math.min(a.y, b.y) - tolerance,
    high = Math.max(a.y, b.y) + tolerance;
  const inside = (p: Point) => p.x >= left && p.x <= right && p.y >= low && p.y <= high;
  const corners = [
    { x: left, y: low },
    { x: left, y: high },
    { x: right, y: high },
    { x: right, y: low },
  ];
  const edges = corners.map(
    (start, i): Line => ({ start, end: corners[(i + 1) % 4], id: "", layerId: "", kind: "LINE" }),
  );
  const groups = new Map<string, boolean>();
  const crossing = a.x > b.x;
  for (const e of entities) {
    const key = objectKey(e.id);
    const hit = crossing
      ? handles(e).some(inside) || edges.some((l) => intersections(l, e).length > 0)
      : handles(e).every(inside);
    const prev = groups.get(key);
    groups.set(key, crossing ? !!prev || hit : prev !== false && hit);
  }
  return [...groups].filter(([, hit]) => hit).map(([key]) => key);
}

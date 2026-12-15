import type { Stroke } from "./vectors";
import {
  mid,
  type Point,
  type Entity,
  type Tool,
  sub,
  angle,
  distance,
  fmt,
  polar,
  add,
  cross,
  unit,
  normal,
  mul,
} from "./model";

export type Guide = { from: Point; to: Point };
export type Alignment = { point: Point; guides: Guide[] };

// Tolerance is supplied by the viewport, in the coordinate system of the drag.
export function alignPoint(raw: Point, anchors: Point[], tolerance: number): Alignment {
  const point = { ...raw },
    guides: Guide[] = [];
  for (const k of ["x", "y"] as const) {
    let delta = tolerance,
      source: Point | undefined;
    for (const a of anchors) {
      const d = Math.abs(a[k] - raw[k]);
      if (d < delta) {
        source = a;
        delta = d;
      }
    }
    if (source) {
      point[k] = source[k];
      guides.push({ from: source, to: point });
    }
  }
  return { point, guides };
}
// Directional tracking uses a line direction, never a fabricated point on its extension.
export function lineTracking(raw: Point, base: Point, directions: Point[], tolerance: number) {
  if (distance(raw, base) < tolerance * 3) return;
  let best: { label: string; point: Point } | undefined;
  for (const direction of directions) {
    const u = unit(direction);
    for (const [label, v] of [
      ["垂直", normal(u)],
      ["平行", u],
    ] as const) {
      const off = cross(v, sub(raw, base));
      if (Math.abs(off) < tolerance) {
        tolerance = Math.abs(off);
        best = { label, point: sub(raw, mul(normal(v), off)) };
      }
    }
  }
  return best;
}
export function track(
  raw: Point,
  base: Point | undefined,
  acquired: Point[],
  radius: number,
  ortho: boolean,
  polarMode: boolean,
): Alignment {
  if (!base) return alignPoint(raw, acquired, radius);
  const v = sub(raw, base);
  if (ortho) {
    const point = Math.abs(v.x) > Math.abs(v.y) ? { ...raw, y: base.y } : { ...raw, x: base.x };
    return { point, guides: [{ from: base, to: point }] };
  }
  const result = alignPoint(raw, [base, ...acquired], radius);
  if (!result.guides.length && polarMode && distance(base, raw) > radius * 2) {
    const step = Math.PI / 4,
      t = Math.round(angle(v) / step) * step,
      point = add(base, polar(distance(base, raw), t));
    if (distance(point, raw) < radius) return { point, guides: [{ from: base, to: point }] };
  }
  return result;
}
export function dynamicReadout(tool: Tool, points: Point[], p: Point, target?: Entity) {
  const a = points.at(-1);
  if (tool === "offset" && target && target.kind !== "POINT") {
    const delta =
      target.kind === "LINE"
        ? cross(unit(sub(target.end, target.start)), sub(p, target.start))
        : distance(target.center, p) - target.radius;
    return "偏移 " + fmt(delta) + " mm";
  }
  if (!a || tool === "select") return "";
  const v = sub(p, a),
    degrees = fmt((angle(v) * 180) / Math.PI) + "°";
  if (tool === "rotate") return "旋转 " + degrees;
  if (tool === "mirror") return "镜像轴 " + degrees;
  if (tool === "rectangle") return fmt(Math.abs(v.x)) + " × " + fmt(Math.abs(v.y)) + " mm";
  if (tool === "circle") return "R " + fmt(distance(a, p)) + " mm";
  return fmt(distance(a, p)) + " mm  ∠ " + degrees;
}
// Hit-test the actual geometry of each subpath. Text uses browser font metrics.
const leaders = new WeakMap<SVGGElement, Stroke[]>();
export function dimensionHitTarget(strokes: Stroke[]) {
  return (node: SVGGElement | null) => {
    if (node) leaders.set(node, strokes);
  };
}
function strokeHits(s: Stroke, m: DOMMatrix, box: DOMRect) {
  const screen = (p: Point) => new DOMPoint(p.x, p.y).matrixTransform(m);
  const a = screen(s.start),
    b = screen(s.end);
  if (!s.controls) return segmentHits(a, b, box);
  // Recursively reject the control hull before testing a quarter-pixel chord.
  function cubic(a: Point, c: Point, d: Point, b: Point, depth: number): boolean {
    if (
      Math.max(a.x, b.x, c.x, d.x) < box.left ||
      Math.min(a.x, b.x, c.x, d.x) > box.right ||
      Math.max(a.y, b.y, c.y, d.y) < box.top ||
      Math.min(a.y, b.y, c.y, d.y) > box.bottom
    )
      return false;
    const chord = sub(b, a),
      len = distance(a, b);
    if (
      !depth ||
      (len > 0 &&
        Math.max(Math.abs(cross(chord, sub(c, a))), Math.abs(cross(chord, sub(d, a)))) <= len * 0.25)
    )
      return segmentHits(a, b, box);
    const ac = mid(a, c),
      cd = mid(c, d),
      db = mid(d, b),
      left = mid(ac, cd),
      right = mid(cd, db),
      center = mid(left, right);
    return cubic(a, ac, left, center, depth - 1) || cubic(center, right, db, b, depth - 1);
  }
  return cubic(a, screen(s.controls[0]), screen(s.controls[1]), b, 12);
}
export function annotationWindow(svg: SVGSVGElement, a: Point, b: Point) {
  const base = svg.getBoundingClientRect();
  const l = base.left + Math.min(a.x, b.x) - 0.5,
    r = base.left + Math.max(a.x, b.x) + 0.5,
    t = base.top + Math.min(a.y, b.y) - 0.5,
    bottom = base.top + Math.max(a.y, b.y) + 0.5;
  const hits: string[] = [];
  for (const node of svg.querySelectorAll<SVGGraphicsElement>(
    "[data-note], [data-dimension], [data-border]",
  )) {
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    if (node.dataset.border) {
      const inside = rect.left >= l && rect.right <= r && rect.top >= t && rect.bottom <= bottom;
      if (
        inside ||
        (b.x < a.x && rect.right >= l && rect.left <= r && rect.bottom >= t && rect.top <= bottom)
      )
        hits.push("frame:" + node.dataset.border);
      continue;
    }
    let hit = rect.left >= l && rect.right <= r && rect.top >= t && rect.bottom <= bottom;
    if (!hit && b.x < a.x) {
      const intersects = (q: DOMRect) => q.right >= l && q.left <= r && q.bottom >= t && q.top <= bottom;
      if (!intersects(rect)) continue;
      const text = node.hasAttribute("data-note") ? node : node.querySelector("text");
      if (text) {
        const transform = text.getScreenCTM();
        if (transform && intersects(text.getBoundingClientRect())) {
          const bounds = text.getBBox();
          const corners = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ].map(([x, y]) =>
            new DOMPoint(bounds.x + x * bounds.width, bounds.y + y * bounds.height).matrixTransform(
              transform,
            ),
          );
          const box = new DOMRect(l, t, r - l, bottom - t);
          const q = new DOMPoint(l, t).matrixTransform(transform.inverse());
          hit =
            corners.some((p, i) => segmentHits(p, corners[(i + 1) % 4], box)) ||
            (q.x >= bounds.x &&
              q.x <= bounds.x + bounds.width &&
              q.y >= bounds.y &&
              q.y <= bounds.y + bounds.height);
        }
      }
      if (!hit) {
        const matrix = node.getScreenCTM();
        const box = new DOMRect(l, t, r - l, bottom - t);
        hit = !!matrix && !!leaders.get(node as SVGGElement)?.some((s) => strokeHits(s, matrix, box));
      }
    }
    if (hit)
      hits.push(node.hasAttribute("data-note") ? "note:" + node.dataset.note : node.dataset.dimension!);
  }
  return hits;
}
function segmentHits(a: Point, b: Point, q: DOMRect) {
  let lo = 0,
    hi = 1;
  for (const k of ["x", "y"] as const) {
    const delta = b[k] - a[k],
      min = k === "x" ? q.left : q.top,
      max = k === "x" ? q.right : q.bottom;
    if (!delta) {
      if (a[k] < min || a[k] > max) return false;
      continue;
    }
    const u = (min - a[k]) / delta,
      v = (max - a[k]) / delta;
    lo = Math.max(lo, Math.min(u, v));
    hi = Math.min(hi, Math.max(u, v));
  }
  return lo <= hi;
}

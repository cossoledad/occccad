import { centerStrokes } from "./construction";
import { measurement } from "./measure";
import {
  projectionOwner,
  detachedItems,
  type Drawing,
  type Entity,
  type Dimension,
  type Point,
  type Layer,
  add,
  angle,
  sub,
  mul,
  distance,
  unit,
  normal,
  polar,
  fmt,
  cross,
  tau,
} from "./model";

export type Stroke = {
  start: Point;
  end: Point;
  arc?: { center: Point; radius: number; startAngle: number; endAngle: number };
  controls?: [Point, Point];
};
export type Mark = {
  strokes: Stroke[];
  alignment?: Stroke[];
  text?: { position: Point; value: string; size: number };
};
export type Graphic = { detached?: boolean; id: string; layer: Layer; mark: Mark };

function curve(center: Point, r: number, start: number, sweep: number): Stroke[] {
  const count = Math.ceil(Math.abs(sweep) / (Math.PI / 4)),
    step = sweep / count,
    k = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, i) => {
    const a = polar(r, start + i * step),
      b = polar(r, start + (i + 1) * step);
    const p = add(center, a),
      q = add(center, b);
    return { start: p, end: q, controls: [add(p, mul(normal(a), k)), sub(q, mul(normal(b), k))] };
  });
}
export function entityMark(e: Entity, scale: number): Mark {
  if (e.construction && (e.kind === "LINE" || e.kind === "POINT"))
    return { strokes: centerStrokes(e, scale) };
  if (e.kind === "LINE") return { strokes: [{ start: e.start, end: e.end }] };
  if (e.kind === "POINT") return { strokes: curve(e.point, 0.4 / scale, 0, tau) };
  return {
    strokes: curve(e.center, e.radius, e.startAngle, e.kind === "CIRCLE" ? tau : e.endAngle - e.startAngle),
  };
}
export function dimensionMark(source: Entity, d: Dimension, scale: number, second?: Entity): Mark {
  const e = measurement(source, d, second);
  if (!e) return { strokes: [] };
  const view = (x: Entity) => x.construction?.viewId ?? projectionOwner(x.id);
  const factor = source.construction?.scale ?? source.sourceScale;
  const local = factor && factor > 0 && (!second || view(source) === view(second));
  const paper = !local && (factor || second?.sourceScale || second?.construction?.scale);
  const suffix = paper ? " (P)" : source.isometric || source.construction?.iso ? " (ISO)" : "";
  const length = (n: number) => fmt(n * (local ? scale / factor! : paper ? scale : 1)) + suffix;
  const strokes: Stroke[] = [];
  let alignment: Stroke[] | undefined;
  const u = 1 / scale,
    size = 3.5 * u;
  const line = (start: Point, end: Point) => strokes.push({ start, end });
  const arrow = (p: Point, dir: Point) => {
    const foot = add(p, mul(dir, 2.65 * u)),
      v = mul(normal(dir), 0.52 * u);
    line(p, add(foot, v));
    line(p, sub(foot, v));
  };
  let value = "",
    position = d.position;
  if (e.kind === "ANGLE") {
    value = fmt((e.sweep * 180) / Math.PI) + "°" + suffix;
    const r = Math.max(6 * u, distance(position, e.center));
    const at = (t: number, radius = r) => add(e.center, polar(radius, t));
    const mid = e.start + e.sweep / 2;
    let gap = ((1.1 * value.length + 1) * u) / r;
    const outside = gap + (3 * u) / r > e.sweep / 2;
    if (outside) gap = 0;
    position = at(mid, r + (outside ? 3.5 * u : 0));
    for (const [i, t] of [e.start, e.start + e.sweep].entries()) {
      line(e.ends[i], at(t, r + 1.6 * u));
      arrow(at(t), polar((i ? -1 : 1) * (outside ? -1 : 1), t + Math.PI / 2));
    }
    alignment = [
      ...strokes,
      {
        start: at(e.start),
        end: at(e.start + e.sweep),
        arc: { center: e.center, radius: r, startAngle: e.start, endAngle: e.start + e.sweep },
      },
    ];
    for (const a of [e.start, mid + gap]) strokes.push(...curve(e.center, r, a, e.sweep / 2 - gap));
  } else if (e.kind === "LINE") {
    const axis = unit(sub(e.end, e.start)),
      n = normal(axis),
      len = distance(e.start, e.end);
    const off = cross(axis, sub(position, e.start)),
      shift = mul(n, off);
    const a = add(e.start, shift),
      b = add(e.end, shift);
    value = length(len);
    const along = cross(sub(position, a), n);
    const gap = u * (1.1 * value.length + 1.1);
    const left = along - gap,
      right = along + gap;
    const at = (t: number) => add(a, mul(axis, t));
    for (const [p, q] of [
      [e.start, a],
      [e.original, b],
    ]) {
      const offset = cross(axis, sub(q, p));
      if (Math.abs(offset) > 1e-7) line(p, add(q, mul(n, Math.sign(offset) * 1.6 * u)));
    }
    const outside = len < gap * 2 + 6 * u;
    arrow(a, mul(axis, outside ? -1 : 1));
    arrow(b, mul(axis, outside ? 1 : -1));
    const min = Math.min(outside ? -4 * u : 0, left),
      max = Math.max(len + (outside ? 4 * u : 0), right);
    alignment = [...strokes, { start: a, end: b }];
    if (left > min) line(at(min), at(left));
    if (right < max) line(at(right), at(max));
  } else {
    let dir = unit(sub(position, e.center));
    if (e.kind === "ARC") {
      const t = (angle(dir) - e.startAngle + tau * 2) % tau;
      if (t > e.endAngle - e.startAngle) dir = polar(1, (e.startAngle + e.endAngle) / 2);
    }
    const p = add(e.center, mul(dir, e.radius)),
      leader = unit(sub(position, p));
    value = (d.kind === "DIAMETER" ? "Ø" : "R") + length(e.radius * (d.kind === "DIAMETER" ? 2 : 1));
    arrow(p, leader);
    const gap = u * (1.1 * value.length + 1);
    alignment = [...strokes, { start: p, end: position }];
    if (distance(p, position) > gap) line(p, sub(position, mul(leader, gap)));
  }
  return { strokes, alignment, text: { position, size, value } };
}
export function graphics(m: Drawing, supports: Entity[] = []): Graphic[] {
  const layers = new Map(m.layers.filter((l) => !l.hidden).map((l) => [l.id, l]));
  const entities = new Map([...supports, ...m.entities].map((e) => [e.id, e]));
  const result: Graphic[] = [];
  const lost = detachedItems(m);
  for (const e of m.entities) {
    const layer = layers.get(e.layerId);
    if (layer) result.push({ detached: lost.has(e.id), id: e.id, layer, mark: entityMark(e, m.sheet.scale) });
  }
  for (const d of m.dimensions) {
    const e = d.frozen?.[0] ?? entities.get(d.entityId),
      layer = layers.get(d.layerId);
    if (e && layer) {
      const mark = dimensionMark(e, d, m.sheet.scale, d.frozen?.[1] ?? entities.get(d.secondId ?? ""));
      if (mark.text)
        result.push({
          detached: lost.has(d.id),
          id: d.id,
          layer,
          mark,
        });
    }
  }
  return result;
}

const num = (n: number) => String(Number(n.toFixed(6)));
export function path(strokes: Stroke[], map: (p: Point) => Point) {
  const point = (p: Point) => {
    const t = map(p);
    return num(t.x) + " " + num(t.y);
  };
  let last = "";
  return strokes
    .map((s) => {
      const a = point(s.start),
        b = point(s.end);
      const move = a === last ? "" : "M" + a;
      last = b;
      const ctrl = s.controls?.map(point).join(" ");
      return move + (ctrl ? "C" + ctrl + " " + b : "L" + b);
    })
    .join("");
}

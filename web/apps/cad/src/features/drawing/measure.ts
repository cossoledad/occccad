import {
  type Entity,
  type Line,
  type Point,
  type Dimension,
  angle,
  sub,
  add,
  unit,
  mul,
  cross,
  anchor,
  dimKind,
  distance,
} from "./model";
export type Mode = "A" | "X" | "Y" | "R" | "D";
const modPi = (a: number) => (a + Math.PI * 2) % Math.PI;
const dir = (line: Line) => unit(sub(line.end, line.start));
// A dimension references the infinite support. Limit extension ink to
// the gap between the dimension and the nearest point of the finite line.
function closest(line: Line, p: Point) {
  const u = dir(line),
    v = sub(p, line.start);
  const length = distance(line.start, line.end);
  return add(line.start, mul(u, Math.max(0, Math.min(length, v.x * u.x + v.y * u.y))));
}
const intersection = (a: Line, b: Line) =>
  add(a.start, mul(dir(a), cross(sub(b.start, a.start), dir(b)) / cross(dir(a), dir(b))));
export function dimensionFor(inputs: Entity[], position: Point, mode: Mode = "A"): Dimension | undefined {
  let [a, b] = inputs;
  if (!a || inputs.length > 2 || (b && a.id === b.id)) return;
  let kind: Dimension["kind"];
  if (!b) {
    if (a.kind === "POINT") return;
    kind =
      a.kind === "LINE"
        ? mode === "X" || mode === "Y"
          ? mode
          : "LENGTH"
        : mode === "R"
          ? "RADIUS"
          : mode === "D"
            ? "DIAMETER"
            : dimKind(a);
  } else if (a.kind === "LINE" && b.kind === "LINE" && Math.abs(cross(dir(a), dir(b))) > 1e-8) {
    const vertex = intersection(a, b);
    const from = angle(dir(a));
    if (modPi(angle(sub(position, vertex)) - from) > modPi(angle(dir(b)) - from)) [a, b] = [b, a];
    kind = "ANGLE";
  } else kind = a.kind !== "LINE" && b.kind !== "LINE" && (mode === "X" || mode === "Y") ? mode : "DISTANCE";
  return { id: "", layerId: "", entityId: a.id, secondId: b?.id, position, kind };
}
export function measurement(a: Entity, d: Dimension, b?: Entity) {
  if (d.secondId && !b) return;
  if (d.kind === "ANGLE") {
    if (a.kind !== "LINE" || b?.kind !== "LINE" || Math.abs(cross(dir(a), dir(b))) <= 1e-8) return;
    const center = intersection(a, b);
    let start = angle(dir(a));
    const sweep = modPi(angle(dir(b)) - start);
    if (Math.cos(angle(sub(d.position, center)) - start - sweep / 2) < 0) start += Math.PI;
    return {
      kind: "ANGLE" as const,
      center,
      start,
      sweep,
      ends: [closest(a, d.position), closest(b, d.position)],
    };
  }
  if (!b && (a.kind === "CIRCLE" || a.kind === "ARC")) return a;
  let start: Point, end: Point, extension: Point | undefined;
  if (!b && a.kind === "LINE") {
    start = a.start;
    end = a.end;
  } else if (b) {
    if (a.kind !== "LINE" && b.kind === "LINE") [a, b] = [b, a];
    if (a.kind === "LINE") {
      if (b.kind === "LINE" && Math.abs(cross(dir(a), dir(b))) > 1e-8) return;
      start = b.kind === "LINE" ? closest(b, d.position) : anchor(b);
      extension = closest(a, d.position);
      const n = dir(a),
        v = sub(start, a.start);
      end = add(a.start, mul(n, n.x * v.x + n.y * v.y));
    } else {
      start = anchor(a);
      end = anchor(b);
    }
  } else return;
  const original = extension ?? end;
  if (d.kind === "X") end = { ...end, y: start.y };
  if (d.kind === "Y") end = { ...end, x: start.x };
  if (distance(start, end) < 1e-7) return;
  return { kind: "LINE" as const, start, end, original };
}

import { anchorPosition } from "./picking";
import {
  type AnchorRole,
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
function operand(e: Entity | undefined, role?: AnchorRole): Entity | undefined {
  if (!role || !e) return e;
  const point = anchorPosition(e, role);
  if (point) return { kind: "POINT", id: e.id, layerId: e.layerId, point };
}
export function dimensionFor(
  inputs: Entity[],
  position: Point,
  mode: Mode = "A",
  roles: (AnchorRole | undefined)[] = [],
): Dimension | undefined {
  let a = operand(inputs[0], roles[0]),
    b = operand(inputs[1], roles[1]);
  if (
    !a ||
    inputs.length > 2 ||
    (inputs[1] && !b) ||
    (b && a.id === b.id && (!roles[0] || !roles[1] || roles[0] === roles[1]))
  )
    return;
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
  // A second operand turns a selected circle or arc into a centre, even
  // when it was picked on the rim. Preserve explicit quadrant picks.
  const first = roles[0] ?? (b && "center" in a ? "CENTER" : undefined);
  const second = roles[1] ?? (b && "center" in b ? "CENTER" : undefined);
  return {
    ...(first ? { anchor: first } : {}),
    ...(second ? { secondAnchor: second } : {}),
    id: "",
    layerId: "",
    entityId: a.id,
    secondId: b?.id,
    position,
    kind,
  };
}
export function measurement(first: Entity, d: Dimension, second?: Entity) {
  let a = operand(first, d.anchor),
    b = operand(second, d.secondAnchor);
  if (!a || ((d.secondId || second || d.secondAnchor) && !b)) return;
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

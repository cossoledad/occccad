import { randomUUID } from "../../utils/random-uuid";

export type Point = { x: number; y: number };
export type Layer = {
  id: string;
  name: string;
  color: string;
  width: number;
  dashed: boolean;
  hidden: boolean;
  locked: boolean;
  noSnap?: boolean;
};
export type PaperNote = {
  rotation?: number;
  scaleFor?: string;
  align?: "left" | "center" | "right";
  id: string;
  text: string;
  position: Point;
  height: number;
};
export type Sheet = {
  fields?: Record<string, string>;
  omit?: string[];
  noFrame?: boolean;
  title?: string;
  notes?: PaperNote[];
  format: keyof typeof sizes;
  portrait: boolean;
  scale: number;
  center: Point;
};
export const constructionNames = {
  axis: "两点中心线",
  bisector: "边到边中心线",
  pitch3: "三点圆中心线",
  pitch2: "两点圆中心线",
  mark: "中心符号线",
  sharp: "虚拟交点",
};
export type ConstructionKind = keyof typeof constructionNames;
export type ConstructionInput = { entityId?: string; role?: AnchorRole; point?: Point };
export type Construction = {
  kind: ConstructionKind;
  inputs: ConstructionInput[];
  rotation?: number;
  alternate?: boolean;
  arms: number[];
  radius?: number;
  viewId?: string;
  scale?: number;
  iso?: boolean;
  detached?: boolean;
};
export const constructionTool = (tool: string): tool is ConstructionKind =>
  Object.hasOwn(constructionNames, tool);
export const pointConstruction = (tool: string) => tool === "axis" || tool === "pitch2" || tool === "pitch3";
type Item = {
  // Projection hit geometry only. Never copied to authored sheet objects.
  domain?: Entity;
  alternatives?: string[];
  sourceLabel?: string;
  related?: string;
  construction?: Construction;
  isometric?: boolean;
  basis?: number;
  sourceScale?: number;
  id: string;
  layerId: string;
};
export type Line = Item & { sampled?: boolean; kind: "LINE"; start: Point; end: Point };
export type Round = Item & {
  kind: "CIRCLE" | "ARC";
  center: Point;
  radius: number;
  startAngle: number;
  endAngle: number;
};
export type Entity = Line | Round | (Item & { kind: "POINT"; point: Point; snapLabel?: string });
// Only stable source references cross the command boundary. ink: is for unbound display strokes.
export const viewKey = (id: string) => "view:" + id;
export const supportKey = (view: string, raw: string) => "projected-" + view + ":" + raw;
export function projectionOwner(id: string) {
  if (id.startsWith("view:") || id.startsWith("ink:")) return id.split(":")[1];
  if (id.startsWith("projected-") && id.includes(":")) return id.slice(10, id.indexOf(":"));
}
export const objectKey = (id: string) => {
  const owner = projectionOwner(id);
  return owner ? viewKey(owner) : id;
};
export type AnchorRole =
  | "CENTER"
  | "MID"
  | "X_MIN"
  | "X_MAX"
  | "Y_MIN"
  | "Y_MAX"
  | "ARC_START"
  | "ARC_END"
  | "START"
  | "END"
  | "QUAD_E"
  | "QUAD_N"
  | "QUAD_W"
  | "QUAD_S";
export type Dimension = Item & {
  source?: {
    sketchId?: string;
    constraintId?: string;
    parameterId?: string;
    featureId?: string;
    secondParameterId?: string;
  };
  anchor?: AnchorRole;
  secondAnchor?: AnchorRole;
  frozen?: Entity[];
  entityId: string;
  secondId?: string;
  kind: "DISTANCE" | "ANGLE" | "X" | "Y" | "LENGTH" | "RADIUS" | "DIAMETER";
  position: Point;
};
export type Constraint = {
  detached?: boolean;
  id: string;
  kind: string;
  references: { entityId: string; subElement: string }[];
  value?: number;
};
export type DrawingUpdate = { revisionId: string; digest?: string };
export type Link = {
  end?: "START" | "END";
  anchor?: string;
  detached?: boolean;
  id: string;
  entityId: string;
  supportId: string;
  gap?: number;
};
export type DrawingView = {
  id: string;
  partId: string;
  revisionId: string;
  direction: import("./projection").Direction;
  position: Point;
  origin: Point;
  scale: number;
  rotation?: number;
  showHidden: boolean;
  showTangent?: boolean;
};
export type Frame = { lines: Line[]; text: PaperNote[] };
export type DrawingBook = { sheets: Drawing[] };
export type Drawing = {
  id: string;
  name: string;
  projectionLayers?: Layer[];
  views?: DrawingView[];
  links?: Link[];
  schemaVersion: 2;
  sheet: Sheet;
  entities: Entity[];
  dimensions: Dimension[];
  layers: Layer[];
  constraints: Constraint[];
};
export function detachedItems(
  scope: Pick<Drawing, "dimensions" | "links" | "constraints"> & Partial<Pick<Drawing, "entities">>,
) {
  const circles = new Set(scope.links?.filter((l) => l.detached).map((l) => l.entityId));
  for (const e of scope.entities ?? []) if (e.construction?.detached) circles.add(e.id);
  const ids = new Set(circles);
  for (const c of scope.constraints ?? [])
    if (c.detached) {
      ids.add(c.id);
      for (const r of c.references) if (!projectionOwner(r.entityId)) ids.add(r.entityId);
    }
  for (const dim of scope.dimensions) {
    if (dim.frozen || circles.has(dim.entityId) || circles.has(dim.secondId ?? "")) ids.add(dim.id);
  }
  return ids;
}
export const projectionInk = (m: Drawing): Layer[] =>
  m.projectionLayers ?? [
    {
      id: "projection-hidden",
      name: "投影虚线",
      color: "#63788e",
      width: 0.25,
      dashed: true,
      locked: true,
      noSnap: false,
      hidden: false,
    },
    {
      id: "projection-visible",
      name: "投影轮廓",
      color: "#20364c",
      width: 0.5,
      dashed: false,
      locked: true,
      noSnap: false,
      hidden: false,
    },
  ];
export function rotated(p: Point, r: number): Point {
  const c = Math.cos(r),
    s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}
export const sizes = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
export const paper = (s: Sheet) => (s.portrait ? [...sizes[s.format]].reverse() : sizes[s.format]);
export const tau = 2 * Math.PI;
export const origin = { x: 0, y: 0 };
export const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Point, k: number) => ({ x: a.x * k, y: a.y * k });
export const mid = (a: Point, b: Point) => mul(add(a, b), 0.5);
export const norm = (p: Point) => Math.hypot(p.x, p.y);
export const distance = (a: Point, b: Point) => norm(sub(a, b));
export const unit = (p: Point) => (norm(p) ? mul(p, 1 / norm(p)) : { x: 1, y: 0 });
export const normal = (p: Point) => ({ x: -p.y, y: p.x });
export const polar = (r: number, t: number) => ({ x: r * Math.cos(t), y: r * Math.sin(t) });
export const angle = (p: Point) => Math.atan2(p.y, p.x);
export const fmt = (n: number) => String(Number(n.toFixed(3)));
export const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
export const onCircle = (c: Round, t: number) => add(c.center, polar(c.radius, t));
export const anchor = (e: Entity) =>
  e.kind === "LINE" ? mid(e.start, e.end) : e.kind === "POINT" ? e.point : e.center;
export const measure = (e: Entity) =>
  e.kind === "LINE"
    ? distance(e.start, e.end)
    : e.kind === "POINT"
      ? 0
      : e.radius * (e.kind === "CIRCLE" ? 2 : 1);
export const dimKind = (e: Entity): Dimension["kind"] =>
  e.kind === "LINE" ? "LENGTH" : e.kind === "CIRCLE" ? "DIAMETER" : "RADIUS";
export const newId = randomUUID;
export const toolNames = {
  ...constructionNames,
  select: "选择",
  line: "直线",
  rectangle: "矩形",
  circle: "圆",
  arc: "圆弧",
  point: "点",
  move: "移动",
  copy: "复制",
  rotate: "旋转",
  mirror: "镜像",
  stretch: "拉伸",
  offset: "偏移",
  trim: "修剪",
  extend: "延伸",
  dimension: "标注",
  erase: "删除",
};
export type Tool = keyof typeof toolNames;
export const aliases: Record<string, Tool> = {
  L: "line",
  LINE: "line",
  REC: "rectangle",
  RECTANG: "rectangle",
  C: "circle",
  CIRCLE: "circle",
  A: "arc",
  P: "point",
  M: "move",
  CO: "copy",
  RO: "rotate",
  MI: "mirror",
  S: "stretch",
  O: "offset",
  TR: "trim",
  EX: "extend",
  D: "dimension",
  DIM: "dimension",
  E: "erase",
};

export function parsePoint(text: string, base?: Point, cursor?: Point): Point | undefined {
  const source = text.trim().replace("，", ",");
  const relative = source.startsWith("@");
  if (relative && !base) return;
  const body = relative ? source.slice(1) : source;
  const parts = body.split(/[,<]/);
  if (parts.some((p) => !/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(p.trim()) || !Number.isFinite(Number(p)))) return;
  const [a, b] = parts.map(Number);
  if (parts.length === 1 && base && cursor && !relative && distance(base, cursor) > 1e-7 && a > 0)
    return add(base, mul(unit(sub(cursor, base)), a));
  if (parts.length !== 2) return;
  return add(relative ? base! : origin, body.includes("<") ? polar(a, (b * Math.PI) / 180) : { x: a, y: b });
}

export function geometry(tool: Tool, points: Point[], layerId: string): Entity[] {
  const [a, b, c] = points;
  const line = (start: Point, end: Point): Line => ({ kind: "LINE", start, end, layerId, id: "" });
  if (!a) return [];
  if (tool === "point") return [{ kind: "POINT", point: a, layerId, id: "" }];
  if (!b || distance(a, b) < 1e-7) return [];
  if (tool === "line") return points.slice(1).map((end, i) => line(points[i], end));
  if (tool === "rectangle") {
    if (Math.abs(a.x - b.x) < 1e-7 || Math.abs(a.y - b.y) < 1e-7) return [];
    const u = { x: a.x, y: b.y },
      v = { x: b.x, y: a.y };
    return [line(a, v), line(v, b), line(b, u), line(u, a)];
  }
  if (tool === "circle" || tool === "arc") {
    const startAngle = angle(sub(b, a));
    const sweep = c ? (angle(sub(c, a)) - startAngle + tau) % tau : tau;
    if (sweep < 1e-7 || (tool === "arc" && c && distance(a, c) < 1e-7)) return [];
    return [
      {
        kind: tool === "arc" && c ? "ARC" : "CIRCLE",
        center: a,
        radius: distance(a, b),
        startAngle: c ? startAngle : 0,
        endAngle: c ? startAngle + sweep : 0,
        layerId,
        id: "",
      },
    ];
  }
  return [];
}

export function translate(e: Entity, offset: Point): Entity {
  if (e.kind === "POINT") return { ...e, point: add(e.point, offset) };
  if (e.kind === "LINE") return { ...e, start: add(e.start, offset), end: add(e.end, offset) };
  return { ...e, center: add(e.center, offset) };
}
export function removeItems(m: Drawing, ids: Set<string>): Drawing {
  ids = new Set(ids);
  const removed = (id: string) => ids.has(objectKey(id));
  const dependents = new Map<string, string[]>();
  for (const e of m.entities)
    for (const r of e.construction?.inputs ?? []) {
      if (!r.entityId) continue;
      const key = objectKey(r.entityId);
      if (!dependents.has(key)) dependents.set(key, []);
      dependents.get(key)!.push(e.id);
    }
  for (const id of ids) for (const dependent of dependents.get(id) ?? []) ids.add(dependent);
  return {
    ...m,
    views: m.views?.filter((v) => !ids.has(viewKey(v.id))),
    links: m.links?.filter((l) => !ids.has(l.entityId) && !removed(l.supportId)),
    sheet: {
      ...m.sheet,
      omit: [
        ...new Set([
          ...(m.sheet.omit ?? []),
          ...[...ids].filter((id) => id.startsWith("frame:")).map((id) => id.slice(6)),
        ]),
      ],
      notes: m.sheet.notes?.filter(
        (n) => !ids.has("note:" + n.id) && !(n.scaleFor && ids.has(viewKey(n.scaleFor))),
      ),
    },
    entities: m.entities.filter((e) => !ids.has(e.id)),
    dimensions: m.dimensions.filter(
      (d) => !ids.has(d.id) && !removed(d.entityId) && (!d.secondId || !removed(d.secondId)),
    ),
    constraints: m.constraints.filter(
      (c) => !ids.has(c.id) && !c.references.some((r) => removed(r.entityId)),
    ),
  };
}

// Infer only exact relationships created by this operation, never join by proximity.
export function chainConstraints(items: Entity[], pinned: boolean[] = []): Constraint[] {
  // A horizontal segment equates two Y coordinates, a vertical one two Xs.
  // For each axis join vertices as we go, treating pinned coordinates as
  // already determined. This covers a run of segments between two pins too.
  const axes = { HORIZONTAL: new Map<number, number>(), VERTICAL: new Map<number, number>() };
  function independent(axis: keyof typeof axes, i: number) {
    const parent = axes[axis];
    function root(j: number) {
      while (parent.has(j)) j = parent.get(j)!;
      return pinned[j] ? -1 : j;
    }
    const a = root(i),
      b = root(i + 1 === pinned.length ? 0 : i + 1);
    if (a === b) return false;
    parent.set(Math.max(a, b), Math.min(a, b));
    return true;
  }
  const out: Constraint[] = [];
  for (const [i, line] of items.entries()) {
    if (line.kind !== "LINE") continue;
    const kind =
      line.start.x === line.end.x ? "VERTICAL" : line.start.y === line.end.y ? "HORIZONTAL" : undefined;
    if (kind && (!pinned.length || independent(kind, i)))
      out.push({ id: newId(), kind, references: [{ entityId: line.id, subElement: "WHOLE" }] });
    const prev = items[(i + items.length - 1) % items.length];
    if (prev !== line && prev.kind === "LINE" && distance(prev.end, line.start) < 1e-9)
      out.push({
        id: newId(),
        kind: "COINCIDENT",
        references: [
          { entityId: prev.id, subElement: "END" },
          { entityId: line.id, subElement: "START" },
        ],
      });
  }
  return out;
}

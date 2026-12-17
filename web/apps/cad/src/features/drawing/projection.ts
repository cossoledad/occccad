import { type Point, type Sheet, paper } from "./model";

export const directions = {
  FRONT: "主视",
  TOP: "俯视",
  RIGHT: "右视",
  LEFT: "左视",
  BOTTOM: "仰视",
  BACK: "后视",
  ISO: "轴测",
};
export type Direction = keyof typeof directions;
export type ProjectionEllipse = {
  center: Point;
  major: Point;
  minor: Point;
  start: number;
  end: number;
};
export function ellipseAnchors(e: ProjectionEllipse) {
  const points = [{ point: e.center, label: "椭圆中心" }];
  for (
    let i = Math.ceil((e.start - 1e-9) / (Math.PI / 2));
    i <= Math.floor((e.end + 1e-9) / (Math.PI / 2)) && points.length <= 4;
    i++
  ) {
    const t = (i * Math.PI) / 2;
    const { x, y } = e.center;
    points.push({
      point: {
        x: x + Math.cos(t) * e.major.x + Math.sin(t) * e.minor.x,
        y: y + Math.cos(t) * e.major.y + Math.sin(t) * e.minor.y,
      },
      label: "轴端点",
    });
  }
  return points;
}
export type ProjectionCurve = {
  candidates?: string[];
  sourceLabel?: string;
  related?: string;
  tangent?: boolean;
  hidden: boolean;
  supportId?: string;
} & (
  | { kind: "LINE" | "POLYLINE"; points: Point[]; ellipse?: ProjectionEllipse }
  | { kind: "CIRCLE" | "ARC"; center: Point; radius: number; startAngle: number; endAngle: number }
);
export type Suggestion = Pick<
  import("./model").Dimension,
  "entityId" | "secondId" | "anchor" | "secondAnchor"
> & {
  kind: import("./model").Dimension["kind"] | "PARAMETER";
  featureName?: string;
  unit?: string;
  expression?: string;
  unavailable?: boolean;
  hidden?: boolean;
  source: NonNullable<import("./model").Dimension["source"]>;
  value: number;
  name: string;
  sketchName?: string;
  datum?: boolean;
  reason?: string;
  equivalent?: string[];
};
export type SuggestionPage = {
  revisionId: string;
  direction: Direction;
  items: Suggestion[] | null;
  total: number;
};
export type Projection = {
  suggestions?: Suggestion[];
  revisionId: string;
  direction: Direction;
  supports?: ProjectionCurve[];
  curves: ProjectionCurve[];
};
type Path = { visible: string; hidden: string };
const xy = ({ x, y }: Point) => x + " " + y;
function commands(c: ProjectionCurve) {
  if ("points" in c) return "M" + c.points.map(xy).join("L");
  const r = c.radius;
  const at = (a: number) => xy({ x: c.center.x + r * Math.cos(a), y: c.center.y + r * Math.sin(a) });
  const arc = "A" + r + " " + r + " 0 ";
  if (c.kind === "CIRCLE") return "M" + at(0) + arc + "0 1 " + at(Math.PI) + arc + "0 1 " + at(0) + "Z";
  return (
    "M" + at(c.startAngle) + arc + (c.endAngle - c.startAngle > Math.PI ? 1 : 0) + " 1 " + at(c.endAngle)
  );
}

// Batch presentation paths by visibility. No path ordinal is a source reference.
export function projectionPaths(view: Projection, showTangent = false): Path {
  const visible: string[] = [],
    hidden: string[] = [];
  for (const c of view.curves) if (!c.tangent || showTangent) (c.hidden ? hidden : visible).push(commands(c));
  return { visible: visible.join(""), hidden: hidden.join("") };
}
export function projectionBounds(view: Projection) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  function include(x: number, y: number) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  for (const c of view.curves) {
    if ("points" in c) {
      for (const p of c.points) include(p.x, p.y);
      continue;
    }
    const {
      center: { x, y },
      radius: r,
    } = c;
    if (c.kind === "CIRCLE") {
      include(x - r, y - r);
      include(x + r, y + r);
      continue;
    }
    const at = (a: number) => include(x + r * Math.cos(a), y + r * Math.sin(a));
    at(c.startAngle);
    at(c.endAngle);
    const step = Math.PI / 2;
    for (let i = Math.ceil(c.startAngle / step); i * step < c.endAngle; i++) at(i * step);
  }
  return { center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, width: maxX - minX, height: maxY - minY };
}
export function projectionLayout(
  views: Projection[],
  sheet: Sheet,
  scale: number,
  shift: Point = { x: 0, y: 0 },
) {
  const [width, height] = paper(sheet);
  const bounds = views.map(projectionBounds);
  if (!bounds.length) return [];
  const left = Math.max(bounds[0].width, bounds[1]?.width ?? 0) * scale;
  const right = (bounds[2]?.width ?? 0) * scale;
  const upper = Math.max(bounds[0].height, bounds[2]?.height ?? 0) * scale;
  const lower = (bounds[1]?.height ?? 0) * scale;
  const gap = 14;
  const cx = shift.x + width / 2 - (bounds[2] ? right + gap : 0) / 2;
  const cy = -shift.y + height / 2 - (bounds[1] ? lower + gap : 0) / 2;
  return bounds.map(({ center, width: w, height: h }, i) => {
    const x = i === 2 ? cx + (left + right) / 2 + gap : cx;
    const y = i === 1 ? cy + (upper + lower) / 2 + gap : cy;
    return {
      x,
      y,
      center,
      overflow:
        x - (w * scale) / 2 < 0 ||
        x + (w * scale) / 2 > width ||
        y - (h * scale) / 2 < 0 ||
        y + (h * scale) / 2 > height,
    };
  });
}

import { projectionInk, add, sub, rotated, mul, type Point, type Drawing } from "./model";
import type { Projection, Direction } from "./projection";

// Screen pixels only. Export retains the physical layer weights in millimetres.
export const pixels = (width: number) => Math.max(1, width * 3);
export function lineBatch(root: Drawing, projections: Map<Direction, Projection>) {
  const data: number[] = [];
  for (const ink of projectionInk(root)) {
    if (ink.hidden) continue;
    const rgb = [1, 3, 5].map((k) => parseInt(ink.color.slice(k, k + 2), 16) / 255);
    for (const v of root.views ?? []) {
      if (ink.dashed && !v.showHidden) continue;
      const point = (p: Point) => add(v.position, mul(rotated(sub(p, v.origin), v.rotation ?? 0), v.scale));
      for (const curve of projections.get(v.direction)?.curves ?? []) {
        if (curve.tangent && !v.showTangent) continue;
        if (!("points" in curve) || !!curve.hidden !== !!ink.dashed) continue;
        for (let i = 1; i < curve.points.length; i++) {
          const a = point(curve.points[i - 1]),
            b = point(curve.points[i]);
          if (a.x !== b.x || a.y !== b.y)
            data.push(a.x, a.y, b.x, b.y, ...rgb, ink.dashed ? -pixels(ink.width) : pixels(ink.width));
        }
      }
    }
  }
  return new Float32Array(data);
}

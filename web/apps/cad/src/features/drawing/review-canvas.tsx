import { PlanarSurface, PlanarPath, usePlanarViewport } from "../../cad/viewport2d/planar-viewport";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { type Drawing, type Frame, paper } from "./model";
import { type Projection, type Direction } from "./projection";
import { frame, ProjectionScene } from "./view-scene";
import { handles } from "./picking";
import { sheetGeometry, toPaper } from "./sheet-geometry";
import { graphics, path } from "./vectors";
import { pixels } from "./stroke";

import type { ComparisonMode as ReviewMode } from "../../cad/overlay/comparison-modes";

type Scene = { page: Drawing; projections: Map<Direction, Projection> };
type Box = { x: number; y: number; width: number; height: number };
const removed = "#b4551a",
  added = "#00786c",
  neutral = "#8594a6";
function inkKey(c: Projection["curves"][number]) {
  return JSON.stringify([
    "points" in c ? c.points : [c.kind, c.center, c.radius, c.startAngle, c.endAngle],
    c.hidden,
    c.tangent,
  ]);
}
function detail(scene: Scene) {
  return graphics(scene.page, sheetGeometry(scene.page, scene.projections).supports);
}
// Compare only within the same view instance. Unbound HLR ink remains a visual
// overlay. Exact duplicate display strokes can be suppressed in both layers
// without ever being used as an annotation support.
const ReviewInk = memo(function ReviewInk({
  scene,
  other,
  old = false,
}: {
  scene: Scene;
  other?: Scene;
  old?: boolean;
}) {
  const { page, projections } = scene;
  const s = page.sheet;
  const peers = new Map(other?.page.views?.map((v) => [v.id, v]));
  const marks = new Map(other ? detail(other).map((g) => [g.id, g]) : []);
  return (
    <>
      {page.views?.map((v) => {
        const p = projections.get(v.direction);
        if (!p) return null;
        const peer = peers.get(v.id);
        const q =
          peer && peer.direction === v.direction && frame(peer) === frame(v)
            ? other?.projections.get(peer.direction)
            : undefined;
        const stable = new Set(
          q?.curves
            .filter((c) => (!c.hidden || peer?.showHidden) && (!c.tangent || peer?.showTangent))
            .map(inkKey),
        );
        const paths = new Map<boolean, Projection["curves"]>();
        for (const c of p.curves) {
          const same = !!other && !!q && (q === p || stable.has(inkKey(c)));
          if (old && same) continue;
          if (!paths.has(same)) paths.set(same, []);
          paths.get(same)!.push(c);
        }
        return (
          <g key={v.id} data-view={v.id} transform={frame(v)}>
            {[...paths].map(([same, curves]) => {
              return (
                <g key={String(same)} data-state={same ? "stable" : old ? "removed" : "current"}>
                  <ProjectionScene
                    root={page}
                    v={v}
                    p={{ ...p, curves }}
                    ink={!other ? undefined : same ? neutral : old ? removed : added}
                    removed={old}
                  />
                </g>
              );
            })}
          </g>
        );
      })}
      <g transform={`scale(${s.scale}) translate(${-s.center.x} ${-s.center.y})`}>
        {detail(scene).map((g) => {
          const { mark, layer, id } = g,
            peer = marks.get(id);
          const same = peer && JSON.stringify(g) === JSON.stringify(peer);
          if (old && (same || (mark.text && peer?.mark.text))) return null;
          const color = g.detached
            ? "#bc3724"
            : !other
              ? layer.color
              : same
                ? neutral
                : old
                  ? removed
                  : added;
          return (
            <g key={id} data-object={id} data-detached={g.detached || undefined}>
              <PlanarPath
                stroke={color}
                strokeDasharray={layer.dashed ? "8 4" : old ? "5 3" : undefined}
                strokeWidth={pixels(layer.width)}
                d={path(mark.strokes, (p) => p)}
              />
              {mark.text && !old && (
                <text
                  fill={color}
                  fontSize={mark.text.size}
                  transform={`translate(${mark.text.position.x} ${mark.text.position.y}) scale(1 -1)`}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {mark.text.value}
                </text>
              )}
            </g>
          );
        })}
      </g>
      {!old &&
        s.notes?.map((n) => (
          <text
            key={n.id}
            fontSize={n.height}
            fill="#233851"
            textAnchor={n.align === "right" ? "end" : n.align === "center" ? "middle" : "start"}
            transform={`translate(${n.position.x} ${n.position.y}) rotate(${((n.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
          >
            {n.text}
          </text>
        ))}
    </>
  );
});
function expand(b: Box): Box {
  const pad = Math.max(6, Math.max(b.width, b.height) * 0.08);
  return { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
}
export function ReviewCanvas({
  before,
  after,
  mode,
  border,
  locate,
}: {
  before: Scene;
  after: Scene;
  mode: ReviewMode;
  border?: Frame;
  locate?: { viewId: string; supportId: string };
}) {
  const [w, h] = paper(before.page.sheet);
  const camera = usePlanarViewport({ x: -w / 2, y: -h / 2, width: w, height: h });
  const ink = useRef<SVGGElement>(null);
  const setBox = camera.fit;
  const fit = () => {
    if (ink.current) setBox(expand(ink.current.getBBox()));
  };
  useLayoutEffect(() => {
    fit();
  }, [before.page.id]);
  useLayoutEffect(() => {
    if (!locate || !ink.current) return;
    // A lost support is normally missing in the candidate. Find it in the
    // original projection, including the particular view's rotation and scale.
    for (const scene of [before, after]) {
      const support = sheetGeometry(scene.page, scene.projections).supports.find(
        (e) => e.id === locate.supportId,
      );
      if (!support) continue;
      const points = handles(support).map((p) => toPaper(scene.page.sheet, p));
      const xs = points.map((p) => p.x),
        ys = points.map((p) => -p.y);
      const x = Math.min(...xs),
        y = Math.min(...ys);
      setBox(expand({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }));
      return;
    }
    const all = Array.from(ink.current.querySelectorAll<SVGGElement>("[data-object],[data-view]"));
    const target =
      all.find((n) => n.dataset.object === locate.supportId) ??
      all.find((n) => n.dataset.view === locate.viewId);
    const matrix = target?.getCTM(),
      parent = ink.current.getCTM();
    if (!target || !matrix || !parent) return;
    const t = parent.inverse().multiply(matrix),
      b = target.getBBox();
    const pts = [0, 1].flatMap((i) =>
      [0, 1].map((j) => t.transformPoint({ x: b.x + i * b.width, y: b.y + j * b.height })),
    );
    const x = pts.map((p) => p.x),
      y = pts.map((p) => p.y);
    setBox(
      expand({
        x: Math.min(...x),
        y: Math.min(...y),
        width: Math.max(...x) - Math.min(...x),
        height: Math.max(...y) - Math.min(...y),
      }),
    );
  }, [locate, before.page, before.projections, after.page, after.projections]);
  const content = useMemo(
    () =>
      mode === "整合对比" ? (
        <>
          <ReviewInk scene={before} other={after} old />
          <ReviewInk scene={after} other={before} />
        </>
      ) : (
        <ReviewInk scene={mode === "更新前" ? before : after} />
      ),
    [before.page, before.projections, after.page, after.projections, mode],
  );
  return (
    <div className="review-canvas">
      <PlanarSurface
        camera={camera}
        leftPan
        data-testid="update-comparison"
        data-mode={mode}
        onDoubleClick={fit}
      >
        <g fill="none" transform="scale(1 -1)">
          {!before.page.sheet.noFrame && border && (
            <g stroke="#bcc8d6" strokeWidth={0.2}>
              {border.lines.map((l) => (
                <line key={l.id} x1={l.start.x} y1={l.start.y} x2={l.end.x} y2={l.end.y} />
              ))}
              {border.text.map((n) => (
                <text
                  key={n.id}
                  transform={`translate(${n.position.x} ${n.position.y}) rotate(${((n.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
                  textAnchor={n.align === "center" ? "middle" : "start"}
                  stroke="none"
                  fill="#778999"
                  fontSize={n.height}
                >
                  {n.text}
                </text>
              ))}
            </g>
          )}
        </g>
        <g ref={ink} fill="none">
          <g transform="scale(1 -1)">{content}</g>
        </g>
      </PlanarSurface>
      <div>
        <button onClick={() => camera.zoom(1.25)} aria-label="放大">
          ＋
        </button>
        <button onClick={() => camera.zoom(0.8)} aria-label="缩小">
          −
        </button>
        <button onClick={fit}>适合图形</button>
      </div>
    </div>
  );
}

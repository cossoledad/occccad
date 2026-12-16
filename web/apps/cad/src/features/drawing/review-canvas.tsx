import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Drawing, type Frame, type Point, paper, projectionInk } from "./model";
import { type Projection, type Direction, projectionPaths } from "./projection";
import { frame } from "./view-scene";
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
            .map((c) => JSON.stringify(c)),
        );
        const paths = new Map<boolean, Projection["curves"]>();
        for (const c of p.curves) {
          const same = !!other && !!q && (q === p || stable.has(JSON.stringify(c)));
          if (old && same) continue;
          if (!paths.has(same)) paths.set(same, []);
          paths.get(same)!.push(c);
        }
        return (
          <g key={v.id} data-view={v.id} transform={frame(v)}>
            {[...paths].map(([same, curves]) => {
              const ps = projectionPaths({ ...p, curves }, v.showTangent);
              return (
                <g key={String(same)} data-state={same ? "stable" : old ? "removed" : "current"}>
                  {projectionInk(page).map((l) =>
                    l.hidden || (l.dashed && !v.showHidden) ? null : (
                      <path
                        key={l.id}
                        stroke={!other ? l.color : same ? neutral : old ? removed : added}
                        strokeWidth={pixels(l.width)}
                        strokeDasharray={l.dashed ? "8 4" : old ? "5 3" : undefined}
                        vectorEffect="non-scaling-stroke"
                        d={l.dashed ? ps.hidden : ps.visible}
                      />
                    ),
                  )}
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
              <path
                stroke={color}
                strokeDasharray={layer.dashed ? "8 4" : old ? "5 3" : undefined}
                vectorEffect="non-scaling-stroke"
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
  const [box, setBox] = useState<Box>({ x: -w / 2, y: -h / 2, width: w, height: h });
  const ink = useRef<SVGGElement>(null);
  const pan = useRef<{ id: number; at: Point; start: Box } | undefined>(undefined);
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
  const zoom = (factor: number, p = { x: box.x + box.width / 2, y: box.y + box.height / 2 }) => {
    if (box.width * factor < 0.05 || box.width * factor > 1e6) return;
    setBox({
      x: p.x + (box.x - p.x) * factor,
      y: p.y + (box.y - p.y) * factor,
      width: box.width * factor,
      height: box.height * factor,
    });
  };
  return (
    <div className="review-canvas">
      <svg
        data-testid="update-comparison"
        data-mode={mode}
        viewBox={[box.x, box.y, box.width, box.height].join(" ")}
        onDoubleClick={fit}
        onWheel={(e) => {
          const t = e.currentTarget.getScreenCTM();
          if (t)
            zoom(e.deltaY > 0 ? 1.16 : 1 / 1.16, t.inverse().transformPoint({ x: e.clientX, y: e.clientY }));
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pan.current = { id: e.pointerId, at: { x: e.clientX, y: e.clientY }, start: box };
        }}
        onLostPointerCapture={() => {
          pan.current = undefined;
        }}
        onPointerMove={(e) => {
          const a = pan.current,
            k = e.currentTarget.getScreenCTM()?.a;
          if (a?.id === e.pointerId && k)
            setBox({
              ...a.start,
              x: a.start.x + (a.at.x - e.clientX) / k,
              y: a.start.y + (a.at.y - e.clientY) / k,
            });
        }}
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
      </svg>
      <div>
        <button onClick={() => zoom(0.8)} aria-label="放大">
          ＋
        </button>
        <button onClick={() => zoom(1.25)} aria-label="缩小">
          −
        </button>
        <button onClick={fit}>适合图形</button>
      </div>
    </div>
  );
}

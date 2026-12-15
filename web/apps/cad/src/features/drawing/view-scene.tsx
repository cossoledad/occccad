import { sheetGeometry } from "./sheet-geometry";
import { pixels } from "./stroke";
import { memo, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { type Drawing, type DrawingView, viewKey, projectionInk } from "./model";
import {
  directions as viewDirections,
  type Projection,
  projectionBounds,
  projectionPaths,
  type Direction,
} from "./projection";
import { graphics, path } from "./vectors";

export function usePartHead(id?: string) {
  return useQuery({
    queryKey: ["drawing-head", id],
    queryFn: ({ signal }) => api.drawingSource(id!, signal),
    enabled: !!id,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
}
export function projectionQuery(id: string, revision: string, dir: Direction) {
  return {
    queryKey: ["part-projection", id, revision, dir],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const p = await api.previewPartProjection(id, revision, dir, signal);
      if (p.revisionId !== revision || p.direction !== dir) throw new Error("投影版本不匹配");
      return p;
    },
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  };
}
export function useProjections(root?: Drawing) {
  const first = root?.views?.[0];
  const directions = [...new Set(root?.views?.map((v) => v.direction))];
  const results = useQueries({
    queries: directions.map((dir) => projectionQuery(first!.partId, first!.revisionId, dir)),
  });
  const get = (key: Direction) => results.find((r) => !r.isError && r.data?.direction === key)?.data;
  const data = (Object.keys(viewDirections) as Direction[]).map(get);
  const projections = useMemo(() => {
    const map = new Map<Direction, Projection>();
    for (const p of data) if (p) map.set(p.direction, p);
    return map;
  }, data);
  return { projections, error: results.find((r) => r.isError), loading: results.some((r) => r.isPending) };
}

export function frame(v: DrawingView) {
  return `translate(${v.position.x} ${v.position.y}) rotate(${((v.rotation ?? 0) * 180) / Math.PI}) scale(${v.scale}) translate(${-v.origin.x} ${-v.origin.y})`;
}
function Detail({
  root,
  projections,
  ink,
}: {
  root: Drawing;
  projections: Map<Direction, Projection>;
  ink?: string;
}) {
  const items = graphics(root, sheetGeometry(root, projections).supports);
  return (
    <>
      {items.map(({ id, layer, mark }) => (
        <g key={id}>
          <path
            fill="none"
            stroke={ink ?? layer.color}
            strokeDasharray={layer.dashed ? "8 4" : undefined}
            vectorEffect="non-scaling-stroke"
            strokeWidth={pixels(layer.width)}
            d={path(mark.strokes, (p) => p)}
          />
          {mark.text && (
            <text
              transform={`translate(${mark.text.position.x} ${mark.text.position.y}) scale(1 -1)`}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={mark.text.size}
              fill={ink ?? layer.color}
            >
              {mark.text.value}
            </text>
          )}
        </g>
      ))}
    </>
  );
}
const Source = memo(function Source({
  root,
  v,
  p,
  ink,
}: {
  root: Drawing;
  v: DrawingView;
  p: Projection;
  ink?: string;
}) {
  const paths = useMemo(() => projectionPaths(p, v.showTangent), [p, v.showTangent]);
  const arcs = useMemo(
    () => projectionPaths({ ...p, curves: p.curves.filter((c) => !("points" in c)) }),
    [p],
  );
  return (
    <>
      {projectionInk(root).map((l) =>
        l.hidden || (l.dashed && !v.showHidden) ? null : (
          <g
            key={l.id}
            stroke={ink ?? l.color}
            strokeWidth={pixels(l.width)}
            strokeDasharray={l.dashed ? "8 4" : undefined}
          >
            <path
              className="drawing-ink-curves"
              vectorEffect="non-scaling-stroke"
              d={l.dashed ? arcs.hidden : arcs.visible}
            />
            <path
              className="drawing-ink-all"
              vectorEffect="non-scaling-stroke"
              data-ink={l.id}
              d={l.dashed ? paths.hidden : paths.visible}
            />
          </g>
        ),
      )}
    </>
  );
});
// Parent coordinates are paper millimetres about the sheet centre, Y up.
const ViewBoundary = memo(function ViewBoundary({ p, scale }: { p: Projection; scale: number }) {
  const b = projectionBounds(p);
  if (!Number.isFinite(b.width + b.height)) return null;
  const pad = 3 / scale;
  const rect = {
    x: b.center.x - b.width / 2 - pad,
    y: b.center.y - b.height / 2 - pad,
    width: b.width + 2 * pad,
    height: b.height + 2 * pad,
  };
  return (
    <>
      <rect {...rect} stroke="#6696c7" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      <rect
        {...rect}
        pointerEvents="stroke"
        data-view-boundary=""
        stroke="transparent"
        strokeWidth={10}
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
});
export function Views({
  root,
  projections,
  ink,
  showPaper = false,
  focused,
  selected,
}: {
  selected?: Set<string>;
  root: Drawing;
  showPaper?: boolean;
  focused?: string;
  projections: Map<Direction, Projection>;
  ink?: string;
}) {
  const s = root.sheet;
  return (
    <g fill="none" pointerEvents="none">
      {root.views?.map((v) => {
        const p = projections.get(v.direction);
        return (
          <g key={v.id} data-projection={v.direction} transform={frame(v)} data-owner={v.id}>
            {p && (v.id === focused || selected?.has(viewKey(v.id))) && (
              <ViewBoundary p={p} scale={v.scale} />
            )}
            {p && <Source root={root} p={p} v={v} ink={ink} />}
          </g>
        );
      })}
      {showPaper && (
        <g transform={`scale(${s.scale}) translate(${-s.center.x} ${-s.center.y})`}>
          <Detail root={root} projections={projections} ink={ink} />
        </g>
      )}
    </g>
  );
}

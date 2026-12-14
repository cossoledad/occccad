import { dimensionHitTarget } from "./precision";
import { scopedDimension } from "./model";
import { pixels } from "./stroke";
import { SupportTargets } from "./drawing-plane";
import { memo, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { type Drawing, type DrawingView, type Entity, sub, mul, rotated, projectionInk } from "./model";
import { type Projection, projectionBounds, projectionPaths, type Direction } from "./projection";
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
  const data = [get("FRONT"), get("TOP"), get("LEFT"), get("BOTTOM"), get("RIGHT"), get("BACK")];
  const projections = useMemo(() => {
    const map = new Map<Direction, Projection>();
    for (const p of data) if (p) map.set(p.direction, p);
    return map;
  }, data);
  return { projections, error: results.find((r) => r.isError), loading: results.some((r) => r.isPending) };
}

export function viewModel(root: Drawing, v: DrawingView): Drawing {
  return {
    id: root.id,
    name: root.name,
    schemaVersion: 1,
    sheet: {
      ...root.sheet,
      scale: v.scale,
      center: sub(v.origin, mul(rotated(v.position, -(v.rotation ?? 0)), 1 / v.scale)),
    },
    layers: root.layers,
    projectionLayers: root.projectionLayers,
    entities: v.entities,
    dimensions: v.dimensions,
    constraints: v.constraints,
    links: v.links,
  };
}
export function supportsFor(p?: Projection): Entity[] {
  const items: Entity[] = [];
  for (const c of p?.curves ?? []) {
    if (!c.supportId) continue;
    const base = { id: c.supportId, layerId: c.hidden ? "projection-hidden" : "projection-visible" };
    if (c.kind === "LINE") items.push({ ...base, kind: "LINE", start: c.points[0], end: c.points[1] });
    else if ("center" in c)
      items.push({
        ...base,
        kind: c.kind,
        center: c.center,
        radius: c.radius,
        startAngle: c.startAngle,
        endAngle: c.endAngle,
      });
  }
  return items;
}
export function availableSupports(items: Entity[], root: Drawing, showHidden: boolean, snapping = false) {
  const layers = projectionInk(root).filter(
    (l) => !l.hidden && (!l.dashed || showHidden) && (!snapping || !l.noSnap),
  );
  return items.filter((e) => layers.some((l) => l.id === e.layerId));
}
export function frame(v: DrawingView) {
  return `translate(${v.position.x} ${v.position.y}) rotate(${((v.rotation ?? 0) * 180) / Math.PI}) scale(${v.scale}) translate(${-v.origin.x} ${-v.origin.y})`;
}
const Detail = memo(function Detail({
  root,
  v,
  p,
  ink,
  interactive,
  selected,
}: {
  selected?: Set<string>;
  interactive?: boolean;
  root: Drawing;
  v?: DrawingView;
  p?: Projection;
  ink?: string;
}) {
  const model = v ? viewModel(root, v) : root;

  return (
    <>
      {graphics(model, supportsFor(p)).map(({ id, layer, mark, detached }) => {
        const key = interactive && mark.text ? scopedDimension(v?.id ?? "", id) : undefined;
        const color = key && selected?.has(key) ? "#1269ef" : detached ? "#bc4924" : (ink ?? layer.color);
        return (
          <g
            key={id}
            data-detached={detached || undefined}
            data-dimension={key}
            ref={key ? dimensionHitTarget(mark.strokes) : undefined}
            data-item={interactive ? id : undefined}
            data-owner={v?.id ?? ""}
          >
            {interactive && (
              <path
                fill="none"
                d={path(mark.strokes, (p) => p)}
                stroke="transparent"
                strokeWidth={11}
                vectorEffect="non-scaling-stroke"
                pointerEvents="stroke"
              />
            )}
            <path
              fill="none"
              stroke={color}
              strokeDasharray={layer.dashed ? "8 4" : undefined}
              vectorEffect="non-scaling-stroke"
              strokeWidth={pixels(layer.width)}
              d={path(mark.strokes, (p) => p)}
            />
            {mark.text && (
              <text
                transform={`translate(${mark.text.position.x} ${mark.text.position.y}) rotate(${(-(v?.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
                textAnchor="middle"
                dominantBaseline="central"
                pointerEvents={interactive ? "all" : "none"}
                fontSize={mark.text.size}
                fill={color}
              >
                {mark.text.value}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
});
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
  const paths = useMemo(() => projectionPaths(p), [p]);
  const arcs = useMemo(() => projectionPaths({ ...p, curves: p.curves.filter((c) => !("points" in c)) }), [p]);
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
const emptySelection = new Set<string>();
const OtherTargets = memo(function OtherTargets({ p, root, v }: { p: Projection; root: Drawing; v: DrawingView }) {
  const items = useMemo(() => availableSupports(supportsFor(p), root, v.showHidden), [p, root, v.showHidden]);
  return <SupportTargets supports={items} selected={emptySelection} scale={v.scale} />;
});
const ViewBoundary = memo(function ViewBoundary({ p, scale }: { p: Projection; scale: number }) {
  const b = projectionBounds(p);
  if (!Number.isFinite(b.width + b.height)) return null;
  const pad = 3 / scale;
  return (
    <rect
      data-view-boundary=""
      x={b.center.x - b.width / 2 - pad}
      y={b.center.y - b.height / 2 - pad}
      width={b.width + pad * 2}
      height={b.height + pad * 2}
      stroke="#6696c7"
      strokeDasharray="5 4"
      vectorEffect="non-scaling-stroke"
    />
  );
});
export function Views({
  root,
  active,
  projections,
  ink,
  showPaper = false,
  interactive = false,
  focused,
  selected,
}: {
  selected?: Set<string>;
  root: Drawing;
  showPaper?: boolean;
  focused?: string;
  interactive?: boolean;
  active?: string;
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
            {p && v.id === focused && <ViewBoundary p={p} scale={v.scale} />}
            {p && <Source root={root} p={p} v={v} ink={ink} />}
            {interactive && active !== v.id && p && <OtherTargets p={p} root={root} v={v} />}
            {active !== v.id && (
              <Detail selected={selected} interactive={interactive} root={root} v={v} p={p} ink={ink} />
            )}
          </g>
        );
      })}
      {(active || showPaper) && (
        <g transform={`scale(${s.scale}) translate(${-s.center.x} ${-s.center.y})`}>
          <Detail selected={selected} interactive={interactive} root={root} />
        </g>
      )}
    </g>
  );
}

import { memo, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { type Drawing, type DrawingView, type Entity, sub, mul, rotated, projectionInk } from "./model";
import { type Projection, projectionPaths, type Direction } from "./projection";
import { graphics, path } from "./vectors";

export function usePartHead(id?: string) {
  return useQuery({
    queryKey: ["drawing-head", id],
    queryFn: ({ signal }) => api.drawingSource(id!, signal),
    enabled: !!id,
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
  const projections = new Map<Direction, Projection>();
  for (const r of results) if (r.data && !r.isError) projections.set(r.data.direction, r.data);
  return { projections, error: results.find((r) => r.isError), loading: results.some((r) => r.isPending) };
}

export function viewModel(root: Drawing, v: DrawingView): Drawing {
  return {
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
    if (!c.supportId || c.hidden) continue;
    const base = { id: c.supportId, layerId: "" };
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
export function frame(v: DrawingView) {
  return `translate(${v.position.x} ${v.position.y}) rotate(${((v.rotation ?? 0) * 180) / Math.PI}) scale(${v.scale}) translate(${-v.origin.x} ${-v.origin.y})`;
}
const Detail = memo(function Detail({
  root,
  v,
  p,
  ink,
}: {
  root: Drawing;
  v?: DrawingView;
  p?: Projection;
  ink?: string;
}) {
  const model = v ? viewModel(root, v) : root;
  const s = model.sheet.scale;
  return (
    <>
      {graphics(model, supportsFor(p)).map(({ id, layer, mark }) => (
        <g key={id}>
          <path
            fill="none"
            stroke={ink ?? layer.color}
            strokeDasharray={layer.dashed ? `${4 / s} ${2 / s}` : undefined}
            strokeWidth={layer.width / s}
            d={path(mark.strokes, (p) => p)}
          />
          {mark.text && (
            <text
              transform={`translate(${mark.text.position.x} ${mark.text.position.y}) rotate(${(-(v?.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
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
  return (
    <>
      {projectionInk(root).map((l) =>
        l.hidden || (l.dashed && !v.showHidden) ? null : (
          <path
            key={l.id}
            data-ink={l.id}
            d={l.dashed ? paths.hidden : paths.visible}
            stroke={ink ?? l.color}
            strokeWidth={l.width / v.scale}
            strokeDasharray={l.dashed ? `${4 / v.scale} ${2 / v.scale}` : undefined}
          />
        ),
      )}
    </>
  );
});
// Parent coordinates are paper millimetres about the sheet centre, Y up.
export function Views({
  root,
  active,
  projections,
  ink,
  showPaper = false,
}: {
  root: Drawing;
  showPaper?: boolean;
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
          <g
            key={v.id}
            data-projection={v.direction}
            transform={frame(v)}
            opacity={active && v.id !== active ? 0.63 : 1}
          >
            {p && <Source root={root} p={p} v={v} ink={ink} />}
            {active !== v.id && <Detail root={root} v={v} p={p} ink={ink} />}
          </g>
        );
      })}
      {(active || showPaper) && (
        <g transform={`scale(${s.scale}) translate(${-s.center.x} ${-s.center.y})`}>
          <Detail root={root} />
        </g>
      )}
    </g>
  );
}

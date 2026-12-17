import { PlanarSurface, PlanarScene, usePlanarViewport } from "../../cad/viewport2d/planar-viewport";
import { useEffect, useMemo, useState } from "react";
import { Button, Select, Space, Switch } from "antd";
import { Quaternion, Vector3 } from "three";
import type { SpatialAnalysis, SpatialReport } from "../../cad/assembly/spatial-analysis";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { palette } from "../../design/visual-tokens";

type Plane = { label: string; axis: number; offset: number };
export function sectionViewGeometry(report: SpatialReport, plane: Plane) {
  const d = report.definition,
    inverse = new Quaternion().fromArray(d.frame.rotation).invert(),
    origin = new Vector3().fromArray(d.frame.translation),
    axes = [0, 1, 2].filter((a) => a !== plane.axis),
    tolerance = 1e-7 * Math.max(1, ...d.size);
  const local = (p: [number, number, number]) =>
    new Vector3().fromArray(p).sub(origin).applyQuaternion(inverse).toArray();
  const project = (p: number[]) => [p[axes[0]], -p[axes[1]]];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  const include = (p: number[]) => {
    const [x, y] = project(p);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    return `${x},${y}`;
  };
  const bodies = (report.geometry?.bodies ?? [])
    .filter((b) => b.complete)
    .map((b) => {
      let lines = "",
        fill = "";
      for (let i = 0; i < (b.segments?.length ?? 0); i += 2) {
        const pts = b.segments!.slice(i, i + 2).map(local);
        if (pts.every((p) => Math.abs(p[plane.axis] - plane.offset) <= tolerance))
          lines += `M${include(pts[0])}L${include(pts[1])}`;
      }
      for (let i = 0; i < (b.triangles?.length ?? 0); i += 3) {
        const pts = b.triangles!.slice(i, i + 3).map(local);
        if (pts.every((p) => Math.abs(p[plane.axis] - plane.offset) <= tolerance))
          fill += `M${include(pts[0])}L${include(pts[1])}L${include(pts[2])}Z`;
      }
      return { id: b.id, lines, fill };
    });
  return {
    bodies,
    bounds: Number.isFinite(x0)
      ? { x0, y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
      : undefined,
  };
}
export function SectionResultView({
  definition,
  report,
  onLocate,
}: {
  definition: SpatialAnalysis;
  report?: SpatialReport;
  onLocate: (id: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [selected, setSelected] = useState(0);
  const d = report?.definition ?? definition;
  useEffect(() => setSelected(0), [definition.sectionType]);
  const planes: Plane[] =
    d.sectionType === "PLANE"
      ? [{ label: "主平面", axis: 2, offset: 0 }]
      : d.sectionType === "SLICE"
        ? [-1, 1].map((s) => ({ label: s < 0 ? "反侧" : "正侧", axis: 2, offset: (s * d.size[2]) / 2 }))
        : ([0, 1, 2] as const).flatMap((axis) =>
            [-1, 1].map((s) => ({
              label: `${["U", "V", "W"][axis]}${s > 0 ? "+" : "−"}`,
              axis,
              offset: (s * d.size[axis]) / 2,
            })),
          );
  const index = Math.min(selected, planes.length - 1),
    geometry = useMemo(
      () =>
        report?.complete ? sectionViewGeometry(report, planes[index]) : { bodies: [], bounds: undefined },
      [report, index],
    );
  const batches = useMemo(
    () => geometry.bodies.map((b) => ({ ...b, stroke: palette.selected, width: 1.4, opacity: 0.16 })),
    [geometry],
  );
  const camera = usePlanarViewport({ x: 0, y: 0, width: 1, height: 1 }, definition.sectionType);
  const fitView = () => {
    const b = geometry.bounds;
    if (b)
      camera.fit({
        x: b.x0 - b.width * 0.075,
        y: b.y0 - b.height * 0.075,
        width: b.width * 1.15,
        height: b.height * 1.15,
      });
  };
  useEffect(() => {
    if (geometry.bounds) fitView();
  }, [geometry]);
  return (
    <>
      <Space>
        <span>截面视图</span>
        <Switch aria-label="截面视图" checked={open} onChange={setOpen} />
      </Space>
      <CommandDialog
        id="section-result"
        title="截面视图"
        open={open}
        size="L"
        footer={false}
        bodyClassName="section-result-body"
        scrollBody={false}
        onConfirm={() => setOpen(false)}
        onClose={() => setOpen(false)}
        onCancelPick={() => {
          return camera.finish(false);
        }}
      >
        <Space wrap>
          {planes.length > 1 && (
            <Select
              aria-label="查看截面"
              value={index}
              options={planes.map((p, value) => ({ value, label: p.label }))}
              onChange={(v) => {
                camera.finish(true);
                setSelected(v);
              }}
            />
          )}
          <Button size="small" onClick={() => camera.zoom(1.5)}>
            放大
          </Button>
          <Button size="small" onClick={() => camera.zoom(1 / 1.5)}>
            缩小
          </Button>
          <Button size="small" onClick={fitView}>
            适合
          </Button>
        </Space>
        <div className="section-result-canvas">
          <PlanarSurface
            camera={camera}
            role="img"
            aria-label="剖切二维视图"
            width="100%"
            height="100%"
            onDoubleClick={fitView}
            style={{ background: "var(--color-surface)", overflow: "hidden" }}
          >
            <PlanarScene batches={batches} locate={onLocate} />
          </PlanarSurface>
        </div>
      </CommandDialog>
    </>
  );
}

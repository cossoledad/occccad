import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Modal, Button, Alert, Spin } from "antd";
import { api } from "../../api/client";
import { type DrawingView, type Drawing, type DrawingUpdate, type Entity, fmt, paper, distance } from "./model";
import { useProjections, Views, supportsFor, frame } from "./view-scene";
import { directions } from "./projection";
import { entityMark, path, dimensionMark } from "./vectors";
function describe(e: Entity) {
  if (e.kind === "LINE")
    return "线长 " + fmt(distance(e.start, e.end)) + " · 起点 " + fmt(e.start.x) + ", " + fmt(e.start.y);
  if (e.kind === "POINT") return "";
  return (
    (e.kind === "CIRCLE" ? "Ø" + fmt(2 * e.radius) : "R" + fmt(e.radius)) +
    " · 圆心 " +
    fmt(e.center.x) +
    ", " +
    fmt(e.center.y)
  );
}
function changedMeasurements(
  root: Drawing,
  next: Drawing,
  old: ReturnType<typeof useProjections>,
  current: ReturnType<typeof useProjections>,
) {
  const changes: string[] = [];
  const values = (v: DrawingView, scene: typeof old) => {
    const sources = new Map(
      [...v.entities, ...supportsFor(scene.projections.get(v.direction))].map((e) => [e.id, e]),
    );
    return new Map(
      v.dimensions.map((d) => {
        const e = sources.get(d.entityId);
        return [d.id, e && dimensionMark(e, d, v.scale, sources.get(d.secondId ?? "")).text?.value];
      }),
    );
  };
  for (const v of root.views ?? []) {
    const after = next.views?.find((a) => a.id === v.id);
    if (!after) continue;
    const updated = values(after, current);
    for (const [id, a] of values(v, old)) {
      const b = updated.get(id);
      if (a && b && a !== b)
        changes.push(directions[v.direction] + "图　" + a + " → " + b + (b.endsWith("°") ? "" : " mm"));
    }
  }
  return changes;
}
type Props = {
  root: Drawing;
  id: string;
  version: string;
  revisionId: string;
  busy: boolean;
  close: () => void;
  accept: (u: DrawingUpdate) => void;
};
export function DrawingUpdateDialog({ id, root, version, revisionId, busy, accept, close }: Props) {
  const old = useProjections(root);
  const [repairs, setRepairs] = useState<Record<string, string>>({});
  const [width, height] = paper(root.sheet);
  const drawingUpdate = { revisionId, repairs };
  const preview = useQuery({
    queryKey: ["drawing-update", id, version, drawingUpdate],
    queryFn: ({ signal }) =>
      api.previewCommand(id, { type: "EDIT_DRAWING", versionId: version, drawingUpdate }, signal),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const data = preview.data,
    issue = data?.drawingIssues?.[0];
  // The domain preview evaluates every direction first. Fetch its display
  // paths only after it returns, sharing the immutable projection cache.
  const current = useProjections(data?.drawing);
  const v = root.views?.find((v) => v.id === issue?.viewId);
  const from = v && supportsFor(old.projections.get(v.direction)).find((e) => e.id === issue?.supportId);
  const candidates = v
    ? supportsFor(current.projections.get(v.direction)).filter((e) => e.kind === issue?.kind)
    : [];
  const replace = (value: string) => {
    if (issue && value) setRepairs({ ...repairs, [issue.viewId + "/" + issue.supportId]: value });
  };
  const loading = old.loading || current.loading || preview.isPending;
  const failed = preview.error || old.error || current.error;
  const changes = data?.drawing && !issue ? changedMeasurements(root, data.drawing, old, current) : [];
  const ready = data?.drawingDigest && !issue && !failed && !loading;
  return (
    <Modal
      open
      title="更新零件视图"
      width={920}
      onCancel={busy ? undefined : close}
      okText="接受更新"
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ disabled: !ready }}
      onOk={() => ready && accept({ ...drawingUpdate, digest: data!.drawingDigest })}
    >
      <div className="drawing-review">
        <div className="source-row">
          <span>
            <b style={{ color: "#bd6029" }}>原图</b>　/　<b style={{ color: "#006e75" }}>更新后</b>　
            {root.views?.length} 个视图
          </span>
          {Object.keys(repairs).length > 0 && (
            <Button disabled={busy} onClick={() => setRepairs({})}>
              重置重选
            </Button>
          )}
        </div>
        {failed ? (
          <Alert
            action={
              <Button onClick={() => void (old.error?.refetch() ?? current.error?.refetch() ?? preview.refetch())}>
                重试
              </Button>
            }
            type="warning"
            title={
              String(preview.error).includes("GAP_INVALID")
                ? "余量使半径无效，请先调整补绘圆。"
                : String(preview.error).includes("DIMENSION_INVALID")
                  ? "旧标注已无法测量，请检查两条线是否仍平行、相交或重合。"
                  : "不能更新，请检查来源实体、图层锁定及补绘约束。原图已保留。"
            }
          />
        ) : loading ? (
          <Spin />
        ) : (
          <>
            {issue && v && (
              <Alert
                type="warning"
                title={directions[v.direction] + "图有 " + data?.drawingIssues?.length + " 处引用需要重选"}
                description={
                  <>
                    <div>原边已消失、发生分割或无法唯一识别。{from && describe(from)}</div>
                    {candidates.length ? (
                      <span>在图上点选替代边</span>
                    ) : (
                      <span>没有可用的同类边，请先处理原标注或补绘关系。</span>
                    )}
                  </>
                }
              />
            )}
            {changes.length > 0 && <div className="measurement-changes">{changes.join("　·　")}</div>}
            <svg data-testid="update-comparison" viewBox={`0 0 ${width} ${height}`}>
              <g transform={`translate(${width / 2} ${height / 2}) scale(1 -1)`} fill="none">
                <g className="previous-view" opacity=".55">
                  <Views root={root} projections={old.projections} ink="#cd6826" />
                </g>
                {data?.drawing && <Views root={data.drawing} projections={current.projections} ink="#006e75" />}
                {v && (
                  <g transform={frame(v)}>
                    {from && (
                      <path
                        d={path(entityMark(from, v.scale).strokes, (p) => p)}
                        stroke="#d64020"
                        strokeWidth={1 / v.scale}
                      />
                    )}
                    {candidates.map((e) => (
                      <path
                        key={e.id}
                        className="repair-choice"
                        pointerEvents="stroke"
                        role="button"
                        tabIndex={0}
                        aria-label={"选择替代边 " + describe(e)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            replace(e.id);
                          }
                        }}
                        d={path(entityMark(e, v.scale).strokes, (p) => p)}
                        strokeWidth={3 / v.scale}
                        onClick={() => replace(e.id)}
                      >
                        <title>{describe(e)}</title>
                      </path>
                    ))}
                  </g>
                )}
              </g>
            </svg>
          </>
        )}
      </div>
    </Modal>
  );
}

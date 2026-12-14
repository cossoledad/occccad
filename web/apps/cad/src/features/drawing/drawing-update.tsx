import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { useQuery } from "@tanstack/react-query";
import { Modal, Button, Spin } from "antd";
import { api } from "../../api/client";
import { type DrawingView, type Drawing, type DrawingUpdate, paper } from "./model";
import { useProjections, Views, supportsFor } from "./view-scene";
import { directions } from "./projection";
import { dimensionMark } from "./vectors";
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
  const [width, height] = paper(root.sheet);
  const drawingUpdate = { revisionId };
  const preview = useQuery({
    queryKey: ["drawing-update", id, version, drawingUpdate],
    queryFn: ({ signal }) =>
      api.previewCommand(id, { type: "EDIT_DRAWING", versionId: version, drawingUpdate }, signal),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const data = preview.data;
  // The domain preview evaluates every direction first. Fetch its display
  // paths only after it returns, sharing the immutable projection cache.
  const current = useProjections(data?.drawing);
  const loading = old.loading || current.loading || preview.isPending;
  const failed = preview.error || old.error || current.error;
  useOperationFailureNotification(failed, "更新工程图");
  const changes = data?.drawing ? changedMeasurements(root, data.drawing, old, current) : [];
  const ready = data?.drawingDigest && !failed && !loading;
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
        </div>
        {failed ? (
          <Button onClick={() => void (old.error?.refetch() ?? current.error?.refetch() ?? preview.refetch())}>
            重试
          </Button>
        ) : loading ? (
          <Spin />
        ) : (
          <>
            {data?.drawingIssues?.length ? (
              <div className="measurement-changes">{data.drawingIssues.length} 处引用断连 · 断连对象不出图</div>
            ) : null}
            {changes.length > 0 && <div className="measurement-changes">{changes.join("　·　")}</div>}
            <svg data-testid="update-comparison" viewBox={`0 0 ${width} ${height}`}>
              <g transform={`translate(${width / 2} ${height / 2}) scale(1 -1)`} fill="none">
                <g className="previous-view" opacity=".55">
                  <Views root={root} projections={old.projections} ink="#cd6826" />
                </g>
                {data?.drawing && <Views root={data.drawing} projections={current.projections} ink="#006e75" />}
              </g>
            </svg>
          </>
        )}
      </div>
    </Modal>
  );
}

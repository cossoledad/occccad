import { useState } from "react";
import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { useQuery } from "@tanstack/react-query";
import { Select, Modal, Button, Spin } from "antd";
import { api } from "../../api/client";
import { type DrawingBook, type DrawingUpdate, type Frame } from "./model";
import { useProjections } from "./view-scene";
import { ComparisonModes, type ComparisonMode as ReviewMode } from "../../cad/overlay/comparison-modes";
import { ReviewCanvas } from "./review-canvas";
type Props = {
  book: DrawingBook;
  frames?: Record<string, Frame>;
  pageId: string;
  id: string;
  version: string;
  revisionId: string;
  busy: boolean;
  close: () => void;
  accept: (u: DrawingUpdate) => void;
};
export function DrawingUpdateDialog({
  id,
  book,
  frames,
  pageId,
  version,
  revisionId,
  busy,
  accept,
  close,
}: Props) {
  const pages = book.sheets.filter((s) => s.views?.length);
  const [sheetId, setSheetId] = useState(pageId);
  const root = pages.find((s) => s.id === sheetId) ?? pages[0];
  const old = useProjections(root);
  const [mode, setMode] = useState<ReviewMode>("整合对比");
  const [locate, setLocate] = useState<{
    viewId: string;
    supportId: string;
    sheetId: string;
    index: number;
  }>();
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
  const after = data?.drawing?.sheets.find((s) => s.id === root.id);
  const current = useProjections(after);
  const loading = old.loading || current.loading || preview.isPending;
  const failed = preview.error ?? old.error?.error ?? current.error?.error;
  useOperationFailureNotification(failed, "更新工程图");
  const issues = data?.drawingIssues ?? [];
  const detached = issues.some((i) => i.reason !== "SUPPORT_OCCLUDED");
  const occluded = issues.some((i) => i.reason === "SUPPORT_OCCLUDED");
  const ready = after && data?.drawingDigest && !failed && !loading && mode !== "更新前";
  return (
    <Modal
      open
      title="更新零件视图"
      width="min(1100px, 94vw)"
      centered
      onCancel={busy ? undefined : close}
      okText={pages.length > 1 ? "更新全部图页" : "接受更新"}
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ disabled: !ready }}
      onOk={() => ready && accept({ ...drawingUpdate, digest: data!.drawingDigest })}
    >
      <div className="drawing-review">
        <div className="source-row">
          {pages.length > 1 && (
            <Select
              aria-label="更新预览图页"
              value={root.id}
              onChange={setSheetId}
              options={pages.map((s) => ({
                value: s.id,
                label:
                  s.name +
                  (issues.some((i) => i.sheetId === s.id && i.reason !== "SUPPORT_OCCLUDED")
                    ? " · 断连"
                    : issues.some((i) => i.sheetId === s.id)
                      ? " · 遮挡"
                      : ""),
              }))}
            />
          )}
          <ComparisonModes value={mode} change={setMode} />
          {!!issues.length && (
            <button
              className="review-risk"
              title={occluded ? "定位下一处需复核的轮廓" : "定位下一处断连"}
              onClick={() => {
                const index = ((locate?.index ?? -1) + 1) % issues.length;
                const issue = issues[index];
                setSheetId(issue.sheetId);
                setMode("整合对比");
                setLocate({ ...issue, index });
              }}
            >
              {detached ? "断连对象不出图" : ""}
              {detached && occluded ? " · " : ""}
              {occluded ? "轮廓被遮挡" : ""} · 定位
            </button>
          )}
        </div>
        {failed ? (
          <Button
            onClick={() => void (old.error?.refetch() ?? current.error?.refetch() ?? preview.refetch())}
          >
            重试
          </Button>
        ) : loading ? (
          <Spin />
        ) : (
          after && (
            <ReviewCanvas
              key={root.id}
              mode={mode}
              before={{ page: root, projections: old.projections }}
              after={{ page: after, projections: current.projections }}
              border={frames?.[root.id]}
              locate={locate?.sheetId === root.id ? locate : undefined}
            />
          )
        )}
      </div>
    </Modal>
  );
}

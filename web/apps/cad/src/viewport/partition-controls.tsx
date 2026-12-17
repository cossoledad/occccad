import { useRef, type PointerEvent } from "react";
import type { DetailPane } from "./viewport-partition";
import "./partition-controls.css";
export type PartitionControlsProps = {
  pane: DetailPane;
  title: string;
  editing: boolean;
  pinned: boolean;
  shared: boolean;
  change: (pane?: DetailPane) => void;
  activate: () => void;
};
export function PartitionControls({
  pane,
  title,
  editing,
  pinned,
  shared,
  change,
  activate,
}: PartitionControlsProps) {
  const columns = pane.axis === "columns",
    pos = pane.ratio * 100 + "%";
  const start = useRef<number | undefined>(undefined);
  const ratio = (v: number) => change({ ...pane, ratio: Math.max(0.2, Math.min(0.8, v)) });
  function resize(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    ratio(columns ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
  }
  return (
    <div className="viewport-partition" data-layout={pane.maximized ? "maximized" : pane.axis}>
      {!pane.maximized && (
        <div
          className="viewport-divider"
          role="separator"
          aria-label="调整分屏"
          tabIndex={0}
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(pane.ratio * 100)}
          aria-orientation={columns ? "vertical" : "horizontal"}
          style={columns ? { left: pos } : { top: pos }}
          onPointerDown={(e) => {
            start.current = pane.ratio;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={resize}
          onPointerCancel={() => {
            if (start.current !== undefined) ratio(start.current);
          }}
          onKeyDown={(e) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
              ratio(pane.ratio + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -0.04 : 0.04));
              e.preventDefault();
              e.stopPropagation();
            }
          }}
        />
      )}
      <div className="viewport-detail" style={pane.maximized ? {} : columns ? { left: pos } : { top: pos }}>
        <div className="viewport-detail-bar">
          <button
            type="button"
            title={editing || pinned ? title : "激活编辑目标 · " + title}
            disabled={pinned || editing}
            onClick={activate}
            aria-label={editing ? "当前编辑目标" : pinned ? "固定版本" : "激活编辑目标"}
          >
            {title}
            {editing
              ? shared
                ? " · 编辑共享定义"
                : " · 编辑中"
              : pinned
                ? " · 固定版本"
                : shared
                  ? " · 共享定义"
                  : ""}
          </button>
          {!pane.maximized && (
            <button
              type="button"
              aria-label={columns ? "上下分屏" : "左右分屏"}
              title={columns ? "上下分屏" : "左右分屏"}
              onClick={() => change({ ...pane, axis: columns ? "rows" : "columns" })}
            >
              {columns ? "⬒" : "◧"}
            </button>
          )}
          <button
            type="button"
            aria-label={pane.maximized ? "还原分屏" : "最大化分屏"}
            title={pane.maximized ? "还原" : "最大化"}
            onClick={() => change({ ...pane, maximized: !pane.maximized })}
          >
            {pane.maximized ? "❐" : "□"}
          </button>
          <button type="button" title="关闭分屏" aria-label="关闭分屏" onClick={() => change()}>
            ×
          </button>
        </div>
      </div>
    </div>
  );
}

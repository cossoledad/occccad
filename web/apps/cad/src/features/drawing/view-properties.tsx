import { useState } from "react";
import { Checkbox, InputNumber, Select } from "antd";
import { useQuery } from "@tanstack/react-query";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { directions, projectionBounds, projectionPaths } from "./projection";
import { projectionQuery, usePartHead } from "./view-scene";
import { type Drawing, type DrawingView, fmt, newId, projectionOwner } from "./model";

type Props = {
  model: Drawing;
  view: DrawingView;
  busy: boolean;
  readOnly: boolean;
  close: () => void;
  save: (m: Drawing) => void;
};
export function ViewProperties({ model, view, busy, readOnly, close, save }: Props) {
  const [draft, set] = useState(view),
    [ack, confirm] = useState(false);
  const existing = model.sheet.notes?.find((n) => n.scaleFor === view.id);
  const [label, setLabel] = useState(!!existing);
  const head = usePartHead(view.partId);
  const source = useQuery(projectionQuery(view.partId, view.revisionId, draft.direction));
  const changed = view.direction !== draft.direction;
  const impacted = new Set<string>();
  const affects = (key?: string) => !!key && (projectionOwner(key) === view.id || impacted.has(key));
  const downstream = new Map<string, string[]>();
  for (const e of model.entities)
    if (!e.construction?.detached)
      for (const input of e.construction?.inputs ?? []) {
        if (!input.entityId) continue;
        const owner = input.entityId;
        if (affects(owner)) impacted.add(e.id);
        if (!downstream.has(owner)) downstream.set(owner, []);
        downstream.get(owner)!.push(e.id);
      }
  for (const id of impacted) for (const other of downstream.get(id) ?? []) impacted.add(other);
  const counts = [
    ["标注", model.dimensions.filter((d) => affects(d.entityId) || affects(d.secondId)).length],
    ["辅助标注", impacted.size],
    [
      "约束",
      model.constraints.filter((c) => !c.detached && c.references.some((r) => affects(r.entityId))).length,
    ],
    ["关联", model.links?.filter((l) => affects(l.supportId)).length ?? 0],
  ];
  const impact = counts
    .filter(([, n]) => n)
    .map(([k, n]) => k + " " + n)
    .join(" · ");
  const p = source.data,
    b = p && projectionBounds(p),
    paths = p && projectionPaths(p, draft.showTangent);
  const disabled = busy || readOnly;
  const angle = draft.rotation ?? 0;
  const extent = (width: number, height: number) =>
    (Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height) * draft.scale;
  const patch = (fields: Partial<DrawingView>) => set({ ...draft, ...fields });
  function apply() {
    if (!b || disabled || (changed && impact && !ack)) return;
    const origin = changed ? b.center : view.origin;
    const text = draft.scale >= 1 ? fmt(draft.scale) + ":1" : "1:" + fmt(1 / draft.scale);
    const notes = model.sheet.notes?.filter((n) => n.scaleFor !== view.id) ?? [];
    const halfHeight = extent(b.width, b.height) / 2;
    if (label)
      notes.push(
        existing
          ? { ...existing, text }
          : {
              id: newId(),
              scaleFor: view.id,
              text,
              height: 3.5,
              align: "center",
              position: { x: view.position.x, y: view.position.y - halfHeight - 8 },
            },
      );
    save({
      ...model,
      views: model.views!.map((v) => (v.id === view.id ? { ...draft, origin } : v)),
      sheet: { ...model.sheet, notes },
    });
  }
  const r = ((draft.rotation ?? 0) * 180) / Math.PI;
  const side = b ? Math.max(1, Math.hypot(b.width, b.height)) * 1.1 : 1;
  return (
    <CommandDialog
      open
      id="drawing-view-properties"
      title="视图属性"
      width={356}
      onClose={() => !busy && close()}
      onConfirm={readOnly ? close : apply}
      confirmText={readOnly ? "关闭" : "确定"}
      confirmDisabled={!readOnly && (!b || !!(changed && impact && !ack))}
      confirmLoading={busy}
    >
      <div className="drawing-options">
        <div title={view.revisionId}>
          {head.data?.name ?? "来源零件"} · {view.revisionId.slice(0, 13)}　{directions[view.direction]}图
        </div>
        {b && paths ? (
          <svg
            height="126"
            width="100%"
            viewBox={[-side / 2, -side / 2, side, side].join(" ")}
            aria-label="视图预览"
            style={{ background: "#f6f9fc" }}
          >
            <g fill="none" transform={`scale(1 -1) rotate(${r}) translate(${-b.center.x} ${-b.center.y})`}>
              {draft.showHidden && (
                <path
                  vectorEffect="non-scaling-stroke"
                  d={paths.hidden}
                  stroke="#62788f"
                  strokeDasharray="5 3"
                />
              )}
              <path vectorEffect="non-scaling-stroke" d={paths.visible} stroke="#173752" strokeWidth={1.6} />
            </g>
          </svg>
        ) : source.isError ? (
          "无法加载投影"
        ) : (
          "加载投影…"
        )}
        {b && (
          <small>
            纸面范围　{fmt(extent(b.width, b.height))} × {fmt(extent(b.height, b.width))} mm
          </small>
        )}
        <label>
          投影方向
          <Select
            aria-label="投影方向"
            disabled={disabled}
            value={draft.direction}
            options={Object.entries(directions).map(([value, label]) => ({ value, label }))}
            onChange={(direction) => {
              confirm(false);
              patch({ direction });
            }}
          />
        </label>
        <label>
          视图比例
          <InputNumber
            aria-label="视图比例"
            min={0.001}
            max={1000}
            value={draft.scale}
            disabled={disabled}
            onChange={(v) => v && patch({ scale: v })}
          />
        </label>
        <label>
          旋转角度 (°)
          <InputNumber
            min={-360}
            max={360}
            value={r}
            disabled={disabled}
            onChange={(v) => v !== null && patch({ rotation: (v * Math.PI) / 180 })}
          />
        </label>
        <Checkbox
          disabled={disabled}
          checked={draft.showHidden}
          onChange={(e) => patch({ showHidden: e.target.checked })}
        >
          显示隐藏线
        </Checkbox>
        <Checkbox
          disabled={disabled}
          checked={!!draft.showTangent}
          onChange={(e) => patch({ showTangent: e.target.checked })}
        >
          显示相切边
        </Checkbox>
        <Checkbox disabled={disabled} checked={label} onChange={(e) => setLabel(e.target.checked)}>
          显示比例文字
        </Checkbox>
        {impact && <small>{impact}</small>}
        {changed && impact && (
          <Checkbox disabled={disabled} checked={ack} onChange={(e) => confirm(e.target.checked)}>
            更换方向会使上述引用断连，断连项不出图。确认继续
          </Checkbox>
        )}
      </div>
    </CommandDialog>
  );
}

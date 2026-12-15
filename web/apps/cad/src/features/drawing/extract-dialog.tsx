import { Checkbox, Select } from "antd";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { type Candidate } from "./suggestions";
import { type Drawing, fmt } from "./model";
import { directions } from "./projection";

export function ExtractDialog({
  model,
  rows,
  sketches,
  sketch,
  onSketch,
  scope,
  changeScope,
  picked,
  choose,
  busy,
  close,
  apply,
  focus,
}: {
  model: Drawing;
  rows: Candidate[];
  sketches: { value: string; label: string }[];
  sketch: string;
  onSketch: (id: string) => void;
  scope: string;
  changeScope: (id: string) => void;
  picked: Set<string>;
  choose: (s: Set<string>) => void;
  busy: boolean;
  close: () => void;
  apply: () => void;
  focus: (key?: string) => void;
}) {
  const ready = rows.filter((r) => r.dim && picked.has(r.key));
  return (
    <CommandDialog
      open
      id="drawing-extract"
      title="从模型提取尺寸"
      placement="left"
      width={340}
      confirmText={"添加 (" + ready.length + ")"}
      confirmLoading={busy}
      confirmDisabled={!ready.length || model.dimensions.length + ready.length > 5000}
      onConfirm={apply}
      onClose={close}
    >
      <div className="drawing-options">
        <label>
          提取范围
          <Select
            value={scope}
            onChange={changeScope}
            options={[
              { value: "", label: "整个图页" },
              ...(model.views ?? []).map((v, i) => ({
                label: directions[v.direction] + "图 · " + (i + 1),
                value: v.id,
              })),
            ]}
          />
        </label>
        {sketches.length > 0 && (
          <label>
            来源草图
            <Select
              value={sketch}
              onChange={onSketch}
              options={[{ value: "", label: "所有草图" }, ...sketches]}
            />
          </label>
        )}
        {!rows.length && <small>没有可提取的正投影尺寸</small>}
        <div style={{ maxHeight: "46vh", overflow: "auto" }}>
          {(["推荐", "需确认", "已有", "跳过"] as const).map((status) => {
            const group = rows.filter((r) => r.status === status);
            if (!group.length) return null;
            return (
              <section key={status}>
                <b>
                  {status} · {group.length}
                </b>
                {group.map((r) => (
                  <div
                    key={r.key}
                    style={{ padding: "5px 0" }}
                    onMouseEnter={() => focus(r.key)}
                    onMouseLeave={() => focus()}
                  >
                    <Checkbox
                      disabled={!r.dim || busy}
                      checked={picked.has(r.key) && !!r.dim}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(r.key);
                        else next.delete(r.key);
                        choose(next);
                      }}
                    >
                      {r.title}　<strong>{fmt(r.value)} mm</strong>
                    </Checkbox>
                    {r.reason && (
                      <div>
                        <small>{r.reason}</small>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            );
          })}
        </div>
        <small>勾选后在图页预览，确认后可移动标注。</small>
      </div>
    </CommandDialog>
  );
}

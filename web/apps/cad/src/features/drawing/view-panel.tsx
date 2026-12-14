import { useState } from "react";
import { Select, Popconfirm } from "antd";
import { CadIcon } from "../../cad/overlay/cad-icons";
import { DeleteOutlined } from "@ant-design/icons";
import { directions } from "./projection";
import { detachedItems, type Drawing, type DrawingView, type Entity, type Layer, fmt, newId } from "./model";
import { Edit } from "./drawing-inspector";

type Props = {
  root: Drawing;
  active?: DrawingView;
  selected: Set<string>;
  select: (ids: string[]) => void;
  target?: Entity;
  layer: Layer;
  disabled: boolean;
  busy: boolean;
  change: (views: DrawingView[]) => void;
};
export function ViewPanel({ root, active, select, layer, selected, target, change, disabled, busy }: Props) {
  const all = root.views ?? [];
  const [gap, setGap] = useState(true);
  const detached = active ? [...detachedItems(active)] : [];
  const links = active?.links.filter((l) => selected.has(l.entityId)) ?? [];
  if (!active) return null;
  const patch = (fields: Partial<DrawingView>) => change(all.map((v) => (v === active ? { ...v, ...fields } : v)));
  return (
    <fieldset className="view-panel">
      <h3>
        <CadIcon name="project" /> {directions[active.direction]}图
      </h3>
      {!!detached.length && (
        <button className="detached-count" disabled={busy} onClick={() => select(detached)}>
          {detached.length} 项断连 · 不出图
        </button>
      )}
      {active && (
        <fieldset disabled={disabled} className="view-detail">
          <div className="pen-row">
            <span title="视图比例">
              {active.scale >= 1 ? fmt(active.scale) + " ∶ 1" : "1 ∶ " + fmt(1 / active.scale)}
            </span>
            <button aria-pressed={active.showHidden} onClick={() => patch({ showHidden: !active.showHidden })}>
              隐藏线
            </button>
            <Popconfirm
              title="删除视图及其中的补绘和标注？"
              onConfirm={() => change(all.filter((v) => v !== active))}
              okText="删除"
              cancelText="取消"
            >
              <button aria-label="删除当前视图">
                <DeleteOutlined />
              </button>
            </Popconfirm>
          </div>
          {target ? (
            <div className="support-options">
              <div className="source-row">
                <b>
                  {target.kind === "LINE"
                    ? "投影直线"
                    : target.kind === "ARC"
                      ? "投影圆弧"
                      : target.kind === "CIRCLE"
                        ? "投影圆 · Ø" + fmt(2 * target.radius)
                        : "点"}
                </b>
              </div>
              {target.kind === "CIRCLE" && (
                <form
                  key={target.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = Number(new FormData(e.currentTarget).get("size"));
                    const radius = gap ? target.radius + value : value / 2;
                    if (!(radius > 0)) return;
                    const entityId = newId();
                    patch({
                      entities: [...active.entities, { ...target, id: entityId, layerId: layer.id, radius }],
                      links: [
                        ...active.links,
                        { id: newId(), entityId, supportId: target.id, gap: gap ? value : undefined },
                      ],
                      constraints: gap
                        ? active.constraints
                        : [
                            ...active.constraints,
                            {
                              id: newId(),
                              kind: "DIAMETER",
                              references: [{ entityId, subElement: "WHOLE" }],
                              value,
                            },
                          ],
                    });
                  }}
                >
                  <div className="pen-row">
                    <Select
                      aria-label="同心方式"
                      disabled={disabled}
                      value={gap ? "gap" : "size"}
                      onChange={(v) => setGap(v === "gap")}
                      options={[
                        { value: "gap", label: "径向余量" },
                        { value: "size", label: "固定直径" },
                      ]}
                    />
                    <input
                      key={String(gap)}
                      name="size"
                      required
                      type="number"
                      step="any"
                      min={gap ? -target.radius + 0.000001 : 0.000001}
                      aria-label="同心参数"
                      defaultValue={gap ? 2 : fmt(2 * target.radius + 4)}
                    />
                    mm
                  </div>
                  <button className="view-action" disabled={layer.hidden || layer.locked}>
                    添加同心圆
                  </button>
                </form>
              )}
            </div>
          ) : (
            links.map((link) => (
              <div key={link.id} className="support-options">
                <div className="source-row">
                  <b>
                    {link.end
                      ? (link.end === "START" ? "起点" : "终点") + (link.detached ? "已断连" : "关联投影")
                      : link.detached
                        ? "圆心已断连"
                        : "关联圆心"}
                  </b>
                  <button onClick={() => patch({ links: active.links.filter((l) => l.id !== link.id) })}>
                    {link.detached ? "转为独立几何" : "解除关联"}
                  </button>
                </div>
                {link.gap !== undefined && (
                  <Edit
                    label="径向余量"
                    value={link.gap}
                    apply={(x) =>
                      patch({ links: active.links.map((l) => (l === link ? { ...l, gap: Number(x) } : l)) })
                    }
                  />
                )}
              </div>
            ))
          )}
        </fieldset>
      )}
    </fieldset>
  );
}

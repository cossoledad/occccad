import { useState } from "react";
import { Select, Popconfirm } from "antd";
import { CadIcon } from "../../cad/overlay/cad-icons";
import { DeleteOutlined } from "@ant-design/icons";
import { directions } from "./projection";
import {
  removeItems,
  viewKey,
  detachedItems,
  type Drawing,
  type DrawingView,
  type Entity,
  type Layer,
  fmt,
  newId,
} from "./model";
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
  change: (model: Drawing) => void;
};
export function ViewPanel({ root, active, select, layer, selected, target, change, disabled, busy }: Props) {
  const all = root.views ?? [];
  const [gap, setGap] = useState(true);
  const detached = [...detachedItems(root)];
  const links = root.links?.filter((l) => selected.has(l.entityId)) ?? [];
  if (!active && !links.length && !detached.length) return null;
  const patch = (fields: Partial<DrawingView>) =>
    change({
      ...root,
      views: all.map((v) => (v === active ? { ...v, ...fields } : v)),
      sheet: {
        ...root.sheet,
        notes: root.sheet.notes?.map((n) =>
          fields.scale && n.scaleFor === active?.id
            ? { ...n, text: fields.scale >= 1 ? fmt(fields.scale) + ":1" : "1:" + fmt(1 / fields.scale) }
            : n,
        ),
      },
    });
  return (
    <fieldset className="view-panel">
      <h3>
        <CadIcon name="project" /> {active ? directions[active.direction] + "图" : "图页关联"}
      </h3>
      {!!detached.length && (
        <button className="detached-count" disabled={busy} onClick={() => select(detached)}>
          {detached.length} 项断连 · 不出图
        </button>
      )}
      {(active || !!links.length) && (
        <fieldset disabled={disabled} className="view-detail">
          {active && (
            <div className="pen-row">
              <Edit
                label="视图比例"
                value={active.scale}
                apply={(x) => {
                  if (Number(x) > 0) patch({ scale: Number(x) });
                }}
              />
              <button
                aria-pressed={active.showHidden}
                onClick={() => patch({ showHidden: !active.showHidden })}
              >
                隐藏线
              </button>
              <Popconfirm
                title="删除投影及引用它的标注和约束？"
                onConfirm={() => change(removeItems(root, new Set([viewKey(active.id)])))}
                okText="删除"
                cancelText="取消"
              >
                <button aria-label="删除当前视图">
                  <DeleteOutlined />
                </button>
              </Popconfirm>
            </div>
          )}
          {target && active ? (
            <div className="support-options">
              <div className="source-row">
                <b>
                  {target.kind === "LINE"
                    ? "投影直线"
                    : target.kind === "ARC"
                      ? "投影圆弧"
                      : target.kind === "CIRCLE"
                        ? "投影圆 · Ø" + fmt((2 * target.radius * root.sheet.scale) / active.scale)
                        : "点"}
                </b>
              </div>
              {target.kind === "CIRCLE" && (
                <form
                  key={target.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = Number(new FormData(e.currentTarget).get("size"));
                    const radius = gap
                      ? target.radius + (value * active.scale) / root.sheet.scale
                      : value / 2;
                    if (!(radius > 0)) return;
                    const entityId = newId();
                    change({
                      ...root,
                      entities: [
                        ...root.entities,
                        {
                          ...target,
                          basis: undefined,
                          sourceScale: undefined,
                          isometric: undefined,
                          id: entityId,
                          layerId: layer.id,
                          radius,
                        },
                      ],
                      links: [
                        ...(root.links ?? []),
                        { id: newId(), entityId, supportId: target.id, gap: gap ? value : undefined },
                      ],
                      constraints: gap
                        ? root.constraints
                        : [
                            ...root.constraints,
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
                      min={gap ? (-target.radius * root.sheet.scale) / active.scale + 0.000001 : 0.000001}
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
                  <button
                    onClick={() => change({ ...root, links: root.links!.filter((l) => l.id !== link.id) })}
                  >
                    {link.detached ? "转为独立几何" : "解除关联"}
                  </button>
                </div>
                {link.gap !== undefined && (
                  <Edit
                    label="径向余量"
                    value={link.gap}
                    apply={(x) =>
                      change({
                        ...root,
                        links: root.links!.map((l) => (l === link ? { ...l, gap: Number(x) } : l)),
                      })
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

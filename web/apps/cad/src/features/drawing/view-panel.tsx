import { useState } from "react";
import { Popconfirm } from "antd";
import { DeleteOutlined, SyncOutlined, DeploymentUnitOutlined, LinkOutlined } from "@ant-design/icons";
import { useAppNavigation } from "../../app/navigation";
import { directions } from "./projection";
import { type Drawing, type DrawingView, type Entity, type Layer, fmt, newId } from "./model";
import { Edit } from "./drawing-inspector";
import { usePartHead } from "./view-scene";

type Props = {
  root: Drawing;
  active?: DrawingView;
  selected: Set<string>;
  target?: Entity;
  layer: Layer;
  busy: boolean;
  disabled: boolean;
  activate: (id: string) => void;
  change: (views: DrawingView[]) => void;
  update: (rev: string) => void;
};
export function ViewPanel({
  root,
  active,
  activate,
  layer,
  selected,
  target,
  change,
  update,
  busy,
  disabled,
}: Props) {
  const all = root.views ?? [],
    first = all[0];
  const head = usePartHead(first?.partId);
  const navigate = useAppNavigation();
  const [gap, setGap] = useState(true);
  const next = head.data && head.data.versionId !== first?.revisionId;
  const link = active?.links.find((l) => selected.has(l.entityId));
  if (!first) return null;
  const patch = (fields: Partial<DrawingView>) => change(all.map((v) => (v === active ? { ...v, ...fields } : v)));
  return (
    <fieldset className="view-panel">
      <h3>
        <DeploymentUnitOutlined /> 视图 <small>{all.length}</small>
        <span />
        {first && (
          <button
            disabled={head.isFetching || busy}
            title="检查来源更新"
            aria-label="检查来源更新"
            onClick={() => void head.refetch()}
          >
            <SyncOutlined spin={head.isFetching} />
          </button>
        )}
      </h3>
      {first && (
        <>
          <div className="source-row">
            <button
              disabled={busy}
              title="打开来源零件"
              onClick={() => void navigate("/documents/" + first.partId)}
            >
              <LinkOutlined />
              <span>{head.data?.name ?? "来源零件"}</span>
            </button>
            {next ? (
              <button className="view-action" disabled={disabled} onClick={() => update(head.data!.versionId)}>
                预览更新
              </button>
            ) : (
              <small>{head.isError ? "不可用" : head.data ? "已同步" : "检查中…"}</small>
            )}
          </div>
          <div className="view-tabs">
            <button aria-pressed={!active} disabled={busy} onClick={() => activate("")}>
              纸面
            </button>
            {all.map((v, i) => (
              <button key={v.id} aria-pressed={active === v} disabled={busy} onClick={() => activate(v.id)}>
                {directions[v.direction]}
                {all.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""}
              </button>
            ))}
          </div>
        </>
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
                    <select
                      aria-label="同心方式"
                      value={gap ? "gap" : "size"}
                      onChange={(e) => setGap(e.target.value === "gap")}
                    >
                      <option value="gap">径向余量</option>
                      <option value="size">固定直径</option>
                    </select>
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
          ) : link ? (
            <div className="support-options">
              <div className="source-row">
                <b>关联圆心</b>
                <button onClick={() => patch({ links: active.links.filter((l) => l.id !== link.id) })}>
                  解除关联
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
          ) : null}
        </fieldset>
      )}
    </fieldset>
  );
}

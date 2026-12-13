import { CommandDialog } from "../../cad/overlay/floating-panel";
import { useState, type ReactNode } from "react";
import {
  EyeOutlined,
  EyeInvisibleOutlined,
  LockOutlined,
  UnlockOutlined,
  PlusOutlined,
  DeleteOutlined,
  AimOutlined,
  BlockOutlined,
  FileOutlined,
  EditOutlined,
} from "@ant-design/icons";
import {
  type Drawing,
  type Layer,
  projectionInk,
  type Entity,
  type Constraint,
  measure,
  dimKind,
  newId,
  fmt,
  paper,
  sizes,
} from "./model";
export const relations: Record<string, string> = {
  HORIZONTAL: "水平",
  VERTICAL: "竖直",
  PARALLEL: "平行",
  PERPENDICULAR: "垂直",
  TANGENT: "相切",
  EQUAL: "相等",
  CONCENTRIC: "同心",
  COINCIDENT: "重合",
  FIXED: "固定",
  LENGTH: "长度",
  DIAMETER: "直径",
  RADIUS: "半径",
};
export const isRound = (e: Entity) => e.kind === "CIRCLE" || e.kind === "ARC";
type Props = {
  children?: ReactNode;
  root: Drawing;
  model: Drawing;
  selected: Set<string>;
  select: (ids: string[]) => void;
  save: (next: Drawing) => void;
  disabled: boolean;
};
export function Edit({
  label,
  value,
  apply,
  numeric = true,
}: {
  label: string;
  value: string | number;
  apply: (v: string) => void;
  numeric?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        key={String(value)}
        type={numeric ? "number" : "text"}
        step={numeric ? "any" : undefined}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.currentTarget.value = String(value);
            e.currentTarget.blur();
          }
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.target.value.trim();
          e.target.value = String(value);
          if (next && next !== String(value) && (!numeric || Number.isFinite(Number(next)))) apply(next);
        }}
      />
    </label>
  );
}
function Toggle({
  label,
  icon,
  pressed,
  toggle,
}: {
  label: string;
  icon: ReactNode;
  pressed: boolean;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      className="drawing-toggle"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={toggle}
    >
      {icon}
    </button>
  );
}
function optionsFor(es: Entity[]) {
  if (es.length === 1) return es[0].kind === "LINE" ? ["HORIZONTAL", "VERTICAL", "FIXED"] : ["FIXED"];
  if (es.length !== 2) return [];
  if (es.every((e) => e.kind === "LINE")) return ["PARALLEL", "PERPENDICULAR", "EQUAL", "COINCIDENT"];
  if (es.every(isRound)) return ["CONCENTRIC", "EQUAL", "TANGENT"];
  if (es.some((e) => e.kind === "POINT")) return ["COINCIDENT"];
  return ["TANGENT"];
}
function choices(e: Entity) {
  return e.kind === "LINE" ? ["START", "END"] : e.kind === "POINT" ? ["POINT"] : ["CENTER"];
}
const refNames: Record<string, string> = { START: "起点", END: "终点", POINT: "点", CENTER: "圆心" };
export function DrawingInspector({ children, root, model: m, selected, select, save, disabled }: Props) {
  const es = m.entities.filter((e) => selected.has(e.id)),
    ds = m.dimensions.filter((d) => selected.has(d.id));
  const selectedConstraint = m.constraints.find((c) => selected.has(c.id));
  const related = m.constraints.filter(
    (c) => selected.has(c.id) || c.references.some((r) => selected.has(r.entityId)),
  );
  const [ends, setEnds] = useState<Record<string, string>>({});
  const s = m.sheet,
    [width, height] = paper(s);
  const sheet = (patch: Partial<typeof s>) => save({ ...m, sheet: { ...s, ...patch } });
  const target =
    es.length === 1
      ? es[0]
      : ds[0]?.secondId
        ? undefined
        : m.entities.find((e) => e.id === (ds[0]?.entityId ?? selectedConstraint?.references[0]?.entityId));
  const driven =
    target && m.constraints.find((c) => c.value !== undefined && c.references[0].entityId === target.id);
  function constrain(kind: string, value?: number) {
    const targets = value === undefined ? es : target ? [target] : [];
    const c: Constraint = {
      id: driven && value !== undefined ? driven.id : newId(),
      kind,
      value,
      references: targets.map((e) => ({
        entityId: e.id,
        subElement: kind === "COINCIDENT" ? (ends[e.id] ?? choices(e)[0]) : "WHOLE",
      })),
    };
    save({ ...m, constraints: [...m.constraints.filter((r) => r.id !== c.id), c] });
  }
  function reassign(layerId: string) {
    const assign = <T extends { id: string; layerId: string }>(e: T) =>
      selected.has(e.id) ? { ...e, layerId } : e;
    save({ ...m, entities: m.entities.map(assign), dimensions: m.dimensions.map(assign) });
  }
  const options = optionsFor(es);
  return (
    <aside className="drawing-inspector" aria-label="制图设置">
      {children}
      {(es.length + ds.length > 0 || selectedConstraint) && (
        <fieldset disabled={disabled} className="drawing-selection">
          <h3>
            <EditOutlined /> 当前选择 <small>{selected.size}</small>
          </h3>
          {es.length + ds.length > 0 && (
            <label>
              所在图层
              <select
                value={
                  [...es, ...ds].every((e) => e.layerId === (es[0] ?? ds[0]).layerId)
                    ? (es[0] ?? ds[0]).layerId
                    : ""
                }
                onChange={(e) => reassign(e.target.value)}
              >
                <option value="" disabled>
                  多个图层
                </option>
                {m.layers.map((a) => (
                  <option key={a.id} disabled={a.locked || a.hidden} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {target &&
            target.kind !== "POINT" &&
            !m.links?.some((l) => l.entityId === target.id && l.gap !== undefined) && (
              <div className="drive-row">
                <span>
                  {relations[dimKind(target)]}　{fmt(measure(target))} mm
                </span>
                <form
                  key={target.id + ":" + measure(target)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = Number(new FormData(e.currentTarget).get("size"));
                    if (value > 0) constrain(dimKind(target), value);
                  }}
                >
                  <input
                    name="size"
                    aria-label="驱动尺寸"
                    type="number"
                    min="0.000001"
                    step="any"
                    required
                    defaultValue={driven?.value ?? fmt(measure(target))}
                  />
                  <button>{driven ? "修改尺寸" : "约束尺寸"}</button>
                </form>
              </div>
            )}
          {options.includes("COINCIDENT") && (
            <div className="pen-row">
              {es.map((e, i) => (
                <select
                  key={e.id}
                  aria-label={"重合点" + (i + 1)}
                  value={ends[e.id] ?? choices(e)[0]}
                  onChange={(ev) => setEnds({ ...ends, [e.id]: ev.target.value })}
                >
                  {choices(e).map((opt) => (
                    <option key={opt} value={opt}>
                      {i + 1} · {refNames[opt]}
                    </option>
                  ))}
                </select>
              ))}
            </div>
          )}
          <div className="relation-row">
            {options.map((k) => (
              <button key={k} onClick={() => constrain(k)}>
                {relations[k]}
              </button>
            ))}
          </div>
          {related.map((c) => (
            <div key={c.id} className="pen-row">
              <button onClick={() => select(c.references.map((r) => r.entityId))}>
                {relations[c.kind]} {c.value ?? ""}
              </button>
              <button
                aria-label={"移除" + relations[c.kind]}
                onClick={() => save({ ...m, constraints: m.constraints.filter((r) => r.id !== c.id) })}
              >
                <DeleteOutlined />
              </button>
            </div>
          ))}
        </fieldset>
      )}
      {m === root && (
        <fieldset disabled={disabled}>
          <h3>
            <FileOutlined /> 图纸{" "}
            <small>
              {width} × {height} mm
            </small>
          </h3>
          <div className="pen-row">
            <select
              aria-label="纸张"
              value={s.format}
              onChange={(e) => sheet({ format: e.target.value as typeof s.format })}
            >
              {Object.keys(sizes).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select aria-label="方向" value={s.portrait ? 1 : 0} onChange={() => sheet({ portrait: !s.portrait })}>
              <option value={0}>横向</option>
              <option value={1}>纵向</option>
            </select>
            <select aria-label="比例" value={s.scale} onChange={(e) => sheet({ scale: Number(e.target.value) })}>
              {[10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.001].map((k) => (
                <option value={k} key={k}>
                  {k >= 1 ? k + "∶1" : "1∶" + 1 / k}
                </option>
              ))}
            </select>
          </div>
          <label>
            图框
            <select
              aria-label="图框模板"
              value={s.noFrame ? "none" : "iso"}
              onChange={(e) => sheet({ noFrame: e.target.value === "none" })}
            >
              <option value="iso">ISO 基础图框</option>
              <option value="none">无图框</option>
            </select>
          </label>
          {!s.noFrame && (
            <label>
              图名
              <input
                key={s.title}
                aria-label="图名"
                defaultValue={s.title}
                maxLength={30}
                onBlur={(e) => {
                  if (e.target.value !== (s.title ?? "")) sheet({ title: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
          )}
          <div className="view-position" aria-label="图纸中心 · mm">
            {(["x", "y"] as const).map((k) => (
              <Edit
                key={k}
                label={k.toUpperCase()}
                value={s.center[k]}
                apply={(v) => sheet({ center: { ...s.center, [k]: Number(v) } })}
              />
            ))}
          </div>
        </fieldset>
      )}
    </aside>
  );
}

export function DrawingLayers({
  root,
  active,
  disabled,
  apply,
  close,
}: {
  root: Drawing;
  active: Layer;
  disabled: boolean;
  apply: (draft: Drawing, layer: string) => void;
  close: () => void;
}) {
  const [m, save] = useState(root);
  const [id, setActive] = useState(active.id);
  const l = m.layers.find((a) => a.id === id) ?? m.layers[0];
  const ink = projectionInk(m);
  const editInk = (l: Layer, patch: Partial<Layer>) =>
    save({ ...m, projectionLayers: ink.map((a) => (a === l ? { ...a, ...patch } : a)) });
  const editLayer = (a: Layer, patch: Partial<Layer>) =>
    save({ ...m, layers: m.layers.map((b) => (b.id === a.id ? { ...a, ...patch } : b)) });
  function addLayer() {
    let i = m.layers.length + 1;
    while (m.layers.some((a) => a.name === "图层 " + i)) i++;
    const layer = {
      ...l,
      id: newId(),
      name: "图层 " + i,
      hidden: false,
      locked: false,
      noSnap: false,
    };
    setActive(layer.id);
    save({ ...m, layers: [...m.layers, layer] });
  }
  const used = [
    ...root.entities,
    ...root.dimensions,
    ...(root.views ?? []).flatMap((v) => [...v.entities, ...v.dimensions]),
  ].some((e) => e.layerId === l.id);

  return (
    <CommandDialog
      open
      title="图层管理"
      id="drawing-layers"
      width={330}
      placement="right"
      onClose={close}
      confirmDisabled={disabled}
      onConfirm={() => apply(m, l.id)}
    >
      <div className="drawing-settings">
        <div className="drawing-inspector">
          {!!root.views?.length && (
            <fieldset disabled={disabled}>
              <h3>
                <LockOutlined /> 投影底图
              </h3>
              {[...ink].reverse().map((a) => (
                <div key={a.id} className="projection-ink">
                  <input
                    aria-label={a.name + "颜色"}
                    type="color"
                    key={a.color}
                    defaultValue={a.color}
                    onBlur={(e) => {
                      if (e.target.value !== a.color) editInk(a, { color: e.target.value });
                    }}
                  />
                  <span>{a.name}</span>
                  <select
                    aria-label={a.name + "线宽"}
                    value={a.width}
                    onChange={(e) => editInk(a, { width: Number(e.target.value) })}
                  >
                    {[0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2].map((v) => (
                      <option key={v} value={v}>
                        {v.toFixed(2)}
                      </option>
                    ))}
                  </select>
                  <Toggle
                    label={(a.hidden ? "显示" : "隐藏") + a.name}
                    pressed={a.hidden}
                    icon={a.hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                    toggle={() => editInk(a, { hidden: !a.hidden })}
                  />
                  {!a.dashed && (
                    <Toggle
                      label={a.noSnap ? "启用投影捕捉" : "停用投影捕捉"}
                      pressed={!a.noSnap}
                      icon={<AimOutlined />}
                      toggle={() => editInk(a, { noSnap: !a.noSnap })}
                    />
                  )}
                </div>
              ))}
            </fieldset>
          )}
          <fieldset disabled={disabled}>
            <h3>
              <BlockOutlined /> 图层 <small>{m.layers.length}</small>
              <span />
              <button title="新建图层" aria-label="新建图层" onClick={addLayer}>
                <PlusOutlined />
              </button>
            </h3>
            <div className="drawing-layers">
              {m.layers.map((a) => (
                <div className={a.id === l.id ? "current" : ""} key={a.id}>
                  <button
                    className="layer-name"
                    aria-label={"当前图层设为" + a.name}
                    onClick={() => setActive(a.id)}
                    title={a.name}
                  >
                    <i
                      style={{
                        borderColor: a.color,
                        borderTopStyle: a.dashed ? "dashed" : "solid",
                        borderTopWidth: Math.max(1, a.width * 4),
                      }}
                    />
                    <span>{a.name}</span>
                    <small>{a.width.toFixed(2)}</small>
                  </button>
                  <Toggle
                    label={(a.hidden ? "显示" : "隐藏") + a.name}
                    icon={a.hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                    pressed={a.hidden}
                    toggle={() => editLayer(a, { hidden: !a.hidden })}
                  />
                  <Toggle
                    label={(a.locked ? "解锁" : "锁定") + a.name}
                    icon={a.locked ? <LockOutlined /> : <UnlockOutlined />}
                    pressed={a.locked}
                    toggle={() => editLayer(a, { locked: !a.locked })}
                  />
                </div>
              ))}
            </div>
            <div className="drawing-layer-settings" key={l.id}>
              <Edit label="名称" value={l.name} numeric={false} apply={(name) => editLayer(l, { name })} />
              <div className="pen-row">
                <input
                  aria-label="图层颜色"
                  type="color"
                  defaultValue={l.color}
                  key={l.color}
                  onBlur={(e) => {
                    if (e.target.value !== l.color) editLayer(l, { color: e.target.value });
                  }}
                />
                <select
                  aria-label="线型"
                  value={l.dashed ? "dash" : "line"}
                  onChange={() => editLayer(l, { dashed: !l.dashed })}
                >
                  <option value="line">实线</option>
                  <option value="dash">虚线</option>
                </select>
                <select
                  aria-label="线宽"
                  value={l.width}
                  onChange={(e) => editLayer(l, { width: Number(e.target.value) })}
                >
                  {[0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2].map((v) => (
                    <option key={v} value={v}>
                      {v} mm
                    </option>
                  ))}
                </select>
              </div>
              <div className="pen-row">
                <Toggle
                  label={l.noSnap ? "启用捕捉" : "停用捕捉"}
                  icon={
                    <>
                      <AimOutlined /> 图层捕捉
                    </>
                  }
                  pressed={!l.noSnap}
                  toggle={() => editLayer(l, { noSnap: !l.noSnap })}
                />
                <button
                  aria-label="删除空图层"
                  title="删除空图层"
                  disabled={used || l.locked || m.layers.length === 1}
                  onClick={() => save({ ...m, layers: m.layers.filter((a) => a.id !== l.id) })}
                >
                  <DeleteOutlined />
                </button>
              </div>
            </div>
          </fieldset>
        </div>
      </div>
    </CommandDialog>
  );
}

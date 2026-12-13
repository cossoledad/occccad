import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { Alert, Button, Checkbox, InputNumber, Radio, Spin } from "antd";
import { RotateLeftOutlined, RotateRightOutlined } from "@ant-design/icons";
import { useQueries } from "@tanstack/react-query";
import { projectionQuery, Views, usePartHead, useProjections } from "./view-scene";
import { directions, projectionLayout, projectionBounds, type Projection, type Direction } from "./projection";
import { paper, newId, rotated, add, sub, mul, type DrawingView, type Drawing, type Point } from "./model";

type Props = {
  model: Drawing;
  close: () => void;
  place: (views: DrawingView[], id: string) => void;
  busy: boolean;
  partID?: string;
  editing: boolean;
  selectedID?: string;
};
type Draft = Pick<DrawingView, "position" | "scale" | "showHidden" | "rotation">;
type Drag = { pointer: number; start: Point; view: DrawingView };
const degrees = (v: DrawingView) => ((v.rotation ?? 0) * 180) / Math.PI;
const scales = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 4, 5, 10, 20, 50, 100, 200, 500, 1000,
];
const ratio = (x: number) => (x >= 1 ? x + " ∶ 1" : "1 ∶ " + Math.round(1 / x));
function bounds(v: DrawingView, p: Projection) {
  const b = projectionBounds(p);
  const center = add(v.position, mul(rotated(sub(b.center, v.origin), v.rotation ?? 0), v.scale));
  const c = Math.abs(Math.cos(v.rotation ?? 0)),
    s = Math.abs(Math.sin(v.rotation ?? 0));
  return { center, w: (c * b.width + s * b.height) * v.scale, h: (s * b.width + c * b.height) * v.scale };
}

export function ProjectionPreview({ model, close, place, busy, partID, editing, selectedID }: Props) {
  const [mode, setMode] = useState<Direction | "THREE">("FRONT");
  const [selected, select] = useState(editing ? selectedID : undefined);
  const [patches, update] = useState<Record<string, Draft>>({});
  const [ids] = useState(() => [newId(), newId(), newId()]);
  const drag = useRef<Drag | undefined>(undefined);
  const [width, height] = paper(model.sheet);
  const first = model.views?.[0];
  const head = usePartHead(first?.partId ?? partID);
  const revision = first?.revisionId ?? head.data?.versionId;
  const previous = useProjections(model);
  const requested: Direction[] = editing ? [] : mode === "THREE" ? ["FRONT", "TOP", "LEFT"] : [mode];
  const queries = useQueries({
    queries: partID && revision ? requested.map((dir) => projectionQuery(partID, revision, dir)) : [],
  });
  const projections = new Map(previous.projections);
  for (const q of queries) if (q.data) projections.set(q.data.direction, q.data);
  const failure = previous.error ?? queries.find((q) => q.isError) ?? (!first && head.isError ? head : undefined);
  const ready = !failure && !previous.loading && requested.every((dir) => projections.has(dir));
  const extra = ready ? requested.map((dir) => projections.get(dir)!) : [];
  const initial = projectionLayout(extra, model.sheet, model.sheet.scale);
  const drafts: DrawingView[] = editing
    ? (model.views ?? [])
    : initial.map(({ x, y, center }, i) => ({
        id: ids[i],
        partId: partID!,
        revisionId: revision!,
        direction: extra[i].direction,
        position: { x: x - width / 2, y: height / 2 - y },
        origin: center,
        scale: model.sheet.scale,
        showHidden: true,
        entities: [],
        dimensions: [],
        constraints: [],
        links: [],
      }));
  const views = drafts.map((v) => ({ ...v, ...patches[v.id] }));
  const all = editing ? views : [...(model.views ?? []), ...views];
  const active = views.find((v) => v.id === selected) ?? views[0];
  const boxes = views.flatMap((v) => {
    const p = projections.get(v.direction);
    return p ? [{ v, ...bounds(v, p) }] : [];
  });
  const overflow = boxes.some(
    ({ center, w, h }) => 2 * Math.abs(center.x) + w > width || 2 * Math.abs(center.y) + h > height,
  );
  const message = String(failure?.error);
  function patch(v: DrawingView, fields: Partial<Draft>) {
    if (busy) return;
    select(v.id);
    const { position, scale, rotation, showHidden } = v;
    update((old) => ({
      ...old,
      [v.id]: { ...(old[v.id] ?? { position, scale, rotation, showHidden }), ...fields },
    }));
  }
  function rotate(angle: number) {
    patch(active, { rotation: ((angle % 360) * Math.PI) / 180 });
  }
  function point(e: PointerEvent<SVGRectElement>) {
    const m = e.currentTarget.getScreenCTM()!.inverse();
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x, y };
  }
  function cancel() {
    const d = drag.current;
    if (!d) return;
    drag.current = undefined;
    const { position } = d.view;
    update((old) => ({ ...old, [d.view.id]: { ...(old[d.view.id] ?? d.view), position } }));
  }
  useEffect(() => {
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, []);
  return (
    <>
      <CommandDialog
        open
        id="drawing-view"
        width={300}
        placement="right"
        title={editing ? "调整视图" : "放置投影"}
        onClose={() => {
          if (!busy) close();
        }}
        confirmText={editing ? "应用" : "放置视图"}
        confirmLoading={busy}
        confirmDisabled={!ready || !active || all.length > 12 || busy}
        onConfirm={() => {
          if (ready && active && !busy) place(all, active.id);
        }}
      >
        <div className="drawing-projection-layout">
          <section>
            <strong className="drawing-part-title" title={head.data?.name}>
              {head.data?.name ?? "来源零件"}
            </strong>
            {!editing && (
              <Radio.Group
                className="projection-directions"
                optionType="button"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  update({});
                  select(undefined);
                }}
                options={[
                  ...Object.entries(directions).map(([value, label]) => ({ value, label })),
                  { label: "三视图", value: "THREE" },
                ]}
              />
            )}
            {views.length > 1 && (
              <div className="view-tabs">
                {views.map((v, i) => (
                  <Button
                    key={v.id}
                    size="small"
                    type={v === active ? "primary" : "default"}
                    onClick={() => select(v.id)}
                  >
                    {directions[v.direction]}
                    {views.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""}
                  </Button>
                ))}
              </div>
            )}
            {active && (
              <>
                <div className="layout-controls">
                  <label>比例</label>
                  <InputNumber
                    aria-label="视图比例"
                    min={0.001}
                    max={1000}
                    step={0.1}
                    value={active.scale}
                    onChange={(x) => x && patch(active, { scale: x })}
                  />
                  <label>旋转 °</label>
                  <InputNumber
                    aria-label="视图旋转角"
                    value={Number(degrees(active).toFixed(5))}
                    step={15}
                    min={-360}
                    max={360}
                    onChange={(x) => x !== null && rotate(x)}
                  />
                  {(["x", "y"] as const).map((k) => (
                    <div key={k} className="layout-axis">
                      <label>{k.toUpperCase()} mm</label>
                      <InputNumber
                        aria-label={"视图位置 " + k.toUpperCase()}
                        value={Number(active.position[k].toFixed(3))}
                        onChange={(x) => x !== null && patch(active, { position: { ...active.position, [k]: x } })}
                      />
                    </div>
                  ))}
                </div>
                <div className="layout-shortcuts">
                  {[0.5, 1, 2].map((x) => (
                    <Button size="small" key={x} onClick={() => patch(active, { scale: x })}>
                      {ratio(x)}
                    </Button>
                  ))}
                  <Button
                    size="small"
                    aria-label="逆时针旋转90度"
                    icon={<RotateLeftOutlined />}
                    onClick={() => rotate(degrees(active) + 90)}
                  />
                  <Button
                    size="small"
                    aria-label="顺时针旋转90度"
                    icon={<RotateRightOutlined />}
                    onClick={() => rotate(degrees(active) - 90)}
                  />
                </div>
                <Checkbox
                  checked={active.showHidden}
                  onChange={(e) => patch(active, { showHidden: e.target.checked })}
                >
                  显示隐藏线
                </Checkbox>
              </>
            )}
            {all.length > 12 ? (
              <Alert type="warning" title="每张图纸最多放置 12 个视图" />
            ) : (
              overflow && <Alert type="warning" title="超出纸边的部分会被 PDF 裁切" />
            )}
          </section>

          {failure ? (
            <Alert
              type="warning"
              title={
                message.includes("BODY_SCOPE")
                  ? "零件中没有可投影的可见实体"
                  : message.includes("NOT_UPDATED")
                    ? "请先修复零件中失效的特征"
                    : "无法生成投影，请检查来源零件"
              }
              action={<Button onClick={() => void failure.refetch()}>重试</Button>}
            />
          ) : !ready ? (
            <Spin />
          ) : null}
        </div>
      </CommandDialog>
      {ready && (
        <g data-testid="part-projection">
          <rect
            x={-width / 2}
            y={-height / 2}
            width={width}
            height={height}
            fill="transparent"
            onPointerDown={(e) => {
              if (active && !e.button) {
                e.stopPropagation();
                patch(active, { position: point(e) });
              }
            }}
          />
          <Views root={{ ...model, views: all }} showPaper projections={projections} />

          {boxes.map(({ v, center, w, h }) => (
            <rect
              key={v.id}
              data-view={v.direction}
              x={center.x - w / 2 - 3}
              y={center.y - h / 2 - 3}
              width={w + 6}
              height={h + 6}
              fill="#1677ff"
              fillOpacity={v === active ? 0.08 : 0.015}
              stroke={v === active ? "#1677ff" : "#8596a8"}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              style={{ cursor: "move" }}
              onPointerDown={(e) => {
                if (e.button || drag.current || busy) return;
                e.preventDefault();
                e.stopPropagation();
                select(v.id);
                drag.current = { pointer: e.pointerId, start: point(e), view: v };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d?.pointer === e.pointerId)
                  patch(d.view, { position: add(d.view.position, sub(point(e), d.start)) });
              }}
              onPointerUp={(e) => {
                if (drag.current?.pointer === e.pointerId) drag.current = undefined;
              }}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onWheel={(e) => {
                e.stopPropagation();
                if (!e.deltaY || drag.current) return;
                const scale =
                  e.deltaY < 0 ? scales.find((x) => x > v.scale) : [...scales].reverse().find((x) => x < v.scale);
                if (scale) patch(v, { scale });
              }}
            />
          ))}
        </g>
      )}
    </>
  );
}

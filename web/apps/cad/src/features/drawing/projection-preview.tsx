import { alignPoint, type Guide } from "./precision";
import { type PaperNote, fmt } from "./model";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { Button, Checkbox, InputNumber, Radio, Spin } from "antd";
import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { RotateLeftOutlined, RotateRightOutlined } from "@ant-design/icons";
import { useQueries } from "@tanstack/react-query";
import { projectionQuery, Views, usePartHead, useProjections } from "./view-scene";
import { directions, projectionLayout, projectionBounds, type Projection, type Direction } from "./projection";
import { paper, newId, rotated, add, sub, mul, type DrawingView, type Drawing, type Point } from "./model";

type Props = {
  model: Drawing;
  sourceRevision?: string;
  snap: boolean;
  close: () => void;
  place: (views: DrawingView[], id: string, notes: PaperNote[]) => void;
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

export function ProjectionPreview({
  model,
  sourceRevision,
  snap,
  close,
  place,
  busy,
  partID,
  editing,
  selectedID,
}: Props) {
  const [mode, setMode] = useState<Direction | "THREE">("FRONT");
  const [selected, select] = useState(editing ? selectedID : undefined);
  const [patches, update] = useState<Record<string, Draft>>({});
  const [ids] = useState(() => [newId(), newId(), newId()]);
  const [noteIDs] = useState(() => [newId(), newId(), newId()]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const drag = useRef<Drag | undefined>(undefined);
  const [width, height] = paper(model.sheet);
  const first = model.views?.[0];
  const head = usePartHead(first?.partId ?? partID);
  const revision = sourceRevision ?? first?.revisionId ?? head.data?.versionId;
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
  useOperationFailureNotification(failure?.error, "生成投影", { retry: () => void failure?.refetch() });
  const labels = boxes.flatMap(({ v, center, h }, i) => {
    const previous = model.sheet.notes?.find((n) => n.scaleFor === v.id);
    if (editing && !previous) return [];
    return [
      {
        id: previous?.id ?? noteIDs[i],
        scaleFor: v.id,
        text: v.scale >= 1 ? fmt(v.scale) + ":1" : "1:" + fmt(1 / v.scale),
        align: "center" as const,
        height: 3.5,
        position: { x: center.x, y: center.y - h / 2 - 8 },
      },
    ];
  });
  const notes = [...(model.sheet.notes ?? []).filter((n) => !labels.some((l) => l.id === n.id)), ...labels];
  function locate(e: PointerEvent<SVGRectElement>, v: DrawingView, raw: Point) {
    const matrix = e.currentTarget.getScreenCTM()!;
    const tolerance = 7 / Math.hypot(matrix.a, matrix.b);
    const others = all.filter((a) => a.id !== v.id);
    const anchors = others.map((a) => a.position).concat({ x: 0, y: 0 });
    const aligned = alignPoint(raw, anchors, snap && !e.altKey ? tolerance : 0);
    setGuides(aligned.guides);
    patch(v, { position: aligned.point });
  }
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
    setGuides([]);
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
        placement="left"
        title={editing ? "调整视图" : "放置投影"}
        onClose={() => {
          if (!busy) close();
        }}
        confirmText={editing ? "应用" : "放置视图"}
        confirmLoading={busy}
        confirmDisabled={!ready || !active || all.length > 12 || busy}
        onConfirm={() => {
          if (ready && active && !busy) place(all, active.id, notes);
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
                  { label: "三视图", value: "THREE", disabled: (model.views?.length ?? 0) > 9 },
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
          </section>
          {!ready && !failure && <Spin />}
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
                locate(e, active, point(e));
              }
            }}
          />
          <Views root={{ ...model, views: all }} showPaper projections={projections} />

          {labels.map((n) => (
            <text
              key={n.id}
              x={n.position.x}
              y={-n.position.y}
              transform="scale(1 -1)"
              textAnchor="middle"
              fontSize={n.height}
              fill="#233851"
              pointerEvents="none"
            >
              {n.text}
            </text>
          ))}
          {guides.map(({ from, to }, i) => (
            <path
              key={i}
              stroke="#078579"
              strokeDasharray="6 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
              d={`M${from.x} ${from.y}L${to.x} ${to.y}`}
            />
          ))}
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
                if (d?.pointer === e.pointerId) locate(e, d.view, add(d.view.position, sub(point(e), d.start)));
              }}
              onPointerUp={(e) => {
                if (drag.current?.pointer === e.pointerId) {
                  drag.current = undefined;
                  setGuides([]);
                }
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

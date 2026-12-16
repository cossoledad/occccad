import { fromPaper, toPaper, moveViewTo, sheetGeometry, type Placement } from "./sheet-geometry";
import { type PaperNote, type Entity, fmt } from "./model";
import { coordinate } from "./command-session";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { Button, Checkbox, InputNumber, Radio, Spin } from "antd";
import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { RotateLeftOutlined, RotateRightOutlined } from "@ant-design/icons";
import { useQueries } from "@tanstack/react-query";
import { projectionQuery, Views, usePartHead, useProjections } from "./view-scene";
import {
  directions,
  projectionLayout,
  projectionBounds,
  type Projection,
  type Direction,
} from "./projection";
import { paper, newId, rotated, add, sub, mul, type DrawingView, type Drawing, type Point } from "./model";

type Props = {
  dynamic: boolean;
  model: Drawing;
  sourceRevision?: string;
  placement: RefObject<Placement | null>;
  base?: Point;
  setBase: (base?: Point) => void;
  close: () => void;
  place: (views: DrawingView[], id: string, notes: PaperNote[]) => void;
  busy: boolean;
  partID?: string;
};
type Draft = Pick<DrawingView, "position" | "scale" | "showHidden" | "rotation">;
const draftFields = ({ position, scale, rotation, showHidden }: DrawingView): Draft => ({
  position,
  scale,
  rotation,
  showHidden,
});
const degrees = (v: DrawingView) => ((v.rotation ?? 0) * 180) / Math.PI;
const ratio = (x: number) => (x >= 1 ? x + " ∶ 1" : "1 ∶ " + Math.round(1 / x));
function bounds(v: DrawingView, p: Projection) {
  const b = projectionBounds(p);
  const center = add(v.position, mul(rotated(sub(b.center, v.origin), v.rotation ?? 0), v.scale));
  const c = Math.abs(Math.cos(v.rotation ?? 0)),
    s = Math.abs(Math.sin(v.rotation ?? 0));
  return { center, w: (c * b.width + s * b.height) * v.scale, h: (s * b.width + c * b.height) * v.scale };
}

export function ProjectionPreview({
  dynamic,
  model,
  sourceRevision,
  placement,
  base,
  setBase,
  close,
  place,
  busy,
  partID,
}: Props) {
  const [mode, setMode] = useState<Direction | "THREE">("FRONT");
  const [selected, select] = useState<string>();
  const [patches, update] = useState<Record<string, Draft>>({});
  const [ids] = useState(() => [newId(), newId(), newId()]);
  const [noteIDs] = useState(() => [newId(), newId(), newId()]);
  const [target, aim] = useState<Point>();
  const [group, setGroup] = useState(true);
  const resetPick = () => {
    aim(undefined);
    setBase(undefined);
  };
  useEffect(() => {
    const blur = () => {
      if (base) resetPick();
    };
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  }, [base, setBase]);
  const [width, height] = paper(model.sheet);
  const first = model.views?.[0];
  const head = usePartHead(first?.partId ?? partID);
  const revision = sourceRevision ?? first?.revisionId ?? head.data?.versionId;
  const previous = useProjections(model);
  const requested: Direction[] = mode === "THREE" ? ["FRONT", "TOP", "LEFT"] : [mode];
  const queries = useQueries({
    queries: partID && revision ? requested.map((dir) => projectionQuery(partID, revision, dir)) : [],
  });
  const projections = new Map(previous.projections);
  for (const q of queries) if (q.data) projections.set(q.data.direction, q.data);
  const failure =
    previous.error ?? queries.find((q) => q.isError) ?? (!first && head.isError ? head : undefined);
  const ready = !failure && !previous.loading && requested.every((dir) => projections.has(dir));
  const canvas = useRef<SVGGElement>(null);
  useEffect(() => {
    if (!ready) return;
    // The non-modal command panel initially focuses a direction radio. Hand
    // Enter and coordinate shortcuts back to the sheet unless editing a field.
    const id = requestAnimationFrame(() => {
      if (document.activeElement?.closest(".projection-directions"))
        canvas.current?.ownerSVGElement?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [ready, mode]);
  const extra = ready ? requested.map((dir) => projections.get(dir)!) : [];
  const initial = projectionLayout(extra, model.sheet, model.sheet.scale);
  const drafts: DrawingView[] = initial.map(({ x, y, center }, i) => ({
    id: ids[i],
    partId: partID!,
    revisionId: revision!,
    direction: extra[i].direction,
    position: { x: x - width / 2, y: height / 2 - y },
    origin: center,
    scale: model.sheet.scale,
    showHidden: false,
  }));
  const views = drafts.map((v) => ({ ...v, ...patches[v.id] }));
  const active = views.find((v) => v.id === selected) ?? views[0];
  const moving = (v: DrawingView) => group || v === active;
  const positioned = (to?: Point, pivot = base) =>
    pivot && to
      ? views.map((v) =>
          moving(v) ? moveViewTo(v, toPaper(model.sheet, pivot), toPaper(model.sheet, to)) : v,
        )
      : views;
  function layout(to?: Point, pivot = base) {
    const placed = positioned(to, pivot);
    const boxes = placed.map((v) => ({ v, ...bounds(v, projections.get(v.direction)!) }));
    const labels = boxes.map(({ v, center, h }, i) => ({
      id: noteIDs[i],
      scaleFor: v.id,
      text: v.scale >= 1 ? fmt(v.scale) + ":1" : "1:" + fmt(1 / v.scale),
      align: "center" as const,
      height: 3.5,
      position: { x: center.x, y: center.y - h / 2 - 8 },
    }));
    return { boxes, labels, all: [...(model.views ?? []), ...placed] };
  }
  const { boxes, labels, all } = layout(target);
  const position = boxes.find(({ v }) => v.id === active?.id)?.v.position;
  const canPlace = ready && !!active && all.length <= 12 && !busy;
  function commit(to?: Point, pivot = base) {
    if (!canPlace) return;
    const result = layout(to, pivot);
    place(result.all, active.id, [...(model.sheet.notes ?? []), ...result.labels]);
  }
  function patch(v: DrawingView, fields: Partial<Draft>) {
    const at = base && toPaper(model.sheet, base);
    const next =
      at && (fields.rotation !== undefined || fields.scale !== undefined)
        ? moveViewTo(v, at, at, fields)
        : { ...v, ...fields };
    update((old) => ({ ...old, [v.id]: draftFields(next) }));
  }
  function rotate(angle: number) {
    patch(active, { rotation: ((angle % 360) * Math.PI) / 180 });
  }
  function accept(p: Point, viewID?: string) {
    if (!canPlace) return;
    if (!base) {
      if (viewID) select(viewID);
      setBase(p);
      aim(p);
    } else applyTarget(p, base);
  }
  function applyTarget(p: Point, pivot: Point) {
    if (views.length === 1) commit(p, pivot);
    else {
      update(Object.fromEntries(positioned(p, pivot).map((v) => [v.id, draftFields(v)])));
      resetPick();
    }
  }
  // Cache by stationary layout, never by the pointer-driven preview.
  const [p0, p1, p2] = extra;
  const stationary = useMemo(() => {
    const fixed = views.filter((v) => !base || !moving(v));
    const centers = [...(model.views ?? []), ...fixed].map((v) => fromPaper(model.sheet, v.position));
    const points: Entity[] = centers.map((point) => ({ kind: "POINT", id: "", layerId: "", point }));
    const geometry = sheetGeometry({ ...model, views: fixed }, projections);
    return { candidates: [...geometry.snappable, ...points], centers: [...centers, model.sheet.center] };
  }, [model, patches, selected, base, group, mode, p0, p1, p2]);
  useImperativeHandle(placement, () => ({
    ...stationary,
    base,
    accept,
    hover: (point) => {
      if (base) aim(point);
    },
    enter(text, cursor) {
      if (!canPlace) return false;
      if (!base && text.startsWith("@")) {
        const center = fromPaper(model.sheet, active.position);
        const p = coordinate(text, center);
        if (!p) return false;
        applyTarget(p, center);
        return true;
      }
      const p = text
        ? coordinate(text, base, cursor, dynamic)
        : base
          ? target
          : fromPaper(model.sheet, active.position);
      if (!p) return false;
      accept(p);
      return true;
    },
  }));
  return (
    <>
      <CommandDialog
        open
        id="drawing-view"
        width={300}
        placement="left"
        title={"放置投影"}
        onCancelPick={() => {
          if (!base) return false;
          resetPick();
          return true;
        }}
        onClose={() => {
          if (!busy) close();
        }}
        confirmText={"放置视图"}
        confirmLoading={busy}
        confirmDisabled={!canPlace}
        onConfirm={() => commit(target)}
      >
        <div className="drawing-projection-layout">
          <section>
            <strong className="drawing-part-title" title={head.data?.name}>
              {head.data?.name ?? "来源零件"}
            </strong>
            <Radio.Group
              className="projection-directions"
              optionType="button"
              value={mode}
              onChange={(e) => {
                resetPick();
                setMode(e.target.value);
                update({});
                select(undefined);
              }}
              options={[
                ...Object.entries(directions).map(([value, label]) => ({ value, label })),
                { label: "三视图", value: "THREE", disabled: (model.views?.length ?? 0) > 9 },
              ]}
            />
            {views.length > 1 && (
              <>
                <Checkbox
                  checked={group}
                  onChange={(e) => {
                    resetPick();
                    setGroup(e.target.checked);
                  }}
                >
                  整体放置
                </Checkbox>
                <div className="view-tabs">
                  {views.map((v, i) => (
                    <Button
                      key={v.id}
                      size="small"
                      type={v.id === active.id ? "primary" : "default"}
                      onClick={() => {
                        resetPick();
                        select(v.id);
                      }}
                    >
                      {directions[v.direction]}
                      {views.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {active && position && (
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
                        value={Number(position[k].toFixed(3))}
                        onChange={(x) => {
                          if (x === null) return;
                          if (base && target) {
                            aim({ ...target, [k]: target[k] + (x - position[k]) / model.sheet.scale });
                          } else patch(active, { position: { ...position, [k]: x } });
                        }}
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
        <g ref={canvas} data-testid="part-projection">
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
          {base && (
            <circle
              data-view-base=""
              cx={toPaper(model.sheet, base).x}
              cy={toPaper(model.sheet, base).y}
              r={1}
              fill="#1677ff"
              pointerEvents="none"
            />
          )}
          {boxes.map(({ v, center, w, h }) => (
            <rect
              key={v.id}
              data-view={v.direction}
              x={center.x - w / 2 - 3}
              y={center.y - h / 2 - 3}
              width={w + 6}
              height={h + 6}
              fill="#1677ff"
              fillOpacity={v.id === active.id ? 0.08 : 0.015}
              stroke={v.id === active.id ? "#1677ff" : "#8596a8"}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              data-draft-id={v.id}
            />
          ))}
        </g>
      )}
    </>
  );
}

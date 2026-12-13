import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  type Drawing,
  type Entity,
  type Point,
  type Tool,
  origin,
  add,
  sub,
  mul,
  anchor,
  geometry,
  fmt,
  paper,
  dimKind,
  distance,
} from "./model";
import { dimensionMark, entityMark, graphics, path, type Mark } from "./vectors";
import { groupTools, transformEntity, offsetEntity } from "./modify";
import { snapPoint, windowSelection } from "./picking";

type Props = {
  supports: Entity[];
  underlay: React.ReactNode;
  model: Drawing;
  tool: Tool;
  points: Point[];
  selected: Set<string>;
  snap: boolean;
  ortho: boolean;
  fit: number;
  cursor: Point;
  onCursor: (p: Point) => void;
  pick: (point: Point, id?: string, extend?: boolean, scalar?: number, supportId?: string) => void;
  select: (ids: string[], extend: boolean) => void;
  finish: () => void;
  moveDimension?: (id: string, position: Point) => void;
};
type Drag = {
  pointer: number;
  start: Point;
  at: Point;
  pan?: Point;
  id?: string;
  dimension?: Point;
  extend: boolean;
};
const identity = (p: Point) => p;
function MarkView({ mark, hit }: { mark: Mark; hit?: number }) {
  const d = path(mark.strokes, identity),
    t = mark.text;
  return (
    <>
      <path d={d} />
      {hit && <path d={d} stroke="transparent" strokeWidth={hit} strokeDasharray="none" pointerEvents="stroke" />}
      {t && (
        <text
          transform={`translate(${t.position.x} ${t.position.y}) scale(1 -1)`}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={t.size}
          fill="currentColor"
          stroke="none"
        >
          {t.value}
        </text>
      )}
    </>
  );
}
const symbols: Record<string, string> = {
  HORIZONTAL: "—",
  VERTICAL: "│",
  PARALLEL: "∥",
  PERPENDICULAR: "⊥",
  EQUAL: "=",
  CONCENTRIC: "◎",
  TANGENT: "◯",
  FIXED: "◈",
  COINCIDENT: "●",
};
const DrawingObjects = memo(function DrawingObjects({
  model,
  selected,
  zoom,
  placement,
  supports,
}: {
  supports: Entity[];
  placement?: { id: string; position: Point };
  model: Drawing;
  selected: Set<string>;
  zoom: number;
}) {
  const items = useMemo(() => graphics(model, supports), [model, supports]);
  const visible = new Set(items.map((i) => i.id)),
    entities = new Map([...model.entities, ...supports].map((e) => [e.id, e]));
  const labels = new Map<string, number>();
  const annotated = new Set(model.dimensions.filter((d) => visible.has(d.id)).map((d) => d.entityId));
  return (
    <>
      {items.map(({ id, mark, layer }) => {
        const moving = placement?.id === id;
        const dim = moving ? model.dimensions.find((d) => d.id === id) : undefined;
        const source = dim && entities.get(dim.entityId);
        if (dim && source && placement)
          mark = dimensionMark(source, { ...dim, position: placement.position }, model.sheet.scale);
        const chosen = moving || selected.has(id);
        return (
          <g
            key={id}
            data-item={id}
            className={chosen ? "chosen" : "item"}
            style={mark.text ? { cursor: "move" } : undefined}
            color={chosen ? "#1269ef" : layer.color}
            stroke="currentColor"
            strokeWidth={Math.max(chosen ? 2 / zoom : 1 / zoom, layer.width / model.sheet.scale)}
            strokeDasharray={layer.dashed ? [4 / model.sheet.scale, 2 / model.sheet.scale].join(" ") : undefined}
          >
            <MarkView mark={mark} hit={11 / zoom} />
          </g>
        );
      })}
      {model.constraints.map((c) => {
        const id = c.references[0].entityId,
          e = entities.get(id);
        if (!e || !visible.has(id) || (c.value !== undefined && annotated.has(id))) return null;
        const a = anchor(e),
          index = labels.get(id) ?? 0;
        labels.set(id, index + 1);
        const text = symbols[c.kind] ?? fmt(c.value ?? 0);
        return (
          <g
            key={c.id}
            data-item={c.id}
            transform={`translate(${a.x} ${a.y}) scale(${1 / zoom} ${-1 / zoom}) translate(0 ${-14 - index * 18})`}
            className="drawing-badge"
          >
            <rect
              x={-5 - text.length * 3.5}
              y={-8}
              width={10 + text.length * 7}
              height="16"
              rx="3"
              fill={selected.has(c.id) ? "#0964cc" : "#daefed"}
            />
            <text
              fontSize={12}
              textAnchor="middle"
              dominantBaseline="central"
              fill={selected.has(c.id) ? "white" : "#166d61"}
            >
              {text}
            </text>
          </g>
        );
      })}
    </>
  );
});

const SupportTargets = memo(function SupportTargets({
  supports,
  selected,
  zoom,
  scale,
}: {
  supports: Entity[];
  selected: Set<string>;
  zoom: number;
  scale: number;
}) {
  return (
    <>
      {supports.map((e) => (
        <g
          key={e.id}
          data-item={e.id}
          data-support={e.kind}
          className={selected.has(e.id) ? "chosen" : "item"}
          color={selected.has(e.id) ? "#1269ef" : "transparent"}
          stroke="currentColor"
          strokeWidth={Math.max(0.6 / scale, 2 / zoom)}
        >
          <MarkView mark={entityMark(e, scale)} hit={11 / zoom} />
        </g>
      ))}
    </>
  );
});
export function DrawingPlane({
  supports,
  underlay,
  model,
  tool,
  points,
  selected,
  snap,
  ortho,
  fit,
  cursor,
  onCursor,
  pick,
  select,
  finish,
  moveDimension,
}: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ x: 900, y: 640 }),
    [pan, setPan] = useState(origin),
    [factor, setFactor] = useState(1);
  const [hint, setHint] = useState(""),
    [box, setBox] = useState<[Point, Point]>();
  const [placement, setPlacement] = useState<{ id: string; position: Point }>();
  const drag = useRef<Drag | undefined>(undefined);
  const s = model.sheet,
    [width, height] = paper(s);
  const zoom = Math.max(0.00001, Math.min(size.x / (width + 24), size.y / (height + 24)) * s.scale * factor);
  const center = add(mul(size, 0.5), pan);
  const pixel = (p: Point) => ({
    x: center.x + (p.x - s.center.x) * zoom,
    y: center.y - (p.y - s.center.y) * zoom,
  });
  const world = (p: Point) => ({
    x: (p.x - center.x) / zoom + s.center.x,
    y: (center.y - p.y) / zoom + s.center.y,
  });
  const layers = useMemo(() => new Map(model.layers.map((l) => [l.id, l])), [model]);
  const visible = useMemo(() => model.entities.filter((e) => !layers.get(e.layerId)?.hidden), [model, layers]);
  const targets = useMemo(
    () => [...supports, ...visible.filter((e) => !layers.get(e.layerId)?.noSnap)],
    [visible, layers, supports],
  );
  const target = [...visible, ...supports].find((e) => selected.has(e.id) && e.kind !== "POINT");
  useLayoutEffect(() => {
    const el = ref.current!;
    const obs = new ResizeObserver(([entry]) =>
      setSize({ x: entry.contentRect.width, y: entry.contentRect.height }),
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  useLayoutEffect(() => {
    setPan(origin);
    setFactor(1);
  }, [fit]);
  function release() {
    const action = drag.current;
    drag.current = undefined;
    setBox(undefined);
    setPlacement(undefined);
    if (action && ref.current?.hasPointerCapture(action.pointer))
      ref.current.releasePointerCapture(action.pointer);
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") release();
    };
    window.addEventListener("blur", release);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("blur", release);
      window.removeEventListener("keydown", esc);
    };
  }, []);
  useEffect(() => {
    release();
    setHint("");
  }, [tool, snap, model]);
  function xy(e: { clientX: number; clientY: number }) {
    const rect = ref.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  const centerRef = useRef<string | undefined>(undefined);
  function locate(at: Point) {
    let p = world(at);
    const found =
      snap && !["select", "erase", "trim", "extend"].includes(tool)
        ? snapPoint(targets, p, 10 / zoom, points)
        : undefined;
    centerRef.current = tool === "circle" && !points.length ? found?.supportId : undefined;
    setHint(centerRef.current ? "关联圆心" : (found?.label ?? ""));
    if (found) return found.point;
    const a = points.at(-1);
    if (ortho && a && ["line", "move", "copy"].includes(tool))
      p = Math.abs(p.x - a.x) > Math.abs(p.y - a.y) ? { ...p, y: a.y } : { ...p, x: a.x };
    return p;
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (drag.current || e.button > 1) return;
    const at = xy(e);
    const id = (e.target as Element).closest("[data-item]")?.getAttribute("data-item") ?? undefined;
    const dim =
      moveDimension &&
      tool === "select" &&
      e.button === 0 &&
      !e.shiftKey &&
      !e.ctrlKey &&
      model.dimensions.find((d) => d.id === id);
    drag.current = {
      dimension: dim && !layers.get(dim.layerId)?.locked ? dim.position : undefined,
      pointer: e.pointerId,
      at,
      start: world(at),
      id,
      extend: e.shiftKey || e.ctrlKey,
      pan: e.button === 1 ? pan : undefined,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    e.preventDefault();
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const at = xy(e),
      d = drag.current;
    if (d?.pan) {
      setPan(add(d.pan, sub(at, d.at)));
      return;
    }
    if (d && tool === "select" && !d.id && distance(at, d.at) > 3) setBox([d.at, at]);
    if (d?.dimension && d.id && distance(at, d.at) > 3) {
      setPlacement({ id: d.id, position: add(d.dimension, sub(world(at), d.start)) });
    } else setPlacement(undefined);
    onCursor(locate(at));
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    release();
    if (d.pan) return;
    const at = xy(e);
    if (d.dimension && d.id && distance(at, d.at) > 3) {
      moveDimension?.(d.id, add(d.dimension, sub(world(at), d.start)));
    } else if (tool === "select" && !d.id && distance(at, d.at) > 3) {
      select(windowSelection(visible, d.start, world(at)), d.extend);
    } else pick(locate(at), d.id, d.extend, undefined, centerRef.current);
  }
  const drafts: Entity[] = geometry(tool, [...points, cursor], "preview");
  const drafting = tool === "line" || tool === "arc" || tool === "circle" || tool === "rectangle";
  if ((points.length === 1 && groupTools.includes(tool)) || (tool === "stretch" && points.length === 3))
    for (const e of visible) if (selected.has(e.id)) drafts.push(transformEntity(tool, points, cursor, e));
  if (tool === "offset" && target) {
    const offset = offsetEntity(target, cursor);
    if (offset) drafts.push(offset);
  }
  const windowBox = tool === "stretch" && points.length === 1 ? [pixel(points[0]), pixel(cursor)] : box;
  const at = pixel(cursor),
    zero = pixel(origin);
  return (
    <svg
      className="drawing-plane"
      data-testid="drawing-plane"
      aria-label="二维绘图区"
      tabIndex={0}
      ref={ref}
      onWheel={(e) => {
        const next = Math.min(500, Math.max(0.025, factor * Math.exp(-Math.sign(e.deltaY) * 0.16)));
        setPan(add(pan, mul(sub(xy(e), center), 1 - next / factor)));
        setFactor(next);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        finish();
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <g
        transform={`translate(${center.x} ${center.y}) scale(${zoom} ${-zoom}) translate(${-s.center.x} ${-s.center.y})`}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect
          x={s.center.x - width / (2 * s.scale)}
          y={s.center.y - height / (2 * s.scale)}
          width={width / s.scale}
          height={height / s.scale}
          fill="white"
          stroke="#b6c3d2"
          strokeWidth={1 / zoom}
          className="paper-shadow"
        />
        {underlay}
        <SupportTargets supports={supports} selected={selected} zoom={zoom} scale={s.scale} />
        <DrawingObjects supports={supports} model={model} selected={selected} zoom={zoom} placement={placement} />
        <g
          pointerEvents="none"
          color="#1473dc"
          stroke="currentColor"
          strokeWidth={1.6 / zoom}
          strokeDasharray={`${5 / zoom} ${3 / zoom}`}
        >
          {drafts.map((e, i) => (
            <MarkView key={i} mark={entityMark(e, s.scale)} />
          ))}
          {tool === "dimension" && target && (
            <MarkView
              mark={dimensionMark(
                target,
                { kind: dimKind(target), position: cursor, layerId: "", id: "", entityId: target.id },
                s.scale,
              )}
            />
          )}
        </g>
      </g>
      <g pointerEvents="none">
        <path d={`M${zero.x - 5} ${zero.y}h10M${zero.x} ${zero.y - 5}v10`} stroke="#99a7b8" />
        {drafting && points.map((p, i) => <circle key={i} cx={pixel(p).x} cy={pixel(p).y} r={3} fill="#1777cb" />)}
        {drafting && points.length > 0 && !(tool === "arc" && points.length === 2) && (
          <g transform={`translate(${at.x + 12} ${at.y + 16})`}>
            <rect width="86" height="22" rx="4" fill="#f2f8ff" stroke="#9ebbd9" />
            <text x="6" y="15" fontSize="12" fill="#18548a">
              {fmt(distance(points.at(-1)!, cursor))} mm
            </text>
          </g>
        )}
        {hint && (
          <g transform={`translate(${at.x} ${at.y})`}>
            <rect x="-5" y="-5" width="10" height="10" stroke="#008873" strokeWidth="2" fill="none" />
            <rect x="12" y="-29" width={hint.length * 13 + 10} height="21" rx="4" fill="#066557" />
            <text x="17" y="-14" fill="#fff" fontSize="12">
              {hint}
            </text>
          </g>
        )}
        {windowBox && (
          <rect
            x={Math.min(windowBox[0].x, windowBox[1].x)}
            y={Math.min(windowBox[0].y, windowBox[1].y)}
            width={Math.abs(windowBox[0].x - windowBox[1].x)}
            height={Math.abs(windowBox[0].y - windowBox[1].y)}
            stroke={windowBox[0].x > windowBox[1].x ? "#09806f" : "#136cd1"}
            fill={windowBox[0].x > windowBox[1].x ? "#0ca47924" : "#136cd124"}
            strokeDasharray={windowBox[0].x > windowBox[1].x ? "5 3" : undefined}
          />
        )}
      </g>
    </svg>
  );
}

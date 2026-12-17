import { PlanarSurface, usePlanarViewport } from "../../cad/viewport2d/planar-viewport";
import { dimensionFor } from "./measure";
import { relationNames, type Relation } from "./constraints";
import { StrokeLayer } from "../../cad/viewport2d/stroke-layer";
import { pixels } from "./stroke";
import {
  dimensionHitTarget,
  annotationWindow,
  dynamicReadout,
  lineTracking,
  track,
  alignPoint,
  type Guide,
} from "./precision";
import { CadIcon } from "../../cad/overlay/cad-icons";
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  fmt,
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
  paper,
  type Dimension,
  distance,
} from "./model";
import { useUIPreferences } from "../../state/ui-preferences";
import type { Placement } from "./sheet-geometry";
import { objectKey, projectionOwner, pointConstruction, constructionTool } from "./model";
import { dimensionMark, entityMark, graphics, path, type Mark } from "./vectors";
import { groupTools, stretchSelection, type StretchSelection, offsetEntity } from "./modify";
import {
  type SnapHit,
  closestEdge,
  sourceChoices,
  dimensionSnap,
  constraintSnap,
  snapPoint,
  windowSelection,
} from "./picking";

type DimensionPlacement = Pick<Dimension, "id" | "position">;

type Props = {
  editView?: (id: string) => void;
  constructionPreview?: Entity;
  firstOperand?: { entity: Entity; role?: SnapHit["role"] };
  precisePoints: boolean;
  pickedPoints: Point[];
  placingDimension: boolean;
  extra: Entity[];
  collecting: boolean;
  attention?: Set<string>;
  preview?: Drawing;
  previewSupports?: Entity[];
  batch: Float32Array;
  placingViews?: React.RefObject<Placement | null>;
  viewBase?: Point;
  editingNote: boolean;
  placeNote?: (at: Point) => void;
  associating?: boolean;
  pointTargets: boolean;
  concentric: boolean;
  showRelations: boolean;
  previewNote?: (at: Point) => void;

  draftDim?: Dimension;
  supports: Entity[];
  pickable: Entity[];
  snappable: Entity[];
  underlay: (pixelsPerMM: number) => React.ReactNode;
  model: Drawing;
  tool: Tool;
  points: Point[];
  selected: Set<string>;
  snap: boolean;
  ortho: boolean;
  tracking: boolean;
  fit: number;
  cursor: Point;
  onCursor: (p: Point) => void;
  pick: (point: Point, id?: string, extend?: boolean, scalar?: number, hit?: SnapHit) => void;
  select: (ids: string[], extend: boolean, stretch?: StretchSelection) => void;
  corner?: Point;
  offsetDistance?: number;
  finish: () => void;
  pendingDimension?: DimensionPlacement;
  moveDimension?: (id: string, position: Point) => void;
};
type Drag = {
  pointer: number;
  start: Point;
  at: Point;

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
      <path d={d} vectorEffect="non-scaling-stroke" />
      {hit && (
        <path
          d={d}
          stroke="transparent"
          strokeWidth={hit}
          vectorEffect="non-scaling-stroke"
          strokeDasharray="none"
          pointerEvents="stroke"
        />
      )}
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
const DrawingObjects = memo(function DrawingObjects({
  model,
  showRelations,
  selected,
  attention,
  zoom,
  placement,
  supports,
}: {
  showRelations: boolean;
  supports: Entity[];
  placement?: DimensionPlacement;
  model: Drawing;
  selected: Set<string>;
  attention?: Set<string>;
  zoom: number;
}) {
  const items = useMemo(() => graphics(model, supports), [model, supports]);
  const visible = new Set(items.map((i) => i.id)),
    entities = new Map([...model.entities, ...supports].map((e) => [e.id, e]));
  const labels = new Map<string, number>();
  const focus = new Set(
    model.constraints.filter((c) => selected.has(c.id)).flatMap((c) => c.references.map((r) => r.entityId)),
  );
  const annotated = new Set(
    model.dimensions.filter((d) => visible.has(d.id) && !d.secondId && !d.anchor).map((d) => d.entityId),
  );
  return (
    <>
      {items.map(({ id, mark, layer, detached }) => {
        const moving = placement?.id === id;
        const dim = moving ? model.dimensions.find((d) => d.id === id) : undefined;
        const source = dim?.frozen?.[0] ?? (dim && entities.get(dim.entityId));
        if (dim && source && placement)
          mark = dimensionMark(
            source,
            { ...dim, position: placement.position },
            model.sheet.scale,
            dim.frozen?.[1] ?? entities.get(dim.secondId ?? ""),
          );
        const chosen = attention?.has(id) || moving || selected.has(id) || focus.has(id);
        return (
          <g
            key={id}
            data-item={id}
            data-detached={detached || undefined}
            data-dimension={mark.text ? id : undefined}
            ref={mark.text ? dimensionHitTarget(mark.strokes) : undefined}
            className={chosen ? "chosen" : "item"}
            style={mark.text ? { cursor: "move" } : undefined}
            color={attention?.has(id) ? "#008474" : chosen ? "#1269ef" : detached ? "#bc4924" : layer.color}
            stroke="currentColor"
            strokeWidth={Math.max(chosen ? 2 : 1, pixels(layer.width))}
            strokeDasharray={
              entities.get(id)?.construction ? "14 3 2 3" : layer.dashed ? [8, 4].join(" ") : undefined
            }
          >
            {detached && <title>已断连 · 不参与出图</title>}
            <MarkView mark={mark} hit={11} />
          </g>
        );
      })}
      {model.constraints.map((c) => {
        const lit = selected.has(c.id) || c.references.some((r) => selected.has(r.entityId));
        if (!showRelations && !lit && c.value === undefined) return null;
        const id = (c.references.find((r) => visible.has(r.entityId)) ?? c.references[0]).entityId,
          e = entities.get(id);
        if (!e || !visible.has(id) || (c.value !== undefined && annotated.has(id))) return null;
        const role = c.references.find((r) => r.entityId === id)!.subElement;
        const a =
          e.kind === "LINE" && role === "END"
            ? e.end
            : e.kind === "LINE" && role === "START"
              ? e.start
              : anchor(e);
        const slot = id + ":" + role;
        const index = labels.get(slot) ?? 0;
        labels.set(slot, index + 1);
        const text = c.value === undefined ? "" : fmt(c.value);
        return (
          <g
            key={c.id}
            data-item={c.id}
            transform={`translate(${a.x} ${a.y}) scale(${1 / zoom} ${-1 / zoom}) translate(0 ${-14 - index * 18})`}
            className="drawing-badge"
            data-relation={c.kind}
          >
            <title>{relationNames[c.kind as Relation] ?? "驱动尺寸"}</title>
            <rect
              x={text ? -5 - text.length * 3.5 : -9}
              y={-8}
              width={text ? 10 + text.length * 7 : 18}
              height="16"
              rx="3"
              fill={lit ? "#0964cc" : "#daefed"}
            />
            {text ? (
              <text
                fontSize={12}
                textAnchor="middle"
                dominantBaseline="central"
                fill={lit ? "white" : "#166d61"}
              >
                {text}
              </text>
            ) : (
              <g transform="translate(-8 -8) scale(.8)" color={lit ? "white" : "#166d61"}>
                <CadIcon name={c.kind.toLowerCase()} />
              </g>
            )}
          </g>
        );
      })}
    </>
  );
});

const SupportTargets = memo(function SupportTargets({
  views,
  supports,
  selected,
  attention,
  scale,
}: {
  views: Drawing["views"];
  supports: Entity[];
  selected: Set<string>;
  attention?: Set<string>;
  scale: number;
}) {
  return (
    <>
      {supports.map((e, i) =>
        e.alternatives && e.id !== e.alternatives[0] ? null : (
          <g
            key={e.id + ":" + i}
            data-item={e.id}
            data-direction={views?.find((v) => v.id === projectionOwner(e.id))?.direction}
            data-support={e.alternatives || e.id.startsWith("ink:") ? undefined : e.kind}
            data-candidates={e.alternatives?.length}
            data-ink-stroke={e.alternatives || e.id.startsWith("ink:") ? e.kind : undefined}
            data-hidden={e.layerId === "projection-hidden" || undefined}
            className={
              selected.has(e.id) ||
              e.alternatives?.some((id) => selected.has(id)) ||
              selected.has(objectKey(e.id))
                ? "chosen"
                : "item"
            }
            color={
              attention?.has(e.id)
                ? "#008474"
                : selected.has(e.id) ||
                    e.alternatives?.some((id) => selected.has(id)) ||
                    selected.has(objectKey(e.id))
                  ? "#1269ef"
                  : "transparent"
            }
            stroke="currentColor"
            strokeWidth={attention?.has(e.id) ? 3 : 2}
          >
            <MarkView mark={entityMark(e, scale)} hit={11} />
          </g>
        ),
      )}
    </>
  );
});
export function DrawingPlane({
  editView,
  constructionPreview,
  firstOperand,
  extra,
  collecting,
  preview,
  attention,
  previewSupports,
  precisePoints,
  pickedPoints,
  placingDimension,
  associating,
  pointTargets,
  concentric,
  showRelations,
  batch,
  placingViews,
  viewBase,
  editingNote,
  placeNote,
  previewNote,

  draftDim,
  supports,
  pickable,
  snappable,
  underlay,
  model,
  tool,
  points,
  selected,
  snap,
  ortho,
  tracking,
  fit,
  cursor,
  onCursor,
  pick,
  select,
  corner,
  offsetDistance,
  finish,
  pendingDimension,
  moveDimension,
}: Props) {
  const crosshair = useUIPreferences((s) => s.drawingCrosshair);
  const [hover, setHover] = useState(false);
  const [hint, setHint] = useState(""),
    [box, setBox] = useState<[Point, Point]>();
  const acquired = useRef<Point[]>([]);
  const acquiredLine = useRef<Point | undefined>(undefined);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [placement, setPlacement] = useState<DimensionPlacement>();
  const drag = useRef<Drag | undefined>(undefined);
  const s = model.sheet,
    [width, height] = paper(s);
  const camera = usePlanarViewport(
    { x: -width / 2 - 12, y: -height / 2 - 12, width: width + 24, height: height + 24 },
    fit,
  );
  const { ref, size, center } = camera;
  const zoom = camera.scale * s.scale;
  const pixel = (p: Point) =>
    camera.pixel({ x: (p.x - s.center.x) * s.scale, y: (s.center.y - p.y) * s.scale });
  const world = (at: Point) => {
    const p = camera.world(at);
    return { x: s.center.x + p.x / s.scale, y: s.center.y - p.y / s.scale };
  };
  const layers = useMemo(() => new Map(model.layers.map((l) => [l.id, l])), [model]);
  const visible = useMemo(
    () => model.entities.filter((e) => !layers.get(e.layerId)?.hidden),
    [model, layers],
  );
  const constraintTargets = useMemo(
    () =>
      pointTargets || concentric
        ? [...visible, ...pickable.filter((e) => !e.id.startsWith("ink:"))].filter(
            (e) => !layers.get(e.layerId)?.locked && (!concentric || e.kind === "CIRCLE" || e.kind === "ARC"),
          )
        : [],
    [visible, layers, pointTargets, concentric, pickable],
  );
  const targets = useMemo(
    () => [...snappable, ...visible.filter((e) => !layers.get(e.layerId)?.noSnap)],
    [visible, layers, snappable],
  );
  const candidates = useMemo(() => {
    const draft = tool === "line" ? geometry("line", points, "preview") : [];
    const exclude = points.length > 0 && groupTools.includes(tool) && tool !== "copy";
    return [...targets, ...extra, ...draft].filter((e) => !exclude || !selected.has(objectKey(e.id)));
  }, [targets, extra, tool, points, selected]);
  const target = [...visible, ...supports].find((e) => selected.has(e.id) && e.kind !== "POINT");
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
    setGuides([]);
    acquired.current = [];
    acquiredLine.current = undefined;
  }, [
    tool,
    associating,
    pointTargets,
    concentric,
    precisePoints,
    placingDimension,
    points,
    collecting,
    snap,
    tracking,
    model,
    editingNote,
    !!placeNote,
    placingViews,
    viewBase,
    !!previewNote,
  ]);
  function xy(e: { clientX: number; clientY: number }) {
    const rect = ref.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  const [choices, setChoices] = useState<SnapHit[]>([]);
  const [over, setOver] = useState<string>();
  useEffect(() => {
    setChoices([]);
    setOver(undefined);
  }, [tool, selected]);
  useEffect(() => {
    if (!choices.length) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      setChoices([]);
      setOver(undefined);
      ref.current?.focus();
    };
    window.addEventListener("keydown", dismiss, true);
    return () => window.removeEventListener("keydown", dismiss, true);
  }, [choices]);
  const capture = useRef<SnapHit | undefined>(undefined);
  function closestSnap(p: Point, draft: Point[] = [], preferred?: string) {
    const r = 10 / zoom;
    if (pointConstruction(tool) || tool === "mark") {
      const found = dimensionSnap(
        targets.filter((e) => !e.id.startsWith("ink:") && (tool !== "mark" || "center" in e)),
        p,
        r,
        tool !== "mark",
        preferred,
      );
      if (found || tool === "mark") return found;
    }
    if (tool === "dimension" && !placingDimension) {
      const hit = dimensionSnap(
        targets.filter((e) => !e.id.startsWith("ink:")),
        p,
        r,
        precisePoints,
        preferred,
      );
      if (hit) return hit;
      if (preferred && !precisePoints && targets.some((e) => e.id === preferred && !e.id.startsWith("ink:")))
        return { point: p, entityId: preferred, label: "" } as SnapHit;
      if (!draftDim) return;
    }
    return snapPoint(candidates, p, r, draft);
  }
  function locate(at: Point, preferred?: string, alt = false) {
    const p = world(at);
    const placement = placingViews?.current;
    if (placement && alt) {
      setHint("");
      setGuides([]);
      return p;
    }
    if (!placement && (pointTargets || concentric)) {
      const match = constraintSnap(constraintTargets, p, 10 / zoom, preferred);
      capture.current = match;
      setHint(match?.label ?? "");
      setGuides([]);
      return match?.point ?? p;
    }
    const enabled = !collecting && snap && !["select", "erase", "trim", "extend"].includes(tool);
    const found = placement
      ? snap
        ? snapPoint([...candidates, ...placement.candidates], p, 10 / zoom, [], true, placement.base)
        : undefined
      : enabled
        ? closestSnap(p, points, preferred)
        : undefined;
    capture.current = found;
    const other = firstOperand && found?.entityId && targets.find((e) => e.id === found.entityId);
    const circleToLine =
      firstOperand &&
      other &&
      (("center" in firstOperand.entity &&
        (!firstOperand.role || firstOperand.role === "CENTER") &&
        other.kind === "LINE" &&
        !found?.role) ||
        (firstOperand.entity.kind === "LINE" &&
          !firstOperand.role &&
          "center" in other &&
          (!found?.role || found.role === "CENTER")));
    setHint(circleToLine ? "圆心到直线" : (found?.label ?? ""));
    if (found) {
      setGuides([]);
      if (tracking && found.direction) acquiredLine.current = found.direction;
      if (tracking && found.label !== "最近点")
        acquired.current = [
          found.point,
          ...acquired.current.filter((q) => distance(q, found.point) > 1e-7),
        ].slice(0, 6);
      return found.point;
    }
    if (!placement && (collecting || ["select", "erase", "extend", "trim"].includes(tool))) return p;
    if (snap && tracking && tool === "dimension" && draftDim) {
      const aligned = alignPoint(
        p,
        extra.flatMap((e) => (e.kind === "POINT" ? [e.point] : e.kind === "LINE" ? [e.start, e.end] : [])),
        5 / zoom,
      );
      if (aligned.guides.length) {
        setGuides(aligned.guides);
        return aligned.point;
      }
    }
    const a = placement ? placement.base : points.at(-1);
    if (!placement && snap && tracking && tool === "line" && a && !ortho) {
      const directions = points.length >= 2 ? [sub(a, points[points.length - 2])] : [];
      if (acquiredLine.current) directions.push(acquiredLine.current);
      const guide = lineTracking(p, a, directions, 5 / zoom);
      if (guide) {
        setHint(guide.label);
        setGuides([{ from: a, to: guide.point }]);
        return guide.point;
      }
    }
    const aligned = track(
      p,
      a,
      tracking && placement
        ? [...placement.centers, ...acquired.current]
        : snap && tracking
          ? acquired.current
          : [],
      tracking ? 6 / zoom : 0,
      ortho && !!a && (!!placement || ["line", "move", "copy", "mirror", "stretch"].includes(tool)),
      tracking,
    );
    setGuides(aligned.guides);
    return aligned.point;
  }
  function notePoint(at: Point, alt: boolean) {
    const found = snap && !alt ? closestSnap(world(at)) : undefined;
    setHint(found?.label ?? "");
    if (found) {
      onCursor(found.point);
      setGuides([]);
      return mul(sub(found.point, s.center), s.scale);
    }
    const raw = { x: ((at.x - center.x) * s.scale) / zoom, y: ((center.y - at.y) * s.scale) / zoom };
    const result = alignPoint(
      raw,
      [origin, ...(model.sheet.notes ?? []).map((n) => n.position)],
      snap && tracking && !alt ? (7 * s.scale) / zoom : 0,
    );
    const local = (p: Point) => add(s.center, mul(p, 1 / s.scale));
    setGuides(result.guides.map(({ from, to }) => ({ from: local(from), to: local(to) })));
    return result.point;
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (!e.currentTarget.contains(e.target as Node) || drag.current || e.button !== 0) return;
    const at = xy(e);
    if (e.button === 0) {
      if (placingViews) {
        e.preventDefault();
        e.currentTarget.focus();
        const p = locate(at, undefined, e.altKey);
        onCursor(p);
        const viewID = (e.target as Element).closest("[data-draft-id]")?.getAttribute("data-draft-id");
        placingViews.current?.accept(p, viewID ?? undefined);
        return;
      }
      if (placeNote) {
        e.preventDefault();
        placeNote(notePoint(at, e.altKey));
        setHint("");
        setGuides([]);
        return;
      }
    }
    const border = (e.target as Element).closest("[data-border]")?.getAttribute("data-border");
    const owner = (e.target as Element)
      .closest("[data-view-boundary]")
      ?.closest("[data-owner]")
      ?.getAttribute("data-owner");
    const id =
      owner && tool === "select"
        ? "view:" + owner
        : border && (tool === "select" || tool === "erase")
          ? "frame:" + border
          : ((e.target as Element).closest("[data-item]")?.getAttribute("data-item") ?? undefined);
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
    };
    // Keep the browser's click and double-click target on a note. Pointer
    // moves and releases still bubble to the sheet during window selection.
    const grab = id?.startsWith("note:") && tool === "select" ? (e.target as Element) : e.currentTarget;
    grab.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    e.preventDefault();
  }
  function movedDimension(d: Drag, at: Point) {
    const raw = add(d.dimension!, sub(world(at), d.start));
    if (!snap) return raw;
    const others = extra.filter((e) => e.id !== d.id);
    return (
      snapPoint([...targets, ...others], raw, 9 / zoom)?.point ??
      (tracking
        ? alignPoint(
            raw,
            others.flatMap((e) => (e.kind === "POINT" ? [e.point] : [])),
            6 / zoom,
          ).point
        : raw)
    );
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    setHover(true);
    const at = xy(e),
      d = drag.current;

    if (d && (tool === "select" || collecting) && !d.dimension && distance(at, d.at) > 3) setBox([d.at, at]);
    if (d?.dimension && d.id && distance(at, d.at) > 3) {
      setPlacement({ id: d.id, position: movedDimension(d, at) });
    } else setPlacement(undefined);
    if (placingViews) {
      const p = locate(at, undefined, e.altKey);
      onCursor(p);
      placingViews.current?.hover(p);
    }
    if (previewNote) previewNote(notePoint(at, e.altKey));
    if (!placingViews && !editingNote && !choices.length) {
      const id = (e.target as Element).closest("[data-item]")?.getAttribute("data-item") ?? undefined;
      onCursor(locate(at, id));
      if ((tool === "dimension" && !placingDimension) || constructionTool(tool))
        setOver(capture.current?.role ? undefined : (capture.current?.entityId ?? id));
    }
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    release();

    const at = xy(e);
    if (d.dimension && d.id && distance(at, d.at) > 3) {
      moveDimension?.(d.id, movedDimension(d, at));
    } else if (corner || ((tool === "select" || collecting) && distance(at, d.at) > 3)) {
      const a = corner ?? d.start,
        b = world(at),
        pa = corner ? pixel(a) : d.at;
      const full = annotationWindow(
        e.currentTarget,
        { x: Math.min(at.x, pa.x), y: pa.y },
        { x: Math.max(at.x, pa.x), y: at.y },
      );
      const stretch = stretchSelection(model, pickable, a, b, 0.5 / zoom, full);
      select(
        [
          ...annotationWindow(e.currentTarget, d.at, at),
          ...windowSelection([...visible, ...pickable], d.start, world(at), 0.5 / zoom),
        ],
        d.extend,
        stretch,
      );
    } else {
      const p = locate(at, d.id);
      setOver(undefined);

      const item =
        d.id && model.dimensions.some((dim) => dim.id === d.id)
          ? (closestEdge([...pickable, ...visible], p, 2 / zoom) ?? d.id)
          : d.id;
      const hit = capture.current;
      const options =
        (tool === "dimension" && !placingDimension) || constructionTool(tool) || associating
          ? sourceChoices(
              pickable,
              hit?.entityId || hit?.choices ? hit : { point: p, label: "", entityId: item },
              item,
              6 / zoom,
            ).choices
          : undefined;
      setChoices(options ?? []);
      if (options) return;
      pick(
        p,
        pointTargets ? capture.current?.entityId : concentric ? (capture.current?.entityId ?? item) : item,
        d.extend,
        undefined,
        capture.current,
      );
    }
  }
  const ambiguousLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const choice of choices) {
      const e = pickable.find((t) => t.id === choice.entityId && t.alternatives);
      if (!e) continue;
      const name = e.domain?.sourceLabel ?? "";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [choices, pickable]);
  const highlighted = over && targets.find((e) => e.id === over);
  const emphasized = useMemo(() => {
    if (!choices.length || !highlighted || !highlighted.related) return attention;
    const items = new Set(attention);
    for (const e of pickable) if (e.related === highlighted.related) items.add(e.id);
    return items;
  }, [choices, highlighted, pickable, attention]);
  if (
    firstOperand &&
    highlighted &&
    highlighted.id !== firstOperand.entity.id &&
    !precisePoints &&
    !choices.length
  )
    draftDim = dimensionFor([firstOperand.entity, highlighted], cursor, "A", [firstOperand.role, undefined]);
  const drafts: Entity[] = geometry(tool, [...points, cursor], "preview");
  if (constructionPreview) drafts.push(constructionPreview);
  const drafting = tool === "line" || tool === "arc" || tool === "circle" || tool === "rectangle";
  if (tool === "offset" && target) {
    const offset = offsetEntity(target, cursor, undefined, offsetDistance);
    if (offset) drafts.push(offset);
  }
  const windowBox = corner ? [pixel(corner), pixel(cursor)] : box;
  const readout =
    viewBase && hover
      ? dynamicReadout("move", [viewBase], cursor)
      : dynamicReadout(tool, points, cursor, target);
  const arm = crosshair === 100 ? Math.max(size.x, size.y) : (Math.min(size.x, size.y) * crosshair) / 100;
  const at = pixel(cursor),
    zero = pixel(origin);
  return (
    <PlanarSurface
      camera={camera}
      pixels
      busy={() => !!drag.current}
      className="drawing-plane"
      data-tool={tool}
      data-testid="drawing-plane"
      aria-label="二维绘图区"
      tabIndex={0}
      onContextMenu={(e) => {
        e.preventDefault();
        const node = e.target as Element;
        const item = node.closest("[data-item]")?.getAttribute("data-item");
        const key =
          node.closest("[data-owner]")?.getAttribute("data-owner") ?? (item && projectionOwner(item));
        if (tool === "select" && key && editView) {
          editView(key);
          return;
        }
        if (!placingViews && !editingNote) finish();
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerLeave={() => {
        setHover(false);
        setOver(undefined);
        setHint("");
        setGuides([]);
      }}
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
      </g>
      {!!batch.length && !placingViews && (
        <StrokeLayer data={batch} w={size.x} h={size.y} x={center.x} y={center.y} z={zoom / s.scale} />
      )}
      <g
        transform={`translate(${center.x} ${center.y}) scale(${zoom} ${-zoom}) translate(${-s.center.x} ${-s.center.y})`}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {underlay(zoom / s.scale)}
        {!placingViews && (
          <>
            <SupportTargets
              attention={emphasized}
              views={model.views}
              supports={pickable}
              selected={selected}
              scale={s.scale}
            />
            <DrawingObjects
              attention={attention}
              showRelations={showRelations}
              supports={previewSupports ?? supports}
              model={preview ?? model}
              selected={selected}
              zoom={zoom}
              placement={placement ?? pendingDimension}
            />
            {highlighted && (
              <g pointerEvents="none" color="#008873" stroke="currentColor" strokeWidth={2.5}>
                <MarkView mark={entityMark(highlighted, s.scale)} />
              </g>
            )}
            {pickedPoints.map((p, i) => (
              <circle
                key={i}
                data-dimension-point=""
                cx={p.x}
                cy={p.y}
                r={4 / zoom}
                pointerEvents="none"
                fill="#087e71"
                stroke="white"
                strokeWidth={1 / zoom}
              />
            ))}
            {(pointTargets || concentric) &&
              constraintTargets.flatMap((e) =>
                (e.kind === "LINE" ? [e.start, e.end] : [e.kind === "POINT" ? e.point : e.center]).map(
                  (p, i) => (
                    <g key={e.id + ":" + i} data-item={e.id}>
                      <circle cx={p.x} cy={p.y} r={9 / zoom} fill="transparent" />
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={3.5 / zoom}
                        fill="white"
                        stroke="#1677cf"
                        strokeWidth={1.5 / zoom}
                      />
                    </g>
                  ),
                ),
              )}
            <g
              pointerEvents="none"
              color="#1473dc"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeDasharray={"5 3"}
            >
              {drafts.map((e, i) => (
                <MarkView key={i} mark={entityMark(e, s.scale)} />
              ))}
              {draftDim &&
                (() => {
                  const find = (id?: string) =>
                    supports.find((e) => e.id === id) ?? visible.find((e) => e.id === id);
                  const e = find(draftDim.entityId);
                  return (
                    e && <MarkView mark={dimensionMark(e, draftDim, s.scale, find(draftDim.secondId))} />
                  );
                })()}
            </g>
          </>
        )}
      </g>
      <g pointerEvents="none">
        {hover && !editingNote && (
          <path
            data-crosshair={crosshair}
            stroke="#345e81"
            opacity=".8"
            fill="none"
            d={`M${Math.max(0, at.x - arm)} ${at.y}H${Math.min(size.x, at.x + arm)}M${at.x} ${Math.max(0, at.y - arm)}V${Math.min(size.y, at.y + arm)}`}
          />
        )}
        <path d={`M${zero.x - 5} ${zero.y}h10M${zero.x} ${zero.y - 5}v10`} stroke="#99a7b8" />
        {drafting &&
          points.map((p, i) => <circle key={i} cx={pixel(p).x} cy={pixel(p).y} r={3} fill="#1777cb" />)}
        {guides.map(({ from, to }, i) => {
          const a = pixel(from),
            b = pixel(to);
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#008873"
              strokeWidth="1"
              strokeDasharray="6 3"
            />
          );
        })}
        {readout && (
          <g
            className="dynamic-readout"
            transform={`translate(${Math.max(0, Math.min(size.x - 210, at.x + 14))} ${Math.max(0, Math.min(size.y - 26, at.y + 16))})`}
          >
            <rect
              width={Math.max(84, readout.length * 7.5 + 20)}
              height="23"
              rx="4"
              fill="#f2f8ff"
              stroke="#9ebbd9"
            />
            <text x="7" y="16" fontSize="12" fill="#18548a">
              {readout}
            </text>
          </g>
        )}
        {hint && !choices.length && (
          <g data-snap={hint} transform={`translate(${at.x} ${at.y})`}>
            <g stroke="#008873" strokeWidth="2" fill="none">
              {hint === "直线" || hint === "圆心到直线" ? null : hint.includes("圆心") ? (
                <>
                  <circle r={6} />
                  <path d="M-3 0H3M0 -3V3" />
                </>
              ) : hint === "中点" ? (
                <path d="M0 -6L6 5H-6Z" />
              ) : hint === "交点" ? (
                <path d="M-5 -5L5 5M-5 5L5 -5" />
              ) : (
                <rect x="-5" y="-5" width="10" height="10" />
              )}
            </g>
            <rect x="12" y="-29" width={hint.length * 13 + 10} height="21" rx="4" fill="#066557" />
            <text x="17" y="-14" fill="#fff" fontSize="12">
              {hint}
            </text>
          </g>
        )}
        {!!choices.length && (
          <foreignObject
            x={Math.max(0, Math.min(size.x - 246, at.x + 12))}
            y={Math.max(0, Math.min(size.y - 152, at.y + 10))}
            width={238}
            height={150}
            pointerEvents="auto"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
          >
            <div className="drawing-pick-list">
              {[...ambiguousLabels.values()].some((n) => n > 1) && <div>来源重合，请换视图</div>}
              {choices.map((hit) => {
                const e =
                  supports.find((t) => t.id === hit.entityId) ?? targets.find((t) => t.id === hit.entityId);
                if (!e) return null;
                const r =
                  e.kind === "ARC" || e.kind === "CIRCLE"
                    ? (e.radius * s.scale) / (e.sourceScale ?? s.scale)
                    : 0;
                return (
                  <button
                    key={e.id}
                    disabled={(ambiguousLabels.get(e.sourceLabel ?? "") ?? 0) > 1}
                    onFocus={() => setOver(e.id)}
                    onPointerEnter={() => setOver(e.id)}
                    onPointerLeave={() => setOver(undefined)}
                    onClick={() => {
                      setChoices([]);
                      setOver(undefined);
                      setHint("");
                      pick(hit.point, e.id, false, undefined, hit);
                    }}
                  >
                    {e.kind === "CIRCLE"
                      ? "圆 Ø" + fmt(2 * r)
                      : e.kind === "ARC"
                        ? "圆弧 R" + fmt(r)
                        : e.kind === "LINE"
                          ? "直线"
                          : "点"}{" "}
                    · {e.sourceLabel ?? hit.label}
                  </button>
                );
              })}
            </div>
          </foreignObject>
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
    </PlanarSurface>
  );
}

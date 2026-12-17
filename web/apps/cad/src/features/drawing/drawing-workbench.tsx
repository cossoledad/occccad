import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey } from "react";
import { sceneBackgroundColors, sceneBackgroundIsLight } from "../../cad/rendering/scene-settings";
import { useUIPreferences } from "../../state/ui-preferences";
import { lineBatch } from "./stroke";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AimOutlined, BorderOutlined, CheckOutlined, RollbackOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import type { DocumentView } from "../../types";
import { queryKeys } from "../../app/query-keys";
import { CommandRegistry } from "../../cad/command/command-registry";
import { useOperationFeedback } from "../../cad/command/operation-feedback";
import { useDocumentSessions } from "../../cad/document/document-session-context";
import { registerDocumentTab, updateOpenDocumentSummary } from "../workbench/open-document-tab";
import { makeConstruction, numberOfInputs, constructionPrompt, resolveConstructions } from "./construction";
import { type ConstructionInput, constructionTool, pointConstruction, cross, unit, sub } from "./model";
import { ExtractDialog } from "./extract-dialog";
import { useDrawingSuggestions } from "./use-drawing-suggestions";
import { dimensionCandidates, layoutCandidates } from "./suggestions";
import { ViewProperties } from "./view-properties";
import { ViewPanel } from "./view-panel";
import { DrawingUpdateDialog } from "./drawing-update";
import { useProjections, Views } from "./view-scene";
import { useLocation } from "react-router-dom";
import { type DrawingUpdate } from "./model";
import { ProjectionPreview } from "./projection-preview";
import { anchorPosition, type SnapHit } from "./picking";
import { DrawingPlane } from "./drawing-plane";
import { SheetTabs } from "./sheet-tabs";
import { App } from "antd";
import { WorkbenchLayout } from "../workbench/workbench-layout";
import { InspectorTabs } from "../workbench/workbench-inspector-panel";
import { useWorkbenchStore } from "../../state/workbench-store";
import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { type PaperNote } from "./model";
import { SourceProperties, DrawingTree, PaperGraphics, NoteDialog } from "./paper";
import {
  planRelation,
  relationNames,
  relationKinds,
  type Relation,
  relationPoint,
  singleRelation,
} from "./constraints";
import {
  LayerSelect,
  ObjectEditor,
  SheetProperties,
  DrawingInspector,
  DrawingLayers,
} from "./drawing-inspector";
import {
  type AnchorRole,
  detachedItems,
  viewKey,
  objectKey,
  chainConstraints,
  type DrawingBook,
  type Dimension,
  type Drawing,
  type Point,
  type Tool,
  aliases,
  toolNames,
  origin,
  distance,
  geometry,
  type Entity,
  newId,
  removeItems,
  fmt,
} from "./model";
import { dimensionFor, measurement, type Mode } from "./measure";
import {
  groupTools,
  transformDrawing,
  offsetEntity,
  trimLine,
  stretchSelection,
  type StretchSelection,
  type EndMask,
} from "./modify";
import { CommandProvider } from "../../cad/command/command-context";
import {
  builtinCatalog,
  documentCommandCatalog,
  projectToolbars,
  type ContextFacts,
} from "../../cad/command/workbench-catalog";
import { WorkbenchCommands } from "../workbench/workbench-commands";
import { sheetGeometry, annotationTargets, objectSelection, type Placement } from "./sheet-geometry";
import {
  interpret,
  motionHelp,
  motionOptions,
  motionTarget,
  transition,
  translation,
  type Motion,
  type MotionEvent,
} from "./command-session";
import "./drawing.css";
function promptFor(tool: Tool, n: number, chosen: boolean) {
  switch (tool) {
    case "point":
      return "指定点";
    case "line":
      return n ? "指定下一点 · Enter 完成" : "指定起点";
    case "rectangle":
      return n ? "指定对角点" : "指定第一角点";
    case "circle":
      return n ? "指定半径或圆周点" : "指定圆心";
    case "arc":
      return ["指定圆心", "指定起点", "指定逆时针终点"][n];
    case "offset":
      return chosen ? "指定通过点或输入有向距离" : "选择直线、圆或圆弧";
    case "trim":
      return "选择直线上要剪掉的部分";
    case "extend":
      return "靠近要延伸的线端点击";
    case "erase":
      return "选择要删除的对象";
    default:
      return "";
  }
}
export function DrawingWorkbench({ view }: { view: DocumentView }) {
  if (!view.drawing?.sheets?.length) return <div role="alert">工程图没有有效图页，无法打开。</div>;
  return <SheetEditor view={view} />;
}
function SheetEditor({ view }: { view: DocumentView }) {
  const { data: allCommands = builtinCatalog } = useQuery({
    queryKey: ["ui", "toolbars"],
    queryFn: api.toolbarCatalog,
    staleTime: 5 * 60_000,
  });
  const catalog = useMemo(() => documentCommandCatalog(allCommands, true), [allCommands]);
  const toolbars = useMemo(() => {
    const groups = projectToolbars(catalog);
    const history = projectToolbars(allCommands).find((g) => g.id === "history");
    if (history)
      groups.push({
        ...history,
        tabIds: [],
        items: history.items.filter((i) => i.commandId === "edit.undo" || i.commandId === "edit.redo"),
      });
    return groups;
  }, [catalog, allCommands]);
  const location = useLocation();
  const mount = (location.state as { mountPartId?: string } | null)?.mountPartId;
  const book = view.drawing!;
  const [sheetId, setSheetId] = useState(book.sheets[0].id);
  const root = book.sheets.find((s) => s.id === sheetId) ?? book.sheets[0];
  const source = book.sheets.find((s) => s.views?.length)?.views?.[0];
  const frame = view.drawingFrames?.[root.id];
  const [project, setProject] = useState<"add" | undefined>(mount && !source ? "add" : undefined);
  const placement = useRef<Placement>(null);
  const [viewBase, setViewBase] = useState<Point>();
  useEffect(() => {
    setViewBase(undefined);
    setInput("");
    warn("");
  }, [project]);
  const [motion, setMotion] = useState<Motion>();
  const collecting = motion?.step.kind === "select";
  const [dynamic, setDynamic] = useState(false);
  const [ends, setEnds] = useState<EndMask>(new Map());
  const previousWindow = useRef<StretchSelection | undefined>(undefined);
  const [offsetDistance, setOffsetDistance] = useState<number>();
  const [distanceMode, setDistanceMode] = useState(false);
  const [hoverView, setHoverView] = useState<string>();
  const [note, setNote] = useState<PaperNote>();
  const [inline, setInline] = useState(false);
  const [followingNote, followNote] = useState<string>();
  const [relation, arm] = useState<Relation>();
  const pickedEnds = useRef(new Map<string, string>());
  const [objectOpen, showObject] = useState(false);
  const [viewProperties, setViewProperties] = useState<string>();
  const editingView = root.views?.find((v) => v.id === viewProperties);
  const [extract, setExtract] = useState<string>();
  const [retained, retain] = useState(new Map<string, string>());
  const [locateRow, locateCandidate] = useState<{ key: string }>();
  const [focusRow, focus] = useState<string>();
  const [sheetProperties, setSheetProperties] = useState(false);
  const [sourceProperties, showSourceProperties] = useState(false);
  const [layersOpen, showLayers] = useState(false);
  const [revision, setRevision] = useState("");
  const [lineHits, setLineHits] = useState<(SnapHit | undefined)[]>([]);
  const centerRef = useRef<string | undefined>(undefined);
  const m = root,
    s = m.sheet;
  const scene = useProjections(m);
  const { supports, pickable, snappable } = useMemo(
    () => sheetGeometry(m, scene.projections),
    [m, scene.projections],
  );
  const extra = useMemo(() => annotationTargets(m, supports, frame), [m, supports, frame]);
  const doc = view.document,
    id = doc.id,
    client = useQueryClient(),
    sessions = useDocumentSessions(),
    feedback = useOperationFeedback();
  const mounts = useQuery({
    queryKey: ["drawing-mounts", id],
    queryFn: ({ signal }) => api.drawingMounts(id, signal),
    enabled: !source,
  });
  const sourceID = source?.partId ?? (mounts.data?.length === 1 ? mounts.data[0].id : undefined);
  useEffect(() => {
    if (!sourceID && !mounts.isPending) setProject(undefined);
  }, [sourceID, mounts.isPending]);
  const [selected, setSelected] = useState(new Set<string>()),
    [layerID, setLayerID] = useState(m.layers[0].id);
  const objects = useMemo(() => objectSelection(selected), [selected]);
  const active = root.views?.find((v) => objects.has(viewKey(v.id)));
  const layer = m.layers.find((l) => l.id === layerID) ?? m.layers[0];
  const annotation = m.layers.find((l) => l.id === "annotation") ?? layer;
  const query = useDrawingSuggestions(m, scene.projections, extract !== undefined);
  const picked = useMemo(() => new Set(retained.keys()), [retained]);
  const candidates = useMemo(
    () =>
      extract === undefined
        ? []
        : layoutCandidates(m, dimensionCandidates(m, query.data, annotation.id, extract, retained), picked),
    [m, query.data, annotation.id, extract, retained, picked],
  );
  const proposed = useMemo(
    () => candidates.flatMap((r) => (r.dim && picked.has(r.key) ? [r.dim] : [])),
    [candidates, picked],
  );
  const currentRow = candidates.find((r) => r.key === focusRow);
  const focused = currentRow?.dim;
  const previewItems = focused && !picked.has(focusRow!) ? [...proposed, focused] : proposed;
  const closeExtract = () => {
    setExtract(undefined);
    retain(new Map());
    focus(undefined);
    locateCandidate(undefined);
  };
  const [refs, setRefs] = useState<ConstructionInput[]>([]);
  const [draftPoints, setPoints] = useState<Point[]>([]),
    [cursor, setCursor] = useState(origin),
    [tool, setTool] = useState<Tool>("select");
  const points = useMemo(
    () =>
      motion?.step.kind === "target"
        ? [motion.step.base]
        : motion?.step.kind === "reference"
          ? [motion.step.start ?? motion.step.base]
          : draftPoints,
    [motion, draftPoints],
  );
  const preview = useMemo(
    () =>
      motion?.step.kind === "target"
        ? (() => {
            const next = transformDrawing(m, objects, tool, points, motionTarget(motion.step, cursor), ends);
            return resolveConstructions(next, sheetGeometry(next, scene.projections).supports);
          })()
        : undefined,
    [m, objects, tool, points, cursor, scene.projections, motion, ends],
  );
  const display = preview ?? m;
  const batch = useMemo(() => lineBatch(display, scene.projections), [display, scene.projections]);
  const previewSupports = useMemo(
    () => preview && sheetGeometry(preview, scene.projections).supports,
    [preview, scene.projections],
  );
  const [snap, setSnap] = useState(true),
    [tracking, setTracking] = useState(true),
    [showRelations, setShowRelations] = useState(false),
    [autoConstraints, setAutoConstraints] = useState(false),
    [ortho, setOrtho] = useState(false),
    [fit, setFit] = useState(0);
  const [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [opening, setOpening] = useState(true);
  const field = useRef<HTMLInputElement>(null),
    last = useRef<Tool>("line"),
    pending = useRef(false),
    base = useRef(doc.versionId);
  const disabled = busy || opening || doc.permission === "VIEWER";
  const dialogOpen = !!(
    extract !== undefined ||
    editingView ||
    objectOpen ||
    note ||
    project ||
    revision ||
    layersOpen ||
    sheetProperties ||
    sourceProperties
  );
  const controlsDisabled = disabled || dialogOpen || !!points.length;
  const support = supports.find((e) => selected.has(e.id));
  const target = support ?? m.entities.find((e) => selected.has(e.id) && e.kind !== "POINT");
  const [pendingDimension, setPendingDimension] = useState<Pick<Dimension, "id" | "position">>();
  const [dimMode, setDimMode] = useState<Mode>("A");
  const entity = (id?: string) => supports.find((e) => e.id === id) ?? m.entities.find((e) => e.id === id);
  const [dimPicks, setDimPicks] = useState<{ id: string; role?: AnchorRole }[]>([]);
  const [precisePoints, setPrecisePoints] = useState(false);
  const operands =
    tool === "dimension" && dimPicks.length
      ? dimPicks
      : [...selected].slice(0, 3).map((id) => ({ id, role: undefined }));
  const inputs: Entity[] = [],
    roles: (AnchorRole | undefined)[] = [],
    pickedPoints: Point[] = [];
  for (const { id, role } of operands) {
    const e = entity(id);
    if (!e) continue;
    inputs.push(e);
    roles.push(role);
    const point = role ? anchorPosition(e, role) : e.kind === "POINT" ? e.point : undefined;
    if (point && tool === "dimension") pickedPoints.push(point);
  }
  const previewDim = tool === "dimension" ? dimensionFor(inputs, cursor, dimMode, roles) : undefined;
  const sceneSettings = useUIPreferences((state) => state.sceneSettings);
  const [top, bottom] = sceneBackgroundColors(sceneSettings);
  const [treeOpen, showTree] = useState(true),
    [inspectorOpen, showInspector] = useState(true);
  const { modal, message } = App.useApp();
  const [warning, warn] = useState("");
  function setWarning(content: string) {
    if (content && dialogOpen && !project) void message.warning({ key: "drawing-action", content });
    else warn(content);
  }
  useOperationFailureNotification(scene.error?.error, "加载投影", {
    retry: () => void scene.error?.refetch(),
  });
  async function restore(version: string) {
    if (disabled || dialogOpen || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await api.restore(id, version);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.document(id) }),
        client.invalidateQueries({ queryKey: queryKeys.history(id) }),
        client.invalidateQueries({ queryKey: ["documents"] }),
      ]);
    } catch (e) {
      feedback(e, "恢复工程图");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const registry = useMemo(() => new CommandRegistry(), []);
  useLayoutEffect(() => {
    sessions.open(id);
    let live = true;
    void registerDocumentTab(id, client, api.openDocument)
      .catch((err) => feedback(err, "打开工程图"))
      .finally(() => {
        if (live) setOpening(false);
      });
    return () => {
      live = false;
    };
  }, [client, id, sessions, feedback]);
  useLayoutEffect(() => {
    // Keep the drop visible until React has actually received the new sheet.
    // The command promise can settle before the query observer renders it.
    setPendingDimension(undefined);
  }, [doc.versionId, root.id]);
  useLayoutEffect(() => {
    if (base.current === doc.versionId) return;
    base.current = doc.versionId;
    setNote(undefined);
    showLayers(false);
    showObject(false);
    closeExtract();
    setViewProperties(undefined);
    setSheetProperties(false);
    showSourceProperties(false);
    setRevision("");
    setProject(undefined);
    reset();
    setSelected(new Set());
  }, [doc.versionId]);
  useLayoutEffect(() => {
    registry.setContext(JSON.stringify([id, root.id]));
    setSheetId(root.id);
    setLayerID((root.layers.find((l) => !l.hidden && !l.locked) ?? root.layers[0]).id);
    setFit((x) => x + 1);
    reset();
    select([]);
    setHoverView(undefined);
  }, [root.id]);
  function reset(next: Tool = "select") {
    arm(undefined);
    setMotion(undefined);
    setEnds(new Map());
    setOffsetDistance(undefined);
    setDistanceMode(false);
    warn("");
    centerRef.current = undefined;
    setLineHits([]);
    setInline(false);
    setRefs([]);
    setDimPicks([]);
    setPrecisePoints(false);
    setDimMode("A");
    setTool(next);
    setPoints([]);
    setInput("");
  }
  function select(ids: string[], extend = false) {
    previousWindow.current = undefined;
    const next = extend ? new Set(selected) : new Set<string>();
    for (const id of ids) {
      if (extend && objectKey(id) !== id && next.has(objectKey(id))) {
        next.delete(objectKey(id));
        continue;
      }
      if (extend && id.startsWith("view:") && [...next].some((key) => objectKey(key) === id)) {
        for (const key of next) if (objectKey(key) === id) next.delete(key);
        continue;
      }
      if (extend && next.has(id)) next.delete(id);
      else next.add(id);
    }
    for (const id of pickedEnds.current.keys()) if (!next.has(id)) pickedEnds.current.delete(id);
    setSelected(next);
  }
  async function commit(
    type: "EDIT_DRAWING" | "UNDO" | "REDO",
    next?: Drawing,
    done?: () => void,
    drawingUpdate?: DrawingUpdate,
    replacement?: DrawingBook,
  ) {
    if (pending.current || disabled) return;
    pending.current = true;
    setBusy(true);

    try {
      await client.cancelQueries({ queryKey: queryKeys.document(id) });
      const result = await api.command(id, {
        type,
        versionId: doc.versionId,
        drawing:
          replacement ??
          (next ? { sheets: book.sheets.map((s) => (s.id === root.id ? next : s)) } : undefined),
        drawingUpdate,
      });
      const current = client.getQueryData<DocumentView>(queryKeys.document(id));
      if (
        current &&
        current.document.versionId !== doc.versionId &&
        current.document.versionId !== result.document.versionId
      ) {
        await client.invalidateQueries({ queryKey: queryKeys.document(id) });
      } else {
        base.current = result.document.versionId;
        client.setQueryData(queryKeys.document(id), result);
        updateOpenDocumentSummary(client, result.document);
      }
      void client.invalidateQueries({ queryKey: queryKeys.history(id) });
      void client.invalidateQueries({ queryKey: ["documents"] });
      const page = result.drawing!.sheets.find((s) => s.id === root.id) ?? result.drawing!.sheets[0];
      const ids = new Set([...page.entities, ...page.dimensions, ...page.constraints].map((e) => e.id));
      for (const v of page.views ?? []) ids.add(viewKey(v.id));
      for (const n of page.sheet.notes ?? []) ids.add("note:" + n.id);
      setSelected((old) => new Set([...old].filter((x) => ids.has(x))));
      done?.();
      return result.document.versionId !== doc.versionId;
    } catch (error) {
      const message = String(error);
      if (message.includes("BASE_REVISION_CHANGED")) {
        reset();
        select([]);
        await client.invalidateQueries({ queryKey: queryKeys.document(id) });
        setWarning("图纸版本已变化，已重新加载，请重新选择");
      } else if (message.includes("geometry fixed")) setWarning("请先解除固定约束再移动图元");
      else if (message.includes("DRAWING_OUTSIDE_SUPPORT")) setWarning("落点超出线段或圆弧");
      else if (message.includes("DRAWING_TRANSFORM_CONFLICT") || message.includes("DRAWING_LINK_CONFLICT"))
        setWarning("移动或旋转与约束冲突");
      else if (message.includes("DRAWING_CONSTRUCTION_INVALID")) setWarning("辅助标注的引用失效或几何退化");
      else if (message.includes("DRAWING_SUPPORT_INVALID")) setWarning("投影引用失效，请重新选择");
      else if (message.includes("layer locked")) setWarning("图层已锁定，请先解锁相关图层");
      else if (message.includes("CONFLICTING")) setWarning("约束冲突，请检查已有关系与驱动尺寸");
      else if (message.includes("REDUNDANT")) setWarning("该约束已由现有关系确定");
      else if (message.includes("sketch solve")) setWarning("几何求解未完成，图纸保持原样");
      else if (message.includes("DRAWING_DIMENSION_INVALID"))
        setWarning("标注对象的几何关系已变化，请重新选择");
      else if (message.includes("DRAWING_GAP_INVALID")) setWarning("余量使半径无效，请调整数值");
      else if (message.includes("DRAWING_PREVIEW_CHANGED")) {
        setRevision("");
        setWarning("更新结果已变化，请重新预览");
      } else feedback(error, "工程图编辑");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function moveDimension(id: string, position: Point) {
    if (pending.current || disabled) return;
    const dimensions = m.dimensions.map((d) => (d.id === id ? { ...d, position } : d));
    setPendingDimension({ id, position });
    const changed = await commit("EDIT_DRAWING", { ...m, dimensions }, () => select([id]));
    if (!changed) setPendingDimension(undefined);
  }
  function saveNote(value?: PaperNote) {
    if (!note || (value && !value.text.trim())) return;
    const notes = (root.sheet.notes ?? []).filter((n) => n.id !== note.id);
    if (value) notes.push({ ...value, scaleFor: undefined });
    void commit("EDIT_DRAWING", { ...root, sheet: { ...root.sheet, notes } }, () => {
      setNote(undefined);
      setInline(false);
    });
  }
  function save(next: Drawing, done?: () => void) {
    void commit("EDIT_DRAWING", next, done);
  }
  function erase(ids: Set<string>) {
    const keys = objectSelection(ids);
    const apply = () =>
      save(removeItems(m, keys), () => {
        reset();
        select([]);
      });
    if ([...keys].some((id) => id.startsWith("view:"))) {
      modal.confirm({
        title: "删除投影及引用它的标注和约束？",
        content: "保留未选中的独立图元。",
        okText: "删除",
        cancelText: "取消",
        onOk: apply,
      });
    } else apply();
  }
  function collect(ids: string[], toggle = false) {
    const next = new Set(objects);
    const mask = new Map(ends);
    for (const key of objectSelection(ids)) {
      mask.delete(key);
      if (key.startsWith("frame:") || m.constraints.some((c) => c.id === key)) continue;
      if (toggle && next.has(key)) next.delete(key);
      else next.add(key);
    }
    setEnds(mask);
    setSelected(next);
  }
  function validGroup(next: Tool, group = objects) {
    if (
      [...m.entities, ...m.dimensions].some(
        (e) => group.has(e.id) && m.layers.some((l) => l.id === e.layerId && (l.hidden || l.locked)),
      )
    ) {
      setWarning("请选择可编辑图层上的对象");
      return false;
    }
    if (
      m.entities.some(
        (e) =>
          group.has(e.id) &&
          e.construction?.inputs.some((r) => r.entityId && !group.has(objectKey(r.entityId))),
      )
    ) {
      setWarning("请同时选择辅助标注的来源，或直接移动来源");
      return false;
    }
    if (next === "mirror" && [...objects].some((id) => id.startsWith("view:"))) {
      setWarning("投影不支持镜像");
      return false;
    }
    if ([...group].some((id) => id.startsWith("frame:") || m.constraints.some((c) => c.id === id))) {
      setWarning("请移除图框或约束符号");
      return false;
    }
    if ((next === "copy" || next === "mirror") && m.dimensions.some((d) => d.frozen && selected.has(d.id))) {
      setWarning("断连尺寸无法复制");
      return false;
    }
    return true;
  }
  function begin(next: Tool) {
    if ((points.length > 0 || motion?.step.kind === "displacement" || distanceMode) && next !== "select") {
      setWarning("请先完成当前绘制，或按 Esc 取消");
      return;
    }
    const stretch = next === "stretch" ? previousWindow.current : undefined;
    const group = stretch ? new Set(stretch.ids) : objects;
    if (groupTools.includes(next) && !validGroup(next, group)) return;
    if (next !== "select") last.current = next;

    if (next === "erase" && selected.size) {
      erase(selected);
      return;
    }
    if (next === "dimension") select(selected.size <= 2 && inputs.length <= 2 ? inputs.map((e) => e.id) : []);
    else if (next === "offset") select(target ? [target.id] : []);
    else if (![...groupTools, "erase"].includes(next)) select([]);
    reset(next);
    if (groupTools.includes(next)) {
      setSelected(group);
      setMotion({ step: { kind: group.size ? "base" : "select" } });
      if (stretch) setEnds(stretch.ends);
    }
  }
  // Pointer motion updates the drawing continuously. Keep registration stable:
  // re-registering publishes synchronous store updates and cancels running commands.
  const hasPoints = points.length > 0 || !!motion || distanceMode;
  const hasSource = !!sourceID;
  const viewCount = root.views?.length ?? 0;
  function applyRelation(kind: Relation, ids: string[], repeat: boolean) {
    const result = planRelation(m, kind, ids, pickedEnds.current, supports);
    if (result.error) {
      setWarning(result.error);
      return;
    }
    if (result.waiting) {
      reset();
      arm(kind);
      select(ids);
      return;
    }
    if (result.model)
      save(result.model, () => {
        reset();
        select([]);
        if (repeat) arm(kind);
      });
  }
  function startRelation(kind: Relation) {
    if (relation === kind) {
      reset();
      select([]);
      return;
    }
    const ids = [...selected].filter((id) => !!entity(id));
    if (ids.length !== selected.size && selected.size) {
      setWarning("请选择图元或投影边");
      return;
    }
    applyRelation(kind, ids, false);
  }
  const selectedNote = root.sheet.notes?.find((n) => selected.has("note:" + n.id));
  const canEditObject = !!(
    detachedItems(m).size ||
    selectedNote ||
    active ||
    m.entities.some((e) => selected.has(e.id)) ||
    m.constraints.some((c) => selected.has(c.id)) ||
    m.dimensions.some((d) => selected.has(d.id))
  );
  const commands = {
    dialogOpen,
    blocked: points.length > 0 || motion?.step.kind === "displacement" || distanceMode,
    canExtract:
      !!m.views?.length && !scene.loading && !scene.error && !annotation.locked && !annotation.hidden,
    openExtract: () => {
      reset();
      setExtract(active?.id ?? "");
      select([]);
    },
    canEditObject,
    editObject: () => {
      reset();
      if (selectedNote) setNote(selectedNote);
      else if (active && selected.has(viewKey(active.id)) && selected.size === 1)
        setViewProperties(active.id);
      else showObject(true);
    },
    relation,
    startRelation,
    startNote: () => {
      reset();
      select([]);
      const id = newId();
      followNote(id);
      setNote({ id, position: { ...origin }, text: "", height: 3.5 });
    },
    begin,
    history,
    disabled: disabled || dialogOpen,
    hasPoints,
    hasSource,
    viewCount,
    tool,
    canUndo: doc.canUndo,
    canRedo: doc.canRedo,
  };
  const latest = useRef(commands);
  useLayoutEffect(() => {
    latest.current = commands;
  });
  useLayoutEffect(
    () =>
      registry.registerMany([
        {
          id: "drawing.edit",
          isEnabled: () =>
            latest.current.canEditObject && !latest.current.disabled && !latest.current.hasPoints,
          execute: () => latest.current.editObject(),
        },
        {
          id: "drawing.extract",
          isEnabled: () => latest.current.canExtract && !latest.current.disabled && !latest.current.hasPoints,
          execute: () => latest.current.openExtract(),
        },
        {
          id: "drawing.sheet",
          isEnabled: () => !latest.current.disabled && !latest.current.hasPoints,
          execute: () => setSheetProperties(true),
        },
        {
          id: "drawing.layers",
          isEnabled: () => !latest.current.disabled && !latest.current.hasPoints,
          execute: () => showLayers(true),
        },
        ...relationKinds.map((kind) => ({
          id: "drawing.constraint." + kind.toLowerCase(),
          isEnabled: () => !latest.current.disabled && !latest.current.hasPoints,
          isActive: () => latest.current.relation === kind,
          execute: () => latest.current.startRelation(kind),
        })),
        {
          id: "drawing.text",
          isEnabled: () => !latest.current.disabled && !latest.current.hasPoints,
          execute: () => latest.current.startNote(),
        },
        {
          id: "edit.undo",
          isEnabled: () => !latest.current.disabled && (!!latest.current.canUndo || latest.current.hasPoints),
          execute: () => latest.current.history(),
        },
        {
          id: "edit.redo",
          isEnabled: () => !latest.current.disabled && !!latest.current.canRedo && !latest.current.hasPoints,
          execute: () => latest.current.history(true),
        },
        {
          id: "drawing.project",
          isVisible: () => latest.current.hasSource,
          isEnabled: () => {
            const state = latest.current;
            return state.hasSource && !state.disabled && !state.hasPoints && state.viewCount < 12;
          },
          execute: () => {
            reset();
            select([]);
            setProject("add");
          },
        },
        { id: "drawing.fit", execute: () => setFit((value) => value + 1) },
        ...(Object.keys(toolNames) as Tool[]).map((k) => ({
          id: "drawing." + k,
          execute: () => latest.current.begin(k),
          isEnabled: () =>
            !latest.current.dialogOpen &&
            (k === "select" || (!latest.current.disabled && !latest.current.blocked)),
          isActive: () => !latest.current.relation && latest.current.tool === k,
        })),
      ]),
    [registry],
  );
  useLayoutEffect(() => {
    registry.completeForm(dialogOpen);
    registry.completeTool(relation ?? tool);
    registry.notifyStateChanged();
  }, [
    registry,
    disabled,
    dialogOpen,
    hasPoints,
    hasSource,
    viewCount,
    tool,
    doc.canUndo,
    doc.canRedo,
    busy,
    selected.size,
    canEditObject,
    commands.canExtract,
    relation,
  ]);
  const facts: ContextFacts = {
    targetType: "DRAWING",
    hostType: "DRAWING",
    canEdit: !disabled,
    rootCanEdit: !disabled,
    busy,
    isMock: false,
    sketchActive: false,
    selectionKind: "",
    selectionCount: selected.size,
    hasWorkingBody: false,
    moveReceiptPending: false,
  };
  const currentFacts = useRef(facts);
  currentFacts.current = facts;
  useLayoutEffect(() => {
    registry.configure(catalog, () => currentFacts.current);
  }, [registry, catalog]);
  const run = (k: Tool) => void registry.execute("drawing." + k);
  function submit(es: ReturnType<typeof geometry>) {
    if (!es.length) {
      setWarning("请指定非零长度或有效角度");
      return;
    }
    if (layer.locked || layer.hidden) {
      setWarning("请选择可见、未锁定的图层");
      return;
    }
    const created = es.map((e) => ({ ...e, id: newId() }));
    const pinned = tool === "line" ? lineHits.map((hit) => !!(hit?.supportId && hit.anchor)) : [];
    const constraints =
      autoConstraints && (tool === "rectangle" || tool === "line")
        ? [...m.constraints, ...chainConstraints(created, pinned)]
        : m.constraints;
    if (constraints.length > 512) {
      setWarning("图页约束数量超出上限");
      return;
    }
    const links = [...(m.links ?? [])];
    if (autoConstraints && tool === "line") {
      const closed = created.length === points.length;
      for (const [i, line] of created.entries()) {
        for (const end of ["START", "END"] as const) {
          if (end === "START" && (i > 0 || closed)) continue;
          const hit = lineHits[(end === "START" ? i : i + 1) % lineHits.length];
          if (hit?.supportId && hit.anchor)
            links.push({ id: newId(), entityId: line.id, end, supportId: hit.supportId, anchor: hit.anchor });
        }
      }
    }
    if (autoConstraints && tool === "circle" && centerRef.current)
      links.push({ id: newId(), entityId: created[0].id, supportId: centerRef.current });
    save({ ...m, links, constraints, entities: [...m.entities, ...created] }, () => {
      reset();
      select([]);
    });
  }
  function takeWindow(w: StretchSelection, extend = false) {
    if (!w.ids.length) {
      warn("框内没有可拉伸的对象");
      setMotion({ step: { kind: "select" } });
      return;
    }
    const ids = extend ? new Set(objects) : new Set<string>(),
      mask = extend ? new Map(ends) : new Map<string, "START" | "END">();
    for (const key of w.ids) {
      ids.add(key);
      const end = w.ends.get(key);
      if (end) mask.set(key, end);
      else mask.delete(key);
    }
    if (!validGroup(tool, ids)) return;
    warn("");
    setSelected(ids);
    setEnds(mask);
    setMotion({ step: { kind: "base" } });
  }
  function advance(event: MotionEvent) {
    if (!motion || pending.current || disabled) return;
    if (motion.step.kind === "select" && event.type === "accept" && !motion.step.corner) {
      if (!selected.size) {
        reset();
        return;
      }
      if (!validGroup(tool)) return;
    }
    const result = transition(tool, motion, event);
    if ("error" in result) {
      setWarning(result.error);
      return;
    }
    setInput("");
    warn("");
    if ("finish" in result) {
      reset();
      select([]);
      return;
    }
    if ("next" in result) {
      setMotion(result.next);
      return;
    }
    const { base, to } = result.apply;
    save(transformDrawing(m, objects, tool, [base], to, ends), () => {
      if (tool === "copy" && motion.multiple) {
        setMotion({ ...motion, step: { kind: "target", base } });
        return;
      }
      reset();
      select([]);
    });
  }
  function finish(close = false) {
    if (motion) {
      advance({ type: "accept" });
      return;
    }
    if (tool === "line" && points.length >= 2) {
      const chain = close && points.length >= 3 ? [...points, points[0]] : points;
      submit(geometry("line", chain, layer.id));
      return;
    }
    if (relation) {
      reset();
      select([]);
      return;
    }
    if (tool === "select") run(last.current);
    else reset();
  }
  function pick(p: Point, item?: string, extend = false, scalar?: number, hit?: SnapHit) {
    if (busy || pending.current) return;
    warn("");
    if (motion?.step.kind === "select") {
      if (tool === "stretch" && (motion.step.corner || !item)) {
        if (motion.step.corner) takeWindow(stretchSelection(m, pickable, motion.step.corner, p), extend);
        else setMotion({ step: { kind: "select", corner: p } });
      } else if (item) collect([item], extend);
      return;
    }
    if (motion) {
      if (
        input.trim() &&
        motion.step.kind === "target" &&
        Number.isFinite(Number(input)) &&
        translation(tool)
      ) {
        advance({ type: "text", value: input.trim(), cursor: p, dynamic });
        return;
      }
      advance({ type: "point", point: p });
      return;
    }
    if (item?.startsWith("ink:")) {
      if (relation || tool === "dimension" || constructionTool(tool)) {
        setWarning("此轮廓仅支持定位");
        return;
      }
      item = objectKey(item);
    }

    if (constructionTool(tool)) {
      const e = entity(hit?.entityId ?? item);
      let input: ConstructionInput;
      if (pointConstruction(tool)) {
        if (e?.construction?.kind === "mark")
          input = { entityId: e.construction.inputs[0].entityId, role: "CENTER" };
        else if (e && (hit?.role || e.kind === "POINT")) input = { entityId: e.id, role: hit?.role };
        else input = { point: p };
      } else {
        const picked = tool === "mark" ? e : entity(item);
        if (
          !picked ||
          (tool === "mark" && !("center" in picked)) ||
          (tool === "sharp" && picked.kind !== "LINE")
        ) {
          if (refs.length !== 2) {
            setWarning(constructionPrompt(tool, refs.length));
            return;
          }
        }
        input = { entityId: picked?.id };
      }
      const next = refs.length === numberOfInputs(tool) ? refs : [...refs, input];
      const [a, b] = next.map((r) => entity(r.entityId));
      const choose =
        tool === "bisector" &&
        refs.length === 1 &&
        a?.kind === "LINE" &&
        b?.kind === "LINE" &&
        Math.abs(cross(unit(sub(a.end, a.start)), unit(sub(b.end, b.start)))) >= 1e-8;
      if (next.length < numberOfInputs(tool) || choose) {
        setRefs(next);
        setPoints([...points, p]);
        select(next.flatMap((r) => (r.entityId ? [r.entityId] : [])));
        return;
      }
      const result = makeConstruction(tool, next, entity, p);
      if (!result) {
        setWarning(
          tool === "pitch3"
            ? "请选择三个不共线的点"
            : tool === "sharp"
              ? "两直线没有稳定交点"
              : "无法构造，请重新选择",
        );
        return;
      }
      if (
        tool === "mark" &&
        m.entities.some(
          (e) =>
            e.construction?.kind === "mark" &&
            !e.construction.detached &&
            e.construction.inputs[0].entityId === input.entityId,
        )
      ) {
        setWarning("该轮廓已有中心符号线");
        return;
      }
      submit([{ ...result, layerId: layer.id }]);
      return;
    }
    if (tool === "circle" && !points.length)
      centerRef.current =
        hit?.anchor === "CENTER" && supports.some((e) => e.id === hit?.supportId && e.kind === "CIRCLE")
          ? hit.supportId
          : undefined;
    if (tool === "select") {
      const object = entity(item);
      if (object) pickedEnds.current.set(object.id, relationPoint(object, p));
      if (relation) {
        if (!object) {
          select([]);
          return;
        }
        const ids = singleRelation(relation)
          ? [object.id]
          : [...selected].filter((id) => id !== object.id).concat(object.id);
        applyRelation(relation, ids, true);
        return;
      }
      select(item ? [item] : [], extend);
      return;
    }
    if (disabled) return;
    if (tool === "erase") {
      if (item) erase(new Set([item]));
      return;
    }
    if (tool === "trim" || tool === "extend") {
      const line = m.entities.find((e) => e.id === item);
      if (line?.construction) {
        setWarning("请在编辑对象中调整中心线");
        return;
      }
      if (line?.kind !== "LINE") {
        setWarning("请选择一条直线");
        return;
      }
      try {
        const changed = trimLine(m, line, p, tool === "extend", pickable);
        if (changed) save(changed);
        else setWarning("此方向没有可用的边界");
      } catch (error) {
        setWarning((error as Error).message);
      }
      return;
    }
    if (tool === "dimension") {
      if (inputs.length < 2 && hit && !hit.entityId && hit.label.startsWith("重叠")) {
        setWarning(hit.label);
        return;
      }
      let e = entity(hit?.entityId ?? item);
      if (e?.construction?.kind === "mark") {
        e = entity(e.construction.inputs[0].entityId);
        if (!e) return;
        hit = { point: p, label: "圆心", entityId: e.id, role: "CENTER" };
      }
      if (e && inputs.length < 2) {
        if (precisePoints && !hit) {
          setWarning("请选择捕捉点");
          return;
        }
        if (inputs[0]?.id === e.id && (!hit?.role || !roles[0] || roles[0] === hit.role)) {
          setWarning("请选择不同的点或图元");
          return;
        }
        const picks = [
          ...inputs.map((v, i) => ({ id: v.id, role: roles[i] })),
          { id: e.id, role: hit?.role },
        ];
        setDimPicks(picks);
        select(picks.map((v) => v.id));
        setDimMode("A");
        return;
      }
      const candidate = dimensionFor(inputs, p, dimMode, roles);
      if (!candidate) {
        setWarning(inputs.length ? "再选择一个对象" : "选择图元");
        return;
      }
      if (!measurement(entity(candidate.entityId)!, candidate, entity(candidate.secondId))) {
        setWarning("无法标注零距离或退化方向");
        return;
      }
      const annotation = m.layers.find((l) => l.id === "annotation") ?? layer;
      if (annotation.hidden || annotation.locked) {
        setWarning("请先显示并解锁标注层");
        return;
      }
      const dim = { ...candidate, id: newId(), layerId: annotation.id };
      save({ ...m, dimensions: [...m.dimensions, dim] }, () => {
        reset();
        select([dim.id]);
      });
      return;
    }
    if (tool === "offset") {
      if (!target) {
        const e = supports.find((x) => x.id === item) ?? m.entities.find((x) => x.id === item);
        if (e && e.kind !== "POINT") select([e.id]);
        else setWarning("选择直线、圆或圆弧");
        return;
      }
      if (layer.locked || layer.hidden) {
        setWarning("请选择可见、未锁定的图层");
        return;
      }
      if (distanceMode && offsetDistance === undefined) {
        setWarning("输入偏移距离");
        return;
      }
      const offset = offsetEntity(target, p, scalar, offsetDistance);
      if (!offset) {
        setWarning("请指定有效的偏移距离");
        return;
      }
      submit([
        {
          ...offset,
          construction: undefined,
          basis: undefined,
          sourceScale: undefined,
          isometric: undefined,
          layerId: layer.id,
        },
      ]);
      return;
    }
    if (points.length && distance(p, points.at(-1)!) < 1e-7) {
      setWarning("两点不能重合");
      return;
    }
    if (tool === "line" && points.length >= 3 && distance(p, points[0]) < 1e-7) {
      finish(true);
      return;
    }
    if (tool === "line") setLineHits([...lineHits, hit]);
    const next = [...points, p];
    if (tool === "line" || next.length < (tool === "point" ? 1 : tool === "arc" ? 3 : 2)) {
      setPoints(next);
      return;
    }
    submit(geometry(tool, next, layer.id));
  }
  function toggleSnap() {
    if (snap) setPrecisePoints(false);
    setSnap(!snap);
  }
  const canBack =
    !!(motion && (motion.step.kind !== "select" || motion.step.corner)) ||
    distanceMode ||
    points.length > 0 ||
    (tool === "dimension" && inputs.length > 0);
  function back() {
    if (motion) {
      advance({ type: "back" });
      return;
    }
    if (distanceMode) {
      setDistanceMode(false);
      setOffsetDistance(undefined);
      warn("");
      return;
    }
    if (constructionTool(tool)) {
      const remaining = refs.slice(0, -1);
      setRefs(remaining);
      select(remaining.flatMap((r) => (r.entityId ? [r.entityId] : [])));
    }
    if (tool === "dimension") {
      const remaining = inputs.slice(0, -1).map((e, i) => ({ id: e.id, role: roles[i] }));
      setDimPicks(remaining);
      select(remaining.map((o) => o.id));
      setDimMode("A");
      return;
    }
    if (tool === "line") setLineHits(lineHits.slice(0, -1));
    setPoints(points.slice(0, -1));
  }
  function enter(value = input) {
    if (disabled || (dialogOpen && !project)) return;
    const action = interpret(
      {
        tool,
        motion,
        points,
        cursor,
        dynamic,
        dimensionInputs: inputs.length,
        relation: !!relation,
        project: !!project,
        offset: { hasTarget: !!target, distanceMode },
      },
      value,
    );
    if (action.type === "invalid") {
      setWarning(action.error);
      return;
    }
    if (action.type === "motion") {
      advance(action.event);
      return;
    }
    if (action.type === "placement" && !placement.current?.enter(action.text, cursor)) {
      setWarning("请输入有效坐标");
      return;
    }
    warn("");
    setInput("");
    switch (action.type) {
      case "start":
        run(action.tool);
        return;
      case "finish":
        finish();
        return;
      case "close":
        finish(true);
        return;
      case "back":
        back();
        return;
      case "point":
        pick(action.point, undefined, false, action.scalar);
        return;
      case "distance":
        setDistanceMode(true);
        setOffsetDistance(action.value);
        return;
      case "mode":
        setDimMode(action.mode);
        return;
      case "placement":
        return;
    }
  }
  function cancel() {
    if (
      motion?.step.kind === "displacement" ||
      motion?.step.kind === "reference" ||
      distanceMode ||
      (motion?.step.kind === "select" && motion.step.corner)
    ) {
      back();
      return;
    }
    if (tool === "select" || tool === "dimension") select([]);
    reset();
  }
  function history(redo = false) {
    if (disabled) return;
    if (hasPoints || canBack) {
      if (!redo) back();
      return;
    }
    if (redo ? doc.canRedo : doc.canUndo)
      void commit(redo ? "REDO" : "UNDO", undefined, () => {
        reset();
        select([]);
      });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.keyCode === 229 || revision || (!project && document.querySelector('[role="dialog"]'))) return;
      if (
        e.isComposing ||
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,select,textarea,[contenteditable=true],.ant-modal"))
      )
        return;
      if (project && !["F3", "F8", "F11"].includes(e.key)) {
        if (e.ctrlKey || e.metaKey || e.altKey || disabled) return;
        if (e.key === "Enter" || e.key === " ") enter();
        else if (/^[0-9@#.,+<-]$/.test(e.key)) {
          setInput(e.key);
          field.current?.focus();
        } else return;
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        cancel();
      } else if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase()))
        history(e.shiftKey || e.key.toLowerCase() === "y");
      else if (e.key === "F3") toggleSnap();
      else if (e.key === "F11") setTracking(!tracking);
      else if (e.key === "F8") setOrtho(!ortho);
      else if (disabled || e.ctrlKey || e.altKey || e.metaKey) return;
      else if (e.key === "Delete") run("erase");
      else if (e.key === "Backspace" && canBack) back();
      else if (e.key === " " || e.key === "Enter") enter();
      else if (/^[a-zA-Z0-9@#.,<+-]$/.test(e.key)) {
        setInput(e.key);
        field.current?.focus();
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function inputKey(e: ReactKey<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Backspace" && !input && canBack) {
      e.preventDefault();
      back();
      return;
    }
    if (e.key === "Escape") {
      if (!project || input) {
        e.preventDefault();
        e.stopPropagation();
      }
      warn("");
      if (input) {
        setInput("");
        e.preventDefault();
      } else if (!project) {
        cancel();
      }
      field.current?.blur();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      enter();
      requestAnimationFrame(() => {
        if (!field.current?.value) field.current?.blur();
      });
    }
  }
  const help = motion
    ? motionHelp(tool, motion)
    : distanceMode && tool === "offset"
      ? offsetDistance === undefined
        ? "输入偏移距离"
        : target
          ? "指定偏移侧"
          : "选择对象"
      : constructionTool(tool)
        ? constructionPrompt(tool, refs.length)
        : relation === "MIDPOINT" || relation === "POINT_ON_OBJECT"
          ? !selected.size
            ? "选择点"
            : relation === "MIDPOINT"
              ? "选择直线"
              : "选择线或圆弧"
          : collecting
            ? "选择对象 · Enter 完成"
            : relation
              ? relation === "COINCIDENT"
                ? selected.size
                  ? "选择第二个点"
                  : "选择端点、点或圆心"
                : singleRelation(relation)
                  ? relation === "FIXED"
                    ? "选择图元"
                    : "选择直线"
                  : selected.size
                    ? "选择第二个对象"
                    : "选择第一个对象"
              : tool === "dimension"
                ? precisePoints && inputs.length < 2
                  ? "选择端点、中点、圆心或象限点"
                  : inputs.length === 0
                    ? "选择图元或捕捉点"
                    : !previewDim
                      ? "选择第二个对象"
                      : inputs.length === 1
                        ? "点空白处放置，或选第二个对象"
                        : "放置尺寸"
                : promptFor(tool, points.length, tool === "offset" ? !!target : selected.size > 0);
  const structure = useMemo(
    () => (
      <DrawingTree
        sheets={book.sheets}
        changeSheet={setSheetId}
        documentID={id}
        hover={setHoverView}
        properties={(key) => {
          if (key === "part") {
            showSourceProperties(true);
            return;
          }
          if (key.startsWith("sheet/")) {
            setSheetId(key.slice(6));
            setSheetProperties(true);
            return;
          }
          if (key.startsWith("v/")) {
            reset();
            select([viewKey(key.slice(2))]);
            setViewProperties(key.slice(2));
            return;
          }
          showInspector(true);
          useWorkbenchStore.getState().setInspectorTab("properties");
        }}
        update={disabled ? undefined : setRevision}
        name={doc.name}
        root={root}
        active={active?.id}
        busy={busy || opening || !!points.length || dialogOpen}
        choose={(id) => {
          reset();
          select(id ? [viewKey(id)] : []);
        }}
      />
    ),
    [id, doc.name, book, root, active, busy, opening, hasPoints, dialogOpen, disabled],
  );
  function chooseAndClose(ids: string[]) {
    select(ids);
    showObject(false);
  }
  const deck = useMemo(
    () => (
      <CommandProvider registry={registry} catalog={catalog}>
        <WorkbenchCommands
          toolbarField={{
            groupId: "drawing-layers",
            width: 132,
            content: (
              <LayerSelect
                layers={root.layers}
                disabled={controlsDisabled}
                value={layer.id}
                onChange={setLayerID}
              />
            ),
          }}
          documentSessions={sessions}
          hostDocumentId={id}
          toolbars={toolbars}
          workbench="DRAWING"
          catalog={catalog}
          tabs={catalog.tabs}
          extraShortcuts={[
            ...Object.entries(aliases)
              .filter(([, value], i, all) => all.findIndex(([, v]) => v === value) === i)
              .map(([key, value]) => ({ name: toolNames[value], display: key + " ↵" })),
            { name: "捕捉", display: "F3" },
            { name: "正交", display: "F8" },
            { name: "追踪", display: "F11" },
          ]}
        />
      </CommandProvider>
    ),
    [registry, catalog, sessions, id, toolbars, layer, root.layers, controlsDisabled],
  );
  return (
    <main
      style={{ "--drawing-background": "linear-gradient(" + top + "," + bottom + ")" } as React.CSSProperties}
      className="drawing-workbench cad-workbench"
      aria-busy={busy || opening}
      data-version={doc.versionId}
    >
      <WorkbenchLayout
        lightScene={sceneBackgroundIsLight(sceneSettings)}
        viewportLabel="二维图页"
        treeOpen={treeOpen}
        onTreeChange={showTree}
        inspectorOpen={inspectorOpen}
        onInspectorChange={showInspector}
        commands={deck}
        tree={structure}
        inspector={
          <InspectorTabs
            documentID={id}
            canRestore={!controlsDisabled}
            onRestore={(entry) => void restore(entry.versionId)}
          >
            <DrawingInspector root={root} model={m} active={active} selected={selected} support={support} />
          </InspectorTabs>
        }
        status={
          <div>
            <SheetTabs
              sheet={root}
              sheets={book.sheets}
              busy={dialogOpen || busy || opening || hasPoints}
              readOnly={disabled}
              choose={setSheetId}
              configure={(id) => {
                setSheetId(id);
                setSheetProperties(true);
              }}
              save={(sheets, id) =>
                void commit("EDIT_DRAWING", undefined, () => setSheetId(id), undefined, { sheets })
              }
            />
            <div className="drawing-command">
              <b>
                {project
                  ? "投影"
                  : note
                    ? "文字"
                    : layersOpen
                      ? "图层"
                      : relation
                        ? relationNames[relation]
                        : toolNames[tool]}
              </b>
              <span role="status" data-error={!!warning}>
                {opening
                  ? "正在打开…"
                  : busy
                    ? "正在提交…"
                    : doc.permission === "VIEWER"
                      ? "只读"
                      : warning ||
                        (project
                          ? viewBase
                            ? "指定目标点"
                            : "指定基点 · Enter 取中心"
                          : note
                            ? note.id === followingNote
                              ? "指定插入点"
                              : "编辑文字"
                            : layersOpen
                              ? ""
                              : help)}
              </span>
              {motion &&
                motionOptions(tool, motion).map(([key, label, on]) => (
                  <button key={key} aria-pressed={on} disabled={disabled} onClick={() => enter(key)}>
                    {label} <kbd>{key}</kbd>
                  </button>
                ))}
              {motion?.step.kind === "target" && translation(tool) && (
                <button disabled={disabled} onClick={() => finish()}>
                  {motion.multiple ? "结束" : "首点作位移"} <kbd>↵</kbd>
                </button>
              )}
              {tool === "offset" && (
                <button aria-pressed={distanceMode} onClick={() => enter(distanceMode ? "T" : "D")}>
                  {distanceMode ? "通过点 T" : "距离 D"}
                </button>
              )}
              {canBack && (
                <button onClick={back} disabled={disabled}>
                  <RollbackOutlined aria-hidden /> 回退
                </button>
              )}
              {tool === "line" && points.length >= 3 && (
                <button onClick={() => finish(true)} disabled={disabled}>
                  闭合
                </button>
              )}
              {tool === "line" && points.length >= 2 && (
                <button onClick={() => finish()} disabled={disabled}>
                  <CheckOutlined aria-hidden /> 完成
                </button>
              )}
              {tool === "dimension" && inputs.length < 2 && (
                <button
                  aria-pressed={precisePoints}
                  title="仅取点，包含中点和象限点"
                  onClick={() => {
                    setPrecisePoints(!precisePoints);
                    setSnap(true);
                  }}
                >
                  取点
                </button>
              )}
              {previewDim &&
                previewDim.kind !== "ANGLE" &&
                (!inputs[1] || inputs.every((e, i) => roles[i] || e.kind !== "LINE")) && (
                  <span className="dim-modes">
                    {(
                      (inputs.length === 1 && ["CIRCLE", "ARC"].includes(inputs[0].kind)
                        ? ["D", "R"]
                        : ["A", "X", "Y"]) as Mode[]
                    ).map((k) => (
                      <button
                        key={k}
                        aria-pressed={
                          k === dimMode ||
                          (dimMode === "A" &&
                            ((previewDim.kind === "DIAMETER" && k === "D") ||
                              (previewDim.kind === "RADIUS" && k === "R")))
                        }
                        onClick={() => enter(k)}
                      >
                        {{ D: "直径", R: "半径", X: "水平", Y: "竖直", A: "对齐" }[k]}
                      </button>
                    ))}
                  </span>
                )}
              <input
                ref={field}
                value={input}
                onChange={(e) => {
                  warn("");
                  setInput(e.target.value);
                }}
                onKeyDown={inputKey}
                aria-label="命令行"
                placeholder={!project && tool === "select" ? "命令" : "坐标或数值"}
                disabled={disabled || (dialogOpen && !project)}
              />

              <span className="drawing-coordinates">
                <em>X</em> {fmt(cursor.x)}　<em>Y</em> {fmt(cursor.y)}　mm
              </span>
              <button
                title="动态坐标，后续裸坐标相对基点，# 指定绝对坐标"
                aria-pressed={dynamic}
                onClick={() => setDynamic(!dynamic)}
              >
                动态输入
              </button>
              <button aria-pressed={snap} onClick={toggleSnap}>
                <AimOutlined /> 捕捉 <kbd>F3</kbd>
              </button>
              <button
                aria-pressed={autoConstraints}
                title="为新绘制的直线和矩形添加重合、水平和竖直约束"
                onClick={() => setAutoConstraints(!autoConstraints)}
              >
                自动约束
              </button>
              <button
                aria-pressed={showRelations}
                title="显示全部几何约束，关闭时仅显示选中对象的约束"
                onClick={() => setShowRelations(!showRelations)}
              >
                显示约束
              </button>
              <button aria-pressed={tracking} onClick={() => setTracking(!tracking)}>
                追踪 <kbd>F11</kbd>
              </button>
              <button aria-pressed={ortho} onClick={() => setOrtho(!ortho)}>
                <BorderOutlined /> 正交 <kbd>F8</kbd>
              </button>
            </div>
          </div>
        }
      >
        {objectOpen && (
          <CommandDialog
            id="drawing-object"
            open
            title="编辑对象"
            width={366}
            footer={false}
            onConfirm={() => showObject(false)}
            onClose={() => showObject(false)}
          >
            <ObjectEditor
              model={m}
              selected={selected}
              select={chooseAndClose}
              disabled={disabled}
              save={(next) => save(next, () => showObject(false))}
            >
              <ViewPanel
                editView={(id) => {
                  showObject(false);
                  setViewProperties(id);
                }}
                select={chooseAndClose}
                root={root}
                active={active}
                busy={busy}
                disabled={disabled}
                layer={layer}
                target={support}
                selected={selected}
                change={(next) => save(next, () => showObject(false))}
              />
            </ObjectEditor>
          </CommandDialog>
        )}
        {sourceProperties && (
          <SourceProperties sheets={book.sheets} close={() => showSourceProperties(false)} />
        )}
        {extract !== undefined && (
          <ExtractDialog
            model={m}
            rows={candidates}
            scope={extract}
            changeScope={setExtract}
            query={query}
            find={locateRow}
            picked={picked}
            choose={(keys) => {
              const next = new Map<string, string>();
              const views = new Map(candidates.map((r) => [r.key, r.viewId]));
              for (const key of keys) {
                const viewId = views.get(key);
                if (viewId) next.set(key, viewId);
              }
              retain(next);
            }}
            focus={focus}
            busy={busy}
            close={closeExtract}
            apply={() => {
              if (proposed.length) save({ ...m, dimensions: [...m.dimensions, ...proposed] }, closeExtract);
            }}
          />
        )}
        {editingView && (
          <ViewProperties
            key={editingView.id}
            view={editingView}
            model={root}
            busy={busy}
            readOnly={doc.permission === "VIEWER"}
            close={() => setViewProperties(undefined)}
            save={(next) => save(next, () => setViewProperties(undefined))}
          />
        )}
        {sheetProperties && (
          <SheetProperties
            key={root.id}
            root={root}
            busy={busy}
            readOnly={doc.permission === "VIEWER"}
            close={() => setSheetProperties(false)}
            save={(next) => void commit("EDIT_DRAWING", next, () => setSheetProperties(false))}
          />
        )}
        {layersOpen && (
          <DrawingLayers
            root={root}
            active={layer}
            disabled={disabled}
            close={() => showLayers(false)}
            apply={(draft, id) => {
              const finish = () => {
                showLayers(false);
                setLayerID(id);
              };
              if (draft === root) finish();
              else void commit("EDIT_DRAWING", draft, finish);
            }}
          />
        )}
        {note && (
          <NoteDialog
            busy={busy}
            value={note}
            existing={!!root.sheet.notes?.some((n) => n.id === note.id)}
            close={() => {
              setNote(undefined);
              setInline(false);
            }}
            change={(value) => {
              if (value.position !== note.position) followNote(undefined);
              setNote(value);
            }}
            save={saveNote}
          />
        )}
        {revision && (
          <DrawingUpdateDialog
            frames={view.drawingFrames}
            book={book}
            pageId={root.id}
            id={id}
            version={doc.versionId}
            revisionId={revision}
            busy={disabled}
            close={() => setRevision("")}
            accept={(u) =>
              void commit(
                "EDIT_DRAWING",
                undefined,
                () => {
                  reset();
                  select([]);
                  setRevision("");
                },
                u,
              )
            }
          />
        )}
        <div className="drawing-area">
          <DrawingPlane
            editView={
              !dialogOpen && !busy && !relation
                ? (id) => {
                    select([viewKey(id)]);
                    setViewProperties(id);
                  }
                : undefined
            }
            extra={extra}
            collecting={collecting}
            corner={motion?.step.kind === "select" ? motion.step.corner : undefined}
            offsetDistance={offsetDistance}
            preview={
              extract !== undefined ? { ...m, dimensions: [...m.dimensions, ...previewItems] } : preview
            }
            previewSupports={previewSupports}
            batch={batch}
            placingViews={project ? placement : undefined}
            viewBase={viewBase}
            editingNote={!!note}
            previewNote={
              note && note.id === followingNote ? (position) => setNote({ ...note, position }) : undefined
            }
            placeNote={
              note && note.id === followingNote
                ? (position) => {
                    followNote(undefined);
                    setInline(true);
                    setNote({ ...note, position });
                  }
                : undefined
            }
            constructionPreview={
              constructionTool(tool) && refs.length
                ? makeConstruction(
                    tool,
                    pointConstruction(tool) ? [...refs, { point: cursor }] : refs,
                    entity,
                    cursor,
                  )
                : undefined
            }
            firstOperand={
              tool === "dimension" && inputs.length === 1 ? { entity: inputs[0], role: roles[0] } : undefined
            }
            draftDim={previewDim}
            supports={supports}
            precisePoints={precisePoints}
            pickedPoints={pickedPoints}
            placingDimension={tool === "dimension" && inputs.length >= 2}
            pickable={pickable}
            snappable={snappable}
            underlay={(pixelsPerMM) => (
              <g transform={`translate(${s.center.x} ${s.center.y}) scale(${1 / s.scale})`}>
                <PaperGraphics
                  pixelsPerMM={pixelsPerMM}
                  frame={frame}
                  inline={inline && !!note}
                  typing={(text) => note && setNote({ ...note, text })}
                  finish={() => saveNote(note)}
                  cancel={() => {
                    setNote(undefined);
                    setInline(false);
                  }}
                  sheet={display.sheet}
                  selected={selected}
                  draft={note}
                  edit={
                    tool === "select" && !relation && !controlsDisabled
                      ? (n) => {
                          setNote(n);
                          setInline(true);
                        }
                      : undefined
                  }
                />
                {project && (sourceID || mounts.isPending) && (
                  <ProjectionPreview
                    dynamic={dynamic}
                    sourceRevision={source?.revisionId}
                    model={root}
                    placement={placement}
                    base={viewBase}
                    setBase={setViewBase}
                    key={doc.versionId}
                    partID={sourceID}
                    busy={disabled}
                    close={() => setProject(undefined)}
                    place={(views, selectedID, notes) =>
                      void commit("EDIT_DRAWING", { ...root, views, sheet: { ...root.sheet, notes } }, () => {
                        reset();
                        select([viewKey(selectedID)]);
                        setProject(undefined);
                      })
                    }
                  />
                )}
                {!project && (
                  <Views
                    selected={objects}
                    root={display}
                    focused={hoverView}
                    projections={scene.projections}
                  />
                )}
              </g>
            )}
            model={m}
            tool={tool}
            points={points}
            selected={extract === undefined ? selected : new Set(proposed.map((d) => d.id))}
            attention={
              extract === undefined
                ? undefined
                : new Set(
                    focused
                      ? [focused.id, focused.entityId, focused.secondId ?? ""]
                      : [currentRow?.existingId ?? ""],
                  )
            }
            snap={snap}
            ortho={ortho}
            tracking={tracking}
            fit={fit}
            cursor={cursor}
            onCursor={setCursor}
            pick={
              extract !== undefined
                ? (_, id) => {
                    if (!id) return;
                    const r = candidates.find(
                      (c) =>
                        c.existingId === id ||
                        c.dim?.id === id ||
                        c.dim?.entityId === id ||
                        c.dim?.secondId === id,
                    );
                    if (r) locateCandidate({ key: r.key });
                  }
                : dialogOpen
                  ? () => {}
                  : pick
            }
            associating={!!relation}
            pointTargets={
              relation === "COINCIDENT" ||
              (!selected.size && (relation === "POINT_ON_OBJECT" || relation === "MIDPOINT"))
            }
            concentric={relation === "CONCENTRIC"}
            showRelations={showRelations}
            select={(ids, extend, stretch) => {
              if (dialogOpen) return;
              if (collecting && tool === "stretch" && stretch) takeWindow(stretch, extend);
              else if (collecting) collect(ids, extend);
              else if (relation && ids.length)
                applyRelation(
                  relation,
                  ids.filter((id) => !!entity(id)),
                  true,
                );
              else {
                select(ids, extend);
                if (!extend) previousWindow.current = stretch;
              }
            }}
            finish={() => enter()}
            pendingDimension={pendingDimension}
            moveDimension={disabled || dialogOpen || !!relation ? undefined : moveDimension}
          />
        </div>
      </WorkbenchLayout>
    </main>
  );
}

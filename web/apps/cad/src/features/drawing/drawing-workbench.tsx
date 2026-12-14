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
import { ViewPanel } from "./view-panel";
import { DrawingUpdateDialog } from "./drawing-update";
import { useProjections, viewModel, supportsFor, Views } from "./view-scene";
import { useLocation } from "react-router-dom";
import { type DrawingUpdate } from "./model";
import { ProjectionPreview } from "./projection-preview";
import { DrawingPlane } from "./drawing-plane";
import { Button, App } from "antd";
import { WorkbenchLayout } from "../workbench/workbench-layout";
import { InspectorTabs } from "../workbench/workbench-inspector-panel";
import { useWorkbenchStore } from "../../state/workbench-store";
import { useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { BlockOutlined } from "@ant-design/icons";
import { type PaperNote } from "./model";
import { DrawingTree, PaperGraphics, NoteDialog } from "./paper";
import { DrawingInspector, DrawingLayers } from "./drawing-inspector";
import {
  scopedDimension,
  type Dimension,
  chainConstraints,
  rotated,
  mul,
  type Drawing,
  type Point,
  type Tool,
  aliases,
  toolNames,
  parsePoint,
  origin,
  sub,
  distance,
  geometry,
  type Entity,
  newId,
  removeItems,
  fmt,
  add,
  polar,
} from "./model";
import { dimensionFor, measurement, type Mode } from "./measure";
import { groupTools, transformPoint, transformDrawing, offsetEntity, trimLine, inside } from "./modify";
import { CommandProvider } from "../../cad/command/command-context";
import {
  builtinCatalog,
  documentCommandCatalog,
  projectToolbars,
  type ContextFacts,
} from "../../cad/command/workbench-catalog";
import { WorkbenchCommands } from "../workbench/workbench-commands";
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
    case "move":
    case "copy":
      return !chosen ? "选择对象" : n ? "指定目标点" : "指定基点";
    case "rotate":
      return !chosen ? "选择对象" : n ? "输入逆时针角度或指定方向" : "指定旋转中心";
    case "mirror":
      return !chosen ? "选择对象" : n ? "指定镜像轴第二点，保留原图" : "指定镜像轴第一点";
    case "stretch":
      return ["框选要拉伸的端点 · 第一角点", "指定对角点", "指定基点", "指定目标点"][n];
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
  const [project, setProject] = useState<"add" | "layout" | undefined>(
    mount && !view.drawing?.views?.length ? "add" : undefined,
  );
  const [editing, activate] = useState(view.drawing?.views?.[0]?.id ?? "");
  const [hoverView, setHoverView] = useState<string>();
  const [note, setNote] = useState<PaperNote>();
  const [followingNote, followNote] = useState<string>();
  const [layersOpen, showLayers] = useState(false);
  const [revision, setRevision] = useState("");
  const centerRef = useRef<string | undefined>(undefined);
  const root = view.drawing!,
    active = root.views?.find((v) => v.id === editing);
  const scene = useProjections(root);
  const batch = useMemo(() => lineBatch(root, scene.projections), [root, scene.projections]);
  const projection = active && scene.projections.get(active.direction);
  const supports = useMemo(() => supportsFor(projection), [projection]);
  const m = useMemo(() => (active ? viewModel(root, active) : root), [root, active]);
  const s = m.sheet;
  const doc = view.document,
    id = doc.id,
    client = useQueryClient(),
    sessions = useDocumentSessions(),
    feedback = useOperationFeedback();
  const mounts = useQuery({
    queryKey: ["drawing-mounts", id],
    queryFn: ({ signal }) => api.drawingMounts(id, signal),
    enabled: !root.views?.length,
  });
  const sourceID = root.views?.[0]?.partId ?? (mounts.data?.length === 1 ? mounts.data[0].id : undefined);
  useEffect(() => {
    if (!sourceID && !mounts.isPending) setProject(undefined);
  }, [sourceID, mounts.isPending]);
  const [selected, setSelected] = useState(new Set<string>()),
    [layerID, setLayerID] = useState(m.layers[0].id);
  const layer = m.layers.find((l) => l.id === layerID) ?? m.layers[0];
  const [points, setPoints] = useState<Point[]>([]),
    [cursor, setCursor] = useState(origin),
    [tool, setTool] = useState<Tool>("select");
  const [snap, setSnap] = useState(true),
    [tracking, setTracking] = useState(true),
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
  const dialogOpen = !!(note || project || revision || layersOpen);
  const controlsDisabled = disabled || dialogOpen || !!points.length;
  const support = supports.find((e) => selected.has(e.id));
  const target = support ?? m.entities.find((e) => selected.has(e.id) && e.kind !== "POINT");
  const [dimMode, setDimMode] = useState<Mode>("A");
  const entity = (id?: string) => supports.find((e) => e.id === id) ?? m.entities.find((e) => e.id === id);
  const inputs = [...selected]
    .slice(0, 3)
    .map(entity)
    .filter((e): e is Entity => !!e);
  const previewDim = tool === "dimension" ? dimensionFor(inputs, cursor, dimMode) : undefined;
  const sceneSettings = useUIPreferences((state) => state.sceneSettings);
  const [top, bottom] = sceneBackgroundColors(sceneSettings);
  const [treeOpen, showTree] = useState(true),
    [inspectorOpen, showInspector] = useState(true);
  const { message } = App.useApp();
  const setWarning = (content: string) => {
    if (content) void message.warning({ key: "drawing-action", content });
  };
  useOperationFailureNotification(scene.error?.error, "加载投影", { retry: () => void scene.error?.refetch() });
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
    if (base.current === doc.versionId) return;
    base.current = doc.versionId;
    setNote(undefined);
    showLayers(false);
    setRevision("");
    setProject(undefined);
    reset();
    setSelected(new Set());
  }, [doc.versionId]);
  function reset(next: Tool = "select") {
    centerRef.current = undefined;
    setDimMode("A");
    setTool(next);
    setPoints([]);
    setInput("");
  }
  function select(ids: string[], extend = false) {
    const next = extend ? new Set(selected) : new Set<string>();
    for (const id of ids) {
      if (extend && next.has(id)) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  }
  async function commit(
    type: "EDIT_DRAWING" | "UNDO" | "REDO",
    next?: Drawing,
    done?: () => void,
    drawingUpdate?: DrawingUpdate,
  ) {
    if (pending.current || disabled) return;
    pending.current = true;
    setBusy(true);

    try {
      await client.cancelQueries({ queryKey: queryKeys.document(id) });
      const result = await api.command(id, { type, versionId: doc.versionId, drawing: next, drawingUpdate });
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
      const scope = result.drawing!.views?.find((v) => v.id === editing) ?? result.drawing!;
      const ids = new Set([...scope.entities, ...scope.dimensions, ...scope.constraints].map((e) => e.id));
      setSelected((old) => new Set([...old].filter((x) => ids.has(x))));
      done?.();
    } catch (error) {
      const message = String(error);
      if (message.includes("BASE_REVISION_CHANGED")) {
        reset();
        select([]);
        await client.invalidateQueries({ queryKey: queryKeys.document(id) });
        setWarning("图纸版本已变化，已重新加载，请重新选择");
      } else if (message.includes("geometry fixed")) setWarning("请先解除固定约束再移动图元");
      else if (message.includes("layer locked")) setWarning("图层已锁定，请先解锁相关图层");
      else if (message.includes("CONFLICTING")) setWarning("约束冲突，请检查已有关系与驱动尺寸");
      else if (message.includes("REDUNDANT")) setWarning("该约束已由现有关系确定");
      else if (message.includes("sketch solve")) setWarning("几何求解未完成，图纸保持原样");
      else if (message.includes("DRAWING_DIMENSION_INVALID")) setWarning("标注对象的几何关系已变化，请重新选择");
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
  function switchView(id: string) {
    activate(id);
    reset();
    select([]);
  }
  // A window can include dimensions from multiple coordinate frames.
  // Reposition them in paper space, preserving each original support pair.
  function editOtherDimensions(next: Drawing, ids: Set<string>, change?: (point: Point) => Point, copy = false) {
    if (![...ids].some((id) => id.startsWith("dimension:"))) return next;
    const apply = (owner: string, dimensions: Dimension[], sheet: Drawing["sheet"], rotation = 0) =>
      dimensions.flatMap((dim) => {
        if (!ids.has(scopedDimension(owner, dim.id))) return [dim];
        if (!change) return [];
        const paper = mul(rotated(sub(dim.position, sheet.center), rotation), sheet.scale);
        const position = add(sheet.center, rotated(mul(change(paper), 1 / sheet.scale), -rotation));
        return copy ? [dim, { ...dim, position, id: newId() }] : [{ ...dim, position }];
      });
    return {
      ...next,
      dimensions: active ? apply("", next.dimensions, next.sheet) : next.dimensions,
      views: next.views?.map((v) =>
        v.id === active?.id
          ? v
          : { ...v, dimensions: apply(v.id, v.dimensions, viewModel(next, v).sheet, v.rotation) },
      ),
    };
  }
  function save(next: Drawing, done?: () => void, extra?: (model: Drawing) => Drawing) {
    const apply = extra ?? ((model: Drawing) => model);
    if (!active) return void commit("EDIT_DRAWING", apply(next), done);
    const { layers, entities, dimensions, constraints } = next;
    const links = active.links.filter((l) => entities.some((e) => e.id === l.entityId));
    if (centerRef.current && tool === "circle" && entities.length > m.entities.length)
      links.push({ id: newId(), entityId: entities.at(-1)!.id, supportId: centerRef.current });
    const views = root.views!.map((v) => (v === active ? { ...v, entities, dimensions, constraints, links } : v));
    void commit(
      "EDIT_DRAWING",
      apply({
        ...root,
        sheet: { ...root.sheet, notes: next.sheet.notes },
        layers,
        projectionLayers: next.projectionLayers,
        views,
      }),
      done,
    );
  }
  function erase(ids: Set<string>) {
    if (supports.some((e) => ids.has(e.id))) {
      setWarning("投影边由来源零件控制");
      return;
    }
    save(
      removeItems(m, ids),
      () => {
        reset();
        select([]);
      },
      (next) => editOtherDimensions(next, ids),
    );
  }
  function begin(next: Tool) {
    if (points.length > 0 && next !== "select") {
      setWarning("请先完成当前绘制，或按 Esc 取消");
      return;
    }
    if (support && groupTools.includes(next)) select([]);
    if (next !== "select") last.current = next;
    if (groupTools.includes(next) && m.constraints.some((c) => selected.has(c.id))) select([]);
    if (next === "erase" && selected.size) {
      erase(selected);
      return;
    }
    if (next === "dimension") select(selected.size <= 2 && inputs.length <= 2 ? inputs.map((e) => e.id) : []);
    else if (next === "offset") select(target ? [target.id] : []);
    else if (![...groupTools, "erase"].includes(next)) select([]);
    reset(next);
  }
  // Pointer motion updates the drawing continuously. Keep registration stable:
  // re-registering publishes synchronous store updates and cancels running commands.
  const hasPoints = points.length > 0;
  const hasSource = !!sourceID;
  const viewCount = root.views?.length ?? 0;
  const commands = {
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
          execute: () => setProject("add"),
        },
        {
          id: "drawing.layout",
          isVisible: () => latest.current.viewCount > 0,
          isEnabled: () => {
            const state = latest.current;
            return state.viewCount > 0 && !state.disabled && !state.hasPoints;
          },
          execute: () => setProject("layout"),
        },
        { id: "drawing.fit", execute: () => setFit((value) => value + 1) },
        ...(Object.keys(toolNames) as Tool[]).map((k) => ({
          id: "drawing." + k,
          execute: () => latest.current.begin(k),
          isEnabled: () => k === "select" || !latest.current.disabled,
          isActive: () => latest.current.tool === k,
        })),
      ]),
    [registry],
  );
  useLayoutEffect(() => {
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
    const constraints =
      autoConstraints && (tool === "line" || tool === "rectangle")
        ? [...m.constraints, ...chainConstraints(created)]
        : m.constraints;
    if (constraints.length > 512) {
      setWarning("图页约束数量超出上限");
      return;
    }
    save({ ...m, constraints, entities: [...m.entities, ...created] }, () => {
      reset();
      select([]);
    });
  }
  function finish(close = false) {
    if (tool === "line" && points.length >= 2) {
      const chain = close && points.length >= 3 ? [...points, points[0]] : points;
      submit(geometry("line", chain, layer.id));
      return;
    }
    if (tool === "select") run(last.current);
    else reset();
  }
  function pick(p: Point, item?: string, extend = false, scalar?: number, supportId?: string) {
    if (busy || pending.current) return;

    if (tool === "circle" && !points.length) centerRef.current = supportId;
    if (tool === "select") {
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
      if (line?.kind !== "LINE") {
        setWarning("请选择一条直线");
        return;
      }
      try {
        const changed = trimLine(m, line, p, tool === "extend");
        if (changed) save(changed);
        else setWarning("此方向没有可用的边界");
      } catch (error) {
        setWarning((error as Error).message);
      }
      return;
    }
    if (tool === "dimension") {
      const e = entity(item);
      if (e && inputs.length < 2 && !selected.has(e.id)) {
        select([...inputs.map((v) => v.id), e.id]);
        setDimMode("A");
        return;
      }
      const candidate = dimensionFor(inputs, p, dimMode);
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
      const offset = offsetEntity(target, p, scalar);
      if (!offset) {
        setWarning("请指定有效的偏移距离");
        return;
      }
      submit([{ ...offset, layerId: layer.id }]);
      return;
    }
    if (tool === "stretch" && points.length < 2) {
      if (points.length === 1) {
        const layers = new Set(m.layers.filter((l) => !l.locked && !l.hidden).map((l) => l.id));
        const within = (q: Point) => inside(points[0], p, q, active?.rotation);
        const affected = m.entities.filter(
          (e) =>
            layers.has(e.layerId) &&
            (e.kind === "LINE"
              ? within(e.start) || within(e.end)
              : within(e.kind === "POINT" ? e.point : e.center)),
        );
        if (!affected.length) {
          setWarning("框内没有可编辑的端点或圆心");
          return;
        }
        select(affected.map((e) => e.id));
      }
      setPoints([...points, p]);
      return;
    }
    if (groupTools.includes(tool) || tool === "stretch") {
      if (!selected.size) {
        if (item && !supports.some((e) => e.id === item) && m.constraints.every((c) => c.id !== item))
          select([item]);
        return;
      }
      if (points.length === (tool === "stretch" ? 2 : 0)) {
        setPoints([...points, p]);
        return;
      }
      if (distance(p, points.at(-1)!) < 1e-7) {
        setWarning("指定不同的目标点");
        return;
      }
      const copy = tool === "copy" || tool === "mirror";
      if (
        copy &&
        (m.dimensions.some((d) => d.frozen && selected.has(d.id)) ||
          root.views?.some((v) => v.dimensions.some((d) => d.frozen && selected.has(scopedDimension(v.id, d.id)))))
      ) {
        setWarning("断连尺寸无法复制");
        return;
      }
      const changed = transformDrawing(m, selected, tool, points, p, active?.rotation);
      const change = transformPoint(tool, points, p, active?.rotation);
      const changePaper = (point: Point) => {
        const local = add(s.center, rotated(mul(point, 1 / s.scale), -(active?.rotation ?? 0)));
        return mul(rotated(sub(change(local), s.center), active?.rotation ?? 0), s.scale);
      };
      changed.sheet = {
        ...changed.sheet,
        notes: m.sheet.notes?.flatMap((n) => {
          if (!selected.has("note:" + n.id)) return [n];
          const position = changePaper(n.position);
          const moved = { ...n, scaleFor: undefined, position };
          return tool === "copy" || tool === "mirror" ? [n, { ...moved, id: newId() }] : [moved];
        }),
      };
      save(
        changed,
        () => {
          reset();
          select([]);
        },
        (next) => editOtherDimensions(next, selected, changePaper, copy),
      );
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
    const next = [...points, p];
    if (tool === "line" || next.length < (tool === "point" ? 1 : tool === "arc" ? 3 : 2)) {
      setPoints(next);
      return;
    }
    submit(geometry(tool, next, layer.id));
  }
  function back() {
    if (tool === "stretch" && points.length <= 2) select([]);
    setPoints(points.slice(0, -1));
  }
  function enter() {
    if (disabled || dialogOpen) return;
    const text = input.trim().toUpperCase();
    setInput("");
    if (!text) {
      finish();
      return;
    }
    if (tool === "line" && text === "U") {
      back();
      return;
    }
    if (tool === "line" && text === "C" && points.length >= 3) {
      finish(true);
      return;
    }
    if (tool === "dimension" && inputs.length && ["X", "Y", "A", "R", "D"].includes(text)) {
      setDimMode(text as Mode);
      return;
    }
    const name = (Object.keys(toolNames) as Tool[]).find((k) => toolNames[k] === text || k.toUpperCase() === text);
    if (name || Object.hasOwn(aliases, text)) {
      run(name ?? aliases[text]);
      return;
    }
    if (text && Number.isFinite(Number(text))) {
      if (tool === "rotate" && points.length === 1) {
        pick(add(points[0], polar(1, (Number(text) * Math.PI) / 180)));
        return;
      }
      if (tool === "offset" && target) {
        pick(cursor, undefined, false, Number(text));
        return;
      }
    }
    const p = parsePoint(text, points.at(-1), cursor);
    if (!p || tool === "select") {
      setWarning("输入命令或坐标，如 L、30,20、@50<45");
      return;
    }
    pick(p);
  }
  function history(redo = false) {
    if (disabled) return;
    if (points.length) {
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
      if ((project && (sourceID || mounts.isPending)) || revision || document.querySelector('[role="dialog"]'))
        return;
      if (
        e.isComposing ||
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,select,textarea,[contenteditable=true],.ant-modal"))
      )
        return;
      if (e.key === "Escape") {
        if (tool === "select") select([]);
        reset();
      } else if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase()))
        history(e.shiftKey || e.key.toLowerCase() === "y");
      else if (e.key === "F3") setSnap(!snap);
      else if (e.key === "F11") setTracking(!tracking);
      else if (e.key === "F8") setOrtho(!ortho);
      else if (disabled || e.ctrlKey || e.altKey || e.metaKey) return;
      else if (e.key === "Delete") run("erase");
      else if (e.key === "Backspace" && points.length) back();
      else if (e.key === " " || e.key === "Enter") finish();
      else if (/^[a-zA-Z0-9@.,+-]$/.test(e.key)) {
        setInput(e.key);
        field.current?.focus();
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function inputKey(e: ReactKey<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      if (input) setInput("");
      else reset();
      field.current?.blur();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      enter();
      field.current?.blur();
    }
  }
  const help =
    tool === "dimension"
      ? inputs.length === 0
        ? "选择图元"
        : !previewDim
          ? "选择第二个对象"
          : inputs.length === 1
            ? "点空白处放置，或选第二个对象"
            : "放置尺寸"
      : promptFor(tool, points.length, tool === "offset" ? !!target : selected.size > 0);
  const structure = useMemo(
    () => (
      <DrawingTree
        documentID={id}
        hover={setHoverView}
        properties={() => {
          showInspector(true);
          useWorkbenchStore.getState().setInspectorTab("properties");
        }}
        update={disabled ? undefined : setRevision}
        name={doc.name}
        root={root}
        active={active?.id}
        busy={busy || opening || !!points.length || dialogOpen}
        choose={(id, ids) => {
          switchView(id);
          select(ids);
        }}
        edit={(n) => {
          if (!disabled) setNote(n);
        }}
      />
    ),
    [id, doc.name, root, active, busy, opening, hasPoints, dialogOpen, disabled],
  );
  const deck = useMemo(
    () => (
      <CommandProvider registry={registry} catalog={catalog}>
        <WorkbenchCommands
          toolbarAccessory={
            <div className="drawing-layer-tools" role="toolbar" aria-label="图层">
              <label>
                <i style={{ background: layer.color }} />
                <select
                  aria-label="当前图层"
                  disabled={controlsDisabled}
                  value={layer.id}
                  onChange={(e) => setLayerID(e.target.value)}
                >
                  {root.layers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                size="small"
                type="text"
                title="图层管理"
                aria-label="图层管理"
                icon={<BlockOutlined />}
                disabled={controlsDisabled}
                onClick={() => showLayers(true)}
              >
                图层
              </Button>
            </div>
          }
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
            <DrawingInspector
              root={root}
              model={m}
              selected={selected}
              select={select}
              save={save}
              disabled={controlsDisabled}
            >
              <ViewPanel
                select={select}
                root={root}
                active={active}
                busy={busy || opening || !!points.length || dialogOpen}
                disabled={controlsDisabled}
                layer={layer}
                target={support}
                selected={selected}
                update={setRevision}
                change={(views) =>
                  void commit(
                    "EDIT_DRAWING",
                    {
                      ...root,
                      views,
                      sheet: {
                        ...root.sheet,
                        notes: root.sheet.notes?.filter(
                          (n) => !n.scaleFor || views.some((v) => v.id === n.scaleFor),
                        ),
                      },
                    },
                    () => switchView(views.some((v) => v.id === editing) ? editing : ""),
                  )
                }
              />
            </DrawingInspector>
          </InspectorTabs>
        }
        status={
          <div className="drawing-command">
            <b>{project ? "投影" : note ? "文字" : layersOpen ? "图层" : toolNames[tool]}</b>
            <span role="status">
              {opening
                ? "正在打开…"
                : busy
                  ? "正在提交…"
                  : doc.permission === "VIEWER"
                    ? "只读"
                    : project
                      ? "点击图页定位或拖动视图，滚轮调整视图比例"
                      : note
                        ? "点击图页设置插入点"
                        : layersOpen
                          ? ""
                          : help}
            </span>
            {points.length > 0 && (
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
            {previewDim &&
              previewDim.kind !== "ANGLE" &&
              (!inputs[1] || inputs.every((e) => e.kind !== "LINE")) && (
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
                      onClick={() => setDimMode(k)}
                    >
                      {{ D: "直径", R: "半径", X: "水平", Y: "竖直", A: "对齐" }[k]}
                    </button>
                  ))}
                </span>
              )}
            <input
              ref={field}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={inputKey}
              aria-label="命令行"
              placeholder={tool === "select" ? "命令" : "坐标或数值"}
              disabled={disabled || dialogOpen}
            />

            <span className="drawing-coordinates">
              <em>X</em> {fmt(cursor.x)}　<em>Y</em> {fmt(cursor.y)}　mm
            </span>
            <button aria-pressed={snap} onClick={() => setSnap(!snap)}>
              <AimOutlined /> 捕捉 <kbd>F3</kbd>
            </button>
            <button
              aria-pressed={autoConstraints}
              title="为连续直线和矩形添加端点重合、水平和垂直约束"
              onClick={() => setAutoConstraints(!autoConstraints)}
            >
              自动约束
            </button>
            <button aria-pressed={tracking} onClick={() => setTracking(!tracking)}>
              追踪 <kbd>F11</kbd>
            </button>
            <button aria-pressed={ortho} onClick={() => setOrtho(!ortho)}>
              <BorderOutlined /> 正交 <kbd>F8</kbd>
            </button>
          </div>
        }
      >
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
            close={() => setNote(undefined)}
            change={(value) => {
              if (value.position !== note.position) followNote(undefined);
              setNote(value);
            }}
            save={(value) => {
              const notes = (root.sheet.notes ?? []).filter((n) => n.id !== note.id);
              if (value) notes.push({ ...value, scaleFor: undefined });
              void commit("EDIT_DRAWING", { ...root, sheet: { ...root.sheet, notes } }, () => setNote(undefined));
            }}
          />
        )}
        {revision && (
          <DrawingUpdateDialog
            root={root}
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
                  switchView(editing);
                  setRevision("");
                },
                u,
              )
            }
          />
        )}
        <div className="drawing-area">
          <DrawingPlane
            batch={batch}
            layout={!!project}
            previewNote={
              note && note.id === followingNote && note.text
                ? (position) => setNote({ ...note, position })
                : undefined
            }
            placeNote={
              note
                ? (position) => {
                    followNote(undefined);
                    setNote({ ...note, position });
                  }
                : undefined
            }
            otherView={(owner, id) => {
              if (dialogOpen || busy) return;
              if (tool === "dimension" && inputs.length) {
                setWarning("同一尺寸的两条边需来自同一视图，按 Esc 后重新选择");
                return;
              }
              activate(owner);
              reset(tool);
              select([id]);
            }}
            rotation={active?.rotation ?? 0}
            draftDim={previewDim}
            supports={supports}
            underlay={
              <g transform={`translate(${s.center.x} ${s.center.y}) scale(${1 / s.scale})`}>
                <PaperGraphics
                  sheet={root.sheet}
                  selected={selected}
                  hideScales={project === "layout"}
                  draft={note}
                  edit={tool === "select" && !controlsDisabled ? setNote : undefined}
                />
                {project && (sourceID || mounts.isPending) && (
                  <ProjectionPreview
                    model={root}
                    snap={snap && tracking}
                    key={doc.versionId}
                    partID={sourceID}
                    editing={project === "layout"}
                    selectedID={active?.id}
                    busy={disabled}
                    close={() => setProject(undefined)}
                    place={(views, selectedID, notes) =>
                      void commit("EDIT_DRAWING", { ...root, views, sheet: { ...root.sheet, notes } }, () => {
                        switchView(selectedID);
                        setProject(undefined);
                      })
                    }
                  />
                )}
                {!project && (
                  <Views
                    selected={selected}
                    root={root}
                    active={active?.id}
                    focused={hoverView ?? (tool === "select" && !selected.size ? active?.id : undefined)}
                    interactive={!dialogOpen && (tool === "dimension" || tool === "select")}
                    projections={scene.projections}
                  />
                )}
              </g>
            }
            model={m}
            tool={tool}
            points={points}
            selected={selected}
            snap={snap}
            ortho={ortho}
            tracking={tracking}
            fit={fit}
            cursor={cursor}
            onCursor={setCursor}
            pick={dialogOpen ? () => {} : pick}
            select={select}
            finish={finish}
            moveDimension={
              disabled || dialogOpen
                ? undefined
                : (id, position) =>
                    save(
                      { ...m, dimensions: m.dimensions.map((d) => (d.id === id ? { ...d, position } : d)) },
                      () => select([id]),
                    )
            }
          />
        </div>
      </WorkbenchLayout>
    </main>
  );
}

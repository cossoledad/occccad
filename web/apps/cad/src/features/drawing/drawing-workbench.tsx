import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  UndoOutlined,
  ProfileOutlined,
  AimOutlined,
  BorderOutlined,
  RedoOutlined,
  CompressOutlined,
  CheckOutlined,
  RollbackOutlined,
} from "@ant-design/icons";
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
import { DrawingInspector } from "./drawing-inspector";
import {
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
  dimKind,
  newId,
  removeItems,
  fmt,
  add,
  polar,
} from "./model";
import { groupTools, transformDrawing, offsetEntity, trimLine, inside } from "./modify";
import { CadIcon } from "../../cad/overlay/cad-icons";
import "./drawing.css";

const icons: Partial<Record<Tool, string>> = {
  stretch: "scale",
  offset: "curve-offset",
  trim: "curve-trim",
  extend: "curve-extend",
  dimension: "distance",
  erase: "delete",
};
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
    case "dimension":
      return chosen ? "放置尺寸" : "选择直线、圆或圆弧";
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
      return chosen ? "Shift 多选 · Delete 删除" : "选择对象或输入命令";
  }
}
export function DrawingWorkbench({ view }: { view: DocumentView }) {
  const location = useLocation();
  const mount = (location.state as { mountPartId?: string } | null)?.mountPartId;
  const [project, setProject] = useState(!!mount && !view.drawing?.views?.length);
  const [editing, activate] = useState(view.drawing?.views?.[0]?.id ?? "");
  const [revision, setRevision] = useState("");
  const centerRef = useRef<string | undefined>(undefined);
  const root = view.drawing!,
    active = root.views?.find((v) => v.id === editing);
  const scene = useProjections(root);
  const projection = active && scene.projections.get(active.direction);
  const supports = useMemo(() => supportsFor(projection), [projection]);
  const m = useMemo(() => (active ? viewModel(root, active) : root), [root, active]);
  const s = m.sheet;
  const doc = view.document,
    id = doc.id,
    client = useQueryClient(),
    sessions = useDocumentSessions(),
    feedback = useOperationFeedback();
  const [selected, setSelected] = useState(new Set<string>()),
    [layerID, setLayerID] = useState(m.layers[0].id);
  const layer = m.layers.find((l) => l.id === layerID) ?? m.layers[0];
  const [points, setPoints] = useState<Point[]>([]),
    [cursor, setCursor] = useState(origin),
    [tool, setTool] = useState<Tool>("select");
  const [snap, setSnap] = useState(true),
    [ortho, setOrtho] = useState(false),
    [fit, setFit] = useState(0);
  const [input, setInput] = useState(""),
    [warning, setWarning] = useState(""),
    [busy, setBusy] = useState(false),
    [opening, setOpening] = useState(true);
  const field = useRef<HTMLInputElement>(null),
    last = useRef<Tool>("line"),
    pending = useRef(false),
    base = useRef(doc.versionId);
  const disabled = busy || opening || doc.permission === "VIEWER";
  const support = supports.find((e) => selected.has(e.id));
  const target = support ?? m.entities.find((e) => selected.has(e.id) && e.kind !== "POINT");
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
    setRevision("");
    setProject(false);
    reset();
    setSelected(new Set());
  }, [doc.versionId]);
  function reset(next: Tool = "select") {
    centerRef.current = undefined;
    setTool(next);
    setPoints([]);
    setInput("");
    setWarning("");
  }
  function select(ids: string[], extend = false) {
    const next = extend ? new Set(selected) : new Set<string>();
    for (const id of ids) {
      if (extend && next.has(id)) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
    setWarning("");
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
    setWarning("");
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
  function save(next: Drawing, done?: () => void) {
    if (!active) return void commit("EDIT_DRAWING", next, done);
    const { layers, entities, dimensions, constraints } = next;
    const links = active.links.filter((l) => entities.some((e) => e.id === l.entityId));
    if (centerRef.current && tool === "circle" && entities.length > m.entities.length)
      links.push({ id: newId(), entityId: entities.at(-1)!.id, supportId: centerRef.current });
    const views = root.views!.map((v) => (v === active ? { ...v, entities, dimensions, constraints, links } : v));
    void commit("EDIT_DRAWING", { ...root, layers, views }, done);
  }
  function erase(ids: Set<string>) {
    if (supports.some((e) => ids.has(e.id))) {
      setWarning("投影边由来源零件控制");
      return;
    }
    save(removeItems(m, ids), () => {
      reset();
      select([]);
    });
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
    if (next === "dimension" || next === "offset") select(target ? [target.id] : []);
    else if (![...groupTools, "erase"].includes(next)) select([]);
    reset(next);
  }
  useLayoutEffect(() =>
    registry.registerMany(
      (Object.keys(toolNames) as Tool[]).map((k) => ({
        id: "drawing." + k,
        execute: () => begin(k),
        isEnabled: () => k === "select" || !disabled,
        isActive: () => tool === k,
      })),
    ),
  );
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
    save({ ...m, entities: [...m.entities, ...created] }, () => {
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
    setWarning("");
    if (tool === "circle" && !points.length) centerRef.current = supportId;
    if (tool === "select") {
      select(item ? [item] : [], extend && !support && !supports.some((e) => e.id === item));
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
    if (tool === "dimension" || tool === "offset") {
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
      if (tool === "offset") {
        const offset = offsetEntity(target, p, scalar);
        if (!offset) {
          setWarning("请指定有效的偏移距离");
          return;
        }
        submit([{ ...offset, layerId: layer.id }]);
        return;
      }
      const d = { id: newId(), layerId: layer.id, entityId: target.id, kind: dimKind(target), position: p };
      save({ ...m, dimensions: [...m.dimensions, d] }, () => {
        reset();
        select([d.id]);
      });
      return;
    }
    if (tool === "stretch" && points.length < 2) {
      if (points.length === 1) {
        const layers = new Set(m.layers.filter((l) => !l.locked && !l.hidden).map((l) => l.id));
        const within = (q: Point) => inside(points[0], p, q);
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
      save(transformDrawing(m, selected, tool, points, p), () => {
        reset();
        select([]);
      });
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
    setWarning("");
    if (tool === "stretch" && points.length <= 2) select([]);
    setPoints(points.slice(0, -1));
  }
  function enter() {
    if (disabled) return;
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
      if (project || revision) return;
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
  const help = promptFor(
    tool,
    points.length,
    tool === "dimension" || tool === "offset" ? !!target : selected.size > 0,
  );
  return (
    <main className="drawing-workbench" aria-busy={busy || opening} data-version={doc.versionId}>
      <div className="drawing-tools" role="toolbar" aria-label="制图工具">
        <button
          title="撤销 Ctrl+Z"
          aria-label="撤销"
          disabled={disabled || (!doc.canUndo && !points.length)}
          onClick={() => history()}
        >
          <UndoOutlined />
        </button>
        <button
          title="重做 Ctrl+Y"
          aria-label="重做"
          disabled={disabled || !doc.canRedo || !!points.length}
          onClick={() => history(true)}
        >
          <RedoOutlined />
        </button>
        {(Object.keys(toolNames) as Tool[]).map((k) => (
          <button
            key={k}
            aria-label={toolNames[k]}
            className={["select", "line", "move", "offset", "dimension"].includes(k) ? "separate" : ""}
            disabled={disabled && k !== "select"}
            title={toolNames[k] + " " + (Object.keys(aliases).find((a) => aliases[a] === k) ?? "Esc")}
            aria-pressed={tool === k}
            onClick={() => run(k)}
          >
            <CadIcon name={icons[k] ?? k} />
            <span>{toolNames[k]}</span>
          </button>
        ))}
        <button
          className="separate"
          title="零件投影预览"
          aria-label="零件投影预览"
          onClick={() => setProject(true)}
          disabled={disabled || !!points.length}
        >
          <CadIcon name="project" />
          <span>投影</span>
        </button>
        <span className="spacer" />
        <div className="drawing-info">
          <ProfileOutlined /> {m.sheet.format} ·{" "}
          {m.sheet.scale >= 1 ? m.sheet.scale + "∶1" : "1∶" + 1 / m.sheet.scale}
        </div>
        <button title="适合图纸" aria-label="适合图纸" onClick={() => setFit(fit + 1)}>
          <CompressOutlined />
        </button>
      </div>
      {project && (
        <ProjectionPreview
          model={root}
          partID={mount}
          busy={disabled}
          close={() => setProject(false)}
          place={(views) =>
            void commit("EDIT_DRAWING", { ...root, views: [...(root.views ?? []), ...views] }, () => {
              switchView(views[0].id);
              setProject(false);
            })
          }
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
      <DrawingInspector
        root={root}
        model={m}
        active={layer}
        setActive={setLayerID}
        selected={selected}
        select={select}
        save={save}
        disabled={disabled || !!points.length}
      >
        <ViewPanel
          id={id}
          root={root}
          active={active}
          activate={switchView}
          busy={busy || opening || !!points.length}
          disabled={disabled || !!points.length}
          layer={layer}
          target={support}
          selected={selected}
          update={setRevision}
          dimension={() => begin("dimension")}
          change={(views) =>
            void commit("EDIT_DRAWING", { ...root, views }, () =>
              switchView(views.some((v) => v.id === editing) ? editing : ""),
            )
          }
        />
      </DrawingInspector>
      <div className="drawing-area">
        <DrawingPlane
          supports={supports}
          underlay={
            <g transform={`translate(${s.center.x} ${s.center.y}) scale(${1 / s.scale})`}>
              <Views root={root} active={active?.id} projections={scene.projections} />
            </g>
          }
          model={m}
          tool={tool}
          points={points}
          selected={selected}
          snap={snap}
          ortho={ortho}
          fit={fit}
          cursor={cursor}
          onCursor={setCursor}
          pick={pick}
          select={select}
          finish={finish}
          moveDimension={
            disabled
              ? undefined
              : (id, position) =>
                  save({ ...m, dimensions: m.dimensions.map((d) => (d.id === id ? { ...d, position } : d)) }, () =>
                    select([id]),
                  )
          }
        />
        {scene.error ? (
          <div role="alert" className="drawing-warning">
            投影加载失败，图纸显示不完整 <button onClick={() => void scene.error?.refetch()}>重试</button>
          </div>
        ) : scene.loading ? (
          <div className="drawing-warning">正在生成投影…</div>
        ) : (
          warning && (
            <div className="drawing-warning" role="alert">
              {warning}
            </div>
          )
        )}
      </div>
      <div className="drawing-command">
        <b>{toolNames[tool]}</b>
        <span role="status">
          {opening ? "正在打开…" : busy ? "正在提交…" : doc.permission === "VIEWER" ? "只读" : help}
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
        <input
          ref={field}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={inputKey}
          list={tool === "select" ? "drawing-command-list" : undefined}
          aria-label="命令行"
          placeholder={tool === "select" ? "输入命令  L / REC / C / D" : "x,y   @x,y   @距离<角度"}
          disabled={disabled}
        />
        <datalist id="drawing-command-list">
          {Object.entries(aliases).map(([key, k]) => (
            <option key={key} value={key}>
              {toolNames[k]}
            </option>
          ))}
        </datalist>
        <span className="drawing-coordinates">
          <em>X</em> {fmt(cursor.x)}　<em>Y</em> {fmt(cursor.y)}　mm
        </span>
        <button aria-pressed={snap} onClick={() => setSnap(!snap)}>
          <AimOutlined /> 捕捉 <kbd>F3</kbd>
        </button>
        <button aria-pressed={ortho} onClick={() => setOrtho(!ortho)}>
          <BorderOutlined /> 正交 <kbd>F8</kbd>
        </button>
      </div>
    </main>
  );
}

import { CadIcon } from "../../cad/overlay/cad-icons";
import { Select, Input, InputNumber, Button } from "antd";
import { useLayoutEffect, useRef, useMemo, useState, useEffect } from "react";
import { SpecificationTree, type SpecificationTreeNode } from "../workbench/specification-tree";
import { useDocumentSessions } from "../../cad/document/document-session-context";
import { FileOutlined, SyncOutlined, LinkOutlined } from "@ant-design/icons";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { useAppNavigation } from "../../app/navigation";
import { usePartHead } from "./view-scene";
import { directions } from "./projection";
import { paper, type Drawing, type PaperNote, type Sheet } from "./model";

export function DrawingTree({
  name,
  sheets,
  changeSheet,
  documentID,
  properties,
  update,
  root,
  active,
  choose,
  hover,
  busy,
}: {
  name: string;
  sheets: Drawing[];
  changeSheet: (id: string) => void;
  documentID: string;
  properties: (key: string) => void;
  update?: (rev: string) => void;
  root: Drawing;
  active?: string;
  hover: (id?: string) => void;
  choose: (view: string) => void;
  busy: boolean;
}) {
  const views = root.views ?? [],
    part = sheets.find((s) => s.views?.length)?.views?.[0],
    head = usePartHead(part?.partId),
    navigate = useAppNavigation();
  const sessions = useDocumentSessions();
  const [picked, setPicked] = useState<{ key: string; view?: string }>();
  const { nodes, actions } = useMemo(() => {
    const actions = new Map<string, () => void>();
    function node(
      key: string,
      title: string,
      icon: React.ReactNode,
      action: () => void,
      children?: SpecificationTreeNode[],
    ) {
      actions.set(key, action);
      return {
        key,
        title,
        icon,
        children,
        initiallyExpanded: key.startsWith("sheet/") || key === "source",
        hideProperties: key === "source",
      };
    }
    const sheet = () => choose("");
    const newer =
      !head.isError && head.data && head.data.versionId !== part?.revisionId
        ? head.data.versionId
        : undefined;
    const source = part
      ? [
          node("source", "来源", <LinkOutlined />, () => {}, [
            {
              ...node(
                "part",
                head.data?.name ?? "来源零件",
                <span className="drawing-node-icon">
                  <CadIcon name="part" />
                  {newer && (
                    <i title="待更新" aria-label="待更新">
                      <SyncOutlined />
                    </i>
                  )}
                </span>,
                () => {},
              ),
              openDocument: () => void navigate("/documents/" + part.partId),
              onBeforeContextMenu: () => void head.refetch({ cancelRefetch: false }),
              updateDisabled: busy || !newer || !update || head.isFetching,
              onUpdateNode: () => {
                if (!busy && newer && update && !head.isFetching) update(newer);
              },
            },
          ]),
        ]
      : [];
    const children = [
      ...source,
      ...sheets.map((page) =>
        node(
          "sheet/" + page.id,
          page.name + " · " + page.sheet.format,
          <CadIcon name="drawingSheet" />,
          () => (page.id === root.id ? sheet() : changeSheet(page.id)),
          page.id === root.id
            ? views.map((v, i) =>
                node(
                  "v/" + v.id,
                  directions[v.direction] +
                    "图" +
                    (views.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""),
                  <CadIcon name="project" />,
                  () => choose(v.id),
                ),
              )
            : undefined,
        ),
      ),
    ];
    return { nodes: [node("document", name, <FileOutlined />, sheet, children)], actions };
  }, [
    root,
    sheets,
    changeSheet,
    name,
    busy,
    head.data,
    head.isFetching,
    head.isError,
    head.refetch,
    navigate,
    choose,
    properties,
    update,
  ]);
  const key =
    picked && picked.view === active && actions.has(picked.key)
      ? picked.key
      : active
        ? "v/" + active
        : "sheet/" + root.id;
  useEffect(() => setPicked(undefined), [root]);
  return (
    <aside className="drawing-tree" aria-label="工程图结构树" aria-disabled={busy}>
      <SpecificationTree
        documentSessions={sessions}
        hostDocumentId={documentID}
        nodes={nodes}
        selectedKeys={[key]}
        nodeSelectionToken={(node) => node.key}
        onProperties={(node) => {
          if (busy) return;
          properties(node.key);
        }}
        selectionToken={key}
        onHover={(item) => hover(item?.key.startsWith("v/") ? item.key.slice(2) : undefined)}
        onSelect={(items) => {
          const target = items.at(-1);
          if (!busy && target) {
            const view = views.find((v) => target.key === "v/" + v.id);
            setPicked({ key: target.key, view: ["part", "source"].includes(target.key) ? active : view?.id });
            actions.get(target.key)?.();
          }
        }}
      />
    </aside>
  );
}

export function SourceProperties({ sheets, close }: { sheets: Drawing[]; close: () => void }) {
  const views = sheets.flatMap((s) => s.views ?? []);
  const source = views[0];
  const head = usePartHead(source?.partId);
  const navigate = useAppNavigation();
  if (!source) return null;
  return (
    <CommandDialog
      id="drawing-source-properties"
      open
      title="来源零件属性"
      size="S"
      width={406}
      footer={false}
      onConfirm={close}
      onClose={close}
    >
      <dl className="drawing-details" data-text-selectable>
        <dt>名称</dt>
        <dd>{head.data?.name ?? "来源零件"}</dd>
        <dt>引用状态</dt>
        <dd>
          {head.isFetching
            ? "检查中…"
            : head.isError
              ? "无法读取"
              : head.data?.versionId === source.revisionId
                ? "已同步"
                : "待更新"}
        </dd>
        <dt>引用范围</dt>
        <dd>
          {sheets.filter((s) => s.views?.length).length} 张图页 · {views.length} 个视图
        </dd>
        <dt>引用版本</dt>
        <dd>{source.revisionId}</dd>
        <dt>当前版本</dt>
        <dd>{head.data?.versionId ?? "—"}</dd>
      </dl>
      <div className="drawing-source-actions">
        <Button loading={head.isFetching} icon={<SyncOutlined />} onClick={() => void head.refetch()}>
          检查更新
        </Button>
        <Button onClick={() => void navigate("/documents/" + source.partId)}>打开零件</Button>
      </div>
    </CommandDialog>
  );
}

// Keep a single SVG text run visible during placement and typing. Canvas metrics
// measure the ink instead of the SVG line box, which includes unused descent.
function noteMetrics(node: SVGTextElement, height: number, pixelsPerMM: number) {
  const box = node.getBBox();
  const font = getComputedStyle(node);
  const ctx = document.createElement("canvas").getContext("2d");
  const gap = 2 / pixelsPerMM;
  if (ctx) ctx.font = font.fontWeight + " " + height * pixelsPerMM + "px " + font.fontFamily;
  const metrics = ctx?.measureText(node.textContent?.trim() || "国gy");
  const bottom =
    Math.max(0, metrics ? metrics.actualBoundingBoxDescent / pixelsPerMM : box.y + box.height) + gap;
  const top = (metrics ? -metrics.actualBoundingBoxAscent / pixelsPerMM : box.y) - gap;
  const left = Math.min(-height * 0.45, box.x - height * 0.35);
  const right = Math.max(height * 0.45, box.x + box.width + height * 0.35);
  // A centred label interrupts the vertical stroke. Keep the upper arm
  // visibly longer than the lower arm even after clearing the glyphs.
  const centered = node.getAttribute("text-anchor") === "middle" && !!node.textContent;
  const up = Math.min(top - height * (centered ? 0.48 : 0.22), bottom - height * 1.3);
  const down = bottom + height * 0.28;
  const vertical = centered ? `M0 ${up}V${top}M0 ${bottom}V${down}` : `M0 ${up}V${down}`;
  return { width: box.width, middle: box.y + box.height / 2, path: `M${left} ${bottom}H${right}${vertical}` };
}

export function PaperGraphics({
  pixelsPerMM,
  sheet: s,
  frame,
  inline,
  typing,
  finish,
  cancel,
  selected,
  edit,
  draft,
}: {
  pixelsPerMM: number;
  sheet: Sheet;
  frame?: import("./model").Frame;
  inline: boolean;
  typing: (s: string) => void;
  finish: () => void;
  cancel: () => void;
  selected: Set<string>;

  edit?: (n: PaperNote) => void;
  draft?: PaperNote;
}) {
  const preview = useRef<SVGTextElement>(null);
  const [bounds, setBounds] = useState<ReturnType<typeof noteMetrics>>();
  const height = draft?.height;
  useLayoutEffect(() => {
    if (!height) return;
    const measure = () => {
      if (preview.current) setBounds(noteMetrics(preview.current, height, pixelsPerMM));
    };
    measure();
    document.fonts.addEventListener("loadingdone", measure);
    return () => document.fonts.removeEventListener("loadingdone", measure);
  }, [draft?.text, height, draft?.align, draft?.id, pixelsPerMM]);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (inline) {
      const field = input.current;
      const focus = requestAnimationFrame(() => {
        field?.focus({ preventScroll: true });
        field?.select();
      });
      return () => cancelAnimationFrame(focus);
    }
  }, [inline, draft?.id]);
  return (
    <g fill="#233851" pointerEvents="none">
      {!s.noFrame && frame && (
        <g data-frame="ISO" strokeLinecap="butt">
          {frame.lines.map((line) => {
            const key = "frame:" + line.id;
            const color = selected.has(key) ? "#1677ff" : "#233851";
            const path = "M" + line.start.x + " " + line.start.y + "L" + line.end.x + " " + line.end.y;
            return (
              <g key={key} data-border={line.id}>
                <path
                  d={path}
                  stroke={color}
                  style={{ strokeWidth: line.layerId === "grid" ? 1 : line.layerId === "trim" ? 5 : 1.6 }}
                />
                <path d={path} stroke="transparent" pointerEvents="stroke" style={{ strokeWidth: 8 }} />
              </g>
            );
          })}
          {frame.text.map((n) => (
            <text
              key={n.id}
              data-border={n.id}
              fill={selected.has("frame:" + n.id) ? "#1677ff" : "#233851"}
              pointerEvents="all"
              textAnchor={n.align === "center" ? "middle" : "start"}
              fontSize={n.height}
              transform={`translate(${n.position.x} ${n.position.y}) rotate(${((n.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
            >
              {n.text}
            </text>
          ))}
        </g>
      )}
      {[...(s.notes ?? []).filter((n) => n.id !== draft?.id), ...(draft ? [draft] : [])].map((n) => (
        <text
          key={n.id}
          data-note={n.id}
          data-item={"note:" + n.id}
          ref={draft === n ? preview : undefined}
          textAnchor={n.align === "right" ? "end" : n.align === "center" ? "middle" : "start"}
          fill={n === draft || selected.has("note:" + n.id) ? "#1677ff" : "#233851"}
          transform={`translate(${n.position.x} ${n.position.y}) rotate(${((n.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
          fontSize={n.height}
          pointerEvents={draft ? "none" : "all"}
          onDoubleClick={() => edit?.(n)}
        >
          {n.text}
        </text>
      ))}
      {inline && draft && (
        <foreignObject
          transform={`translate(${draft.position.x} ${draft.position.y}) rotate(${((draft.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
          x={
            (draft.align === "right" ? -1 : draft.align === "center" ? -0.5 : 0) *
            Math.max(24, (bounds?.width ?? 0) + 4)
          }
          y={(bounds?.middle ?? 0) - draft.height * 0.8}
          height={draft.height * 1.6}
          width={Math.max(24, (bounds?.width ?? 0) + 4)}
          pointerEvents="all"
        >
          <input
            ref={input}
            data-note-editor=""
            aria-label="图上文字"
            maxLength={200}
            value={draft.text}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => typing(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" || e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") cancel();
                else finish();
              }
            }}
            style={{
              display: "block",
              padding: 0,
              margin: 0,
              width: "100%",
              height: "100%",
              border: 0,
              borderRadius: 0,
              outline: "none",
              background: "transparent",
              font: draft.height + "px Arial,sans-serif",
              color: "transparent",
              caretColor: "#1677ff",
              textAlign: draft.align ?? "left",
            }}
          />
        </foreignObject>
      )}
      {draft && bounds && (
        <g
          pointerEvents="none"
          transform={`translate(${draft.position.x} ${draft.position.y}) rotate(${((draft.rotation ?? 0) * 180) / Math.PI}) scale(1 -1)`}
          fill="none"
          stroke="#1677ff"
        >
          <path data-text-origin="" d={bounds.path} vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </g>
  );
}
export function NoteDialog({
  value,
  change,
  save,
  close,
  existing,
  busy,
}: {
  value: PaperNote;
  change: (n: PaperNote) => void;
  save: (n?: PaperNote) => void;
  close: () => void;
  existing: boolean;
  busy: boolean;
}) {
  return (
    <CommandDialog
      open
      id="drawing-text"
      title="图纸文字"
      size="S"
      placement="left"
      onClose={close}
      confirmLoading={busy}
      confirmDisabled={!value.text.trim() || busy}
      onConfirm={() => save(value)}
      secondaryActions={
        existing && (
          <Button danger disabled={busy} onClick={() => save()}>
            删除
          </Button>
        )
      }
    >
      <div className="drawing-note-fields">
        <Input
          autoFocus
          aria-label="文字内容"
          placeholder={existing ? "输入文字" : "输入文字，点击定位"}
          maxLength={200}
          value={value.text}
          onChange={(e) => change({ ...value, text: e.target.value })}
        />
        <label>
          对齐
          <Select
            aria-label="文字对齐"
            value={value.align ?? "left"}
            onChange={(align) => change({ ...value, align })}
            options={[
              { value: "left", label: "左对齐" },
              { value: "center", label: "居中" },
              { value: "right", label: "右对齐" },
            ]}
          />
        </label>
        <label>
          字高 mm
          <InputNumber
            aria-label="字高"
            min={1}
            max={50}
            value={value.height}
            onChange={(h) => h && change({ ...value, height: h })}
          />
        </label>
        {!existing &&
          (["x", "y"] as const).map((k) => (
            <label key={k}>
              {k.toUpperCase()} mm
              <InputNumber
                value={Number(value.position[k].toFixed(3))}
                onChange={(x) => x !== null && change({ ...value, position: { ...value.position, [k]: x } })}
              />
            </label>
          ))}
      </div>
    </CommandDialog>
  );
}

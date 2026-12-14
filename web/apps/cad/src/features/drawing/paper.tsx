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
import { detachedItems, paper, type Drawing, type PaperNote, type Sheet } from "./model";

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
  edit,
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
  choose: (view: string, ids: string[]) => void;
  busy: boolean;
  edit: (note: PaperNote) => void;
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
        hideProperties: !(
          key === "part" ||
          key === "document" ||
          key.startsWith("sheet/") ||
          key.startsWith("v/") ||
          key.startsWith("note/")
        ),
      };
    }
    const sheet = () => choose("", []);
    function detail(v: Pick<Drawing, "entities" | "dimensions">, id: string) {
      return [
        node(id + "/ink", "补绘 · " + v.entities.length, <CadIcon name="drawingEdit" />, () =>
          choose(
            id,
            v.entities.map((e) => e.id),
          ),
        ),
        node(id + "/dims", "标注 · " + v.dimensions.length, <CadIcon name="distance" />, () =>
          choose(
            id,
            v.dimensions.map((e) => e.id),
          ),
        ),
      ];
    }
    const newer =
      !head.isError && head.data && head.data.versionId !== part?.revisionId ? head.data.versionId : undefined;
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
    const detached = new Map(views.map((v) => [v.id, detachedItems(v)]));
    const children = [
      ...source,
      node("drawing", "绘图区", <CadIcon name="drawingEdit" />, sheet, detail(root, "")),
      ...sheets.map((s) =>
        s.id !== root.id
          ? node("sheet/" + s.id, s.name + " · " + s.sheet.format, <CadIcon name="drawingSheet" />, () =>
              changeSheet(s.id),
            )
          : node(
              "sheet/" + root.id,
              root.name + " · " + root.sheet.format,
              <CadIcon name="drawingSheet" />,
              sheet,
              [
                ...views.map((v, i) =>
                  node(
                    "v/" + v.id,
                    directions[v.direction] +
                      "图" +
                      (views.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""),
                    <span className="drawing-node-icon">
                      <CadIcon name="project" />
                      {!!detached.get(v.id)?.size && (
                        <i title="已断连" aria-label="已断连">
                          !
                        </i>
                      )}
                    </span>,
                    () => choose(v.id, []),
                    [
                      node(v.id + "/projection", "投影", <CadIcon name="project" />, () => choose(v.id, [])),
                      ...detail(v, v.id),
                      ...v.dimensions
                        .filter((d) => detached.get(v.id)?.has(d.id))
                        .map((d) =>
                          node(v.id + "/lost/" + d.id, "断连尺寸 · 不出图", <CadIcon name="distance" />, () =>
                            choose(v.id, [d.id]),
                          ),
                        ),
                      ...v.links
                        .filter((l) => l.detached)
                        .map((l) =>
                          node(v.id + "/lost/" + l.id, "断连补绘 · 不出图", <CadIcon name="drawingEdit" />, () =>
                            choose(v.id, [l.entityId]),
                          ),
                        ),
                    ],
                  ),
                ),
                ...(root.sheet.notes ?? []).map((n) => ({
                  ...node("note/" + n.id, n.text, <CadIcon name="drawingText" />, () =>
                    choose("", ["note:" + n.id]),
                  ),
                  onEditNode: () => edit(n),
                })),
              ],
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
    edit,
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
            const view = views.find((v) => target.key === "v/" + v.id || target.key.startsWith(v.id + "/"));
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

export function PaperGraphics({
  sheet: s,
  frame,
  inline,
  typing,
  finish,
  cancel,
  selected,
  hideScales,
  edit,
  draft,
}: {
  sheet: Sheet;
  frame?: import("./model").Frame;
  inline: boolean;
  typing: (s: string) => void;
  finish: () => void;
  cancel: () => void;
  selected: Set<string>;
  hideScales: boolean;
  edit?: (n: PaperNote) => void;
  draft?: PaperNote;
}) {
  const preview = useRef<SVGTextElement>(null);
  const [bounds, setBounds] = useState<DOMRect>();
  useLayoutEffect(() => {
    if (preview.current) setBounds(preview.current.getBBox());
  }, [draft?.text, draft?.height, draft?.align, draft?.id]);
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
              transform={`translate(${n.position.x} ${n.position.y}) scale(1 -1)`}
            >
              {n.text}
            </text>
          ))}
        </g>
      )}
      {[
        ...(s.notes ?? []).filter((n) => n.id !== draft?.id && !(hideScales && n.scaleFor)),
        ...(draft ? [draft] : []),
      ].map((n) => (
        <text
          key={n.id}
          data-note={n.id}
          ref={draft === n ? preview : undefined}
          opacity={draft === n && inline ? 0 : 1}
          textAnchor={n.align === "right" ? "end" : n.align === "center" ? "middle" : "start"}
          fill={n === draft || selected.has("note:" + n.id) ? "#1677ff" : "#233851"}
          transform={`translate(${n.position.x} ${n.position.y}) scale(1 -1)`}
          fontSize={n.height}
          pointerEvents={edit ? "all" : "none"}
          style={{ cursor: "text" }}
          onPointerDown={(e) => {
            if (e.button === 0 && edit) {
              e.stopPropagation();
              edit(n);
            }
          }}
        >
          {n.text}
        </text>
      ))}
      {inline && draft && (
        <foreignObject
          transform={`translate(${draft.position.x} ${draft.position.y}) scale(1 -1)`}
          x={
            (draft.align === "right" ? -1 : draft.align === "center" ? -0.5 : 0) *
            Math.max(24, (bounds?.width ?? 0) + 4)
          }
          y={-draft.height * 1.09}
          height={draft.height * 1.6}
          width={Math.max(24, (bounds?.width ?? 0) + 4)}
          pointerEvents="all"
        >
          <input
            ref={input}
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
              color: "#1677ff",
              textAlign: draft.align ?? "left",
            }}
          />
        </foreignObject>
      )}
      {draft && bounds && (
        <g
          pointerEvents="none"
          transform={`translate(${draft.position.x} ${draft.position.y}) scale(1 -1)`}
          fill="none"
          stroke="#1677ff"
        >
          <rect
            data-text-boundary=""
            x={bounds.x}
            y={bounds.y}
            width={bounds.width}
            height={bounds.height}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
          <path d={`M${bounds.x - 2} 0h${bounds.width + 4}M0 -2V2`} vectorEffect="non-scaling-stroke" />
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
          placeholder="输入说明，点击图页定位"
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
        {(["x", "y"] as const).map((k) => (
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

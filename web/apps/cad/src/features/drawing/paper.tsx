import { Input, InputNumber, Button } from "antd";
import { useLayoutEffect, useRef, useMemo, useState, useEffect } from "react";
import { SpecificationTree, type SpecificationTreeNode } from "../workbench/specification-tree";
import { useDocumentSessions } from "../../cad/document/document-session-context";
import {
  FileOutlined,
  DeploymentUnitOutlined,
  BorderOutlined,
  EditOutlined,
  ColumnWidthOutlined,
  FontSizeOutlined,
  SyncOutlined,
  LinkOutlined,
} from "@ant-design/icons";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { useAppNavigation } from "../../app/navigation";
import { usePartHead } from "./view-scene";
import { directions } from "./projection";
import { detachedItems, paper, type Drawing, type PaperNote, type Sheet } from "./model";

export function DrawingTree({
  name,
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
  documentID: string;
  properties: () => void;
  update?: (rev: string) => void;
  root: Drawing;
  active?: string;
  hover: (id?: string) => void;
  choose: (view: string, ids: string[]) => void;
  busy: boolean;
  edit: (note: PaperNote) => void;
}) {
  const views = root.views ?? [],
    part = views[0],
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
      return { key, title, icon, children, initiallyExpanded: key === "sheet" || key === "source" };
    }
    const sheet = () => choose("", []);
    function detail(v: Pick<Drawing, "entities" | "dimensions">, id: string) {
      return [
        node(id + "/ink", "补绘 · " + v.entities.length, <EditOutlined />, () =>
          choose(
            id,
            v.entities.map((e) => e.id),
          ),
        ),
        node(id + "/dims", "标注 · " + v.dimensions.length, <ColumnWidthOutlined />, () =>
          choose(
            id,
            v.dimensions.map((e) => e.id),
          ),
        ),
      ];
    }
    const newer = head.data && head.data.versionId !== part?.revisionId ? head.data.versionId : undefined;
    const source = part
      ? [
          node("source", "来源", <LinkOutlined />, () => {}, [
            {
              ...node(
                "part",
                head.data?.name ?? "来源零件",
                <span className="drawing-node-icon">
                  <DeploymentUnitOutlined />
                  {newer && (
                    <i title="待更新" aria-label="待更新">
                      <SyncOutlined />
                    </i>
                  )}
                </span>,
                properties,
              ),
              openDocument: () => void navigate("/documents/" + part.partId),
              onUpdateNode: newer && update ? () => update(newer) : undefined,
            },
          ]),
        ]
      : [];
    const detached = new Map(views.map((v) => [v.id, detachedItems(v)]));
    const children = [
      ...source,
      node("drawing", "绘图区", <EditOutlined />, sheet, detail(root, "")),
      node("sheet", "图页 1 · " + root.sheet.format, <FileOutlined />, sheet, [
        ...views.map((v, i) =>
          node(
            "v/" + v.id,
            directions[v.direction] +
              "图" +
              (views.filter((a) => a.direction === v.direction).length > 1 ? " " + (i + 1) : ""),
            <span className="drawing-node-icon">
              <BorderOutlined />
              {!!detached.get(v.id)?.size && (
                <i title="已断连" aria-label="已断连">
                  !
                </i>
              )}
            </span>,
            () => choose(v.id, []),
            [
              node(v.id + "/projection", "投影", <DeploymentUnitOutlined />, () => choose(v.id, [])),
              ...detail(v, v.id),
              ...v.dimensions
                .filter((d) => detached.get(v.id)?.has(d.id))
                .map((d) =>
                  node(v.id + "/lost/" + d.id, "断连尺寸 · 不出图", <ColumnWidthOutlined />, () =>
                    choose(v.id, [d.id]),
                  ),
                ),
              ...v.links
                .filter((l) => l.detached)
                .map((l) =>
                  node(v.id + "/lost/" + l.id, "断连补绘 · 不出图", <EditOutlined />, () =>
                    choose(v.id, [l.entityId]),
                  ),
                ),
            ],
          ),
        ),
        ...(root.sheet.notes ?? []).map((n) => ({
          ...node("note/" + n.id, n.text, <FontSizeOutlined />, () => choose("", ["note:" + n.id])),
          onEditNode: () => edit(n),
        })),
      ]),
    ];
    return { nodes: [node("document", name, <FileOutlined />, sheet, children)], actions };
  }, [root, name, head.data, navigate, choose, edit, properties, update]);
  const key =
    picked && picked.view === active && actions.has(picked.key) ? picked.key : active ? "v/" + active : "sheet";
  useEffect(() => setPicked(undefined), [root]);
  return (
    <aside className="drawing-tree" aria-label="工程图结构树" aria-disabled={busy}>
      <SpecificationTree
        documentSessions={sessions}
        hostDocumentId={documentID}
        nodes={nodes}
        selectedKeys={[key]}
        nodeSelectionToken={(node) => node.key}
        onProperties={properties}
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

export function PaperGraphics({
  sheet: s,
  selected,
  hideScales,
  edit,
  draft,
}: {
  sheet: Sheet;
  selected: Set<string>;
  hideScales: boolean;
  edit?: (n: PaperNote) => void;
  draft?: PaperNote;
}) {
  const preview = useRef<SVGTextElement>(null);
  const [bounds, setBounds] = useState<DOMRect>();
  useLayoutEffect(() => {
    if (preview.current) setBounds(preview.current.getBBox());
  }, [draft]);
  const [w, h] = paper(s),
    r = w / 2 - 10,
    b = 10 - h / 2;
  const ratio = s.scale >= 1 ? Number(s.scale.toPrecision(5)) + ":1" : "1:" + Number((1 / s.scale).toPrecision(5));
  return (
    <g fill="#233851" pointerEvents="none">
      {!s.noFrame && (
        <g data-frame="ISO">
          <rect
            fill="none"
            stroke="#233851"
            strokeWidth=".7"
            x={20 - w / 2}
            y={b}
            width={w - 30}
            height={h - 20}
          />
          <path
            fill="none"
            stroke="#233851"
            strokeWidth=".7"
            d={`M${r - 180} ${b}v18h180 M${r - 60} ${b}v18 M${r - 25} ${b}v18`}
          />
          <g transform={`translate(${r} ${b}) scale(1 -1)`}>
            {(
              [
                [-176, "TITLE", s.title],
                [-56, "SCALE", ratio],
                [-21, "SIZE", s.format],
              ] as const
            ).map(([x, label, value]) => (
              <g key={label}>
                <text x={x} y={-12} fontSize={2.5}>
                  {label}
                </text>
                <text x={x} y={-4} fontSize={3.5}>
                  {value}
                </text>
              </g>
            ))}
          </g>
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
      placement="right"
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
          <select
            aria-label="文字对齐"
            value={value.align ?? "left"}
            onChange={(e) => change({ ...value, align: e.target.value as PaperNote["align"] })}
          >
            <option value="left">左对齐</option>
            <option value="center">居中</option>
            <option value="right">右对齐</option>
          </select>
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

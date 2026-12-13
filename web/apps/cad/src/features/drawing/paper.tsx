import { Input, InputNumber, Button } from "antd";
import { useMemo } from "react";
import { SpecificationTree, type SpecificationTreeNode } from "../workbench/specification-tree";
import { useDocumentSessions } from "../../cad/document/document-session-context";
import {
  FileOutlined,
  DeploymentUnitOutlined,
  BorderOutlined,
  EditOutlined,
  ColumnWidthOutlined,
  FontSizeOutlined,
  LinkOutlined,
} from "@ant-design/icons";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { useAppNavigation } from "../../app/navigation";
import { usePartHead } from "./view-scene";
import { directions } from "./projection";
import { paper, type Drawing, type PaperNote, type Sheet } from "./model";

export function DrawingTree({
  name,
  documentID,
  root,
  active,
  choose,
  hover,
  busy,
  edit,
}: {
  name: string;
  documentID: string;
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
    const source = part
      ? [
          node("source", "来源", <LinkOutlined />, () => void navigate("/documents/" + part.partId), [
            node(
              "part",
              (head.data?.name ?? "来源零件") +
                (head.data && head.data.versionId !== part.revisionId ? " · 有更新" : ""),
              <DeploymentUnitOutlined />,
              () => void navigate("/documents/" + part.partId),
            ),
          ]),
        ]
      : [];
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
            <BorderOutlined />,
            () => choose(v.id, []),
            [
              node(v.id + "/projection", "投影", <DeploymentUnitOutlined />, () => choose(v.id, [])),
              ...detail(v, v.id),
            ],
          ),
        ),
        ...(root.sheet.notes ?? []).map((n) => node("note/" + n.id, n.text, <FontSizeOutlined />, () => edit(n))),
      ]),
    ];
    return { nodes: [node("document", name, <FileOutlined />, sheet, children)], actions };
  }, [root, name, head.data, navigate, choose, edit]);
  const key = active ? "v/" + active : "sheet";
  return (
    <aside className="drawing-tree workbench-structure" aria-label="工程图结构树" aria-disabled={busy}>
      <SpecificationTree
        documentSessions={sessions}
        hostDocumentId={documentID}
        nodes={nodes}
        selectedKeys={[key]}
        selectionToken={key}
        onHover={(item) => hover(item?.key.startsWith("v/") ? item.key.slice(2) : undefined)}
        onSelect={(items) => {
          const target = items.at(-1);
          if (!busy && target) actions.get(target.key)?.();
        }}
      />
    </aside>
  );
}

export function PaperGraphics({
  sheet: s,
  edit,
  draft,
}: {
  sheet: Sheet;
  edit?: (n: PaperNote) => void;
  draft?: PaperNote;
}) {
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
      {[...(s.notes ?? []).filter((n) => n.id !== draft?.id), ...(draft ? [draft] : [])].map((n) => (
        <text
          key={n.id}
          data-note={n.id}
          fill={n === draft ? "#1677ff" : "#233851"}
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

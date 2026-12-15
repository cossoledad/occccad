import { App, Dropdown, Input, Modal } from "antd";
import { PlusOutlined, LeftOutlined, RightOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import { CadIcon } from "../../cad/overlay/cad-icons";
import { useEffect, useState, useRef } from "react";
import { newId, type Drawing } from "./model";

type Props = {
  sheet: Drawing;
  sheets: Drawing[];
  configure: (id: string) => void;
  choose: (id: string) => void;
  save: (pages: Drawing[], id: string) => void;
  busy: boolean;
  readOnly: boolean;
};
export function SheetTabs({ sheet, sheets, choose, configure, save, busy, readOnly }: Props) {
  const { modal } = App.useApp();
  const active = useRef<HTMLButtonElement>(null);
  const [rename, setRename] = useState<Drawing>();
  const [name, setName] = useState("");
  const duplicate = sheets.some(
    (s) => s.id !== rename?.id && s.name.toLowerCase() === name.trim().toLowerCase(),
  );
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sheet.id, sheets]);
  function add() {
    const id = newId();
    let index = sheets.length + 1;
    while (sheets.some((s) => s.name === "图页 " + index)) index++;
    const { notes, omit, fields, ...paper } = sheet.sheet;
    const { approver, date, ...shared } = fields ?? {};
    const next: Drawing = {
      id,
      name: "图页 " + index,
      schemaVersion: 2,
      sheet: { ...paper, fields: shared, center: { x: 0, y: 0 } },
      layers: sheet.layers,
      projectionLayers: sheet.projectionLayers,
      entities: [],
      constraints: [],
      dimensions: [],
    };
    save([...sheets, next], id);
  }
  function edit(s: Drawing) {
    if (!readOnly && !busy) {
      setRename(s);
      setName(s.name);
    }
  }
  function move(i: number, step: number) {
    const next = [...sheets];
    const [page] = next.splice(i, 1);
    next.splice(i + step, 0, page);
    save(next, page.id);
  }
  function remove(s: Drawing, index: number) {
    modal.confirm({
      title: "删除图页及其全部内容？",
      content: s.name,
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: () => {
        const next = sheets.filter((p) => p !== s);
        save(next, s === sheet ? next[Math.min(index, next.length - 1)].id : sheet.id);
      },
    });
  }
  return (
    <nav className="drawing-sheets" aria-label="图页">
      <div role="tablist">
        {sheets.map((s, i) => (
          <Dropdown
            key={s.id}
            disabled={busy || readOnly}
            trigger={["contextMenu"]}
            menu={{
              items: [
                {
                  key: "sheet",
                  label: "图页设置…",
                  icon: <CadIcon name="drawingSheet" />,
                  onClick: () => configure(s.id),
                },
                { key: "rename", label: "重命名", icon: <EditOutlined />, onClick: () => edit(s) },
                {
                  key: "left",
                  label: "前移",
                  disabled: i === 0,
                  icon: <LeftOutlined />,
                  onClick: () => move(i, -1),
                },
                {
                  key: "right",
                  label: "后移",
                  disabled: i === sheets.length - 1,
                  icon: <RightOutlined />,
                  onClick: () => move(i, 1),
                },
                {
                  key: "delete",
                  label: "删除图页",
                  danger: true,
                  disabled: sheets.length === 1,
                  icon: <DeleteOutlined />,
                  onClick: () => remove(s, i),
                },
              ],
            }}
          >
            <button
              role="tab"
              ref={s === sheet ? active : undefined}
              disabled={busy}
              aria-selected={s === sheet}
              onClick={() => choose(s.id)}
              onDoubleClick={() => edit(s)}
            >
              <CadIcon name="drawingSheet" />
              {s.name}
            </button>
          </Dropdown>
        ))}
      </div>
      <button
        title="新建图页"
        aria-label="新建图页"
        disabled={busy || readOnly || sheets.length >= 64}
        onClick={add}
      >
        <PlusOutlined />
      </button>
      <Modal
        open={!!rename}
        title="重命名图页"
        width={340}
        okText="确定"
        cancelText="取消"
        onCancel={() => setRename(undefined)}
        okButtonProps={{ disabled: !name.trim() || duplicate || busy }}
        onOk={() => {
          if (rename && name.trim() !== rename.name)
            save(
              sheets.map((p) => (p === rename ? { ...p, name: name.trim() } : p)),
              sheet.id,
            );
          setRename(undefined);
        }}
      >
        <Input
          aria-label="图页名称"
          autoFocus
          value={name}
          maxLength={64}
          onChange={(e) => setName(e.target.value)}
          status={duplicate ? "error" : undefined}
        />
        {duplicate && "图页名称已使用"}
      </Modal>
    </nav>
  );
}

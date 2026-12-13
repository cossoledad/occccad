import { useMemo, useState } from "react";
import { Button, Input, Modal, Popconfirm, Radio, Select } from "antd";
import { LinkOutlined, PlusOutlined, FileTextOutlined, DisconnectOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAppNavigation, useNavigationIntent } from "../../app/navigation";
import { useOperationFeedback } from "../../cad/command/operation-feedback";
import type { DocumentSummary } from "../../types";
import type { SpecificationTreeNode } from "../workbench/specification-tree";

function MountButton({ host, existing }: { host: DocumentSummary; existing: string[] }) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [name, setName] = useState(host.name + " 工程图"),
    [search, setSearch] = useState(""),
    [drawing, setDrawing] = useState<string>();
  const [create, setCreate] = useState(true);
  const client = useQueryClient(),
    intent = useNavigationIntent(),
    feedback = useOperationFeedback();
  const library = useQuery({
    queryKey: ["documents", "mount-drawing", search],
    queryFn: ({ signal }) =>
      api.listDocuments({ type: "DRAWING", query: search, allFolders: true, limit: 60 }, signal),
    enabled: open && !create,
  });
  async function save() {
    const route = intent();
    setBusy(true);
    try {
      let id = drawing;
      if (create) {
        const result = await api.createDocument("DRAWING", name.trim(), "", undefined, host.id);
        id = result.document.id;
        void client.invalidateQueries({ queryKey: ["documents"] });
      } else if (id) await api.editDrawingMount(host.id, id, true);
      void client.invalidateQueries({ queryKey: ["drawing-mounts"] });
      setOpen(false);
      if (create && id) route.navigate("/documents/" + id, { state: { mountPartId: host.id } });
    } catch (e) {
      feedback(e, "挂载工程图");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Button
        type="text"
        size="small"
        aria-label="新建或挂载工程图"
        title="新建或挂载工程图"
        icon={<PlusOutlined />}
        onClick={() => setOpen(true)}
      />
      <Modal
        open={open}
        width={440}
        title="添加工程图"
        confirmLoading={busy}
        okText={create ? "创建并打开" : "挂载"}
        okButtonProps={{ disabled: create ? !name.trim() : !drawing }}
        onOk={() => void save()}
        onCancel={() => !busy && setOpen(false)}
        cancelText="取消"
      >
        <div style={{ display: "grid", gap: 14 }}>
          <Radio.Group
            optionType="button"
            value={create}
            onChange={(e) => setCreate(e.target.value)}
            options={[
              { label: "新建工程图", value: true },
              { label: "挂载已有图纸", value: false },
            ]}
          />
          {create ? (
            <Input aria-label="工程图名称" value={name} onChange={(e) => setName(e.target.value)} />
          ) : (
            <Select
              aria-label="选择工程图"
              getPopupContainer={(trigger) => trigger.parentElement!}
              placeholder="搜索工程图"
              showSearch={{ filterOption: false, onSearch: setSearch }}
              loading={library.isFetching}
              options={library.data?.documents
                .filter((d) => !existing.includes(d.id))
                .map((d) => ({ value: d.id, label: d.name }))}
              value={drawing}
              onChange={setDrawing}
            />
          )}
          <small>{create ? "新图纸将从当前零件开始投影。" : "仅在结构树添加入口，保留图纸原有的投影来源。"}</small>
        </div>
      </Modal>
    </span>
  );
}

export function useDrawingBranch(doc?: DocumentSummary) {
  const part = doc?.type === "PART" ? doc : undefined;
  const mounts = useQuery({
    queryKey: ["drawing-mounts", part?.id],
    queryFn: ({ signal }) => api.drawingMounts(part!.id, signal),
    enabled: !!part,
  });
  const client = useQueryClient(),
    navigate = useAppNavigation(),
    feedback = useOperationFeedback();
  return useMemo<SpecificationTreeNode | undefined>(() => {
    if (!part) return;
    const editable = part.permission === "OWNER" || part.permission === "EDITOR";
    const items = mounts.data ?? [];
    async function remove(id: string) {
      try {
        await api.editDrawingMount(part!.id, id, false);
        await client.invalidateQueries({ queryKey: ["drawing-mounts"] });
      } catch (e) {
        feedback(e, "取消挂载");
      }
    }
    return {
      key: "drawings/" + part.id,
      presentationRole: "GROUP",
      icon: <FileTextOutlined />,
      title: <>工程图{editable && <MountButton host={part} existing={items.map((m) => m.id)} />}</>,
      children: items.map((m) => ({
        key: "drawing/" + m.id,
        icon: <LinkOutlined />,
        title: (
          <span
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Button
              size="small"
              type="link"
              style={{ paddingInline: 0, maxWidth: 175 }}
              title={m.name}
              onClick={() => void navigate("/documents/" + m.id)}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{m.name}</span>
            </Button>
            {editable && (
              <Popconfirm
                title="仅取消挂载，保留工程图？"
                okText="取消挂载"
                cancelText="返回"
                onConfirm={() => remove(m.id)}
              >
                <Button type="text" size="small" aria-label={"取消挂载 " + m.name} icon={<DisconnectOutlined />} />
              </Popconfirm>
            )}
          </span>
        ),
      })),
    };
  }, [part, mounts.data, navigate, client, feedback]);
}

import { useMemo, useRef } from "react";
import { Button, Popconfirm } from "antd";
import { LinkOutlined, FileTextOutlined, DisconnectOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAppNavigation, useNavigationIntent } from "../../app/navigation";
import { useOperationFeedback } from "../../cad/command/operation-feedback";
import type { DocumentSummary } from "../../types";
import type { SpecificationTreeNode } from "../workbench/specification-tree";

export function useCreateDrawing(host?: DocumentSummary) {
  const pending = useRef(false);
  const client = useQueryClient(),
    intent = useNavigationIntent(),
    feedback = useOperationFeedback();
  if (host?.type !== "PART" || host.permission === "VIEWER") return;
  return async () => {
    if (pending.current) return;
    const route = intent();
    pending.current = true;
    try {
      const result = await api.createDocument("DRAWING", host.name + " 工程图", "", undefined, host.id);
      void client.invalidateQueries({ queryKey: ["documents"] });
      void client.invalidateQueries({ queryKey: ["drawing-mounts"] });
      route.navigate("/documents/" + result.document.id, { state: { mountPartId: host.id } });
    } catch (e) {
      feedback(e, "生成工程图");
    } finally {
      pending.current = false;
    }
  };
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
    if (!part || !mounts.data?.length) return;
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
      title: "工程图",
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

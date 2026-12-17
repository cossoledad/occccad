import type { InstancePath } from "../types";
import { registerDocumentState } from "../cad/document/document-session";
import { captureDocumentCamera } from "../cad/navigation/document-camera-state";

export type Partition = { axis: "columns" | "rows"; ratio: number; maximized?: boolean };
export type DetailPane = Partition & { path: InstancePath; documentId: string };
export const documentPartition = registerDocumentState<DetailPane | null>("viewport.partition");
export const detailCamera = registerDocumentState<{
  path: string;
  documentId: string;
  camera: ReturnType<typeof captureDocumentCamera>;
}>("viewport.detail-camera");
export function within(path: string | undefined, root: string) {
  return !!path && (path === root || path.startsWith(root + "/"));
}
export function matchesPath(a: InstancePath, b: InstancePath) {
  return (
    a.rootDocumentId === b.rootDocumentId &&
    a.canonical === b.canonical &&
    a.segments.length === b.segments.length &&
    a.segments.every((s, i) => {
      const t = b.segments[i];
      return (
        s.ownerDocumentId === t.ownerDocumentId &&
        s.instanceId === t.instanceId &&
        s.referencedDocumentId === t.referencedDocumentId
      );
    })
  );
}
export function paneRect(width: number, height: number, layout?: Partition, detail = false) {
  const full = { x: 0, y: 0, clientWidth: width, clientHeight: height };
  if (!layout || layout.maximized) return full;
  const columns = layout.axis === "columns";
  const k = Math.round((columns ? width : height) * layout.ratio);
  return columns
    ? { ...full, x: detail ? k : 0, clientWidth: Math.max(1, detail ? width - k : k) }
    : { ...full, y: detail ? k : 0, clientHeight: Math.max(1, detail ? height - k : k) };
}

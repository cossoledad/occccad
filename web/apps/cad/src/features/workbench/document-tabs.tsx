import { ProfileOutlined, ApartmentOutlined, BuildOutlined, CloseOutlined, PlusOutlined } from "@ant-design/icons";
import { Reorder, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { documentTabOrderKey, moveDocumentTab, readDocumentTabOrder, stableDocumentTabOrder } from "./document-tab-order";
import "./document-tabs.css";

export type OpenDocumentItem = { id: string; name: string; type: "PART" | "PRODUCT" | "DRAWING" };

export function DocumentTabs({ documents, activeID, productHostID, onCreate, onSwitch, onClose, onVisibleOrderChange }: {
  documents: OpenDocumentItem[]; activeID: string;
  productHostID?: string;
  onCreate: () => void; onSwitch: (id: string) => void; onClose: (id: string) => void;
  onVisibleOrderChange?: (ids: string[]) => void;
}) {
  const [order, setOrder] = useState(readDocumentTabOrder);
  const list = useRef<HTMLDivElement>(null);
  const ids = stableDocumentTabOrder(order, documents, productHostID);
  const reorder = (next: string[]) => {
    const stable = stableDocumentTabOrder(next, documents, productHostID);
    setOrder(stable);
    try { sessionStorage.setItem(documentTabOrderKey, JSON.stringify(stable)); } catch { /* Storage is optional. */ }
  };
  useEffect(() => onVisibleOrderChange?.(ids), [ids.join("|"), onVisibleOrderChange]);
  useEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeID, documents.length]);
  return <nav className="document-tabs" aria-label="已打开文档">
    <Reorder.Group as="div" axis="x" ref={list} layoutScroll className="document-tabs-list" values={ids}
      onReorder={(next) => reorder(stableDocumentTabOrder(next, documents, productHostID))}>
      {ids.map(id => <DocumentTab key={id} document={documents.find(doc => doc.id === id)!} active={id === activeID}
        locked={id === productHostID}
        onSwitch={onSwitch} onClose={onClose} onMove={direction => {
          reorder(moveDocumentTab(ids, id, direction, productHostID));
        }} onDragNearEdge={x => {
          const element = list.current; if (!element) return;
          const bounds = element.getBoundingClientRect();
          if (x < bounds.left + 40) element.scrollLeft -= 18;
          else if (x > bounds.right - 40) element.scrollLeft += 18;
        }} />)}
    </Reorder.Group>
    <button className="document-tab-create" aria-label="新建文档" title="新建文档" onClick={onCreate}><PlusOutlined /></button>
  </nav>;
}

function DocumentTab({ document, active, locked, onSwitch, onClose, onMove, onDragNearEdge }: {
  document: OpenDocumentItem; active: boolean; locked: boolean; onSwitch: (id: string) => void; onClose: (id: string) => void;
  onMove: (direction: number) => void; onDragNearEdge: (x: number) => void;
}) {
  const controls = useDragControls();
  const dragged = useRef(false);
  const reducedMotion = useReducedMotion();
  return <Reorder.Item as="div" value={document.id} dragListener={false} dragControls={controls}
    className={`document-tab ${active ? "active" : ""}`} dragMomentum={false}
    transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 38 }}
    whileDrag={{ backgroundColor: "#edf2fc", boxShadow: "0 4px 14px #253c5f20", scale: reducedMotion ? 1 : 1.025 }}
    onDragStart={() => { dragged.current = true; }} onDrag={(_, info) => onDragNearEdge(info.point.x)}>
    <button className="document-tab-switch" aria-current={active ? "page" : undefined}
      title={`${document.name} · ${document.type === "PART" ? "零件" : document.type === "DRAWING" ? "工程图" : "装配"}`}
      aria-description={locked ? undefined : "Alt 加 Shift 加左右方向键调整文档顺序"}
      onPointerDown={event => { if (event.button === 0) { dragged.current = false; if (!locked) controls.start(event); } }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") dragged.current = false;
        if (!locked && event.altKey && event.shiftKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault(); onMove(event.key === "ArrowLeft" ? -1 : 1);
        }
      }} onClick={() => { if (!dragged.current) onSwitch(document.id); }}>
      {document.type === "PART" ? <BuildOutlined /> : document.type === "DRAWING" ? <ProfileOutlined /> : <ApartmentOutlined />}<span>{document.name}</span>
    </button>
    <button className="document-tab-close" aria-label={`关闭 ${document.name}`} onClick={() => onClose(document.id)}><CloseOutlined /></button>
  </Reorder.Item>;
}

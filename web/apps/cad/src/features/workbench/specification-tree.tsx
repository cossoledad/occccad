import {organizationalNode} from './object-operations';
import {treeRevealState,treeRevealPath,revealExpansion,type TreeRevealIntent} from "./tree-reveal";
import {historicalCreationName,historicalCreationTypes,type HistoricalCreationType} from "./historical-creation";
import {useOperationFeedback} from "../../cad/command/operation-feedback";
import {structureMenu} from "./tree-context-menu";
import {defaultTreeCommand} from "./tree-node-interaction";
import {useOptionalCommandRegistry} from "../../cad/command/command-context";
import {builtinCatalog} from "../../cad/command/workbench-catalog";
import {CadIcon} from "../../cad/overlay/cad-icons";
import { EyeInvisibleOutlined, EyeOutlined, RightOutlined } from "@ant-design/icons";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Dropdown } from "antd";
import {shallow} from "zustand/shallow";
import { memo, isValidElement, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { selectionSetToken } from "../../cad/interaction/selection-identity";
import type { DocumentStructureNode, InstancePath, Selection } from "../../types";
import { resolveTreeSelection, type TreeSelectionModifiers } from "./tree-selection";
import { visibleTreeHintKeys } from "./tree-projection-index";
import {visibleTreeLayout,TREE_ROW_HEIGHT, type VisibleTreeNode} from './tree-layout';
import { treeVisibilityAction } from "./tree-visibility-action";
import { isEditTargetNode, type EditSession } from "./edit-session";
import { ContextMenuIcon } from "../../components/context-menu-icon";
import { registerDocumentState, type DocumentSessions } from "../../cad/document/document-session";
import { useDocumentState } from "../../cad/document/document-session-context";

const treeState = registerDocumentState<{ expanded: string[]; knownBranches: string[]; automatic?:string[]; revealedSequence?:number }>("workbench.tree");

export type SpecificationTreeNode = {
  initiallyExpanded?:boolean;
  openDocument?:()=>void;
  detachDocument?:()=>void;
  hideProperties?:boolean;
  onEditNode?:()=>void;
  onUpdateNode?:()=>void;
  updateDisabled?:boolean;
  onBeforeContextMenu?:()=>void;
  axis?:string;
  parameterAlias?: string;
  key: string; title: ReactNode; icon?: ReactNode; children?: SpecificationTreeNode[];
  kind?: string; entityId?: string; documentId?: string; documentType?: string; plane?: string; selection?: Selection;
  ownerDocumentId?: string; bodyId?: string;
  presentationRole?: "DEFINITION" | "FEATURE_INPUT" | "INPUT_REFERENCE" | "GROUP";
  childrenState?: "COMPLETE" | "EMPTY" | "UNLOADED" | "LOADING" | "FAILED";
  connectionStatus?: string; currencyStatus?: string; evaluationStatus?: string;
  resolutionStatus?: string;
  sourceDocumentId?: string; sourceRevisionId?: string; sourceDisplayPath?: string;
  instancePath?: InstancePath;
  capabilities?: DocumentStructureNode["capabilities"]; ownerEntityId?: string; role?: "PROFILE" | "CONSTRUCTION";
  definitionDigest?: string;
  suppressed?: boolean; diagnostic?: string; hidden?: boolean;
  definitionVisible?: boolean; localVisible?: boolean; visibilityMode?: "SHOW" | "HIDE" | "INHERIT";
  hiddenByAncestor?: boolean; visibilityBlocker?: string;
};

function titleText(title: ReactNode): string {
  if (typeof title === "string" || typeof title === "number") return String(title);
  if (Array.isArray(title)) return title.map(titleText).join(" ");
  if (isValidElement<{ children?: ReactNode }>(title)) return titleText(title.props.children);
  return "";
}

function indexNodes(nodes: SpecificationTreeNode[], output = new Map<string, SpecificationTreeNode>()): Map<string, SpecificationTreeNode> {
  for (const node of nodes) { output.set(node.key, node); if (node.children) indexNodes(node.children, output); }
  return output;
}

function branchKeys(nodes: SpecificationTreeNode[], output = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.children?.length) { output.add(node.key); branchKeys(node.children, output); }
  }
  return output;
}

function initiallyExpandedKeys(nodes: SpecificationTreeNode[], output = new Set<string>()): Set<string> {
  // The root row is always open; occurrence and Part history branches open on demand.
  for(const node of nodes){
    if(node.initiallyExpanded && node.children?.length)output.add(node.key);
    if(node.children)initiallyExpandedKeys(node.children,output);
  }
  return output;
}

type TreeRowProps={context:object;entry:VisibleTreeNode;start:number;highlighted:boolean;render:()=>ReactNode};
const TreeRow=memo(function TreeRow({render}:TreeRowProps){return render()},(a,b)=>a.context===b.context&&a.entry===b.entry&&a.start===b.start&&a.highlighted===b.highlighted);

export function SpecificationTree(props: {
  nodeSelectionToken?:(node:SpecificationTreeNode)=>string;
  repairAction?: ReactNode;
  documentSessions?: DocumentSessions; hostDocumentId?: string;
  nodes: SpecificationTreeNode[]; selectedKeys: readonly string[]; ancestorHintKeys?: readonly string[];
  selectionToken: string; highlightedKey?: string;highlightedKeys?:string[]; editSession?: EditSession;
  activeDocumentId?: string; activeInstancePath?: string; workingBodyId?: string;workingGeometricalSetId?:string;
  onSelect: (nodes: SpecificationTreeNode[]) => void; onHover?: (node?: SpecificationTreeNode) => void;
  onActivate?: (node: SpecificationTreeNode) => void;
  onOpenSplit?: (node:SpecificationTreeNode)=>void;
  onOpenDocumentTab?: (node: SpecificationTreeNode) => void;
  onViewResult?: (node:SpecificationTreeNode,work?:boolean)=>void;
  allowWorkPosition?:boolean;
  workPosition?:{afterFeatureId:string;later:ReadonlySet<string>};
  onEdit?: (node: SpecificationTreeNode) => void;
  onReplace?: (node:SpecificationTreeNode)=>void;
  onMove?: (node:SpecificationTreeNode,nodes?:SpecificationTreeNode[])=>void;
  allowHistoricalCreation?:boolean;
  onInsertAfter?: (node:SpecificationTreeNode,type:HistoricalCreationType)=>void;
  onProperties?: (node: SpecificationTreeNode) => void;
  onCreatePart?: (node: SpecificationTreeNode) => void;
  onReferenceMode?: (node: SpecificationTreeNode, mode: "PINNED" | "FOLLOW_HEAD" | "ADOPT_PINNED") => void;
  onDetach?: (node: SpecificationTreeNode) => void;
  onReconnect?: (node: SpecificationTreeNode) => void;
  onUpdate?: (node: SpecificationTreeNode) => void;
  onRefresh?: (node: SpecificationTreeNode) => void;
  onDelete?: (nodes: SpecificationTreeNode[]) => void;
  onToggleConstruction?: (node: SpecificationTreeNode) => void;
  onToggleVisibility?: (node: SpecificationTreeNode, scope: "DEFINITION" | "OCCURRENCE", mode?: "SHOW" | "HIDE" | "INHERIT") => void;
  onToggleSuppression?: (node: SpecificationTreeNode) => void;
}) {
  const { documentSessions, hostDocumentId, nodes, selectedKeys, ancestorHintKeys, selectionToken, highlightedKey, highlightedKeys, editSession, activeDocumentId, activeInstancePath, workingBodyId, workingGeometricalSetId, allowHistoricalCreation, onSelect, onActivate, onOpenSplit, onOpenDocumentTab, onViewResult, onEdit, onReplace, onMove, onInsertAfter, onProperties, onCreatePart, onReferenceMode, onDetach, onReconnect, onRefresh, onUpdate, onHover, onDelete, onToggleConstruction, onToggleVisibility, onToggleSuppression } = props;
  const {highlightedKey:_highlightedKey,highlightedKeys:_highlightedKeys,...rowInputs}=props;
  const stableInputs=useRef(rowInputs);
  if(!shallow(stableInputs.current,rowInputs))stableInputs.current=rowInputs;
  const feedback=useOperationFeedback();
  const registry=useOptionalCommandRegistry();
  const declaration=(id:string)=>registry?.declaration(id)??builtinCatalog.commands.find(command=>command.id===id);
  const menuLabel=(id:string,variant="default",count=0)=>{const command=declaration(id);return (command?.labels?.[variant]??command?.name??"操作").replace("{count}",String(count));};
  const menuIcon=(id:string)=><ContextMenuIcon><CadIcon name={declaration(id)?.iconKey??""}/></ContextMenuIcon>;
  const [savedTree, setSavedTree] = useDocumentState(documentSessions, hostDocumentId, treeState, () => ({ expanded: [], knownBranches: [] }));
  const [reveal]=useDocumentState(documentSessions,hostDocumentId,treeRevealState,():{sequence:number;intent?:TreeRevealIntent}=>({sequence:0}));
  const [focusedKey, setFocusedKey] = useState<string>();
  const expanded = useMemo(() => new Set(savedTree.expanded), [savedTree.expanded]);
  const setExpanded = (next:Set<string>|((previous:Set<string>)=>Set<string>))=>setSavedTree(current=>{
    const previous=new Set(current.expanded),value=typeof next==='function'?next(new Set(previous)):next;
    const changed=new Set([...current.expanded,...value].filter(key=>previous.has(key)!==value.has(key)));
    return {...current,expanded:[...value],automatic:current.automatic?.filter(key=>!changed.has(key))};
  });
  const [contextMenu, setContextMenu] = useState<{ nodeKey: string; selectionSignature: string }>();
  useEffect(()=>{
    if(!contextMenu)return;
    const close=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setContextMenu(undefined);}};
    document.addEventListener('keydown',close,true);
    return ()=>document.removeEventListener('keydown',close,true);
  },[contextMenu]);
  const anchorKey = useRef<string | undefined>(undefined);
  const scrollElement = useRef<HTMLElement>(null);
  const visible = useMemo(() => visibleTreeLayout(nodes,expanded), [nodes,expanded]);
  const nodeIndex = useMemo(() => indexNodes(nodes), [nodes]);
  const visibleKeys = useMemo(() => visible.map((entry) => entry.node.key), [visible]);
  const selected = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const descendantHints = useMemo(() => visibleTreeHintKeys(nodes, selectedKeys, ancestorHintKeys ?? [], visibleKeys),
    [ancestorHintKeys, nodes, selectedKeys, visibleKeys]);
  useEffect(() => {
    const available = branchKeys(nodes);
    setSavedTree(current => ({ ...current, knownBranches: [...available], expanded: [
      ...current.expanded.filter(key => available.has(key)),
      ...[...initiallyExpandedKeys(nodes)].filter(key => !current.knownBranches.includes(key)),
    ] }));
  // Node identity changes only when a new document view arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);
  useEffect(() => {
    setContextMenu((current) => current && current.selectionSignature !== selectionToken ? undefined : current);
  }, [selectionToken]);
  const virtualizer = useVirtualizer({ count: visible.length, getScrollElement: () => scrollElement.current,
    estimateSize: () => TREE_ROW_HEIGHT, overscan: 14, getItemKey: (index) => visible[index]?.node.key ?? index });
  const pendingReveal=useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(!reveal.intent||reveal.sequence===savedTree.revealedSequence)return;
    const path=treeRevealPath(nodes,reveal.intent);if(!path)return;
    const state=revealExpansion(savedTree.expanded,savedTree.automatic??[],path,reveal.intent.expandTarget);
    pendingReveal.current=path.at(-1);setFocusedKey(path.at(-1));
    setSavedTree(current=>({...current,expanded:state.expanded,automatic:state.automatic,revealedSequence:reveal.sequence}));
  },[nodes,reveal.sequence,reveal.intent,savedTree.revealedSequence]);
  useEffect(()=>{const key=pendingReveal.current;if(!key)return;const index=visibleKeys.indexOf(key);if(index>=0){virtualizer.scrollToIndex(index,{align:'auto'});pendingReveal.current=undefined}},[visibleKeys,virtualizer]);

  const toggle = (key: string) => {
    setExpanded((current) => {
    const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next;
  });
  };
  const invokeDefault=(node:SpecificationTreeNode)=>{
    if(node.openDocument||node.onEditNode){setContextMenu(undefined);(node.openDocument??node.onEditNode)?.();return}
    const command=defaultTreeCommand(node);
    if(!command||registry&&!registry.state(command,{payload:{node}}).enabled)return;
    setContextMenu(undefined);
    if(command==="tree.edit")onEdit?.(node);else onActivate?.(node);
  };
  const selectNode = (node: SpecificationTreeNode, modifiers: TreeSelectionModifiers) => {
    setContextMenu(undefined);
    const keys = resolveTreeSelection(visibleKeys, selectedKeys, node.key, anchorKey.current, modifiers);
    if (!modifiers.shift) anchorKey.current = node.key;
    onSelect(keys.map((key) => nodeIndex.get(key)).filter((item): item is SpecificationTreeNode => Boolean(item)));
  };
  const eventModifiers = (event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): TreeSelectionModifiers =>
    ({ ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
  const focusNode = (index: number) => {
    const entry = visible[index];
    if (!entry) return;
    setFocusedKey(entry.node.key);
    virtualizer.scrollToIndex(index);
    requestAnimationFrame(() => {
      const rows = scrollElement.current?.querySelectorAll<HTMLElement>("[data-tree-key]");
      for (const row of rows ?? []) if (row.dataset.treeKey === entry.node.key) row.focus();
    });
  };
  const keyboardSelect = (event: KeyboardEvent, entry: VisibleTreeNode) => {
    if (event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    if (["Enter", " ", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) event.stopPropagation();
    const index = visible.findIndex((item) => item.node.key === entry.node.key);
    if (event.key === "Enter") {event.preventDefault();if(!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.repeat&&!event.nativeEvent.isComposing)invokeDefault(entry.node);}
    if (event.key === " ") { event.preventDefault(); selectNode(entry.node, eventModifiers(event)); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusNode(event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1
        : Math.max(0, Math.min(visible.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))));
    }
    if (event.key === "ArrowRight" && entry.hasChildren) {
      event.preventDefault();
      if (entry.depth === 0 || expanded.has(entry.node.key)) focusNode(index + 1);
      else setExpanded((current) => new Set(current).add(entry.node.key));
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (entry.depth > 0 && entry.hasChildren && expanded.has(entry.node.key)) {
        setExpanded((current) => { const next = new Set(current); next.delete(entry.node.key); return next; });
      } else {
        const parent = [...visible.slice(0, index)].reverse().find((item) => item.depth < entry.depth);
        if (parent) focusNode(visible.indexOf(parent));
      }
    }
  };
  const contextSelection = (event: MouseEvent<HTMLElement>, node: SpecificationTreeNode) => {
    event.preventDefault(); event.stopPropagation();
    node.onBeforeContextMenu?.();
    const exactNodeSelected = selectedKeys.includes(node.key);
    const menuSelectionSignature = props.nodeSelectionToken?.(node)??(exactNodeSelected ? selectionToken : node.selection ? selectionSetToken([node.selection]) : "");
    if (!exactNodeSelected) {
      anchorKey.current = node.key;
      onSelect([node]);
    }
    setContextMenu({ nodeKey: node.key, selectionSignature: menuSelectionSignature });
    event.currentTarget.focus();
  };
  // Closed menu content and row JSX are not rebuilt for unrelated hover changes.
  // All non-hover inputs and internal interaction state invalidate row closures.
  const rowContext=useMemo(()=>({}),[stableInputs.current,savedTree,focusedKey,contextMenu,visible,registry,feedback]);
  return <div className="specification-tree-browser">
    <nav ref={scrollElement} className="specification-tree specification-tree-virtual" aria-label="Specification tree"
    role="tree" aria-multiselectable="true" style={{'--tree-row-height':`${TREE_ROW_HEIGHT}px`} as CSSProperties} onMouseLeave={() => onHover?.()}>
    <div className="specification-tree-virtual-space" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((item) => {
        const entry = visible[item.index];
        return <TreeRow key={entry.node.key} context={rowContext} entry={entry} start={item.start} highlighted={highlightedKey===entry.node.key||!!highlightedKeys?.includes(entry.node.key)} render={()=>{
        const { node, depth, hasChildren } = entry;
        const visibility = treeVisibilityAction(node, editSession);
        const assemblyNode = ["ASSEMBLY_CONSTRAINT", "ASSEMBLY_CONSTRAINT_SET"].includes(node.kind ?? "");
        const assemblyActionEnabled = node.documentId === activeDocumentId && (node.instancePath?.canonical ?? "") === (activeInstancePath ?? "");
        const isExpanded = hasChildren && (depth === 0 || expanded.has(node.key));
        const isSelected = selected.has(node.key);
        const defaultCommand=defaultTreeCommand(node);
        const actionEnabled=Boolean(defaultCommand)&&(!registry||registry.state(defaultCommand!,{payload:{node}}).enabled);
        const selectedNodes = isSelected && node.presentationRole !== "INPUT_REFERENCE"
          ? selectedKeys.map((key) => nodeIndex.get(key)).filter((candidate): candidate is SpecificationTreeNode => Boolean(candidate)) : [node];
        const deletable = selectedNodes.filter((candidate) => candidate.presentationRole !== "INPUT_REFERENCE" && candidate.capabilities?.includes("DELETE"));
        const rowStyle = { transform: `translateY(${item.start}px)`, paddingLeft: depth * 22,
          "--tree-depth": depth } as CSSProperties;
        const isActiveDocument = isEditTargetNode(editSession, {
          kind: node.kind as "PART" | "PRODUCT" | "INSTANCE", documentId: node.documentId,
          documentType: node.documentType as "PART" | "PRODUCT" | undefined, instancePath: node.instancePath,
        });
        const isWorkingBody = node.kind === "BODY" && node.bodyId === workingBodyId &&
          node.documentId === activeDocumentId && (node.instancePath?.canonical ?? "") === (activeInstancePath ?? "");
        const isWorkingSet=node.kind==='GEOMETRICAL_SET'&&node.entityId===workingGeometricalSetId&&node.documentId===activeDocumentId&&(node.instancePath?.canonical??'')===(activeInstancePath??'');
        const row = <div className={`specification-tree-row ${isSelected ? "selected" : ""} ${descendantHints.has(node.key) && !isSelected ? "selected-descendant" : ""} ${isActiveDocument ? "active-document" : ""} ${isWorkingBody||isWorkingSet ? "working-body" : ""} ${(highlightedKey === node.key||highlightedKeys?.includes(node.key)) ? "highlighted" : ""} ${node.hidden ? "display-hidden" : ""} ${node.suppressed ? "suppressed" : ""} ${node.diagnostic ? `diagnostic-${node.diagnostic.toLowerCase()}` : ""}`}
          role="treeitem" aria-level={depth + 1} aria-expanded={hasChildren ? isExpanded : undefined}
          data-default-command={defaultCommand} data-action-enabled={actionEnabled} aria-keyshortcuts={defaultCommand==="tree.edit"?"Enter":undefined}
          data-working-body={isWorkingBody||undefined} data-working-set={isWorkingSet||undefined} aria-selected={isSelected} data-tree-key={node.key}
          title={node.hiddenByAncestor ? `被上级隐藏：${node.visibilityBlocker}` : node.hidden ? "本地隐藏" : undefined}
          tabIndex={node.key === (visibleKeys.includes(focusedKey ?? "") ? focusedKey : visibleKeys[0]) ? 0 : -1}
          onFocus={() => setFocusedKey(node.key)} onClick={(event) => { event.stopPropagation(); selectNode(node, eventModifiers(event)); }}
          onDoubleClick={(event) => { event.stopPropagation(); invokeDefault(node); }}
          onContextMenu={(event) => contextSelection(event, node)}
          onMouseEnter={() => onHover?.(node)} onMouseLeave={() => onHover?.()}
          onKeyDown={(event) => {if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();event.stopPropagation();const r=event.currentTarget.getBoundingClientRect();event.currentTarget.dispatchEvent(new globalThis.MouseEvent('contextmenu',{bubbles:true,clientX:r.left+24,clientY:r.bottom}));}else if(event.altKey&&event.key==="Enter"&&onProperties&&!node.hideProperties){event.preventDefault();event.stopPropagation();onProperties(node)}else keyboardSelect(event, entry)}}>
          {depth === 0 ? <span className="specification-tree-root-anchor" /> : hasChildren
            ? <button className={`specification-tree-junction branch ${isExpanded ? "expanded" : "collapsed"}`}
              tabIndex={-1} aria-label={isExpanded ? "折叠" : "展开"}
              onDoubleClick={event=>event.stopPropagation()}
              onKeyDown={event=>event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); toggle(node.key); }}>
              <svg className="specification-tree-chevron" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m6 3 5 5-5 5" />
              </svg>
            </button> : <span className="specification-tree-junction leaf" />}
          <span className="specification-tree-icon">{node.icon}</span>
          <span className="specification-tree-label">{node.title}
            {props.workPosition&&node.entityId&&node.presentationRole!=="INPUT_REFERENCE"&&["PAD","REVOLVE","FEATURE","IMPORT","SKETCH"].includes(node.kind??"")&&(
              node.entityId===props.workPosition.afterFeatureId?<strong style={{color:"var(--color-primary)"}}> · 工作位置</strong>:
              props.workPosition.later.has(node.entityId)?<span style={{opacity:0.65}}> · 后续</span>:null)}
          </span>
          {visibility&&onToggleVisibility&&<button type="button" className="specification-tree-visibility" aria-label={`${visibility.label==='show'?'显示':'隐藏'} ${titleText(node.title)}`} tabIndex={-1}
            disabled={!!registry&&!registry.state('tree.visibility',{payload:{node}}).enabled} onDoubleClick={event=>event.stopPropagation()}
            onClick={event=>{event.stopPropagation();onToggleVisibility(node,visibility.scope,visibility.mode)}}>{visibility.label==='show'?<EyeInvisibleOutlined/>:<EyeOutlined/>}</button>}
        </div>;
        const items=contextMenu?.nodeKey===node.key?structureMenu([
            node.openDocument?{key:"open-document-tab",icon:menuIcon("tree.open-document"),label:menuLabel("tree.open-document"),onClick:()=>invokeDefault(node)}:null,
            node.detachDocument?{key:"detach",icon:menuIcon("tree.detach"),label:"取消挂载",onClick:()=>{setContextMenu(undefined);node.detachDocument?.()}}:null,
            node.onEditNode?{key:"edit",icon:menuIcon("tree.edit"),label:menuLabel("tree.edit"),onClick:()=>invokeDefault(node)}:null,
            node.onUpdateNode?{key:"update-source",disabled:node.updateDisabled,icon:menuIcon("tree.update"),label:menuLabel("tree.update"),onClick:()=>{setContextMenu(undefined);node.onUpdateNode?.()}}:null,
            node.instancePath?.canonical && node.documentId && ["INSTANCE","PART","PRODUCT"].includes(node.kind??"") && onOpenSplit ? {
              key:"open-split",icon:menuIcon("tree.open-split"),label:menuLabel("tree.open-split"),
              onClick:()=>{setContextMenu(undefined);onOpenSplit(node)} } : null,
            node.kind === "INSTANCE" && node.documentId && onOpenDocumentTab ? {
              key: "open-document-tab", icon: menuIcon('tree.open-document'), label: menuLabel('tree.open-document'),
              onClick: () => { setContextMenu(undefined); onOpenDocumentTab(node); } } : null,
            node.sourceDocumentId && onOpenDocumentTab ? {
              key: "open-source", icon: menuIcon('tree.open-document'), label: menuLabel('tree.open-document','source'),
              onClick: () => { setContextMenu(undefined); onOpenDocumentTab(node); } } : null,
            ["BODY","GEOMETRICAL_SET"].includes(node.kind??"") && onActivate ? { key: "activate-body", icon: menuIcon('tree.activate'), label: node.kind==='GEOMETRICAL_SET'?'设为工作集合':menuLabel('tree.activate','body'),
              onClick: () => { setContextMenu(undefined); onActivate(node); } } : null,
            node.kind === "SKETCH_ENTITY" ? { key: "construction", icon: menuIcon('tree.construction'),
              label: menuLabel('tree.construction',node.role==='CONSTRUCTION'?'profile':'construction'),
              disabled: !node.capabilities?.includes("DELETE"),
              onClick: () => { setContextMenu(undefined); onToggleConstruction?.(node); } } : null,
            props.allowWorkPosition&&node.capabilities?.includes("INSERT_AFTER")&&node.presentationRole!=="INPUT_REFERENCE"&&!node.evaluationStatus&&onViewResult?
              {key:"work-position",icon:menuIcon("tree.insert-after"),label:"定义为工作对象",onClick:()=>{setContextMenu(undefined);onViewResult(node,true);}}:null,
            ["PAD","REVOLVE","FEATURE","IMPORT"].includes(node.kind??"") && node.presentationRole!=="INPUT_REFERENCE" && onViewResult ? {key:"view-result",icon:menuIcon('tree.view-result'),label:menuLabel('tree.view-result'),onClick:()=>{setContextMenu(undefined);onViewResult(node);}}:null,
            onReplace&&node.kind==="INSTANCE"&&node.ownerDocumentId===hostDocumentId&&node.instancePath?.segments?.length===1 ? {key:"replace",icon:menuIcon("product.replace"),label:"替换组件",onClick:()=>{setContextMenu(undefined);onReplace(node)}}:null,
            node.capabilities?.includes("INSERT_AFTER") && onInsertAfter && historicalCreationTypes(node.kind==="SKETCH",!!allowHistoricalCreation&&node.documentId===activeDocumentId&&(node.selection?.occurrencePath??node.instancePath?.canonical??"")===(activeInstancePath??"")).length ? {key:"insert-after",icon:menuIcon("tree.insert-after"),label:menuLabel("tree.insert-after"),children:historicalCreationTypes(node.kind==="SKETCH",!!allowHistoricalCreation&&node.documentId===activeDocumentId&&(node.selection?.occurrencePath??node.instancePath?.canonical??"")===(activeInstancePath??"")).map(type=>({key:`insert-${type}`,label:historicalCreationName(type),onClick:()=>{setContextMenu(undefined);onInsertAfter(node,type);}}))}:null,
            selectedNodes.every(n=>n.capabilities?.includes("MOVE")&&n.presentationRole!=="INPUT_REFERENCE") && onMove ? {key:"move",icon:menuIcon("tree.move"),label:organizationalNode(node)?"移入集合…":menuLabel("tree.move"),onClick:()=>{setContextMenu(undefined);onMove(node,selectedNodes);}}:null,
            node.capabilities?.includes("EDIT") ? { key: "edit", icon: menuIcon('tree.edit'), label: node.evaluationStatus==='FAILED' ? node.kind==='SKETCH'?'修复草图…':'修复定义…' : menuLabel('tree.edit',['PAD','REVOLVE','FEATURE'].includes(node.kind??'')?'definition':'default'),
              disabled:Boolean(registry&&!registry.state("tree.edit",{payload:{node}}).enabled),
              onClick: () => { setContextMenu(undefined); onEdit?.(node); } } : null,
            node.capabilities?.includes("CREATE_PART") ? { key: "create-part", icon: menuIcon('tree.create-part'), label: menuLabel('tree.create-part'),
              onClick: () => { setContextMenu(undefined); onCreatePart?.(node); } } : null,
            node.capabilities?.includes("PIN_VERSION") ? { key: "pin-version", icon: menuIcon('tree.reference-mode'), label: menuLabel('tree.reference-mode','pinned'),
              onClick: () => { setContextMenu(undefined); onReferenceMode?.(node, "PINNED"); } } : null,
            node.capabilities?.includes("FOLLOW_HEAD") ? { key: "adopt-pinned", icon: menuIcon('tree.reference-mode'), label: "查看并采用新版…",
              onClick: () => { setContextMenu(undefined); onReferenceMode?.(node,"ADOPT_PINNED"); } } : null,
            node.capabilities?.includes("FOLLOW_HEAD") ? { key: "follow-head", icon: menuIcon('tree.reference-mode'), label: menuLabel('tree.reference-mode','follow'),
              onClick: () => { setContextMenu(undefined); onReferenceMode?.(node, "FOLLOW_HEAD"); } } : null,
            node.capabilities?.includes("DETACH") ? { key: "detach", icon: menuIcon('tree.detach'), label: menuLabel('tree.detach'),
              onClick: () => { setContextMenu(undefined); onDetach?.(node); } } : null,
            node.capabilities?.includes("RECONNECT") ? { key: "reconnect", icon: menuIcon('tree.reconnect'), label: node.kind==="SKETCH"?"更换草图支撑…":menuLabel('tree.reconnect'),
              onClick: () => { setContextMenu(undefined); onReconnect?.(node); } } : null,
            node.capabilities?.includes("REFRESH") ? { key: "refresh", icon: menuIcon('tree.refresh'), label: menuLabel('tree.refresh',assemblyNode?'constraint':node.kind==='SPATIAL_ANALYSIS'?'spatial':node.kind==='SPATIAL_ANALYSIS_GROUP'?'spatial-all':'default'),
              disabled: assemblyNode && (!assemblyActionEnabled || Boolean(registry && !registry.state("tree.refresh", {payload:{node}}).enabled)),
              onClick: () => { setContextMenu(undefined); onRefresh?.(node); } } : null,
            assemblyNode && onUpdate && node.capabilities?.includes("REFRESH") ? { key: "update", icon: menuIcon("tree.update"), label: menuLabel("tree.update"),
              disabled: !assemblyActionEnabled || !node.capabilities?.includes("UPDATE") || Boolean(registry && !registry.state("tree.update", {payload:{node}}).enabled),
              onClick: () => { setContextMenu(undefined); onUpdate(node); } } : null,
            visibility ? {key:"visibility",icon:menuIcon("tree.visibility"),label:menuLabel("tree.visibility",visibility.label),
              onClick:()=>{setContextMenu(undefined);onToggleVisibility?.(node,visibility.scope,visibility.mode);}} : null,
            node.kind==="PARAMETER"&&node.parameterAlias ? {key:"copy-alias",icon:menuIcon('tree.copy-alias'),label:menuLabel('tree.copy-alias'),onClick:()=>{
              setContextMenu(undefined);void registry?.execute("tree.copy-alias",{payload:{node}}).catch(error=>feedback(error,"复制参数别名"));
            }} : null,
            node.capabilities?.includes("SUPPRESS") ? { key: "suppress", icon: menuIcon('tree.suppression'),
              label: menuLabel('tree.suppression',node.suppressed?'off':'on'),
              onClick: () => { setContextMenu(undefined); onToggleSuppression?.(node); } } : null,
            { key: "delete", icon: menuIcon('edit.delete'), danger: node.kind!=="CONTEXT_BINDING",
            label: node.kind==="CONTEXT_BINDING"&&deletable.length===1?"恢复零件默认":menuLabel('edit.delete',deletable.length>1?'many':'default',deletable.length), disabled: deletable.length === 0,
            onClick: () => { setContextMenu(undefined); onDelete?.(deletable); } },
            ...(onProperties&&!node.hideProperties?[{type:"divider" as const},{key:"properties",icon:menuIcon("tree.properties"),label:menuLabel("tree.properties"),onClick:()=>{setContextMenu(undefined);onProperties(node)}}]:[])],titleText(node.title),selectedNodes.filter(candidate=>candidate.presentationRole!=="INPUT_REFERENCE").length>1):[];
        return <div key={node.key} className={`specification-tree-virtual-row ${depth > 0 ? "nested" : "root"}`} style={rowStyle}>
          <svg className="specification-tree-connectors" width={depth * 22 + 18} height={TREE_ROW_HEIGHT} aria-hidden="true">
            {entry.continuationLevels.map(level => <path key={level} d={`M${level * 22 + 9} 0v${TREE_ROW_HEIGHT}`} />)}
            {depth > 0 && <path className="specification-tree-elbow" d={`M${(depth - 1) * 22 + 9} 0v11q0 4 4 4h9${entry.lastSibling ? '' : `M${(depth - 1) * 22 + 9} 11v${TREE_ROW_HEIGHT-11}`}`} />}
            {isExpanded && <path d={`M${depth * 22 + 9} 23v${TREE_ROW_HEIGHT-23}`} />}
          </svg>
          <Dropdown trigger={["contextMenu"]} placement="bottomLeft" classNames={{ root: "specification-tree-context-menu" }}
            open={contextMenu?.nodeKey === node.key && items.length>0}
            onOpenChange={(open) => { if (!open) setContextMenu(undefined); }}
            menu={{ expandIcon:<RightOutlined aria-hidden/>,items: items }}>{row}</Dropdown>
        </div>;
      }}/>;
      })}
    </div>
  </nav>{props.repairAction}</div>;
}

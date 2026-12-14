import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Segmented, Spin } from "antd";
import {useEffect,type ComponentProps} from "react";
import {engineeringProblem} from "../../cad/command/operation-feedback";
import { api } from "../../api/client";
import { queryKeys } from "../../app/query-keys";
import { useWorkbenchStore } from "../../state/workbench-store";
import type { HistoryEntry, Selection } from "../../types";
import { inspectorOwnerDocumentId } from "./inspector-object-data";
import { topologyPropertyContext } from "./topology-property-context";
import { History, Properties } from "./workbench-inspector";


type InspectorPanelProps = Omit<ComponentProps<typeof Properties>, "diagnostics" | "topology" | "topologyLoading"> & {
  documentID: string;
  canRestore: boolean;
  onRestore: (entry: HistoryEntry) => void;
};

/** Mounted only while the inspector is open; each tab owns its query lifetime. */
export function WorkbenchInspectorPanel({ documentID, canRestore, onRestore, ...props }: InspectorPanelProps) {
  const tab = useWorkbenchStore((state) => state.inspectorTab);
  const setTab = useWorkbenchStore((state) => state.setInspectorTab);
  useEffect(()=>{if(tab==="query")setTab("properties")},[tab]);
  const ownerID=inspectorOwnerDocumentId(props.view,props.selection);
  const owner=useQuery({queryKey:queryKeys.document(ownerID),queryFn:()=>api.getDocument(ownerID),
    enabled:tab==="properties"&&Boolean(props.selection)&&ownerID!==props.view.document.id,staleTime:30_000});
  const selection = props.selection && ["face", "edge", "vertex"].includes(props.selection.kind)
    ? props.selection as Extract<Exclude<Selection, null>, { kind: "face" | "edge" | "vertex" }> : undefined;
  const context = topologyPropertyContext(selection ?? null, documentID);
  const topology = useQuery({
    queryKey: selection ? queryKeys.topologyProperties(context.documentId, selection.geometryKey ?? "",
      selection.kind, selection.topologyId, selection.versionId) : ["topology-properties", "none"],
    queryFn: ({signal}) => api.getTopologyProperties(context.documentId, selection!.geometryKey!,
      selection!.kind.toUpperCase() as "FACE" | "EDGE" | "VERTEX", selection!.topologyId, context.versionId,signal),
    enabled: tab === "properties" && Boolean(selection?.geometryKey), staleTime: 5 * 60_000,
  });
  const recognition=tab==='properties'&&selection?.kind==='face'&&topology.data?.geometryKey===selection.geometryKey&&topology.data?.localId===selection.topologyId?topology.data:undefined;
  const selectGroup=(ids:number[])=>{
    if(!selection||!recognition)return;
    const {bodyId,rootDocumentId,ownerDocumentId,contextVariantKey,documentId,versionId,occurrencePath,instancePath,geometryKey,instanceId,visualKey,occurrenceRef,snapshotScope,displayStageFeatureId}=selection;
    useWorkbenchStore.getState().setSelections([selection,...ids.map(topologyId=>({
      id:`${geometryKey}:face:${topologyId}`,kind:'face' as const,topologyId,bodyId,rootDocumentId,ownerDocumentId,contextVariantKey,documentId,versionId,occurrencePath,instancePath,geometryKey,instanceId,visualKey,occurrenceRef,snapshotScope,displayStageFeatureId,
    }))]);
  };
  const selected=props.selection;
  const bodyKey=selected&&['body','solid'].includes(selected.kind)?selected.geometryKey??props.view.part?.bodies.find(b=>b.id===selected.bodyId)?.geometryKey:undefined;
  const bodyContext=topologyPropertyContext(selected,documentID);
  const intrinsic=useQuery({
    queryKey:["inspector-intrinsic",bodyContext.documentId,bodyContext.versionId,bodyKey],
    queryFn:({signal})=>api.getTopologyProperties(bodyContext.documentId,bodyKey!,"BODY",0,bodyContext.versionId,signal),
    enabled:tab==='properties'&&!!bodyKey,staleTime:5*60_000,
  });
  return <InspectorTabs documentID={documentID} canRestore={canRestore} onRestore={onRestore}
 propertyError={topology.error??intrinsic.error??owner.error} retry={()=>topology.error?topology.refetch():intrinsic.error?intrinsic.refetch():owner.refetch()}>
      {recognition && (recognition.recognizedKind || recognition.tangentFaces?.length) && <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center',padding:8}}>
        {recognition.recognizedKind && <strong>{{BORE:'圆柱孔段',SHAFT:'圆柱轴段',FILLET_CANDIDATE:'圆角候选'}[recognition.recognizedKind]}</strong>}
        {recognition.coaxialFaces?.length && <Button size="small" onClick={()=>selectGroup(recognition.coaxialFaces!)}>选择同轴{recognition.recognizedKind==='BORE'?'孔段':'轴段'}（{recognition.coaxialFaces.length+1}）</Button>}
        {recognition.tangentFaces?.length && <Button size="small" onClick={()=>selectGroup(recognition.tangentFaces!)}>选择相切面（{recognition.tangentFaces.length+1}）</Button>}
      </div>}
        <Properties {...props} ownerView={owner.data}  topology={topology.data} topologyLoading={topology.isFetching} intrinsic={intrinsic.data} intrinsicLoading={intrinsic.isFetching}
          readErrors={{owner:owner.error?.message,
            topology:selection&&!selection.geometryKey ? "当前对象没有可查询的几何制品" : topology.error?.message}} />
 </InspectorTabs>;
}
export function InspectorTabs({documentID,canRestore,onRestore,propertyError,retry,children}:Pick<InspectorPanelProps,"documentID"|"canRestore"|"onRestore">&{propertyError?:unknown;retry?:()=>void;children:React.ReactNode}){
 const tab=useWorkbenchStore(state=>state.inspectorTab);
 const setTab=useWorkbenchStore(state=>state.setInspectorTab);
  const history = useQuery({ queryKey: queryKeys.history(documentID), queryFn: () => api.getHistory(documentID),
    enabled: tab === "history", staleTime: 10_000 });
  const error = tab === "query" ? undefined : tab === "history" ? history.error : propertyError;
  return <>
    <Segmented block aria-label="检查器内容" value={tab==="query"?"properties":tab} onChange={(value) => setTab(value as "properties" | "history")}
      options={[{ label: "属性", value: "properties" }, { label: "历史", value: "history" }]} />
    <div className="inspector-overlay-content">
      {!!error && <Alert type="error" showIcon title="无法读取信息" description={engineeringProblem(error)} action={<Button size="small" onClick={()=>void (tab==="history"?history.refetch():retry?.())}>重试</Button>}/>}
      {tab === "history" ? history.isPending ? <Spin size="small" />
        : <History entries={history.data ?? []} onRestore={onRestore} canRestore={canRestore} />
        : children}
    </div>
  </>;
}

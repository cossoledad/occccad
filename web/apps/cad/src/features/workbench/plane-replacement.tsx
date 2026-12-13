import {Alert,Checkbox,Select} from "antd";
import {useRef,useState} from "react";
import {CommandDialog} from "../../cad/overlay/floating-panel";
import {CommandField,CommandStatus} from "../../cad/overlay/command-form";
import {engineeringProblem} from "../../cad/command/operation-feedback";
import {randomUUID} from "../../utils/random-uuid";
import type {Artifact,DocumentView,Feature} from "../../types";
import {useFeaturePreview} from "./use-feature-preview";

function uses(f:Feature,id:string){
 const roles:string[]=[];
 if(f.sketch?.support.type==="DATUM_PLANE"&&f.sketch.support.datumPlaneId===id)roles.push("草图支撑");
 if(f.terminationPlaneId===id)roles.push("终止面");
 if(f.oppositePlaneId===id)roles.push("第二端");
 if(f.neutralPlaneId===id)roles.push("中性面");
 if(f.pattern?.mirrorPlaneId===id||f.sketch?.patterns?.some(p=>p.mirrorPlaneId===id))roles.push("镜像面");
 if(f.geometry?.inputs?.some(v=>v.planeId===id)||f.geometry?.curve?.framePlaneId===id)roles.push("几何支撑");
 return roles.join("、");
}

export type ReplacementActions={
 onPreview:(artifact?:Artifact,operation?:Feature["operation"],siblings?:Artifact[])=>void;
 onApply:(input:Record<string,unknown>)=>Promise<DocumentView>;
};
export function PlaneReplacementDialog({view,source,onClose,actions}:{view:DocumentView;source?:string;onClose:()=>void;actions:ReplacementActions}){
 const planes=view.part!.datumPlanes.filter(p=>!p.evaluationStatus).map(p=>({value:p.id,label:p.name}));
 const [from,setFrom]=useState(planes.find(p=>p.value===source)?.value??planes[0]?.value);
 const [to,setTo]=useState<string>();
 const [selected,setSelected]=useState<string[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string>();
 const version=useRef(view.document.versionId).current,requestId=useRef(randomUUID()).current;
 const current=version===view.document.versionId;
 const users=view.part!.features.filter(f=>from&&uses(f,from));
 const input=current&&to&&from&&selected.length?{type:"REPLACE_PLANE_REFERENCES",versionId:version,requestId,planeReplacement:{from,to,featureIds:selected}}:undefined;
 const preview=useFeaturePreview(view.document.id,version,input,undefined,actions.onPreview);
 const commit=async()=>{
  if(!input||!preview.previewId||busy)return;
  setBusy(true);
  try{await actions.onApply({...input,previewId:preview.previewId});onClose()}
  catch(cause){setError(engineeringProblem(cause));setBusy(false)}
 };
 const results=[preview.result?.artifact,...preview.result?.outputArtifacts??[]].flatMap(a=>a?.bodyId?view.part!.bodies.filter(b=>b.id===a.bodyId).map(b=>b.name):[]);
 return <CommandDialog id="replace-plane-references" title="批量替换基准面" open size="M" onClose={onClose} onConfirm={commit}
  confirmLoading={busy} confirmDisabled={!current||busy||!preview.previewId}
  commandStatus={<CommandStatus pending={preview.pending} error={error??preview.error} onRetry={preview.retry}/>}>
  <fieldset disabled={busy||!current} className="feature-input-fields">
   <CommandField label="原基准面" width="expression"><Select aria-label="原基准面" value={from} options={planes} onChange={v=>{setFrom(v);setSelected([]);setTo(undefined);setError(undefined)}}/></CommandField>
   <CommandField label="替换为" width="expression"><Select aria-label="替换为" placeholder="选择同向基准面" value={to} options={planes.filter(p=>p.value!==from)} onChange={v=>{setTo(v);setError(undefined)}}/></CommandField>
   <strong>使用者 · 已选 {selected.length} / {users.length}</strong>
   {users.length?<Checkbox.Group style={{display:"grid",gap:6}} value={selected} onChange={v=>{setSelected(v.map(String));setError(undefined)}}
    options={users.map(f=>({label:f.name+" · "+uses(f,from!),value:f.id,disabled:!!f.suppressed||!!f.evaluationStatus}))}/>:<small>没有使用此面的可替换特征</small>}
   <small>仅替换勾选特征中的同源基准面。草图保留局部尺寸和方向，随新支撑移动。</small>
   {preview.previewId&&<div role="status">已验证 {selected.length} 个使用者{results.length?" · 更新 "+results.join("、"):""}</div>}
   {!current&&<Alert type="warning" title="零件版本已变化，请重新打开"/>}
  </fieldset>
 </CommandDialog>;
}

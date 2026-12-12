import {commandForView,viewContextKey} from "../../api/context-edit-scope";
import {recordDeveloperEvidence} from "../../cad/command/developer-evidence";
import {engineeringProblem} from "../../cad/command/operation-feedback";
import {Alert,InputNumber,Select,Space} from "antd";
import {useEffect,useRef,useState} from "react";
import {api} from "../../api/client";
import type {Artifact,DocumentView,Feature,SelectionItem} from "../../types";
import type {FeatureSelectionSession} from "../../cad/interaction/feature-selection";
import type {DatumPreview} from "../../cad/rendering/datum-reference";
import {CommandStatus} from "../../cad/overlay/command-form";
import {CommandDialog} from "../../cad/overlay/floating-panel";
import {FeaturePickField} from "./feature-pick-field";
import {useFeaturePreview} from "./use-feature-preview";
import {randomUUID} from "../../utils/random-uuid";
import type {FeatureInsertionContext} from "./historical-creation";

export function SketchSupportEditor({view,feature,insertion,creation,occurrencePath,occurrenceContext,onSelectionSession,onInputs,onPreview,onFrame,onApply,onClose}:{
 view:DocumentView;feature:Feature;occurrencePath?:string;occurrenceContext?:Pick<SelectionItem,"instancePath"|"contextVariantKey"|"rootDocumentId">;
 insertion?:FeatureInsertionContext;
 creation?:boolean;
 onSelectionSession:(s?:FeatureSelectionSession)=>void;onInputs:(a?:Artifact[])=>void;
 onPreview:(a?:Artifact)=>void;onFrame:(frame?:DatumPreview)=>void;onApply:(input:Record<string,unknown>)=>Promise<unknown>;onClose:()=>void;
}){
 const [placement,setPlacement]=useState({mode:'FOLLOW',x:0,y:0,rotation:0});
 const creating=!!insertion||!!creation;
 const [chosen,setChosen]=useState<SelectionItem>(),[inputs,setInputs]=useState<Artifact[]>([]),[error,setError]=useState<string>(),[busy,setBusy]=useState(false);
 const [planes,setPlanes]=useState<string[]>(),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 const [picking,setPicking]=useState(true);
 const cancelPick=()=>{if(!picking)return false;setPicking(false);return true};
 const frozen=useRef(commandForView(view,{})),scopeKey=useRef(viewContextKey(view));
 const revision=useRef(view.document.versionId),intent=useRef(insertion?.intentId??randomUUID());
 const current=revision.current===view.document.versionId&&scopeKey.current===viewContextKey(view);
 const callbacks=useRef({onSelectionSession,onInputs,onFrame});callbacks.current={onSelectionSession,onInputs,onFrame};
 useEffect(()=>{
  const controller=new AbortController();let alive=true;
  // An unavailable independent Body must not hide other legal input stages.
  setLoading(true);setError(undefined);
  if(creation&&!insertion){
   const artifacts=view.part!.bodies.flatMap(body=>{const a=body.geometryKey&&view.artifacts?.[body.geometryKey];return a?[{...a,bodyId:body.id}]:[]});
   setInputs(artifacts);callbacks.current.onInputs(artifacts);setPlanes(view.part!.datumPlanes.map(p=>p.id));setLoading(false);
   return()=>{alive=false;controller.abort();callbacks.current.onInputs();callbacks.current.onSelectionSession();callbacks.current.onFrame();};
  }
  void Promise.allSettled(view.part!.bodies.filter(body=>!insertion||body.id===insertion.bodyId).map(body=>api.getFeatureInput(view.document.id,{...frozen.current,versionId:revision.current,featureId:creating?undefined:feature.id,afterFeatureId:insertion?.afterFeatureId,bodyId:body.id},controller.signal))).then(results=>{
   if(!alive)return;const artifacts:Artifact[]=[];
   results.forEach(r=>{if(r.status==="fulfilled"){artifacts.push(...(r.value.artifacts??[]));if(r.value.referenceGeometry)setPlanes(r.value.referenceGeometry.datumPlanes.map(p=>p.id));}else {recordDeveloperEvidence("草图支撑",r.reason);if(insertion)setError(engineeringProblem(r.reason));}});
   setInputs(artifacts);callbacks.current.onInputs(artifacts);
   setLoading(false);
  });
  return()=>{alive=false;controller.abort();callbacks.current.onInputs();callbacks.current.onSelectionSession();callbacks.current.onFrame();};
 },[attempt]);
 const accepted=(s:SelectionItem)=>{
  if(insertion&&(loading||!planes))return false;
  if((s.ownerDocumentId??s.documentId)!==view.document.id||(s.occurrencePath??"")!==(occurrencePath??"")||s.versionId&&s.versionId!==revision.current)return false;
  if(s.kind==="plane")return !!view.part?.datumPlanes.some(p=>p.id===(s.datumPlane?.id??s.entityId??s.id)&&(!planes||planes.includes(p.id)));
  return s.kind==="face"&&inputs.some(a=>a.geometryKey===s.geometryKey&&a.bodyId===s.bodyId);
 };
 const pickRef=useRef((s:SelectionItem)=>{});pickRef.current=s=>{if(current&&!busy&&accepted(s)){setChosen(s);setPicking(false);setError(undefined)}};
 useEffect(()=>{callbacks.current.onSelectionSession(picking?{...occurrenceContext,role:"plane",documentId:view.document.id,versionId:revision.current,occurrencePath,selections:chosen?[{...occurrenceContext,...chosen}]:[],accept:accepted,onPick:s=>pickRef.current(s)}:undefined);},[JSON.stringify(chosen),JSON.stringify(inputs.map(a=>[a.bodyId,a.geometryKey])),current,busy,picking,loading,planes]);
 let input:Record<string,unknown>|undefined;
 if(chosen&&current&&!loading&&!error&&(!insertion||inputs.length))input={...frozen.current,type:creating?"CREATE_SKETCH":"REASSIGN_SKETCH_SUPPORT",requestId:intent.current,versionId:revision.current,sketchId:creating?undefined:feature.id,sketchPlacement:creating?undefined:placement,...(chosen.kind==="plane"?{datumPlaneId:chosen.datumPlane?.id??chosen.entityId??chosen.id}:{targetKind:"FACE",bodyId:chosen.bodyId,geometryKey:chosen.geometryKey,topologyId:"topologyId"in chosen?chosen.topologyId:undefined}),...(creating?{bodyId:feature.bodyId}:{}),...(insertion?{afterFeatureId:insertion.afterFeatureId,bodyId:insertion.bodyId,geometryKey:inputs[0]?.geometryKey}:{})};
 const preview=useFeaturePreview(view.document.id,revision.current,input,undefined,onPreview);
 const plane=preview.referenceGeometry?.datumPlanes.find(p=>p.id==="sketch-support-preview");
 useEffect(()=>{callbacks.current.onFrame(plane?{plane,showFrame:true}:undefined)},[JSON.stringify(plane)]);
 const commit=async()=>{if(!input||!preview.ready||busy)return;setBusy(true);try{await onApply({...input,previewId:(await preview.ensure()).previewId});onClose()}catch(e){setError(engineeringProblem(e));setBusy(false)}};
 return <CommandDialog setPreviewField={preview.setPreviewField} id="sketch-support-editor" open title={creating?"创建草图":"更换草图支撑"} size="S" onClose={onClose} onCancelPick={cancelPick} commandStatus={<CommandStatus pending={preview.pending||loading} error={error??preview.error} onRetry={error?()=>setAttempt(n=>n+1):preview.retry}/>} onConfirm={commit} confirmLoading={busy} confirmDisabled={!current||!input||!preview.ready||busy}>
  <fieldset disabled={busy} className="feature-input-fields">
   {insertion?<p>{insertion.label} 之后</p>:creating?<p>选择输入草图的支撑，结束草图后返回特征定义。</p>:<><Select aria-label="草图定位" value={placement.mode} onChange={mode=>setPlacement({...placement,mode})} options={[{value:'FOLLOW',label:'随新支撑移动'},{value:'PRESERVE',label:'保持空间位置（共面同向）'},{value:'LOCAL',label:'指定局部坐标系'}]}/>
    {placement.mode==='LOCAL'&&<Space wrap>{(['x','y','rotation'] as const).map(k=><label key={k}>{k==='rotation'?'转角 °':k.toUpperCase()+' mm'} <InputNumber size="small" aria-label={'局部 '+k} value={placement[k]} onChange={v=>setPlacement({...placement,[k]:v??0})}/></label>)}</Space>}
    <small>保留草图尺寸和关系。关联投影和下游特征将重新计算。</small></>}
   {feature.sketch?.support.status==="FAILED_SUPPORT"&&<Alert type="warning" title="原草图支撑已失效" description="请在视图区选择新的支撑面。"/>}
   <FeaturePickField label={creating?"支撑":"新支撑"} value={chosen?.kind==="plane"?view.part?.datumPlanes.find(p=>p.id===(chosen.datumPlane?.id??chosen.entityId??chosen.id))?.name??"已选基准面":chosen?"已选上游实体平面":"选择基准面或上游平面"} selected={!!chosen} selections={chosen?[chosen]:[]} active={picking} onActivate={()=>setPicking(true)} onClear={chosen?()=>setChosen(undefined):undefined}/>
   {!current&&<Alert type="warning" title="模型版本已改变，请关闭并重新进入"/>}

  </fieldset>
 </CommandDialog>;
}

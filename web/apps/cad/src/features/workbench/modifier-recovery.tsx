import {useQuery} from '@tanstack/react-query';
import {Button} from 'antd';
import {RealtimeError} from "../../api/realtime-client";
import {ApiError} from '../../api';
import {api} from '../../api/client';
import {contextCommand} from '../../api/context-edit-scope';
import {CommandField,useCommandForm} from '../../cad/overlay/command-form';
import type {DocumentView,Feature,SelectionItem} from '../../types';
import {randomUUID} from '../../utils/random-uuid';
import {parseParameterSource} from './parameter-editor';

const labels:Record<string,string>={FILLET:"半径",CHAMFER:"距离",SHELL:"壁厚",DRAFT:"拔模角"};
const rejected=(error:unknown)=>(error instanceof RealtimeError&&!error.retryable&&["FEATURE_FAILED","VALIDATION_ERROR","VALIDATION_FAILED","INVALID_ARGUMENT"].includes(error.code))||(error instanceof ApiError&&!error.retryable&&[400,422].includes(error.status));
export function ModifierRecovery({view,command,failure,text,unit,adopt}:{
 view:DocumentView;command:Record<string,unknown>;failure:unknown;text:string;unit:string;adopt:(value:string)=>void
}){
 const feature=command.feature as Feature;
 const angle=feature.type==="DRAFT",slot=angle?"angle":"length";
 const label=labels[feature.type],value=feature[slot];
 const scale=angle?1:({mm:1,cm:10,m:1000,in:25.4} as Record<string,number>)[unit];
 // An explicit trial never shares an interaction with the visible preview.
 // Each candidate is evaluated with the same selections, history and context.
 const trial=useQuery({
  queryKey:["modifier-recovery",view.document.id,view.document.versionId,command,unit,text],
  enabled:false,retry:false,gcTime:0,
  queryFn:async({signal})=>{
   if(!value||!scale)return null;
   const interactionId="modifier-recovery/"+randomUUID();
   for(const divisor of [2,4,10,100,1000]){
    const proposed=Number((value/(divisor*scale)).toPrecision(8));
    if(signal.aborted||proposed<=0)return null;
    try{
     const preview=await api.previewCommand(view.document.id,contextCommand(view.document.id,{
      ...command,requestId:randomUUID(),interactionId,feature:{...feature,[slot]:proposed*scale}
     }),signal);
     if(signal.aborted||preview.baseVersionId!==view.document.versionId||!preview.previewId||!preview.artifact)return null;
     if(!preview.repairRequired?.length)return String(proposed);
    }catch(error){
     if(signal.aborted||!rejected(error))throw error;
    }
   }
   return null;
  }
 });
 if(!rejected(failure)||!label||!value||!scale||parseParameterSource(text,angle?"deg":unit).kind!=="LITERAL")return null;
 return <CommandField label="调整建议" width="content">
   {trial.data?<Button size="small" onClick={()=>adopt(trial.data!)}>采用已试算的{label} {trial.data} {angle?"°":unit}</Button>:
    <Button size="small" loading={trial.isFetching} onClick={()=>void trial.refetch()}>试算较小{label}</Button>}
   {trial.isError?<small role="alert">试算中断，未修改参数</small>:trial.data===null&&<small>未找到可用值，请检查所选几何与其他参数</small>}
 </CommandField>
}

type TrialMember={id:string;visual?:SelectionItem};

// Only offer exclusion after the remaining set has rebuilt successfully.
// A failed singleton is evidence about that trial, not proof of the cause.
export function ModifierIsolation({view,command,failure,members,exclude}:{
 view:DocumentView;command:Record<string,unknown>;failure:unknown;
 members:TrialMember[];exclude:(ids:Set<string>)=>void;
}){
 const form=useCommandForm();
 const feature=command.feature as Feature;
 const inputs=feature.selections??[];
 const edge=feature.type==="FILLET"||feature.type==="CHAMFER";
 const noun=edge?"边":"面";
 const active=rejected(failure)&&labels[feature.type]&&!feature.edgeScope&&!feature.filletMode&&!feature.chamferMode
   &&inputs.length>1&&inputs.length===members.length;
 const trial=useQuery({
  queryKey:["isolate-modifier",view.document.id,view.document.versionId,command,members.map(m=>m.id)],
  enabled:false,retry:false,gcTime:0,
  queryFn:async({signal})=>{
   const interactionId="isolate-modifier/"+randomUUID();
   const verify=async(selections:typeof inputs)=>{
    signal.throwIfAborted();
    try{
     const result=await api.previewCommand(view.document.id,contextCommand(view.document.id,{
      ...command,requestId:randomUUID(),interactionId,feature:{...feature,selections}
     }),signal);
     signal.throwIfAborted();
     if(result.baseVersionId!==view.document.versionId||!result.previewId||!result.artifact)
       throw new Error("试算已过期");
     return !result.repairRequired?.length;
    }catch(error){
     if(signal.aborted||!rejected(error))throw error;
     return false;
    }
   };
   const failed:number[]=[];
   const removable:number[][]=[];
   // Keep openings with a locally thickened wall. Conversely an opening can
   // be tested on its own with the default wall thickness.
   const openings=inputs.filter(s=>s.localValue===undefined);
   const count=Math.min(24,inputs.length);
   for(let i=0;i<count;i++){
    const s=inputs[i];
    const single=feature.type==="SHELL"&&s.localValue!==undefined?[...openings,s]:[s];
    if(!await verify(single))failed.push(i);
   }
   const remaining=(omitted:number[])=>inputs.filter((_,index)=>!omitted.includes(index));
   if(failed.length&&failed.length<inputs.length&&await verify(remaining(failed)))removable.push(failed);
   if(!removable.length&&failed.length<inputs.length){
    // If all singletons work, a contact between members may still fail.
    const candidates=failed.length?failed:Array.from({length:count},(_,i)=>i);
    for(const index of candidates){
     if(await verify(remaining([index])))removable.push([index]);
     if(removable.length>=3)break;
    }
   }
   return {failed,removable,count};
  }
 });
 if(!active)return null;
 const result=trial.data;
 const locate=(i:number)=>{
  const visual=members[i].visual;
  if(visual){form.cancelPick?.();form.select?.([visual]);form.locate?.([visual]);}
 };
 return <CommandField label="排查选择" width="content">
  {!result&&<Button size="small" loading={trial.isFetching} onClick={()=>void trial.refetch()}>逐项试算{noun}集</Button>}
  {trial.isError&&<small role="alert">试算中断，原选择已保留</small>}
  {result&&<div>
   <small>已检查 {result.count}/{inputs.length} 项，{result.failed.length?"以下单项试算未通过":"单项均可用，请检查组合处"}。</small>
   <div>{result.failed.map(i=><Button key={i} size="small" disabled={!members[i].visual}
     onClick={()=>locate(i)}>定位{noun} {i+1}</Button>)}</div>
   {result.removable.map(group=><Button key={group.join()} size="small"
     onClick={()=>exclude(new Set(group.map(i=>members[i].id)))}>
      排除{noun} {group.map(i=>i+1).join("、")} 并重新预览
   </Button>)}
  </div>}
 </CommandField>;
}

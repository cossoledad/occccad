import {useQuery} from '@tanstack/react-query';
import {Button} from 'antd';
import {RealtimeError} from "../../api/realtime-client";
import {ApiError} from '../../api';
import {api} from '../../api/client';
import {contextCommand} from '../../api/context-edit-scope';
import {CommandField} from '../../cad/overlay/command-form';
import type {DocumentView,Feature} from '../../types';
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

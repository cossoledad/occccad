import {useEffect,useRef,useState} from 'react';
import type {CommandPreview,Feature,SketchOperation,SketchProfileAnalysis} from '../../types';
import {engineeringProblem} from '../../cad/command/operation-failure';
import type {SketchInspection} from '../../cad/sketch/sketch-diagnostics';
import {randomUUID} from '../../utils/random-uuid';

export type SketchProposal={label:string;operations:SketchOperation[]};
export type SketchRepairPort={
 scope:string;
 analysis?:SketchProfileAnalysis;
 dependents:Feature[];
 selected:string[];
 inspect:(inspection?:SketchInspection)=>void;
 showFeature:(feature:Feature)=>void;
 preview:(operations:SketchOperation[],signal:AbortSignal)=>Promise<CommandPreview>;
 apply:(operations:SketchOperation[],previewId:string,requestId:string)=>Promise<unknown>;
 reconnect:(id:string,queue?:string[])=>void;
 reselect:(feature:Feature)=>void;
};
export type SketchReviewProps={
 feature:Feature;port:SketchRepairPort;revision:string;canEdit:boolean;
 locate:(ids:string[],constraints:string[],revision:string)=>void;
};

// Both panels remount on revision or occurrence changes. Keep the operations
// and idempotency key of the visible preview together, including on retry.
export function useSketchProposal({feature,revision,canEdit,port}:SketchReviewProps){
 const [candidate,setCandidate]=useState<{repair:SketchProposal;preview:CommandPreview;request:string}>();
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[pending,setPending]=useState(false);
 const current=useRef<AbortController|undefined>(undefined);
 const inspect=useRef(port.inspect);
 inspect.current=port.inspect;
 useEffect(()=>()=>{current.current?.abort();inspect.current()},[]);
 function reset(){current.current?.abort();setCandidate(undefined);setPending(false);setError('')}
 async function preview(repair:SketchProposal){
  if(busy||!canEdit||!repair.operations.length)return;
  reset();
  const request=new AbortController();
  current.current=request;
  setPending(true);
  try{
   const preview=await port.preview(repair.operations,request.signal);
   if(request.signal.aborted)return;
   if(preview.baseVersionId!==revision||!preview.previewId||!preview.sketchCandidates?.some(c=>c.featureId===feature.id))
    throw new Error('草图已变化，请重新预览');
   setCandidate({repair,preview,request:randomUUID()});
  }catch(e){if(!request.signal.aborted)setError(engineeringProblem(e))}
  finally{if(!request.signal.aborted)setPending(false)}
 }
 async function apply(){
  if(!candidate?.preview.previewId||busy||!canEdit)return;
  setBusy(true);
  try{await port.apply(candidate.repair.operations,candidate.preview.previewId,candidate.request);reset()}
  catch(e){setError(engineeringProblem(e))}finally{setBusy(false)}
 }
 const solved=candidate?.preview.sketchCandidates?.find(c=>c.featureId===feature.id);
 return {candidate,solved,error,busy,pending,reset,preview,apply,inspect};
}

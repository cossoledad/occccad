import {commandForView,viewContextKey} from "../../api/context-edit-scope";
import {acceptsGeometryReference,bindGeometryReference,bindGeometricInput} from './geometric-input-selection';
import {geometryInputSelections,geometryInputName} from './geometric-feature-model';
import {useFeatureDialogFeedback} from './use-feature-dialog-feedback';
import {boundContextParameter,ContextInputSource} from './context-input-source';
import {CommandInputError} from "../../cad/command/operation-failure";
import {CommandField,CommandStatus,fieldErrorText} from "../../cad/overlay/command-form";

import type { FeaturePickRole } from "../../cad/interaction/feature-selection";
import { Button, Input, Select, Segmented,Switch } from "antd";
import { useEffect, useRef, useState } from "react";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import type { Artifact, Feature, PatternDefinition, SelectionItem } from "../../types";
import type { SolidFeatureEditor } from "./solid-feature-editor";
import { FeaturePickField } from "./feature-pick-field";
import { patternRangeEnds, patternSourceCandidates, selectedSketch, selectedAxis, sketchPick } from "./feature-picking";
import { parameterSourceText, parseParameterSource } from "./parameter-editor";
import {ParameterReferenceInput} from './parameter-reference-input';
import { useFeaturePreview } from "./use-feature-preview";
import { parseSkippedSlots,pickedPatternCenter } from "./pattern-selection";
import { api } from "../../api/client";
import {objectName,selectionName} from "../../cad/presentation/engineering-text";
import {patternAxisPick,patternReferencePick,patternReferenceName} from "./pattern-selection";
import { randomUUID } from "../../utils/random-uuid";

export function PatternFeatureEditor({ view, feature, digest, insertion, unit, occurrencePath, occurrenceContext, onClose, onApply, onPreview, onSelectionSession, onInputArtifact }: Parameters<typeof SolidFeatureEditor>[0]) {
  const internal=feature.type==="SKETCH";
  const frozen=useRef(commandForView(view,{})),scope=useRef(viewContextKey(view));
  const features=view.part!.features;
  const upstream=features.slice(0,feature.id?features.findIndex(f=>f.id===feature.id):insertion?features.findIndex(f=>f.id===insertion.afterFeatureId)+1:undefined);
  const stage={...frozen.current,versionId:view.document.versionId,featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId};
  const sourceSketch=view.part?.features.find(f=>f.id===feature.profile)?.sketch;
  const existingPattern=sourceSketch?.patterns?.find(p=>p.id===feature.pattern?.id);
  const [entityIds,setEntityIds]=useState<string[]>(existingPattern?.entityIds??[]);
  const [editingPattern,setEditingPattern]=useState<string|undefined>(existingPattern?.id);
  const [draft,setDraft]=useState<Feature>(feature);
  const [role,setRoleState]=useState<FeaturePickRole|undefined>(internal?"geometry":feature.type==="SKETCH_PATTERN"?"profile":"body");
  const boundSlot=(slot:string)=>boundContextParameter(view,view.part?.parameters?.find(p=>p.ownerFeatureId===feature.id&&p.propertySlot===`pattern:${slot}`)?.parameterId);
  const [inputArtifacts,setInputArtifacts]=useState<Artifact[]>();
  const [replacingSeed,setReplacingSeed]=useState<string>();
  const [pickGeneration,setPickGeneration]=useState(0);
  const setRole=(next:FeaturePickRole|undefined)=>{if(next!=="body")setReplacingSeed(undefined);planeGeneration.current++;setBinding(0);setRoleState(next);setPickGeneration(value=>value+1);};
  const activatePick=(next:FeaturePickRole)=>{setLayoutPick(undefined);setRole(next)};
  const activateLayout=(field:'second'|'path'|'station',slot?:number)=>{setReplaceStation(slot);setLayoutPick(field);setRole(field==='second'?'axis':field==='path'?'edge':'point')};
  const cancelPick=()=>{if(!role)return false;setReplacingSeed(undefined);setRole(undefined);return true};
  const [error,setError]=useState<unknown>(undefined),[busy,setBusy]=useState(false);
  const intent=useRef(randomUUID()),base=useRef(view.document.versionId);
  const pattern=draft.pattern!;
 const [replaceStation,setReplaceStation]=useState<number>();
 const [layoutPick,setLayoutPick]=useState<'second'|'path'|'station'>();
 const layout=['GRID','PATH','REFERENCE','FOLLOW'].includes(pattern.kind);
 const mirror=pattern.kind==="MIRROR";
 const caps=view.replicationSources??{};
 const [planeVisual,setPlaneVisual]=useState<SelectionItem|undefined>(()=>{
   const plane=view.part?.datumPlanes.find(p=>p.id===pattern.mirrorPlaneId);
   return plane?{...occurrenceContext,kind:"plane",id:plane.id,entityId:plane.id,plane:plane.plane,datumPlane:plane,documentId:view.document.id,versionId:base.current,occurrencePath}:undefined;
 });
 const [binding,setBinding]=useState(0);const planeGeneration=useRef(0),alive=useRef(true),currentRevision=useRef(view.document.versionId);currentRevision.current=view.document.versionId;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;planeGeneration.current++;};},[]);

  const update=(patch:Partial<NonNullable<Feature["pattern"]>>)=>setDraft(f=>({...f,pattern:{...f.pattern!,...patch}}));
  const initial=(slot:string,value:number)=>{
    const parameter=view.part?.parameters?.find(p=>p.ownerFeatureId===(internal?feature.profile:feature.id)&&p.propertySlot===(internal?`pattern:${existingPattern?.id}:${slot}`:`pattern:${slot}`));
    return parameter?parameterSourceText(parameter,(slot==="count"||slot==="secondCount")?"1":(slot==="spacing"||slot==="secondSpacing")?unit:"deg",true):String(value);
  };
  const [text,setText]=useState({count:initial("count",pattern.count),spacing:initial("spacing",pattern.spacing??10),secondCount:initial("secondCount",pattern.secondCount??2),secondSpacing:initial("secondSpacing",pattern.secondSpacing??10),angle:initial("angle",pattern.angle??90),phase:initial("phase",pattern.phase??0)});
  const original=useRef({...text});
  const [skipped,setSkipped]=useState((pattern.skippedSlots??[]).join(","));
  type Seed=NonNullable<Feature["pattern"]>["additionalSources"] extends Array<infer T>|undefined?T:never;
  const seeds:Seed[]=pattern.source.featureId?[{source:pattern.source,sourceKind:pattern.sourceKind as Seed['sourceKind'],startFeatureId:pattern.startFeatureId},...(pattern.additionalSources??[])]:[];
  const sourceLabels = {
    GENERATOR_TOOL: "复用生成工具",
    FEATURE_REEXECUTION: "成员位置重执行",
    FEATURE_DELTA: "复制净材料范围",
    BODY_STAGE: "复制完整实体阶段",
    SKETCH_FRAME: "复制草图框架",
  };
  const seedName=(s:Seed)=>{const start=s.startFeatureId??(s.sourceKind==='AUTO'?caps[s.source.featureId]?.startFeatureId:undefined);return start?`${objectName(view,start)} → ${objectName(view,s.source.featureId)}`:objectName(view,s.source.featureId)};
  const setSeeds=(items:Seed[])=>setDraft(f=>{const first=items[0],source=upstream.find(s=>s.id===first?.source.featureId),operation=first?.sourceKind==='BODY_STAGE'?'ADD':caps[first?.source.featureId??'']?.operation??f.operation;
    return {...f,type:source?.sketch?'SKETCH_PATTERN':'SOLID_PATTERN',bodyId:feature.id?f.bodyId:source?.bodyId??f.bodyId,operation,pattern:{...f.pattern!,...(source?.sketch?{axisReference:undefined,centerGeometry:undefined}:{}),source:first?.source??{bodyId:f.bodyId??'',featureId:''},sourceKind:first?.sourceKind??'AUTO',startFeatureId:first?.startFeatureId,additionalSources:items.slice(1),resultMode:operation==='REMOVE'?'COMBINE':f.pattern!.resultMode}};
  });
  const selectSource=(value:string)=>{
    const body=value.startsWith('body:'),id=body?value.slice(5):value,source=upstream.find(f=>f.id===id);if(!source?.bodyId)return;
    const capability=caps[id];if(!body&&!capability?.sourceKind)return;
    const retained=replacingSeed?seeds.filter(s=>s.source.featureId!==replacingSeed):seeds;
    const existing=retained.find(s=>s.source.featureId===id);
    if(existing){if(replacingSeed){setError("此种子已在列表中");return;}setSeeds(seeds.filter(s=>s!==existing));setError(undefined);return;}
    if(insertion&&(source.bodyId!==insertion.bodyId||source.sketch))return;
    if(retained.length&&(source.bodyId!==retained[0].source.bodyId||(body?'ADD':capability.operation??'ADD')!==(draft.operation??'ADD'))){setError('种子必须属于同一实体，并具有一致的添加或切除语义');return;}
    if(source.sketch&&layout)return;
    if(retained.length&&(source.sketch||draft.type==='SKETCH_PATTERN')){setError('空间草图阵列一次选择一个草图；可在草图内阵列多项几何');return;}
    if(retained.length>=32){setError('最多选择 32 个种子');return;}
    const next=[...retained,{source:{bodyId:source.bodyId,featureId:id},sourceKind:body?'BODY_STAGE' as const:'AUTO' as const}];
    next.sort((a,b)=>upstream.findIndex(f=>f.id===a.source.featureId)-upstream.findIndex(f=>f.id===b.source.featureId));
    setSeeds(next);setError(undefined);if(replacingSeed){setReplacingSeed(undefined);setRole(undefined);}
  };
  const pick=(selection:SelectionItem)=>{
    if(!role||(selection.ownerDocumentId??selection.documentId)!==view.document.id||(selection.occurrencePath??"")!==(occurrencePath??"")||selection.versionId&&selection.versionId!==base.current||busy||base.current!==view.document.versionId)return;
    if(layoutPick && draft.type==="SOLID_PATTERN"){
      const field=layoutPick;const generation=++planeGeneration.current;setBinding(1);
      const input=field==='path'?bindGeometricInput(view,selection,base.current,upstream):bindGeometryReference(view,selection,base.current,field==='station'?'point':'axis',upstream);
      void input.then(value=>{
        if(!alive.current||generation!==planeGeneration.current||currentRevision.current!==base.current)return;
        if(field==='station'){
          const points=pattern.referencePoints??[],slot=replaceStation??(points.length?(pattern.nextReferenceSlot??1):0);
          if(points.some(p=>p.slot!==slot&&JSON.stringify(p.point)===JSON.stringify(value)))throw new CommandInputError("此点已在列表中");
          const next=replaceStation===undefined?[...points,{slot,point:value}]:points.map(p=>p.slot===slot?{slot,point:value}:p);
          update({referencePoints:next,nextReferenceSlot:Math.max(slot+1,pattern.nextReferenceSlot??0),count:next.length});
          if(replaceStation!==undefined){setReplaceStation(undefined);setRole(undefined)}
        }else update(field==='second'?{secondAxis:value}:{path:value});
        setError(undefined);if(field!=='station')activatePick('body');
      }).catch(e=>{if(alive.current&&generation===planeGeneration.current)setError(e)}).finally(()=>{if(alive.current&&generation===planeGeneration.current)setBinding(0)});
      return;
    }
    if(role==="plane" && mirror) {
      if(selection.kind==="plane") {
        planeGeneration.current++; const plane=view.part?.datumPlanes.find(p=>p.id===(selection.entityId??selection.id));
        if(plane){update({mirrorPlaneId:plane.id,mirrorPlane:undefined});setPlaneVisual(selection);setError(undefined);setRole(undefined);}return;
      }
      if(selection.kind!=="face"||!selection.geometryKey)return;
      const generation=++planeGeneration.current;setBinding(n=>n+1);
      void (async()=>{
        const definition=feature.id||insertion
          ? (await api.getFeatureInput(view.document.id,{...stage,bodyId:insertion?.bodyId??selection.bodyId,referenceBodyId:insertion?selection.bodyId:undefined,geometryKey:selection.geometryKey,kind:"FACE",localId:selection.topologyId})).selection
          : await api.getTopologyProperties(view.document.id,selection.geometryKey!,"FACE",selection.topologyId,base.current).then(p=>p.persistentSelection?{selection:p.persistentSelection,sourceVersionId:base.current}:undefined);
        if(!definition||definition.selection.creationEvidence.geometryType!=="PLANE")throw new CommandInputError("请选择可绑定的实体平面");
        if(alive.current&&base.current===currentRevision.current&&generation===planeGeneration.current){update({mirrorPlaneId:undefined,mirrorPlane:definition});setPlaneVisual(selection);setError(undefined);setRole(undefined);}
      })().catch(cause=>{if(alive.current&&base.current===currentRevision.current&&generation===planeGeneration.current)setError(cause);}).finally(()=>{if(alive.current&&generation===planeGeneration.current)setBinding(n=>Math.max(0,n-1));});return;
    }
    const geometryRole=role==='axis'?'axis':role==='point'?'point':undefined;
    if(draft.type==='SOLID_PATTERN' && geometryRole && (geometryRole==='axis'?!selectedAxis(view,selection,upstream):!pickedPatternCenter(selection,view))){
      if(!acceptsGeometryReference(view,selection,geometryRole,upstream))return;
      const generation=++planeGeneration.current;setBinding(1);
      void bindGeometryReference(view,selection,base.current,geometryRole,upstream).then(input=>{
        if(!alive.current||generation!==planeGeneration.current||base.current!==currentRevision.current)return;
        update(geometryRole==='axis'?{axisReference:input,axisEntityId:undefined}:{centerGeometry:input,centerReference:undefined});
        setError(undefined);setRole(undefined);
      }).catch(error=>{if(alive.current&&generation===planeGeneration.current)setError(error)}).finally(()=>{if(alive.current&&generation===planeGeneration.current)setBinding(0)});
      return;
    }
    if(role==="point") {if(internal&&(selection.kind!=="visual"||selection.featureId!==feature.profile))return;const centerReference=pickedPatternCenter(selection,view);if(centerReference){update({centerReference,centerGeometry:undefined});setError(undefined);setRole(undefined);}else setError("请选择原点、草图点、端点或圆心");return;}
    if(internal&&role==="axis") {
      if(selection.kind==="visual"&&selection.featureId===feature.profile&&selection.sketchReference){update({directionReference:selection.sketchReference,axisEntityId:undefined});setError(undefined);setRole(undefined);}else setError("请选择当前草图的 U/V 轴、直线或投影直线");return;
    }
    if(internal) {
      if(selection.kind==="visual"&&selection.featureId===feature.profile&&sourceSketch?.entities.some(e=>e.id===selection.entityId)){
       if(replacingSeed){if(entityIds.includes(selection.entityId)&&selection.entityId!==replacingSeed){setError('此几何已在种子集合中');return;}setEntityIds(ids=>ids.map(id=>id===replacingSeed?selection.entityId:id));setRole(undefined)}
       else setEntityIds(ids=>ids.includes(selection.entityId)?ids.filter(id=>id!==selection.entityId):[...ids,selection.entityId]);
      }
      return;
    }
    if(role==="axis") {
      const axisEntityId=selectedAxis(view,selection,upstream);if(axisEntityId){update({axisEntityId,axisReference:undefined});setRole(undefined);}
      if(selection.kind!=="axis")return;
      const axis=view.part?.datumAxes?.find(a=>a.id===selection.entityId||selection.id.endsWith(a.id));
      if(axis){update({origin:axis.origin,direction:axis.direction});return;}
      const system=view.part?.axisSystems.find(a=>a.id===selection.entityId||selection.id.includes(a.id));
      if(system&&selection.axis!=="DATUM")update({origin:system.origin,direction:selection.axis==="X"?system.xDirection:selection.axis==="Y"?system.yDirection:system.zDirection});
    } else if(role==="profile") {const sketch=selectedSketch(view,selection,upstream);if(sketch){selectSource(sketch.id);setRole(undefined);}}
    else {
      if(selection.kind==='body'){const stages=upstream.filter(f=>f.bodyId===selection.bodyId&&caps[f.id]?.bodyStage);const stage=selection.displayStageFeatureId?stages.find(f=>f.id===selection.displayStageFeatureId):stages.at(-1);if(stage){selectSource('body:'+stage.id)}return;}
      const sketch=selectedSketch(view,selection,upstream);if(sketch&&!mirror&&!layout&&!insertion&&caps[sketch.id]?.sourceKind){selectSource(sketch.id);setError(undefined);setRole(undefined);return;}
      const candidates=patternSourceCandidates(selection,upstream,"AUTO",caps);
      if(candidates.length===1){selectSource(candidates[0].id);}
      else setError(candidates.length?`请选择种子：${candidates.map(f=>f.name??"未命名特征").join("、")}`:"此选择没有可复制的特征工具，请从结构树选择合法的上游特征");
    }
  };
  useEffect(()=>{
    if((!feature.id&&!insertion)||feature.type!=="SOLID_PATTERN")return;
    const controller=new AbortController();let current=true;
    void api.getFeatureInput(view.document.id,stage,controller.signal).then(result=>{if(current){setInputArtifacts(result.artifacts??[result.artifact]);onInputArtifact(result.artifacts??result.artifact);if(result.neutralPick?.status==="RESOLVED"&&result.neutralPick.localId){const p=result.neutralPick;setPlaneVisual({...occurrenceContext,kind:"face",id:`input:mirror:${p.localId}`,documentId:view.document.id,bodyId:p.bodyId,versionId:result.versionId,geometryKey:p.geometryKey,displayStageFeatureId:p.displayStageFeatureId,topologyId:p.localId!,occurrencePath});}}}).catch(cause=>{if(current&&!controller.signal.aborted)setError(cause);});
    return ()=>{current=false;controller.abort();onInputArtifact();};
  },[]);
  const pickRef=useRef(pick);pickRef.current=pick;
  const seedPicks=seeds.map(s=>{if(upstream.find(f=>f.id===s.source.featureId)?.sketch)return {...sketchPick(view,s.source.featureId,occurrencePath),...occurrenceContext};const body=view.part?.bodies.find(b=>b.id===s.source.bodyId);const artifact=feature.id||insertion?inputArtifacts?.find(a=>a.bodyId===s.source.bodyId):body?.geometryKey?view.artifacts?.[body.geometryKey]:undefined;return {...occurrenceContext,kind:'feature' as const,id:s.source.featureId,entityId:s.source.featureId,bodyId:s.source.bodyId,documentId:view.document.id,versionId:base.current,geometryKey:artifact?.geometryKey,displayStageFeatureId:artifact?.displayStageFeatureId,occurrencePath}});
  const axisPick=pattern.axisReference?geometryInputSelections(view,pattern.axisReference)[0]:pattern.directionReference?patternReferencePick(view,feature.profile!,pattern.directionReference,occurrencePath,occurrenceContext):pattern.axisEntityId?patternAxisPick(view,pattern.axisEntityId,occurrencePath,occurrenceContext):undefined;
  const centerPick=pattern.centerGeometry?geometryInputSelections(view,pattern.centerGeometry)[0]:pattern.centerReference?.axisEntityId?patternAxisPick(view,pattern.centerReference.axisEntityId,occurrencePath,occurrenceContext,true):pattern.centerReference?.sketchId?patternReferencePick(view,pattern.centerReference.sketchId,pattern.centerReference.reference,occurrencePath,occurrenceContext):undefined;
  const axisName=pattern.axisReference?geometryInputName(view,pattern.axisReference):pattern.directionReference?patternReferenceName(view,feature.profile!,pattern.directionReference):pattern.axisEntityId?patternReferenceName(view,pattern.axisEntityId):'未选择';
  const centerName=pattern.centerGeometry?geometryInputName(view,pattern.centerGeometry):pattern.centerReference?.axisEntityId?`${objectName(view,pattern.centerReference.axisEntityId.split(':')[1])} / 原点`:pattern.centerReference?.sketchId?patternReferenceName(view,pattern.centerReference.sketchId,pattern.centerReference.reference):'所选轴的原点';

  const referenceSelections:SelectionItem[]=internal?[...entityIds.map(entityId=>({target:"ENTITY" as const,entityId,subElement:"WHOLE" as const})),pattern.centerReference?.reference,pattern.directionReference].filter((r):r is NonNullable<typeof r>=>!!r).map(r=>({kind:"visual",id:`pattern-reference:${r.target}:${r.entityId??""}:${r.subElement}`,featureId:feature.profile!,entityId:r.entityId??r.target,visualType:r.subElement==="DIRECTION"?"CURVE":"POINT",sketchReference:r,documentId:view.document.id,versionId:base.current,occurrencePath})):[...seedPicks,...(axisPick?[axisPick]:[]),...(centerPick?[centerPick]:[]),...(mirror&&planeVisual?[planeVisual]:[])];
  const referenceToken=JSON.stringify(referenceSelections);
  useEffect(()=>{onSelectionSession(role?{...occurrenceContext,role,documentId:view.document.id,versionId:base.current,occurrencePath,sketchIds:internal?[feature.profile!]:undefined,localSketchId:internal?feature.profile:undefined,selections:referenceSelections,topologyPick:!internal&&role==='axis'?'EDGE':!internal&&role==='point'?'VERTEX':undefined,accept:layoutPick==='path'?s=>(s.ownerDocumentId??s.documentId)===view.document.id&&(s.occurrencePath??'')===(occurrencePath??'')&&(!s.versionId||s.versionId===base.current)&&(s.kind==='edge'||s.kind==='visual'&&s.visualType==='CURVE'||upstream.some(f=>f.id===(s.result?.featureId??s.entityId??s.id)&&f.result?.domain==='WIRE_SET')):draft.type==='SOLID_PATTERN'&&(role==='axis'||role==='point')?s=>(s.ownerDocumentId??s.documentId)===view.document.id&&(s.occurrencePath??'')===(occurrencePath??'')&&(!s.versionId||s.versionId===base.current)&&acceptsGeometryReference(view,s,role,upstream):role==='body'&&!internal?s=>{
 if(occurrenceContext?.contextVariantKey!==undefined&&s.contextVariantKey!==occurrenceContext.contextVariantKey)return false;
 if(occurrenceContext?.rootDocumentId&&(s.instancePath?.rootDocumentId??s.rootDocumentId)!==occurrenceContext.rootDocumentId)return false;
 if((feature.id||insertion)&&'bodyId' in s&&s.bodyId&&s.bodyId!==draft.bodyId)return false;
 if((s.ownerDocumentId??s.documentId)!==view.document.id||(s.occurrencePath??'')!==(occurrencePath??'')||s.versionId&&s.versionId!==base.current)return false;
 if(s.kind==='body')return upstream.some(f=>f.bodyId===s.bodyId&&caps[f.id]?.bodyStage);
 const sketch=selectedSketch(view,s,upstream);return !!(!mirror&&!layout&&!insertion&&sketch&&caps[sketch.id]?.sourceKind)||patternSourceCandidates(s,upstream,'AUTO',caps).length>0;
 }:undefined,onPick:s=>pickRef.current(s)}:undefined);return()=>onSelectionSession();},[role,view.document.id,occurrencePath,referenceToken,pickGeneration,layoutPick]);
  let input:Record<string,unknown>|undefined,parameterError:string|undefined;
  try {
    const candidate={...pattern},expressions:Record<string,string>={};
    const slots:Array<keyof typeof text>=mirror||pattern.kind==="REFERENCE"||pattern.kind==="FOLLOW"?[]:pattern.kind==="PATH"?["count"]:pattern.kind==="GRID"?["count","spacing","secondCount","secondSpacing"]:pattern.kind==="LINEAR"?["count","spacing"]:pattern.distribution==="FULL_CIRCLE"?["count","phase"]:["count","angle","phase"];
    for(const slot of slots) {
      if((feature.id||editingPattern)&&text[slot]===original.current[slot])continue;
      const value=parseParameterSource(text[slot],(slot==="count"||slot==="secondCount")?"1":(slot==="spacing"||slot==="secondSpacing")?unit:"deg");
      if(value.kind==="EXPRESSION"){if(!value.expression)throw new CommandInputError("请输入数值或表达式");expressions[`pattern:${slot}`]=value.expression;continue;}
      const scale=(slot==="spacing"||slot==="secondSpacing")?({mm:1,cm:10,m:1000,in:25.4} as Record<string,number>)[value.unit]:(slot==="count"||slot==="secondCount")?(value.unit==="1"?1:undefined):({deg:1,rad:180/Math.PI} as Record<string,number>)[value.unit];
      if(scale===undefined||!Number.isFinite(value.value))throw new CommandInputError("参数单位不正确");
      candidate[slot]=value.value*scale;
    }
    if(!Number.isInteger(candidate.count)||candidate.count<1||candidate.count>256)throw new CommandInputError("数量应为 1–256 的整数（包含种子）");
    try{candidate.skippedSlots=parseSkippedSlots(skipped,draft.type==="SOLID_PATTERN")}
    catch(cause){throw new CommandInputError((cause as Error).message)}
    const completeSource=internal ? entityIds.length>0 : seeds.length>0 &&
      seeds.every(seed=>upstream.some(f=>f.id===seed.source.featureId&&!f.suppressed));
    const firstAxis=!!(candidate.axisEntityId||candidate.axisReference);
    const completePlacement=candidate.kind==="GRID"? firstAxis&&!!candidate.secondAxis&&Number.isInteger(candidate.secondCount)&&(candidate.secondCount??0)>=1&&candidate.count*(candidate.secondCount??0)<=256&&!!candidate.spacing&&!!candidate.secondSpacing
      :candidate.kind==="FOLLOW"?upstream.some(f=>f.type==="SOLID_PATTERN"&&!f.suppressed&&f.id===candidate.layoutFeatureId):candidate.kind==="PATH"?!!candidate.path:candidate.kind==="REFERENCE"?(candidate.referencePoints?.length??0)>=2:mirror ? !!(candidate.mirrorPlaneId||candidate.mirrorPlane)
      : candidate.kind==="CIRCULAR" ? internal ? !!candidate.centerReference : !!(candidate.axisEntityId||candidate.axisReference)
      : !!(candidate.axisEntityId||candidate.axisReference||candidate.directionReference);
    const completeRange=seeds.every(seed=>seed.sourceKind!=="FEATURE_DELTA" ||
      patternRangeEnds(upstream,seed.startFeatureId,caps).some(f=>f.id===seed.source.featureId));
    const anchorKey=inputArtifacts?.find(a=>a.bodyId===insertion?.bodyId)?.geometryKey;
    if((candidate.targetBodyIds===undefined||candidate.targetBodyIds.length>0)&&completeSource&&completePlacement&&completeRange&&!binding&&scope.current===viewContextKey(view)&&(!insertion||anchorKey)) {
      input={...frozen.current,...(insertion?{afterFeatureId:insertion.afterFeatureId,versionId:insertion.versionId,geometryKey:anchorKey}:{}),requestId:intent.current,parameterExpressions:expressions,feature:{...draft,pattern:candidate},...(feature.id?{type:"EDIT_FEATURE",targetId:feature.id,expectedFeatureDigest:digest}:{type:"CREATE_PATTERN"})};
      if(internal) input=entityIds.length?{requestId:intent.current,type:"EDIT_SKETCH",sketchId:feature.profile,operations:[{type:editingPattern?"EDIT_PATTERN":"CREATE_PATTERN",patternId:editingPattern,pattern:{...candidate,id:editingPattern??`pattern-${intent.current}`,entityIds},patternParameterExpressions:Object.fromEntries(Object.entries(expressions).map(([key,value])=>[key.replace("pattern:",""),value]))}]}:undefined;
    }
  } catch(cause){parameterError=fieldErrorText(cause);}
  const preview=useFeaturePreview(view.document.id,view.document.versionId,input,draft.operation,(artifact,operation,outputs)=>onPreview(artifact,operation,internal?feature.profile:draft.type==="SKETCH_PATTERN"?feature.id:undefined,outputs));
  const feedback=useFeatureDialogFeedback(error??preview.notificationFailure,"阵列",parameterError,preview.repairRequired,preview.notificationFailure?preview.retry:undefined);
  const apply=async()=>{if(!input||!preview.ready||busy){feedback.reportValidation();return;}setBusy(true);try{await onApply({...input,previewId:(await preview.ensure()).previewId});onClose();}catch(cause){setError(cause);setBusy(false);}};
  const removePattern=async(type:"DELETE_PATTERN"|"DETACH_PATTERN")=>{if(busy||!editingPattern)return;setBusy(true);try{await onApply({type:"EDIT_SKETCH",requestId:randomUUID(),sketchId:feature.profile,operations:[{type,patternId:editingPattern}]});onClose();}catch(cause){setError(cause);setBusy(false);}};

  return <CommandDialog setPreviewField={preview.setPreviewField} id="pattern-feature-editor" open title={`${(feature.id||editingPattern)?"编辑":"创建"}${mirror?"镜像":"阵列"}`} size="S" onClose={onClose} onCancelPick={cancelPick} commandStatus={<CommandStatus pending={!!binding||preview.pending}/>} onConfirm={apply} confirmLoading={busy} confirmDisabled={!preview.ready||busy||!input}>

    <fieldset disabled={busy} onBlurCapture={feedback.onBlurCapture} className="instance-pattern-fields feature-input-fields">
      {!mirror&&<CommandField label="方式" width="content"><Segmented aria-label="阵列方式" value={pattern.kind} options={[{value:'LINEAR',label:'线性'},{value:'CIRCULAR',label:'圆周'},...(draft.type==='SOLID_PATTERN'?[{value:'GRID',label:'二维'},{value:'PATH',label:'路径'},{value:'REFERENCE',label:'点表'},{value:'FOLLOW',label:'参考'}]:[])]} onChange={kind=>{update({kind:kind as PatternDefinition['kind'],distribution:kind==='CIRCULAR'?'FULL_CIRCLE':'FIXED_STEP',layoutFeatureId:undefined,count:kind==='REFERENCE'||kind==='FOLLOW'?1:Number(text.count)||2,secondCount:kind==='GRID'?2:undefined,secondSpacing:kind==='GRID'?10:undefined,secondAxis:undefined,path:undefined,referencePoints:undefined,nextReferenceSlot:undefined,axisReference:undefined,axisEntityId:undefined,directionReference:undefined,centerReference:undefined,centerGeometry:undefined,skippedSlots:[],reversed:false,phase:0});setSkipped('');setLayoutPick(undefined);setRole(undefined)}}/></CommandField>}

      {internal&&<>
        <Select placeholder="新建阵列" value={editingPattern} allowClear options={sourceSketch?.patterns?.map(p=>({value:p.id,label:`${p.kind==="CIRCULAR"?"圆周":"线性"}阵列 · ${p.count}`}))} onChange={id=>{setEditingPattern(id);const p=sourceSketch?.patterns?.find(p=>p.id===id);if(p){update(p);setEntityIds(p.entityIds);setSkipped((p.skippedSlots??[]).join(","));const fields={count:String(p.count),spacing:String(p.spacing??10),secondCount:"2",secondSpacing:"10",angle:String(p.angle??90),phase:String(p.phase??0)};for(const slot of ["count","spacing","angle","phase"] as const){const parameter=view.part?.parameters?.find(value=>value.ownerFeatureId===feature.profile&&value.propertySlot===`pattern:${p.id}:${slot}`);if(parameter)fields[slot]=parameterSourceText(parameter,slot==="count"?"1":slot==="spacing"?unit:"deg",true);}original.current=fields;setText(fields);}}}/>
        <FeaturePickField mode="multiple" label="种子几何" active={role==='geometry'&&!replacingSeed} onActivate={()=>{setReplacingSeed(undefined);activatePick('geometry')}} onClear={entityIds.length?()=>setEntityIds([]):undefined} items={entityIds.map((id,i)=>({key:id,actionLabel:`种子几何 ${i+1}`,value:sourceSketch?.entities.find(e=>e.id===id)?.name??'草图几何',active:role==='geometry'&&replacingSeed===id,onActivate:()=>{activatePick('geometry');setReplacingSeed(id)},selections:referenceSelections.filter(s=>s.entityId===id),onClear:()=>setEntityIds(ids=>ids.filter(value=>value!==id))}))}/>

        <CommandField  label={<>抑制</>} width="option"><Switch checked={!!pattern.suppressed} onChange={suppressed=>update({suppressed})}/></CommandField>
        {editingPattern&&<><Button onClick={()=>void removePattern("DELETE_PATTERN")}>删除阵列</Button><Button onClick={()=>void removePattern("DETACH_PATTERN")}>解除关联</Button></>}
      </>}
      {!internal&&<>
      <FeaturePickField label="种子" mode="multiple" active={role==="body"&&!replacingSeed||role==="profile"} onActivate={()=>{setReplacingSeed(undefined);activatePick(draft.type==="SKETCH_PATTERN"?"profile":"body")}} onClear={seeds.length?()=>setSeeds([]):undefined} items={seeds.map((s,i)=>({
       key:s.source.featureId,actionLabel:`种子 ${i+1}`,value:seedName(s),detail:s.sourceKind==='AUTO'?(caps[s.source.featureId]?.sourceKind?sourceLabels[caps[s.source.featureId]!.sourceKind!]:undefined):sourceLabels[s.sourceKind],active:role==='body'&&replacingSeed===s.source.featureId,
       onActivate:()=>{setReplacingSeed(s.source.featureId);activatePick('body')},selections:seedPicks[i]&&(seedPicks[i].kind==='sketch'||seedPicks[i].geometryKey)?[seedPicks[i]]:[],onClear:()=>setSeeds(seeds.filter((_,j)=>j!==i)),
       settings:draft.type==='SOLID_PATTERN'?<CommandField label={`种子 ${i+1} 求值方式`} width="expression"><Select aria-label={`种子 ${i+1} 求值方式`} value={s.sourceKind} options={[...(caps[s.source.featureId]?.sourceKind?[{value:'AUTO',label:'自动 · '+sourceLabels[caps[s.source.featureId]!.sourceKind!]}]:[]),...(caps[s.source.featureId]?.tool?[{value:'GENERATOR_TOOL',label:'复制生成工具'}]:[]),...(caps[s.source.featureId]?.reexecution?[{value:'FEATURE_REEXECUTION',label:'成员位置重执行'}]:[]),...(s.sourceKind==='FEATURE_DELTA'||caps[s.source.featureId]?.sourceKind==='FEATURE_DELTA'?[{value:'FEATURE_DELTA',label:'复制净材料范围'}]:[]),{value:'BODY_STAGE',label:'复制完整实体阶段'}]} onChange={sourceKind=>setSeeds(seeds.map((seed,j)=>j===i?{...seed,sourceKind,startFeatureId:sourceKind==='AUTO'?caps[seed.source.featureId]?.startFeatureId:(sourceKind==='FEATURE_DELTA'||sourceKind==='FEATURE_REEXECUTION')?seed.startFeatureId??caps[seed.source.featureId]?.startFeatureId:undefined}:seed))}/></CommandField>:undefined
      }))}/>

      {mirror?<FeaturePickField label="镜像平面" value={pattern.mirrorPlane?(planeVisual?selectionName(view,planeVisual):"引用平面暂不可定位"):view.part?.datumPlanes.find(p=>p.id===pattern.mirrorPlaneId)?.name??"未选择"} selected={!!(pattern.mirrorPlaneId||pattern.mirrorPlane)} selections={planeVisual?[planeVisual]:[]} onClear={pattern.mirrorPlane||pattern.mirrorPlaneId?()=>{update({mirrorPlane:undefined,mirrorPlaneId:undefined});setPlaneVisual(undefined);}:undefined} active={role==="plane"} onActivate={()=>activatePick("plane")}/>:pattern.kind==="PATH"||pattern.kind==="REFERENCE"||pattern.kind==="FOLLOW"?null:<FeaturePickField label={pattern.kind==="CIRCULAR"?"轴":"方向"} value={axisName} selections={axisPick?[axisPick]:[]} selected={!!(pattern.axisEntityId||pattern.axisReference||pattern.directionReference)} active={role==="axis"&&!layoutPick} onActivate={()=>activatePick("axis")} onClear={pattern.axisEntityId||pattern.axisReference||pattern.directionReference?()=>update({axisEntityId:undefined,axisReference:undefined,directionReference:undefined}):undefined}/>}
      </>}
      {pattern.kind==="FOLLOW"&&<CommandField label="参考阵列" width="expression"><Select aria-label="参考阵列" value={pattern.layoutFeatureId} onChange={layoutFeatureId=>update({layoutFeatureId})} options={upstream.filter(f=>f.type==="SOLID_PATTERN"&&!f.suppressed).map(f=>({value:f.id,label:f.name}))}/></CommandField>}
      {pattern.kind==="GRID"&&<FeaturePickField label="第二方向" active={layoutPick==='second'&&role==='axis'} value={pattern.secondAxis?geometryInputName(view,pattern.secondAxis):"未选择"} selections={pattern.secondAxis?geometryInputSelections(view,pattern.secondAxis):[]} onActivate={()=>activateLayout('second')} onClear={pattern.secondAxis?()=>update({secondAxis:undefined}):undefined}/>}
      {pattern.kind==="PATH"&&<FeaturePickField label="路径" active={layoutPick==='path'&&role==='edge'} value={pattern.path?geometryInputName(view,pattern.path):"未选择"} selections={pattern.path?geometryInputSelections(view,pattern.path):[]} onActivate={()=>activateLayout('path')} onClear={pattern.path?()=>update({path:undefined}):undefined}/>}
      {pattern.kind==="REFERENCE"&&<FeaturePickField label="基点与目标点" mode="multiple" active={layoutPick==='station'&&role==='point'} onActivate={()=>activateLayout('station')} items={(pattern.referencePoints??[]).map(s=>({key:String(s.slot),onActivate:()=>activateLayout('station',s.slot),active:layoutPick==='station'&&role==='point'&&replaceStation===s.slot,value:(s.slot===0?'基点':'槽位 '+s.slot)+' · '+geometryInputName(view,s.point),selections:geometryInputSelections(view,s.point),onClear:s.slot===0?undefined:()=>{const points=pattern.referencePoints!.filter(p=>p.slot!==s.slot);update({referencePoints:points,count:points.length})}}))} onClear={()=>update({referencePoints:[],count:1})}/>}
      {!internal&&draft.type==="SOLID_PATTERN"&&<CommandField label="材料" width="content"><Segmented aria-label="材料" value={draft.operation==="REMOVE"?"REMOVE":pattern.resultMode??"COMBINE"} options={draft.operation==="REMOVE"?[{value:"REMOVE",label:"切除"}]:[{value:"COMBINE",label:"添加"},{value:"INDEPENDENT",label:"独立实体"}]} onChange={value=>{if(value!=="REMOVE")update({resultMode:value as "COMBINE"|"INDEPENDENT",targetBodyIds:undefined})}}/></CommandField>}
      {!internal&&draft.type==="SOLID_PATTERN"&&pattern.resultMode!=="INDEPENDENT"&&view.part!.bodies.length>1&&<CommandField label="目标实体" width="expression"><Select mode="multiple" aria-label="目标实体" value={pattern.targetBodyIds??(draft.bodyId?[draft.bodyId]:[])} onChange={ids=>update({targetBodyIds:ids})} options={view.part!.bodies.filter(b=>upstream.some(f=>f.bodyId===b.id&&!f.suppressed&&caps[f.id]?.bodyStage)).map(b=>({value:b.id,label:b.name}))}/></CommandField>}
      {internal&&pattern.kind==="LINEAR"&&<FeaturePickField label="方向" value={axisName} selections={axisPick?[axisPick]:[]} onClear={pattern.directionReference?()=>update({directionReference:undefined,axisEntityId:undefined}):undefined} selected={!!(pattern.axisEntityId||pattern.axisReference||pattern.directionReference)} active={role==="axis"&&!layoutPick} onActivate={()=>activatePick("axis")}/>}
      {pattern.kind==="CIRCULAR"&&<FeaturePickField label="中心点" value={centerName} selections={centerPick?[centerPick]:[]} selected={!!(pattern.centerReference||pattern.centerGeometry)} active={role==="point"} onActivate={()=>activatePick("point")} onClear={pattern.centerReference||pattern.centerGeometry?()=>update({centerReference:undefined,centerGeometry:undefined}):undefined}/>}
      {!mirror&&<>
      {!layout&&<Select value={pattern.distribution} options={[{value:"FIXED_STEP",label:"固定步距"},{value:"TOTAL_SPAN",label:"总跨度均布"},...(pattern.kind==="CIRCULAR"?[{value:"FULL_CIRCLE",label:"整圆均布"}]:[])]} onChange={value=>update({distribution:value as PatternDefinition["distribution"]})}/>}
      {([pattern.kind==="REFERENCE"||pattern.kind==="FOLLOW"?null:"count",pattern.kind==="GRID"?"secondCount":null,pattern.kind==="GRID"?"secondSpacing":null,pattern.kind==="LINEAR"||pattern.kind==="GRID"?"spacing":layout||pattern.distribution==="FULL_CIRCLE"?null:"angle",(internal||draft.type==="SKETCH_PATTERN")&&pattern.kind==="CIRCULAR"?"phase":null] as const).filter(x=>x!==null).map(slot=><CommandField actions={<ContextInputSource view={view} binding={boundSlot(slot)}/>} key={slot} label={<>{({count:"数量",secondCount:"第二方向数量",secondSpacing:`第二方向间距 (${unit})`,spacing:`间距 / 跨度 (${unit})`,angle:"角度 (deg)",phase:"相位 (deg)"})[slot]}</>} width="expression"><ParameterReferenceInput disabled={!!boundSlot(slot)} value={text[slot]} onChange={value=>setText(t=>({...t,[slot]:value}))} parameters={view.part?.parameters??[]} excludeId={view.part?.parameters?.find(p=>p.ownerFeatureId===feature.id&&p.propertySlot===`pattern:${slot}`)?.parameterId} unit={slot==='spacing'||slot==='secondSpacing'?unit:undefined}/></CommandField>)}
      <CommandField  label={<>跳过槽位（从 0 开始）</>} width="expression"><Input placeholder="如 2, 5-8" allowClear value={skipped} onChange={e=>setSkipped(e.target.value)}/></CommandField>
      {pattern.kind!=="REFERENCE"&&pattern.kind!=="FOLLOW"&&<CommandField label="反向" width="option"><Switch aria-label="反向" checked={!!pattern.reversed} onChange={reversed=>update({reversed})}/></CommandField>}</>}
    {feedback.localMessage&&<div className="command-field-error" role="alert">{feedback.localMessage}</div>}
  </fieldset>


</CommandDialog>;
}

import {api} from '../../api/client';
import {SlidersOutlined} from '@ant-design/icons';
import {Button,InputNumber,Segmented,Switch} from 'antd';
import {useEffect,useRef,useState} from 'react';
import type {Artifact,DocumentView,Feature,GeometricInput,SelectionItem} from '../../types';
import {CommandDialog} from '../../cad/overlay/floating-panel';
import {CommandField,CommandGroup,CommandStatus,useCommandForm} from '../../cad/overlay/command-form';
import {CommandInputError,fillDeviation,surfaceContactFailure} from '../../cad/command/operation-failure';
import {selectionKey} from '../../cad/interaction/selection-identity';
import {hasCurveInputFeedback,type CurveInputSession,type CurveInputMember} from '../../cad/interaction/curve-input-feedback';
import {FeaturePickScope,type FeatureSelectionSession} from '../../cad/interaction/feature-selection';
import {randomUUID} from '../../utils/random-uuid';
import {displayLengthToMillimeters,millimetersToDisplayLength,type DisplayLengthUnit} from '../../state/ui-preferences';
import {FeaturePickField} from './feature-pick-field';
import {ParameterReferenceInput} from './parameter-reference-input';
import {parseParameterSource,parameterSourceText} from './parameter-editor';
import {useFeaturePreview} from './use-feature-preview';
import {useFeatureDialogFeedback} from './use-feature-dialog-feedback';
import {acceptsGeometryReference,bindGeometryReference,bindGeometricInput,wholeSurfaceResultSelection} from './geometric-input-selection';
import {directFaceKind,editGeometryPoint,geometryFields,geometryInputIdentity,geometryInputAvailable,geometryInputName,geometryInputSelections,geometryInputRoles,geometryNames,geometryReady,geometryBodyKind,geometryMultipleKind,pointInput,sketchGeometryInput,splineControlMode,syncSurfaceControls,type GeometryReferenceRole,type PointEdit} from './geometric-feature-model';

type Props={onCurveInputs:(session?:CurveInputSession)=>void;view:DocumentView;feature:Feature;digest?:string;unit:DisplayLengthUnit;onClose:()=>void;onApply:(input:Record<string,unknown>)=>Promise<unknown>;onPreview:(artifact?:Artifact,operation?:Feature['operation'])=>void;onSelectionSession:(session?:FeatureSelectionSession)=>void};
import {SurfaceTransitionFields} from './surface-transition-fields';
import {SurfaceControlFields,surfaceReferenceFields,setGeometryReference,type GeometryReferenceField as ReferenceField} from './surface-control-fields';
function referenceFields(feature:Feature):ReferenceField[]{
 const d=feature.geometry!;
 if(d.kind==='SURFACE_TRIM')return [{key:'keepPoint',label:'保留点',role:'point',input:d.keepPoint}];
 if(d.kind==='SURFACE_MUTUAL_TRIM')return [{key:'keepPoint',label:'第一保留点',role:'point',input:d.keepPoint},{key:'secondKeepPoint',label:'第二保留点',role:'point',input:d.secondKeepPoint}];
 if(['SURFACE_EXTRUDE','TRANSLATE','TRANSLATE_FACE','PROJECT'].includes(d.kind))return [{key:'direction',label:'方向',role:'direction',input:d.direction}];
 if(['ROTATE','ROTATE_FACE','SURFACE_REVOLVE'].includes(d.kind))return [{key:'axis',label:'旋转轴',role:'axis',input:d.axis}];
 if(d.kind==='MIRROR')return [{key:'mirrorPlane',label:'镜像平面',role:'plane',input:d.mirrorPlane}];
 if(['CIRCLE','ARC'].includes(d.kind))return [{key:'support',label:'支撑平面',role:'plane',input:d.curve?.support}];
 return [];
}
function firstMissing(feature:Feature,view:DocumentView):string|undefined{
 const d=feature.geometry!;
 const point=d.curve?.points.find(p=>!geometryInputAvailable(view,pointInput(p)));if(point)return `point:${point.id}`;
 if(d.kind==='SPLINE')return 'points';
 const role=geometryInputRoles(d.kind).findIndex((_,i)=>!geometryInputAvailable(view,d.inputs?.[i]));if(role>=0)return `input:${role}`;
 const ref=[...referenceFields(feature).map(f=>({...f,required:true})),...surfaceReferenceFields(feature)].find(f=>f.required&&!geometryInputAvailable(view,f.input));return ref?.key;
}

export function GeometricFeatureEditor({onCurveInputs,view,feature,digest,unit,onClose,onApply,onPreview,onSelectionSession}:Props){
 const form=useCommandForm();
 const [draft,setDraft]=useState(()=>{const f=structuredClone(feature);syncSurfaceControls(f.geometry!);return f});
 const draftRef=useRef(draft);draftRef.current=draft;
 const initial=()=>Object.fromEntries(geometryFields(structuredClone(feature.geometry!)).map(field=>{
  const p=view.part?.parameters?.find(p=>p.ownerFeatureId===feature.id&&p.propertySlot===field.slot);
  return [field.slot,p?parameterSourceText(p,field.unit==='mm'?unit:field.unit,true):String(field.unit==='mm'?millimetersToDisplayLength(field.value,unit):field.value)];
 }));
 const [values,setValues]=useState(initial),[committed,setCommitted]=useState(initial);
 const [cylinder,setCylinder]=useState<{source:string;diameter:number}>();
 const editedDiameter=useRef(!!feature.id);
 const [activeBoundary,setActiveBoundary]=useState<string>();
 const [picking,setPickingState]=useState<string|undefined>(()=>firstMissing(feature,view));
 const [pointEdit,setPointEdit]=useState<PointEdit>({kind:'append'});
 const [splineMode,setSplineMode]=useState<'FIT'|'CONTROL'>(()=>feature.geometry?.curve?.knots?.length?'CONTROL':'FIT');
 const [failure,setFailure]=useState<unknown>(),[pending,setPending]=useState(0),[saving,setSaving]=useState(false);
 const base=useRef(view.document.versionId).current,intent=useRef(randomUUID()).current,alive=useRef(true),scope=useRef(new FeaturePickScope()),queue=useRef(Promise.resolve());
 const [bindingEdges,setBindingEdges]=useState<{ticket:number;index:number;selection:SelectionItem}[]>([]);
 const visuals=useRef(new Map<string,SelectionItem>());
 const callbacks=useRef({onPreview,onSelectionSession});callbacks.current={onPreview,onSelectionSession};
 const fieldToken=JSON.stringify([picking,pointEdit]);scope.current.activate(fieldToken,`${view.document.id}/${base}`);
 const kind=draft.geometry!.kind,roles=geometryInputRoles(kind),multiple=geometryMultipleKind(kind),refs=[...referenceFields(draft),...surfaceReferenceFields(draft,view)],inputs=draft.geometry!.inputs??[];
 const hasTransitions=['SURFACE_FILL','SURFACE_BOUNDARY','SURFACE_BLEND'].includes(kind);
 const upstream=view.part!.features.slice(0,feature.id?view.part!.features.findIndex(f=>f.id===feature.id):undefined);
 const validRevision=base===view.document.versionId;
 const change=(update:(next:Feature)=>void)=>{const next=structuredClone(draftRef.current);update(next);syncSurfaceControls(next.geometry!);draftRef.current=next;setDraft(next);setFailure(undefined)};
 const setPicking=(field?:string,edit:PointEdit={kind:'append'})=>{scope.current.cancel();setPickingState(field);setPointEdit(edit)};
 const roleFor=(field:string):GeometryReferenceRole|undefined=>field==='points'||field.startsWith('point:')?'point':(['point','plane','axis','direction'].includes(refs.find(r=>r.key===field)?.role??'')?refs.find(r=>r.key===field)?.role as GeometryReferenceRole:undefined);
 const accept=(s:SelectionItem,field=picking):boolean=>{
  if(!field||(s.ownerDocumentId??s.documentId)!==view.document.id||(s.occurrencePath??'')!==''||s.versionId&&s.versionId!==base)return false;
  const stage=s.result?.featureId??s.displayStageFeatureId;if(stage&&!upstream.some(f=>f.id===stage))return false;
  if(field==='body')return !!s.bodyId;
  if(kind==='CYLINDRICAL_WRAP'&&field==='input:0')return !!sketchGeometryInput(view,s);
  const refRole=roleFor(field);if(refRole)return acceptsGeometryReference(view,s,refRole,upstream);
  if(directFaceKind(kind)&&field.startsWith('input:'))return s.kind==='face'&&!!s.bodyId&&!s.result;
  const role=refs.find(r=>r.key===field)?.role??roles[Number(field.split(':')[1])]?.role;if(!role)return false;
  if(s.kind==='plane')return role==='plane'||role==='geometry'&&kind==='SURFACE_TRIM'&&field==='input:1'||role==='surface'&&(kind==='PROJECT'||kind==='INTERSECTION'||kind==='SURFACE_TRIM'&&field==='input:1'||field.startsWith('boundary-support:'));
  if(role==='plane')return acceptsGeometryReference(view,s,'plane');
  if(s.kind==='edge')return role==='curve'||role==='geometry';
  if(s.kind==='face')return role==='surface'||role==='geometry';
  if(s.kind==='vertex')return role==='geometry';
  if(sketchGeometryInput(view,s))return role==='curve'||role==='geometry';
  const source=upstream.find(f=>f.id===(s.result?.featureId??s.entityId??s.id));
  return !!source?.result&&(role==='geometry'||role==='surface'&&source.result.domain==='SHEET_SET'||role==='curve'&&source.result.domain==='WIRE_SET');
 };
 const pick=(s:SelectionItem)=>{
  const field=picking,ticket=scope.current.capture(),edit=pointEdit,role=field?roleFor(field):undefined;
  if(!field||!accept(s,field)||saving||!validRevision)return;
  // Continuous point picks bind in click order, including asynchronous topology
  // requests. A field/session change invalidates the queued work as a whole.
  const bindingEdge=hasCurveInputFeedback(kind)&&field.startsWith('input:')&&s.kind==='edge'?{ticket,index:Number(field.slice(6)),selection:s}:undefined;
  if(bindingEdge)setBindingEdges(edges=>[...edges,bindingEdge]);
  setPending(n=>n+1);setFailure(undefined);
  queue.current=queue.current.then(async()=>{
   if(!alive.current||!scope.current.current(ticket))return;
   if(field==='body'){change(f=>{f.bodyId=s.bodyId});setPicking();return}
   const [input,properties]=await Promise.all([
    role?bindGeometryReference(view,s,base,role,upstream):bindGeometricInput(view,s,base,upstream),
    (kind==='RESIZE_BORE'||kind==='RESIZE_SHAFT')&&s.kind==='face'&&s.geometryKey?
     api.getTopologyProperties(view.document.id,s.geometryKey,'FACE',s.topologyId,base):undefined
   ]);
   if(!alive.current||!scope.current.current(ticket))return;
   if(properties){
    const radius=properties.properties.radius;
    if(input.selection?.selection.creationEvidence.geometryType!=='CYLINDER'||typeof radius!=='number'||!(radius>0)||properties.properties.materialSide!==(kind==='RESIZE_SHAFT'?1:-1))
     throw new CommandInputError(kind==='RESIZE_SHAFT'?'请选择轴外侧的圆柱面':'请选择孔内侧的圆柱面');
    setCylinder({source:geometryInputIdentity(input),diameter:2*radius});
    if(!editedDiameter.current){
     const text=String(millimetersToDisplayLength(2*radius,unit));
     setValues(old=>({...old,'geometry:distance':text}));
     setCommitted(old=>({...old,'geometry:distance':text}));
    }
   }
   visuals.current.set(geometryInputIdentity(input),s);
   if(kind==='SURFACE_FILL'&&field.startsWith('input:')){
    const existing=draftRef.current.geometry!.surface?.boundaries?.find(c=>geometryInputIdentity(c.boundary)===geometryInputIdentity(input));
    if(existing){setActiveBoundary(existing.id);form.select?.([s]);return}
   }
   change(f=>{
    const d=f.geometry!;
    if(directFaceKind(d.kind)&&field==='input:0')f.bodyId=input.selection?.selection.sourceBodyId;
    if(field==='points'){editGeometryPoint(d,input,edit);splineControlMode(d,splineMode==='CONTROL')}
    else if(field.startsWith('point:')){editGeometryPoint(d,input,{kind:'replace',id:field.slice(6)})}
    else if(field.startsWith('input:')){const index=Number(field.split(':')[1]),list=d.inputs??[];if(multiple){if(!list.some(i=>geometryInputIdentity(i)===geometryInputIdentity(input)))list.push(input)}else list[index]=input;d.inputs=list}
    else if(field==='support'){d.curve!.support=input;delete d.curve!.framePlaneId;d.curve!.normal=[0,0,0];d.curve!.xDirection=[0,0,0]}
    else {setGeometryReference(f,field,input);if(['direction','axis','mirrorPlane'].includes(field)){d.parameters.direction=[0,0,0];d.parameters.origin=[0,0,0]}}
   });
   if(field==='points'&&edit.kind==='append'||multiple&&field.startsWith('input:'))return;
   setPicking(field==='points'?undefined:firstMissing(draftRef.current,view));
  }).catch(error=>{if(alive.current&&scope.current.current(ticket))setFailure(error)}).finally(()=>{
   if(!alive.current)return;
   if(bindingEdge)setBindingEdges(edges=>edges.filter(edge=>edge!==bindingEdge));
   setPending(n=>Math.max(0,n-1));
  });
 };
 const pickRef=useRef(pick);pickRef.current=pick;
 useEffect(()=>{alive.current=true;scope.current.activate(fieldToken,`${view.document.id}/${base}`);return()=>{alive.current=false;scope.current.cancel();callbacks.current.onPreview();callbacks.current.onSelectionSession()}},[]);
 const selectionInputs=[...inputs.filter(Boolean),...refs.flatMap(r=>r.input?[r.input]:[]),...(draft.geometry!.curve?.points.flatMap(p=>pointInput(p)?[pointInput(p)!]:[])??[])];
 const inputVisuals=(i:GeometricInput)=>{const s=visuals.current.get(geometryInputIdentity(i));return s?[s]:geometryInputSelections(view,i)};
 const selections=selectionInputs.flatMap(inputVisuals);
 const curveKind=hasCurveInputFeedback(kind)?kind:undefined;
 const curveMembers:(CurveInputMember|null)[] = Array.from(curveKind?inputs:[],i=>i?{
  selections:i.kind==='SKETCH'?geometryInputSelections(view,i):inputVisuals(i),reversed:!!i.reversed
 }:null);
 if(bindingEdges.length){
  const seen=new Set(curveMembers.flatMap(m=>m?.selections.map(selectionKey)??[]));
  for(const {ticket,index,selection} of bindingEdges){
   if(!scope.current.current(ticket))continue;
   const key=selectionKey(selection),member={selections:[selection],reversed:false};
   if(multiple){if(!seen.has(key)){curveMembers.push(member);seen.add(key)}}
   else curveMembers[index]=member;
  }
 }
 const boundaryToken=JSON.stringify([curveKind,curveMembers]);
 const [pausedBoundary,setPausedBoundary]=useState<string>();
 const selectionToken=JSON.stringify(selections);
 useEffect(()=>{
  if(!picking){callbacks.current.onSelectionSession();return}
  const role=roleFor(picking),shapeRole=refs.find(r=>r.key===picking)?.role??roles[Number(picking.split(':')[1])]?.role;
  const wholeResult=picking.startsWith('input:')&&roles[Number(picking.split(':')[1])]?.selection==='RESULT';
  const resultOrder=wholeResult?new Map(upstream.map((f,i)=>[f.id,i+1])):undefined;
  callbacks.current.onSelectionSession({seedEnabled:!feature.id,seedSlot:picking,seedMultiple:picking==='points'||multiple&&picking.startsWith('input:'),documentId:view.document.id,versionId:base,role:picking==='body'?'body':role==='point'?'point':role==='plane'?'plane':role==='axis'?'axis':role==='direction'?'direction':shapeRole==='curve'?'edge':'face',topologyPick:role==='point'?'VERTEX':role==='axis'||role==='direction'||shapeRole==='curve'?'EDGE':undefined,selections,project:wholeResult?s=>wholeSurfaceResultSelection(view,s,upstream):undefined,coincidentPreference:resultOrder?s=>resultOrder.get(s.result?.featureId??s.entityId??s.id)??0:undefined,accept:s=>accept(s,picking),onPick:s=>pickRef.current(s)});
  return()=>callbacks.current.onSelectionSession();
 },[fieldToken,selectionToken,base]);
 const diameter=cylinder&&inputs[0]&&geometryInputIdentity(inputs[0])===cylinder.source?cylinder.diameter:undefined;
 let input:Record<string,unknown>|undefined,problem:unknown;
 let autoDiameter=false,unchangedDiameter=false,operation=draft.operation;
 const missing=selectionInputs.some(i=>!geometryInputAvailable(view,i))||!geometryReady(draft.geometry!)||geometryBodyKind(kind)&&draft.operation!=='NEW_BODY'&&!draft.bodyId;
 try{
  if(!missing&&!pending&&validRevision){const next=structuredClone(draft),expressions:Record<string,string>={};
   for(const field of geometryFields(next.geometry!)){
    const text=committed[field.slot]??String(field.unit==='mm'?millimetersToDisplayLength(field.value,unit):field.value),parsed=parseParameterSource(text,field.unit==='mm'?unit:field.unit);
    if(parsed.kind==='EXPRESSION'){if(!parsed.expression)throw new CommandInputError('请输入参数');expressions[field.slot]=parsed.expression}
    else{if(field.unit==='mm'&&!['mm','cm','m','in'].includes(parsed.unit)||field.unit==='deg'&&!['deg','rad'].includes(parsed.unit)||field.unit===''&&parsed.unit!=='')throw new CommandInputError('参数单位不匹配');field.set(field.unit==='mm'?displayLengthToMillimeters(parsed.value,parsed.unit as DisplayLengthUnit):field.unit==='deg'&&parsed.unit==='rad'?parsed.value*180/Math.PI:parsed.value)}
   }
   if(diameter!==undefined&&!expressions['geometry:distance']){
    autoDiameter=true;
    const target=next.geometry!.parameters.distance;
    unchangedDiameter=Math.abs(target-diameter)<1e-7;
    if(!unchangedDiameter)next.operation=operation=(target<diameter)!==(kind==='RESIZE_SHAFT')?'ADD':'REMOVE';
   }
   if(!unchangedDiameter)input={type:feature.id?'EDIT_FEATURE':geometryBodyKind(kind)?'CREATE_SOLID_FEATURE':'CREATE_GEOMETRY_FEATURE',requestId:intent,targetId:feature.id||undefined,expectedFeatureDigest:digest,feature:next,parameterExpressions:expressions};
  }
 }catch(error){problem=error}
 const preview=useFeaturePreview(view.document.id,base,input,operation,onPreview,pausedBoundary!==boundaryToken && !(curveKind && pending>0));
 const conflict=hasTransitions&&!pending?surfaceContactFailure(failure??preview.failure):undefined;
 useEffect(()=>{if(conflict)setActiveBoundary(conflict.boundary)},[conflict?.boundary]);
 const deviationPoint=hasTransitions && !pending ? conflict?.point??fillDeviation(failure??preview.failure)?.point : undefined;
 useEffect(()=>{
  if(!curveKind||!validRevision)return;
  onCurveInputs({kind:curveKind,members:curveMembers,deviationPoint,documentId:view.document.id,versionId:base,
   report:pause=>setPausedBoundary(pause?boundaryToken:undefined)});
  return ()=>onCurveInputs();
 },[curveKind,boundaryToken,onCurveInputs,base,validRevision,deviationPoint?.join(",")]);
 const feedback=useFeatureDialogFeedback(failure??preview.notificationFailure??(!validRevision&&!saving?new CommandInputError('模型已改变，请重新打开命令'):undefined),geometryNames[kind],problem,preview.repairRequired,preview.retry);
 const fields=geometryFields(draft.geometry!),mainFields=fields.filter(f=>!f.slot.startsWith("geometry:tension:"));
 const fieldInput=(field:typeof fields[number])=><CommandField key={field.slot} label={field.label+(field.unit?`（${field.unit==='mm'?unit:field.unit}）`:'')} width="expression"><ParameterReferenceInput value={values[field.slot]??String(field.unit==='mm'?millimetersToDisplayLength(field.value,unit):field.value)} parameters={view.part?.parameters??[]} unit={field.unit==='mm'?unit:undefined} onChange={v=>{if(kind==='RESIZE_BORE')editedDiameter.current=true;setValues(old=>({...old,[field.slot]:v}))}} onBlur={()=>{setCommitted({...values});setFailure(undefined);feedback.reportValidation()}}/></CommandField>;
 const reverse=(field:string)=>change(f=>{const d=f.geometry!,value=field.startsWith('input:')?d.inputs![Number(field.split(':')[1])]:refs.find(r=>r.key===field)?.input?structuredClone(refs.find(r=>r.key===field)!.input):undefined;if(value){value.reversed=!value.reversed;if(field.startsWith('input:'))d.inputs![Number(field.split(':')[1])]=value;else setGeometryReference(f,field,value)}});
 const boundaryFor=(input:GeometricInput)=>draft.geometry!.surface?.boundaries?.find(c=>geometryInputIdentity(c.boundary)===geometryInputIdentity(input));
 const selectBoundary=(input:GeometricInput)=>{
  const control=boundaryFor(input);
  if(!control)return;
  setPicking(kind==='SURFACE_FILL'?'input:0':undefined);
  setActiveBoundary(control.id===activeBoundary?undefined:control.id);
  form.select?.(inputVisuals(input));
 };
 const referenceField=(field:ReferenceField,visual?:SelectionItem)=><FeaturePickField compact key={field.key} label={field.label} error={field.input&&!geometryInputAvailable(view,field.input)?'来源不可用':undefined} value={geometryInputName(view,field.input)} selected={!!field.input} active={picking===field.key} onActivate={()=>setPicking(field.key)} onClear={field.input?()=>change(f=>{setGeometryReference(f,field.key)}):undefined} onSelect={visual?()=>form.select?.([visual]):undefined} selections={visual?[visual]:field.input?inputVisuals(field.input):undefined} actions={field.input&&(['curve','direction','axis'].includes(field.role)||field.key.startsWith('boundary-support:')&&(kind!=='SURFACE_FILL'||inputs.length===4))?<Button size="small" type={field.input.reversed?'primary':'text'} aria-pressed={!!field.input.reversed} onClick={()=>reverse(field.key)}>反向</Button>:undefined}/>;
 return <CommandDialog setPreviewField={preview.setPreviewField} id="geometry-feature" open size={['SPLINE','SECTION_SOLID','SURFACE_LOFT','SURFACE_BLEND','SURFACE_BOUNDARY','SURFACE_FILL'].includes(kind)?'M':'S'} title={`${feature.id?'编辑':''}${geometryNames[kind]}`} onClose={onClose} onCancelPick={()=>{if(!picking)return false;setPicking();return true}} commandStatus={<CommandStatus pending={pending>0||preview.pending} onRetry={preview.retry}/>} confirmLoading={saving} confirmDisabled={unchangedDiameter||!!problem||missing||!preview.ready||pending>0||!validRevision||JSON.stringify(values)!==JSON.stringify(committed)} onConfirm={async()=>{if(!input||!preview.ready||saving)return;setSaving(true);try{await onApply({...input,previewId:(await preview.ensure()).previewId});onClose()}catch(error){setFailure(error);setSaving(false)}}}>
  <fieldset disabled={saving} className="feature-input-fields geometric-feature-fields" onBlurCapture={feedback.onBlurCapture}>
   {roles.map((role,index)=><FeaturePickField compact key={index} label={role.label} error={!multiple&&inputs[index]&&!geometryInputAvailable(view,inputs[index])?'来源不可用':undefined} value={multiple?`${inputs.length} 项`:geometryInputName(view,inputs[index])} active={picking===`input:${index}`} selected={multiple?!!inputs.length:!!inputs[index]} mode={multiple?'ordered':'single'} onActivate={()=>setPicking(`input:${index}`)} onClear={inputs[index]?()=>change(f=>{if(multiple)f.geometry!.inputs=[];else delete f.geometry!.inputs![index]}):undefined} items={multiple?inputs.map((i,n)=>({key:geometryInputIdentity(i),value:geometryInputName(view,i),...(kind==='SURFACE_FILL'?{selections:inputVisuals(i),active:activeBoundary===draft.geometry!.surface?.boundaries?.[n]?.id,onSelect:()=>selectBoundary(i),detail:draft.geometry!.surface?.boundaries?.[n]?.continuity!=='G0'?draft.geometry!.surface?.boundaries?.[n]?.continuity:undefined}:{}),error:!geometryInputAvailable(view,i),onClear:()=>change(f=>{f.geometry!.inputs!.splice(n,1)}),actions:<><Button size="small" type={i.reversed?'primary':'text'} onClick={()=>reverse(`input:${n}`)}>反向</Button>{(kind==='SURFACE_LOFT'||kind==='SECTION_SOLID')&&<><Button size="small" type="text" aria-label={`上移截面 ${n+1}`} disabled={n===0} onClick={()=>change(f=>{const list=f.geometry!.inputs!;[list[n-1],list[n]]=[list[n],list[n-1]]})}>上移</Button><Button size="small" type="text" aria-label={`下移截面 ${n+1}`} disabled={n===inputs.length-1} onClick={()=>change(f=>{const list=f.geometry!.inputs!;[list[n+1],list[n]]=[list[n],list[n+1]]})}>下移</Button></>}</>})):undefined} onSelect={hasTransitions&&!multiple&&inputs[index]?()=>selectBoundary(inputs[index]):undefined}
     actions={!directFaceKind(kind)&&!multiple&&inputs[index]&&inputs[index].kind!=='PLANE'?<>
       {hasTransitions&&<Button size="small" type="text" icon={<SlidersOutlined/>} aria-label={`设置${role.label}过渡`} title="边界过渡" aria-pressed={!!activeBoundary&&activeBoundary===boundaryFor(inputs[index])?.id} onClick={()=>selectBoundary(inputs[index])}>{boundaryFor(inputs[index])?.continuity!=='G0'&&boundaryFor(inputs[index])?.continuity}</Button>}
       <Button size="small" type={inputs[index].reversed?'primary':'text'} onClick={()=>reverse(`input:${index}`)}>反向</Button></>:undefined}/>)}
   {kind!=='SPLINE'&&draft.geometry!.curve?.points.map((p,index)=><FeaturePickField compact key={p.id} label={kind==='LINE'?(index?'终点':'起点'):'圆心'} value={geometryInputName(view,pointInput(p))} selected={!!pointInput(p)} active={picking===`point:${p.id}`} onActivate={()=>setPicking(`point:${p.id}`)} onClear={pointInput(p)?()=>change(f=>{const point=f.geometry!.curve!.points.find(q=>q.id===p.id)!;delete point.pointId;delete point.reference}):undefined}/>)}
   {kind==='SPLINE'&&<>
    <CommandField label="样条方式"><Segmented<'FIT'|'CONTROL'> value={splineMode} options={[{label:'插值点',value:'FIT'},{label:'控制点',value:'CONTROL'}]} onChange={mode=>{setSplineMode(mode);change(f=>splineControlMode(f.geometry!,mode==='CONTROL'))}}/></CommandField>
    <FeaturePickField compact label="点列" mode="ordered" active={picking==='points'&&pointEdit.kind==='append'} selected={!!draft.geometry!.curve!.points.length} onActivate={()=>setPicking('points')} items={draft.geometry!.curve!.points.map((p,index)=>({key:p.id,actionLabel:`点 ${index+1}`,value:geometryInputName(view,pointInput(p)),active:picking===`point:${p.id}`||picking==='points'&&'id'in pointEdit&&pointEdit.id===p.id,onActivate:()=>setPicking(`point:${p.id}`),onClear:()=>change(f=>{const c=f.geometry!.curve!,at=c.points.findIndex(q=>q.id===p.id);c.points.splice(at,1);c.weights?.splice(at,1);splineControlMode(f.geometry!,splineMode==='CONTROL')}),selections:pointInput(p)?[visuals.current.get(geometryInputIdentity(pointInput(p)!))!].filter(Boolean):[],actions:<><Button size="small" type="text" aria-label={`在点 ${index+1} 前插入`} onClick={()=>setPicking('points',{kind:'before',id:p.id})}>插前</Button><Button size="small" type="text" aria-label={`在点 ${index+1} 后插入`} onClick={()=>setPicking('points',{kind:'after',id:p.id})}>插后</Button></>}))}/>
    {splineMode==='CONTROL'?<CommandField label="次数"><InputNumber min={1} max={Math.max(1,Math.min(25,draft.geometry!.curve!.points.length-1))} value={draft.geometry!.curve!.degree??3} onChange={n=>change(f=>splineControlMode(f.geometry!,true,n??3))}/></CommandField>:<CommandField label="闭合"><Switch aria-label="闭合样条" disabled={draft.geometry!.curve!.points.length<3} checked={draft.geometry!.curve!.closed} onChange={closed=>change(f=>{f.geometry!.curve!.closed=closed})}/></CommandField>}
   </>}
   {referenceFields(draft).map(f=>referenceField(f))}
   {hasTransitions?<SurfaceTransitionFields view={view} feature={draft} active={picking?.startsWith('boundary-support:')?picking.slice(17):activeBoundary} focus={id=>{if(picking?.startsWith('boundary-support:'))setPicking();setActiveBoundary(id)}} change={change} previewReady={!!preview.previewId} command={input} highlight={(i,visual)=>{if(visual)visuals.current.set(geometryInputIdentity(i),visual);form.select?.(inputVisuals(i))}} support={(c,visual)=>referenceField({key:`boundary-support:${c.id}`,label:'支撑',role:'surface',input:c.support},visual)} tension={id=>{const f=fields.find(f=>f.slot===`geometry:tension:${id}`);return f?fieldInput(f):null}}/>:<SurfaceControlFields onSelectInput={input=>form.select?.(inputVisuals(input))} activeField={picking} view={view} feature={draft} change={change} renderPick={referenceField}/>}
   {kind==='SURFACE_SWEEP'&&!draft.geometry!.surface?.guide&&<CommandField label="截面姿态"><Segmented<'CORRECTED_FRENET'|'FRENET'> value={draft.geometry!.surface!.frameMode==='FRENET'?'FRENET':'CORRECTED_FRENET'} options={[{label:'修正标架',value:'CORRECTED_FRENET'},{label:'曲率标架',value:'FRENET'}]} onChange={frameMode=>change(f=>{f.geometry!.surface!.frameMode=frameMode})}/></CommandField>}
   {(kind==='SURFACE_LOFT'||kind==='SECTION_SOLID')&&<CommandField label="直纹"><Switch aria-label="直纹曲面" disabled={!!(draft.geometry!.surface!.spine||draft.geometry!.surface!.guide)} checked={draft.geometry!.surface!.ruled} onChange={ruled=>change(f=>{f.geometry!.surface!.ruled=ruled})}/></CommandField>}
   {diameter!==undefined&&<CommandField label={kind==='RESIZE_SHAFT'?'当前轴径':'当前孔径'} width="content">
    <span>⌀{Number(millimetersToDisplayLength(diameter,unit).toPrecision(9))} {unit}</span>
    {autoDiameter&&<small>{unchangedDiameter?'请输入不同的目标直径':kind==='RESIZE_SHAFT'?operation==='ADD'?'扩大轴径':'缩小轴径':operation==='ADD'?'缩小孔径':'扩大孔径'}</small>}
   </CommandField>}
   {mainFields.length===1?fieldInput(mainFields[0]):mainFields.length>1&&<CommandGroup label="参数">{mainFields.map(fieldInput)}</CommandGroup>}
   {kind==='EXTEND'&&<CommandField label="延伸端"><Segmented<'START'|'END'|'BOTH'> value={draft.geometry!.parameters.side} options={[{label:'起点',value:'START'},{label:'终点',value:'END'},{label:'两端',value:'BOTH'}]} onChange={side=>change(f=>{f.geometry!.parameters.side=side})}/></CommandField>}
   {geometryBodyKind(kind)&&!autoDiameter&&<><CommandField label="实体操作"><Segmented value={draft.operation} options={directFaceKind(kind)?[{label:kind==='RESIZE_BORE'?'缩小':kind==='RESIZE_SHAFT'?'扩大':'向外',value:'ADD'},{label:kind==='RESIZE_BORE'?'扩大':kind==='RESIZE_SHAFT'?'缩小':'向内',value:'REMOVE'}]:[...(!feature.id?[{label:'新实体',value:'NEW_BODY'}]:[]),{label:'添加',value:'ADD'},{label:'切除',value:'REMOVE'},{label:'交集',value:'INTERSECT'}]} onChange={operation=>{change(f=>{f.operation=operation as Feature['operation']});if(operation!=='NEW_BODY'&&!directFaceKind(kind)&&!draft.bodyId)setPicking('body')}}/></CommandField>{draft.operation!=='NEW_BODY'&&!directFaceKind(kind)&&<FeaturePickField compact label="目标实体" value={view.part?.bodies.find(b=>b.id===draft.bodyId)?.name??'未选择'} active={picking==='body'} disabled={!!feature.id} selected={!!draft.bodyId} onActivate={()=>setPicking('body')} onClear={!feature.id&&draft.bodyId?()=>change(f=>{delete f.bodyId}):undefined}/>}</>}
  {feedback.localMessage&&<div className="command-field-error" role="alert">{feedback.localMessage}</div>}
  </fieldset>
 </CommandDialog>
}

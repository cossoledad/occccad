import type {FeatureSelectionSession} from '../../cad/interaction/feature-selection';
import {FeaturePickField} from './feature-pick-field';
import {commandForView} from '../../api/context-edit-scope';
import {Button,InputNumber,Segmented} from 'antd';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Artifact,DocumentView,Feature,SelectionItem,SketchConstraint,SketchEntity} from '../../types';
import {CommandField,CommandStatus,CommandVector} from '../../cad/overlay/command-form';
import {CommandDialog} from '../../cad/overlay/floating-panel';
import {displayLengthToMillimeters,millimetersToDisplayLength,type DisplayLengthUnit} from '../../state/ui-preferences';
import {randomUUID} from '../../utils/random-uuid';
import {useFeatureDialogFeedback} from './use-feature-dialog-feedback';
import {useFeaturePreview} from './use-feature-preview';

type Template={version:1;name:string;entities:SketchEntity[];constraints?:SketchConstraint[];length:number;length2?:number;extent:'FINITE'|'SYMMETRIC'|'TWO_SIDED';reversed?:boolean};
type Props={onSelectionSession:(session?:FeatureSelectionSession)=>void;occurrencePath?:string;view:DocumentView;unit:DisplayLengthUnit;onClose:()=>void;onPreview:(a?:Artifact,op?:Feature['operation'])=>void;onApply:(input:Record<string,unknown>)=>Promise<unknown>};

function hasLocalReferences(c:SketchConstraint) {
  return Array.isArray(c.references)&&c.references.every(r=>r?.target==='ENTITY'||
    (['PARALLEL','PERPENDICULAR'].includes(c.kind)&&(r?.target==='SKETCH_X_AXIS'||r?.target==='SKETCH_Y_AXIS')));
}

function capture(f:Feature,sk:Feature['sketch']):Template|undefined {
  const extent=f.extent??'FINITE';
  if(!['PAD','LINEAR_EXTRUDE'].includes(f.type.toUpperCase())||!sk||f.evaluationStatus||f.thinWall||f.startOffset||f.endOffset||
     f.profileSelection?.mode==='REGIONS'||f.profileMemberSlot!=null||!f.length||!['FINITE','SYMMETRIC','TWO_SIDED'].includes(extent)||
     sk.externalGeometry?.length||sk.patterns?.length||sk.offsets?.length||!sk.entities.length||sk.entities.length>256||
     sk.entities.some(e=>e.createdByOperationId||e.sourceEntityId)||sk.constraints?.some(c=>!hasLocalReferences(c)))return;
  return {version:1,name:f.name||'拉伸',entities:sk.entities,constraints:sk.constraints?.map(({parameterId:_,...c})=>c),
    length:f.length,length2:extent==='TWO_SIDED'?f.length2:undefined,extent:extent as Template['extent'],reversed:f.reversed};
}

function readTemplate(value:unknown):Template {
  const t=value as Partial<Template>|null;
  if(!t||t.version!==1||typeof t.name!=='string'||t.name.length>256||!Array.isArray(t.entities)||!t.entities.length||t.entities.length>256||
    !t.entities.every(e=>e&&typeof e.id==='string'&&typeof e.kind==='string'&&!e.createdByOperationId&&!e.sourceEntityId)||
    (t.constraints!=null&&(!Array.isArray(t.constraints)||t.constraints.length>1024||!t.constraints.every(c=>c&&hasLocalReferences(c))))||
    !Number.isFinite(t.length)||!(t.length!>0)||!['FINITE','SYMMETRIC','TWO_SIDED'].includes(t.extent??'')||
    (t.extent==='TWO_SIDED'&&!(Number.isFinite(t.length2)&&t.length2!>0)))throw new Error('文件中缺少有效的轮廓拉伸模板');
  return t as Template;
}

export function ProfileTemplateEditor({view,unit,onClose,onApply,onPreview,onSelectionSession,occurrencePath}:Props){
  const part=view.part!;
  const [requestId]=useState(randomUUID), [base]=useState(view.document.versionId);
  const [picking,setPicking]=useState<'source'|'plane'|'body'|undefined>('source');
  const loadGeneration=useRef(0);
  useEffect(()=>()=>{loadGeneration.current++},[]);
  const [source,setSource]=useState<string>(),[fileTemplate,setFileTemplate]=useState<Template>();
  const [plane,setPlane]=useState<string|undefined>(part.datumPlanes.find(d=>d.plane==='XY'&&!d.evaluationStatus)?.id??part.datumPlanes.find(d=>!d.evaluationStatus)?.id);
  const [body,setBody]=useState<string|undefined>(part.activeBodyId),[operation,setOperation]=useState<'NEW_BODY'|'ADD'|'REMOVE'>('NEW_BODY');
  const [u,setU]=useState<number|null>(0),[v,setV]=useState<number|null>(0),[height,setHeight]=useState<number|null>(null);
  const [saving,setSaving]=useState(false),[failure,setFailure]=useState<unknown>();
  const file=useRef<HTMLInputElement>(null);
  const localOptions=useMemo(()=>{
    const profiles=new Map(part.features.map(f=>[f.id,f.sketch]));
    return part.features.flatMap(f=>{
      const template=f.profile?capture(f,profiles.get(f.profile)):undefined;
      return template?[{value:f.id,label:template.name,template}]:[];
    });
  },[part.features]);
  const options=fileTemplate?[...localOptions,{value:'file',label:fileTemplate.name,template:fileTemplate}]:localOptions;
  const select=(id:string,t:Template)=>{loadGeneration.current++;setSource(id);setHeight(t.length);setFailure(undefined)};
  const selected=options.find(o=>o.value===source)?.template;
  useEffect(()=>{
    if(!picking||saving||base!==view.document.versionId)return;
    const key=(item:SelectionItem)=>picking==='plane'?(item.kind==='plane'?item.datumPlane?.id??item.entityId??item.id:undefined):
      picking==='body'?item.bodyId:('featureId' in item?item.featureId:undefined)??item.entityId??item.id;
    const accept=(item:SelectionItem)=>{
      if((item.ownerDocumentId??item.documentId)!==view.document.id || (item.occurrencePath??'')!==(occurrencePath??'') || (item.versionId&&item.versionId!==base))return false;
      const id=key(item);
      return picking==='source'?localOptions.some(o=>o.value===id):picking==='plane'?part.datumPlanes.some(d=>d.id===id&&!d.evaluationStatus):part.bodies.some(b=>b.id===id&&!!b.geometryKey);
    };
    onSelectionSession({seedEnabled:true,seedSlot:picking,role:picking==='plane'?'plane':picking==='body'?'body':'geometry',documentId:view.document.id,versionId:base,occurrencePath,selections:[],accept,onPick:item=>{
      if(!accept(item))return;
      const id=key(item)!;
      if(picking==='plane'){setPlane(id);setPicking(undefined);}
      else if(picking==='body'){setBody(id);setPicking(undefined);}
      else {select(id,localOptions.find(o=>o.value===id)!.template);setPicking('plane');}
    }});
    return ()=>onSelectionSession();
  },[picking,saving,base,view.document.versionId,localOptions,onSelectionSession,occurrencePath]);
  const featureTemplate=selected&&height!=null&&height>0?{...selected,length:height}:undefined;
  const input=featureTemplate&&plane&&body&&(operation==='NEW_BODY'||part.bodies.some(b=>b.id===body&&b.geometryKey))&&u!=null&&v!=null&&base===view.document.versionId?
    {...commandForView(view,{}),type:'PLACE_FEATURE_TEMPLATE',requestId,featureTemplate,bodyId:body,datumPlaneId:plane,operation,
      templateOrigin:{x:u,y:v}}:undefined;
  const preview=useFeaturePreview(view.document.id,base,input,operation,onPreview);
  useFeatureDialogFeedback(failure??preview.notificationFailure,'特征模板',undefined,preview.repairRequired,preview.retry);
  const load=async(f:File)=>{
    const generation=++loadGeneration.current;
    try{if(f.size>2*1024*1024)throw new Error('模板文件超过 2 MiB');
      const t=readTemplate(JSON.parse(await f.text()));if(generation!==loadGeneration.current)return;setFileTemplate(t);select('file',t);setPicking('plane');
    }catch(err){if(generation===loadGeneration.current)setFailure(err)}
  };
  const save=()=>{
    if(!featureTemplate)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(featureTemplate,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=featureTemplate.name+'.occcad-feature.json';a.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <CommandDialog id="profile-template" open size="S" title="特征模板" onClose={onClose} onCancelPick={()=>{if(!picking)return false;setPicking(undefined);return true}}
    setPreviewField={preview.setPreviewField} commandStatus={<CommandStatus pending={preview.pending} onRetry={preview.retry}/>}
    confirmDisabled={!input||!preview.ready} confirmLoading={saving} onConfirm={async()=>{
      if(!input||!preview.ready||saving)return;
      setSaving(true);
      try{await onApply({...input,previewId:(await preview.ensure()).previewId});onClose()}
      catch(err){setFailure(err);setSaving(false)}
    }}>
    <fieldset disabled={saving} className="feature-input-fields">
      <FeaturePickField compact label="模板来源" active={picking==='source'} selected={!!selected} value={selected?.name??'选择轮廓拉伸'} onActivate={()=>setPicking('source')} onClear={selected?()=>{loadGeneration.current++;setSource(undefined);setHeight(null);setPicking('source')}:undefined}
        actions={<><Button size="small" type="text" onClick={()=>file.current?.click()}>打开文件</Button><Button size="small" type="text" disabled={!featureTemplate} onClick={save}>导出模板</Button></>}/>
      <input hidden ref={file} type="file" accept=".json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void load(f)}}/>
      <FeaturePickField compact label="放置平面" active={picking==='plane'} selected={!!plane} value={part.datumPlanes.find(d=>d.id===plane)?.name??'选择基准面'} onActivate={()=>setPicking('plane')} onClear={()=>{setPlane(undefined);setPicking('plane')}}/>
      <CommandField label="实体操作" width="content"><Segmented<'NEW_BODY'|'ADD'|'REMOVE'> aria-label="模板结果" value={operation} onChange={op=>{setOperation(op);setPicking(op==='NEW_BODY'?'plane':'body')}} options={[{value:'NEW_BODY',label:'新实体'},{value:'ADD',label:'加料'},{value:'REMOVE',label:'切除'}]}/></CommandField>
      {operation!=='NEW_BODY'&&<FeaturePickField compact label="目标实体" active={picking==='body'} selected={!!body} value={part.bodies.find(b=>b.id===body)?.name??'选择实体'} onActivate={()=>setPicking('body')} onClear={()=>{setBody(undefined);setPicking('body')}}/>}
      <CommandVector label={`平移 (${unit})`}>{([['U',u,setU],['V',v,setV]] as const).map(([label,value,set])=><CommandField key={label} label={label} width="coordinate"><InputNumber aria-label={`平移 ${label}`} value={value==null?null:millimetersToDisplayLength(value,unit)} onChange={n=>set(n==null?null:displayLengthToMillimeters(n,unit))}/></CommandField>)}</CommandVector>
      <CommandField label="拉伸长度" width="number" unit={unit}><InputNumber aria-label="拉伸长度" value={height==null?null:millimetersToDisplayLength(height,unit)} onChange={n=>setHeight(n==null?null:displayLengthToMillimeters(n,unit))}/></CommandField>
    </fieldset>
  </CommandDialog>
}

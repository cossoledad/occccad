import {Button,InputNumber,Select,Space} from 'antd';
import {useMemo,useRef,useState} from 'react';
import type {Artifact,DocumentView,Feature,SketchConstraint,SketchEntity} from '../../types';
import {CommandField,CommandStatus} from '../../cad/overlay/command-form';
import {CommandDialog} from '../../cad/overlay/floating-panel';
import {displayLengthToMillimeters,millimetersToDisplayLength,type DisplayLengthUnit} from '../../state/ui-preferences';
import {randomUUID} from '../../utils/random-uuid';
import {useFeatureDialogFeedback} from './use-feature-dialog-feedback';
import {useFeaturePreview} from './use-feature-preview';

type Template={version:1;name:string;entities:SketchEntity[];constraints?:SketchConstraint[];length:number;length2?:number;extent:'FINITE'|'SYMMETRIC'|'TWO_SIDED';reversed?:boolean};
type Props={view:DocumentView;unit:DisplayLengthUnit;onClose:()=>void;onPreview:(a?:Artifact,op?:Feature['operation'])=>void;onApply:(input:Record<string,unknown>)=>Promise<unknown>};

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

export function ProfileTemplateEditor({view,unit,onClose,onApply,onPreview}:Props){
  const part=view.part!;
  const [requestId]=useState(randomUUID), [base]=useState(view.document.versionId);
  const [source,setSource]=useState<string>(),[fileTemplate,setFileTemplate]=useState<Template>();
  const [plane,setPlane]=useState(part.datumPlanes.find(d=>d.plane==='XY')?.id??part.datumPlanes[0]?.id);
  const [body,setBody]=useState(part.activeBodyId),[operation,setOperation]=useState<'NEW_BODY'|'ADD'|'REMOVE'>('NEW_BODY');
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
  const select=(id:string,t:Template)=>{setSource(id);setHeight(millimetersToDisplayLength(t.length,unit));setFailure(undefined)};
  const selected=options.find(o=>o.value===source)?.template;
  const featureTemplate=selected&&height!=null&&height>0?{...selected,length:displayLengthToMillimeters(height,unit)}:undefined;
  const input=featureTemplate&&plane&&body&&u!=null&&v!=null&&base===view.document.versionId?
    {type:'PLACE_FEATURE_TEMPLATE',requestId,featureTemplate,bodyId:body,datumPlaneId:plane,operation,
      templateOrigin:{x:displayLengthToMillimeters(u,unit),y:displayLengthToMillimeters(v,unit)}}:undefined;
  const preview=useFeaturePreview(view.document.id,base,input,operation,onPreview);
  useFeatureDialogFeedback(failure??preview.failure,'特征模板',undefined,preview.repairRequired,preview.retry);
  const load=async(f:File)=>{
    try{if(f.size>2*1024*1024)throw new Error('模板文件超过 2 MiB');
      const t=readTemplate(JSON.parse(await f.text()));setFileTemplate(t);select('file',t);
    }catch(err){setFailure(err)}
  };
  const save=()=>{
    if(!featureTemplate)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(featureTemplate,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=featureTemplate.name+'.occcad-feature.json';a.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <CommandDialog id="profile-template" open size="S" title="特征模板" onClose={onClose}
    setPreviewField={preview.setPreviewField} commandStatus={<CommandStatus pending={preview.pending} onRetry={preview.retry}/>}
    confirmDisabled={!input||!preview.ready} confirmLoading={saving} onConfirm={async()=>{
      if(!input||!preview.ready||saving)return;
      setSaving(true);
      try{await onApply({...input,previewId:(await preview.ensure()).previewId});onClose()}
      catch(err){setFailure(err);setSaving(false)}
    }}>
    <fieldset disabled={saving} className="feature-input-fields">
      <CommandField label="模板来源"><Select aria-label="模板来源" placeholder="选择轮廓拉伸" value={source} options={options}
        onChange={id=>select(id,options.find(o=>o.value===id)!.template)}/></CommandField>
      <Space><Button size="small" onClick={()=>file.current?.click()}>打开文件</Button><Button size="small" disabled={!featureTemplate} onClick={save}>导出模板</Button></Space>
      <input hidden ref={file} type="file" accept=".json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void load(f)}}/>
      <CommandField label="放置平面"><Select aria-label="放置平面" value={plane} onChange={setPlane} options={part.datumPlanes.filter(d=>!d.evaluationStatus).map(d=>({value:d.id,label:d.name}))}/></CommandField>
      <CommandField label="结果"><Select aria-label="模板结果" value={operation} onChange={setOperation} options={[{value:'NEW_BODY',label:'新实体'},{value:'ADD',label:'加料'},{value:'REMOVE',label:'切除'}]}/></CommandField>
      {operation!=='NEW_BODY'&&<CommandField label="目标实体"><Select aria-label="目标实体" value={body} onChange={setBody} options={part.bodies.map(b=>({value:b.id,label:b.name}))}/></CommandField>}
      <CommandField label="平移 U" unit={unit}><InputNumber aria-label="平移 U" value={u} onChange={setU}/></CommandField>
      <CommandField label="平移 V" unit={unit}><InputNumber aria-label="平移 V" value={v} onChange={setV}/></CommandField>
      <CommandField label="拉伸长度" unit={unit}><InputNumber aria-label="拉伸长度" value={height} onChange={setHeight}/></CommandField>
    </fieldset>
  </CommandDialog>
}

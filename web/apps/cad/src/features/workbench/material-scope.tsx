import {Checkbox,Select} from "antd";
import type {CommandPreview,DocumentView,Feature,MaterialScope} from "../../types";
import {CommandField} from "../../cad/overlay/command-form";
import {booleanInputStages} from "./solid-feature-model";

export function MaterialScopeField({view,feature,upstream,result,onChange}:{
 view:DocumentView;feature:Feature;upstream:Feature[];result?:CommandPreview;onChange:(scope?:MaterialScope)=>void;
}){
 const owner=feature.bodyId,scope=feature.materialScope;
 const stocks=new Set(booleanInputStages(upstream).map(f=>f.bodyId));
 const tools=new Set([...upstream.filter(f=>f.type==="BOOLEAN"&&!f.suppressed&&!f.keepTools),feature].flatMap(f=>f.tools?.map(t=>t.bodyId)??[]));
 const candidates=view.part!.bodies.filter(b=>stocks.has(b.id)&&!tools.has(b.id));
 if(!owner||(!scope&&(candidates.length<2||!stocks.has(owner))))return null;
 const names=(ids:string[])=>ids.map(id=>view.part!.bodies.find(b=>b.id===id)?.name??"失效实体").join("、");
 const ids=scope?.bodyIds??[owner];
 const change=result?.memberChanges?.find(c=>c.role==="加工实体"&&(!feature.id||c.featureId===feature.id));
 const previous=view.part!.features.filter(f=>feature.id&&(f.id===feature.id&&f.materialScope||f.scopeOwnerId===feature.id)&&!f.scopeSkipped&&!f.suppressed).map(f=>f.bodyId!);
 const targets=[...new Set([...previous,...(change?.added??[])])].filter(id=>!change?.removed?.includes(id));
 return <>
  <CommandField label="加工范围" width="content"><Select aria-label="加工范围" style={{minWidth:150}} value={scope?.mode??"CURRENT"}
   options={[{value:"CURRENT",label:"当前实体"},{value:"SELECTED",label:"指定实体"},{value:"INTERSECTING",label:"所有相交实体"}]}
   onChange={mode=>onChange(mode==="CURRENT"?undefined:mode==="SELECTED"?{mode,bodyIds:[owner]}:{mode:"INTERSECTING"})}/></CommandField>
  {scope?.mode==="SELECTED"&&<Checkbox.Group aria-label="指定加工实体" value={ids} options={candidates.map(b=>({value:b.id,label:b.name,disabled:b.id===owner}))}
    onChange={values=>onChange({mode:"SELECTED",bodyIds:[...new Set([owner,...values.map(String)])]})}/>}
  {scope?.mode==="INTERSECTING"&&<small>仅跟随本步骤之前有材料相交的实体。</small>}
  {scope&&result&&<small role="status">加工 {targets.length} 个实体 · {names(targets)}
    {!!feature.id&&change?.added?.length?" · 新增 "+names(change.added):""}
    {change?.removed?.length?" · 移除 "+names(change.removed):""}</small>}
 </>;
}

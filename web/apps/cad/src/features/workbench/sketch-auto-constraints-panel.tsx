import {Button,Checkbox,InputNumber,Space,Tag} from 'antd';
import {useEffect,useMemo,useState} from 'react';
import {batchLimit,checkRelationSolve,inferSketchRelations} from '../../cad/sketch/sketch-auto-constraints';
import {changedSketchCurves,geometryName} from '../../cad/sketch/sketch-diagnostics';
import {constraintDefinition} from '../../cad/sketch/sketch-constraint-definition';
import type {SketchOperation} from '../../types';
import {randomUUID} from '../../utils/random-uuid';
import {useSketchProposal,type SketchReviewProps} from './sketch-proposal';
import './sketch-review.css';

export function SketchAutoConstraints(props:SketchReviewProps){
 const {feature,revision,port,locate,canEdit}=props, sketch=feature.sketch!;
 const preselected=port.selected.filter(id=>sketch.entities.some(e=>e.id===id));
 // Locating a row updates global selection. Freeze the inference scope until
 // the engineer explicitly chooses a different selection.
 const [scope,setScope]=useState(()=>preselected);
 const [linear,setLinear]=useState<number|null>(.05),[angular,setAngular]=useState<number|null>(1);
 const [excluded,setExcluded]=useState<Set<string>>(()=>new Set());
 const [hidden,setHidden]=useState<Set<string>>(()=>new Set());
 const {candidate,solved,error,pending,busy,reset,preview,apply,inspect}=useSketchProposal(props);
 const {items,limited}=useMemo(()=>inferSketchRelations(sketch,scope,linear??-1,angular??-1),[sketch,scope,linear,angular]);
 const kinds=[...new Set(items.map(item=>item.kind))];
 const rows=items.filter(item=>!hidden.has(item.kind));
 const selected=rows.filter(item=>!excluded.has(item.key));
 const result=solved&&checkRelationSolve(solved.solve,sketch.solve.redundantConstraintIds??[]);
 const affected=candidate?.preview.repairRequired??[];
 const blocked=!!result?.blocked||affected.length>0;
 const warnings=new Map<string,string>();
 const names=new Map<string,string>();
 for(const c of sketch.constraints)names.set(c.id,c.name||constraintDefinition(c.kind).label);
 candidate?.repair.operations.forEach((op,i)=>{
  if(op.type!=='ADD_CONSTRAINT')return;
  const row=selected[i];
  if(!row)return;
  names.set(op.constraint.id,constraintDefinition(row.kind).label);
  if(result?.conflicts.includes(op.constraint.id))warnings.set(row.key,'冲突');
  if(result?.redundant.includes(op.constraint.id))warnings.set(row.key,'冗余');
 });
 useEffect(()=>{
  inspect.current(solved&&!blocked?{curves:changedSketchCurves(sketch.entities,solved.entities)}:undefined);
 },[solved,blocked,sketch,inspect]);
 function start(){
  const operations:SketchOperation[]=selected.map(({kind,references})=>({
   type:'ADD_CONSTRAINT',constraint:{id:randomUUID(),kind,references}
  }));
  void preview({label:'自动约束',operations});
 }
 function changeScope(ids:string[]){
  reset();setScope(ids);setExcluded(new Set());setHidden(new Set());
 }
 function toggle(set:Set<string>,key:string){
  reset();
  const next=new Set(set);
  if(next.has(key))next.delete(key);else next.add(key);
  return next;
 }
 return <div className="sk-review">
  <Space wrap>
   <Button size="small" type={scope.length?'default':'primary'} disabled={busy} onClick={()=>changeScope([])}>整张草图</Button>
   <Button size="small" disabled={!preselected.length||busy} onClick={()=>changeScope(preselected)}>仅用当前选择</Button>
   <span>{scope.length?'已限定 '+scope.length+' 个元素':'可见的本地几何'}</span>
  </Space>
  <Space wrap>
   <label>距离容差 <InputNumber size="small" aria-label="距离容差" min={0} step={.01} value={linear} disabled={busy} onChange={v=>{reset();setLinear(v)}}/> mm</label>
   <label>角度容差 <InputNumber size="small" aria-label="角度容差" min={0} max={44} step={.1} value={angular} disabled={busy} onChange={v=>{reset();setAngular(v)}}/> °</label>
  </Space>
  {limited?<div role="alert">范围过大，请在图中选择较少的元素，或减小容差。每次最多检查 256 个元素和 256 条候选。</div>:
   !items.length?<div className="sk-note">没有可添加的关系。可调整容差或选择范围，已有关系会自动略过。</div>:<>
   <Space wrap size={4}>{kinds.map(kind=><Checkbox key={kind} checked={!hidden.has(kind)} disabled={busy}
    onChange={()=>setHidden(toggle(hidden,kind))}>{constraintDefinition(kind).label}</Checkbox>)}</Space>
   <div className="sk-row"><Checkbox checked={!!rows.length&&selected.length===rows.length} disabled={busy||!rows.length}
    indeterminate={selected.length>0&&selected.length<rows.length} onChange={e=>{
     reset();const next=new Set(excluded);
     for(const r of rows)if(e.target.checked)next.delete(r.key);else next.add(r.key);
     setExcluded(next);
    }}>全选当前候选</Checkbox><span>已选 {selected.length} 项</span></div>
   <div className="sk-list" aria-label="约束候选">{rows.map(row=>{
    const ids=row.references.map(r=>r.entityId!);
    const text=ids.map(id=>geometryName(sketch,id)).join('、');
    return <div key={row.key} className="sk-row">
      <Checkbox disabled={busy} checked={!excluded.has(row.key)} onChange={()=>setExcluded(toggle(excluded,row.key))}>
       {constraintDefinition(row.kind).label}
      </Checkbox>
      <button className="sk-link" title="在视图和结构树中定位" onClick={()=>locate(ids,[],revision)}>{text}</button>
      {warnings.has(row.key)?<Tag color="error">{warnings.get(row.key)}</Tag>:<span>{Number(row.deviation.toPrecision(3))} {row.unit}</span>}
    </div>;
   })}</div>
   {selected.length>batchLimit&&<div role="alert">每次最多应用 {batchLimit} 项，请减少勾选。</div>}
   {error&&<div role="alert">{error}</div>}
   {solved&&result&&<div className="sk-note" role="status">
    {result.conflict?'约束冲突，请取消部分勾选。':result.unknown?'未能确定剩余自由度，请调整选择。':
     <>剩余自由度 {sketch.solve.definitionStatus==='UNRESOLVED'?'待确定':sketch.solve.degreesOfFreedom} → {solved.solve.degreesOfFreedom}
      {result.blocked?' · 存在冗余，请减少勾选。':solved.solve.degreesOfFreedom===0?' · 已完全约束':''}</>}
    {[...result.conflicts,...result.redundant].map(id=>sketch.constraints.some(c=>c.id===id)&&
     <Button key={id} type="link" size="small" onClick={()=>locate([],[id],revision)}>{names.get(id)}</Button>)}
    {affected.map(f=><div key={f.featureId}>{f.name} 将失去轮廓，无法应用</div>)}
   </div>}
   <Space wrap>
    <Button type={candidate?'default':'primary'} disabled={!canEdit||busy||!selected.length||selected.length>batchLimit} loading={pending} onClick={start}>预览约束</Button>
    {candidate&&<><Button type="primary" loading={busy} disabled={!canEdit||blocked} onClick={()=>void apply()}>应用 {selected.length} 项约束</Button>
    <Button disabled={busy} onClick={reset}>取消预览</Button></>}
   </Space>
  </>}
 </div>;
}

import {Button,Select,Checkbox,InputNumber,Space,Tag} from 'antd';
import {useEffect,useRef,useMemo,useState} from 'react';
import {batchLimit,checkRelationSolve,inferSketchRelations,locationDimensions,optimizeRelations,type RelationCandidate} from '../../cad/sketch/sketch-auto-constraints';
import {changedSketchCurves,geometryName} from '../../cad/sketch/sketch-diagnostics';
import {constraintDefinition} from '../../cad/sketch/sketch-constraint-definition';
import {engineeringProblem} from '../../cad/command/operation-failure';
import {sketchEntityPoint} from '../../cad/sketch/sketch-geometry';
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
 const [mode,setMode]=useState('geometry'),[datum,setDatum]=useState<string>(),[hover,setHover]=useState<RelationCandidate>();
 const [optimizing,setOptimizing]=useState(false),[message,setMessage]=useState('');
 const job=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>job.current?.abort(),[]);
 const {items,limited}=useMemo(()=>{
  const result=inferSketchRelations(sketch,scope,mode==='exact'?1e-7:linear??-1,mode==='exact'?1e-7:angular??-1,mode!=='exact');
  if(mode==='full'&&!result.limited){
   result.items.push(...locationDimensions(sketch,scope,datum));
   if(result.items.length>256)return {items:[],limited:true};
  }
  return result;
 },[sketch,scope,linear,angular,mode,datum]);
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
  if(hover){
   const curves=sketch.entities.filter(e=>hover.references.some(r=>r.entityId===e.id));
   const points=hover.references.flatMap(r=>{
    const e=curves.find(e=>e.id===r.entityId);
    const p=e&&r.subElement!=='WHOLE'&&r.subElement!=='DIRECTION'&&r.subElement!=='CONTROL'?sketchEntityPoint(e,r.subElement):undefined;
    return p?[{x:p[0],y:p[1]}]:[];
   });
   inspect.current({curves,points});return;
  }
  inspect.current(solved&&!blocked?{curves:changedSketchCurves(sketch.entities,solved.entities)}:undefined);
 },[solved,blocked,sketch,inspect,hover]);
 function operationsFor(rows:RelationCandidate[]):SketchOperation[]{
  return rows.map(({kind,references,value})=>({
   type:'ADD_CONSTRAINT',constraint:{id:randomUUID(),kind,references,...(value===undefined?{}:{value,unit:'mm'})}
  }));
 }
 function start(){setMessage('');void preview({label:'自动约束',operations:operationsFor(selected)})}
 async function recommend(){
  reset();setMessage('');setOptimizing(true);
  const controller=new AbortController();job.current=controller;
  const signal=controller.signal;
  // Reuse each candidate ID across subset trials and the final preview.
  const operations=operationsFor(selected);
  const byRow=new Map(selected.map((row,i)=>[row,operations[i]]));
  const subsetOperations=(rows:RelationCandidate[])=>rows.map(row=>byRow.get(row)!);
  try{
   const result=await optimizeRelations(selected,sketch.solve.degreesOfFreedom,async subset=>{
    const response=await port.preview(subsetOperations(subset),signal);
    const next=response.sketchCandidates?.find(c=>c.featureId===feature.id);
    if(response.baseVersionId!==revision||!next)throw new Error('草图已变化，请重新选择');
    if(response.repairRequired?.length||checkRelationSolve(next.solve,sketch.solve.redundantConstraintIds??[]).blocked)return;
    return next.solve.degreesOfFreedom;
   },signal);
   if(signal.aborted)return;
   if(!result.kept.length){setMessage('本次未找到能减少自由度的可用组合。请调整选择或基准。');return}
   setExcluded(new Set(items.filter(r=>!result.kept.includes(r)).map(r=>r.key)));
   setMessage('保留 '+result.kept.length+' 项，跳过或未检查 '+(selected.length-result.kept.length)+' 项');
   await preview({label:'推荐约束',operations:subsetOperations(result.kept)});
  }catch(e){if(!signal.aborted)setMessage(engineeringProblem(e))}
  finally{if(!signal.aborted)setOptimizing(false)}
 }
 function changeScope(ids:string[]){
  reset();setMessage("");setHover(undefined);setScope(ids);setExcluded(new Set());setHidden(new Set());
 }
 function toggle(set:Set<string>,key:string){
  reset();
  const next=new Set(set);
  if(next.has(key))next.delete(key);else next.add(key);
  return next;
 }
 return <div className="sk-review">
  <div className="sk-row"><strong>剩余自由度 {sketch.solve.definitionStatus==='UNRESOLVED'?'待确定':sketch.solve.degreesOfFreedom}</strong>
   <Select aria-label="自动约束目标" disabled={busy||optimizing} value={mode} onChange={v=>{setMode(v);changeScope(scope)}} options={[{value:'exact',label:'保持现状'},{value:'geometry',label:'识别几何关系'},{value:'full',label:'尝试完全约束'}]}/></div>
  {mode==='full'&&<label>定位基准 <Select style={{minWidth:180}} aria-label="定位基准" disabled={busy||optimizing} value={datum??''} options={[{value:'',label:'草图原点'},...sketch.entities.filter(e=>!e.suppressed&&e.visible!==false&&(e.point||e.center||e.start)).map(e=>({value:e.id,label:geometryName(sketch,e.id)+(e.kind==='LINE'||e.kind==='ARC'||e.kind==='ELLIPTICAL_ARC'?' · 起点':e.center?' · 中心':'')}))]} onChange={v=>{setDatum(v||undefined);changeScope(scope)}}/></label>}
  {optimizing&&<Button onClick={()=>{job.current?.abort();setOptimizing(false);reset()}}>停止推荐</Button>}
  <fieldset disabled={optimizing} className="sk-proposals">
  <Space wrap>
   <Button size="small" type={scope.length?'default':'primary'} disabled={busy||optimizing} onClick={()=>changeScope([])}>整张草图</Button>
   <Button size="small" disabled={!preselected.length||busy} onClick={()=>changeScope(preselected)}>仅用当前选择</Button>
   <span>{scope.length?'已限定 '+scope.length+' 个元素':'可见的本地几何'}</span>
  </Space>
  {mode!=="exact"&&<details><summary>识别容差</summary><Space wrap>
   <label>距离容差 <InputNumber size="small" aria-label="距离容差" min={0} step={.01} value={linear} disabled={busy||optimizing} onChange={v=>{reset();setLinear(v)}}/> mm</label>
   <label>角度容差 <InputNumber size="small" aria-label="角度容差" min={0} max={44} step={.1} value={angular} disabled={busy||optimizing} onChange={v=>{reset();setAngular(v)}}/> °</label>
  </Space></details>}
  {limited?<div role="alert">范围过大，请在图中选择较少的元素，或减小容差。每次最多检查 256 个元素和 256 条候选。</div>:
   !items.length?<div className="sk-note">没有可添加的关系。可调整容差或选择范围，已有关系会自动略过。</div>:<>
   <Space wrap size={4}>{kinds.map(kind=><Checkbox key={kind} checked={!hidden.has(kind)} disabled={busy||optimizing}
    onChange={()=>setHidden(toggle(hidden,kind))}>{constraintDefinition(kind).label}</Checkbox>)}</Space>
   <div className="sk-row"><Checkbox checked={!!rows.length&&selected.length===rows.length} disabled={busy||optimizing||!rows.length}
    indeterminate={selected.length>0&&selected.length<rows.length} onChange={e=>{
     reset();const next=new Set(excluded);
     for(const r of rows)if(e.target.checked)next.delete(r.key);else next.add(r.key);
     setExcluded(next);
    }}>全选当前候选</Checkbox><span>已选 {selected.length} 项</span></div>
   <div className="sk-list" aria-label="约束候选">{rows.map(row=>{
    const ids=row.references.flatMap(r=>r.entityId?[r.entityId]:[]);
    const text=row.references.map(r=>r.entityId?geometryName(sketch,r.entityId)+(r.subElement==='START'?' 起点':r.subElement==='END'?' 终点':r.subElement==='CENTER'?' 中心':''):r.target==='SKETCH_X_AXIS'?'X 轴':r.target==='SKETCH_Y_AXIS'?'Y 轴':'原点').join('、');
    return <div key={row.key} className="sk-row" onMouseEnter={()=>setHover(row)} onMouseLeave={()=>setHover(undefined)}>
      <Checkbox disabled={busy||optimizing} checked={!excluded.has(row.key)} onChange={()=>setExcluded(toggle(excluded,row.key))}>
       {constraintDefinition(row.kind).label}
      </Checkbox>
      <button className="sk-link" title="在视图和结构树中定位" onClick={()=>locate(ids,[],revision)}>{text}</button>
      {warnings.has(row.key)?<Tag color="error">{warnings.get(row.key)}</Tag>:<span>{Number((row.value??row.deviation).toPrecision(5))} {row.unit}</span>}
    </div>;
   })}</div>
   {selected.length>batchLimit&&<div role="alert">每次最多应用 {batchLimit} 项，请减少勾选。</div>}
   {message&&<div role="status">{message}</div>}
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
    <Button disabled={!canEdit||busy||optimizing||pending||!selected.length||sketch.solve.definitionStatus==="UNRESOLVED"||!sketch.solve.degreesOfFreedom} onClick={()=>void recommend()}>推荐组合</Button>
    <Button type={candidate?'default':'primary'} disabled={!canEdit||busy||optimizing||!selected.length||selected.length>batchLimit} loading={pending} onClick={start}>预览约束</Button>
    {candidate&&<><Button type="primary" loading={busy} disabled={!canEdit||blocked} onClick={()=>void apply()}>应用 {selected.length} 项约束</Button>
    <Button disabled={busy||optimizing} onClick={reset}>取消预览</Button></>}
   </Space>
  </>}
  </fieldset>
 </div>;
}

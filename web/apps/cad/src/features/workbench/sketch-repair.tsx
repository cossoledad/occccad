import {ComparisonModes,type ComparisonMode} from "../../cad/overlay/comparison-modes";
import {sketchChain,sketchRoles} from '../../cad/sketch/sketch-links';
import {Button, Select, Space, Tag} from 'antd';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {SketchEntity, SketchGeometryRef, SketchOperation, SketchProfileAnalysis} from '../../types';
import {sampleSketchEntity} from '../../cad/sketch/sketch-geometry';
import {changedSketchCurves,geometryName} from '../../cad/sketch/sketch-diagnostics';
import {useSketchProposal,type SketchReviewProps} from './sketch-proposal';
export type {SketchRepairPort} from './sketch-proposal';
import './sketch-review.css';
import {randomUUID} from '../../utils/random-uuid';

type Issue=SketchProfileAnalysis['issues'][number];
type Repair={label:string; operations:SketchOperation[]};
export function repairOptions(issue:Issue,entities:SketchEntity[],target?:Issue):Repair[]{
 const choices:Repair[]=[];
 for(const id of issue.entityIds){
  const e=entities.find(e=>e.id===id);
  if(!e||issue.code==='PROFILE_HOLE_OPEN')continue;
  choices.push({label:(e.name??"所选几何")+' 转构造',operations:[{type:'UPDATE_ENTITY_ROLE',entityId:id,role:'CONSTRUCTION'}]});
  if(['DUPLICATE_EDGE','DEGENERATE_EDGE'].includes(issue.code))choices.push({label:'删除 '+(e.name??"所选几何"),operations:[{type:'DELETE_ENTITIES',entityIds:[id]}]});
 }
 const a=issue.references?.[0],b=target?.references?.[0],start=issue.position,end=target?.position;
 if(issue.code!=='OPEN_ENDPOINT'||target?.code!=='OPEN_ENDPOINT'||!a?.entityId||!b?.entityId||!start||!end||a.entityId===b.entityId)return choices;
 const join=(x:SketchGeometryRef,y:SketchGeometryRef):SketchOperation=>({type:'ADD_CONSTRAINT',constraint:{id:randomUUID(),kind:'COINCIDENT',references:[x,y]}});
 const id=randomUUID();
 const options:Repair[]=[{label:'端点重合',operations:[join(a,b)]}];
 if(Math.hypot(start.x-end.x,start.y-end.y)>1e-6){
  options.push({label:'补线',operations:[{type:'ADD_ENTITY',entity:{id,kind:'LINE',role:'PROFILE',start,end}},
   join({target:'ENTITY',entityId:id,subElement:'START'},a),join({target:'ENTITY',entityId:id,subElement:'END'},b)]});
  options.push({label:'延伸至目标曲线',operations:[{type:'EXTEND_ENTITY',operationId:randomUUID(),entityIds:[a.entityId],firstReference:a,boundaryIds:[b.entityId],point:end}]});
 }
 return [...options,...choices];
}

function GeometryChange({before,after}:{before:SketchEntity[];after:SketchEntity[]}){
 const [mode,change]=useState<ComparisonMode>("整合对比");
 const layers=[before,after].map(group=>group.map(e=>({id:e.id,role:e.role,points:sampleSketchEntity(e,40)})));
 let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
 for(const layer of layers)for(const line of layer)for(const [u,v] of line.points){
  x=Math.min(x,u);y=Math.min(y,-v);right=Math.max(right,u);bottom=Math.max(bottom,-v);
 }
 const pad=Math.max(right-x,bottom-y,1e-6)*.08;
 if(!Number.isFinite(pad))return null;
 const shared=new Map(layers[0].map(line=>[line.id,JSON.stringify(line)]));
 const unchanged=new Set(layers[1].filter(line=>shared.get(line.id)===JSON.stringify(line)).map(line=>line.id));
 const overlay=mode==="整合对比";
 return <><ComparisonModes value={mode} change={change}/>
 <svg aria-label="修复几何预览" role="img" width="100%" height="142" viewBox={[x-pad,y-pad,right-x+2*pad,bottom-y+2*pad].join(' ')}>
  {layers.map((group,i)=>mode===(i?"更新前":"更新后")?null:<g key={i} fill="none" strokeWidth={1.6}>
   {group.map(line=>{
    const same=overlay&&unchanged.has(line.id);
    if(same&&!i)return null;
    return <polyline vectorEffect="non-scaling-stroke" stroke={same?'#8594a6':!overlay?'#20364c':i?'#00786c':'#b4551a'} strokeDasharray={line.role==='CONSTRUCTION'?'8 4':overlay&&!i?'5 3':undefined} key={line.id} points={line.points.map(([x,y])=>[x,-y].join(',')).join(' ')}/>
   })}
  </g>)}
 </svg></>;
}

const guidance:Record<string,[string,string]>={
 PROFILE_HOLE_OPEN:['内孔断开','孔边未闭合，相关特征已暂停更新。选中开口补齐孔边即可恢复。'],
 OPEN_ENDPOINT:['端点未连接','选择要连接的另一端，可合并端点、补一条线，或延伸到另一条曲线。'],
 BRANCH_POINT:['多条边在此相接','封闭轮廓的每个接头只能连两条边。可将辅助线转为构造线。'],
 DUPLICATE_EDGE:['轮廓边重复','两条边占据相同位置。请选择要删除的边并预览效果。'],
 DEGENERATE_EDGE:['边长过小','这条边太短，无法形成有效轮廓。可删除后重新连接两端。'],
 UNSOLVED_CONNECTION:['接头未对齐','已有重合约束，但端点仍未合拢。请检查冲突约束。'],
 INVALID_REGION:['无法形成有效区域','检查轮廓有无相切、重叠或自交，必要时修剪后重新连接。'],
};

export function SketchRepair(props:SketchReviewProps){
 const {feature,port,revision,canEdit,locate}=props,sketch=feature.sketch!;
 const issues=port.analysis?.issues??[],regions=port.analysis?.regionViews??[];
 const [pickTarget,setPickTarget]=useState(false),[ambiguous,setAmbiguous]=useState<string>();
 const [index,setIndex]=useState(0),[other,setOther]=useState<number>(),[regionId,setRegionId]=useState<string>();
 const {candidate,solved,error,pending,busy,reset,preview,apply,inspect}=useSketchProposal(props);
 const cells=regions;
 const [visible,setVisible]=useState<string[]>([]);
 const region=regions.find(r=>r.id===regionId);
 const issue=region?undefined:issues[index];
 const target=other===undefined?undefined:issues[other];
 const describe=(item:Issue)=>item.references?.map(r=>geometryName(sketch,r.entityId??'')+
   (r.subElement==='START'?' 起点':r.subElement==='END'?' 终点':'')).join('、')||
   item.entityIds.map(id=>geometryName(sketch,id)).join('、');
 const label=(item:Issue)=>guidance[item.code]?.[0]??'轮廓需检查';
 const choices=useMemo(()=>issue?repairOptions(issue,sketch.entities,target):[],[issue,sketch,target]);
 const external=sketch.externalGeometry?.filter(e=>e.status==='UNRESOLVED_EXTERNAL')??[];
 const endpoints=issues.flatMap((row,i)=>{
  if(row.code!=='OPEN_ENDPOINT'||row.entityIds[0]===issue?.entityIds[0]||!row.position||!issue?.position)return [];
  const gap=Math.hypot(row.position.x-issue.position.x,row.position.y-issue.position.y);
  return [{value:i,gap,label:describe(row)+' · '+Number(gap.toPrecision(5))+' mm'}];
 }).sort((a,b)=>a.gap-b.gap);
 function choose(i:number,focus=true){
  setVisible([]);
  reset();setPickTarget(false);setAmbiguous(undefined);setOther(undefined);setRegionId(undefined);setIndex(i);
  if(focus)locate(issues[i].entityIds,[],revision);
 }
 function chooseRegion(id:string,focus=true){
  setVisible([]);
  reset();setPickTarget(false);setAmbiguous(undefined);setOther(undefined);setRegionId(id);
  const match=regions.find(r=>r.id===id);
  if(focus&&match?.entityIds?.length)locate(match.entityIds,[],revision);
 }
 function chooseTarget(i:number){
  if(!issue)return;
  reset();setOther(i);setPickTarget(false);setAmbiguous(undefined);
  locate([...issue.entityIds,...issues[i].entityIds],[],revision);
 }
 // External selection drives the panel without moving the camera back. A
 // shared boundary can belong to several cells, so never pick one by order.
 const selection=JSON.stringify(port.selected);
 const seen=useRef('');
 useEffect(()=>{
  if(busy||seen.current===selection)return;
  seen.current=selection;
  const [first]=port.selected;
  if(pickTarget){
   const matches=endpoints.filter(e=>issues[e.value].entityIds.includes(first));
   if(matches.length===1)chooseTarget(matches[0].value);
   else setAmbiguous(matches.length>1?'这条边的两端都可连接，请在列表中指定起点或终点。':'请选择有未连接端点的另一条边。');
   return;
  }
  if(!first||issue?.entityIds.includes(first)||target?.entityIds.includes(first)||region?.entityIds?.includes(first))return;
  const next=issues.findIndex(row=>row.entityIds.includes(first));
  if(next>=0){choose(next,false);return}
  const matches=regions.filter(r=>r.entityIds?.includes(first));
  if(matches.length===1)chooseRegion(matches[0].id,false);
  else if(region)setRegionId(undefined);
 },[selection,busy,pickTarget]);
 useEffect(()=>{
  inspect.current({region,regions:cells.filter(c=>visible.includes(c.id)),points:[...(issue?.position?[issue.position]:[]),...(target?.position?[target.position]:[])],
    curves:solved?changedSketchCurves(sketch.entities,solved.entities):undefined});
 },[inspect,region,issue,target,sketch,solved,visible,port.analysis]);
 const seed=port.selected[0];
 const chain=seed&&sketchChain(sketch,seed,"continuous");
 const relevant=port.dependents.filter(f=>!region||f.profile!==feature.id||f.profileSelection?.mode!=='REGIONS'||f.profileSelection.regionIds?.includes(region.id));
 const blocked=solved&&(solved.solve.status==='CONFLICTING'||solved.solve.definitionStatus==='UNRESOLVED');
 const firstOpening=issues.findIndex(i=>i.code==='OPEN_ENDPOINT'&&issue?.entityIds.some(id=>i.entityIds.includes(id)));
 return <div className="sk-review">
  <div className="sk-row">
   <strong>{issues.length?issues.length+' 处需检查':regions.length?'轮廓已闭合':'尚无可用轮廓'}</strong>
   <span>{regions.length} 个可用区域 · {port.dependents.length} 个引用特征</span>
  </div>
  {chain&&chain.ids.length>0&&<Space wrap>
   <Button size="small" onClick={()=>locate(chain.ids,[],revision)}>{chain.closed?'选择闭环':'连续链'} · {chain.ids.length}</Button>
   <Button size="small" onClick={()=>locate(sketchChain(sketch,seed,'tangent').ids,[],revision)}>相切链</Button>
   {chain.branches.length>0&&<><Button size="small" onClick={()=>locate(sketchChain(sketch,seed,'network').ids,[],revision)}>包含分支</Button>
    {chain.branches.map(id=><button className="sk-link" key={id} onClick={()=>locate([id,...chain.ids],[],revision)}>转至{geometryName(sketch,id)}</button>)}</>}
  </Space>}
  {!!issues.length&&<div className="sk-list" aria-label="轮廓问题">
   {issues.map((row,i)=><button type="button" className="sk-entry" aria-pressed={row===issue} key={i} disabled={busy} onClick={()=>choose(i)}>
    <span>{label(row)}</span><span>{describe(row)}</span>
   </button>)}
  </div>}
  {issue&&<div className="sk-note">
   <div>{guidance[issue.code]?.[1]??issue.message}</div>
   <Space wrap>
    {!!issue.entityIds.length&&<Button size="small" onClick={()=>locate(issue.entityIds,[],revision)}>定位到草图</Button>}
    {issue.code==='OPEN_ENDPOINT'&&endpoints.length>0&&<Button size="small" type={pickTarget?'primary':'default'} disabled={busy} onClick={()=>{
     reset();setOther(undefined);setAmbiguous(undefined);setPickTarget(!pickTarget);
    }}>{pickTarget?'取消拾取':'在图中选另一端'}</Button>}
    {issue.code==='PROFILE_HOLE_OPEN'&&firstOpening>=0&&<Button size="small" disabled={busy} onClick={()=>choose(firstOpening)}>查看孔边开口</Button>}
   </Space>
   {pickTarget&&<div role="status">{ambiguous??'在视图或结构树中选择另一条边。'}</div>}
   {issue.code==='OPEN_ENDPOINT'&&(endpoints.length?<Select aria-label="目标端点" placeholder="选择另一端 · 按间隙从小到大排列" style={{width:'100%'}}
    disabled={busy} value={other} options={endpoints} onChange={chooseTarget}/>:<span>没有其他可连接的边。可继续绘制，或将辅助线转为构造线。</span>)}
   <Space wrap size={5}>{choices.map((r,i)=><Button size="small" key={i} disabled={!canEdit||busy||pickTarget} onClick={()=>void preview(r)}>预览{r.label}</Button>)}</Space>
  </div>}
  {pending&&<div role="status">正在检查修复后的轮廓…</div>}
  {error&&<div role="alert">{error}</div>}
  {candidate&&solved&&<>
   <GeometryChange before={sketch.entities} after={solved.entities}/>
   {blocked&&<div role="alert">无法求解，请调整修复方式</div>}
   {!blocked&&sketch.solve.definitionStatus!==solved.solve.definitionStatus&&<div role="status">自由度 {sketch.solve.definitionStatus==='UNRESOLVED'?'待确定':sketch.solve.degreesOfFreedom} → {solved.solve.degreesOfFreedom}</div>}
   <details className="sk-impact"><summary>修复影响</summary>
   <div>自由度 {sketch.solve.definitionStatus==='UNRESOLVED'?'待确定':sketch.solve.degreesOfFreedom} → {blocked?'待确定':solved.solve.degreesOfFreedom}</div>
   <div>可用区域 {solved.profile?.regionCount??'待核验'} · 轮廓问题 {solved.profile?.issues.length??'待核验'}</div>

   {candidate.preview.memberChanges?.map(change=><div key={change.featureId}>{change.name} · {change.role}
    {change.role==="实体边"?` 新增 ${change.added?.length??0} 条，移除 ${change.removed?.length??0} 条`:change.added?.length?` 新增 ${change.added.map(id=>solved.entities.find(e=>e.id===id)?.name??'成员').join('、')}`:''}
    {change.role!=="实体边"&&change.removed?.length?` 移除 ${change.removed.map(id=>sketch.entities.find(e=>e.id===id)?.name??'成员').join('、')}`:''}
   </div>)}
   </details>
   {candidate.preview.repairRequired?.map(f=><div key={f.featureId} role="alert">{f.name} 将无法更新，请检查{port.dependents.find(d=>d.id===f.featureId)?.holeGroup?"定位草图与孔位":"轮廓或路径"}。</div>)}
   <Space><Button type="primary" disabled={!canEdit||!!blocked} loading={busy} onClick={()=>void apply()}>应用{candidate.repair.label}</Button><Button disabled={busy} onClick={reset}>取消预览</Button></Space>
  </>}
  {cells.length>1&&<Button size="small" onClick={()=>setVisible(visible.length?[]:cells.map(c=>c.id))}>{visible.length?'清除填色':'显示全部区域'}</Button>}
  {regions.length>0&&<>
   <strong>可用于拉伸或旋转的区域</strong>
   <div className="sk-list">{regions.map((row,i)=><button type="button" className="sk-entry" key={row.id} aria-pressed={region===row} disabled={busy} onClick={()=>chooseRegion(row.id)}>
    <span>区域 {i+1}{row.interior?" · 内区":""}{!region&&port.selected.some(id=>row.entityIds?.includes(id))?' · 含所选边':''}{row.holes?.length?' · 含 '+row.holes.length+' 个孔':''}</span>
    <span>{row.entityIds?.slice(0,3).map(id=>geometryName(sketch,id)).join('、')}{(row.entityIds?.length??0)>3?' 等':''}</span>
   </button>)}</div>
  </>}
  {external.length>1&&<Button disabled={!canEdit||busy} onClick={()=>port.reconnect(external[0].id,external.map(e=>e.id))}>依次重连 {external.length} 项投影</Button>}
  {external.map(e=><div key={e.id} className="sk-row">
   <button className="sk-link" onClick={()=>locate([e.id],[],revision)}>{e.name||'投影曲线'}</button>
   <span>找不到投影来源</span><Button size="small" disabled={!canEdit||busy} onClick={()=>port.reconnect(e.id)}>重连投影</Button>
  </div>)}
  {port.dependents.length>0&&<strong>{region?'使用此区域的特征':'使用此草图的特征'}</strong>}
  {region&&!relevant.length&&<span>此区域尚未被使用</span>}
  {relevant.map(f=>{
   const membership=port.analysis?.memberships?.find(m=>m.featureId===f.id);
   const missing=f.profileSelection?.mode==='REGIONS'&&/PROFILE_REGION_(MISSING|AMBIGUOUS)/.test(f.diagnostic??'');
   const open=f.diagnostic?.includes('PROFILE_HOLE_OPEN');
   return <div key={f.id} className="sk-row">
    <button type="button" className="sk-link" title="在结构树中定位" onClick={()=>port.showFeature(f)}>{f.name||'关联特征'}</button><small>{sketchRoles(f,feature.id).join(' · ')}{membership&&!membership.diagnostic?' · '+(membership.ids?.length??0)+' 项':''}</small>
    <Tag color={open||missing||f.evaluationStatus==='FAILED'?'error':undefined}>{open?'等待修复内孔':missing?'原区域已失效':f.suppressed?'已停用':f.evaluationStatus==='FAILED'?'更新失败':f.evaluationStatus==='BLOCKED'?'等待上游恢复':f.profileSelection?.mode==='REGIONS'?'引用指定区域':'引用草图'}</Tag>
    {membership?.diagnostic&&<small role="alert">{membership.diagnostic.includes('BRANCH')?'存在分叉，请改用逐条选择或指定唯一相切链':membership.diagnostic.includes('COINCIDENT')?'孔位重合，请分开或移除重复定位点':membership.diagnostic.includes('SWEEP_START')?'路径起点已改变，请检查截面与首段':membership.role==='孔位'?'请补充定位点或轮廓圆':'请检查基准曲线与连接'}</small>}
    {missing&&<Button size="small" disabled={!canEdit||busy||!port.analysis?.geometryVerified} onClick={()=>port.reselect(f)}>结束草图并重选区域</Button>}
   </div>;
  })}
 </div>;
}

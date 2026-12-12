import {Button,Select,Space} from 'antd';
import {useRef,useState,useEffect} from 'react';
import type {SketchReviewProps} from './sketch-proposal';
import {geometryName,changedSketchCurves} from '../../cad/sketch/sketch-diagnostics';
import {probePoint} from '../../cad/sketch/sketch-links';
import {engineeringProblem} from '../../cad/command/operation-failure';

export function SketchMotionProbe({feature,revision,port,locate}:SketchReviewProps){
 const sketch=feature.sketch!;
 const options=sketch.entities.filter(e=>!e.suppressed&&e.visible!==false&&probePoint(e));
 const [picked,setPicked]=useState<string>(),[status,setStatus]=useState('');
 const current=useRef<AbortController|undefined>(undefined),inspect=useRef(port.inspect);
 inspect.current=port.inspect;
 const id=picked??port.selected.find(id=>options.some(e=>e.id===id))??options[0]?.id;
 const entity=options.find(e=>e.id===id);
 const [end,setEnd]=useState(false);
 useEffect(()=>{
  setStatus('');
  return ()=>{current.current?.abort();inspect.current()};
 },[id,end]);
 if(!entity)return null;
 const which=end&&entity.end?{side:'END' as const,point:entity.end}:probePoint(entity)!;
 async function probe(dx:number,dy:number){
  current.current?.abort();
  const job=new AbortController();current.current=job;
  inspect.current();setStatus('正在试移…');
  const {point,side}=which;
  try{
   const response=await port.preview([{type:'UPDATE_ENTITY_POINT',entityId:id,subElement:side,point:{x:point.x+dx,y:point.y+dy}}],job.signal);
   if(job.signal.aborted)return;
   const next=response.sketchCandidates?.find(c=>c.featureId===feature.id);
   if(response.baseVersionId!==revision||!next||next.solve.definitionStatus==='UNRESOLVED'||next.solve.status==='CONFLICTING')throw new Error('未获得可验证的试移结果');
   const moved=next.entities.find(e=>e.id===id);
   const target=moved&&(side==='END'?moved.end:probePoint(moved)?.point);
   if(!target)throw new Error('未找到试移点');
   const x=target.x-point.x,y=target.y-point.y;
   const curves=changedSketchCurves(sketch.entities,next.entities);
   inspect.current({points:[point,target],curves});
   const format=(v:number)=>Number(v.toFixed(6));
   setStatus(Math.hypot(x,y)<1e-7?'此方向未观察到位移，试试另一方向或端点。':
    '实际位移 ('+format(x)+', '+format(y)+') mm · '+curves.length+' 个元素变化。可考虑补充'+(Math.abs(x)>Math.abs(y)?'水平':'竖直')+'定位尺寸。');
  }catch(e){if(!job.signal.aborted)setStatus(engineeringProblem(e))}
 }
 return <div className="sk-review"><div className="sk-note">
  <Space wrap><strong>试移 1 mm</strong><Select aria-label="自由度试移元素" value={id} options={options.map(e=>({value:e.id,label:geometryName(sketch,e.id)}))} onChange={v=>{setPicked(v);setEnd(false);locate([v],[],revision)}}/>
   {entity.end?<Button size="small" onClick={()=>setEnd(!end)}>{end?'终点':'起点'}</Button>:which.side==='CENTER'?'中心':'点'}
   {[[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dy],i)=><Button size="small" key={i} onClick={()=>void probe(dx,dy)}>{['→ X','← X','↑ Y','↓ Y'][i]}</Button>)}
  </Space><span role="status">{status||'按方向查看求解后的实际移动。试移不保存。'}</span>
 </div></div>;
}

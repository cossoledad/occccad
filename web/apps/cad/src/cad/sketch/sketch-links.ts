import type {Feature,SketchFeature,SketchEntity,SketchGeometryRef,Vec2,ParameterDefinition} from '../../types';
import {sketchEntityPoint} from './sketch-geometry';

export function sketchRoles(f:Feature,id:string){
 const roles:string[]=[];
 if(f.profile===id)roles.push(f.thinWall?.input==='CHAINS'?(f.thinWall.follow?'动态线链':'指定线链'):f.profileSelection?.mode==='REGIONS'?'指定区域':'整体轮廓');
 if(f.sections?.some(s=>s.sketchId===id))roles.push('放样截面');
 if(f.sweep?.path.sketchId===id)roles.push(f.sweep.path.follow?'动态扫掠路径':'扫掠路径');
 if(f.pattern?.layoutFeatureId===id||f.pattern?.path?.featureId===id||f.pattern?.centerReference?.sketchId===id||f.pattern?.axisReference?.featureId===id)roles.push('阵列布局');
 if(f.axisReference?.featureId===id||f.axisEntityId?.startsWith('SKETCH_LINE:'+id+':'))roles.push('旋转轴');
 if(f.holeGroup?.sketchId===id)roles.push(f.holeGroup.kind==='POINT'?'动态孔组 · 定位点':'动态孔组 · 圆心');
 if(f.holePoint?.sketchId===id||f.holePoints?.some(p=>p.sketchId===id))roles.push('孔位');
 return roles;
}

type Side='START'|'END';
function tangent(e:SketchEntity,side:Side):Vec2|undefined {
 if(e.kind==='LINE'&&e.start&&e.end)return [e.end.x-e.start.x,e.end.y-e.start.y];
 const t=side==='START'?e.startAngle:e.endAngle;
 if(t===undefined)return;
 const x=-(e.majorRadius??e.radius??1)*Math.sin(t),y=(e.minorRadius??e.radius??1)*Math.cos(t),c=Math.cos(e.rotation??0),s=Math.sin(e.rotation??0);
 return [x*c-y*s,x*s+y*c];
}

// Walk formal incidence only. A crossing in the arrangement does not weld
// two editable entities together.
export function sketchChain(sketch:SketchFeature,seed:string,mode:'continuous'|'tangent'|'network'){
 const curves=sketch.entities.filter(e=>!e.suppressed&&e.visible!==false&&!e.closed&&['LINE','ARC','ELLIPTICAL_ARC','SPLINE'].includes(e.kind));
 const parents=new Map<string,string>();
 const root=(key:string):string=>{let k=key;while(parents.has(k))k=parents.get(k)!;return k};
 const names=(r:SketchGeometryRef)=>JSON.stringify([r.target,r.entityId,r.subElement,r.controlPointId]);
 function join(a:string,b:string){const u=root(a),v=root(b);if(u!==v)parents.set(u,v)}
 for(const c of sketch.constraints)if(c.kind==='COINCIDENT'&&!c.suppressed&&c.references.length===2)join(names(c.references[0]),names(c.references[1]));
 const ends=curves.flatMap(e=>(['START','END'] as const).map(side=>{
  const key=names({target:'ENTITY',entityId:e.id,subElement:side});
  const id=side==='START'?e.startPointId:e.endPointId;
  if(id)join(key,'point:'+id);
  return {e,side,key};
 }));
 const nodes=new Map<string,typeof ends>(),byId=new Map<string,typeof ends>();
 for(const end of ends){
  const key=root(end.key);
  if(!nodes.has(key))nodes.set(key,[]);
  if(!byId.has(end.e.id))byId.set(end.e.id,[]);
  nodes.get(key)!.push(end);byId.get(end.e.id)!.push(end);
 }
 const selected=new Set<string>(),todo=[seed],branches=new Set<string>();
 let closed=true;
 while(todo.length){
  const id=todo.pop()!;
  if(selected.has(id)||!byId.has(id))continue;
  selected.add(id);
  for(const end of byId.get(id)!){
   const adjacent=nodes.get(root(end.key))!;
   if(adjacent.length!==2)closed=false;
   const others=adjacent.filter(b=>b!==end);
   const next=mode!=='tangent'?others:others.filter(b=>{
    const u=tangent(end.e,end.side),v=tangent(b.e,b.side);
    if(!u||!v)return false;
    const norm=Math.hypot(...u)*Math.hypot(...v);
    return norm>0&&Math.abs(u[0]*v[1]-u[1]*v[0])<=1e-8*norm;
   });
   if(next.length!==1)closed=false;
   if(next.length>1&&mode!=='network'){for(const b of next)branches.add(b.e.id);continue}
   for(const b of next)todo.push(b.e.id);
  }
 }
 return {ids:[...selected],branches:[...branches].filter(id=>!selected.has(id)),closed:!!selected.size&&closed};
}

export function dimensionLinks(parameters:ParameterDefinition[],id:string){
 const inputs=new Set(parameters.find(p=>p.parameterId===id)?.source.expression?.reads);
 return {inputs:parameters.filter(p=>inputs.has('parameter:'+p.parameterId)),outputs:parameters.filter(p=>p.source.expression?.reads?.includes('parameter:'+id))};
}

export function roundMeasurements(entities:SketchEntity[],refs:SketchGeometryRef[],distance?:number){
 const result:{label:string;value:number;unit:'mm'|'deg'}[]=[];
 const curves=refs.map(r=>entities.find(e=>e.id===r.entityId));
 const a=curves[0];
 if(a?.kind==='ARC'&&a.radius&&refs.length===1&&a.startAngle!==undefined&&a.endAngle!==undefined){
  const angle=Math.abs(a.endAngle-a.startAngle);
  result.push({label:'弧长',value:a.radius*angle,unit:'mm'},{label:'圆心角',value:angle*180/Math.PI,unit:'deg'},{label:'弦长',value:2*a.radius*Math.abs(Math.sin(angle/2)),unit:'mm'});
 }
 if(refs.length===2&&distance!==undefined){
  const radii=curves.map((e,i)=>e?.kind==='CIRCLE'&&refs[i].subElement==='CENTER'?e.radius??0:0);
  const sum=radii[0]+radii[1];
  if(sum>0)result.push({label:'最近轮廓距离',value:Math.max(0,distance-sum,refs.some(r=>r.subElement==="DIRECTION"||r.subElement==="WHOLE")?0:Math.abs(radii[0]-radii[1])-distance),unit:'mm'},{label:'最远轮廓距离',value:distance+sum,unit:'mm'});
 }
 return result;
}

export function probePoint(e:SketchEntity){
 const side=e.kind==='POINT'?'POINT':e.center?'CENTER':'START';
 const p=sketchEntityPoint(e,side);
 return p?{side,point:{x:p[0],y:p[1]}} as const:undefined;
}

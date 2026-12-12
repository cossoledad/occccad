import type {SketchConstraint, SketchEntity, SketchFeature, SketchGeometryRef, Vec2} from '../../types';
import {sketchEntityPoint} from './sketch-geometry';

export type RelationCandidate = Pick<SketchConstraint,'kind'|'references'> & {key:string; value?:number; deviation:number; unit:'mm'|'°'};
export const batchLimit=64;
type Endpoint={point:Vec2; reference:SketchGeometryRef; pointId?:string};
const ref=(e:SketchEntity,subElement:SketchGeometryRef['subElement']='WHOLE'):SketchGeometryRef=>({target:'ENTITY',entityId:e.id,subElement});
const keyOf=(kind:string,refs:SketchGeometryRef[])=>JSON.stringify([kind,refs.map(r=>JSON.stringify([
 r.target,r.entityId,r.subElement==='DIRECTION'?'WHOLE':r.subElement
])).sort()]);
const distance=(a:Vec2,b:Vec2)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

function endpoints(e:SketchEntity):Endpoint[] {
 if(e.kind==='POINT'&&e.point)return [{point:[e.point.x,e.point.y],reference:ref(e,'POINT')}];
 if(!['LINE','ARC','ELLIPTICAL_ARC'].includes(e.kind))return [];
 return (['START','END'] as const).flatMap(side=>{
  const point=sketchEntityPoint(e,side);
  return point?[{point,reference:ref(e,side),pointId:side==='START'?e.startPointId:e.endPointId}]:[];
 });
}

// Proximity only proposes constraints between existing stable references.
// No coordinates, solver indices or candidate ordering enter the definition.
export function inferSketchRelations(sketch:SketchFeature,scope:string[],linear:number,angular:number,extended=false) {
 const items:RelationCandidate[]=[];
 const ids=new Set(scope);
 const entities=sketch.entities.filter(e=>e.visible!==false&&!e.suppressed&&!e.infinite&&(!ids.size||ids.has(e.id)));
 if(entities.length>256)return {items,limited:true};
 if(!Number.isFinite(linear)||!Number.isFinite(angular)||linear<0||angular<0||angular>=45)return {items,limited:false};
 entities.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 const known=new Set(sketch.constraints.map(c=>keyOf(c.kind,c.references)));
 const add=(kind:SketchConstraint['kind'],references:SketchGeometryRef[],deviation:number,unit:'mm'|'°')=>{
  if(!Number.isFinite(deviation)||deviation>(unit==='mm'?linear:angular))return;
  const key=keyOf(kind,references);
  if(!known.has(key)){
   known.add(key);
   items.push({key,kind,references,deviation,unit});
  }
 };
 const data=entities.map(e=>{
  const result={e,ends:endpoints(e),angle:undefined as number|undefined,axis:false};
  if(e.kind==='LINE'&&e.start&&e.end){
   const x=e.end.x-e.start.x,y=e.end.y-e.start.y;
   if(Math.hypot(x,y)<1e-7)return result;
   result.angle=Math.atan2(y,x)*180/Math.PI;
   const horizontal=Math.atan2(Math.abs(y),Math.abs(x))*180/Math.PI;
   const deviation=Math.min(horizontal,90-horizontal);
   result.axis=deviation<=angular;
   add(horizontal<45?'HORIZONTAL':'VERTICAL',[ref(e,'DIRECTION')],deviation,'°');
  }
  return result;
 });
 for(let i=0;i<data.length;i++){
  const a=data[i];
  for(let j=i+1;j<data.length;j++){
   const b=data[j];
   if(extended){inferContact(a.e,b.e,add);if(a.e.kind==="CIRCLE"&&b.e.kind==="LINE")inferContact(b.e,a.e,add)}
   for(const p of a.ends)for(const q of b.ends){
    if(p.pointId&&p.pointId===q.pointId)continue;
    const gap=distance(p.point,q.point);
    add('COINCIDENT',[p.reference,q.reference],gap,'mm');
    if(extended&&gap>linear&&a.e.kind==='POINT'&&b.e.kind==='POINT'){
     const x=Math.abs(p.point[0]-q.point[0]),y=Math.abs(p.point[1]-q.point[1]);
     add('SYMMETRY',[p.reference,{target:'SKETCH_X_AXIS',subElement:'DIRECTION'},q.reference],Math.hypot(x,p.point[1]+q.point[1]),'mm');
     add('SYMMETRY',[p.reference,{target:'SKETCH_Y_AXIS',subElement:'DIRECTION'},q.reference],Math.hypot(y,p.point[0]+q.point[0]),'mm');
    }
   }
   if(a.e.center&&b.e.center){
    const d=Math.hypot(a.e.center.x-b.e.center.x,a.e.center.y-b.e.center.y);
    if(!known.has(keyOf('COINCIDENT',[ref(a.e,'CENTER'),ref(b.e,'CENTER')])))
     add('CONCENTRIC',[ref(a.e),ref(b.e)],d,'mm');
   }
   // Axis-aligned edges already have both directions defined.
   if(a.angle!==undefined&&b.angle!==undefined&&!(a.axis&&b.axis)){
    const delta=Math.abs(a.angle-b.angle)%180;
    const angle=Math.min(delta,180-delta);
    add(angle<45?'PARALLEL':'PERPENDICULAR',[ref(a.e,'DIRECTION'),ref(b.e,'DIRECTION')],Math.min(angle,90-angle),'°');
   }
   if(items.length>256)return {items:[],limited:true};
  }
 }
 return {items:independent(sketch,items),limited:false};
}

export function checkRelationSolve(solve:SketchFeature['solve'],previousRedundant:string[]){
 const conflicts=solve.conflictingConstraintIds??[];
 const redundant=(solve.redundantConstraintIds??[]).filter(id=>!previousRedundant.includes(id));
 const conflict=solve.status==='CONFLICTING'||conflicts.length>0;
 const unknown=solve.definitionStatus==='UNRESOLVED'||!['FULLY_CONSTRAINED','UNDER_CONSTRAINED','REDUNDANT'].includes(solve.status);
 const blocked=unknown||conflict||redundant.length>0||(solve.status==='REDUNDANT'&&!solve.redundantConstraintIds?.length);
 return {blocked,conflicts,redundant,conflict,unknown};
}

// Proposal equivalence is deliberately separate from solver feasibility.
class Equivalence {
 private parents=new Map<string,string>();
 root(a:string):string {
  const parent=this.parents.get(a);
  if(!parent)return a;
  const root=this.root(parent);
  this.parents.set(a,root);
  return root;
 }
 join(a:string,b:string){
  const x=this.root(a),y=this.root(b);
  if(x===y)return false;
  this.parents.set(x,y);
  return true;
 }
}

function independent(sketch:SketchFeature,items:RelationCandidate[]){
 const sets=new Map<string,Equivalence>();
 function include(c:Pick<SketchConstraint,'references'|'kind'>){
  if(!['COINCIDENT','EQUAL','CONCENTRIC','PARALLEL'].includes(c.kind)||c.references.length!==2)return true;
  const set=sets.get(c.kind)??new Equivalence();
  sets.set(c.kind,set);
  const ids=c.references.map(r=>JSON.stringify([r.target,r.entityId,c.kind==='COINCIDENT'?r.subElement:'',r.controlPointId]));
  return set.join(ids[0],ids[1]);
 }
 for(const c of sketch.constraints)if(!c.suppressed)include(c);
 return items.sort((a,b)=>a.deviation-b.deviation||a.key.localeCompare(b.key)).filter(include);
}

function inferContact(a:SketchEntity,b:SketchEntity,add:(kind:SketchConstraint['kind'],refs:SketchGeometryRef[],error:number,unit:'mm')=>void){
 if(a.kind==='LINE'&&b.kind==='LINE'&&a.start&&a.end&&b.start&&b.end){
  const length=(e:SketchEntity)=>Math.hypot(e.end!.x-e.start!.x,e.end!.y-e.start!.y);
  add('EQUAL',[ref(a),ref(b)],Math.abs(length(a)-length(b)),'mm');
 }
 if(!b.radius||!b.center||b.kind!=='CIRCLE')return;
 if(a.kind==='CIRCLE'&&a.center&&a.radius){
  const d=Math.hypot(a.center.x-b.center.x,a.center.y-b.center.y);
  add('EQUAL',[ref(a),ref(b)],Math.abs(a.radius-b.radius),'mm');
  if(d>1e-7)add('TANGENT',[ref(a),ref(b)],Math.min(Math.abs(d-a.radius-b.radius),Math.abs(d-Math.abs(a.radius-b.radius))),'mm');
 }
 if(a.kind!=='LINE'||!a.start||!a.end)return;
 const x=a.end.x-a.start.x,y=a.end.y-a.start.y,u=b.center.x-a.start.x,v=b.center.y-a.start.y;
 const t=(x*u+y*v)/(x*x+y*y);
 if(t>=0&&t<=1)add('TANGENT',[ref(a),ref(b)],Math.abs(Math.hypot(x*t-u,y*t-v)-b.radius),'mm');
}

// Candidate coordinates are measured in the accepted sketch frame, never
// synthesized FIXED constraints. The solver decides which are independent.
export function locationDimensions(sketch:SketchFeature,scope:string[],datum?:string){
 const items:RelationCandidate[]=[];
 const base=sketch.entities.find(e=>e.id===datum);
 const origin=base?endpoints(base)[0]??(base.center?{reference:ref(base,'CENTER'),point:[base.center.x,base.center.y] as Vec2}:undefined):undefined;
 const zero:SketchGeometryRef={target:'SKETCH_ORIGIN',subElement:'POINT'};
 const known=new Set(sketch.constraints.map(c=>keyOf(c.kind,c.references)));
 function push(kind:SketchConstraint['kind'],references:SketchGeometryRef[],value:number){
  const key=keyOf(kind,references);
  if(!known.has(key)&&Number.isFinite(value)){
   items.push({key,kind,references,value,unit:'mm',deviation:0});known.add(key);
  }
 }
 for(const e of sketch.entities){
  if(e.visible===false||e.infinite||e.suppressed||scope.length&&!scope.includes(e.id))continue;
  const anchors=endpoints(e);
  if(e.center)anchors.unshift({point:[e.center.x,e.center.y],reference:ref(e,'CENTER')});
  if(e.radius)push('RADIUS',[ref(e)],e.radius);
  if(e.majorRadius&&e.minorRadius){push('MAJOR_RADIUS',[ref(e)],e.majorRadius);push('MINOR_RADIUS',[ref(e)],e.minorRadius)}
  if(e.kind==='LINE'&&anchors.length===2)push('LENGTH',[ref(e)],distance(anchors[0].point,anchors[1].point));
  for(const a of anchors){
   if(origin&&keyOf('',[origin.reference])===keyOf('',[a.reference])){
    push('HORIZONTAL_DISTANCE',[zero,a.reference],a.point[0]);
    push('VERTICAL_DISTANCE',[zero,a.reference],a.point[1]);
    continue;
   }
   const refs=[origin?.reference??zero,a.reference];
   push('HORIZONTAL_DISTANCE',refs,a.point[0]-(origin?.point[0]??0));
   push('VERTICAL_DISTANCE',refs,a.point[1]-(origin?.point[1]??0));
  }
 }
 return items;
}

// Split a rejected group, retaining the accepted prefix in every trial.
// Bound retries even if all candidates are redundant.
export async function optimizeRelations<T>(items:T[],baseline:number,trial:(rows:T[])=>Promise<number|undefined>,signal:AbortSignal){
 let kept:T[]=[],dof=baseline,attempts=0;
 async function search(rows:T[]):Promise<void>{
  if(!rows.length||!dof||signal.aborted||attempts>=32)return;
  attempts++;
  const proposal=kept.concat(rows);
  const result=await trial(proposal);
  if(signal.aborted)return;
  if(result!==undefined&&result<dof){kept=proposal;dof=result;return}
  if(rows.length===1)return;
  const mid=Math.floor(rows.length/2);
  await search(rows.slice(0,mid));await search(rows.slice(mid));
 }
 await search(items.slice(0,batchLimit));
 return {kept,dof,attempts};
}

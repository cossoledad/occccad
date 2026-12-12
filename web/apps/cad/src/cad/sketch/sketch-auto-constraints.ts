import type {SketchConstraint, SketchEntity, SketchFeature, SketchGeometryRef, Vec2} from '../../types';
import {sketchEntityPoint} from './sketch-geometry';

export type RelationCandidate = Pick<SketchConstraint,'kind'|'references'> & {key:string; deviation:number; unit:'mm'|'°'};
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
export function inferSketchRelations(sketch:SketchFeature,scope:string[],linear:number,angular:number) {
 const items:RelationCandidate[]=[];
 const ids=new Set(scope);
 const entities=sketch.entities.filter(e=>e.visible!==false&&!e.suppressed&&!e.infinite&&(!ids.size||ids.has(e.id)));
 if(entities.length>256)return {items,limited:true};
 if(!Number.isFinite(linear)||!Number.isFinite(angular)||linear<0||angular<0||angular>=45)return {items,limited:false};
 entities.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 const known=new Set(sketch.constraints.map(c=>keyOf(c.kind,c.references)));
 const add=(kind:SketchConstraint['kind'],references:SketchGeometryRef[],deviation:number,unit:'mm'|'°')=>{
  const key=keyOf(kind,references);
  if(!known.has(key)&&Number.isFinite(deviation)&&deviation<=(unit==='mm'?linear:angular)){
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
   for(const p of a.ends)for(const q of b.ends){
    if(p.pointId&&p.pointId===q.pointId)continue;
    add('COINCIDENT',[p.reference,q.reference],distance(p.point,q.point),'mm');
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
 return {items,limited:false};
}

export function checkRelationSolve(solve:SketchFeature['solve'],previousRedundant:string[]){
 const conflicts=solve.conflictingConstraintIds??[];
 const redundant=(solve.redundantConstraintIds??[]).filter(id=>!previousRedundant.includes(id));
 const conflict=solve.status==='CONFLICTING'||conflicts.length>0;
 const unknown=solve.definitionStatus==='UNRESOLVED'||!['FULLY_CONSTRAINED','UNDER_CONSTRAINED','REDUNDANT'].includes(solve.status);
 const blocked=unknown||conflict||redundant.length>0||(solve.status==='REDUNDANT'&&!solve.redundantConstraintIds?.length);
 return {blocked,conflicts,redundant,conflict,unknown};
}

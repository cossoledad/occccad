import type {SketchEntity,SketchGeometryRef,SketchOperation,SketchConstraint,Vec2} from '../../types';
import {randomUUID} from '../../utils/random-uuid';
import {SKETCH_INPUT_POLICY} from './sketch-input-policy';

const point=([x,y]:Vec2)=>({x,y});
const polar=(p:Vec2,r:number,a:number):Vec2=>[p[0]+r*Math.cos(a),p[1]+r*Math.sin(a)];
const angle=(a:Vec2,b:Vec2)=>Math.atan2(b[1]-a[1],b[0]-a[0]);
const distance=(a:Vec2,b:Vec2)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const ref=(entityId:string,subElement:SketchGeometryRef['subElement']='WHOLE'):SketchGeometryRef=>({target:'ENTITY',entityId,subElement});
const relation=(kind:SketchConstraint['kind'],references:SketchGeometryRef[],internal=true):SketchOperation=>({type:'ADD_CONSTRAINT',constraint:{id:randomUUID(),kind,references,internal}});
const min=SKETCH_INPUT_POLICY.minimumGeometryLength;

// Both slots use the same four-sided cycle. The arc caps own the contact
// endpoints, so the solver can use the existing coincident tangent rule.
export function slotDefinition(points:Vec2[],curved:boolean,role:SketchEntity['role'],snaps:(SketchGeometryRef|undefined)[]=[],width?:number){
 const origin=points[0],a=points[curved?1:0],pick=points[curved?2:1],edge=points[curved?3:2];
 if(!a||!pick||(!edge&&width===undefined))return;
 const radius=distance(origin,a),alpha=curved?angle(origin,a):angle(a,pick)-Math.PI/2;
 const delta=angle(origin,pick)-alpha,turn=curved?Math.atan2(Math.sin(delta),Math.cos(delta)):0;
 const beta=alpha+turn,b=curved?polar(origin,radius,beta):pick;
 if(distance(a,b)<min||curved&&(radius<min||distance(origin,pick)<min))return;
 const r=width!==undefined?width/2:curved?Math.abs(distance(origin,edge)-radius):
  Math.abs((edge[0]-a[0])*Math.cos(alpha)+(edge[1]-a[1])*Math.sin(alpha));
 if(!Number.isFinite(r)||r<min||curved&&r>=radius-min)return;
 const operation=randomUUID();
 const base=()=>({id:randomUUID(),role,createdByOperationId:operation});
 const arc=(center:Vec2,radius:number,startAngle:number,endAngle:number):SketchEntity=>({...base(),kind:'ARC',center:point(center),radius,startAngle,endAngle});
 const line=(a:Vec2,b:Vec2):SketchEntity=>({...base(),kind:'LINE',start:point(a),end:point(b)});
 const half=turn<0?-Math.PI:Math.PI;
 const entities=[
  curved?arc(origin,radius+r,alpha,beta):line(polar(a,r,alpha),polar(b,r,beta)),
  arc(b,r,beta,beta+half),
  curved?arc(origin,radius-r,beta,alpha):line(polar(b,-r,beta),polar(a,-r,alpha)),
  arc(a,r,alpha+half,alpha+2*half)
 ];
 const operations:SketchOperation[]=entities.map(entity=>({type:'ADD_ENTITY',entity}));
 const at=(index:number,sub?:SketchGeometryRef['subElement'])=>ref(entities[index].id,sub);
 for(let i=0;i<4;i++){
  const j=(i+1)%4;
  operations.push(relation('COINCIDENT',[at(i,'END'),at(j,'START')]),
   relation('TANGENT',i%2?[at(j),at(i,'END')]:[at(i),at(j,'START')],false));
 }
 // Concentric rails already force equal end radii. Adding EQUAL as well
 // would be redundant and would make subsequent width edits unreliable.
 operations.push(curved?relation('CONCENTRIC',[at(0),at(2)]):relation('EQUAL',[at(1),at(3)]));
 (curved?[0,3,1]:[3,1]).forEach((i,index)=>{
  const target=snaps[index];
  if(target&&(!curved||index!==2||distance(b,pick)<1e-7))operations.push(relation('COINCIDENT',[at(i,'CENTER'),target],false));
 });
 if(width!==undefined)operations.push({type:'ADD_CONSTRAINT',constraint:{id:randomUUID(),kind:'DIAMETER',references:[at(3)],value:width,unit:'mm'}});
 return {entities,operations,width:2*r};
}

// n · (B-A) = rA - sign*rB. Cursor proximity chooses a creation
// branch only. The two tangent and radial constraints persist that choice.
export function commonTangent(circles:SketchEntity[],cursor:Vec2,role:SketchEntity['role']){
 const [a,b]=circles;
 if(!a?.center||!b?.center||!a.radius||!b.radius)return;
 const x:Vec2=[a.center.x,a.center.y],y:Vec2=[b.center.x,b.center.y],d=distance(x,y);
 if(d<min)return;
 const choices:{start:Vec2;end:Vec2;score:number}[]=[];
 for(const sign of [1,-1]){
  const cos=(a.radius-sign*b.radius)/d;
  if(Math.abs(cos)>=1)continue;
  for(const side of [-1,1]){
   const t=angle(x,y)+side*Math.acos(cos),start=polar(x,a.radius,t),end=polar(y,sign*b.radius,t);
   const dx=end[0]-start[0],dy=end[1]-start[1],l2=dx*dx+dy*dy;
   if(l2<min*min)continue;
   const u=Math.max(0,Math.min(1,((cursor[0]-start[0])*dx+(cursor[1]-start[1])*dy)/l2));
   choices.push({start,end,score:distance(cursor,[start[0]+dx*u,start[1]+dy*u])});
  }
 }
 const best=choices.sort((a,b)=>a.score-b.score)[0];if(!best)return;
 const id=randomUUID();
 const operations:SketchOperation[]=[{type:'ADD_ENTITY',entity:{id,kind:'LINE',role,start:point(best.start),end:point(best.end)}}];
 for(const [circle,center,end,sub] of [[a,x,best.start,'START'],[b,y,best.end,'END']] as const){
  const arm=randomUUID();
  operations.push({type:'ADD_ENTITY',entity:{id:arm,kind:'LINE',role:'CONSTRUCTION',start:point(center),end:point(end)}},
   relation('COINCIDENT',[ref(arm,'START'),ref(circle.id,'CENTER')]),
   relation('COINCIDENT',[ref(arm,'END'),ref(id,sub)]),
   relation('PERPENDICULAR',[ref(arm),ref(id)]),
   relation('TANGENT',[ref(id),ref(circle.id)],false));
 }
 return {...best,operations};
}

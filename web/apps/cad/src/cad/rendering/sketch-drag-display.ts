import type { Object3D } from "three";
import type { SketchConstraint, SketchEntity, SketchOperation } from "../../types";

// Only compare coordinates used by the renderer. A drag cannot change the
// entity kind or role. Spline evaluation also depends on the knot data.
function sameGeometry(a:SketchEntity,b:SketchEntity):boolean {
  if(a.kind!==b.kind||a.role!==b.role)return false;
  for(const key of ["start","end","center","point"] as const){
    if(a[key]?.x!==b[key]?.x||a[key]?.y!==b[key]?.y)return false;
  }
  if(a.kind==="SPLINE")return JSON.stringify(a)===JSON.stringify(b);
  return a.radius===b.radius&&a.startAngle===b.startAngle&&a.endAngle===b.endAngle&&
    a.rotation===b.rotation&&a.majorRadius===b.majorRadius&&a.minorRadius===b.minorRadius;
}

/** Frozen, occurrence-local display index for a single gesture. Unlike the
 * solver graph it includes read-only dimensions, which follow their inputs. */
export class SketchDragDisplay {
  private readonly original=new Map<string,SketchEntity>();
  private readonly solved=new Map<string,SketchEntity>();
  private readonly geometry=new Map<string,Object3D[]>();
  private readonly annotations=new Map<string,Object3D>();
  private readonly related=new Map<string,Set<SketchConstraint>>();
  private readonly markers:Object3D[]=[];
  private readonly freeJoints=new Map<string,{from:"start"|"end";id:string;to:"start"|"end"}[]>();

  constructor(readonly root:Object3D,readonly baseline:SketchEntity[],constraints:SketchConstraint[]){
    for(const entity of baseline)this.original.set(entity.id,entity);
    for(const object of root.children){
      const data=object.userData;
      if(data.sketchEntityOverlay){
        const objects=this.geometry.get(data.entityId)??[];
        objects.push(object);
        this.geometry.set(data.entityId,objects);
      }else if(data.sketchAnnotation)this.annotations.set(data.constraintId,object);
      else if(data.sketchProfileMarker)this.markers.push(object);
    }
    for(const constraint of constraints){
      if(constraint.suppressed)continue;
      for(const ref of constraint.references){
        if(!ref.entityId)continue;
        const related=this.related.get(ref.entityId)??new Set();
        related.add(constraint);
        this.related.set(ref.entityId,related);
      }
    }
    // An otherwise free line endpoint can follow its explicit coincidence
    // immediately. Leave coupled or fixed geometry to the solver.
    for(const [id,relations] of this.related){
      if(this.original.get(id)?.kind!=="LINE")continue;
      const driving=[...relations].filter(c=>!c.reference);
      if(driving.length!==1||driving[0].kind!=="COINCIDENT")continue;
      const refs=driving[0].references;
      const to=refs.find(r=>r.entityId===id),from=refs.find(r=>r.entityId!==id);
      if(to?.target!=="ENTITY"||from?.target!=="ENTITY"||!from.entityId||
          this.original.get(from.entityId)?.kind!=="LINE")continue;
      if((from.subElement!=="START"&&from.subElement!=="END")||(to.subElement!=="START"&&to.subElement!=="END"))continue;
      const joints=this.freeJoints.get(from.entityId)??[];
      joints.push({from:from.subElement==="START"?"start":"end",id,to:to.subElement==="START"?"start":"end"});
      this.freeJoints.set(from.entityId,joints);
    }
  }

  // A pointer sample contains only the picked geometry. Overlay it on the
  // latest solved changes, never on a previous pointer prediction. Only a
  // complete solver response can retire changes to indirectly moved entities.
  private pointerFrame(operation:SketchOperation,local:SketchEntity[]){
    if(!local.length)return [...this.solved.values()];
    const changes=new Map(this.solved);
    for(const entity of local){
      const previous=this.solved.get(entity.id);
      if(operation.type==="UPDATE_ENTITY_POINT"&&previous?.kind==="LINE"&&entity.id===operation.entityId){
        const key=operation.subElement==="START"?"start":"end";
        changes.set(entity.id,{...previous,[key]:entity[key]});
      }else changes.set(entity.id,entity);
    }
    const picked=new Set(local.map(entity=>entity.id));
    for(const entity of local){
      for(const joint of this.freeJoints.get(entity.id)??[]){
        if(picked.has(joint.id))continue;
        const line=this.solved.get(joint.id)??this.original.get(joint.id)!;
        const point=changes.get(entity.id)?.[joint.from];
        if(point)changes.set(joint.id,{...line,[joint.to]:point});
      }
    }
    return [...changes.values()];
  }

  frame(candidate:SketchEntity[],hidden:Set<Object3D>,pointer?:SketchOperation){
    const entities=pointer?this.pointerFrame(pointer,candidate):candidate;
    if(!pointer)this.solved.clear();
    const curves:SketchEntity[]=[],constraints=new Set<SketchConstraint>();
    const hide=(object:Object3D)=>{if(object.visible){object.visible=false;hidden.add(object)}};
    for(const entity of entities){
      const original=this.original.get(entity.id);
      if(!original||entity.suppressed||sameGeometry(original,entity))continue;
      if(!pointer)this.solved.set(entity.id,entity);
      const objects=this.geometry.get(entity.id);
      if(objects?.some(o=>o.visible)){
        curves.push(entity);
        objects.forEach(hide);
      }
      for(const constraint of this.related.get(entity.id)??[]){
        const annotation=this.annotations.get(constraint.id);
        if(!annotation?.visible)continue;
        constraints.add(constraint);
        hide(annotation);
      }
    }
    if(curves.length)this.markers.forEach(hide);
    return {curves,constraints:[...constraints],entities};
  }
}

import type { Object3D } from "three";
import type { SketchConstraint, SketchEntity } from "../../types";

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
  private readonly geometry=new Map<string,Object3D[]>();
  private readonly annotations=new Map<string,Object3D>();
  private readonly related=new Map<string,Set<SketchConstraint>>();
  private readonly markers:Object3D[]=[];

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
  }

  frame(candidate:SketchEntity[],hidden:Set<Object3D>){
    const curves:SketchEntity[]=[],constraints=new Set<SketchConstraint>();
    const hide=(object:Object3D)=>{if(object.visible){object.visible=false;hidden.add(object)}};
    for(const entity of candidate){
      const original=this.original.get(entity.id);
      if(!original||entity.suppressed||sameGeometry(original,entity))continue;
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
    return {curves,constraints:[...constraints]};
  }
}

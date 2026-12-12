import type {SketchFeature,SketchEntity,SketchPoint2,SketchProfileAnalysis} from '../../types';

export function sketchDiagnosticComponents(sketch:SketchFeature){
 const ids=new Set(sketch.entities.map(e=>e.id)),constraints=new Set(sketch.constraints.map(c=>c.id));
 return (sketch.solve.components??[]).map(component=>({
  ...component,key:JSON.stringify([[...component.entityIds].sort(),[...component.constraintIds].sort()]),
  entityIds:component.entityIds.filter(id=>ids.has(id)),constraintIds:component.constraintIds.filter(id=>constraints.has(id)),
  known:component.definitionStatus!=='UNRESOLVED'&&!['INVALID','CONFLICTING','EXECUTION_FAILURE','FAILED','UNRESOLVED_EXTERNAL'].includes(component.status),
 }));
}
export function sketchConstraintIssues(sketch:SketchFeature){
 const conflicting=new Set(sketch.solve.conflictingConstraintIds??[]),redundant=new Set(sketch.solve.redundantConstraintIds??[]);
 return sketch.constraints.map(constraint=>({constraint,issue:conflicting.has(constraint.id)?'CONFLICTING':redundant.has(constraint.id)?'REDUNDANT':constraint.suppressed?'SUPPRESSED':'NONE'}));
}


export type InspectionRegion=NonNullable<SketchProfileAnalysis['regionViews']>[number];
export type SketchInspection={
 points?:SketchPoint2[];
 region?:InspectionRegion;
 regions?:InspectionRegion[];
 curves?:SketchEntity[];
};

export function geometryName(sketch:SketchFeature,id:string){
 const index=sketch.entities.findIndex(e=>e.id===id);
 const entity=sketch.entities[index];
 if(!entity)return sketch.externalGeometry?.find(e=>e.id===id)?.name||'关联几何';
 const kind={LINE:'直线',ARC:'圆弧',CIRCLE:'圆',POINT:'点',SPLINE:'样条',ELLIPSE:'椭圆',ELLIPTICAL_ARC:'椭圆弧'}[entity.kind];
 return entity.name||kind+' '+(index+1);
}

export function changedSketchCurves(before:SketchEntity[],after:SketchEntity[]){
 const existing=new Map(before.map(e=>[e.id,e]));
 return after.filter(e=>!e.suppressed&&JSON.stringify(e)!==JSON.stringify(existing.get(e.id)));
}

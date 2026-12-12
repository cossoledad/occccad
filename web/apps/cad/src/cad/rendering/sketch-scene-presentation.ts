import * as THREE from 'three';
import type {SketchColors} from './sketch-colors';
import { SketchAnnotationMaterial } from './sketch-annotation-material';
import type { SelectionItem, SketchConstraint } from '../../types';
import { isDimensionConstraintKind } from '../sketch/sketch-constraint-definition';

export type SketchEditScope = {featureId:string;documentId?:string;versionId?:string;occurrencePath:string};

export function showSketchAnnotations(root: THREE.Object3D, active: boolean, showAll: boolean,
  selected: readonly SelectionItem[], hovered: SelectionItem | null, hidden: ReadonlySet<THREE.Object3D>,
  highlight: (object: THREE.Object3D, state: "hover" | "selected") => void): void {
  const owner = root.userData;
  const matchesOwner = (selection: SelectionItem) => "featureId" in selection && selection.featureId === owner.sketchFeatureID
    && (selection.ownerDocumentId ?? selection.documentId) === owner.documentId
    && selection.versionId === owner.versionId && (selection.occurrencePath ?? "") === owner.occurrencePath
    && (!selection.contextVariantKey || selection.contextVariantKey === owner.contextVariantKey);
  const scopedSelected = selected.filter(matchesOwner);
  const scopedHovered = hovered && matchesOwner(hovered) ? hovered : null;
  const related = (constraint: SketchConstraint, selection: SelectionItem): boolean => {
    if (selection.kind === "sketch-constraint") return constraint.id === selection.constraintId;
    if (selection.kind !== "visual") return false;
    const picked = selection.sketchReference;
    return constraint.references.some(reference => {
      if (picked && picked.target !== reference.target) return false;
      if (picked && !picked.entityId) return !reference.entityId && picked.target === reference.target;
      return reference.entityId !== undefined && reference.entityId === (picked?.entityId ?? selection.entityId);
    });
  };
  for (const object of root.children) {
    if (object.userData.sketchProfileMarker) {
      object.visible = active && !hidden.has(object);
      continue;
    }
    const constraint: SketchConstraint | undefined = object.userData.sketchAnnotation;
    if (!constraint) continue;
    if (!active || hidden.has(object)) {
      object.visible = false;
      continue;
    }
    const hoveredRelation = scopedHovered && related(constraint, scopedHovered);
    const selectedRelation = scopedSelected.some(selection => related(constraint, selection));
    const direct = scopedHovered?.kind === "sketch-constraint" && hoveredRelation
      || scopedSelected.some(selection => selection.kind === "sketch-constraint" && selection.constraintId === constraint.id);
    object.visible = showAll || isDimensionConstraintKind(constraint.kind) || direct
      || Boolean(object.userData.sketchAnnotationIssue) || selectedRelation || Boolean(hoveredRelation);
    if (object.visible && !direct) {
      if (selectedRelation) highlight(object, "selected");
      else if (hoveredRelation) highlight(object, "hover");
    }
  }
}
type Style = {
  depthTest:boolean;depthWrite:boolean;transparent:boolean;opacity:number;linewidth?:number;pointSize?:number;
  color?:number;uniformColors:Record<string,number>;uniformOpacity?:number;
};

/** Presentation only: keep the same geometry, visibility, and stable pick bindings. */
export class SketchScenePresentation {
  private readonly styles = new WeakMap<THREE.Material,Style>();
  private readonly orders = new WeakMap<THREE.Object3D,number>();
  private readonly applied = new WeakMap<THREE.Material,{colors:SketchColors;inactive:boolean;interactionRevision:number}>();

  apply(object:THREE.Object3D,colors:SketchColors,inactive:boolean,convert:(color:number)=>number):void {
    if(!this.orders.has(object))this.orders.set(object,object.renderOrder);
    object.renderOrder=inactive?2:this.orders.get(object)!;
    const material=(object as THREE.Mesh).material;
    for(const m of Array.isArray(material)?material:material?[material]:[]){
      if(m instanceof THREE.MeshStandardMaterial||m instanceof SketchAnnotationMaterial)continue;
      const interactionRevision=m.userData.cadInteractionRevision??0,previous=this.applied.get(m);
      if(previous?.colors===colors&&previous.inactive===inactive&&previous.interactionRevision===interactionRevision)continue;
      const shader=m instanceof THREE.ShaderMaterial?m:undefined;
      const line=m as THREE.Material&{linewidth?:number;color?:THREE.Color};
      let style=this.styles.get(m);
      if(!style){
        style={depthTest:m.depthTest,depthWrite:m.depthWrite,transparent:m.transparent,opacity:m.opacity,
          linewidth:line.linewidth,pointSize:m.userData.cssPointSize,
          color:m.userData.baseColor??line.color?.getHex(),uniformColors:{},uniformOpacity:shader?.uniforms.uOpacity?.value};
        for(const key of ['uColor','uCenterColor']){const value=shader?.uniforms[key]?.value;if(value instanceof THREE.Color)style.uniformColors[key]=value.getHex();}
        m.userData.baseOpacity??=m.opacity;if(line.linewidth!==undefined)m.userData.baseLinewidth??=line.linewidth;
        this.styles.set(m,style);
      }
      const state=m.userData.cadInteractionState,emphasized=state==='selected'||state==='hover';
      const amount=inactive?(emphasized?1:.55):1;
      m.depthTest=inactive?true:style.depthTest;m.depthWrite=inactive?false:style.depthWrite;
      const transparent=inactive||style.transparent;
      if(m.transparent!==transparent){m.transparent=transparent;m.needsUpdate=true;}
      m.opacity=style.opacity*amount;
      if(style.linewidth!==undefined)line.linewidth=inactive?(emphasized?2:1.15):style.linewidth;
      if(style.pointSize!==undefined)m.userData.cssPointSize=inactive?(style.pointSize>10?6:4):style.pointSize;
      if(line.color&&style.color!==undefined)line.color.setHex(state==='selected'?colors.selected:state==='hover'?colors.hover:inactive?colors.inactive:convert(style.color));
      for(const [key,value] of Object.entries(style.uniformColors))shader!.uniforms[key].value.setHex(inactive?colors.inactive:convert(value));
      if(shader?.uniforms.uOpacity&&style.uniformOpacity!==undefined)shader.uniforms.uOpacity.value=style.uniformOpacity*amount;
      this.applied.set(m,{colors,inactive,interactionRevision});
    }
  }
}

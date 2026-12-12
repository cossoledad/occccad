import * as THREE from "three";
import { colorNumber, palette } from "../../design/visual-tokens";
import { sceneBackgroundIsLight, type SceneSettings } from "./scene-settings";
import {SketchScenePresentation,type SketchEditScope} from './sketch-scene-presentation';
import {forEachSketchRoot} from './scene-render-index';
import { SketchAnnotationMaterial } from "./sketch-annotation-material";

// Same semantic roles on both backgrounds; solver states never change meaning.
const dark = {
  profile:palette.sketch, construction:palette.construction, external:palette.external, underconstrained:palette.sketchUnderconstrained,
  solved:palette.solved, invalid:palette.invalid, redundant:palette.redundant,
  openEndpoint:palette.sketchOpenEndpoint,
  dimension:palette.dimensionText, reference:palette.dimensionReference, grid:palette.sketchGrid,
  constraint:palette.sketchConstraintInk, annotationFill:palette.sketchAnnotationFill, annotationBorder:palette.sketchAnnotationBorder,
  solidContext:"#596779",
  x:palette.axisX, y:palette.axisY, z:palette.axisZ, vertex:palette.vertex,
  selected:palette.selected, hover:palette.hover, preview:palette.preview, snap:palette.snap,
  pointHalo:palette.sketchPointHalo,
  inactive:'#91a5b6',
};
const light:Record<keyof typeof dark,string> = {
  profile:"#20384f", construction:"#526d8b", external:"#076b86", underconstrained:"#185aac",
  solved:"#146344", invalid:"#b7203f", redundant:"#7936a0",
  openEndpoint:"#a05c13",
  dimension:"#6e5016", reference:"#56627a", grid:"#526f87",
  constraint:"#233b56", annotationFill:"#f8fbff", annotationBorder:"#899db3",
  solidContext:"#b5c0ce",
  x:"#b5283e", y:"#1b6d45", z:"#2e56bb", vertex:"#243a51",
  selected:"#9b5600", hover:"#007386", preview:"#5344bd", snap:"#986000",
  pointHalo:"#f7fbff",
  inactive:'#536b7d',
};
export type SketchColors = Record<keyof typeof dark,number>;
export function sceneSketchColors(settings:SceneSettings):SketchColors {
  return Object.fromEntries(Object.entries(sceneBackgroundIsLight(settings)?light:dark).map(([key,color])=>[key,colorNumber(color)])) as SketchColors;
}

/** Adapt only sketch-owned materials; solid/user appearance colors remain authoritative. */
export class SketchColorAdapter {
  private readonly presentation=new SketchScenePresentation();
  private readonly applied = new WeakMap<THREE.Material,SketchColors>();
  private readonly roles=new Map<number,keyof typeof dark>();
  constructor(){
    for(const colors of [dark,light])for(const [role,color] of Object.entries(colors))this.roles.set(colorNumber(color),role as keyof typeof dark);
  }
  apply(root:THREE.Object3D,colors:SketchColors):void {root.traverse(object=>this.applyObject(object,colors));}
  applyOwned(root:THREE.Object3D,colors:SketchColors,editing?:SketchEditScope|null):void {
    const visit=(object:THREE.Object3D,inherited?:SketchEditScope)=>{
      const data=object.userData;
      const featureId=data.sketchFeatureID??(data.kind==='sketch-constraint'?data.featureId:undefined);
      const owner=inherited??(featureId?{featureId,documentId:data.ownerDocumentId??data.documentId,versionId:data.versionId,occurrencePath:data.occurrencePath??''}:undefined);
      if(owner){
        const active=editing&&owner.featureId===editing.featureId&&owner.documentId===editing.documentId&&owner.versionId===editing.versionId&&owner.occurrencePath===editing.occurrencePath;
        const inactive=editing!==undefined&&!active;
        this.applyObject(object,colors,inactive);
        if(editing!==undefined)this.presentation.apply(object,colors,inactive,value=>{const role=this.roles.get(value);return role?colors[role]:value;});
      }
      for(const child of object.children)visit(child,owner);
    };
    if(!forEachSketchRoot(root,object=>visit(object)))visit(root);
  }
  applyObject(object:THREE.Object3D,colors:SketchColors,inactive=false):void {
    const material=(object as THREE.Mesh).material;
    for(const m of Array.isArray(material)?material:material?[material]:[]){
      if(m instanceof SketchAnnotationMaterial){m.present(colors,inactive);continue;}
      if(this.applied.get(m)===colors||m instanceof THREE.MeshStandardMaterial)continue;
      const convert=(value:number)=>{const role=this.roles.get(value);return role?colors[role]:value;};
      if("color" in m&&m.color instanceof THREE.Color)m.color.setHex(convert(m.color.getHex()));
      if(typeof m.userData.baseColor==="number")m.userData.baseColor=convert(m.userData.baseColor);
      if(m instanceof THREE.ShaderMaterial)for(const key of ["uColor","uSelectedColor","uCenterColor"]){const value=m.uniforms[key]?.value;if(value instanceof THREE.Color)value.setHex(convert(value.getHex()));}
      this.applied.set(m,colors);
    }
  }
}

import type { DocumentView, Feature } from "../../types";
import { solidFeatureNames, modifierTypes, type ModifierType } from "./solid-feature-model";
import type {ContextEditScope} from '../../api/context-edit-scope';

export type HistoricalCreationType = ModifierType | "SKETCH" | "EXTRUDE_ADD" | "EXTRUDE_REMOVE" | "REVOLVE" | "HOLE" | "LOFT" | "SWEEP" | "SOLID_PATTERN" | "MIRROR";
export type FeatureInsertionContext = { afterFeatureId: string; bodyId: string; versionId: string; label: string; intentId?:string; context?:ContextEditScope; occurrencePath?:string };
export function historicalCreationTypes(sketch: boolean, independentPart: boolean): HistoricalCreationType[] {
  const generators:HistoricalCreationType[]=["EXTRUDE_ADD","EXTRUDE_REMOVE","REVOLVE","HOLE","LOFT","SWEEP"];
  return sketch ? independentPart ? generators : [] : [...modifierTypes,...(independentPart?["SKETCH" as const,...generators,"SOLID_PATTERN" as const,"MIRROR" as const]:[])];
}

export function createdSketchFeature(before: DocumentView, result: DocumentView): Feature | undefined {
  if (before.document.id !== result.document.id) return;
  const known = new Set(before.part?.features.map(f => f.id));
  const created = result.part?.features.filter(f => f.type === "SKETCH" && f.sketch && !known.has(f.id));
  return created?.length === 1 ? created[0] : undefined;
}

export { historicalPartDisplay } from "../../viewport/feature-input-display";

export function historicalCreationName(type:HistoricalCreationType) {
  return ({SKETCH:"草图",MIRROR:"镜像",SOLID_PATTERN:"阵列",EXTRUDE_ADD:"拉伸添加",EXTRUDE_REMOVE:"拉伸切除"} as Record<string,string>)[type]??solidFeatureNames[type];
}

// Work position is local to one open Part. Only the authoritative result of
// the user's own insertion or sketch edit may advance its revision.
export type WorkPosition = Pick<FeatureInsertionContext,"afterFeatureId"|"bodyId"|"versionId"> & {documentId:string};

export function advanceWorkPosition(position:WorkPosition, before:DocumentView, result:DocumentView,
  insertion?:FeatureInsertionContext, editedSketchId?:string): WorkPosition | undefined {
  if (position.documentId!==before.document.id || position.versionId!==before.document.versionId ||
      result.document.id!==position.documentId || !before.part || !result.part) return;
  const features=result.part.features;
  const index=features.findIndex(f=>f.id===position.afterFeatureId && f.bodyId===position.bodyId);
  if (index<0) return;
  const current=features[index];
  if(current.evaluationStatus || current.suppressed)return;
  if (editedSketchId===current.id && current.sketch) return {...position,versionId:result.document.versionId};
  if (!insertion || insertion.afterFeatureId!==current.id || insertion.bodyId!==position.bodyId ||
      insertion.versionId!==position.versionId || insertion.occurrencePath || insertion.context) return;
  const known=new Set(before.part.features.map(f=>f.id));
  const added=features.filter(f=>f.bodyId===position.bodyId&&!known.has(f.id));
  if(added.length!==1 || added[0]!==features[index+1] || added[0].suppressed || added[0].evaluationStatus) return;
  return {...position,afterFeatureId:added[0].id,versionId:result.document.versionId};
}

const workCommands=new Map<string,HistoricalCreationType>([
  ["sketch.start","SKETCH"],["part.pad","EXTRUDE_ADD"],["part.pocket","EXTRUDE_REMOVE"],
  ["part.pattern.linear","SOLID_PATTERN"],["part.pattern.mirror","MIRROR"],
  ...([...modifierTypes,"REVOLVE","SWEEP","LOFT","HOLE"] as const).map(type=>["part."+type.toLowerCase(),type] as const)
]);

export function historicalCommand(id:string,sketch:boolean):HistoricalCreationType|false|undefined {
  const type=workCommands.get(id);
  if(type)return historicalCreationTypes(sketch,true).includes(type)?type:false;
  if(["part.rib","part.boolean","part.pattern.circular","part.datum-plane","part.reference-point","part.datum-axis","part.geometrical-set"].includes(id)||id.startsWith("geometry.")&&id!=="geometry.curvature-analysis")return false;
}

import {CommandInputError} from "../../cad/command/operation-failure";
import type { Feature, SketchEntity, SketchGeometryRef } from "../../types";
import { linearExtrudeLengthInput, parseParameterSource } from "./parameter-editor";
const bodyFeatureTypes = new Set(["SCOPE_RESULT","CYLINDRICAL_WRAP","SECTION_SOLID","MOVE_PLANAR_FACE","RESIZE_BORE","RESIZE_SHAFT","TRANSLATE_FACE","ROTATE_FACE","THICKEN","CLOSE_SURFACE","SWEEP", "HOLE", "SOLID_PATTERN", "PAD", "LINEAR_EXTRUDE", "REVOLVE", "IMPORT_BODY", "BOOLEAN", "FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE","MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE", "SPLIT_BODY", "PATTERN_RESULT", "SPLIT_RESULT", "LOFT"]);
export function isSolidStage(feature:Feature):boolean {return bodyFeatureTypes.has(feature.type.toUpperCase());}
export function consecutiveSolidFeatures(features:Feature[],ids:string[]):Feature[]|undefined {
    if(!ids.length||new Set(ids).size!==ids.length)return;
    const selected=new Set(ids),members=features.filter(f=>selected.has(f.id));
    if(members.length!==ids.length||members.some(f=>!isSolidStage(f)||f.bodyId!==members[0].bodyId))return;
    const history=features.filter(f=>f.bodyId===members[0].bodyId&&isSolidStage(f));
    const start=history.findIndex(f=>f.id===members[0].id);
    return history.slice(start,start+members.length).every(f=>selected.has(f.id))?members:undefined;
}
export const solidFeatureNames: Record<string, string> = { CYLINDRICAL_WRAP:"圆柱包覆",SECTION_SOLID:"多截面实体",MOVE_PLANAR_FACE:"移动平面",RESIZE_SHAFT:'修改轴径',TRANSLATE_FACE:'平移面',ROTATE_FACE:'旋转平面',RESIZE_BORE:"修改孔径",THICKEN:"加厚",CLOSE_SURFACE:"封闭曲面",SWEEP:"扫掠", HOLE:"孔", FILLET: "圆角", CHAMFER: "倒角", SPLIT_BODY:"分割实体", PATTERN_RESULT:"阵列结果", SPLIT_RESULT:"分割结果", MERGE_FACES:"合并面", DELETE_FACE:"删面修补",REPLACE_FACE:"替换面",SPLIT_FACE: "分割面", DRAFT: "拔模", SHELL: "抽壳", LOFT: "放样", REVOLVE: "旋转", PAD: "拉伸", LINEAR_EXTRUDE: "拉伸" };
export const modifierTypes = ["FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE","MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE","SPLIT_BODY"] as const;
export type ModifierType = typeof modifierTypes[number];
export function defaultModifierFeature(type: ModifierType, bodyId?: string): Feature {
    if (type === "SPLIT_BODY") return {id:"",type,bodyId,splitKeepSide:"POSITIVE"};
    if (type === "MERGE_FACES") return {id:"",type,bodyId,mergeScope:"SELECTED",selections:[]};
    if (type === "DELETE_FACE" || type === "REPLACE_FACE" || type === "SPLIT_FACE") return {id:"", type, bodyId, selections:[]};
    return {id:"", type, bodyId, length:1, angle:type === "CHAMFER" ? 45 : 5, neutralPlaneId:type === "DRAFT" ? "datum-xy" : undefined, selections:[]};
}
export function booleanInputStages(features: Feature[], editedId?: string): Feature[] {
    const boundary = editedId ? features.findIndex(feature => feature.id === editedId) : features.length;
    return features.slice(0, Math.max(0, boundary)).filter(feature => isSolidStage(feature) && !feature.suppressed && !feature.evaluationStatus);
}
export function booleanDefinitionReady(target: string | undefined, operation: Feature["operation"], tools: NonNullable<Feature["tools"]>, stages: Feature[]): boolean {
    return !!target && stages.some(feature => feature.bodyId === target) && tools.length > 0 &&
        new Set(tools.map(tool => tool.bodyId)).size === tools.length && (operation !== "INTERSECT" || tools.length === 1) &&
        tools.every(tool => tool.bodyId !== target && stages.some(feature => feature.id === tool.featureId && feature.bodyId === tool.bodyId));
}
// Unchanged text must preserve the original Quantity/expression, including digits
// beyond the display precision. A changed value uses the shared unit parser.
export function extrusionVector(text: string): [number,number,number] {
    const fields=text.trim().replace(/\s*[,，;；]\s*/g,",").split(/,|\s+/);
    const v=fields.map(Number);
    if(v.length!==3 || fields.some(part=>!part) || !v.every(Number.isFinite) || !Number.isFinite(Math.hypot(...v)) || Math.hypot(...v)<1e-12)
        throw new CommandInputError("请输入非零方向的三个分量");
    return [v[0],v[1],v[2]];
}

export function solidParameterEdit(slot: "length" | "filletRadius2" | "length2" | "splitOffset" | "startOffset" | "endOffset" | "extrusionDraft" | "oppositeOffset" | "thin:thickness" | "thin:thickness2" | "angle" | "angle2" | "diameter" | "depth" | "recessDiameter" | "recessDepth" | "countersinkAngle" | "drillTipAngle" | "thread:majorDiameter" | "thread:pitch" | "thread:depth" | "loft:startMagnitude" | "loft:endMagnitude", text: string, initialText: string, unit: string): {
    value?: number;
    expression?: string;
} {
    if (text === initialText)
        return {};
    if(slot==='loft:startMagnitude'||slot==='loft:endMagnitude') {const parsed=parseParameterSource(text,'1');if(parsed.kind==='EXPRESSION'){if(!parsed.expression)throw new CommandInputError('请输入影响系数或公式');return {expression:parsed.expression}};if(!['','1'].includes(parsed.unit)||!Number.isFinite(parsed.value)||parsed.value<.01||parsed.value>10)throw new CommandInputError('影响系数须为0.01至10的无量纲值');return {value:parsed.value};}
    if(slot==='splitOffset'||slot==='startOffset' ||slot==='endOffset'||slot==='oppositeOffset') {
        const parsed=parseParameterSource(text,unit);
        if(parsed.kind==='EXPRESSION'){if(!parsed.expression)throw new CommandInputError('请输入偏移或表达式');return {expression:parsed.expression};}
        const scale=({mm:1,cm:10,m:1000,in:25.4} as Record<string,number>)[parsed.unit];
        if(!scale||!Number.isFinite(parsed.value))throw new CommandInputError('请输入有限长度偏移');
        return {value:parsed.value*scale};
    }
    if (slot !== "extrusionDraft" && slot !== "angle" && slot !== "angle2" && slot!=="countersinkAngle"&&slot!=="drillTipAngle") {
        const result = linearExtrudeLengthInput(text, unit);
        return { value: result.length, expression: result.lengthExpression };
    }
    const result = parseParameterSource(text, "deg");
    if (result.kind === "EXPRESSION") {
        if (!result.expression)
            throw new CommandInputError("请输入角度或表达式");
        return { expression: result.expression };
    }
    if (!["deg", "rad"].includes(result.unit))
        throw new CommandInputError("角度仅支持 deg 或 rad");
    const value = result.value * (result.unit === "rad" ? 180 / Math.PI : 1);
    if (slot === "extrusionDraft") {
        if (!Number.isFinite(value) || Math.abs(value) >= 90) throw new CommandInputError("拔模角须在 −90° 与 90° 之间");
        return {value};
    }
    if (!Number.isFinite(value) || value <= 0)
        throw new CommandInputError("角度必须大于 0");
    return { value };
}

export function solidGeneratorParameters(values: {generator: string; extent?: Feature["extent"]; angle: number | string; length2?: number | string}, unit: string) {
  const result: {angle?: number; length2?: number; parameterExpressions: Record<string,string>} = {parameterExpressions:{}};
  if(values.generator === "REVOLVE") {
    const input=solidParameterEdit("angle",String(values.angle),"",unit);
    result.angle=input.value??360;
    if(input.expression)result.parameterExpressions.angle=input.expression;
  } else if(values.extent === "TWO_SIDED") {
    const input=solidParameterEdit("length2",String(values.length2??10),"",unit);
    result.length2=input.value??10;
    if(input.expression)result.parameterExpressions.length2=input.expression;
  }
  return result;
}

// A spatial pattern is one Feature with explicitly addressed members. Picking
// it again adds its next available slot, never a duplicate implicit profile.
export function pickLoftSection(sections: NonNullable<Feature["sections"]>, source: Feature): NonNullable<Feature["sections"]> {
  if(source.type!=="SKETCH_PATTERN") return sections.some(s=>!s.point&&s.sketchId===source.id)?sections.filter(s=>!!s.point||s.sketchId!==source.id):[...sections,{sketchId:source.id}];
  if(source.profileMemberSlot!==undefined){
    const slot=source.profileMemberSlot;
    return sections.some(s=>!s.point&&s.sketchId===source.id&&s.memberSlot===slot)?sections.filter(s=>!!s.point||s.sketchId!==source.id||s.memberSlot!==slot):[...sections,{sketchId:source.id,memberSlot:slot}];
  }
  const pattern=source.pattern;
  if(!pattern)return sections;
  const used=new Set(sections.filter(s=>!s.point&&s.sketchId===source.id).map(s=>s.memberSlot));
  for(let slot=0;slot<pattern.count;slot++)if(!used.has(slot)&&!pattern.skippedSlots?.includes(slot))return [...sections,{sketchId:source.id,memberSlot:slot}];
  return sections;
}

export function holePointReference(entity: SketchEntity, hit?: SketchGeometryRef): SketchGeometryRef | undefined {
    if (entity.suppressed || entity.sourceEntityId || hit && (hit.target !== "ENTITY" || hit.entityId !== entity.id)) return;
    const subElement = hit?.subElement ?? (entity.kind === "POINT" ? "POINT" : undefined);
    const pointId = subElement === "START" ? entity.startPointId : subElement === "END" ? entity.endPointId : undefined;
    if (subElement === "POINT" && entity.kind === "POINT" || subElement === "CENTER" && entity.center)
        return {target: "ENTITY", entityId: entity.id, subElement};
    if (pointId && (!hit?.pointId || pointId === hit.pointId) && (subElement === "START" || subElement === "END"))
        return {target: "ENTITY", entityId: entity.id, subElement, pointId};
}

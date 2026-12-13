import {featureSketchPlane} from "../../cad/sketch/sketch-support-frame";
import type {DocumentView, Feature, SelectionItem} from "../../types";
import {booleanInputStages,modifierTypes,solidFeatureNames} from "./solid-feature-model";

const solidCommands=new Set(["part.pad","part.pocket","part.rib","part.boolean","part.revolve","part.loft","part.sweep","part.hole",...modifierTypes.map(type=>"part."+type.toLowerCase())]);
export function isSolidCreation(id:string){return solidCommands.has(id);}

export function creationCommand(feature:Feature) {
    if (feature.type==="LINEAR_EXTRUDE"||feature.type==="PAD")
        return feature.thinWall?.rib?"part.rib":feature.operation==="REMOVE"?"part.pocket":"part.pad";
    if (["REVOLVE","LOFT","SWEEP","HOLE",...modifierTypes].includes(feature.type)) return "part."+feature.type.toLowerCase();
}

export function creationName(feature:Feature){
    return feature.thinWall?.rib?"加强筋":creationCommand(feature)==="part.pocket"?"切除":solidFeatureNames[feature.type];
}

// Only evaluated quantities and choices. Never carry the previous target, picks,
// expression bindings, names, result slots, or request identity into a new command.
export function reuseDimensions(base:Feature,source:Feature):Feature{
    if (!creationCommand(base)||creationCommand(source)!==creationCommand(base))return base;
    const result={...base};
    const keys = ["length","length2","angle","angle2","extent","oppositeExtent","oppositeOffset","reversed",
        "extrusionDraft","startOffset","endOffset","filletMode","filletRadius2","chamferMode","diameter","depth",
        "holeStandard","holeKind","recessDiameter","recessDepth","countersinkAngle","drillTipAngle","depthConvention",
        "thread","ruled","splitKeepSide"] as const;
    for(const key of keys)if(source[key]!==undefined)Object.assign(result,{[key]:structuredClone(source[key])});
    if (source.thinWall) {
        const {input,rib,mode,side,join,thickness,thickness2,reversed}=source.thinWall;
        result.thinWall={input,rib,mode,side,join,thickness,thickness2,reversed,entityIds:[]};
    }
    if (source.sweep&&result.sweep) result.sweep={...result.sweep,cornerMode:source.sweep.cornerMode,frameMode:source.sweep.frameMode};
    if (["REVOLVE","SWEEP","LOFT","LINEAR_EXTRUDE"].includes(result.type)&&
        (source.operation==="NEW_BODY"||source.operation==="REMOVE"||source.operation==="INTERSECT"))result.operation=source.operation;
    return result;
}

export function solidSuggestions(items:readonly SelectionItem[],view:DocumentView):string[]{
    if (!items.length)return [];
    const all=(kind:string)=>items.every(s=>s.kind===kind);
    const sameBody=new Set(items.map(s=>s.bodyId)).size===1;
    if(all("edge")&&sameBody)return ["part.fillet","part.chamfer"];
    if(all("body")&&items.length===2&&!sameBody)return ["part.boolean"];
    if(all("face")&&sameBody)return items.length===1?["part.pad","part.shell"]:["part.shell"];
    if(items.some(s=>s.kind==="face")&&items.filter(s=>s.kind==="plane").length===1&&items.every(s=>s.kind==="face"||s.kind==="plane"))return ["part.draft"];
    if(items.every(s=>s.kind==="visual"&&s.visualType==="POINT"))return ["part.hole"];
    const profiles=items.filter(s=>s.kind==="sketch"||s.kind==="profile-region");
    if(!profiles.length)return [];
    if(all("sketch")&&items.length>1){
        const planes=items.map(s=>{
            const sketch=view.part?.features.find(f=>f.id===(s.entityId??s.id)&&!f.suppressed&&!f.evaluationStatus);
            return sketch&&featureSketchPlane(view,sketch);
        });
        const first=planes[0];
        if(!first||planes.some(plane=>!plane))return [];
        const different=planes.some(plane=>plane&&(
            Math.abs(plane.normal.reduce((n,x,i)=>n+x*first.normal[i],0))<1-1e-10||
            Math.abs(plane.origin.reduce((n,x,i)=>n+(x-first.origin[i])*first.normal[i],0))>1e-7));
        return different?["part.loft"]:[];
    }
    if(profiles.length===items.length)return new Set(profiles.map(s=>s.kind==="profile-region"?s.featureId:s.entityId??s.id)).size===1?["part.pad","part.pocket"]:[];
    const other=items.filter(s=>s.kind!=="sketch"&&s.kind!=="profile-region");
    if(other.length!==1)return [];
    const path=other[0];
    if(path.kind==="axis")return ["part.revolve"];
    if(path.kind==="edge"||path.kind==="visual"&&path.visualType==="CURVE")return ["part.revolve","part.sweep"];
    if(view.part?.features.some(f=>f.id===(path.result?.featureId??path.entityId??path.id)&&f.result?.domain==="WIRE_SET"))return ["part.sweep"];
    return [];
}

export function creationInputs(base:Feature,items:readonly SelectionItem[],view:DocumentView){
    const feature={...base};
    if(base.type==="HOLE"&&items.filter(s=>s.kind==="visual"&&s.visualType==="POINT").length>1)feature.holePoints=[];
    if(base.type==="DRAFT"){
        const planes=items.filter(s=>s.kind==="plane");
        const plane=planes.length===1&&planes[0];
        if(plane)feature.neutralPlaneId=view.part?.datumPlanes.find(p=>p.id===(plane.datumPlane?.id??plane.entityId??plane.id))?.id;
    }
    const bodies=new Set(items.filter(s=>s.kind==="face"||s.kind==="edge").map(s=>s.bodyId));
    if(modifierTypes.some(type=>type===base.type)&&bodies.size===1)feature.bodyId=[...bodies][0]??base.bodyId;
    return feature;
}

export function booleanSuggestion(items:readonly SelectionItem[],view:DocumentView,active?:string){
    if(items.length!==2||!items.every(s=>s.kind==="body"&&s.bodyId))return;
    const ids=items.map(s=>s.bodyId!);
    if(ids[0]===ids[1])return;
    const target=active&&ids.includes(active)?active:ids[0];
    const tool=ids.find(id=>id!==target)!;
    const stages=booleanInputStages(view.part?.features??[]);
    const last=(id:string)=>stages.slice().reverse().find(f=>f.bodyId===id);
    const stage=last(tool);
    if(stage&&last(target))return {target,tool:{bodyId:tool,featureId:stage.id}};
}

import type { Selection, SelectionItem, SketchPlane, SketchProfileAnalysis } from "../../types";
import { projectSketchFeatureSelection } from "./selection-mode";
export type FeaturePickRole = "boolean-region" | "instance" | "direction" | "geometry" | "point" | "profile" | "profile-region" | "sketch-point" | "axis" | "edge" | "face" | "plane" | "body" | "seam";
export type FeatureSelectionSession = {
    seedEnabled?:boolean;
    // A completed profile may hand off remaining command input to another field.
    seedNext?:Pick<FeatureSelectionSession,"role"|"accept"|"onPick">;
    seedSlot?:string;
    seedMultiple?:boolean;
    // Reveal selectable topology only for this field; preserve user display
    // preferences and parent/body visibility when the field is released.
    topologyPick?: 'VERTEX' | 'EDGE';
    role: FeaturePickRole;
    booleanRegions?:import("../../features/workbench/boolean-region-model").BooleanRegionsPresentation;
    profileRegions?: {sketchId:string;bodyId?:string;plane:SketchPlane;regions:NonNullable<SketchProfileAnalysis["regionViews"]>}[];
    project?: (selection:SelectionItem)=>Selection;
    // Aggregate inputs can resolve coincident visible results by history. This
    // applies only inside a narrow depth band; it cannot select through a gap.
    coincidentPreference?: (selection:SelectionItem)=>number;
    // Shared scene/tree filtering for cross-occurrence command supports.
    accept?: (selection:SelectionItem)=>boolean;
    // Exact support inspection may finish after the click. It must not select
    // an unqualified candidate or require the user to click it again.
    pendingCandidate?: (selection:SelectionItem)=>boolean;
    resolvePick?: (selection:SelectionItem)=>void;
    activeConnection?: number;
    connectionLines?: [number,number,number][][];
    localSketchId?: string;
    documentId: string;
    versionId: string;
    occurrencePath?: string;
    instancePath?: SelectionItem["instancePath"];
    bodyId?: string;
    geometryKey?:string;
    planeGeometryKeys?:string[];
    sketchPoints?:{sketchId:string;entityId:string}[];
    contextVariantKey?:string;
    rootDocumentId?:string;
    sketchIds?: string[];
    limits?:SelectionItem[];
    failedInputs?:boolean;
    contextSelections?: SelectionItem[];
    selections: SelectionItem[];
    onPick: (selection: SelectionItem) => void;
};
// Filter raw scene hits before projection: a rotation axis keeps its individual
// sketch entity, while a section intentionally projects to the whole sketch.
export function featureSelectionHit(raw: Selection, session: FeatureSelectionSession): Selection {
    if(raw&&session.project)raw=session.project(raw);
    if(session.accept)return raw&&session.accept(raw)?raw:null;
    if (!raw || (raw.ownerDocumentId ?? raw.documentId) !== session.documentId ||
        (raw.occurrencePath ?? "") !== (session.occurrencePath ?? "") ||
        (raw.versionId && raw.versionId !== session.versionId))
        return null;
    if(session.contextVariantKey!==undefined&&raw.contextVariantKey!==session.contextVariantKey)return null;
    if(session.rootDocumentId&&(raw.instancePath?.rootDocumentId??raw.rootDocumentId)!==session.rootDocumentId)return null;
    if(session.localSketchId && (raw.kind!=="visual" || raw.featureId!==session.localSketchId || ((session.role==="point"||session.role==="axis")&&!raw.sketchReference)))return null;
    if (session.bodyId && raw.bodyId !== session.bodyId && (session.role === "edge" || session.role === "face"))
        return null;
    if(session.role==="boolean-region")return raw.kind==="boolean-region"&&!!session.booleanRegions?.cells.some(c=>c.eligible&&c.reference.cellDigest===raw.regionId&&c.reference.inputDigest===raw.analysisId)?raw:null;
    if (session.role === "edge" || session.role === "face")
        return (!session.geometryKey || raw.geometryKey===session.geometryKey) && raw.kind === session.role ? raw : null;
    if (session.role === "plane")
        return raw.kind === "plane" || raw.kind === "face" && (!session.planeGeometryKeys||session.planeGeometryKeys.includes(raw.geometryKey??"")) ? raw : null;
    if (session.role === "body")
        return raw.bodyId && ["face", "edge", "vertex", "body", "solid", "pad", "feature", "import"].includes(raw.kind) ? raw : null;
    if(session.role==="sketch-point")return raw.kind==="visual"&&raw.visualType==="POINT"&&!!session.sketchPoints?.some(p=>p.sketchId===raw.featureId&&p.entityId===raw.entityId)?raw:null;
    if (session.role === "point") return ["axis-system","datum-point","reference-point"].includes(raw.kind)||raw.kind==="vertex"&&session.topologyPick==="VERTEX"||raw.kind==="visual"&&raw.visualType==="POINT"?raw:null;
    if(session.role==="direction")return raw.kind==="axis"||raw.kind==="edge"||raw.kind==="visual"&&raw.visualType==="CURVE"?raw:null;
    if (session.role === "axis")
        return raw.kind === "axis" || raw.kind === "visual" && raw.visualType === "CURVE" ? raw : null;
    if(session.role === "profile-region") {
        if(raw.kind === "profile-region" && session.sketchIds?.includes(raw.featureId))return raw;
        // Selecting the Sketch itself is an explicit request for its current
        // regions. A viewport curve hit must still retain the individual role.
        return raw.kind === "sketch" && session.sketchIds?.includes(raw.entityId??raw.id)?raw:null;
    }
    if (session.role === "geometry") return raw.kind === "visual" && !!session.sketchIds?.includes(raw.featureId) ? raw : null;
    if (session.role === "seam")
        return raw.kind === "visual" && raw.visualType === "CURVE" && session.sketchIds?.includes(raw.featureId) ? raw : null;
    const sketch = projectSketchFeatureSelection(raw);
    return sketch?.kind === "sketch" && (!session.sketchIds || session.sketchIds.includes(sketch.id)) ? sketch : null;
}

export function pickFeatureSelection(raw:Selection,session:FeatureSelectionSession):void {
    const hit=featureSelectionHit(raw,session);
    if(hit)session.onPick(hit);
    else if(raw&&session.pendingCandidate?.(raw))session.resolvePick?.(raw);
}

/** A transient field/session epoch. It never becomes a persistent identity.
 * Switching/cancelling a field invalidates every pending resolution from it. */
export class FeaturePickScope {
 private field?:string;private context='';private epoch=0;
 activate(field:string|undefined,context:string){if(field!==this.field||context!==this.context){this.field=field;this.context=context;this.epoch++;}}
 capture(){return this.epoch;}
 latest(){return ++this.epoch;}
 current(ticket:number){return ticket===this.epoch;}
 cancel(){this.field=undefined;this.epoch++;}
}

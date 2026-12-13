import {ModifierRecovery,ModifierIsolation} from "./modifier-recovery";
import {changeAdditionalProfile,type AdditionalPick,changeRegionSelection, defaultRegionIDs, type RegionAction} from './profile-region-selection';
import {isPad,lastPadLength,rememberCommittedPad,useCommandDefaultsOwner} from "./command-defaults";
import {featureSuppressionCommand} from "./feature-suppression";
import {acceptsGeometryReference,bindGeometryReference,bindGeometricInput} from './geometric-input-selection';
import {geometryInputName,geometryInputAvailable,geometryInputSelections,geometryInputIdentity} from './geometric-feature-model';
import {commandForView,viewContextKey} from "../../api/context-edit-scope";
import {boundContextParameter,ContextInputSource} from './context-input-source';
import {FeaturePickScope} from "../../cad/interaction/feature-selection";
import {CommandInputError} from "../../cad/command/operation-failure";
import {CommandField,CommandStatus,fieldErrorText} from "../../cad/overlay/command-form";

import { PatternFeatureEditor } from "./pattern-feature-editor";
import { Button, Dropdown, Input, InputNumber, Segmented, Select, Switch } from "antd";
import { useEffect, useRef, useState } from "react";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { api } from "../../api/client";
import type { Artifact, DocumentView, Feature, FeatureInputResolution, GeometricInput,SolidPointReference,SelectionItem } from "../../types";
import type { FeaturePickRole, FeatureSelectionSession } from "../../cad/interaction/feature-selection";
import { selectionKey } from "../../cad/interaction/selection-identity";
import { parameterDisplayValue,parameterSourceText } from "./parameter-editor";
import {DimensionSources,ParameterReferenceInput} from './parameter-reference-input';
import type {DisplayLengthUnit} from '../../state/ui-preferences';
import type {SolidFeatureDraft,SolidQuantitySlot} from './solid-sketch-workflow';
import { extrusionVector, booleanInputStages, holePointReference, solidParameterEdit, solidFeatureNames, pickLoftSection } from "./solid-feature-model";
import { selectedAxis, selectedSketch, sketchPick, profileSelectionIDs } from "./feature-picking";
import { FeaturePickField } from "./feature-pick-field";
import { useFeaturePreview } from "./use-feature-preview";
import {useFeatureDialogFeedback} from "./use-feature-dialog-feedback";
import {profileRegionCandidates,profileRegionPick} from "./profile-region-selection";
import {MaterialScopeField} from "./material-scope";
import { randomUUID } from "../../utils/random-uuid";
import type { FeatureInsertionContext } from "./historical-creation";
export type { FeatureInsertionContext } from "./historical-creation";
type BoundPick = {
    id: string;
    resolution: FeatureInputResolution;
    definition: NonNullable<Feature["selections"]>[number];
    visual?: SelectionItem;
};
type EdgeScope=NonNullable<Feature["edgeScope"]>;
type EdgeSet={scope:EdgeScope;seed:BoundPick;excluded:BoundPick[];members:BoundPick[];problem?:string};
const edgeLabels:Record<EdgeScope,string>={OUTER:"面外边界",INNER:"面内边界",TANGENT:"相切传播",CONTINUOUS:"连续边链",LOOP:"完整边环",SIMILAR:"平行直边或等半径圆弧"};
const edgeID=(s?:SelectionItem)=>s?.kind==="edge"?s.topologyId:undefined;
const inputStatusText = (state: FeatureInputResolution) => ({RESOLVED:"有效",MISSING:"原对象已缺失",AMBIGUOUS:"引用存在歧义",TYPE_MISMATCH:"对象类型不匹配",OUTSIDE_CURRENT_TIP:"原对象已不在上游结果中",SOURCE_UNAVAILABLE:"引用来源不可用",CONTRACT_MISMATCH:"引用与来源不一致"})[state.status];
export function SolidFeatureEditor(props: Parameters<typeof SolidFeatureDefinitionEditor>[0]) {
    const unit=useRef(props.resume?.unit??props.unit).current;
    return props.feature.pattern ? <PatternFeatureEditor {...props} unit={unit}/> : <SolidFeatureDefinitionEditor {...props} unit={unit}/>;
}
function SolidFeatureDefinitionEditor({ initialFace=false, continuous=false, inherited=false, onCreated, view, feature, digest, unit, occurrencePath, occurrenceContext, intentRequestId, insertion, resume, onSketch, onClose, onApply, onPreview, onSelectionSession, onInputArtifact }: {
    view: DocumentView;
    initialFace?:boolean;
    inherited?:boolean;
    continuous?:boolean;
    onCreated?:(feature:Feature,continuous:boolean,revision:string)=>void;
    feature: Feature;
    digest?: string;
    unit: DisplayLengthUnit;
    occurrencePath?: string;
    occurrenceContext?: Pick<SelectionItem, "instancePath" | "contextVariantKey" | "rootDocumentId">;
    intentRequestId?:string;
    insertion?:FeatureInsertionContext;
    resume?:SolidFeatureDraft;
    onSketch?:(draft:SolidFeatureDraft,sketchId?:string)=>void;
    onClose: () => void;
    onApply: (input: Record<string, unknown>) => Promise<DocumentView>;
    onPreview: (artifact?: Artifact, operation?: Feature["operation"], sketchFeatureId?:string,splitResult?:Artifact[]) => void;
    onSelectionSession: (session?: FeatureSelectionSession) => void;
    onInputArtifact: (artifact?: Artifact | Artifact[]) => void;
}) {
    const boundSlot=(slot:string)=>boundContextParameter(view,view.part?.parameters?.find(p=>p.ownerFeatureId===feature.id&&p.propertySlot===slot)?.parameterId);
    const [loftEnd,setLoftEnd]=useState<'loftStart'|'loftEnd'>('loftStart');
    const [loftRows,setLoftRows]=useState<Record<'loftStart'|'loftEnd',BoundPick[]>>({loftStart:[],loftEnd:[]});
    const [loftReplacement,setLoftReplacement]=useState<string>();
    const [holeReplacement,setHoleReplacement]=useState<string>();
    const [sweepPickingSketch,setSweepPickingSketch]=useState(false);
    const [sweepReplacement,setSweepReplacement]=useState<string>();
    const [thinReplacement,setThinReplacement]=useState<string>();
    const [keepCreating,setKeepCreating]=useState(continuous);
    const hole=feature.type==="HOLE",sweep=feature.type==="SWEEP";
    const loft = feature.type === "LOFT", modifier = ["FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE","MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE","SPLIT_BODY"].includes(feature.type);
    const mergeFaces = feature.type === "MERGE_FACES";
    const splitBody = feature.type === "SPLIT_BODY";
    const split=splitBody||feature.type==="SPLIT_FACE";
    const [surfaceCutter,setSurfaceCutter]=useState(!!feature.splitSurface);
    const planeModifier = feature.type === "DRAFT" || feature.type === "SPLIT_FACE" || feature.type === "REPLACE_FACE" || splitBody;
    const angular = feature.type === "REVOLVE" || feature.type === "DRAFT";
    const [wholeFace,setWholeFace]=useState((feature.type==="CHAMFER"||feature.type==="FILLET")&&(feature.id?!feature.edgeScope&&feature.selections?.length===1&&feature.selections[0].selection.expectedType==="FACE":initialFace));
    const pickRole: FeaturePickRole = wholeFace ? "face" : hole ? "point" : modifier ? (feature.type === "FILLET" || feature.type === "CHAMFER" ? "edge" : "face") : "profile";
    const [showConnections,setShowConnections]=useState(false);
    const [connection,setConnection]=useState(0);
    const acceptedSections=useRef<Feature["sections"]>(undefined);
    const [draft, setDraft] = useState<Feature>({ ...(resume?.feature??feature), profileSelection:(resume?.feature??feature).profileSelection??((resume?.feature??feature).thinWall?.input!=="CHAINS"&&!feature.id&&!modifier&&!loft&&!hole?{mode:"REGIONS",regionIds:[]}:undefined) });
    const terminating=!modifier&&!loft&&(draft.extent==="TO_PLANE"||draft.extent==="TO_SURFACE");
    const associated=terminating||draft.extent==="TO_NEXT"||draft.extent==="TO_LAST",surface=draft.extent==="TO_SURFACE";
    const linear=["PAD","LINEAR_EXTRUDE"].includes(feature.type);
    const [faceMode,setFaceMode]=useState(!!draft.profileFace||linear&&!feature.id&&!insertion&&!resume&&!draft.thinWall&&initialFace&&!draft.profile);
    const [directionMode,setDirectionMode]=useState(!!draft.extrusionDirection);
    const [reversePicking,setReversePicking]=useState(false);
    const [extraPick,setExtraPick]=useState<AdditionalPick>();
    const oppositeTerminating=draft.oppositeExtent==="TO_PLANE"||draft.oppositeExtent==="TO_SURFACE";
    const oppositeSelected=!!(draft.oppositePlane||draft.oppositeSurface||draft.oppositePlaneId);
    const [oppositeResolution,setOppositeResolution]=useState<FeatureInputResolution>();
    const [oppositeVisual,setOppositeVisual]=useState<SelectionItem>();
    const [faceResolution,setFaceResolution]=useState<FeatureInputResolution>();
    const [faceVisual,setFaceVisual]=useState<SelectionItem>();
    const thinChains=draft.thinWall?.input==="CHAINS";
    const rib=!!draft.thinWall?.rib;
    const editSweep=(patch:Partial<NonNullable<Feature["sweep"]>>)=>{if(draft.sweep)edit({sweep:{...draft.sweep,...patch}})};
    const explicitRegions = !faceMode&&!modifier&&!loft&&!hole&&!thinChains&&draft.profileSelection?.mode==="REGIONS";
    const profileRole:FeaturePickRole=hole?"point":explicitRegions?"profile-region":"profile";
    const [regionReplacement,setRegionReplacement]=useState<string>();
    const [sectionReplacement,setSectionReplacement]=useState<number>();
    const [role, setRoleState] = useState<FeaturePickRole|undefined>(faceMode?"face":draft.holeGroup||draft.mergeScope==="BODY"?undefined:splitBody?surfaceCutter?"geometry":"plane":thinChains?"geometry":!feature.id&&!modifier&&!loft&&!hole||feature.profileSelection?.mode==="REGIONS"?"profile-region":pickRole), [seamIndex, setSeamIndex] = useState<number>();
    const [pointResolution,setPointResolution]=useState<FeatureInputResolution>();
    // The initial lookup describes the saved point, never a replacement picked meanwhile.
    const pointReplaced=useRef(!!resume&&JSON.stringify(feature.holeGroup)!==JSON.stringify(resume.feature.holeGroup));
    const [terminationVisual,setTerminationVisual]=useState<SelectionItem>();
    const [terminationLoadError,setTerminationLoadError]=useState<unknown>();
    const [terminationResolution,setTerminationResolution]=useState<FeatureInputResolution>();
    const [planeInputs,setPlaneInputs]=useState<Artifact[]>([]),[planeErrors,setPlaneErrors]=useState<string[]>([]),[planeLoadAttempt,setPlaneLoadAttempt]=useState(0);
    const [neutralVisual, setNeutralVisual] = useState<SelectionItem|undefined>(()=>{
        const plane=feature.type==="DRAFT"&&view.part?.datumPlanes.find(p=>p.id===feature.neutralPlaneId);
        return plane?{...occurrenceContext,kind:"plane",id:plane.id,entityId:plane.id,datumPlane:plane,plane:plane.plane,
            documentId:view.document.id,versionId:view.document.versionId,occurrencePath}:undefined;
    });
    const [neutralResolution, setNeutralResolution] = useState<FeatureInputResolution>();
    const [replacement, setReplacement] = useState<string>();
    const [inputError, setInputError] = useState<unknown>();
    const [edgeSet,setEdgeSet]=useState<EdgeSet>();
    const [individual, setPicks] = useState<BoundPick[]>([]), [axisVisual, setAxisVisual] = useState<SelectionItem>();
    const excludedIDs=new Set(edgeSet?.excluded.map(p=>edgeID(p.visual)));
    const picks=edgeSet?edgeSet.members.filter(p=>!excludedIDs.has(edgeID(p.visual))):individual;
    const edgeProblem=edgeSet&&(edgeSet.problem||edgeSet.seed.resolution.status!=="RESOLVED"?"种子已失效或不能唯一扩展，请重新选取":
        edgeSet.excluded.some(p=>p.resolution.status!=="RESOLVED")||excludedIDs.size!==edgeSet.excluded.length?"排除边已失效或合并，请检查排除项":
        !picks.length?"没有可用边，请恢复排除项或重选种子":undefined);
    const [error, setError] = useState<unknown>(), [committing, setCommitting] = useState(false), [binding, setBinding] = useState(0);
    const [inputContext, setInputContext] = useState<Awaited<ReturnType<typeof api.getFeatureInput>>>();
    const [inputAttempt,setInputAttempt]=useState(0);
    const [loadingInput, setLoadingInput] = useState(!!insertion || !!feature.id);
    const persisted = (slot: string, fallback: number) => {
        const p = view.part?.parameters?.find(p => p.ownerFeatureId === feature.id && p.propertySlot === slot);
        return p ? parameterSourceText(p, slot.startsWith("loft:")?"1":(slot==="extrusionDraft"||slot === "angle"||slot==="angle2"||slot==="countersinkAngle"||slot==="drillTipAngle") ? "deg" : unit, true) : String((slot.startsWith("loft:")||slot==="extrusionDraft"||slot === "angle"||slot==="angle2"||slot==="countersinkAngle"||slot==="drillTipAngle") ? fallback : fallback / (({ mm: 1, cm: 10, m: 1000, in: 25.4 } as Record<string, number>)[unit] ?? 1));
    };
    const original = useRef({extrusionDraft:feature.extrusionDraft!==undefined?persisted("extrusionDraft",feature.extrusionDraft):"",oppositeOffset:feature.oppositeExtent?persisted("oppositeOffset",feature.oppositeOffset??0):"",filletRadius2:feature.id&&feature.filletRadius2?persisted("filletRadius2",feature.filletRadius2):"","loft:startMagnitude":feature.id&&feature.loftStart?persisted("loft:startMagnitude",feature.loftStart.magnitude):"","loft:endMagnitude":feature.id&&feature.loftEnd?persisted("loft:endMagnitude",feature.loftEnd.magnitude):"",drillTipAngle:feature.id&&feature.drillTipAngle?persisted("drillTipAngle",feature.drillTipAngle):"","thread:majorDiameter":feature.id&&feature.thread?persisted("thread:majorDiameter",feature.thread.majorDiameter):"","thread:pitch":feature.id&&feature.thread?persisted("thread:pitch",feature.thread.pitch):"","thread:depth":feature.id&&feature.thread?persisted("thread:depth",feature.thread.depth):"",recessDiameter:feature.id&&feature.holeKind&&feature.holeKind!=="SIMPLE"?persisted("recessDiameter",feature.recessDiameter??10):"",recessDepth:feature.id&&feature.holeKind==="COUNTERBORE"?persisted("recessDepth",feature.recessDepth??3):"",countersinkAngle:feature.id&&feature.holeKind==="COUNTERSINK"?persisted("countersinkAngle",feature.countersinkAngle??90):"",diameter:feature.id?persisted("diameter",feature.diameter??5):"",depth:feature.id?persisted("depth",feature.depth??10):"", length: feature.id ? persisted("length", feature.length ?? 10) : "", length2: feature.id && (feature.extent === "TWO_SIDED"||feature.oppositeExtent==="FINITE") ? persisted("length2", feature.length2 ?? 10) : "", angle2:feature.id&&feature.angle2?persisted("angle2",feature.angle2):"", angle: feature.id ? persisted("angle", feature.angle ?? 360) : "",splitOffset:feature.id?persisted("splitOffset",feature.splitOffset??0):"",startOffset:feature.id?persisted("startOffset",feature.startOffset??0):"",endOffset:feature.id?persisted("endOffset",feature.endOffset??0):"","thin:thickness":feature.id&&feature.thinWall?persisted("thin:thickness",feature.thinWall.thickness):"","thin:thickness2":feature.id&&feature.thinWall?.mode==="TWO_SIDED"?persisted("thin:thickness2",feature.thinWall.thickness2??1):"" });
    const initial=(slot:SolidQuantitySlot,fallback:number)=>resume?.quantities[slot]??persisted(slot,fallback);
    const [recessDiameter,setRecessDiameter]=useState(initial("recessDiameter",feature.recessDiameter??10)),[recessDepth,setRecessDepth]=useState(initial("recessDepth",feature.recessDepth??3)),[countersinkAngle,setCountersinkAngle]=useState(initial("countersinkAngle",feature.countersinkAngle??90));
    const [startMagnitude,setStartMagnitude]=useState(initial("loft:startMagnitude",feature.loftStart?.magnitude??1)),[endMagnitude,setEndMagnitude]=useState(initial("loft:endMagnitude",feature.loftEnd?.magnitude??1));
    const [tipAngle,setTipAngle]=useState(initial("drillTipAngle",feature.drillTipAngle??118)),[threadDiameter,setThreadDiameter]=useState(initial("thread:majorDiameter",feature.thread?.majorDiameter??6)),[threadPitch,setThreadPitch]=useState(initial("thread:pitch",feature.thread?.pitch??1)),[threadDepth,setThreadDepth]=useState(initial("thread:depth",feature.thread?.depth??5));
    const [diameter,setDiameter]=useState(initial("diameter",feature.diameter??5)),[depth,setDepth]=useState(initial("depth",feature.depth??10));
    const defaultsOwner=useCommandDefaultsOwner();
    const [groupRadius,setGroupRadius]=useState(initial("filletRadius2",feature.filletRadius2??2));
    const [angle2,setAngle2]=useState(initial("angle2",feature.angle2??45));
    const [length, setLength] = useState(()=>initial("length", (!inherited && !feature.id && isPad(feature) ? lastPadLength(defaultsOwner) : undefined) ?? feature.length ?? 10)), [second, setSecond] = useState(initial("length2", feature.length2 ?? 10)), [angle, setAngle] = useState(initial("angle", feature.angle ?? 360));
    const [extrusionDraft,setExtrusionDraft]=useState(initial("extrusionDraft",feature.extrusionDraft??3));
    const [oppositeOffset,setOppositeOffset]=useState(initial("oppositeOffset",feature.oppositeOffset??0));
    const [advancedOpen,setAdvancedOpen]=useState(()=>!!(draft.extrusionDirection || draft.extrusionVector || draft.extrusionDraft!==undefined || draft.thinWall || draft.startOffset || boundSlot("startOffset")));
    const [vectorText,setVectorText]=useState(()=>resume?.vectorText??(draft.extrusionVector??[0,0,1]).join(", "));
    const oppositeAssociated=oppositeTerminating||draft.oppositeExtent==="TO_NEXT"||draft.oppositeExtent==="TO_LAST";
    const [splitOffset,setSplitOffset]=useState(initial("splitOffset",feature.splitOffset??0));
    const [startOffset,setStartOffset]=useState(initial("startOffset",feature.startOffset??0)),[endOffset,setEndOffset]=useState(initial("endOffset",feature.endOffset??0));
    const [thinThickness,setThinThickness]=useState(initial("thin:thickness",feature.thinWall?.thickness??1)),[thinSecond,setThinSecond]=useState(initial("thin:thickness2",feature.thinWall?.thickness2??1));
    const frozen=useRef(commandForView(view,{})),scopeKey=useRef(viewContextKey(view));
    const intent = useRef(intentRequestId??resume?.intentId??insertion?.intentId??randomUUID()), version = useRef(view.document.versionId), alive = useRef(true), queue = useRef(Promise.resolve());
    const pickOwner=useRef(new FeaturePickScope()),pickContext=JSON.stringify([viewContextKey(view),replacement,regionReplacement,seamIndex,sectionReplacement,draft.extent,draft.thinWall?.input,loftEnd,loftReplacement]);
    pickOwner.current.activate(role,pickContext);
    const setRole=(next:FeaturePickRole|undefined,reverse=false,extra?:AdditionalPick)=>{
        setReversePicking(next==="plane"&&reverse);setExtraPick(extra);pickOwner.current.cancel();pickOwner.current.activate(next,pickContext);setRoleState(next);setBinding(0)};
    const cancelPick=()=>{if(!role)return false;pickOwner.current.cancel();setRoleState(undefined);setReversePicking(false);setExtraPick(undefined);setBinding(0);setReplacement(undefined);setRegionReplacement(undefined);setSectionReplacement(undefined);setSweepReplacement(undefined);setThinReplacement(undefined);setSweepPickingSketch(false);return true};
    const callbacks = useRef({ onSelectionSession, onInputArtifact });
    callbacks.current = { onSelectionSession, onInputArtifact };
    const index = feature.id ? view.part!.features.findIndex(f => f.id === feature.id) : insertion ? view.part!.features.findIndex(f=>f.id===insertion.afterFeatureId)+1 : view.part!.features.length;
    const upstream = view.part!.features.slice(0, Math.max(0, index));
    const profileUpstream=upstream;
    const edit = (patch: Partial<Feature>) => { setError(undefined); setDraft(current => {
 const next={...current,...patch};
 if(next.operation==="INTERSECT"||next.operation==="NEW_BODY"||next.thinWall?.rib||next.bodyId!==current.bodyId)delete next.materialScope;
 return next;
 }); };
    const editBoundary=(end:'loftStart'|'loftEnd',patch:Partial<NonNullable<Feature['loftStart']>>)=>{if(draft[end])edit({[end]:{...draft[end],...patch}})};
    const editThin=(patch:Partial<NonNullable<Feature["thinWall"]>>)=>{if(draft.thinWall)edit({thinWall:{...draft.thinWall,...patch,...(patch.entityIds?{directions:draft.thinWall.directions?.filter(d=>patch.entityIds!.includes(d.entityId))}:{})}})};
    const validRevision = scopeKey.current===viewContextKey(view) && version.current === view.document.versionId && (!insertion || insertion.versionId===view.document.versionId);
    useEffect(() => { alive.current = true; pickOwner.current.activate(role,pickContext); return () => { alive.current = false; pickOwner.current.cancel(); callbacks.current.onSelectionSession(); callbacks.current.onInputArtifact(); }; }, []);
    useEffect(() => {
        if (!feature.id && !insertion)
            return;
        let current = true;
        const controller = new AbortController();
        setLoadingInput(true);setInputError(undefined);setTerminationLoadError(undefined);
        void api.getFeatureInput(view.document.id, { ...frozen.current,versionId: view.document.versionId, featureId: feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId }, controller.signal).then(context => {
            if (!current)
                return;
            setInputContext(context);
            if(loft){const rows=(end:'loftStart'|'loftEnd')=>(feature[end]?.supports??[]).map((definition,i)=>{const r=context[end==='loftStart'?'loftStartPicks':'loftEndPicks']?.[i]??{status:'SOURCE_UNAVAILABLE' as const};return {id:`original/${end}/${i}`,definition,resolution:r,visual:r.status==='RESOLVED'&&'localId' in r&&r.localId?{...occurrenceContext,kind:'face' as const,id:`loft-input:${end}:${i}`,documentId:view.document.id,bodyId:r.bodyId,geometryKey:r.geometryKey,topologyId:r.localId,versionId:version.current,occurrencePath,displayStageFeatureId:r.displayStageFeatureId}:undefined}});setLoftRows({loftStart:rows('loftStart'),loftEnd:rows('loftEnd')});}
            if(!pointReplaced.current)setPointResolution(context.pointPick);
            for (const [p,resolve,visual] of [[context.oppositePick,setOppositeResolution,setOppositeVisual],[context.profileFacePick,setFaceResolution,setFaceVisual]] as const){
                if(!p)continue;
                resolve(p);
                if(p.status==="RESOLVED"&&p.localId)visual({...occurrenceContext,kind:"face",id:`input:${p.geometryKey}:${p.localId}`,documentId:view.document.id,bodyId:p.bodyId,versionId:context.versionId,geometryKey:p.geometryKey,displayStageFeatureId:p.displayStageFeatureId,topologyId:p.localId,occurrencePath});
            }
            if(context.terminationPick){const p=context.terminationPick;setTerminationResolution(p);if(p.status==="RESOLVED"&&p.localId)setTerminationVisual({...occurrenceContext,kind:"face",id:`input:termination:${p.localId}`,documentId:view.document.id,bodyId:p.bodyId,versionId:context.versionId,geometryKey:p.geometryKey,displayStageFeatureId:p.displayStageFeatureId,topologyId:p.localId,occurrencePath});}
            if (context.neutralPick) {
                const p = context.neutralPick;
                setNeutralResolution(p);
                if (p.status === "RESOLVED" && p.localId) setNeutralVisual({ ...occurrenceContext, kind:"face", id:`input:neutral:${p.localId}`, documentId:view.document.id, bodyId:p.bodyId, versionId:context.versionId, geometryKey:p.geometryKey, displayStageFeatureId:p.displayStageFeatureId, topologyId:p.localId, occurrencePath });
            }
            const bound=context.picks.map((p):BoundPick => ({ id:`original/${p.index}`, definition: feature.selections![p.index], resolution:p, visual: p.status === "RESOLVED" && p.localId ? { ...occurrenceContext, kind: p.kind.toLowerCase() as "edge" | "face", id: `input:${p.kind}:${p.localId}`, documentId: view.document.id, bodyId: feature.bodyId, displayStageFeatureId:context.sourceFeatureId, versionId: context.versionId, geometryKey: context.artifact.geometryKey, topologyId: p.localId, occurrencePath } : undefined }));
            if(feature.edgeScope){
                const seed=bound.find(p=>!p.definition.edgeExcluded);
                if(!seed)throw new CommandInputError("缺少动态边集种子");
                const members=(context.edges??[]).map(({localId,definition}):BoundPick=>({
                    id:randomUUID(),definition,resolution:{status:"RESOLVED"},
                    visual:{...occurrenceContext,kind:"edge",id:`member:${localId}`,documentId:view.document.id,bodyId:feature.bodyId,
                        displayStageFeatureId:context.sourceFeatureId,versionId:context.versionId,geometryKey:context.artifact.geometryKey,topologyId:localId,occurrencePath}
                }));
                setEdgeSet({scope:feature.edgeScope,seed,excluded:bound.filter(p=>p.definition.edgeExcluded),members,problem:context.edgeProblem});
            }else setPicks(bound);
        }).catch(cause => { if (current && !controller.signal.aborted)
            if(["TO_PLANE","TO_SURFACE"].includes(feature.extent??""))setTerminationLoadError(cause);else setInputError(cause); }).finally(() => { if (current)
            setLoadingInput(false); });
        return () => { current = false; controller.abort(); };
    }, [inputAttempt]);
    const needsSourceStages=terminating||oppositeTerminating||faceMode||directionMode||loft||planeModifier;
    useEffect(()=>{
        if(!(feature.id||insertion)||!needsSourceStages){setPlaneInputs([]);setPlaneErrors([]);return;}
        const controller=new AbortController();let active=true;
        const sourceBodies=new Set(booleanInputStages(upstream).map(f=>f.bodyId));
        const bodies=view.part!.bodies.filter(b=>sourceBodies.has(b.id));
        void Promise.allSettled(bodies.map(b=>api.getFeatureInput(view.document.id,{...frozen.current,versionId:version.current,featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId??b.id,referenceBodyId:insertion?b.id:undefined},controller.signal))).then(results=>{
            if(!active)return;const inputs:Artifact[]=[],errors:string[]=[];
            results.forEach((r,i)=>{if(r.status==="fulfilled"){if(r.value.sourceFeatureId)inputs.push(r.value.artifact);}else errors.push(bodies[i].name)});
            setPlaneInputs(inputs);setPlaneErrors(errors);
        });
        return()=>{active=false;controller.abort()};
    },[needsSourceStages,planeLoadAttempt]);
    useEffect(()=>{
        if(!inputContext&&!planeInputs.length)return;
        const artifacts=[...(inputContext?(inputContext.artifacts??[inputContext.artifact]):[]),...planeInputs];
        callbacks.current.onInputArtifact([...new Map(artifacts.map(a=>[`${a.bodyId}/${a.geometryKey}`,a])).values()]);
    },[inputContext,planeInputs]);
    const current = useRef({ draft, role, inputContext, upstream, committing, validRevision, picks });
    current.current = { draft, role, inputContext, upstream, committing, validRevision, picks };
    const toggleExclusion=(item:BoundPick)=>{
        setError(undefined);
        setEdgeSet(set=>{
            if(!set)return set;
            const hit=set.excluded.find(p=>p.id===item.id||edgeID(item.visual)!==undefined&&edgeID(p.visual)===edgeID(item.visual));
            return {...set,excluded:hit?set.excluded.filter(p=>p!==hit):[...set.excluded,item]};
        });
    };
    const resetEdgeSet=(freeze=false)=>{
        const face=!freeze&&edgeSet?.seed.definition.selection.expectedType==="FACE";
        setError(undefined);setEdgeSet(undefined);setWholeFace(face);setPicks(freeze?picks:[]);setReplacement(undefined);setRole(face?"face":"edge");
    };
    const expansionRequest=useRef<AbortController|undefined>(undefined);
    useEffect(()=>()=>expansionRequest.current?.abort(),[pickContext,role]);
    const expandEdges=async(scope:EdgeScope,seed:SelectionItem)=>{
        if(binding||!validRevision||!seed.geometryKey||(seed.kind!=="edge"&&seed.kind!=="face"))return;
        const ticket=pickOwner.current.latest();
        expansionRequest.current?.abort();
        const controller=new AbortController();
        expansionRequest.current=controller;
        setBinding(n=>n+1);setError(undefined);
        try{
            const result=await api.getFeatureInput(view.document.id,{...frozen.current,versionId:version.current,
                featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:draft.bodyId,
                geometryKey:seed.geometryKey,kind:seed.kind.toUpperCase(),localId:seed.topologyId,edgeScope:scope},controller.signal);
            if(!alive.current||!current.current.validRevision||!pickOwner.current.current(ticket))return;
            if(!result.edges?.length)throw new CommandInputError("没有可用的边，请检查选择范围");
            const members=result.edges.map(({localId,definition}):BoundPick=>({
                id:randomUUID(),definition,resolution:{status:"RESOLVED"},
                visual:{...occurrenceContext,kind:"edge",id:`input:${seed.geometryKey}:${localId}`,documentId:view.document.id,
                    versionId:version.current,bodyId:draft.bodyId,geometryKey:seed.geometryKey,occurrencePath,
                    displayStageFeatureId:seed.displayStageFeatureId,topologyId:localId}
            }));
            setWholeFace(false);setEdgeSet({scope,seed:picks[0],excluded:[],members});setPicks([]);setReplacement(undefined);setRole("edge");
        }catch(cause){
            if(!alive.current||!pickOwner.current.current(ticket))return;
            const reasons:Record<string,string>={EDGE_SCOPE_BRANCH:"边链有分叉，请选择相切传播或改选所在面的边界",EDGE_SCOPE_OPEN:"边链未闭合，请改用连续边链",
                EDGE_SCOPE_NO_BOUNDARY:"该面没有符合条件的边界",EDGE_SCOPE_SIMILAR_UNSUPPORTED:"同类边支持平行直边或等半径圆弧",
                EDGE_SCOPE_INVALID_SEED:"请选择两个非相切面之间的有效边",EDGE_SCOPE_UNDEFINED_TANGENT:"端点切向不确定，请逐条选择",
                MODIFIER_FACE_EDGE_LIMIT:"一次最多选择 128 条边"};
            const reason=Object.entries(reasons).find(([code])=>String(cause).includes(code));
            setError(reason?new CommandInputError(reason[1]):cause);
        }finally{
            if(expansionRequest.current===controller)expansionRequest.current=undefined;
            if(alive.current&&pickOwner.current.current(ticket))setBinding(n=>Math.max(0,n-1));
        }
    };
    const bindPick = (selection: SelectionItem, replaceID?: string) => {
        if(expansionRequest.current&&!expansionRequest.current.signal.aborted)return;
        if(edgeSet){
            const member=edgeSet.members.find(p=>p.visual?.geometryKey===selection.geometryKey&&edgeID(p.visual)===edgeID(selection));
            if(member)toggleExclusion(member);
            else setError("该边在动态范围外。如需任意增减，请先转为逐边选择。");
            return;
        }
        const ticket=pickOwner.current.capture();
        setBinding(n => n + 1);
        queue.current = queue.current.then(async () => {
            if (!alive.current || !current.current.validRevision || !pickOwner.current.current(ticket) || current.current.committing)
                return;
            const state = current.current;
            if ((selection.kind !== "edge" && selection.kind !== "face") || (selection.kind !== pickRole && !(state.draft.chamferMode && state.role==="face" && selection.kind==="face")) || selection.bodyId !== state.draft.bodyId || !selection.geometryKey)
                return;
            let definition: NonNullable<Feature["selections"]>[number];
            if (feature.id || insertion) {
                if (!state.inputContext || selection.geometryKey !== state.inputContext.artifact.geometryKey)
                    return;
                const result = await api.getFeatureInput(view.document.id, { ...frozen.current,versionId: version.current, featureId: feature.id||undefined, afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId, geometryKey: selection.geometryKey, kind: selection.kind.toUpperCase(), localId: selection.topologyId });
                if (!result.selection)
                    throw new CommandInputError("所选边面没有可用的持久引用");
                definition = result.selection;
            }
            else {
                const result = await api.getTopologyProperties(view.document.id, selection.geometryKey, selection.kind.toUpperCase() as "EDGE" | "FACE", selection.topologyId, selection.versionId ?? version.current);
                if (!result.persistentSelection)
                    throw new CommandInputError("所选边面没有可用的持久引用");
                definition = { selection: result.persistentSelection, sourceVersionId: selection.versionId ?? version.current };
            }
            if (!alive.current || !current.current.validRevision || !pickOwner.current.current(ticket))
                return;
            const key = selectionKey(selection);
            if (replaceID && current.current.picks.some(p=>p.id!==replaceID && p.visual && selectionKey(p.visual)===key)) {
                setError("该对象已在输入中，请选择其他对象或明确移除失效项");
                return;
            }
            setPicks(previous => {
                const useSecond=state.draft.filletMode==="TWO_RADII"&&(replaceID?previous.find(p=>p.id===replaceID)?.definition.secondaryFillet:previous.length>0&&!previous.some(p=>p.definition.secondaryFillet));
                const bound: BoundPick = {id:replaceID??randomUUID(),definition:{...definition,secondaryFillet:useSecond||undefined,localValue:previous.find(p=>p.id===replaceID)?.definition.localValue},visual:selection,resolution:{status:"RESOLVED"}};
                if ((splitBody||wholeFace||state.draft.chamferMode) && selection.kind==="face") return [...previous.filter(p=>p.definition.selection.expectedType!=="FACE"),bound];
                if (replaceID) return previous.map(p=>p.id===replaceID?bound:p);
                return previous.some(p=>p.visual && selectionKey(p.visual)===key) ? previous.filter(p=>!p.visual || selectionKey(p.visual)!==key) : [...previous,bound];
            });
            setReplacement(previous=>previous===replaceID?undefined:previous);if(replaceID)setRole(undefined);
            setError(undefined);
        }).catch(cause => { if (alive.current&&pickOwner.current.current(ticket))
            setError(cause); }).finally(() => { if (alive.current && pickOwner.current.current(ticket))
            setBinding(n => Math.max(0,n - 1)); });
    };
    const bindNeutralPlane = (selection: SelectionItem, termination=false, profile=false) => {
        const isReverse=!profile && reversePicking;
        const curved=!profile&&(isReverse?draft.oppositeExtent==="TO_SURFACE":termination&&draft.extent==="TO_SURFACE");
        const ticket=pickOwner.current.latest();
        if (selection.kind !== "face" || !selection.geometryKey) return;
        setBinding(1);
        queue.current = queue.current.then(async () => {
            if (!alive.current || !current.current.validRevision || !pickOwner.current.current(ticket) || current.current.committing) return;
            let definition: NonNullable<Feature["selections"]>[number];
            if (feature.id || insertion) {
                const result = await api.getFeatureInput(view.document.id, { ...frozen.current,versionId:version.current, featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId, bodyId:insertion?.bodyId??selection.bodyId,referenceBodyId:insertion?selection.bodyId:undefined, geometryKey:selection.geometryKey, kind:"FACE", localId:selection.topologyId });
                if (!result.selection || !curved&&result.selection.selection.creationEvidence.geometryType !== "PLANE") throw new CommandInputError(profile?"轮廓必须是平面":termination||isReverse?"终止目标必须是平面":"中性平面必须是平面");
                definition = result.selection;
            } else {
                const result = await api.getTopologyProperties(view.document.id, selection.geometryKey!, "FACE", selection.topologyId, version.current);
                if (!curved&&result.geometryType !== "PLANE" || !result.persistentSelection) throw new CommandInputError("请选择可绑定的实体平面");
                definition = { selection:result.persistentSelection, sourceVersionId:version.current };
            }
            if (!alive.current || !current.current.validRevision || !pickOwner.current.current(ticket)) return;
            if(profile){
                edit({profileFace:definition,profile:undefined,profileSelection:undefined,profileMemberSlot:undefined,additionalProfiles:undefined});
                setFaceVisual(selection);setFaceResolution({status:"RESOLVED"});setRole(undefined);
            }else if(isReverse){
                edit({oppositePlaneId:undefined,oppositePlane:curved?undefined:definition,oppositeSurface:curved?definition:undefined});
                setOppositeVisual(selection);setOppositeResolution({status:"RESOLVED"});setRole(undefined);
            }else if(termination){const extent=current.current.draft.extent;if(extent!=="TO_PLANE"&&extent!=="TO_SURFACE")return;edit({terminationPlaneId:undefined,terminationPlane:extent==="TO_PLANE"?definition:undefined,terminationSurface:extent==="TO_SURFACE"?definition:undefined});setTerminationResolution({status:"RESOLVED"});setTerminationLoadError(undefined);setTerminationVisual(selection);setRole(undefined);}
            else {edit({neutralPlaneId:undefined, neutralPlane:definition}); setNeutralResolution({status:"RESOLVED"}); setNeutralVisual(selection); setRole(undefined);}
        }).catch(cause => { if (alive.current&&pickOwner.current.current(ticket)) setError(cause); }).finally(()=>{if(alive.current&&pickOwner.current.current(ticket))setBinding(n=>Math.max(0,n-1));});
    };
    const bindLoftSupport=(selection:SelectionItem,end:'loftStart'|'loftEnd')=>{
     const ticket=pickOwner.current.capture();if(selection.kind!=='face'||!selection.geometryKey)return;setBinding(n=>n+1);
     queue.current=queue.current.then(async()=>{if(!alive.current||!current.current.validRevision||!pickOwner.current.current(ticket))return;
      let definition:NonNullable<Feature['selections']>[number];
      if(feature.id||insertion){const r=await api.getFeatureInput(view.document.id,{...frozen.current,versionId:version.current,featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId??selection.bodyId,referenceBodyId:insertion?selection.bodyId:undefined,geometryKey:selection.geometryKey,kind:'FACE',localId:selection.topologyId});if(!r.selection)throw new CommandInputError('所选面不在合法上游阶段');definition=r.selection;}
      else {const r=await api.getTopologyProperties(view.document.id,selection.geometryKey!,'FACE',selection.topologyId,selection.versionId??version.current);if(!r.persistentSelection)throw new CommandInputError('所选面缺少持久身份');definition={selection:r.persistentSelection,sourceVersionId:version.current};}
      if(!alive.current||!current.current.validRevision||!pickOwner.current.current(ticket))return;
      const key=JSON.stringify(definition.selection.anchor),rows=loftRows[end];
      if(rows.some(p=>p.id!==loftReplacement&&JSON.stringify(p.definition.selection.anchor)===key)){setError('该支撑面已在列表中');return;}
      const row:BoundPick={id:loftReplacement??randomUUID(),definition,resolution:{status:'RESOLVED'},visual:selection};const next=loftReplacement?rows.map(p=>p.id===loftReplacement?row:p):[...rows,row];
      setLoftRows(r=>({...r,[end]:next}));editBoundary(end,{supports:next.map(p=>p.definition)});setLoftReplacement(undefined);if(loftReplacement)setRole(undefined);setError(undefined);
     }).catch(cause=>{if(alive.current&&pickOwner.current.current(ticket))setError(cause)}).finally(()=>{if(alive.current&&pickOwner.current.current(ticket))setBinding(n=>Math.max(0,n-1))});
    };
    const pick = (selection: SelectionItem, chosenRole: FeaturePickRole|undefined = current.current.role) => {
		if(chosenRole==='profile-region'&&selection.kind==='sketch')chosenRole='profile';
        if (!chosenRole || (selection.ownerDocumentId ?? selection.documentId) !== view.document.id || (selection.occurrencePath ?? "") !== (occurrencePath ?? "") || selection.versionId && selection.versionId !== version.current || committing || !validRevision)
            return;
        if(chosenRole==='geometry'&&thinChains){
            if(selection.kind!=='visual'||selection.visualType!=='CURVE')return;
            const source=upstream.find(f=>f.id===selection.featureId&&f.sketch&&!f.suppressed),entity=source?.sketch?.entities.find(e=>e.id===selection.entityId&&!e.suppressed&&['LINE','ARC','CIRCLE'].includes(e.kind));
            if(!source||!entity)return;
            const selected=source.id===draft.profile?draft.thinWall?.entityIds??[]:[];
            if(thinReplacement&&(source.id!==draft.profile||selected.includes(entity.id)&&entity.id!==thinReplacement)){setError('请选择同一草图中尚未使用的曲线');return;}
            const next=draft.thinWall?.follow?[entity.id]:thinReplacement?selected.map(id=>id===thinReplacement?entity.id:id):selected.includes(entity.id)?selected.filter(id=>id!==entity.id):[...selected,entity.id];
            edit({profile:source.id,profileMemberSlot:undefined,profileSelection:undefined,thinWall:{...draft.thinWall!,directions:source.id===draft.profile?draft.thinWall?.directions?.filter(d=>next.includes(d.entityId)&&d.entityId!==entity.id):undefined,entityIds:next}});
            if(thinReplacement){setThinReplacement(undefined);setRole(undefined)}return;
        }
        const spatialAxis = chosenRole === "axis" && (loft || draft.type === "REVOLVE" || draft.type === "DRAFT");
        if (linear&&chosenRole==="direction" || spatialAxis || hole && (!draft.holeGroup||chosenRole==="direction") && (chosenRole === "point" || chosenRole === "direction") || loft && chosenRole === "point") {
            // Keep the compact datum/sketch axis identity used by existing models.
            const namedAxis = spatialAxis && draft.type!=="DRAFT" && selectedAxis(view,selection,upstream);
            if(namedAxis){
                if(loft)editBoundary(loftEnd,{directionEntityId:namedAxis,direction:undefined});
                else {edit({axisEntityId:namedAxis,axisReference:undefined});setAxisVisual(selection);}
                setRole(undefined);return;
            }
            const purpose = spatialAxis ? "axis" : chosenRole === "direction" ? "direction" : "point";
            if (!acceptsGeometryReference(view,selection,purpose) || binding) return;
            const persist = (input:GeometricInput) => {
                if(purpose==="axis"){
                    if(loft)editBoundary(loftEnd,{directionEntityId:undefined,direction:input});
                    else{edit({axisEntityId:undefined,axisReference:input});setAxisVisual(selection);}
                    setRole(undefined);return;
                }
                if(purpose === "direction"){edit(linear?{extrusionDirection:input,extrusionVector:undefined}:{holeDirection:input});setRole(undefined);return;}
                let ref:SolidPointReference;
                if(input.kind==="POINT" && input.point){
                    if(hole){
                        const sketch=upstream.find(f=>f.id===input.point?.sketchId && !f.suppressed)?.sketch;
                        const entity=sketch?.entities.find(e=>e.id===input.point?.reference.entityId);
                        const reference=entity&&holePointReference(entity,input.point.reference);
                        if(!reference)return;
                        // A viewport hit may describe START/END without its persistent point ID.
                        ref={...input.point,reference};
                    } else ref=input.point;
                } else {ref={geometry:input};}
                if(loft){
                    const section={sketchId:ref.sketchId??"",point:ref};
                    edit({sections:sectionReplacement===undefined?[...(draft.sections??[]).filter(s=>!s.point||holeKey(s.point)!==holeKey(ref)),section]:(draft.sections??[]).map((s,i)=>i===sectionReplacement?section:s)});
                    setSectionReplacement(undefined);setRole(undefined);return;
                }
                pointReplaced.current=true;
                if(draft.holePoints){
                    const k=holeKey(ref),items=draft.holePoints;
                    if(holeReplacement && items.some(p=>holeKey(p)===k && k!==holeReplacement)){setError('该孔位已在孔组中');return;}
                    edit({holePoints:holeReplacement?items.map(p=>holeKey(p)===holeReplacement?ref:p):items.some(p=>holeKey(p)===k)?items.filter(p=>holeKey(p)!==k):[...items,ref]});
                    setHoleReplacement(undefined);if(holeReplacement)setRole(undefined);
                }else{edit({holePoint:ref});setRole(ref.geometry&&!draft.holeDirection?'direction':undefined);}
                setPointResolution({status:"RESOLVED"});
            };
            const ticket=pickOwner.current.capture();
            setBinding(n=>n+1);
            const bindDirection=async():Promise<GeometricInput>=>{
                if(linear&&(feature.id||insertion)&&(selection.kind==="face"||selection.kind==="edge")&&selection.geometryKey){
                    const r=await api.getFeatureInput(view.document.id,{...frozen.current,versionId:version.current,featureId:feature.id||undefined,afterFeatureId:insertion?.afterFeatureId,bodyId:insertion?.bodyId??selection.bodyId,referenceBodyId:insertion?selection.bodyId:undefined,geometryKey:selection.geometryKey,kind:selection.kind.toUpperCase(),localId:selection.topologyId});
                    if(!r.selection || r.selection.selection.creationEvidence.geometryType!==(selection.kind==="face"?"PLANE":"LINE"))throw new CommandInputError("请选择直线、轴或平面法向");
                    return {kind:"TOPOLOGY",selection:r.selection};
                }
                return bindGeometryReference(view,selection,version.current,purpose,upstream);
            };
            void bindDirection().then(input=>{
                if(alive.current && pickOwner.current.current(ticket))persist(input);
            }).catch(error=>{if(alive.current && pickOwner.current.current(ticket))setError(error)}).finally(()=>{if(alive.current && pickOwner.current.current(ticket))setBinding(n=>Math.max(0,n-1))});
            return;
        }
        if(faceMode&&chosenRole==="face"){bindNeutralPlane(selection,false,true);return;}
        if(extraPick&&(chosenRole==="profile"||chosenRole==="profile-region")){
            const region=selection.kind==="profile-region"?selection:undefined;
            const id=region?.featureId??selectedSketch(view,selection,upstream)?.id;
            if(!id||!upstream.some(s=>s.id===id&&s.sketch&&!s.suppressed))return;
            if(region&&!profileRegionCandidates(view,upstream,id).some(c=>c.regions.some(r=>r.id===region.regionId)))return;
            if(extraPick.regionId&&!region){setError("请在原草图中重新选择区域");return;}
            const next=changeAdditionalProfile(draft,extraPick,id,region?.regionId);
            if(!next){setError("请检查草图或区域是否重复，区域修复须在原草图中选择");return;}
            edit({additionalProfiles:next});
            setRole(undefined);return;
        }
        if(loft&&chosenRole==="face"){bindLoftSupport(selection,loftEnd);return;}

 if((loft||split)&&chosenRole==="geometry"){
   const ticket=pickOwner.current.capture();
   setBinding(n=>n+1);
   void bindGeometricInput(view,selection,version.current,upstream).then(curve=>{
    if(!alive.current||!pickOwner.current.current(ticket))return;
    if(split){
     edit({splitSurface:curve,neutralPlane:undefined,neutralPlaneId:undefined,splitOffset:undefined});
     setNeutralResolution(undefined);setNeutralVisual(undefined);setRole(undefined);
    }else{
     const guides=draft.loftGuides??[];
     if(guides.some(g=>geometryInputIdentity(g.curve)===geometryInputIdentity(curve)))throw new CommandInputError("此导向线已选");
     if(guides.length>=16)throw new CommandInputError("最多选择 16 条导向线");
     edit({loftGuides:[...guides,{curve}]});setShowConnections(true);
    }
   }).catch(error=>{if(alive.current&&pickOwner.current.current(ticket))setError(error)}).finally(()=>{if(alive.current)setBinding(n=>Math.max(0,n-1))});
   return;
 }
 if(sweep&&chosenRole==='geometry'&&(selection.kind==='edge'||upstream.some(f=>f.id===(selection.result?.featureId??selection.entityId??selection.id)&&f.result?.domain==='WIRE_SET'))){
   const ticket=pickOwner.current.capture();setBinding(n=>n+1);
   void bindGeometricInput(view,selection,version.current,upstream).then(geometry=>{if(alive.current&&pickOwner.current.current(ticket)){editSweep({path:{sketchId:'',entityIds:[],geometry}});setRole(undefined)}}).catch(error=>{if(alive.current&&pickOwner.current.current(ticket))setError(error)}).finally(()=>{if(alive.current)setBinding(n=>Math.max(0,n-1))});return;
 }
 if(sweep&&chosenRole==='geometry'&&selection.kind==='visual'&&selection.visualType==='CURVE') {
  const source=upstream.find(f=>f.id===selection.featureId&&f.sketch&&!f.suppressed),entity=source?.sketch?.entities.find(e=>e.id===selection.entityId&&!e.suppressed&&e.kind!=='POINT');
  if(!source||!entity)return;
  const path=draft.sweep!.path,same=path.sketchId===source.id,ids=same?path.entityIds:[];
  if(sweepReplacement&&(!same||ids.includes(entity.id)&&entity.id!==sweepReplacement)){setError('请选择同一路径草图中尚未使用的曲线');return;}
  const next=path.follow?[entity.id]:sweepReplacement?ids.map(id=>id===sweepReplacement?entity.id:id):ids.includes(entity.id)?ids.filter(id=>id!==entity.id):[...ids,entity.id];
  editSweep({path:{...path,geometry:undefined,sketchId:source.id,entityIds:next,direction:same&&next.includes(path.direction?.entityId??'')?path.direction:undefined}});
  if(sweepReplacement){setSweepReplacement(undefined);setRole(undefined)}return;
 }
 if(sweep&&chosenRole==='profile'&&sweepPickingSketch){
  const source=selectedSketch(view,selection,upstream);if(!source?.sketch)return;
  editSweep({path:source.id===draft.sweep!.path.sketchId?draft.sweep!.path:{sketchId:source.id,entityIds:[]}});setSweepPickingSketch(false);setSweepReplacement(undefined);setRole('geometry');return;
 }
 if (chosenRole === "edge" || chosenRole === "face") {
            bindPick(selection, replacement);
            return;
        }

        if(chosenRole === "profile-region" && selection.kind==="profile-region") {
            const candidate=profileRegionCandidates(view,upstream,draft.profile).find(c=>c.sketchId===selection.featureId);
            if(!candidate?.regions.some(r=>r.id===selection.regionId))return;
            if(draft.additionalProfiles?.some(p=>p.sketchId===selection.featureId)){setError("该草图已在共面轮廓中");return;}
            const ids=draft.profileSelection?.regionIds??[];
            if(regionReplacement&&ids.includes(selection.regionId)&&regionReplacement!==selection.regionId){setError("该区域已在输入中，请选择其他区域或明确移除失效项");return;}
            const next=regionReplacement?ids.map(id=>id===regionReplacement?selection.regionId:id):ids.includes(selection.regionId)?ids.filter(id=>id!==selection.regionId):[...ids,selection.regionId];
            edit({profile:selection.featureId,profileMemberSlot:undefined,profileSelection:{mode:"REGIONS",regionIds:next}});setRegionReplacement(undefined);if(regionReplacement)setRole(undefined);
            else if(!ids.length&&candidate.regions.length===1){
                // A sole region completes the profile. Keep multi-region picking open for holes and partitions.
                if(feature.type==="REVOLVE"&&!draft.axisEntityId&&!draft.axisReference)setRole("axis");
                else if(sweep&&!draft.sweep?.path.geometry&&!draft.sweep?.path.entityIds.length)setRole("geometry");
            }
            return;
        }
        if (chosenRole === "profile") {
            const sketch = selectedSketch(view, selection, upstream);
            if (!sketch)
                return;
            if(draft.additionalProfiles?.some(p=>p.sketchId===sketch.id)){setError("该草图已在共面轮廓中");return;}
            if (loft) {
                if(sectionReplacement===undefined)setDraft(previous=>({...previous,sections:pickLoftSection(previous.sections??[],sketch)}));
                else {if(draft.sections?.some((s,i)=>i!==sectionReplacement&&s.sketchId===sketch.id&&s.memberSlot===sketch.profileMemberSlot)){setError("该截面已在列表中");return;}edit({sections:draft.sections?.map((s,i)=>i===sectionReplacement?{sketchId:sketch.id,memberSlot:sketch.profileMemberSlot}:s)});setSectionReplacement(undefined);setRole(undefined);}
            }
            else {
                edit({ ...(thinChains&&sketch.id!==draft.profile?{thinWall:{...draft.thinWall!,entityIds:[],directions:undefined}}:{}),profile: sketch.id, profileMemberSlot:sketch.type==="SKETCH_PATTERN"?sketch.profileMemberSlot:undefined, profileSelection:explicitRegions?{mode:"REGIONS",regionIds:defaultRegionIDs(view.sketchAnalyses?.[sketch.id])}:draft.profileSelection });
                if (feature.type === "REVOLVE" && !draft.axisEntityId && !draft.axisReference)
                    setRole("axis");
                else if(sweep&&!draft.sweep?.path.geometry&&!draft.sweep?.path.entityIds.length)setRole("geometry");
                else setRole(undefined);
            }
        }
        else if (chosenRole === "plane" && selection.kind === "plane") {
            const plane = view.part?.datumPlanes.find(p => p.id === selection.datumPlane?.id || p.id === selection.entityId || p.id === selection.id);
            if (plane) {
                if(reversePicking){
                    if(draft.oppositeExtent!=="TO_PLANE")return;
                    edit({oppositePlaneId:plane.id,oppositePlane:undefined,oppositeSurface:undefined});
                    setOppositeResolution({status:"RESOLVED"});setOppositeVisual(selection);setRole(undefined);return;
                }
                if(terminating){if(surface)return;edit({terminationPlaneId:plane.id,terminationPlane:undefined,terminationSurface:undefined});setTerminationResolution({status:"RESOLVED"});setTerminationLoadError(undefined);setTerminationVisual(selection);setRole(undefined);return;}
                edit({ neutralPlaneId: plane.id, neutralPlane: undefined });
                setNeutralResolution({status:"RESOLVED"});
                setNeutralVisual(selection);
                setRole(undefined);
            }
        }
        else if (chosenRole === "plane" && selection.kind === "face") { bindNeutralPlane(selection,terminating); }
        else if (chosenRole === "seam" && selection.kind === "visual" && seamIndex !== undefined) {
            edit({ sections: (acceptedSections.current??draft.sections)?.map((s, i) => i === seamIndex && (s.sketchId === selection.featureId || s.sketchId===selection.patternId&&s.memberSlot===selection.patternMemberSlot) ? { ...s, correspondenceResolved:true, seamEntityId: selection.entityId } : s) });
            setRole(undefined);
        }
        else if (chosenRole === "body" && selection.bodyId) {
            edit({ bodyId: selection.bodyId });
            setRole(undefined);
        }
    };
    const pickRef = useRef(pick);
    pickRef.current = pick;
    const axisParts = draft.axisEntityId?.split(":");
    const restoredAxis: SelectionItem | undefined = axisParts?.[0] === "SKETCH_LINE" ? {
        kind: "visual", visualType: "CURVE", id: `${occurrencePath || "root"}:${axisParts[1]}:${axisParts[2]}`, featureId: axisParts[1], entityId: axisParts[2], bodyId: upstream.find(f => f.id === axisParts[1])?.bodyId, documentId: view.document.id, versionId: version.current, occurrencePath
    } : undefined;
    const group=draft.holeGroup;
    const groupSketch=upstream.find(f=>f.id===group?.sketchId&&!f.suppressed)?.sketch;
    const holeRefs:NonNullable<Feature['holePoints']>=group?(groupSketch?.entities??[]).filter(entity=>
        entity.kind===group.kind&&entity.role==="PROFILE"&&!entity.suppressed&&!entity.sourceEntityId
    ).map(entity=>({sketchId:group.sketchId,reference:{target:"ENTITY",entityId:entity.id,subElement:group.kind==="POINT"?"POINT":"CENTER"}})):draft.holePoints??(draft.holePoint?[draft.holePoint]:[]);
    const holeSource=group?.sketchId??holeRefs[0]?.sketchId;
    const setGroup=(kind:"POINT"|"CIRCLE"|undefined,sketchId=holeSource??upstream.filter(s=>s.sketch&&!s.suppressed).at(-1)?.id??"")=>{
        setRole(kind?undefined:"point");
        setHoleReplacement(undefined);
        setPointResolution(undefined);
        pointReplaced.current=true;
        edit(kind?{holeGroup:{kind,sketchId},holePoint:undefined,holePoints:undefined}:{holeGroup:undefined,holePoints:holeRefs});
    };
    const holeKey=(p:NonNullable<Feature['holePoint']>)=>JSON.stringify(p.geometry?.selection ? [p.geometry.selection.sourceFeatureId,p.geometry.selection.selection.anchor,p.geometry.selection.selection.selector] : p.geometry ?? [p.sketchId,p.axisEntityId,p.reference]);
    const validHoleRef=(p:NonNullable<Feature['holePoint']>)=>{if(p.geometry)return geometryInputAvailable(view,p.geometry);const s=upstream.find(f=>f.id===p.sketchId&&!f.suppressed);return !!s?.sketch&&!['FAILED_SUPPORT','BLOCKED'].includes(s.sketch.support.status??'')&&s.sketch.entities.some(e=>e.id===p.reference.entityId&&!!holePointReference(e,p.reference))};
    const holeReady=!!holeRefs.length&&holeRefs.every(validHoleRef)&&(!pointResolution||pointResolution.status==='RESOLVED');
    const highlights: SelectionItem[] = hole ? holeRefs.filter(validHoleRef).flatMap(p=>p.geometry?geometryInputSelections(view,p.geometry):[{kind:'visual',visualType:'POINT',id:`${occurrencePath||'root'}:${holeKey(p)}`,featureId:p.sketchId,entityId:p.reference.entityId,sketchReference:p.reference,bodyId:upstream.find(f=>f.id===p.sketchId)?.bodyId,documentId:view.document.id,versionId:version.current,occurrencePath} as SelectionItem]) : modifier ? picks.flatMap(p => p.visual ? [p.visual] : []) : loft ? (draft.sections ?? []).map(s => s.point?.geometry ? geometryInputSelections(view,s.point.geometry)[0] : s.point?.sketchId ? ({kind:"visual",visualType:"POINT",id:`loft-point:${s.sketchId}:${JSON.stringify(s.point.reference)}`,featureId:s.sketchId,entityId:s.point.reference.entityId??s.point.reference.target,sketchReference:s.point.reference,documentId:view.document.id,versionId:version.current,occurrencePath} as SelectionItem) : s.point?.axisEntityId ? ({kind:"axis-system",id:s.point.axisEntityId.split(":")[1],entityId:s.point.axisEntityId.split(":")[1],documentId:view.document.id,versionId:version.current,occurrencePath} as SelectionItem) : sketchPick(view, s.sketchId, occurrencePath, s.memberSlot)).filter((item):item is SelectionItem=>!!item) : draft.profile ? explicitRegions ? (draft.profileSelection?.regionIds??[]).map(id=>profileRegionPick(view,draft.profile!,id,occurrencePath)) : [sketchPick(view, draft.profile, occurrencePath, draft.profileMemberSlot)] : [];
    if(sweep&&draft.sweep)for(const id of draft.sweep.path.entityIds)highlights.push({...occurrenceContext,kind:"visual",visualType:"CURVE",id:`sweep:${draft.sweep.path.sketchId}:${id}`,featureId:draft.sweep.path.sketchId,entityId:id,documentId:view.document.id,versionId:version.current,occurrencePath});
    if(thinChains&&draft.profile)for(const id of draft.thinWall?.entityIds??[])if(upstream.find(f=>f.id===draft.profile)?.sketch?.entities.some(e=>e.id===id&&!e.suppressed))highlights.push({...occurrenceContext,kind:"visual",visualType:"CURVE",id:`thin:${draft.profile}:${id}`,featureId:draft.profile!,entityId:id,bodyId:upstream.find(f=>f.id===draft.profile)?.bodyId,documentId:view.document.id,versionId:version.current,occurrencePath});
    if (axisVisual ?? restoredAxis)
        highlights.push((axisVisual ?? restoredAxis)!);
    if(loft)for(const end of ["loftStart","loftEnd"] as const)highlights.push(...loftRows[end].flatMap(p=>p.visual?[p.visual]:[]));
    if (neutralVisual) highlights.push(neutralVisual);
    if(faceMode&&faceVisual)highlights.push(faceVisual);
    if(oppositeTerminating&&oppositeVisual)highlights.push(oppositeVisual);
    if(draft.splitSurface)highlights.push(...geometryInputSelections(view,draft.splitSurface));
    for(const guide of draft.loftGuides??[])highlights.push(...geometryInputSelections(view,guide.curve));
    if(draft.extrusionDirection)highlights.push(...geometryInputSelections(view,draft.extrusionDirection));
    for(const p of draft.additionalProfiles??[]){
        if(p.profileSelection?.mode==="REGIONS")highlights.push(...(p.profileSelection.regionIds??[]).map(id=>profileRegionPick(view,p.sketchId,id,occurrencePath)));
        else highlights.push(sketchPick(view,p.sketchId,occurrencePath));
    }
    if(terminating&&terminationVisual)highlights.push(terminationVisual);
    const contextSelections = feature.type === "REVOLVE" && role === "axis" ? highlights.filter(s => s.kind === "sketch"||s.kind==="profile-region") : [];
    const selections = contextSelections.length ? highlights.filter(s => s.kind !== "sketch"&&s.kind!=="profile-region") : highlights;

    const seamSection=seamIndex!==undefined?draft.sections?.[seamIndex]:undefined;
    const sketchIds = (thinChains||(sweep||loft)&&role==="geometry")?upstream.filter(f=>f.sketch&&!f.suppressed).map(f=>f.id):hole ? upstream.filter(f=>f.type==="SKETCH"&&f.sketch&&!f.suppressed&&!["FAILED_SUPPORT","BLOCKED"].includes(f.sketch.support.status??"")).map(f=>f.id) : role === "seam" && seamSection ? seamSection.memberSlot!==undefined?profileSelectionIDs(view,upstream,seamSection.sketchId,seamSection.memberSlot):[seamSection.sketchId] : profileSelectionIDs(view,upstream);
    const regionCandidates=!modifier&&!loft&&!hole?profileRegionCandidates(view,profileUpstream,extraPick?extraPick.regionId?extraPick.sketchId:undefined:explicitRegions?draft.profile:undefined):[];
    const regionIDs=draft.profileSelection?.regionIds??[];
    const availableRegions=(extraPick?profileRegionCandidates(view,upstream,draft.profile):regionCandidates).find(c=>c.sketchId===draft.profile)?.regions??[];
    const availableRegionIDs=availableRegions.map(r=>r.id);
    const hasInteriors=availableRegions.some(region=>region.interior);
    const innerCount=availableRegions.filter(region=>region.interior && regionIDs.includes(region.id)).length;
    const profileAnalysis=draft.profile?view.sketchAnalyses?.[draft.profile]:undefined;
    const profileAnalysisError=explicitRegions&&draft.profile&&(!profileAnalysis?.geometryVerified||!profileAnalysis.regionIds?.length) ? profileAnalysis?.issues.map(issue=>issue.message).join("；")||"草图尚无可用的闭合区域" : undefined;
    const missingRegions=explicitRegions?regionIDs.filter(id=>!availableRegionIDs.includes(id)):[];
    const changeRegions=(action:RegionAction)=>{
      edit({profileSelection:{mode:"REGIONS",regionIds:changeRegionSelection(availableRegions,regionIDs,action)}});
      setRegionReplacement(undefined);
      setRole("profile-region");
    };
    const regionActions=explicitRegions && draft.profile && availableRegions.length>0 &&
      <Dropdown trigger={["click"]} disabled={committing || missingRegions.length>0} menu={{items:[
        {key:"material",label:hasInteriors?"全选材料区域（保留内孔）":"全选材料区域",onClick:()=>changeRegions("material")},
        ...(hasInteriors?[{key:"all",label:"全选区域（包括内孔）",onClick:()=>changeRegions("all")}]:[]),
        {key:"invert",label:"反选区域",onClick:()=>changeRegions("invert")},
        {key:"clear",label:"清空区域",disabled:!regionIDs.length,onClick:()=>changeRegions("clear")}
      ]}}>
        <Button size="small" type="text" disabled={committing || missingRegions.length>0} aria-label="批量选择轮廓区域" title={missingRegions.length?"请先替换或移除失效区域":"批量选择轮廓区域"}>批量 ▾</Button>
      </Dropdown>;
    const sketchIdsToken = JSON.stringify(sketchIds);
    let input: Record<string, unknown> | undefined, parameterError: string | undefined;
    const unresolved = picks.filter(p=>p.resolution.status!=="RESOLVED");
    const sweepReady=!sweep||!!draft.sweep?.path.geometry||!!draft.sweep?.path.entityIds.length&&upstream.some(f=>f.id===draft.sweep?.path.sketchId&&f.sketch&&!f.suppressed);
    const loftBoundaryReady=!loft||(["loftStart","loftEnd"] as const).every(end=>!draft[end]||((draft[end]!.condition!=="DIRECTION"||!!draft[end]!.directionEntityId||!!draft[end]!.direction)&&(!["G1","G2"].includes(draft[end]!.condition)||!!loftRows[end].length&&loftRows[end].every(p=>p.resolution.status==="RESOLVED"))));
    const chamferSupport = !wholeFace && draft.chamferMode ? picks.find(p=>p.definition.selection.expectedType==="FACE") : undefined;
    const edgeOrFacePicks = draft.chamferMode ? picks.filter(p=>p!==chamferSupport) : picks;
    const splitStockKey=view.part?.bodies.find(b=>b.id===draft.bodyId)?.geometryKey;
    const splitStock=inputContext?.artifact??(splitStockKey?view.artifacts?.[splitStockKey]:undefined);
    const needsComponent=splitBody&&(splitStock?.topology.solids??0)>1;
    const extraMissing=(p:NonNullable<Feature["additionalProfiles"]>[number])=>{
        const a=view.sketchAnalyses?.[p.sketchId];
        return !upstream.some(s=>s.id===p.sketchId&&s.sketch&&!s.suppressed)||!a?.geometryVerified||
            p.profileSelection?.mode==="REGIONS"&&(!p.profileSelection.regionIds?.length||p.profileSelection.regionIds.some(id=>!a.regionIds?.includes(id)));
    };
    const ready = !edgeProblem&&(!directionMode||!!draft.extrusionDirection)&&(!faceMode||!!draft.profileFace&&(!faceResolution||faceResolution.status==="RESOLVED"))&&
        (!oppositeTerminating||oppositeSelected&&(!oppositeResolution||oppositeResolution.status==="RESOLVED"))&&
        !draft.additionalProfiles?.some(extraMissing)&&(!needsComponent || picks.length===1) && (feature.type!=="REPLACE_FACE" || picks.length===1) && (!draft.filletMode || (draft.filletMode==="TWO_RADII"?picks.some(p=>p.definition.secondaryFillet)&&picks.some(p=>!p.definition.secondaryFillet):picks.length===1)) && (wholeFace || !draft.chamferMode || !!chamferSupport && edgeOrFacePicks.length>0) && loftBoundaryReady && sweepReady && (!(hole||modifier)&&draft.operation!=="NEW_BODY"?!!draft.bodyId:true) && (!terminating||!terminationLoadError&&!!(draft.terminationPlaneId||draft.terminationPlane||draft.terminationSurface)&&(!terminationResolution||terminationResolution.status==="RESOLVED")) && (!explicitRegions||regionIDs.length>0&&!missingRegions.length) && (!thinChains||!!draft.thinWall?.entityIds?.length) && validRevision && !loadingInput && !binding && !inputError && (!(modifier||hole) || !feature.id && !insertion || !!inputContext) && !unresolved.length && (!neutralResolution || neutralResolution.status==="RESOLVED") && (hole ? holeReady&&(!holeRefs.some(p=>!!p.geometry)||!!draft.holeDirection)&&(!draft.holeDirection||geometryInputAvailable(view,draft.holeDirection))&&!!draft.bodyId : loft ? (draft.sections?.length ?? 0) >= 2 && !!draft.sections?.some(s=>!s.point) && !draft.sections?.some((s,i)=>s.point&&i!==0&&i!==draft.sections!.length-1) : modifier ? (mergeFaces ? draft.mergeScope==="BODY" || picks.length>=2 : splitBody || picks.length > 0) && !!draft.bodyId && (!planeModifier || !!draft.neutralPlaneId || !!draft.neutralPlane || !!draft.splitSurface) : (faceMode||!!draft.profile) && (feature.type !== "REVOLVE" || !!draft.axisEntityId || !!draft.axisReference));
    try {
        const value = { ...draft,loftStart:draft.loftStart?{...draft.loftStart}:undefined,loftEnd:draft.loftEnd?{...draft.loftEnd}:undefined,thread:draft.thread?{...draft.thread}:undefined,thinWall:draft.thinWall?{...draft.thinWall}:undefined, edgeScope:edgeSet?.scope,selections: edgeSet?[edgeSet.seed.definition,...edgeSet.excluded.map(p=>({...p.definition,edgeExcluded:true}))]:
            draft.mergeScope==="BODY" ? undefined : modifier ? picks.map(p => p.definition) : draft.selections }, expressions: Record<string, string> = {};
        const read = (slot: SolidQuantitySlot, text: string) => { const parsed = solidParameterEdit(slot, text, original.current[slot], unit); if (parsed.value !== undefined) {
            if(slot==='loft:startMagnitude'||slot==='loft:endMagnitude'){const end=slot==='loft:startMagnitude'?'loftStart':'loftEnd';if(value[end])value[end]!.magnitude=parsed.value;}
            else if((slot==='thread:majorDiameter'||slot==='thread:pitch'||slot==='thread:depth')){if(value.thread)value.thread[slot.slice(7) as 'pitch'|'depth'|'majorDiameter']=parsed.value;}
            else if(slot==='thin:thickness'||slot==='thin:thickness2'){if(value.thinWall)value.thinWall[slot==='thin:thickness'?'thickness':'thickness2']=parsed.value;}
            else value[slot] = parsed.value;
        } if (parsed.expression !== undefined)
            expressions[slot] = parsed.expression; };
        if(hole){
 if (!value.holeStandard) read("diameter",diameter);
 if(draft.extent==="BLIND")read("depth",depth);
 if(draft.drillTipAngle&&draft.extent==="BLIND")read("drillTipAngle",tipAngle);else {delete value.drillTipAngle;delete value.depthConvention;}
 if(value.thread){read("thread:majorDiameter",threadDiameter);read("thread:pitch",threadPitch);read("thread:depth",threadDepth);}
 value.holeKind=draft.holeKind??"SIMPLE";
 if(value.holeKind!=="SIMPLE")read("recessDiameter",recessDiameter);else delete value.recessDiameter;
 if(value.holeKind==="COUNTERBORE")read("recessDepth",recessDepth);else delete value.recessDepth;
 if(value.holeKind==="COUNTERSINK")read("countersinkAngle",countersinkAngle);else delete value.countersinkAngle;
}
        else if (!loft&&!sweep && !splitBody && !["SPLIT_FACE","REPLACE_FACE","DELETE_FACE","MERGE_FACES"].includes(feature.type)) {
            if (angular) {
                read("angle", angle);
                if(feature.type==="REVOLVE"&&draft.extent==="TWO_SIDED"){
                    read("angle2",angle2);
                    if(!expressions.angle&&!expressions.angle2&&(value.angle??0)+(value.angle2??0)>360+1e-10)throw new CommandInputError("两侧角度之和不能超过 360°");
                }else delete value.angle2;
            }
            else if (draft.extent !== "THROUGH_ALL" && !associated) {
                read("length", length);
                if (draft.extent === "TWO_SIDED" || draft.chamferMode==="TWO_DISTANCES" || draft.filletMode==="VARIABLE_MIDPOINT") read("length2", second);
                if(draft.filletMode==="TWO_RADII")read("filletRadius2",groupRadius);
                if (draft.chamferMode==="DISTANCE_ANGLE") read("angle",angle);
            }
        }
        if(value.loftStart)read("loft:startMagnitude",startMagnitude);if(value.loftEnd)read("loft:endMagnitude",endMagnitude);
        if (linear && draft.extrusionVector) {
            value.extrusionVector=extrusionVector(vectorText);
        }
        if (linear && draft.extrusionDraft!==undefined) read("extrusionDraft",extrusionDraft);
        if (linear && draft.oppositeExtent==="FINITE") read("length2",second);
        if (linear && draft.oppositeExtent!=="FINITE" && draft.extent!=="TWO_SIDED") delete value.length2;
        if (linear && oppositeAssociated) read("oppositeOffset",oppositeOffset);else delete value.oppositeOffset;
        if(split&&!surfaceCutter)read("splitOffset",splitOffset);
        if(linear&&draft.extent!=="THROUGH_ALL")read("startOffset",startOffset);else delete value.startOffset;
        if(linear&&associated)read("endOffset",endOffset);else delete value.endOffset;
        if(value.thinWall){read("thin:thickness",thinThickness);if(value.thinWall.mode==="TWO_SIDED")read("thin:thickness2",thinSecond);else delete value.thinWall.thickness2;}
        const common = { ...frozen.current,requestId: intent.current, parameterExpressions: expressions };
        if (ready && (!insertion || !!inputContext))
            input = feature.id ? { ...common, type: "EDIT_FEATURE", targetId: feature.id, expectedFeatureDigest: digest, feature: value } : modifier ? { ...common, type: "CREATE_MODIFY_FEATURE", feature: value,afterFeatureId:insertion?.afterFeatureId,versionId:insertion?.versionId,geometryKey:insertion?inputContext?.artifact.geometryKey:undefined } : loft||hole||sweep ? { ...common, type: "CREATE_SOLID_FEATURE", feature: value,afterFeatureId:insertion?.afterFeatureId,versionId:insertion?.versionId,geometryKey:insertion?inputContext?.artifact.geometryKey:undefined } : { ...common, type: "CREATE_SOLID_FEATURE", afterFeatureId:insertion?.afterFeatureId, versionId:insertion?.versionId, geometryKey:insertion?inputContext?.artifact.geometryKey:undefined, profileFace:value.profileFace,additionalProfiles:value.additionalProfiles,oppositePlaneId:value.oppositePlaneId,oppositePlane:value.oppositePlane,oppositeSurface:value.oppositeSurface,extrusionDirection:value.extrusionDirection,extrusionVector:value.extrusionVector,extrusionDraft:value.extrusionDraft,oppositeExtent:value.oppositeExtent,oppositeOffset:value.oppositeOffset,terminationPlaneId:value.terminationPlaneId,terminationPlane:value.terminationPlane,terminationSurface:value.terminationSurface,startOffset:value.startOffset,endOffset:value.endOffset,thinWall:value.thinWall,sketchId: value.profile, profileSelection:value.profileSelection, profileMemberSlot:value.profileMemberSlot, generator: value.type, materialScope:value.materialScope,bodyId: value.bodyId, operation: value.operation, length: linear?value.length??1:undefined, length2: linear&&(value.extent==="TWO_SIDED"||value.oppositeExtent==="FINITE")?value.length2:undefined, angle: angular?value.angle??360:undefined, angle2:value.angle2, extent: value.extent, axisEntityId: value.axisEntityId,axisReference:value.axisReference, reversed: value.reversed };
    }
    catch (cause) {
        parameterError = fieldErrorText(cause);
    }
    const planeGeometryKeys=feature.id||insertion?[...new Set([...planeInputs.map(a=>a.geometryKey),...(inputContext?[inputContext.artifact.geometryKey]:[])])]:view.part!.bodies.filter(b=>b.geometryKey).map(b=>b.geometryKey!);
    const preview = useFeaturePreview(view.document.id, view.document.versionId, input, draft.operation??(["FILLET","CHAMFER","SHELL"].includes(feature.type)?"REMOVE":modifier?"INTERSECT":undefined), (artifact,operation,sibling)=>onPreview(artifact,operation,undefined,sibling));
    const referenceProblem=group&&!holeRefs.length?"请在来源草图中添加普通定位点或轮廓圆，或更换孔位来源":!loadingInput&&(unresolved.length||missingRegions.length||holeRefs.length&&!holeReady||terminationResolution&&terminationResolution.status!=='RESOLVED'||neutralResolution&&neutralResolution.status!=='RESOLVED')?'输入引用已失效，请重新选择':undefined;
    const feedback=useFeatureDialogFeedback(error??inputError??terminationLoadError??profileAnalysisError??preview.notificationFailure??(!validRevision&&!committing?'模型已改变，请重新打开命令':planeErrors.length?`参考阶段加载失败：${planeErrors.join('、')}`:referenceProblem),solidFeatureNames[feature.type]??'实体特征',parameterError,preview.repairRequired,inputError||terminationLoadError?()=>setInputAttempt(n=>n+1):planeErrors.length?()=>setPlaneLoadAttempt(n=>n+1):preview.notificationFailure?preview.retry:undefined);
    const candidateQuantities=preview.parameterCandidates?.filter(p=>feature.id?p.ownerFeatureId===feature.id:!view.part?.parameters?.some(old=>old.parameterId===p.parameterId));
    const bore=candidateQuantities?.find(p=>p.propertySlot==='diameter'),recess=candidateQuantities?.find(p=>p.propertySlot==='recessDiameter'),cone=candidateQuantities?.find(p=>p.propertySlot==='countersinkAngle');
    const coneDepth=bore?.evaluatedValue&&recess?.evaluatedValue&&cone?.evaluatedValue?parameterDisplayValue({...bore,displayUnit:unit,evaluatedValue:{...bore.evaluatedValue,siValue:(recess.evaluatedValue.siValue-bore.evaluatedValue.siValue)/(2*Math.tan(cone.evaluatedValue.siValue/2))}}):'—';
    const dynamicPath=draft.sweep?.path.follow?draft.sweep.path.sketchId:draft.thinWall?.follow?draft.profile:undefined;
    const resolvedMembers=preview.result?.resolvedMembers;
    if(dynamicPath&&resolvedMembers){
        const selected=new Set(selections.filter(s=>s.kind==="visual"&&s.featureId===dynamicPath).map(s=>s.entityId));
        for(const id of resolvedMembers)if(!selected.has(id))selections.push({...occurrenceContext,kind:"visual",visualType:"CURVE",id:`chain:${dynamicPath}:${id}`,featureId:dynamicPath,entityId:id,documentId:view.document.id,versionId:version.current,occurrencePath});
    }
    const limits=[terminating?terminationVisual:undefined,oppositeTerminating?oppositeVisual:undefined,neutralVisual].filter((v):v is SelectionItem=>!!v);
    const highlightsToken=JSON.stringify([selections,contextSelections,limits,!!preview.failure,edgeSet?.scope]);
    acceptedSections.current=preview.loftSections;
    const connectionLines=showConnections?preview.loftConnections:undefined;
    const connectionCount=connectionLines?.length??0;
    const activeConnection=connection<connectionCount?connection:0;
    useEffect(() => {
        const nextRole=role==="profile-region"&&draft.profile&&!binding?
          feature.type==="REVOLVE"&&!draft.axisEntityId&&!draft.axisReference?"axis":sweep&&!draft.sweep?.path.geometry&&!draft.sweep?.path.entityIds.length?"geometry":undefined:undefined;
        const seedNext:FeatureSelectionSession["seedNext"]=nextRole?{role:nextRole,accept:(s:SelectionItem)=>nextRole==="axis"?acceptsGeometryReference(view,s,"axis",upstream):
          s.kind==="edge"||s.kind==="visual"&&s.visualType==="CURVE"||upstream.some(f=>f.id===(s.result?.featureId??s.entityId??s.id)&&f.result?.domain==="WIRE_SET"),
          onPick:(s:SelectionItem)=>pickRef.current(s,nextRole)}:undefined;
        callbacks.current.onSelectionSession(role?{limits,failedInputs:!!preview.failure,seedNext, seedEnabled:!edgeSet&&!feature.id&&!insertion&&!resume&&(!hole||!binding),seedSlot:role,seedMultiple:modifier||loft||!!draft.holePoints||role==='profile-region'||role==='geometry',...occurrenceContext,role,topologyPick:(loft&&role==='point'||hole&&role==='point')?'VERTEX':(role==='axis'||hole&&role==='direction'||(sweep||loft)&&role==='geometry')?'EDGE':undefined,accept:split&&role==='geometry'?s=>s.kind==='face'||upstream.some(f=>f.id===(s.result?.featureId??s.entityId??s.id)&&f.result?.domain==='SHEET_SET'):(linear&&role==='direction'||role==='axis'||hole&&(role==='direction'||role==='point')||loft&&role==='point')?s=>(s.ownerDocumentId??s.documentId)===view.document.id&&(s.occurrencePath??'')===(occurrencePath??'')&&(!s.versionId||s.versionId===version.current)&&acceptsGeometryReference(view,s,role==='axis'?'axis':role==='direction'?'direction':'point',upstream):(sweep||loft)&&role==='geometry'?s=>(s.ownerDocumentId??s.documentId)===view.document.id&&(s.occurrencePath??'')===(occurrencePath??'')&&(!s.versionId||s.versionId===version.current)&&(s.kind==='edge'||s.kind==='visual'&&s.visualType==='CURVE'&&upstream.some(f=>f.id===s.featureId&&f.sketch)||upstream.some(f=>f.id===(s.result?.featureId??s.entityId??s.id)&&f.result?.domain==='WIRE_SET')):undefined,project:role==="plane"&&(reversePicking?draft.oppositeExtent==="TO_SURFACE":surface)?s=>s.kind==='plane'?null:s:undefined,sketchPoints:hole?upstream.filter(f=>sketchIds.includes(f.id)).flatMap(f=>f.sketch?.entities.filter(e=>!e.sourceEntityId&&!e.suppressed).map(e=>({sketchId:f.id,entityId:e.id}))??[]):undefined,planeGeometryKeys:needsSourceStages?planeGeometryKeys:undefined, profileRegions:explicitRegions||extraPick?regionCandidates:undefined, connectionLines,activeConnection, documentId: view.document.id, versionId: version.current, occurrencePath, bodyId: modifier&&role!=="geometry" ? draft.bodyId : undefined, geometryKey:modifier && role!=="geometry" && (feature.id || insertion) ? inputContext?.artifact.geometryKey : undefined, sketchIds, contextSelections: contextSelections.map(s => ({ ...occurrenceContext, ...s })), selections: selections.map(s => ({ ...occurrenceContext, ...s })), onPick: s => pickRef.current(s) }:group||dynamicPath||selections.length||connectionCount?{connectionLines,activeConnection,limits,failedInputs:!!preview.failure,
          ...occurrenceContext,role:group?"point":"geometry",documentId:view.document.id,versionId:version.current,occurrencePath,
          sketchIds:group||dynamicPath?[group?.sketchId??dynamicPath!]:draft.profile?[draft.profile]:[],selections:selections.map(s=>({...occurrenceContext,...s})),accept:()=>false,onPick:()=>{}
        }:undefined);
    }, [role,!!binding,reversePicking,draft.oppositeExtent,JSON.stringify(extraPick), group?.sketchId,dynamicPath, highlightsToken, sketchIdsToken, draft.bodyId,inputContext?.artifact.geometryKey,showConnections,activeConnection,JSON.stringify(preview.loftConnections),explicitRegions,draft.profile,terminating,surface,JSON.stringify(planeGeometryKeys)]);
    const apply = async () => { if (!input || !preview.ready || committing)
        {feedback.reportValidation();return;} setCommitting(true); try {
        const candidate = await preview.ensure();
        if (!candidate.artifact) throw new Error("未生成实体预览，请检查轮廓和上游输入");
        const updated = await onApply({ ...input, previewId: candidate.previewId });
        if (isPad(draft) && updated?.part) rememberCommittedPad(defaultsOwner,view,updated,feature.id);
        if(onCreated&&!feature.id&&updated?.part){
            const before=new Set(view.part?.features.map(f=>f.id));
            const created=updated.part.features.find(f=>!before.has(f.id)&&f.type===feature.type);
            if(created)onCreated(created,keepCreating,updated.document.versionId);
        }
        onClose();
    }
    catch (cause) {
        setError(cause);
        setCommitting(false);
    } };
    const name = (id?: string) => upstream.find(f => f.id === id)?.name ?? (id?"引用草图已丢失":"未选择");
    const sketchDraft=():SolidFeatureDraft=>({feature:draft,vectorText,unit,intentId:intent.current,quantities:{extrusionDraft,oppositeOffset,filletRadius2:groupRadius,"loft:startMagnitude":startMagnitude,"loft:endMagnitude":endMagnitude,drillTipAngle:tipAngle,"thread:majorDiameter":threadDiameter,"thread:pitch":threadPitch,"thread:depth":threadDepth,length,length2:second,splitOffset,startOffset,endOffset,"thin:thickness":thinThickness,"thin:thickness2":thinSecond,angle,angle2,diameter,depth,recessDiameter,recessDepth,countersinkAngle}});
    const chainMode=(follow:import('../../types').ChainFollow|undefined,ids:string[],onChange:(value?:import('../../types').ChainFollow)=>void)=>
        <CommandField label="线链范围" width="content">
          <Segmented value={follow??"EXACT"} options={[{value:"EXACT",label:"逐条"},{value:"CONTINUOUS",label:"连续链",disabled:ids.length!==1},{value:"TANGENT",label:"相切链",disabled:ids.length!==1}]}
            onChange={m=>onChange(m==="EXACT"?undefined:m as import('../../types').ChainFollow)}/>
          {follow&&resolvedMembers&&<small>已连接 {resolvedMembers.length} 条曲线 · </small>}
          {(follow||ids.length>1)&&<small>{follow?sweep?"从首段向后跟随，保持截面起点":"向两端跟随曲线增删":"动态跟随需单选基准曲线"}</small>}
        </CommandField>;
    const chainField = draft.thinWall&&thinChains&&<FeaturePickField label={rib?"筋中心线":"薄壁线链"} mode="multiple" active={role==='geometry'&&!thinReplacement} onActivate={()=>{setThinReplacement(undefined);setRole('geometry')}} onClear={draft.thinWall.entityIds?.length?()=>editThin({entityIds:[],directions:undefined}):undefined} items={(draft.thinWall.entityIds??[]).map((id,i)=>{
     const entity=upstream.find(f=>f.id===draft.profile&&!f.suppressed)?.sketch?.entities.find(e=>e.id===id&&!e.suppressed);
     return {key:id,actionLabel:`线链曲线 ${i+1}`,value:entity?.name??`曲线 ${i+1}`,error:!entity,state:entity?'RESOLVED':'MISSING',active:role==='geometry'&&thinReplacement===id,selections:highlights.filter(s=>s.kind==='visual'&&s.entityId===id),onActivate:()=>{setThinReplacement(id);setRole('geometry')},onClear:()=>editThin({entityIds:draft.thinWall!.entityIds!.filter(value=>value!==id),directions:draft.thinWall!.directions?.filter(value=>value.entityId!==id)})};
    })}/>;
    async function toggleSuppression() {
        if (!feature || !digest || committing || version.current !== view.document.versionId) return;
        setCommitting(true);
        try {
            await onApply(featureSuppressionCommand(feature, digest, version.current));
            onClose();
        } catch (cause) {
            setError(cause);
            setCommitting(false);
        }
    }
    const unitScale={mm:1,cm:10,m:1000,in:25.4}[unit];
    const localLabel=feature.type==="DRAFT"?"拔模角":feature.type==="SHELL"&&!draft.reversed?"壁厚":
        !edgeSet&&!wholeFace&&!draft.filletMode&&!draft.chamferMode?
            feature.type==="FILLET"?"半径":feature.type==="CHAMFER"?"距离":undefined:undefined;
    const setLocal=(id:string,localValue?:number)=>setPicks(items=>items.map(p=>
        p.id===id?{...p,definition:{...p.definition,localValue}}:p));
    const localAction=(p:BoundPick,i:number)=>{
        if(!localLabel)return;
        const on=p.definition.localValue!==undefined;
        const label=feature.type==="SHELL"?(on?"保留壁":"开口"):"局部"+localLabel;
        return <Button size="small" aria-label={label+" "+(i+1)} aria-pressed={on} type={on?"primary":"default"}
            disabled={committing||loadingInput||!!binding}
            onClick={()=>setLocal(p.id,on?undefined:(feature.type==="DRAFT"?draft.angle:draft.length)||1)}>{label}</Button>;
    };
    const stations=draft.filletStations??[];
    const addStation=()=>{
        const positions=[0,.5,1,...stations.map(s=>s.position)].sort((a,b)=>a-b);
        let position=.25,gap=0;
        positions.slice(1).forEach((end,i)=>{
            if(end-positions[i]>gap){gap=end-positions[i];position=end-gap/2;}
        });
        edit({filletStations:[...stations,{position,radius:draft.length||1}].sort((a,b)=>a.position-b.position)});
    };
    const createProfile=onSketch&&<Button size="small" disabled={committing||!!binding} onClick={()=>onSketch(sketchDraft())}>新建草图</Button>;
    const inlineProfile=!draft.profile&&!rib;
    const hasPath=!!(draft.sweep?.path.geometry||draft.sweep?.path.entityIds.length);
    const createPath=onSketch&&<Button size="small" disabled={committing} onClick={()=>onSketch({...sketchDraft(),inputRole:'SWEEP_PATH'})}>创建路径草图</Button>;
    const previewStatus=binding||loadingInput||preview.pending ? <CommandStatus pending/> :
      preview.result?.artifact&&<div className="solid-preview-summary" role="status">
        <span>{preview.repairRequired?.length?"当前步骤":({NEW_BODY:"新实体",ADD:"加料",REMOVE:"切除",INTERSECT:"交集"} as Record<string,string>)[draft.operation??""]??"预览"}</span>
        <span title={preview.result.resultBodyName}>{preview.result.resultBodyName} · {preview.result.artifact.topology.solids} 个实体</span>
        {!!preview.repairRequired?.length&&<span>下游需要修复</span>}
      </div>;
    return <DimensionSources.Provider value={upstream}><CommandDialog setPreviewField={preview.setPreviewField} id="solid-feature-editor" open title={`${feature.id ? "编辑" : "创建"} ${rib?"加强筋":solidFeatureNames[feature.type] ?? feature.type}`} size="S" confirmText={feature.id?"保存":"创建"} onClose={onClose} onCancelPick={cancelPick} headerStatus={previewStatus}
    secondaryActions={onCreated&&<><label className="solid-continuous"><input type="checkbox" disabled={committing} checked={keepCreating} onChange={event=>setKeepCreating(event.target.checked)}/>连续创建</label>{inherited&&<small>已沿用尺寸</small>}</>}
    onConfirm={apply} confirmLoading={committing} confirmDisabled={!input || !preview.ready || committing}>
  <fieldset disabled={committing} aria-busy={loadingInput} onBlurCapture={feedback.onBlurCapture} className="instance-pattern-fields feature-input-fields">
   {modifier&&input&&!!preview.failure&&validRevision&&!binding&&<ModifierIsolation
      view={view} command={input} failure={preview.failure} members={picks}
      exclude={ids=>{setPicks(current=>current.filter(p=>!ids.has(p.id)));setReplacement(undefined);}}/>}
   {modifier&&input&&!!preview.failure&&validRevision&&!boundSlot(angular?"angle":"length")&&<ModifierRecovery view={view} command={input} failure={preview.failure} text={angular?angle:length} unit={unit} adopt={angular?setAngle:setLength}/>}
   {!modifier&&!rib&&(draft.operation==="REMOVE"||draft.operation==="ADD")&&<MaterialScopeField view={view} feature={draft} upstream={upstream} result={preview.result} onChange={materialScope=>edit({materialScope})}/>}
   {preview.result?.memberChanges?.filter(c=>c.role==="实体边").map(c=><small role="status" key={c.featureId}>{c.name} · 动态边集新增 {c.added?.length??0} 条，移除 {c.removed?.length??0} 条</small>)}
   {rib&&chainField}
   {thinChains&&chainMode(draft.thinWall?.follow,draft.thinWall?.entityIds??[],follow=>editThin({follow}))}
   {faceMode&&<FeaturePickField label="轮廓面" active={role==="face"} selected={!!draft.profileFace}
      value={faceResolution&&faceResolution.status!=="RESOLVED"?inputStatusText(faceResolution):draft.profileFace?"已选平面 · 保留内孔":"选择实体平面"}
      selections={faceVisual?[faceVisual]:[]} disabled={loadingInput||!!binding} onActivate={()=>setRole("face")}
      onClear={draft.profileFace?()=>{edit({profileFace:undefined});setFaceResolution(undefined);setFaceVisual(undefined);setRole("face")}:undefined}/>}
   {!faceMode && !rib && !modifier && !loft && !hole && <FeaturePickField mode={explicitRegions?"multiple":"single"} label="轮廓" pickHint="选择闭合区域" value={draft.profile ? name(draft.profile) : explicitRegions?"选择闭合区域":"选择草图"} selected={!!draft.profile} selections={highlights.filter(s=>s.kind==='sketch'||s.kind==='profile-region'&&s.featureId===draft.profile)} items={explicitRegions?regionIDs.map((id,i)=>({key:id,actionLabel:`区域 ${i+1}`,value:`${name(draft.profile!)} / 区域 ${i+1}`,state:availableRegionIDs.includes(id)?'RESOLVED':'MISSING',error:!availableRegionIDs.includes(id),detail:availableRegionIDs.includes(id)?profileAnalysis?.regionViews?.some(r=>r.id===id&&r.interior)?'内区 · 与周围区域合选会填孔':profileAnalysis?.regionViews?.find(r=>r.id===id)?.holes?.length?'保留内孔':undefined:profileAnalysisError?'上游草图不可用':'区域已失效',active:role==='profile-region'&&regionReplacement===id,selections:highlights.filter(s=>s.kind==='profile-region'&&s.featureId===draft.profile&&s.regionId===id),onActivate:()=>{setRegionReplacement(id);setRole('profile-region')},onClear:()=>{edit({profileSelection:{mode:'REGIONS',regionIds:regionIDs.filter(r=>r!==id)}});setRegionReplacement(undefined)}})):undefined} active={role === profileRole&&!regionReplacement&&!extraPick} onActivate={() => {setSweepPickingSketch(false);setRole(profileRole)}} onClear={draft.profile ? () => {edit({ profile: undefined,profileMemberSlot:undefined,profileSelection:explicitRegions?{mode:"REGIONS",regionIds:[]}:draft.profileSelection });setRegionReplacement(undefined);} : undefined} actions={inlineProfile?createProfile:regionActions}
     detail={explicitRegions&&innerCount>0 ? <span role="status">已选 {innerCount} 个内区，与周围区域合选会填孔</span> : undefined}/>}
   {!modifier&&!loft&&!hole&&<>
    {!faceMode&&onSketch&&!inlineProfile&&<CommandField label="输入草图" width="content">{draft.profile&&<Button size="small" disabled={!upstream.some(f=>f.id===draft.profile&&f.sketch)||committing||!!binding} onClick={()=>onSketch(sketchDraft(),draft.profile)}>编辑草图</Button>}{createProfile}</CommandField>}
    {!rib&&<CommandField label="轮廓范围" width="content">
      <Segmented value={faceMode?"FACE":explicitRegions?"REGIONS":"WHOLE_SKETCH"}
        options={[{value:"REGIONS",label:"选定区域"},{value:"WHOLE_SKETCH",label:"整张草图"},...(linear&&!draft.thinWall?[{value:"FACE",label:"实体面"}]:[])]}
        onChange={mode=>{
            const face=mode==="FACE";
            setFaceMode(face);setFaceVisual(undefined);setFaceResolution(undefined);setRegionReplacement(undefined);
            edit({profileFace:undefined,...(face?{profile:undefined,profileMemberSlot:undefined,additionalProfiles:undefined}:{}),
                profileSelection:face?undefined:mode==="REGIONS"?{mode:"REGIONS",regionIds:[]}:{mode:"WHOLE_SKETCH"}});
            setRole(face?"face":mode==="REGIONS"?"profile-region":"profile");
        }}/>
    </CommandField>}
    {linear&&!faceMode&&!draft.thinWall&&draft.profileMemberSlot===undefined&&<>
       {(draft.additionalProfiles??[]).map(p=>{
           const ids=p.profileSelection?.regionIds;
           const remove=()=>{edit({additionalProfiles:draft.additionalProfiles?.filter(r=>r!==p)});setRole(undefined)};
           const active=extraPick?.sketchId===p.sketchId;
           return <FeaturePickField key={p.sketchId} label={name(p.sketchId)} value={ids?"选定区域":"整张草图"} selected
             active={active&&!extraPick?.regionId} error={extraMissing(p)?"草图或区域已失效，请重选":undefined}
             selections={highlights.filter(s=>s.kind==="sketch"&&s.id===p.sketchId||s.kind==="profile-region"&&s.featureId===p.sketchId)}
             onActivate={()=>setRole("profile-region",false,{sketchId:p.sketchId})} onClear={remove}
             items={ids?.map((id,i)=>({
                 key:id,value:`区域 ${i+1}`,error:!view.sketchAnalyses?.[p.sketchId]?.regionIds?.includes(id),
                 active:active&&extraPick?.regionId===id,
                 selections:highlights.filter(s=>s.kind==="profile-region"&&s.featureId===p.sketchId&&s.regionId===id),
                 onActivate:()=>setRole("profile-region",false,{sketchId:p.sketchId,regionId:id}),
                 onClear:()=>{edit({additionalProfiles:changeAdditionalProfile(draft,{sketchId:p.sketchId},p.sketchId,id)});setRole(undefined)}
             }))}/>;
       })}
       {draft.profile&&<CommandField label="共面轮廓" width="content">
          <Button size="small" disabled={(draft.additionalProfiles?.length??0)>=31}
            onClick={()=>extraPick?setRole(undefined):setRole("profile-region",false,{})}>{extraPick?"取消选取":"添加草图或区域"}</Button>
       </CommandField>}
    </>}


   </>}
   {sweep&&draft.sweep&&<>
    {!draft.sweep.path.geometry&&<FeaturePickField label="路径草图" actions={!draft.sweep.path.sketchId&&createPath} value={draft.sweep.path.sketchId?name(draft.sweep.path.sketchId):'选择草图'} selected={!!draft.sweep.path.sketchId} active={role==='profile'&&sweepPickingSketch} onActivate={()=>{setSweepPickingSketch(true);setSweepReplacement(undefined);setRole('profile')}} onClear={draft.sweep.path.sketchId?()=>editSweep({path:{sketchId:'',entityIds:[]}}):undefined}/>}
    <FeaturePickField label={draft.sweep.path.geometry?"路径":"路径曲线"} pickHint="直接选择曲线" mode={draft.sweep.path.geometry?"single":"multiple"} value={draft.sweep.path.geometry?geometryInputName(view,draft.sweep.path.geometry):`${draft.sweep.path.entityIds.length} 条曲线`} selected={!!draft.sweep.path.geometry||!!draft.sweep.path.entityIds.length} active={role==='geometry'&&!sweepReplacement} onActivate={()=>{setSweepPickingSketch(false);setSweepReplacement(undefined);setRole('geometry')}} onClear={draft.sweep.path.geometry||draft.sweep.path.entityIds.length?()=>editSweep({path:{sketchId:"",entityIds:[]}}):undefined} items={draft.sweep.path.geometry?undefined:draft.sweep.path.entityIds.map((id,i)=>{
     const entity=upstream.find(f=>f.id===draft.sweep!.path.sketchId&&!f.suppressed)?.sketch?.entities.find(e=>e.id===id&&!e.suppressed);
     return {key:id,actionLabel:`路径曲线 ${i+1}`,value:entity?.name??`曲线 ${i+1}`,state:entity?'RESOLVED':'MISSING',error:!entity,active:role==='geometry'&&sweepReplacement===id,selections:highlights.filter(s=>s.kind==='visual'&&s.entityId===id),onActivate:()=>{setSweepReplacement(id);setRole('geometry')},onClear:()=>editSweep({path:{...draft.sweep!.path,entityIds:draft.sweep!.path.entityIds.filter(value=>value!==id),direction:draft.sweep!.path.direction?.entityId===id?undefined:draft.sweep!.path.direction}})};
    })}/>
    {hasPath&&!draft.sweep.path.geometry&&chainMode(draft.sweep.path.follow,draft.sweep.path.entityIds,follow=>editSweep({path:{...draft.sweep!.path,follow,direction:undefined}}))}
    {hasPath&&<CommandField label="反转路径" width="content"><Switch aria-label="反转扫掠路径" checked={draft.sweep.path.reversed} onChange={reversed=>editSweep({path:{...draft.sweep!.path,reversed}})}/>{draft.sweep.path.direction&&<Button size="small" onClick={()=>editSweep({path:{...draft.sweep!.path,direction:undefined}})}>重设路径起点</Button>}</CommandField>}
    <CommandField label="截面定位" width="content">
     <Segmented value={draft.sweep.alignProfile?"START":"ORIGINAL"} options={[{value:"ORIGINAL",label:"原位"},{value:"START",label:"对齐路径起点"}]}
       onChange={mode=>editSweep({alignProfile:mode==="START"})}/>
    </CommandField>
    {draft.sweep.alignProfile&&<small>将截面草图原点移到路径起点，法向转到起始切向，保留轮廓相对原点的位置。</small>}
    <CommandField label="截面姿态" width="content"><Segmented value={draft.sweep.frameMode} options={[{value:'CORRECTED_FRENET',label:'修正标架'},{value:'FRENET',label:'曲率标架'},{value:'FIXED',label:'固定姿态'}]} onChange={value=>editSweep({frameMode:value as NonNullable<Feature['sweep']>['frameMode']})}/></CommandField>
    {draft.sweep.frameMode==="FIXED"&&<small>截面保持平行。适用于沿初始方向持续前进的光滑直线或圆弧，截面不能含内孔。</small>}
    {draft.sweep.frameMode!=="FIXED"&&!draft.sweep.path.geometry&&<CommandField label="路径转角" width="content"><Segmented value={draft.sweep.cornerMode} options={[{value:'MITER',label:'直线斜接'},{value:'G1_ONLY',label:'仅光滑连接'}]} onChange={value=>editSweep({cornerMode:value as NonNullable<Feature['sweep']>['cornerMode']})}/></CommandField>}
    {onSketch&&hasPath&&<Button size="small" disabled={committing||!!binding}
     onClick={()=>onSketch({...sketchDraft(),inputRole:"SWEEP_NORMAL"})}>在路径起点新建截面</Button>}
    {onSketch&&!draft.sweep.path.geometry&&draft.sweep.path.sketchId&&<CommandField label="路径输入" width="content"><Button size="small" disabled={committing} onClick={()=>onSketch({...sketchDraft(),inputRole:'SWEEP_PATH'},draft.sweep!.path.sketchId)}>编辑路径草图</Button>{createPath}</CommandField>}
   </>}
   {insertion&&<CommandField label="插入位置" width="expression"><span>{insertion.label} 之后</span></CommandField>}
   {hole&&<>
    {feature.id&&!holeReady&&<strong role="alert">孔位需要修复</strong>}
    <CommandField label="孔位范围" width="content">
     <Segmented value={group?.kind??"EXACT"} options={[{value:"EXACT",label:"指定孔位"},{value:"POINT",label:"全部定位点"},{value:"CIRCLE",label:"全部圆心"}]} onChange={v=>setGroup(v==="EXACT"?undefined:v as "POINT"|"CIRCLE")}/>
    </CommandField>
    {group?<CommandField label="定位草图" width="content">
      <Select aria-label="定位草图" value={group.sketchId||undefined} placeholder="选择来源草图" options={upstream.filter(s=>s.sketch&&!s.suppressed).map(s=>({value:s.id,label:s.name}))} onChange={id=>setGroup(group.kind,id)}/>
      <small>{holeRefs.length} 个孔位 · 跟随增删，排除构造和投影元素</small>
    </CommandField>:<>
    <FeaturePickField label="定位点" pickHint="选择点或圆心" mode={draft.holePoints?'multiple':'single'} value={draft.holePoints?`${holeRefs.length} 个定位点`:draft.holePoint?holeReady?`${draft.holePoint.geometry?geometryInputName(view,draft.holePoint.geometry):name(draft.holePoint.sketchId)} · 已选择定位点`:pointResolution?inputStatusText(pointResolution):'原定位点已失效':'选择定位点'} selected={!!holeRefs.length} selections={highlights} active={role==='point'&&!holeReplacement} onActivate={()=>{setHoleReplacement(undefined);setRole('point')}} onClear={holeRefs.length?()=>{pointReplaced.current=true;edit(draft.holePoints?{holePoints:[]}:{holePoint:undefined});setPointResolution(undefined)}:undefined}
      items={draft.holePoints?.map((p,i)=>({key:holeKey(p),actionLabel:`孔位 ${i+1}`,value:`${p.geometry?geometryInputName(view,p.geometry):name(p.sketchId)} / 孔位 ${i+1}`,state:validHoleRef(p)?'RESOLVED':'MISSING',error:!validHoleRef(p),active:role==='point'&&holeReplacement===holeKey(p),onActivate:()=>{setHoleReplacement(holeKey(p));setRole('point')},onClear:()=>{pointReplaced.current=true;edit({holePoints:draft.holePoints!.filter(q=>holeKey(q)!==holeKey(p))});setPointResolution(undefined)}}))}/>
    </>}
    {(!group||onSketch)&&<div className="solid-inline-options">
     {!group&&<span>多点孔组<Switch aria-label="多点孔组" checked={!!draft.holePoints} disabled={committing||!!draft.holePoints&&draft.holePoints.length>1} onChange={group=>{edit(group?{holePoints:draft.holePoint?[draft.holePoint]:[],holePoint:undefined}:{holePoint:draft.holePoints?.[0],holePoints:undefined});setPointResolution(undefined);setRole('point')}}/></span>}
     {onSketch&&<>
     {holeSource&&<Button size="small" disabled={!upstream.some(s=>s.id===holeSource&&s.sketch)} onClick={()=>onSketch(sketchDraft(),holeSource)}>编辑定位草图</Button>}
     <Button size="small" onClick={()=>onSketch({...sketchDraft(),inputRole:"HOLE_GROUP"})}>新建{group?.kind==="CIRCLE"?"圆心":"定位点"}草图</Button>
     </>}
    </div>}
    {(holeRefs.some(p=>!!p.geometry)||draft.holeDirection)&&<FeaturePickField label="孔轴方向" value={draft.holeDirection?geometryInputName(view,draft.holeDirection):'选择轴、直线或平面'} selected={!!draft.holeDirection} active={role==='direction'} onActivate={()=>setRole('direction')} onClear={draft.holeDirection?()=>edit({holeDirection:undefined}):undefined}/>}
    <FeaturePickField label="目标实体" value={view.part?.bodies.find(b=>b.id===draft.bodyId)?.name??"选择实体"} disabled={!!feature.id} selected={!!draft.bodyId} active={role==="body"} onActivate={()=>setRole("body")} onClear={!feature.id&&draft.bodyId?()=>edit({bodyId:undefined}):undefined}/>
    <CommandField label="孔型" width="content"><Segmented value={draft.holeKind??'SIMPLE'} options={[{value:'SIMPLE',label:'普通孔'},{value:'COUNTERBORE',label:'圆柱沉孔'},{value:'COUNTERSINK',label:'锥沉孔'}]} onChange={kind=>edit({holeKind:kind as Feature['holeKind']})}/></CommandField>
    <CommandField label="孔径规格" width="content"><Select aria-label="孔径规格" value={draft.holeStandard??""} disabled={!!boundSlot("diameter")} options={[{value:"",label:"自定义"},...Object.entries(view.holeStandards??{}).sort((a,b)=>a[1]-b[1]).map(([value,d])=>({value,label:`${value.split("_").at(-1)} · 中等间隙 Ø${d} mm`}))]} onChange={value=>{
        const d=value?view.holeStandards?.[value]:draft.diameter;
        if(d!==undefined)setDiameter(`${d} mm`);
        edit({holeStandard:value||undefined,diameter:d});
    }}/></CommandField>
    {!draft.holeStandard&&<CommandField actions={<ContextInputSource view={view} binding={boundSlot("diameter")}/>}  label={<>直径</>} unit={unit} width="expression"><ParameterReferenceInput value={diameter} disabled={committing||!!boundSlot("diameter")} onChange={setDiameter} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    <CommandField  label={<>终止</>} width="content"><Segmented value={draft.extent} options={[{value:"BLIND",label:"平底盲孔"},{value:"THROUGH_ALL",label:"单向贯穿"},{value:"TO_PLANE",label:"平面"},{value:"TO_NEXT",label:"下一面"},{value:"TO_LAST",label:"最后面"},{value:"TO_SURFACE",label:"曲面"}]} onChange={extent=>{edit({extent:extent as Feature["extent"],terminationSurface:undefined,terminationPlane:undefined,terminationPlaneId:undefined});setTerminationResolution(undefined);setTerminationLoadError(undefined);setTerminationVisual(undefined);setRole(extent==="TO_PLANE"||extent==="TO_SURFACE"?"plane":undefined);}}/></CommandField>
    {draft.extent==="BLIND"&&<CommandField actions={<ContextInputSource view={view} binding={boundSlot("depth")}/>}  label={<>深度</>} unit={unit} width="expression"><ParameterReferenceInput value={depth} disabled={committing||!!boundSlot("depth")} onChange={setDepth} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    <div className="solid-inline-options">
     <span>反向<Switch aria-label="反向" checked={draft.reversed} disabled={committing} onChange={reversed=>edit({reversed})}/></span>
     {draft.extent==='BLIND'&&<span>钻尖<Switch aria-label="锥形钻尖" checked={!!draft.drillTipAngle} onChange={enabled=>edit({drillTipAngle:enabled?118:undefined,depthConvention:enabled?'CYLINDER':undefined})}/></span>}
     <span>螺纹工程标注<Switch aria-label="螺纹工程标注" checked={!!draft.thread} onChange={enabled=>edit({thread:enabled?{mode:'ANNOTATION',designation:'M6x1',hand:'RIGHT',majorDiameter:6,pitch:1,depth:5}:undefined})}/></span>
    </div>
    {draft.extent==='BLIND'&&<>
     {!!draft.drillTipAngle&&<><CommandField label="钻尖夹角（°）" width="expression"><ParameterReferenceInput value={tipAngle} onChange={setTipAngle} disabled={!!boundSlot('drillTipAngle')} parameters={view.part?.parameters??[]} onConfirm={()=>void apply()}/></CommandField><CommandField label="盲孔深度定义" width="content"><Segmented value={draft.depthConvention} options={[{value:'CYLINDER',label:'完整圆柱深度'},{value:'TIP',label:'到钻尖总深度'}]} onChange={value=>edit({depthConvention:value as 'CYLINDER'|'TIP'})}/></CommandField></>}
    </>}
    {draft.thread&&<>
     <CommandField label="螺纹规格标记" width="expression"><Input aria-label="螺纹规格标记" value={draft.thread.designation} maxLength={128} onChange={e=>edit({thread:{...draft.thread!,designation:e.target.value}})}/></CommandField>
     <CommandField label="螺纹旋向" width="content"><Segmented value={draft.thread.hand} options={[{value:'RIGHT',label:'右旋'},{value:'LEFT',label:'左旋'}]} onChange={value=>edit({thread:{...draft.thread!,hand:value as 'RIGHT'|'LEFT'}})}/></CommandField>
     {([['thread:majorDiameter','公称螺纹直径',threadDiameter,setThreadDiameter],['thread:pitch','螺距',threadPitch,setThreadPitch],['thread:depth','螺纹标注深度',threadDepth,setThreadDepth]] as const).map(([slot,label,value,set])=><CommandField key={slot} label={`${label}（${unit}）`} width="expression"><ParameterReferenceInput value={value} onChange={set} parameters={view.part?.parameters??[]} unit={unit} disabled={!!boundSlot(slot)} onConfirm={()=>void apply()}/></CommandField>)}
    </>}
    {draft.holeKind&&draft.holeKind!=='SIMPLE'&&<CommandField actions={<ContextInputSource view={view} binding={boundSlot("recessDiameter")}/>} label={<>沉孔直径</>} unit={unit} width="expression"><ParameterReferenceInput value={recessDiameter} disabled={committing||!!boundSlot("recessDiameter")} onChange={setRecessDiameter} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    {draft.holeKind==='COUNTERBORE'&&<CommandField actions={<ContextInputSource view={view} binding={boundSlot("recessDepth")}/>} label={<>沉孔深度</>} unit={unit} width="expression"><ParameterReferenceInput value={recessDepth} disabled={committing||!!boundSlot("recessDepth")} onChange={setRecessDepth} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    {draft.holeKind==='COUNTERSINK'&&<><CommandField actions={<ContextInputSource view={view} binding={boundSlot("countersinkAngle")}/>} label="锥面夹角（°）" width="expression"><ParameterReferenceInput value={countersinkAngle} disabled={committing||!!boundSlot("countersinkAngle")} onChange={setCountersinkAngle} parameters={view.part?.parameters??[]} unit={undefined} onConfirm={()=>void apply()}/></CommandField><CommandField label="锥段深度" width="content"><span>{coneDepth}</span></CommandField></>}
   </>}
   {draft.profile && upstream.find(f=>f.id===draft.profile)?.type==="SKETCH_PATTERN" && <CommandField  label={<>草图成员槽位</>} width="expression"><Input type="number" min={0} step={1} value={draft.profileMemberSlot} onChange={e=>edit({profileMemberSlot:e.target.value===""?undefined:Number(e.target.value)})}/></CommandField>}
   {(feature.type === "REVOLVE" || feature.type === "DRAFT") && <FeaturePickField label={feature.type==="DRAFT"?"脱模方向":"旋转轴"} value={draft.axisReference?geometryInputName(view,draft.axisReference):draft.axisEntityId ? "已选择 1 条轴线" : feature.type==="DRAFT"?"中性平面法向":"选择直线或轴"} selected={!!(draft.axisEntityId||draft.axisReference)} selections={axisVisual?[axisVisual]:restoredAxis?[restoredAxis]:draft.axisReference?geometryInputSelections(view,draft.axisReference):[]} active={role === "axis"} onActivate={() => setRole("axis")} onClear={draft.axisEntityId||draft.axisReference ? () => { edit({ axisEntityId: undefined,axisReference:undefined }); setAxisVisual(undefined); } : undefined}/>}
   {feature.type==="FILLET"&&<CommandField label="半径方式" width="content">
    <Segmented disabled={!!edgeSet||!!binding||loadingInput} value={draft.filletMode??"CONSTANT"} options={[{value:"CONSTANT",label:"等半径"},{value:"TWO_RADII",label:"分组"},{value:"VARIABLE_MIDPOINT",label:"中点变半径"}]} onChange={mode=>{
      setPicks(prev=>prev.map(p=>({...p,definition:{...p.definition,localValue:undefined}})));
      edit({filletStations:undefined,filletMode:mode==="CONSTANT"?undefined:mode as Feature["filletMode"],length2:mode==="VARIABLE_MIDPOINT"?draft.length||1:undefined,filletRadius2:mode==="TWO_RADII"?draft.filletRadius2??2:undefined});
      if(mode==="VARIABLE_MIDPOINT")setSecond(length);
      if(wholeFace&&mode!=="CONSTANT"){setWholeFace(false);setPicks([]);setReplacement(undefined);setRole("edge")}
      else if(mode!=="TWO_RADII")setPicks(previous=>previous.map(p=>({...p,definition:{...p.definition,secondaryFillet:undefined}})));
    }}/>
    {draft.filletMode==="TWO_RADII"&&<small>点击边旁的 A 或 B 切换分组，每组至少选一条边。</small>}
   </CommandField>}
   {(feature.type==="CHAMFER"||feature.type==="FILLET"&&!draft.filletMode)&&<CommandField label="选择对象" width="content"><Segmented disabled={!!edgeSet||!!binding} value={wholeFace?"FACE":"EDGE"} options={[{value:"EDGE",label:"边"},{value:"FACE",label:"整面"}]} onChange={mode=>{
       const face=mode==="FACE";setWholeFace(face);setPicks([]);setReplacement(undefined);setRole(face||draft.chamferMode?"face":"edge");
   }}/></CommandField>}
   {(feature.type==="FILLET"||feature.type==="CHAMFER")&&!draft.filletMode&&!draft.chamferMode&&<>
    {!edgeSet&&picks.length===1&&picks[0].definition.localValue===undefined&&picks[0].visual&&<CommandField label="扩展选择" width="content">
      <Dropdown disabled={!!binding||loadingInput||committing} trigger={["click"]} menu={{items:(Object.keys(edgeLabels) as EdgeScope[])
        .filter(key=>wholeFace===(key==="OUTER"||key==="INNER")).map(key=>({key,label:edgeLabels[key]})),
        onClick:({key})=>void expandEdges(key as EdgeScope,picks[0].visual!)}}><Button size="small">选择范围 ▾</Button></Dropdown>
    </CommandField>}
    {edgeSet&&<>
      <FeaturePickField label="动态范围" active={false} value={edgeLabels[edgeSet.scope]} selected={!!edgeSet.seed.visual} error={!!edgeProblem}
        selections={edgeSet.seed.visual?[edgeSet.seed.visual]:[]} onActivate={()=>resetEdgeSet()}
        detail={edgeProblem??"跟随上游增删，点击成员可排除或恢复"}
        actions={<Button size="small" disabled={!!edgeProblem} onClick={()=>resetEdgeSet(true)}>转为逐边</Button>}/>
      <small role="status">已选 {picks.length} 条边 · 排除 {edgeSet.excluded.length} 条</small>
      {!!edgeSet.excluded.length&&<FeaturePickField label="排除项" active={false} mode="multiple"
        items={edgeSet.excluded.map((p,i)=>({key:p.id,actionLabel:`排除项 ${i+1}`,value:`排除边 ${i+1}`,
          error:p.resolution.status!=="RESOLVED",state:p.resolution.status,selections:p.visual?[p.visual]:[],
          actions:<Button size="small" onClick={()=>toggleExclusion(p)}>{p.visual?"恢复":"取消排除"}</Button>}))}/>}
    </>}
   </>}
   {feature.type==="CHAMFER"&&<CommandField label="倒角方式" width="content"><Segmented disabled={!!edgeSet||!!binding} value={draft.chamferMode??"EQUAL"} options={[{value:"EQUAL",label:"等距"},{value:"TWO_DISTANCES",label:"双距离"},{value:"DISTANCE_ANGLE",label:"距离与角度"}]} onChange={mode=>{
       const chamferMode=mode==="EQUAL"?undefined:mode as Feature["chamferMode"];
       setPicks(prev=>prev.map(p=>({...p,definition:{...p.definition,localValue:undefined}})));
       edit({chamferMode,length2:chamferMode==="TWO_DISTANCES"?draft.length2??2:undefined,angle:chamferMode==="DISTANCE_ANGLE"?draft.angle??45:undefined});
       if(!chamferMode&&!wholeFace)setPicks(previous=>previous.filter(p=>p.definition.selection.expectedType!=="FACE"));
       setReplacement(undefined);setRole(wholeFace||chamferMode&&!chamferSupport?"face":"edge");
   }}/></CommandField>}
   {draft.chamferMode&&!wholeFace&&<FeaturePickField label="第一距离参照面" selected={!!chamferSupport} active={role==="face"} error={!!chamferSupport&&chamferSupport.resolution.status!=="RESOLVED"} value={chamferSupport?"已选择参照面":"选择与边相邻的面"} selections={chamferSupport?.visual?[chamferSupport.visual]:[]} onActivate={()=>{setReplacement(chamferSupport?.id);setRole("face")}} onClear={chamferSupport?()=>setPicks(previous=>previous.filter(p=>p!==chamferSupport)):undefined}/>}
   {mergeFaces&&<CommandField label="合并范围" width="content">
    <Segmented aria-label="合并范围" disabled={!!binding||loadingInput||committing} value={draft.mergeScope}
      options={[{value:"SELECTED",label:"指定面"},{value:"BODY",label:"整个实体"}]}
      onChange={scope=>{
        edit({mergeScope:scope as Feature["mergeScope"]});
        setPicks([]); setReplacement(undefined); setRole(scope==="BODY"?undefined:"face");
      }}/>
    <small>{draft.mergeScope==="BODY"?"合并实体内所有相邻同域面，包括显式分割的面":"请选择至少两个相邻且位于同一几何曲面上的面"}</small>
   </CommandField>}
   {modifier&&!splitBody&&draft.mergeScope!=="BODY"&&<FeaturePickField mode="multiple" label={wholeFace?(feature.type==='FILLET'?'圆角面':'倒角面'):pickRole==='edge'?'边集':'面集'} detail={loadingInput?'正在恢复选择…':undefined} active={role===pickRole&&!replacement} disabled={loadingInput||!!inputError||!!binding} onActivate={()=>{setReplacement(undefined);setRole(pickRole)}} onClear={!edgeSet&&edgeOrFacePicks.length&&!binding?()=>{setPicks(chamferSupport?[chamferSupport]:[]);setReplacement(undefined)}:undefined} items={edgeOrFacePicks.map((p,i)=>({key:p.id,actionLabel:`${pickRole==='edge'?'边':'面'} ${i+1}`,
    actions:draft.filletMode==="TWO_RADII"?<Button size="small" aria-label={`切换边 ${i+1} 的半径组`} aria-pressed={!!p.definition.secondaryFillet} onClick={()=>setPicks(all=>all.map(item=>item.id===p.id?{...item,definition:{...item.definition,secondaryFillet:item.definition.secondaryFillet?undefined:true}}:item))}>{p.definition.secondaryFillet?"B":"A"}</Button>:localAction(p,i),
    value:`${view.part?.features.find(f=>f.id===p.definition.sourceFeatureId)?.name??'上游几何'} / ${pickRole==='edge'?'边':'面'} ${i+1}`,state:p.resolution.status,error:p.resolution.status!=='RESOLVED',detail:p.resolution.status==='RESOLVED'?undefined:inputStatusText(p.resolution),active:role===pickRole&&replacement===p.id,selections:p.visual?[p.visual]:[],onActivate:edgeSet?undefined:()=>{setReplacement(p.id);setRole(pickRole)},onClear:edgeSet?()=>toggleExclusion(p):()=>{setPicks(previous=>previous.filter(item=>item.id!==p.id));setReplacement(undefined)}}))}/>}
   {feature.type==="SHELL"&&!draft.reversed&&picks.length>0&&<small>凸多面体可点“开口”单设壁厚，至少保留一个开口。</small>}
   {localLabel&&picks.map((p,i)=>{
        const local=p.definition.localValue;
        if(local===undefined)return null;
        const scale=feature.type==="DRAFT"?1:unitScale;
        const label=localLabel+" "+(i+1);
        return <CommandField key={p.id} label={label} unit={feature.type==="DRAFT"?"°":unit} width="expression"
            actions={<Button size="small" onClick={()=>setLocal(p.id)}>{feature.type==="SHELL"?"改为开口":"恢复默认"}</Button>}>
            <InputNumber aria-label={label} disabled={committing} value={local/scale} onChange={v=>setLocal(p.id,(v??0)*scale)}/>
        </CommandField>;
   })}
   {draft.filletMode==="VARIABLE_MIDPOINT"&&<>
      <Button size="small" disabled={committing||stations.length>=30} onClick={addStation}>添加半径控制点</Button>
      {stations.length>0&&<small>位置沿边递增，取 0～100% 之间，50% 使用中点半径。</small>}
      {stations.map((s,i)=><CommandField key={i} label={"控制点 "+(i+1)} width="content"
          actions={<Button size="small" onClick={()=>edit({filletStations:stations.filter((_,j)=>j!==i)})}>移除</Button>}>
          <InputNumber aria-label={"位置百分比 "+(i+1)} style={{width:78}} value={s.position*100}
             onChange={v=>edit({filletStations:stations.map(item=>item===s?{...s,position:(v??0)/100}:item)})}/> %
          <InputNumber aria-label={"控制点半径 "+(i+1)} style={{width:78}} value={s.radius/unitScale}
             onChange={v=>edit({filletStations:stations.map(item=>item===s?{...s,radius:(v??0)*unitScale}:item)})}/> {unit}
      </CommandField>)}
   </>}
   {split&&!surfaceCutter&&<CommandField label="分割偏移" unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot("splitOffset")}/>}>
      <ParameterReferenceInput value={splitOffset} disabled={committing||!!boundSlot("splitOffset")} onChange={setSplitOffset} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/>
   </CommandField>}
   {terminating&&<>
    <FeaturePickField label={surface?"终止曲面":"终止平面"} value={terminationLoadError?"原目标解析受阻，请重新选择":terminationResolution&&terminationResolution.status!=="RESOLVED"?inputStatusText(terminationResolution):draft.terminationSurface?"已选择上游实体曲面":draft.terminationPlane?"已选择上游实体平面":view.part?.datumPlanes.find(p=>p.id===draft.terminationPlaneId)?.name??(surface?"选择上游实体曲面":"选择基准平面或上游实体平面")} selected={!!(draft.terminationPlane||draft.terminationPlaneId||draft.terminationSurface)} selections={terminationVisual?[terminationVisual]:[]} active={role==="plane"&&!reversePicking} disabled={loadingInput||!!binding} onActivate={()=>setRole("plane")} onClear={draft.terminationPlane||draft.terminationPlaneId||draft.terminationSurface?()=>{edit({terminationPlane:undefined,terminationPlaneId:undefined,terminationSurface:undefined});setTerminationResolution(undefined);setTerminationLoadError(undefined);setTerminationVisual(undefined);}:undefined}/>
   </>}
   {split&&<CommandField label="分割工具" width="content"><Segmented value={surfaceCutter?"SURFACE":"PLANE"}
      options={[{label:"平面",value:"PLANE"},{label:"曲面",value:"SURFACE"}]} onChange={value=>{
       setSurfaceCutter(value==="SURFACE");setNeutralVisual(undefined);setNeutralResolution(undefined);
       edit({neutralPlane:undefined,neutralPlaneId:undefined,splitSurface:undefined,splitOffset:undefined});
       setRole(value==="SURFACE"?"geometry":"plane");
      }}/></CommandField>}
   {split&&surfaceCutter&&<FeaturePickField label="分割曲面" active={role==="geometry"} selected={!!draft.splitSurface}
     value={draft.splitSurface?geometryInputName(view,draft.splitSurface):"选择贯穿目标的曲面或面"}
     selections={draft.splitSurface?geometryInputSelections(view,draft.splitSurface):[]}
     onActivate={()=>setRole("geometry")} onClear={draft.splitSurface?()=>edit({splitSurface:undefined}):undefined}/>}
   {planeModifier && !surfaceCutter && <>
    <FeaturePickField label={feature.type==="REPLACE_FACE"?"替换目标":feature.type==="DRAFT"?"中性平面":"分割平面"} value={neutralResolution && neutralResolution.status!=="RESOLVED" ? inputStatusText(neutralResolution) : draft.neutralPlane ? "已选择实体平面" : view.part?.datumPlanes.find(p => p.id === draft.neutralPlaneId)?.name ?? "选择基准面或实体平面"} selected={!!(draft.neutralPlane||draft.neutralPlaneId)} selections={neutralVisual?[neutralVisual]:[]} active={role === "plane"} disabled={loadingInput || !!inputError || !!binding} onActivate={() => {setReplacement(undefined);setRole("plane");}} onClear={(draft.neutralPlane || draft.neutralPlaneId) && !binding ? ()=>{edit({neutralPlane:undefined,neutralPlaneId:undefined});setNeutralVisual(undefined);setNeutralResolution(undefined);} : undefined}/>
   </>}
   {splitBody&&<FeaturePickField label="分割分量" value={picks.length?"已选择分量上的面":needsComponent?"选择分量上的面":"整个连通实体"} selected={!!picks.length} active={role==="face"} disabled={loadingInput||!!binding} error={!!unresolved.length} selections={picks.flatMap(p=>p.visual?[p.visual]:[])} onActivate={()=>setRole("face")} onClear={picks.length?()=>setPicks([]):undefined}/>}
   {splitBody&&<CommandField label="原实体保留侧" width="content"><Segmented value={draft.splitKeepSide} options={[{value:"POSITIVE",label:"正侧"},{value:"NEGATIVE",label:"负侧"}]} onChange={side=>edit({splitKeepSide:side as Feature["splitKeepSide"]})}/></CommandField>}
   {loft && <>
    <FeaturePickField label="点端" value="选择草图点或基准原点" active={role === "point"&&sectionReplacement===undefined} onActivate={()=>{setSectionReplacement(undefined);setRole("point");}}/>
    {onSketch&&<Button size="small" onClick={()=>onSketch({...sketchDraft(),inputRole:"LOFT_SECTION"})}>新建截面草图</Button>}
    <FeaturePickField mode="multiple" label="导向线" active={role==="geometry"} onActivate={()=>setRole("geometry")}
     onClear={draft.loftGuides?.length?()=>edit({loftGuides:undefined}):undefined}
     items={(draft.loftGuides??[]).map(({curve},index)=>({
      key:geometryInputIdentity(curve),actionLabel:`导向线 ${index+1}`,value:geometryInputName(view,curve),
      selections:geometryInputSelections(view,curve),error:!geometryInputAvailable(view,curve),
      onClear:()=>edit({loftGuides:draft.loftGuides?.filter((_,i)=>index!==i)})
     }))}/>
    {(role==="geometry"||!!draft.loftGuides?.length)&&<small>导向线需依次穿过每个多边形截面的对应顶点。未选顶点之间直线连接。</small>}
    <CommandField  label={<>显示连接线</>} width="option"><Switch aria-label="显示连接线" checked={showConnections} onChange={setShowConnections}/></CommandField>
    {connectionCount>0&&<div role="group" aria-label="截面对应">
     <CommandField label="连接线" width="content">
      <Button size="small" aria-label="上一条连接线" disabled={connectionCount===1} onClick={()=>setConnection((activeConnection+connectionCount-1)%connectionCount)}>‹</Button>
      <span style={{paddingInline:6}}>{activeConnection+1} / {connectionCount}</span>
      <Button size="small" aria-label="下一条连接线" disabled={connectionCount===1} onClick={()=>setConnection((activeConnection+1)%connectionCount)}>›</Button>
     </CommandField>
     {connectionCount>1&&<CommandField label="设为起点" width="content">
      {preview.result?.loftSeams?.map((choices,index)=>{
       const seam=choices?.[activeConnection];
       return seam&&<Button key={index} size="small" disabled={!activeConnection} onClick={()=>{
        edit({sections:preview.loftSections?.map((section,i)=>i===index?
         {...section,correspondenceResolved:true,seamEntityId:seam.entityId,seamAngle:seam.angle}:section)});
        setConnection(0);
       }}>截面 {index+1}</Button>
      })}
     </CommandField>}
    </div>}
    <FeaturePickField mode="ordered" label="截面" pickHint="按顺序选择截面" active={role==='profile'&&sectionReplacement===undefined} onActivate={()=>{setSectionReplacement(undefined);setRole('profile')}} onClear={draft.sections?.length?()=>edit({sections:[]}):undefined} items={(preview.loftSections??draft.sections??[]).map((section,i)=>({
     key:`${section.sketchId}/${section.memberSlot??''}/${JSON.stringify(section.point??'')}/${i}`,actionLabel:`截面 ${i+1}`,value:section.point?`点端 · ${section.point.geometry?geometryInputName(view,section.point.geometry):section.point.axisEntityId?view.part?.axisSystems.find(a=>a.id===section.point?.axisEntityId?.split(':')[1])?.name??'引用原点已丢失':name(section.sketchId)}`:name(section.sketchId),selections:highlights[i]?[highlights[i]]:[],active:sectionReplacement===i&&(role==='profile'||role==='point'),onActivate:()=>{setSectionReplacement(i);setRole(section.point?'point':'profile')},onClear:()=>edit({sections:draft.sections?.filter((_,j)=>j!==i)}),
     actions:<>{onSketch&&upstream.some(f=>f.id===section.sketchId&&f.sketch)&&<Button size="small" onClick={()=>onSketch({...sketchDraft(),inputRole:"LOFT_SECTION"},section.sketchId)}>编辑草图</Button>}<Button size="small" aria-label={`上移截面 ${i+1}`} disabled={!i} onClick={()=>{const sections=[...draft.sections!];[sections[i-1],sections[i]]=[sections[i],sections[i-1]];edit({sections});}}>↑</Button><Button size="small" aria-label={`下移截面 ${i+1}`} disabled={i===(draft.sections?.length??0)-1} onClick={()=>{const sections=[...draft.sections!];[sections[i+1],sections[i]]=[sections[i],sections[i+1]];edit({sections});}}>↓</Button></>,
     settings:section.point?undefined:<>
     {upstream.find(f=>f.id===section.sketchId)?.type==="SKETCH_PATTERN"&&<CommandField  label={<>成员槽位</>} width="expression"><Input type="number" min={0} step={1} value={section.memberSlot} onChange={e=>edit({sections:(acceptedSections.current??draft.sections)?.map((s,j)=>i===j?{...s,memberSlot:e.target.value===""?undefined:Number(e.target.value)}:s)})}/></CommandField>}
     {!section.point && <><Button size="small" onClick={()=>edit({sections:(acceptedSections.current??draft.sections)?.map((s,j)=>i===j?{...s,bore:undefined,correspondenceResolved:false,seamEntityId:undefined,seamAngle:0,reversed:false}:s)})}>自动对应</Button>
     <CommandField  label={<>反向</>} width="option"><Switch checked={section.reversed} onChange={reversed => edit({ sections: (acceptedSections.current??draft.sections)?.map((s, j) => i === j ? { ...s, correspondenceResolved:true, reversed } : s) })}/></CommandField>
     <Button size="small" aria-pressed={role === "seam" && seamIndex === i} onClick={() => { setSeamIndex(i); setRole("seam"); }}>选择闭合起始边</Button>
     {upstream.find(f => f.id === section.sketchId)?.sketch?.entities.some(e => e.kind === "CIRCLE") && <CommandField  label={<>闭合点角度（deg）</>} width="expression"><Input type="number" value={section.seamAngle ?? 0} onChange={e => edit({ sections: (acceptedSections.current??draft.sections)?.map((s, j) => i === j ? { ...s, correspondenceResolved:true, seamAngle: Number(e.target.value) } : s) })}/></CommandField>}
     </>}
     </>
    }))}/>
    {(['loftStart','loftEnd'] as const).map(end=>{const b=draft[end],label=end==='loftStart'?'起端':'末端',rows=loftRows[end],slot=end==='loftStart'?'loft:startMagnitude':'loft:endMagnitude';return <div key={end}>
     <CommandField label={`${label}条件`} width="expression"><Select aria-label={`${label}条件`} value={b?.condition??'FREE'} options={[{value:'FREE',label:'自由'},{value:'NORMAL',label:'垂直截面'},{value:'DIRECTION',label:'指定端部方向'},{value:'G1',label:'匹配切向 G1'},{value:'G2',label:'匹配曲率 G2'}]} onChange={condition=>{const match=['G1','G2'].includes(condition);
       const retain=b && ['G1','G2'].includes(b.condition) && match;
       edit({ruled:false,[end]:condition==='FREE'?undefined:retain?{...b,condition}:{condition,magnitude:b?.magnitude??1,supports:[]}});
       if(!retain)setLoftRows(r=>({...r,[end]:[]}));
       setLoftEnd(end);setLoftReplacement(undefined);setRole(match&&(!retain||!rows.length)?'face':condition==='DIRECTION'?'axis':undefined)}}/></CommandField>
     {b&&<>
      <CommandField label={`${label}影响系数`} width="expression"><ParameterReferenceInput value={end==='loftStart'?startMagnitude:endMagnitude} onChange={end==='loftStart'?setStartMagnitude:setEndMagnitude} parameters={view.part?.parameters??[]} disabled={!!boundSlot(slot)} onConfirm={()=>void apply()}/></CommandField>
      {b.condition!=='NORMAL'&&<FeaturePickField label={`${label}方向`} value={b.direction?geometryInputName(view,b.direction):b.directionEntityId??'使用截面法向'} selected={!!(b.direction||b.directionEntityId)} active={role==='axis'&&loftEnd===end} onActivate={()=>{setLoftEnd(end);setRole('axis')}} onClear={b.directionEntityId||b.direction?()=>editBoundary(end,{directionEntityId:undefined,direction:undefined}):undefined}/>}
      <CommandField label={`${label}方向反转`} width="option"><Switch checked={b.reversed} onChange={reversed=>editBoundary(end,{reversed})}/></CommandField>
      {['G1','G2'].includes(b.condition)&&<FeaturePickField mode="multiple" label={`${label}连续性支撑`} active={role==='face'&&loftEnd===end&&!loftReplacement} onActivate={()=>{setLoftEnd(end);setLoftReplacement(undefined);setRole('face')}} onClear={()=>{setLoftRows(r=>({...r,[end]:[]}));editBoundary(end,{supports:[]})}} items={rows.map((p,i)=>({key:p.id,actionLabel:`${label}支撑 ${i+1}`,value:`支撑面 ${i+1}`,state:p.resolution.status,error:p.resolution.status!=='RESOLVED',detail:inputStatusText(p.resolution),selections:p.visual?[p.visual]:[],active:role==='face'&&loftEnd===end&&loftReplacement===p.id,onActivate:()=>{setLoftEnd(end);setLoftReplacement(p.id);setRole('face')},onClear:()=>{const next=rows.filter(r=>r.id!==p.id);setLoftRows(r=>({...r,[end]:next}));editBoundary(end,{supports:next.map(p=>p.definition)})}}))}/>}
     </>}
    </div>})}
    <CommandField  label={<>截面连接</>} width="content"><Segmented value={draft.ruled ? "ruled" : "smooth"} options={[{ value: "smooth", label: "平滑" }, { value: "ruled", label: "直纹" }]} onChange={v => edit({ ruled: v === "ruled",...(v==='ruled'?{loftStart:undefined,loftEnd:undefined}:{}) })}/></CommandField>
   </>}
   {!modifier && !hole && <>
    {!rib&&<CommandField  label={<>操作</>} width="content"><Segmented value={draft.operation} options={[...(!feature.id&&!insertion ? [{ value: "NEW_BODY", label: "新实体" }] : []), { value: "ADD", label: "添加" }, { value: "REMOVE", label: "切除" }, { value: "INTERSECT", label: "交集" }]} onChange={operation => edit({ operation: operation as Feature["operation"], extent: operation !== "REMOVE" && draft.extent === "THROUGH_ALL" || operation==="INTERSECT"&&associated||operation==="NEW_BODY"&&(draft.extent==="TO_NEXT"||draft.extent==="TO_LAST") ? "FINITE" : draft.extent, ...((operation==="INTERSECT"&&oppositeTerminating)||(operation!=="REMOVE"&&draft.oppositeExtent==="THROUGH_ALL")||((operation==="NEW_BODY"||operation==="INTERSECT")&&["TO_NEXT","TO_LAST"].includes(draft.oppositeExtent??""))?{oppositeExtent:undefined,oppositeOffset:undefined,oppositePlane:undefined,oppositePlaneId:undefined,oppositeSurface:undefined}:{}),...(operation==="INTERSECT"?{terminationPlane:undefined,terminationPlaneId:undefined,terminationSurface:undefined,endOffset:0}:{}) })}/></CommandField>}
    {draft.operation !== "NEW_BODY" && <FeaturePickField label="目标实体" value={view.part?.bodies.find(b => b.id === draft.bodyId)?.name ?? "选择实体"} disabled={!!feature.id||!!insertion} selected={!!draft.bodyId} active={role === "body"} onActivate={() => setRole("body")} onClear={!feature.id&&!insertion&&draft.bodyId?()=>edit({bodyId:undefined}):undefined}/>}
   </>}

   {linear&&!rib&&associated&&<><CommandField label={<>终止偏移</>} unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot("endOffset")}/>}><ParameterReferenceInput value={endOffset} disabled={committing||!!boundSlot("endOffset")} onChange={setEndOffset} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField></>}
   {feature.type==="REVOLVE"&&<CommandField label="旋转范围" width="content">
    <Segmented value={draft.extent??"FINITE"} options={[{value:"FINITE",label:"单向"},{value:"SYMMETRIC",label:"对称"},{value:"TWO_SIDED",label:"双向"}]}
      onChange={mode=>{if(mode==="TWO_SIDED"&&!feature.id&&angle==="360")setAngle("90");edit({extent:mode as Feature["extent"],angle2:mode==="TWO_SIDED"?draft.angle2??45:undefined})}}/>
   </CommandField>}
   {feature.type==="REVOLVE"&&draft.extent==="TWO_SIDED"&&<CommandField label="反侧角度" unit="°" width="expression" actions={<ContextInputSource view={view} binding={boundSlot("angle2")}/>}>
    <ParameterReferenceInput value={angle2} disabled={committing||!!boundSlot("angle2")} onChange={setAngle2} parameters={view.part?.parameters??[]} unit={undefined} onConfirm={()=>void apply()}/>
   </CommandField>}
   {!loft && !hole && !sweep && !splitBody && !["SPLIT_FACE","REPLACE_FACE","DELETE_FACE","MERGE_FACES"].includes(feature.type) && (angular ? <CommandField actions={<ContextInputSource view={view} binding={boundSlot("angle")}/>}  label={draft.extent==="SYMMETRIC"?"总角度":draft.extent==="TWO_SIDED"?"主侧角度":"角度"} unit="°" width="expression"><ParameterReferenceInput value={angle} disabled={committing||!!boundSlot("angle")} onChange={setAngle} parameters={view.part?.parameters??[]} unit={undefined} onConfirm={()=>void apply()}/></CommandField> : <>
    {!modifier && !rib && <CommandField  label={<>范围</>} width="content"><Select aria-label="范围" value={draft.extent ?? "FINITE"} options={[{ value: "FINITE", label: "长度" }, { value: "TWO_SIDED", label: "双侧" }, { value: "SYMMETRIC", label: "对称" }, ...(["PAD","LINEAR_EXTRUDE"].includes(feature.type)&&["ADD","REMOVE","NEW_BODY"].includes(draft.operation??"")?[{value:"TO_PLANE",label:"平面"},{value:"TO_SURFACE",label:"曲面"},...(draft.operation!=="NEW_BODY"&&draft.operation!=="INTERSECT"?[{value:"TO_NEXT",label:"下一面"},{value:"TO_LAST",label:"最后一面"}]:[])]:[]), ...(draft.operation === "REMOVE" ? [{ value: "THROUGH_ALL", label: "贯穿" }] : [])]} onChange={extent => {
        const primary=extent==="FINITE"&&draft.oppositeExtent==="FINITE"?"TWO_SIDED":extent;
        const preserveLength=linear&&draft.extent==="TWO_SIDED"&&extent!=="FINITE";
        edit({extent:primary as Feature["extent"],...(preserveLength?{oppositeExtent:"FINITE" as const}:{}),...(["SYMMETRIC","TWO_SIDED"].includes(primary)?{oppositeExtent:undefined,oppositeOffset:undefined,oppositePlane:undefined,oppositePlaneId:undefined,oppositeSurface:undefined}:{}),terminationPlane:undefined,terminationPlaneId:undefined,terminationSurface:undefined,startOffset:extent==="THROUGH_ALL"?0:draft.startOffset,endOffset:0 });setTerminationResolution(undefined);setTerminationLoadError(undefined);setTerminationVisual(undefined);if(extent==="TO_PLANE"||extent==="TO_SURFACE")setRole("plane");else setRole(undefined);}}/></CommandField>}
    {draft.extent !== "THROUGH_ALL" && !associated && <CommandField actions={<ContextInputSource view={view} binding={boundSlot("length")}/>}  label={<>{feature.type === "FILLET" ? draft.filletMode==="TWO_RADII"?"A 组半径":"半径" : feature.type === "CHAMFER" ? "距离" : feature.type === "SHELL" ? "厚度" : "长度"}</>} unit={unit} width="expression"><ParameterReferenceInput value={length} disabled={committing||!!boundSlot("length")} onChange={setLength} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    {draft.filletMode==="TWO_RADII"&&<CommandField label="B 组半径" unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot("filletRadius2")}/>}>
     <ParameterReferenceInput value={groupRadius} disabled={committing||!!boundSlot("filletRadius2")} onChange={setGroupRadius} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/>
    </CommandField>}
    {linear&&!rib&&draft.extent!=="SYMMETRIC"&&
      <CommandField label="第二侧" width="content"><Select aria-label="第二侧" value={draft.extent==="TWO_SIDED"?"FINITE":draft.oppositeExtent??"NONE"}
        options={[{value:"NONE",label:"无"},{value:"FINITE",label:"长度"},
          ...(draft.operation==="REMOVE"?[{value:"THROUGH_ALL",label:"贯穿"}]:[]),
          ...(draft.operation!=="INTERSECT"?[{value:"TO_PLANE",label:"平面"},{value:"TO_SURFACE",label:"曲面"}]:[]),
          ...(draft.operation!=="NEW_BODY"&&draft.operation!=="INTERSECT"?[{value:"TO_NEXT",label:"下一面"},{value:"TO_LAST",label:"最后一面"}]:[])]}
        onChange={v=>{
          const first=draft.extent==="TWO_SIDED"?"FINITE":draft.extent??"FINITE";
          const distances=v==="FINITE"&&first==="FINITE";
          setOppositeResolution(undefined);setOppositeVisual(undefined);
          setRole(v==="TO_PLANE"||v==="TO_SURFACE"?"plane":undefined,true);
          edit({oppositePlane:undefined,oppositePlaneId:undefined,oppositeSurface:undefined,extent:distances?"TWO_SIDED":first,oppositeExtent:v==="NONE"||distances?undefined:v as Feature["oppositeExtent"],oppositeOffset:undefined});
        }}/></CommandField>}
    {linear&&oppositeTerminating&&<FeaturePickField label={draft.oppositeExtent==="TO_SURFACE"?"第二侧曲面":"第二侧平面"}
       value={oppositeResolution&&oppositeResolution.status!=="RESOLVED"?inputStatusText(oppositeResolution):
         draft.oppositeSurface?"已选择上游实体曲面":draft.oppositePlane?"已选择上游实体平面":view.part?.datumPlanes.find(p=>p.id===draft.oppositePlaneId)?.name??(draft.oppositeExtent==="TO_SURFACE"?"选择上游实体曲面":"选择基准平面或上游实体平面")}
       active={role==="plane"&&reversePicking} selected={oppositeSelected} disabled={loadingInput||!!binding} selections={oppositeVisual?[oppositeVisual]:[]}
       onActivate={()=>setRole("plane",true)} onClear={oppositeSelected?()=>{
         edit({oppositePlaneId:undefined,oppositePlane:undefined,oppositeSurface:undefined});
         setOppositeVisual(undefined);setOppositeResolution(undefined);setRole("plane",true);
       }:undefined}/>}
    {linear&&oppositeAssociated&&<CommandField label="第二侧偏移" unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot("oppositeOffset")}/>}>
       <ParameterReferenceInput value={oppositeOffset} disabled={committing||!!boundSlot("oppositeOffset")} onChange={setOppositeOffset} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/>
    </CommandField>}
    {(draft.oppositeExtent==="FINITE" || draft.extent === "TWO_SIDED" || draft.chamferMode==="TWO_DISTANCES" || draft.filletMode==="VARIABLE_MIDPOINT") && <CommandField actions={<ContextInputSource view={view} binding={boundSlot("length2")}/>}  label={draft.filletMode?"中点半径":draft.chamferMode?"第二距离":"反向长度"} unit={unit} width="expression"><ParameterReferenceInput value={second} disabled={committing||!!boundSlot("length2")} onChange={setSecond} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
   </>)}
   {draft.chamferMode==="DISTANCE_ANGLE"&&<CommandField label="倒角角度" unit="°" width="expression"><ParameterReferenceInput value={angle} disabled={committing||!!boundSlot("angle")} onChange={setAngle} parameters={view.part?.parameters??[]} onConfirm={()=>void apply()}/></CommandField>}
   {!hole && !loft && !sweep && !["CHAMFER","FILLET","SPLIT_FACE","SPLIT_BODY","MERGE_FACES"].includes(feature.type) && <CommandField  label={<>反向</>} width="option"><Switch checked={draft.reversed} disabled={committing||feature.type==="SHELL"&&picks.some(p=>p.definition.localValue!==undefined)} onChange={reversed => edit({ reversed })}/></CommandField>}
   {(linear||feature.type==="REVOLVE")&&<details className="command-advanced" open={advancedOpen} onToggle={event=>setAdvancedOpen(event.currentTarget.open)}><summary>{rib?"筋截面":"更多参数"}</summary>
   {linear&&<>
      <CommandField label={rib?"筋方向":"拉伸方向"} width="content"><Segmented
        options={[{value:"normal",label:faceMode?"面法向":"草图法向"},{value:"reference",label:"参考几何"},{value:"vector",label:"指定向量"}]}
        value={directionMode?"reference":draft.extrusionVector?"vector":"normal"}
        onChange={v=>{
            setDirectionMode(v==="reference");setRole(v==="reference"?"direction":undefined);
            edit({extrusionVector:v==="vector"?[0,0,1]:undefined,extrusionDirection:undefined});
        }}/></CommandField>
      {directionMode&&<FeaturePickField label="方向参考" value={draft.extrusionDirection?geometryInputName(view,draft.extrusionDirection):"选择轴、直线或平面法向"}
         active={role==="direction"} selected={!!draft.extrusionDirection}
         selections={draft.extrusionDirection?geometryInputSelections(view,draft.extrusionDirection):[]}
         onActivate={()=>setRole("direction")} onClear={draft.extrusionDirection?()=>{edit({extrusionDirection:undefined});setRole("direction")}:undefined}/>}
      {draft.extrusionVector&&<CommandField label="方向分量" width="expression"><Input aria-label="方向分量" placeholder="X, Y, Z" value={vectorText} onChange={ev=>setVectorText(ev.target.value)} /></CommandField>}
      {!rib&&<CommandField label="拔模" width="option"><Switch aria-label="拉伸拔模" checked={draft.extrusionDraft!==undefined} onChange={on=>edit({extrusionDraft:on?3:undefined})}/></CommandField>}
      {draft.extrusionDraft!==undefined&&<CommandField label="拔模角" unit="°" width="expression" actions={<ContextInputSource view={view} binding={boundSlot("extrusionDraft")}/>}>
        <ParameterReferenceInput value={extrusionDraft} disabled={committing||!!boundSlot("extrusionDraft")} onChange={setExtrusionDraft} parameters={view.part?.parameters??[]} onConfirm={()=>void apply()}/>
      </CommandField>}
   </>}
   {linear&&draft.extent!=="THROUGH_ALL"&&<CommandField label={rib?"筋顶偏移":"起始偏移"} unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot("startOffset")}/>}><ParameterReferenceInput value={startOffset} disabled={committing||!!boundSlot("startOffset")} onChange={setStartOffset} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
   {(linear||feature.type==="REVOLVE")&&!faceMode&&!draft.additionalProfiles?.length&&!rib&&<CommandField label="薄壁" width="option"><Switch aria-label="启用薄壁" checked={!!draft.thinWall} onChange={enabled=>{edit({thinWall:enabled?{input:"REGIONS",mode:"ONE_SIDED",side:"LEFT",join:"MITER",thickness:1}:undefined,profileSelection:draft.profileSelection??{mode:"REGIONS",regionIds:defaultRegionIDs(view.sketchAnalyses?.[draft.profile??""])}});setRole("profile-region");}}/></CommandField>}
   {draft.thinWall&&<>
    {!rib&&<CommandField label="薄壁来源" width="content"><Segmented value={draft.thinWall.input} options={[{value:"REGIONS",label:"区域边界"},{value:"CHAINS",label:"选择线链"}]} onChange={value=>{edit({thinWall:{...draft.thinWall!,input:value as 'REGIONS'|'CHAINS',entityIds:[],directions:undefined,follow:undefined},profileSelection:value==='CHAINS'?undefined:{mode:'REGIONS',regionIds:defaultRegionIDs(view.sketchAnalyses?.[draft.profile??''])}});setRole(value==='CHAINS'?'profile':'profile-region');}}/></CommandField>}
    <CommandField label="厚度方式" width="content"><Segmented value={draft.thinWall.mode} options={[{value:"ONE_SIDED",label:"单侧"},{value:"TWO_SIDED",label:"双侧"},{value:"SYMMETRIC",label:"对称总厚度"}]} onChange={value=>editThin({mode:value as NonNullable<Feature['thinWall']>['mode'],thickness2:value==='TWO_SIDED'?draft.thinWall?.thickness2??1:undefined})}/></CommandField>
    <CommandField label={rib?"筋厚":"薄壁厚度"} unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot('thin:thickness')}/>}><ParameterReferenceInput value={thinThickness} disabled={committing||!!boundSlot('thin:thickness')} onChange={setThinThickness} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>
    {draft.thinWall.mode==='TWO_SIDED'&&<CommandField label={<>第二侧厚度</>} unit={unit} width="expression" actions={<ContextInputSource view={view} binding={boundSlot('thin:thickness2')}/>}><ParameterReferenceInput value={thinSecond} disabled={committing||!!boundSlot('thin:thickness2')} onChange={setThinSecond} parameters={view.part?.parameters??[]} unit={unit} onConfirm={()=>void apply()}/></CommandField>}
    {draft.thinWall.mode!=='SYMMETRIC'&&<CommandField label="厚度主侧" width="content"><Segmented value={draft.thinWall.side} options={[{value:'LEFT',label:'左侧'},{value:'RIGHT',label:'右侧'}]} onChange={value=>editThin({side:value as 'LEFT'|'RIGHT'})}/></CommandField>}
    <CommandField label="薄壁转角" width="content"><Segmented value={draft.thinWall.join} options={[{value:'MITER',label:'相交'},{value:'ROUND',label:'圆接'}]} onChange={value=>editThin({join:value as 'MITER'|'ROUND'})}/></CommandField>
    {(!rib||draft.thinWall.mode!=="SYMMETRIC")&&<CommandField label="反转线链方向" width="option"><Switch checked={draft.thinWall.reversed} onChange={reversed=>editThin({reversed})}/></CommandField>}
    {!rib&&chainField}
    {thinChains&&(!rib||draft.thinWall.mode!=="SYMMETRIC")&&<CommandField label="线链方向" width="content"><Button size="small" onClick={()=>editThin({directions:undefined})}>重设线链方向</Button></CommandField>}
   </>}
   </details>}
   {feature.id && <CommandField  label={<>抑制</>} width="option"><Switch aria-label="抑制" checked={!!feature.suppressed} disabled={committing||!digest} onChange={toggleSuppression}/></CommandField>}
  </fieldset>
 </CommandDialog></DimensionSources.Provider>;
}

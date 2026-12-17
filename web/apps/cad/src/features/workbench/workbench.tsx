import {useDocumentState} from "../../cad/document/document-session-context";
import {documentPartition,matchesPath,type DetailPane} from "../../viewport/viewport-partition";
import { DrawingWorkbench } from "../drawing/drawing-workbench";
import {booleanSuggestion,creationCommand,creationInputs,creationName,isSolidCreation,reuseDimensions,solidSuggestions} from "./solid-creation";
import {defaultRegionIDs} from './profile-region-selection';
import {sketchRoles} from '../../cad/sketch/sketch-links';
import {featureSuppressionCommand} from "./feature-suppression";
import {useAppNavigation, useReplaceRouteQuery} from "../../app/navigation";
import {deferredPanel} from "../../components/deferred-panel";



import {objectDeleteTarget,managedPartKinds,organizationalNode,type ObjectDeleteTarget} from './object-operations';

import {PinnedRevisionDialog} from "./pinned-revision-dialog";
import {defaultGeometricFeature,geometryBodyKind} from './geometric-feature-model';
import {featureSketchPlane} from "../../cad/sketch/sketch-support-frame";
import {owningInstanceSelection} from "../../cad/assembly/instance-selection";
import {assemblyReferenceInContext} from "../../cad/assembly/assembly-reference";
import {assemblyPublicationSelection,assemblyPublicationCandidates,type AssemblyPublicationChoice} from "./assembly-publication-selection";

import {AssemblyDialogStatus} from "./assembly-dialog-status";


import {createdObjectReveal,requestTreeReveal} from "./tree-reveal";
import {AnnotationLayoutSession} from "../../cad/measurement/annotation-layout";
import {annotationLayoutAPI} from "../../api/document-presentation";

import {measurements,type Measurement,type MeasurementKind} from '../../cad/measurement/measurement';

import {spatialPathsForView,type SpatialAnalysis} from "../../cad/assembly/spatial-analysis";
import {interferenceDisplayIndex,withInterferenceDetail,staticBodySelection} from "../../cad/assembly/static-interference";

import {booleanInputStages,consecutiveSolidFeatures,isSolidStage} from "./solid-feature-model";
import {CommandInputError} from "../../cad/command/operation-failure";
import {defaultModifierFeature} from "./solid-feature-model";


import {ContextInputSource,boundContextParameter as contextParameterBinding} from './context-input-source';
import {FeaturePickField} from './feature-pick-field';

import {setContextEditScope,acceptedContextView,baseDocumentView,contextScopeForView,viewContextKey,commandForView} from "../../api/context-edit-scope";
import {CommandFormContext,CommandField} from "../../cad/overlay/command-form";
import {engineeringLabel,selectionName} from "../../cad/presentation/engineering-text";
import {engineeringProblem} from "../../cad/command/operation-feedback";
import {useAssemblyEngineering} from "./use-assembly-engineering";
import {assistantTarget,dispatchAssistantCommand,handoffEditorIntent,handoffMatchesCommit,type AssistantHandoffSession} from "../assistant/workbench-handoff";
import {AssistantPanel} from "../assistant/assistant-panel";
import {freezeScope,liveSelectionSummary} from "../assistant/frozen-scope";
import {assistantApi,type AssistantRun} from "../assistant/assistant-api";
import {automationApi} from "../assistant/automation-api";
import {newerRun} from "../assistant/conversation-model";
import {useGlobalOptions} from "../preferences/global-options-center";
import {sceneBackgroundIsLight} from "../../cad/rendering/scene-settings";
import {AssemblyConstraintFields} from "./assembly-constraint-fields";

import {propertyEditorTarget,refreshPropertyTargets,type PropertyEditorTarget} from "./property-target";
import {withMotionResults} from './motion-result-tree';
import {structureCommandIDs,type StructureActions,type StructureInvocation} from "./commands/structure-commands";
import {useWorkbenchCommandRegistration} from "./workbench-command-registration";
import {ParameterReferenceInput} from "./parameter-reference-input";
import {useFeaturePreview} from "./use-feature-preview";

import type { DatumPreview } from "../../cad/rendering/datum-reference";
import {assemblyGroupMember,groupMemberForInstance,groupMemberToken,groupMemberSelection} from "../../cad/assembly/group-selection";
import { FeaturePickScope, pickFeatureSelection, type FeatureSelectionSession } from "../../cad/interaction/feature-selection";
import {CommandSelectionSeed} from '../../cad/interaction/command-selection-seed';
import {formatDisplayNumber} from "../../utils/display-number";
import {CadNumberInput as InputNumber} from "../../cad/overlay/cad-number-input";
import type { SketchCommandState, SketchCommitIntent, SketchCommitReceipt } from "../../cad/tool/sketch-command-session";
import { selectionNamingIssue, topologyNamingIssue } from "./topology-naming-capability";
import { openDocumentTab, registerDocumentTab, updateOpenDocumentSummary } from "./open-document-tab";
import {refreshWorkbenchQueries} from './refresh-workbench-queries';
import { EditActivationGate, prepareOccurrenceEditSession, rootEditSession, pinnedReferenceInPath,
  withWorkingBody,withWorkingGeometricalSet,workingGeometricalSet, type EditSession } from "./edit-session";
import { canDiscardNewSketch, defaultSolidReversed, type NewSketchSession } from "./sketch-session-policy";
import { assemblyConstraintEntry, invalidateAngleReferenceDirection, angleRelationSupportsMeasured } from "../../cad/assembly/assembly-angle";
import { offsetInitialFields } from "../../cad/assembly/assembly-offset";
import { assemblyQuantityInitialFields } from "../../cad/assembly/assembly-quantity";
import { assemblyPublicInitialFields, assemblyPublicEditDraft } from "../../cad/assembly/assembly-public";
import { assemblyEditIntent, assemblyIntentKey, AssemblyCandidateBinding, AssemblyDialogLifecycle } from "../../cad/assembly/assembly-edit-intent";
import { assemblyConstraintReferences,assemblyTargetSupportsEligible, contactRelationOptions, matchingAssemblyCapabilities } from "../../cad/assembly/assembly-capability";
import { exactNormalViewPlane } from "../../cad/navigation/normal-view";
import { AssemblyAngleParameters, angleAxisCandidateError } from "./assembly-angle-parameters";
import { fixedPoseAngles } from "../../cad/assembly/assembly-fixed-pose";
import type { AssemblyInteractionCommit } from "../../cad/assembly/assembly-interaction";
import { AssemblyConflictResponseGate,assemblyConflictCurrent,type AssemblyConflictReport,type AssemblyConflictMember,type AssemblyConflictRepair } from "../../cad/assembly/assembly-conflict";
import { AssemblyConflictPanel } from "./assembly-conflict-panel";
import {useOperationFeedback,useOperationFailureNotification} from "../../cad/command/operation-feedback";

import {SketchSupportEditor} from "./sketch-support-editor";
import {profileRegionRepairFeature} from "./profile-region-selection";

import type {FeatureInsertionContext } from "./solid-feature-editor";
import {resumeSolidSketchDraft,solidSketchWorkflowMatches,type SolidFeatureDraft,type SolidSketchWorkflow} from './solid-sketch-workflow';
import {advanceWorkPosition,createdSketchFeature,historicalCommand,historicalCreationName,historicalCreationTypes,type WorkPosition} from "./historical-creation";




import type { InstancePatternPreview } from "./instance-pattern";
import "./workbench.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, App, Button, Checkbox, Divider, Dropdown, Empty, Form, Input,
  Select, Space, Spin, Switch, Tag, Typography,
} from "antd";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDocumentSessions } from "../../cad/document/document-session-context";
import { documentEditingState, restoreDocumentEditingState } from "./document-editing-state";
import { treeVisibilityAction } from "./tree-visibility-action";
import { useParams } from "react-router-dom";
import { api, isMockMode } from "../../api/client";
import { ApiError } from "../../api";
import { realtime, RealtimeError } from "../../api/realtime-client";
import { randomUUID } from "../../utils/random-uuid";
import { queryKeys } from "../../app/query-keys";
import { ShareDialog, type ShareResource } from "../../components/share-dialog";
import { CommandProvider } from "../../cad/command/command-context";
import { CommandRegistry } from "../../cad/command/command-registry";
import { selectionKey, selectionSetToken } from "../../cad/interaction/selection-identity";
import { treeVisibilityOverride } from "../../cad/interaction/tree-visibility";
import { DISPLAY_KINDS, visibilityResolverForView, type DisplayKind } from "../../cad/interaction/visibility-resolver";
import { assemblyGeometryRef, type AssemblyConstraintToolKind } from "../../cad/tool/cad-tool";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import {contextTabs} from "../../cad/command/workbench-catalog";
import { useShallow } from "zustand/react/shallow";
import {jobsQueryOptions} from "../activity/jobs-query";
import {WorkbenchTree, WorkbenchViewport as CadViewport} from "./workbench-surfaces";
import { useWorkbenchStore, type WorkbenchToolID } from "../../state/workbench-store";
import { displayLengthToMillimeters, effectiveLengthUnit, millimetersToDisplayLength,
  useUIPreferences } from "../../state/ui-preferences";
import { useApplicationContext } from "../../state/application-context";
import type { AssemblyConstraint, AssemblyGeometryRef, AssemblyGroupMember, Artifact, CommandPreview, DatumPlane, DocumentView, Feature, ParameterDefinition, Selection, SelectionItem, SketchOperation, SketchPlane, Vec3 } from "../../types";
import { WorkbenchLayout } from "./workbench-layout";
import { WorkbenchCommands, WorkbenchViewControls, useWorkbenchTab } from "./workbench-commands";
import { WorkbenchStatus } from "./workbench-status";
import { contextualToolbars } from "./workbench-command-model";
import type { CadViewportHandle } from "../../viewport/cad-viewport";
import {useDrawingBranch,useCreateDrawing} from "../drawing/drawing-mounts";
import { SpecificationTree, type SpecificationTreeNode } from "./specification-tree";
import { followedDocumentIDs, staleProductDocumentIDs, followProductUpdates } from "./product-edit-context";
import { assemblyAutomaticPreviewAllowed, createAssemblyPreviewActor } from "./assembly-preview-machine";
import {documentParameters, parameterInputUnit,isLengthParameter, parameterDisplayValue, parameterSourceText, parameterEditSource, parseParameterSource } from "./parameter-editor";
import {kinematicKinds,motionSelectionTargets,qualifyMotionSelections,deleteMotionObjects,renameMotionObject} from "../../cad/assembly/motion-definitions";

import {MotionStudyPanel,type MotionPanelHandle} from "./motion-study-panel";
import {applicationDisplay,restoredApplicationSources} from "../../cad/assembly/application-display";
import type {MotionPlayback} from "../../cad/assembly/motion-study";
import {DeveloperInfoPanel} from "./developer-info-panel";
import { WorkbenchInspectorPanel } from "./workbench-inspector-panel";
import { defaultGeneratorOperation, associatedTreeKeyForSelection, deletableTreeNodesForSelections, ancestorHintKeysForSelections, findStructureEntity, findStructureOccurrenceEntity, isSolidFeature, selectedFeature, structureSelection, treeData, treeKeyForSelection, treeKeysForSelections } from "./workbench-tree-model";
import { assemblyStatusAfterPreviewFailure, assemblySupportPresentation,
  validateReconnectCandidate, assemblyConstraintActionFailure } from "../../cad/assembly/assembly-constraint-ux";

const ShapeQualityPanel=deferredPanel(()=>import("./shape-quality-panel").then(module=>({default:module.ShapeQualityPanel})));
const PartDeleteDialog=deferredPanel(()=>import("./part-delete-dialog").then(module=>({default:module.PartDeleteDialog})));
const PartContainerDialog=deferredPanel(()=>import("./part-container-dialog").then(module=>({default:module.PartContainerDialog})));
const GeometricFeatureEditor=deferredPanel(()=>import("./geometric-feature-editor").then(module=>({default:module.GeometricFeatureEditor})));
const PublicationManager=deferredPanel(()=>import("./publication-manager").then(module=>({default:module.PublicationManager})));
const ParameterExternalEditor=deferredPanel(()=>import("./parameter-external-editor").then(module=>({default:module.ParameterExternalEditor})));
const ReferenceElementEditor=deferredPanel(()=>import("./reference-element-editor").then(module=>({default:module.ReferenceElementEditor})));
const MeasurementPanel=deferredPanel(()=>import("./measurement-panel").then(module=>({default:module.MeasurementPanel})));
const SpatialAnalysisPanel=deferredPanel(()=>import("./spatial-analysis-panel").then(module=>({default:module.SpatialAnalysisPanel})));
const StaticInterferencePanel=deferredPanel(()=>import("./static-interference-panel").then(module=>({default:module.StaticInterferencePanel})));
const DesignInputDialog=deferredPanel(()=>import("./design-input-dialog").then(module=>({default:module.DesignInputDialog})));
const ReplaceInstanceDialog=deferredPanel(()=>import("./replace-instance-dialog").then(module=>({default:module.ReplaceInstanceDialog})));
const DesignAssociationDialog=deferredPanel(()=>import("./design-association-dialog").then(module=>({default:module.DesignAssociationDialog})));
const ObjectPropertiesDialog=deferredPanel(()=>import("./object-properties-dialog").then(module=>({default:module.ObjectPropertiesDialog})));
const DatumEditor=deferredPanel(()=>import("./datum-editor").then(module=>({default:module.DatumEditor})));
const InsertDocumentDialog=deferredPanel(()=>import("./insert-document-dialog").then(module=>({default:module.InsertDocumentDialog})));
const FeatureMoveDialog=deferredPanel(()=>import("./feature-move-dialog").then(module=>({default:module.FeatureMoveDialog})));
const SolidFeatureEditor=deferredPanel(()=>import("./solid-feature-editor").then(module=>({default:module.SolidFeatureEditor})));
const BooleanFeatureDialog=deferredPanel(()=>import("./boolean-feature-dialog").then(module=>({default:module.BooleanFeatureDialog})));
const SketchDiagnosticsPanel=deferredPanel(()=>import("./sketch-diagnostics-panel").then(module=>({default:module.SketchDiagnosticsPanel})));
const SketchOffsetEditor=deferredPanel(()=>import("./sketch-offset-editor").then(module=>({default:module.SketchOffsetEditor})));
const InstancePatternDialog=deferredPanel(()=>import("./instance-pattern-dialog").then(module=>({default:module.InstancePatternDialog})));
const MechanismAnalysisPanel=deferredPanel(()=>import("./mechanism-analysis-panel").then(module=>({default:module.MechanismAnalysisPanel})));
const AssemblyDependencyPanel = lazy(() => import("./assembly-dependency-panel").then(module=>({default:module.AssemblyDependencyPanel})));
const PartDependencyPanel=lazy(()=>import('./part-dependency-panel').then(module=>({default:module.PartDependencyPanel})));
const FeatureRepairPanel=lazy(()=>import('./feature-repair-panel').then(module=>({default:module.FeatureRepairPanel})));



function sketchPlane(datum: DatumPlane): SketchPlane {
  return { datumPlaneId: datum.id, plane: datum.plane, origin: datum.origin, normal: datum.normal, uDirection: datum.uDirection };
}

function occurrenceSketchPlane(plane: SketchPlane, translation?: Vec3, rotation: [number,number,number,number] = [0,0,0,1]): SketchPlane {
  const rotate = (value: Vec3): Vec3 => {
    const [x,y,z,w]=rotation,[vx,vy,vz]=value;const dot=x*vx+y*vy+z*vz,uu=x*x+y*y+z*z;
    const cross:[number,number,number]=[y*vz-z*vy,z*vx-x*vz,x*vy-y*vx];
    return [2*dot*x+(w*w-uu)*vx+2*w*cross[0],2*dot*y+(w*w-uu)*vy+2*w*cross[1],2*dot*z+(w*w-uu)*vz+2*w*cross[2]];
  };
  const origin=rotate(plane.origin);return {...plane,origin:origin.map((value,index)=>value+(translation?.[index]??0)) as Vec3,
    normal:rotate(plane.normal),uDirection:rotate(plane.uDirection)};
}

function useWorkbenchDocument(documentID: string) {
  return useQuery({ queryKey: queryKeys.document(documentID), queryFn: () => api.getDocument(documentID), enabled: Boolean(documentID) });
}

export function Workbench() {
  const { documentID = "" } = useParams();
  const document = useWorkbenchDocument(documentID);
  if (document.isLoading) return <div className="workbench-loading"><Spin size="large" description="正在打开工作台…" /></div>;
  if (document.data?.document.type === "DRAWING") return <DrawingWorkbench key={documentID} view={document.data} />;
  return <ModelWorkbench document={document} />;
}

function ModelWorkbench({document}: {document: ReturnType<typeof useWorkbenchDocument>}) {
  const { documentID = "" } = useParams();
  const documentSessions = useDocumentSessions();
  const [partition,setPartition]=useDocumentState(documentSessions,documentID,documentPartition,()=>null);
  const changePartition=(pane?:DetailPane)=>setPartition(pane??null);

  const navigate = useAppNavigation();
  const replaceRouteQuery = useReplaceRouteQuery();
  const newSketchSession = useRef<NewSketchSession | undefined>(undefined);
  const client = useQueryClient();
  const { message,modal } = App.useApp();
  const operationFeedback=useOperationFeedback({locateDependency:object=>{
    const find=(nodes:SpecificationTreeNode[]):SpecificationTreeNode|undefined=>{for(const n of nodes){if(n.entityId===object.id&&(n.ownerDocumentId??n.documentId)===view?.document.id&&!n.instancePath?.segments.length&&n.presentationRole!=="INPUT_REFERENCE"&&(object.kind==='FEATURE'||n.kind===object.kind))return n;const nested=n.children&&find(n.children);if(nested)return nested}};
    const node=find(treeNodes);if(!node?.selection||!view)return;closeCommandPanels();store.setSelections([node.selection]);requestTreeReveal(documentSessions,documentID,{documentId:view.document.id,entityId:object.id,kind:node.kind as import('../../types').DocumentStructureNode['kind'],reason:'LOCATE'});viewport.current?.focusSelections([node.selection]);
  }});
  const commandRegistry = useMemo(() => new CommandRegistry(), []);
  const viewport = useRef<CadViewportHandle>(null);
  const [measurementLayouts,setMeasurementLayouts]=useState<{documentId:string;layouts:import("../../cad/measurement/annotation-layout").AnnotationLayouts;save?:(id:string,position:[number,number,number]|undefined)=>void}>();
  const [assistantOpen,setAssistantOpen]=useState(false);
  useEffect(()=>setAssistantOpen(false),[documentID]);
  const [assistantDisplayed,setAssistantDisplayed]=useState<{documentId:string;revisionId:string}>();
  const assistantHandoff=useRef<AssistantHandoffSession|undefined>(undefined);
  useEffect(()=>{assistantHandoff.current=undefined},[documentID]);
  const finishAssistantHandoff=async(handoff:AssistantHandoffSession,outcome:"COMPLETED"|"CANCELLED"|"UNKNOWN")=>{
    try{
      const current=await assistantApi.run(handoff.documentId,handoff.runId);
      const task=await automationApi.task(handoff.documentId,handoff.taskId);
      const next=await assistantApi.control(handoff.documentId,handoff.runId,{action:"handoff_finish",expectedVersion:current.version,epoch:handoff.epoch,taskId:handoff.taskId,taskVersion:task.version,stepId:handoff.stepId,handoffId:handoff.handoffId,requestId:handoff.domainRequestId,outcome});
      client.setQueryData<AssistantRun>(["assistant-run",next.documentId,next.id],previous=>newerRun(previous,next));
      void client.invalidateQueries({queryKey:["automation-task",handoff.documentId,handoff.taskId]});
    }catch{message.info("界面操作的原请求结果待核对，请在建模助手中核对操作结果；请勿重复建模。");}
  };
  const [sketchCommandState,setSketchCommandState]=useState<SketchCommandState>();
  const [sketchReceipt,setSketchReceipt]=useState<SketchCommitReceipt>();
  const normalViewRequest = useRef(0);
  const receiptPrompt=useRef(false);
  const [moveReceiptPending,setMoveReceiptPending]=useState(false);
 const motionPanel=useRef<MotionPanelHandle>(null);
 const motionGestures=useRef(new Map<string,{owner:import('../../cad/assembly/mechanism-motion-session').MechanismMotionSession;bodyId:string;initialValues:Record<string,import("../../cad/assembly/motion-study").MotionQuantity>;completed?:boolean}>());
 const [motionDraft,setMotionDraft]=useState<import('../../cad/assembly/motion-study').MotionStudy>();
 const [pinnedRevision,setPinnedRevision]=useState<{owner:DocumentView;target:import('../../types').InstancePathSegment}>();
 const [shapeQualityOpen,setShapeQualityOpen]=useState(false);
 const [measurementEditor,setMeasurementEditor]=useState<{kind:MeasurementKind;id?:string}>();
 const [spatialEditor,setSpatialEditor]=useState<{kind:"CLASH"|"SECTION"|"DISTANCE";id?:string}>();
 const [staticInterferenceOpen,setStaticInterferenceOpen]=useState(false);
 const [motionClash,setMotionClash]=useState<{report:import('../../cad/assembly/static-interference').StaticInterferenceReport;index?:number}>();
 useEffect(()=>{if(staticInterferenceOpen)return;const handle=requestAnimationFrame(()=>{const r=motionClash?.report;const index=motionClash?.index??(r?interferenceDisplayIndex(r):undefined);viewport.current?.showStaticInterference(r,index)});return()=>cancelAnimationFrame(handle)},[motionClash,staticInterferenceOpen]);
 const [mechanismAnalysisOpen,setMechanismAnalysisOpen]=useState(false),[motionRepair,setMotionRepair]=useState(false);
 const [motionSession,setMotionSession]=useState<string>();
 const motionOpen=motionSession===documentID;
 useEffect(()=>{setMotionSession(undefined)},[documentID]);
 const [motionStatus,setMotionStatus]=useState("");
 const [mechanismDefinition,setMechanismDefinition]=useState<import("../../cad/assembly/motion-study").Mechanism>();
 const [motionCommandActive,setMotionCommandActive]=useState(false);
  const [motionDisplay,setMotionDisplay]=useState<MotionPlayback>();
 const motionSources=useRef<string[]>([]);
 const [motionAcceptedFrame,setMotionAcceptedFrame]=useState<Array<import("../../cad/assembly/motion-study").MotionPose&{instanceId:string}>>();
 const [motionPosePreview,setMotionPosePreview]=useState<Array<import("../../cad/assembly/motion-study").MotionPose&{instanceId:string}>>();
  const [conflictOpen,setConflictOpen]=useState(false);
  const [dependencyOpen,setDependencyOpen]=useState(false);
  const [repairComparison,setRepairComparison]=useState<import('../../cad/part/part-dependency-graph').PartDependencyNode>();
  const [conflictReport,setConflictReport]=useState<AssemblyConflictReport>();
  const [conflictContextCurrent,setConflictContextCurrent]=useState(false);
  const [conflictPending,setConflictPending]=useState(false);
  const [conflictError,setConflictError]=useState<string>();
  const conflictGate=useRef(new AssemblyConflictResponseGate());
  const conflictAbort=useRef<AbortController|undefined>(undefined);
  const [propertyTargets,setPropertyTargets]=useState<PropertyEditorTarget[]>();
  const globalOptions=useGlobalOptions();
  const optionsDraft=globalOptions?.draft;
  const persistedScene=useUIPreferences(s=>s.sceneSettings);
  const sceneSettings=optionsDraft?.sceneSettings??persistedScene;
  useEffect(()=>()=>globalOptions?.setMetrics(undefined),[globalOptions?.setMetrics]);
  const [objectPreview,previewObjectProperties]=useState<import("../../types").PropertyPreview>();
  const requestObjectPreview=useCallback((properties:import("../../types").PropertyUpdateRequest,signal:AbortSignal)=>{
    if(!propertyTargets)throw new Error("属性编辑上下文已关闭");
    return api.previewCommand(propertyTargets[0].documentId,{type:"SET_PROPERTIES",versionId:propertyTargets[0].versionId,properties},signal);
  },[propertyTargets]);
  const latestDocumentVersion = useRef<string | undefined>(undefined);
  const latestHostVersion=useRef<string|undefined>(undefined);
  const automaticUpdateSignature = useRef("");
  const automaticUpdateRunning = useRef(false);
  const [automaticUpdateEpoch, setAutomaticUpdateEpoch] = useState(0);
  const [productUpdateFailureSnapshot, setProductUpdateFailure] = useState<{documentId:string;revisionId:string;diagnostic:string}>();
  const [editSessionState, setEditSession] = useState<EditSession>();
  const editSession = editSessionState?.hostDocumentId === documentID ? editSessionState : undefined;
  const latestEditSession = useRef(editSessionState); latestEditSession.current = editSessionState;
  const activationGate = useRef(new EditActivationGate());
  const [developerOpen,setDeveloperOpen]=useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [sketchDiagnosticsOpen,setSketchDiagnosticsOpen]=useState<false|"auto"|"diagnostics">(false);
  const [offsetEditor,setOffsetEditor]=useState<{sketchId:string;offsetId:string}>();
  const [supportSketch,setSupportSketch]=useState<Feature>();
  const [sketchInsertion,setSketchInsertion]=useState<FeatureInsertionContext>();
  const sketchCreationScope=useRef(new FeaturePickScope());
  const [openingInsertedSketch,setOpeningInsertedSketch]=useState(false);
  const [sketchStage,setSketchStage]=useState<{sketchId:string;scopeKey:string;inputs:Artifact[]}>();
  const [featureMove,setFeatureMove]=useState<{features:Feature[];digests:Record<string,string>;orderDigest:string}>();
  const [lastSolid,setLastSolid]=useState<Feature>();
  const [repeatAfter,setRepeatAfter]=useState<{id:string;document:string;revision:string;previous:string;path?:string}>();
  const successfulSolid=useRef(new Map<string,Feature>());
  const [solidEditor,setSolidEditor]=useState<{feature:Feature;creation?:boolean;continuous?:boolean;inherited?:boolean;digest?:string;insertion?:FeatureInsertionContext;resume?:SolidFeatureDraft}>();
  const [solidSketchWorkflow,setSolidSketchWorkflow]=useState<SolidSketchWorkflow>();
  const [creatingSolidSketch,setCreatingSolidSketch]=useState(false);
  const solidSketchCreated=useRef(false);
  const [curveInputs,setCurveInputs]=useState<import("../../cad/interaction/curve-input-feedback").CurveInputSession>();
  const [featureSelection,setFeatureSelection]=useState<FeatureSelectionSession>();
  const [deleteTargets,setDeleteTargets]=useState<ObjectDeleteTarget[]>();
  const [containerTargets,setContainerTargets]=useState<{targets:ObjectDeleteTarget[];dissolve?:boolean}>();
  const selectionSeed=useRef(new CommandSelectionSeed()),[seedEpoch,setSeedEpoch]=useState(0);
  const beginInputSelection:NonNullable<import('./workbench-command-registration').WorkbenchCommandBindings['beginInputSelection']>=(values,operation,id,payload)=>{
    const items=editingView&&isSolidCreation(id)?currentSolidItems(values):values;
    if(editingView?.part&&id==="part.boolean"){
      const suggestion=booleanSuggestion(items,editingView,workingBodyID);
      if(suggestion)setBooleanDialog({suggestion});
    }else if(editingView?.part&&isSolidCreation(id)){
      const snapshot=editingView;
      const requested=(payload as {reuseId?:string}|undefined)?.reuseId;
      const previous=requested?snapshot.part?.features.find(f=>f.id===requested&&!f.evaluationStatus):successfulSolid.current.get(id);
      setSolidEditor(state=>{
        if(!state||state.feature.id||state.insertion||creationCommand(state.feature)!==id)return state;
        const base=state.feature;
        const inherited=!!previous&&creationCommand(previous)===id;
        return {...state,creation:true,continuous:(payload as {repeat?:boolean})?.repeat,inherited,feature:creationInputs(inherited?reuseDimensions(base,previous!):base,items,snapshot)};
      });
    }
    selectionSeed.current.begin(items,operation.signal);setSeedEpoch(n=>n+1);
  };
  useEffect(()=>{
    if(!featureSelection)return;
    const value=selectionSeed.current.take(featureSelection);
    if(value)featureSelection.onPick(value);
    else if(featureSelection.seedNext){
      const next=featureSelection.seedNext;
      const hit=selectionSeed.current.take({...featureSelection,...next,seedSlot:next.role,seedMultiple:false});
      if(!hit)return;
      next.onPick(hit);
    }else return;
    const frame=requestAnimationFrame(()=>setSeedEpoch(n=>n+1));return()=>cancelAnimationFrame(frame);
  },[featureSelection,seedEpoch]);
  const [featureInputs,setFeatureInputs]=useState<Artifact[]>();
  const [position,setPosition]=useState<WorkPosition>();
  const [historyResult,setHistoryResult]=useState<string>();
  const historyGeneration=useRef(0);
  const endHistoryResult=()=>{historyGeneration.current++;setHistoryResult(undefined);setFeatureInputs(undefined);};
  const featureInputChanged=useCallback((artifact?:Artifact|Artifact[])=>setFeatureInputs(artifact ? Array.isArray(artifact) ? artifact : [artifact] : undefined),[]);
  const [booleanDialog, setBooleanDialog] = useState<{suggestion?:ReturnType<typeof booleanSuggestion>;feature?:Feature;digest?:string}>();
  const [patternOpen, setPatternOpen] = useState(false);
  const previewInsertPattern = useCallback((input?: InstancePatternPreview) => viewport.current?.previewInsertPattern(input), []);
  const showAnalysisMotion = useCallback((motion?: Parameters<NonNullable<CadViewportHandle["showRemainingMotion"]>>[0]) => viewport.current?.showRemainingMotion(motion), []);
  const [newPartTarget, setNewPartTarget] = useState<SpecificationTreeNode>();
  const [versionOpen, setVersionOpen] = useState(false);
  const [datumEditor, setDatumEditor] = useState<"plane" | "axis">();
  const [geometryEditor,setGeometryEditor]=useState<{feature:Feature;digest?:string}>();
  const [referenceEditor,setReferenceEditor]=useState<{kind:import("./reference-element-model").ReferenceElementKind;id?:string}>();
  const [geometricalSetEditor,setGeometricalSetEditor]=useState<{id?:string;name:string;parentId:string}>();
 const [editingDatumId,setEditingDatumId]=useState<string>();

 const [parameterFilter,setParameterFilter]=useState("ALL");
  const [datumPreview, setDatumPreview] = useState<DatumPreview>();
  const [parameterManagerOpen, setParameterManagerOpen] = useState(false);
  const [publicationManagerOpen, setPublicationManagerOpen] = useState(false);
  const [designAssociationOpen,setDesignAssociationOpen]=useState(false);
  const [externalParameterID, setExternalParameterID] = useState<string>();
  const [editingParameterID, setEditingParameterID] = useState<string>();
  const [editingPublication, setEditingPublication] = useState<{id:string;kind:"PART"|"PRODUCT"}>();
  const [designInputsOpen,setDesignInputsOpen]=useState(false);
  const [editingContextInput,setEditingContextInput]=useState<{id:string;name:string;required:boolean}>();
  const [pendingAssemblyConstraint, setPendingAssemblyConstraint] = useState<{ kind: AssemblyConstraintToolKind; references: AssemblyGeometryRef[]; angleRelation?:AssemblyConstraint["angleRelation"]; angleAxis?:AssemblyGeometryRef; reverseAngleAxis?:boolean; angleReferenceDirection?: Vec3 }>();
  const [editingAssemblyConstraint, setEditingAssemblyConstraint] = useState<AssemblyConstraint>();
  const [replacingAssemblyReference, setReplacingAssemblyReference] = useState<0 | 1 | 2>();
  const [assemblyDefinitionDirty, setAssemblyDefinitionDirty] = useState(false);
  const [reconnectError, setReconnectError] = useState<string>();
  const [assemblyPreviewEvaluation, setAssemblyPreviewEvaluation] = useState<CommandPreview["constraintEvaluation"]>();
  const [assemblyPreviewCommit, setAssemblyPreviewCommit] = useState(0);
  const assemblyPreviewAbort = useRef<AbortController | undefined>(undefined);
  // Draft epoch fences UI callbacks; RealtimeClient owns monotonic wire sequences,
  // including confirmation refreshes of the same draft.
  const assemblyPreviewSequence = useRef(0);
	const assemblyPreviewID = useRef<string | undefined>(undefined);
  const assemblyCandidate = useRef(new AssemblyCandidateBinding());
  const assemblyDraftBase = useRef<{documentId:string;revision:string}|undefined>(undefined);
  const assemblyDialogLifecycle = useRef(new AssemblyDialogLifecycle());
	const assemblyInteractionID = useRef<string>(randomUUID());
  const assemblyPreviewActor = useRef<ReturnType<typeof createAssemblyPreviewActor> | undefined>(undefined);
  const [assemblyPreviewSnapshot, setAssemblyPreviewSnapshot] = useState(() => createAssemblyPreviewActor().getSnapshot());
  const [treeOpen,setTreeOpen]=useState(true);
  const inspectorOpen = useUIPreferences((state) => state.inspectorOpen);
  const setInspectorOpen = useUIPreferences((state) => state.setInspectorOpen);
  const treeVisibilityOverrides = useUIPreferences((state) => state.treeVisibilityOverrides);
  const saved_catiaRotationSphereVisible = useUIPreferences((state) => state.catiaRotationSphereVisible);
  const catiaRotationSphereVisible=optionsDraft?.catiaRotationSphereVisible??saved_catiaRotationSphereVisible;
  const saved_navigationProfile = useUIPreferences((state) => state.navigationProfile);
  const navigationProfile=optionsDraft?.navigationProfile??saved_navigationProfile;
  const saved_gridVisibility = useUIPreferences(state=>state.gridVisibility);
  const gridVisibility=optionsDraft?.gridVisibility??saved_gridVisibility;
  const saved_referenceVisibility = useUIPreferences((state) => state.referenceVisibility);
  const referenceVisibility=optionsDraft?.referenceVisibility??saved_referenceVisibility;
  const saved_solidDisplay = useUIPreferences((state) => state.solidDisplay);
  const solidDisplay=optionsDraft?.solidDisplay??saved_solidDisplay;
  const saved_captureSettings = useUIPreferences((state) => state.captureSettings);
  const captureSettings=optionsDraft?.captureSettings??saved_captureSettings;
  const saved_displayLengthUnit = useUIPreferences((state) => state.displayLengthUnit);
  const displayLengthUnit=optionsDraft?.displayLengthUnit??saved_displayLengthUnit;
  const saved_documentLengthUnits = useUIPreferences((state) => state.documentLengthUnits);
  const documentLengthUnits=optionsDraft?.documentLengthUnits??saved_documentLengthUnits;
  const setShellActiveDocumentID = useApplicationContext((state) => state.setActiveDocumentID);
  const [shareResource, setShareResource] = useState<ShareResource>();

  const [newPartForm] = Form.useForm<{ name?: string; description?: string }>();
  const [versionForm] = Form.useForm<{ name: string; description: string }>();
  const [parameterForm] = Form.useForm<{ key: string; source: string }>();
  const [createUserParameterForm] = Form.useForm<{name?:string;value:number;unit:string}>();

  const [replacementOpen,setReplacementOpen]=useState(false);
  const [replacementInstanceId,setReplacementInstanceId]=useState<string>();
  const [replacementPreview,setReplacementPreview]=useState<DocumentView>();

  const [assemblyConstraintForm] = Form.useForm<{ quantityInput?:string;value: number; directionRelation: string; distanceRelation: string; quantityExpression?:string;quantityKey?:string;contactKind?:string;contactSide?:string;contactBranch?:number;groupMembers?:string[];fixMode?:AssemblyConstraint["fixMode"];constraintMode?:string; fixedTranslation:Vec3; fixedAngles:Vec3 }>();

  const assemblyDirection = Form.useWatch("directionRelation", assemblyConstraintForm);
  const assemblyDistance = Form.useWatch("distanceRelation", assemblyConstraintForm);
  const store = useWorkbenchStore(useShallow(({preselection: _preselection, ...state}) => state));
  useEffect(()=>setSketchDiagnosticsOpen(false),[store.activeSketchID]);

	useLayoutEffect(() => {
	  documentSessions.open(documentID);
	  activationGate.current.invalidate(); setEditSession(undefined); store.endSketch(); store.setSelection(null);
	  if (!documentID) return;
	  void registerDocumentTab(documentID, client, api.openDocument)
	    .catch((error: Error) => operationFeedback(error,"操作"));
	  return () => {
        const session = latestEditSession.current;
        if (session?.hostDocumentId === documentID) documentSessions.write(documentID, documentEditingState,
          { session, sketchId: useWorkbenchStore.getState().activeSketchID, newSketchSession: newSketchSession.current });
        newSketchSession.current = undefined; activationGate.current.invalidate();
      };
	// Route changes are the explicit open lifecycle. Interaction state changes
	// must never register, reorder, or reopen a tab.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, documentID, documentSessions]);
  useLayoutEffect(() => {
    if (editSession) documentSessions.write(documentID, documentEditingState,
      { session: editSession, sketchId: store.activeSketchID, newSketchSession: newSketchSession.current });
  }, [documentID, documentSessions, editSession, store.activeSketchID]);
  useEffect(() => { setPatternOpen(false); previewInsertPattern(); }, [editSession?.editTarget.documentId,
    editSession?.editTarget.instancePath?.canonical, previewInsertPattern]);
  useEffect(() => {
    // A stopped XState actor cannot be restarted. Own one actor per effect
    // lifetime so StrictMode's setup/cleanup/setup cycle retains live previews.
    const actor = createAssemblyPreviewActor();
    assemblyPreviewActor.current = actor;
    const subscription = actor.subscribe(setAssemblyPreviewSnapshot);
    actor.start();
    return () => { assemblyPreviewActor.current = undefined; subscription.unsubscribe(); actor.stop(); };
  }, [assemblyPreviewActor]);
	const activeID = editSession?.editTarget.documentId ?? documentID;
	const activeInstancePath = editSession?.editTarget.instancePath?.canonical;
  useEffect(()=>setDependencyOpen(false),[activeID,activeInstancePath]);
  useEffect(()=>()=>assemblyDialogLifecycle.current.invalidate(),[documentID,activeID,activeInstancePath]);
  const activeDocument = useQuery({ queryKey: queryKeys.document(activeID), queryFn: () => api.getDocument(activeID),
    enabled: Boolean(editSession && activeID !== documentID) });
	const lengthUnit = effectiveLengthUnit(displayLengthUnit, documentLengthUnits, activeID);
	useEffect(() => {
	  setShellActiveDocumentID(activeID);
	  return () => setShellActiveDocumentID(undefined);
	}, [activeID, setShellActiveDocumentID]);
	const toolbarCatalog = useQuery({ queryKey: ["ui", "toolbars"], queryFn: api.toolbarCatalog, staleTime: 5 * 60_000 });
  const catalog = useQuery({ queryKey: queryKeys.documents({ workbench: true }), queryFn: () => api.listDocuments({ limit: 100, allFolders: true }), enabled: publicationManagerOpen });

  const appliedRefreshes=useRef(new WeakMap<DocumentView,Promise<void>>());
  const refresh = useCallback((view?: DocumentView):Promise<void> => {
    if(view){const pending=appliedRefreshes.current.get(view);if(pending)return pending;}
    if (view) {
      if(view.contextProduct){client.setQueryData(queryKeys.document(view.contextProduct.document.id),view.contextProduct);updateOpenDocumentSummary(client,view.contextProduct.document);}
      const sharedView=baseDocumentView(view);
      const selectionState=useWorkbenchStore.getState();
      if(view.product&&selectionState.selections.some(s=>s.kind==='kinematic-object'&&(s.ownerDocumentId??s.documentId)===view.document.id))selectionState.setSelections(qualifyMotionSelections(view,selectionState.selections));
      client.setQueryData(queryKeys.document(view.document.id), sharedView);
      updateOpenDocumentSummary(client, sharedView.document);
      setEditSession((current) => current && current.hostDocumentId === documentID ? {
        ...current,
        snapshot: {
          ...current.snapshot,
          ...(view.document.id === current.hostDocumentId ? { hostRevisionId: view.document.versionId } : {}),
          ...(view.contextProduct?.document.id===current.hostDocumentId?{hostRevisionId:view.contextProduct.document.versionId}:{}),
          ...(view.document.id === current.editTarget.documentId ? { targetRevisionId: view.document.versionId } : {}),
        },
      } : current);
    }
    const changedID = view?.document.id ?? activeID;
    const pending=refreshWorkbenchQueries(client,changedID,documentID,Boolean(view));
    if(view)appliedRefreshes.current.set(view,pending);
    return pending;
  }, [activeID, client, documentID]);
  useEffect(() => {
    if (!documentID || isMockMode) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void realtime.subscribe(documentID, (event) => {
      if (event.type === "document.snapshot.v1") {
        const snapshot = event.payload as { view: DocumentView };
        client.setQueryData(queryKeys.document(documentID), snapshot.view);
        updateOpenDocumentSummary(client, snapshot.view.document);
      }
      void Promise.all([
        event.type === "document.snapshot.v1" ? Promise.resolve() : client.invalidateQueries({ queryKey: queryKeys.document(documentID) })
          .then(() => { const fresh = client.getQueryData<DocumentView>(queryKeys.document(documentID));
            if (fresh) updateOpenDocumentSummary(client, fresh.document); }),
        client.invalidateQueries({ queryKey: queryKeys.history(documentID), refetchType: "active" }),
        client.invalidateQueries({ queryKey: queryKeys.documentProperties(documentID), refetchType: "active" }),
        client.invalidateQueries({ queryKey: ["product-update-plan", documentID] }),
        client.invalidateQueries({ queryKey: ["documents"] }),
      ]);
    }).then((dispose) => {
      if (disposed) dispose(); else unsubscribe = dispose;
    }).catch((error: Error) => {
      if (!disposed) operationFeedback(error,"操作");
    });
    return () => { disposed = true; unsubscribe?.(); };
  }, [client, documentID, message]);
  const command = useMutation({
    onMutate:async()=>{await viewport.current?.settleAssemblyInteraction();},
    mutationFn: (operation: (() => Promise<DocumentView>) & {inlineFailure?:boolean}) => operation(),
    onSuccess: (updated) => { const projection=updated.contextProduct??updated;const before=client.getQueryData<DocumentView>(queryKeys.document(projection.document.id));const intent=createdObjectReveal(before,projection);if(intent)requestTreeReveal(documentSessions,documentID,intent);store.setSelection(null); void refresh(updated); }, onError: (error,operation) => {if(!operation.inlineFailure)operationFeedback(error,"命令");}
  });
  // A realtime notification can put the accepted revision in the query cache
  // before the command response arrives. Compare against the editor snapshot.
  const commitAtPosition=(before:DocumentView,invoke:()=>Promise<DocumentView>,insertion?:FeatureInsertionContext,editedSketchId?:string)=>
    command.mutateAsync(async()=>{
      const result=await invoke();
      if(position){
        const next=advanceWorkPosition(position,before,result,insertion,editedSketchId);
        setPosition(current=>current===position?next:current);
      }
      return result;
    });
  // A realtime revision may dismiss the support dialog before its receipt.
  // Keep the command alive until the new sketch can take over the interaction.
  const commitInsertedSketch=async(before:DocumentView,input:Record<string,unknown>,insertion?:FeatureInsertionContext)=>{
    setOpeningInsertedSketch(true);
    try{return await commitAtPosition(before,()=>api.command(before.document.id,input),insertion);}
    finally{setOpeningInsertedSketch(false);}
  };
  const motionMutation=useMutation({mutationFn:(operation:()=>Promise<DocumentView>)=>operation(),onError:(error)=>operationFeedback(error,"机械装置")});
  const moveCommand = useMutation({mutationFn:(operation:()=>Promise<DocumentView>)=>operation(),
    onSuccess:(updated)=>{void refresh(updated);},onError:()=>{void refresh();}});
  const view = document.data;
  const productUpdateFailure=productUpdateFailureSnapshot?.documentId===view?.document.id&&productUpdateFailureSnapshot?.revisionId===view?.document.versionId?productUpdateFailureSnapshot?.diagnostic:undefined;
  const motionJobs=useQuery({...jobsQueryOptions(),enabled:Boolean(view?.product),select:useCallback((jobs: Awaited<ReturnType<typeof api.listJobs>>)=>jobs.filter(job=>job.type==='MOTION_STUDY'&&job.documentId===documentID),[documentID])});

  useEffect(()=>{
    if(staticInterferenceOpen||spatialEditor)return;
    const id=store.selection?.kind==='spatial-analysis'&&store.selection.documentId===view?.document.id?store.selection.entityId??store.selection.id:undefined;
    const definition=view?.product?.spatialAnalyses?.find(a=>a.id===id);
    viewport.current?.showSpatialAnalysis();
    if(!view||definition?.status!=='CURRENT'||motionOpen||motionDisplay||motionPosePreview||replacementPreview||command.isPending||activeInstancePath)return;
    const controller=new AbortController();
    void api.getSpatialResult(view.document.id,view.document.versionId,definition.id,controller.signal).then(async result=>{
      if(controller.signal.aborted)return;
      viewport.current?.showSpatialAnalysis(result);
      if(definition.kind!=='CLASH')return;
      const pair=result.check.pairs[interferenceDisplayIndex(result.check)];
      if(!pair?.complete||pair.detailStatus==='COMPLETE')return;
      const request={revisionId:view.document.versionId,scope:definition.scope,selected:definition.scope==='ALL'?undefined:definition.selected,secondSelection:definition.scope==='BETWEEN'?definition.secondSelection:undefined,clearanceMm:definition.clearanceMm,thresholdOnly:false,detailPair:[pair.firstId,pair.secondId]};
      const detail=await api.analyzeStaticInterference(view.document.id,request,controller.signal);
      if(!controller.signal.aborted)viewport.current?.showSpatialAnalysis({...result,check:withInterferenceDetail(view,request,result.check,detail,pair)});
    }).catch(error=>{if(!controller.signal.aborted)operationFeedback(error,'空间分析')});
    return()=>{controller.abort();viewport.current?.showSpatialAnalysis()};
  },[store.selection?.kind,store.selection?.id,view?.document.id,view?.document.versionId,staticInterferenceOpen,spatialEditor,motionOpen,motionDisplay,motionPosePreview,replacementPreview,command.isPending,activeInstancePath]);
  const featureOccurrenceContext = activeInstancePath ? {
    instancePath: view?.contextVariants?.find(v=>v.owningInstancePath.canonical===activeInstancePath)?.owningInstancePath??editSession?.editTarget.instancePath, rootDocumentId: documentID,
    contextVariantKey: view?.contextVariants?.find(v => v.owningInstancePath.canonical === activeInstancePath)?.variantKey,
  } : undefined;
  useEffect(() => {
    if (!view || editSession?.hostDocumentId === view.document.id) return;
    if (document.isFetching && documentSessions.read(documentID, documentEditingState)) return;
    const generation = activationGate.current.begin();
    void restoreDocumentEditingState(view, documentSessions.read(documentID, documentEditingState), generation,
      api.getProductDesignSession, id => client.fetchQuery({ queryKey: queryKeys.document(id), queryFn: () => api.getDocument(id), staleTime: 0 }))
      .then(prepared => {
        if (!activationGate.current.isCurrent(generation)) return;
        client.setQueryData(queryKeys.document(prepared.targetView.document.id), prepared.targetView);
        activationGate.current.commit(generation, prepared.session, setEditSession);
        if (prepared.sketchId) {
          const feature = prepared.targetView.part?.features.find(feature => feature.id === prepared.sketchId);
          const plane = feature && featureSketchPlane(prepared.targetView, feature);
          if (plane) {
            const occurrence = view.resolvedInstances?.find(instance => instance.occurrencePath === prepared.session.editTarget.instancePath?.canonical);
            newSketchSession.current = prepared.newSketchSession;
            store.beginSketch(prepared.sketchId, occurrenceSketchPlane(plane, occurrence?.translation, occurrence?.rotation));
          }
        }
      }).catch(error => {
        if (!activationGate.current.isCurrent(generation)) return;
        activationGate.current.commit(generation, rootEditSession(view, generation), setEditSession);
        message.info("原编辑目标暂不可用，已返回装配。");
      });
    return () => { if (activationGate.current.isCurrent(generation)) activationGate.current.invalidate(); };
  }, [documentID, documentSessions, client, editSession?.hostDocumentId, view, document.isFetching]);
  const baseEditingView = activeID === documentID ? view : activeDocument.data;
  const activeVariant=view?.contextVariants?.find(v=>v.owningInstancePath.canonical===activeInstancePath);
  const editingView=baseEditingView&&view&&activeInstancePath&&activeVariant?acceptedContextView(baseEditingView,view,activeInstancePath):baseEditingView;
  const priorMemberships=useRef<{scope:string;values:NonNullable<import("../../types").SketchProfileAnalysis["memberships"]>}|undefined>(undefined);
  useEffect(()=>{
    const id=store.activeSketchID;
    if(!editingView||!id){priorMemberships.current=undefined;return}
    const scope=JSON.stringify([documentID,activeID,activeInstancePath,id]);
    const values=editingView.sketchAnalyses?.[id]?.memberships??[];
    const previous=priorMemberships.current;
    priorMemberships.current={scope,values};
    if(previous?.scope!==scope)return;
    for(const group of values){
      const old=previous.values.find(g=>g.featureId===group.featureId);
      if(!old)continue;
      const title=group.name+" · "+group.role;
      if(group.diagnostic){
        if(group.diagnostic!==old.diagnostic)message.warning(title+" 无法更新，请在草图分析中检查来源或重选");
        continue;
      }
    }
  },[editingView,store.activeSketchID,documentID,activeID,activeInstancePath]);
  const sketchCreationContext=JSON.stringify([documentID,activeID,activeInstancePath]);
  sketchCreationScope.current.activate("create-sketch",sketchCreationContext);
  // Even the last sketch can have a different input artifact from the
  // displayed Body (for example after adding its datum). Bind a pick only
  // against the same upstream stage that validates external geometry.
  const sketchIndex=editingView?.part?.features.findIndex(f=>f.id===store.activeSketchID)??-1;
  const historicalSketchId=editingView?.part&&sketchIndex>=0&&
    (!activeInstancePath||editSession?.editTarget.instancePath?.segments.length===1)&&
    (sketchIndex<editingView.part.features.length-1||store.activeToolID==="sketch.project")
    ?store.activeSketchID:undefined;
  const historicalScopeKey=editingView?viewContextKey(editingView):"";
  useEffect(()=>{
    setSketchStage(undefined);
    if(!historicalSketchId||!editingView?.part||activeInstancePath&&!contextScopeForView(editingView))return;
    const controller=new AbortController();let alive=true;
    const owner=editingView.document;
    void Promise.allSettled(editingView.part.bodies.map(body=>api.getFeatureInput(owner.id,commandForView(editingView,{versionId:owner.versionId,featureId:historicalSketchId,bodyId:body.id}),controller.signal))).then(results=>{
      if(!alive)return;
      const inputs:Artifact[]=[];
      for(const r of results){if(r.status==="fulfilled")inputs.push(...(r.value.artifacts??[]));else operationFeedback(r.reason,"读取草图上游");}
      setSketchStage({sketchId:historicalSketchId,scopeKey:historicalScopeKey,inputs});
    });
    return()=>{alive=false;controller.abort()};
  },[historicalScopeKey,historicalSketchId,activeInstancePath]);
  useEffect(()=>{
    if(sketchInsertion&&(sketchInsertion.versionId!==editingView?.document.versionId||JSON.stringify(sketchInsertion.context)!==JSON.stringify(editingView&&contextScopeForView(editingView)))){setSketchInsertion(undefined);setFeatureInputs(undefined);setFeatureSelection(undefined);setDatumPreview(undefined);}
    if(solidEditor?.insertion&&(solidEditor.insertion.versionId!==editingView?.document.versionId||JSON.stringify(solidEditor.insertion.context)!==JSON.stringify(editingView&&contextScopeForView(editingView))))setSolidEditor(undefined);setGeometryEditor(undefined);
  },[historicalScopeKey,sketchInsertion,solidEditor?.insertion]);
  useEffect(()=>setContextEditScope(activeVariant?.part&&editingView&&view?{documentId:editingView.document.id,rootProductDocumentId:view.document.id,rootProductRevisionId:view.document.versionId,contextVariantId:activeVariant.variantKey,instancePath:activeVariant.owningInstancePath}:undefined),[editingView?.document.id,view?.document.versionId,activeVariant?.variantKey,activeInstancePath]);
  useEffect(()=>{setMotionDisplay(undefined);if(motionOpen&&(activeInstancePath||store.activeSketchID))setMotionOpen(false)},[view?.document.id,view?.document.versionId,activeInstancePath,store.activeSketchID,motionOpen]);
  useEffect(() => {
    setSolidEditor(undefined);setGeometryEditor(undefined);
    setRepairComparison(undefined);
    setBooleanDialog(undefined);
    setSketchInsertion(undefined);
    setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined); setDatumPreview(undefined);setSupportSketch(undefined);setOffsetEditor(undefined);
    historyGeneration.current++;setHistoryResult(undefined);setFeatureInputs(undefined);setFeatureSelection(undefined);
  }, [editingView?.document.id,editingView?.document.versionId,activeInstancePath]);
  useEffect(()=>{setSolidSketchWorkflow(undefined);setCreatingSolidSketch(false);},[editingView?.document.id,view?.document.id,activeInstancePath]);
  useEffect(()=>{if(solidEditor||booleanDialog||datumEditor||store.activeSketchID){historyGeneration.current++;setHistoryResult(undefined);setFeatureInputs(undefined);}},[solidEditor,booleanDialog,datumEditor,store.activeSketchID]);
  const engineeringEvidence=useAssemblyEngineering(editingView?.document.id,editingView?.document.versionId,conflictOpen&&Boolean(editingView?.product));

  latestHostVersion.current=view?.document.versionId;
  useEffect(()=>{
    conflictGate.current.invalidate();conflictAbort.current?.abort();setConflictPending(false);setConflictContextCurrent(false);
    return ()=>{conflictGate.current.invalidate();conflictAbort.current?.abort();};
  },[editingView?.document.id,editingView?.document.versionId,documentID,view?.document.versionId,activeInstancePath]);
  useEffect(()=>{
    if(!editingAssemblyConstraint || !editingView)return;
    const authoritative=editingView.product?.constraints?.find(c=>c.id===editingAssemblyConstraint.id);
    if(!authoritative || authoritative.suppressed!==editingAssemblyConstraint.suppressed) {
      assemblyDialogLifecycle.current.invalidate();
      assemblyPreviewSequence.current++;assemblyPreviewAbort.current?.abort();assemblyPreviewID.current=undefined;
      assemblyCandidate.current.invalidate();assemblyPreviewActor.current?.send({type:"RESET"});
      viewport.current?.clearCommandPreview();setEditingAssemblyConstraint(undefined);
    }
  },[editingView,editingAssemblyConstraint]);
  const [replacingGroupMember,setReplacingGroupMember] = useState<string>();
  const [groupPicking,setGroupPicking]=useState(true);
  const assemblyGroupMembers = Form.useWatch("groupMembers",assemblyConstraintForm) as string[]|undefined;
  useEffect(()=>{if(replacingGroupMember&&!assemblyGroupMembers?.includes(replacingGroupMember))setReplacingGroupMember(undefined);},[assemblyGroupMembers,replacingGroupMember]);
  const assemblyContactKind = Form.useWatch("contactKind",assemblyConstraintForm) as string|undefined;
  const editingGroup = editingAssemblyConstraint?.kind==="FIX_TOGETHER" || pendingAssemblyConstraint?.kind==="fix_together";
  useEffect(()=>{setGroupPicking(true);},[editingGroup]);
  const [removedAssemblySupports,setRemovedAssemblySupports]=useState<ReadonlySet<number>>(()=>new Set());
  useEffect(()=>{setRemovedAssemblySupports(new Set());},[editingAssemblyConstraint?.id,pendingAssemblyConstraint?.kind]);
  const removeAssemblySupport=(index:0|1)=>{invalidateAssemblyDefinition();setRemovedAssemblySupports(old=>new Set(old).add(index));setReplacingAssemblyReference(undefined);store.setSelection(null);};
  const [publicationChoice,setPublicationChoice]=useState<AssemblyPublicationChoice>();
  useEffect(()=>{setPublicationChoice(undefined)},[view?.document.id,view?.document.versionId]);
  const selectPublishedSupport=(ref:AssemblyGeometryRef)=>{if(!view)return;const s=assemblyPublicationSelection(view,ref,activeInstancePath??'');if(s){store.setSelections([s]);requestTreeReveal(documentSessions,documentID,{documentId:s.documentId!,entityId:s.publicationId!,occurrence:s.instancePath?.canonical,kind:s.productPublication?'PRODUCT_PUBLICATION':'PUBLICATION',reason:'LOCATE'});}};
  const hoverPublishedSupport=(ref:AssemblyGeometryRef|undefined)=>{store.setPreselection(ref&&view?assemblyPublicationSelection(view,ref,activeInstancePath??'')??null:null)};
  const assemblyReferences = removedAssemblySupports.size?[]:editingAssemblyConstraint ? [editingAssemblyConstraint.first,editingAssemblyConstraint.second].filter((r):r is AssemblyGeometryRef=>!!r&&!!r.instanceId) : pendingAssemblyConstraint?.references ?? [];
  const assemblyInspectionReferences = [...assemblyReferences.map(reference=>({...reference,derivedRole:undefined})),...assemblyReferences];
  const assemblySupportQuery = useQuery({queryKey:["assembly-support-inspection",editingView?.document.id,editingView?.document.versionId,assemblyInspectionReferences],
    queryFn:({signal})=>api.inspectAssemblySupports(editingView!.document.id,assemblyInspectionReferences,signal),enabled:!!editingView&&!editingGroup&&assemblyReferences.length>0,retry:false});
  const assemblyCapabilityQuery = useQuery({queryKey:["assembly-capabilities"],queryFn:()=>api.assemblyCapabilities(),enabled:!!editingAssemblyConstraint||!!pendingAssemblyConstraint,staleTime:Infinity,retry:false});
  const assemblyInspection = assemblySupportQuery.data?.versionId===editingView?.document.versionId ? assemblySupportQuery.data : undefined;
  const assemblyExactTypes = useMemo(()=>assemblyInspection?.supports.slice(assemblyReferences.length).map(s=>s.exactType??""),[assemblyInspection,assemblyReferences.length]);
  const assemblySourceTypes = useMemo(()=>assemblyInspection?.supports.slice(0,assemblyReferences.length).map(s=>s.exactType??""),[assemblyInspection,assemblyReferences.length]);
  const assemblyTargetSupports = assemblyInspection?.supports.slice(assemblyReferences.length);
  const resolvedAssemblyReferences = assemblyInspection?.supports.slice(assemblyReferences.length).map(s=>s.reference)??assemblyReferences;
  const contactCapabilities = matchingAssemblyCapabilities(assemblyCapabilityQuery.data?.capabilities,"Contact",assemblyExactTypes);
  const editingContact = editingAssemblyConstraint?.kind==="CONTACT"||pendingAssemblyConstraint?.kind==="contact";
  const publicKind = editingAssemblyConstraint?.kind ?? pendingAssemblyConstraint?.kind.toUpperCase();
  const publicFamily = publicKind === "DISTANCE" ? "Offset" : publicKind === "ANGLE" ? "Angle" : publicKind === "FIX" ? "Fix" : publicKind === "CONTACT" ? "Contact" : "Coincidence";
  const applicableCapabilities = matchingAssemblyCapabilities(assemblyCapabilityQuery.data?.capabilities,publicFamily,assemblyExactTypes);
  const angleRelation = editingAssemblyConstraint?.angleRelation ?? pendingAssemblyConstraint?.angleRelation ?? "FREE";
  const angleAxis = editingAssemblyConstraint?.angleAxis ?? pendingAssemblyConstraint?.angleAxis;
  const angleAxisQuery = useQuery({queryKey:["assembly-angle-axis-inspection",editingView?.document.id,editingView?.document.versionId,angleAxis],
    queryFn:({signal})=>api.inspectAssemblySupports(editingView!.document.id,[{...angleAxis!,derivedRole:undefined},angleAxis!],signal),
    enabled:!!editingView&&publicKind==="ANGLE"&&angleRelation==="DIRECTED"&&!!angleAxis,retry:false});
  const axisInspection = angleAxisQuery.data?.versionId===editingView?.document.versionId?angleAxisQuery.data:undefined;
  const resolvedAngleAxis = axisInspection?.supports[1]?.reference ?? angleAxis;
  const axisExactType = axisInspection?.supports[1]?.exactType;
  const axisReady = publicKind!=="ANGLE"||angleRelation!=="DIRECTED"||assemblyTargetSupportsEligible(axisInspection?.supports.slice(1))&&
    matchingAssemblyCapabilities(assemblyCapabilityQuery.data?.capabilities,"Angle",[axisExactType??"",axisExactType??""]).length>0;
  const assemblySupportsReady = editingGroup ? assemblyConstraintReferences({id:'draft',kind:'FIX_TOGETHER',first:{kind:'BODY',instanceId:''},evaluationStatus:'NOT_UPDATED',groupMembers:(assemblyGroupMembers??[]).map(token=>{const [kind,id]=token.split(':');return kind==='group'?{groupId:id}:{instanceId:id}})},editingView?.product?.constraints??[]).length>=2&&
    matchingAssemblyCapabilities(assemblyCapabilityQuery.data?.capabilities,"FixTogether",["BODY"]).some(capability=>capability.subtype==="multi-member") : !removedAssemblySupports.size&&!!assemblyExactTypes?.length&&assemblyTargetSupportsEligible(assemblyTargetSupports)&&
    applicableCapabilities.length>0&&(!editingContact||contactRelationOptions(contactCapabilities).includes(assemblyContactKind??""))&&
    (publicKind!=="ANGLE"||applicableCapabilities.some(capability=>capability.subtype===angleRelation))&&axisReady;
  useEffect(()=>{
    if(pendingAssemblyConstraint?.kind==="distance"&&assemblyExactTypes?.length){
      assemblyConstraintForm.setFieldValue("distanceRelation",offsetInitialFields(undefined,[],assemblyExactTypes).distanceRelation);
    }
  },[assemblyExactTypes,pendingAssemblyConstraint?.kind,assemblyConstraintForm]);
  useEffect(()=>{
    if(pendingAssemblyConstraint?.kind==="contact"&&!assemblyContactKind){
      const first=contactRelationOptions(contactCapabilities)[0];if(first)assemblyConstraintForm.setFieldValue("contactKind",first);
    }
  },[assemblyExactTypes,pendingAssemblyConstraint?.kind,assemblyContactKind,assemblyConstraintForm,assemblyCapabilityQuery.data]);
  const assemblyInitialQuantity=useRef(false);
  const assemblyTextEditing=useRef(false);
  if(!editingAssemblyConstraint&&!pendingAssemblyConstraint)assemblyTextEditing.current=false;
  const invalidateAssemblyDefinition = (preview=true) => {
    assemblyTextEditing.current=!preview;
    if(!preview)assemblyInitialQuantity.current=false;
    assemblyDialogLifecycle.current.invalidate();
    assemblyCandidate.current.invalidate();
    assemblyPreviewSequence.current+=1;assemblyPreviewAbort.current?.abort();assemblyPreviewID.current=undefined;
    // Invalidating a candidate does not invalidate the last displayed pose.
    // The next result redirects from that frame; explicit cancel restores the baseline.
    setAssemblyPreviewEvaluation(undefined);setAssemblyDefinitionDirty(true);
    assemblyPreviewActor.current?.send({type:"CHANGE"});if(preview)setAssemblyPreviewCommit(value=>value+1);
  };
  useEffect(()=>{
    if(!editingGroup||!editingView||!groupPicking)return;
    const owner=activeInstancePath??'';
    const members=(assemblyGroupMembers??[]).map(token=>{const [kind,id]=token.split(':');return kind==='group'?{groupId:id}:{instanceId:id}});
    const session:FeatureSelectionSession={role:'instance',documentId:editingView.document.id,versionId:editingView.document.versionId,
      project:item=>{const member=assemblyGroupMember(editingView,item,owner,editingAssemblyConstraint?.id);return member?groupMemberSelection(editingView,member,owner):null},
      accept:item=>Boolean(assemblyGroupMember(editingView,item,owner,editingAssemblyConstraint?.id)),
      selections:members.flatMap(member=>{const selection=groupMemberSelection(editingView,member,owner);return selection?[selection]:[]}),
      onPick:item=>{const member=assemblyGroupMember(editingView,item,owner,editingAssemblyConstraint?.id);if(!member)return;const token=groupMemberToken(member),current:string[]=assemblyConstraintForm.getFieldValue('groupMembers')??[];assemblyConstraintForm.setFieldValue('groupMembers',replacingGroupMember?[...new Set(current.map(value=>value===replacingGroupMember?token:value))]:current.includes(token)?current.filter(value=>value!==token):[...current,token]);if(replacingGroupMember)setGroupPicking(false);setReplacingGroupMember(undefined);invalidateAssemblyDefinition()}
    };
    setFeatureSelection(session);return()=>setFeatureSelection(current=>current===session?undefined:current);
  },[editingGroup,editingView,editingAssemblyConstraint?.id,activeInstancePath,assemblyGroupMembers,assemblyConstraintForm,replacingGroupMember,groupPicking]);
  const locateAssemblyMember=(member:AssemblyGroupMember)=>{
    if(!editingView)return;
    const selection=groupMemberSelection(editingView,member,activeInstancePath??'');
    if(selection)store.setSelection(selection);
    const group=editingView.product?.constraints?.find(c=>c.id===member.groupId);
    const reference=member.instanceId?{kind:'BODY' as const,instanceId:member.instanceId}:group?assemblyConstraintReferences(group,editingView.product?.constraints??[])[0]:undefined;
    if(reference)viewport.current?.focusAssemblyReference(reference,activeInstancePath??'');
  };
  const deriveAssemblyReference = (index:0|1,role:string) => {
    const reference=assemblyReferences[index];if(!reference)return;
    const next={...reference,derivedRole:role||undefined};invalidateAssemblyDefinition();
    if(editingAssemblyConstraint)setEditingAssemblyConstraint({...editingAssemblyConstraint,...(index===0?{first:next}:{second:next})});
    else if(pendingAssemblyConstraint)setPendingAssemblyConstraint({...pendingAssemblyConstraint,references:pendingAssemblyConstraint.references.map((r,i)=>i===index?next:r)});
  };
  const deriveAngleAxis = (role:string) => {
    if(!angleAxis)return;invalidateAssemblyDefinition();const next={...angleAxis,derivedRole:role||undefined};
    if(editingAssemblyConstraint)setEditingAssemblyConstraint({...editingAssemblyConstraint,angleAxis:next});
    else if(pendingAssemblyConstraint)setPendingAssemblyConstraint({...pendingAssemblyConstraint,angleAxis:next});
  };
  const workingBodyID = editingView?.part?.bodies.some((body) => body.id === editSession?.workingBodyId)
    ? editSession?.workingBodyId : editingView?.part?.activeBodyId;
  const workingGeometricalSetID=workingGeometricalSet(editSession,editingView?.part);
  useEffect(() => {
    if (!view || !editSession || editSession.hostDocumentId !== view.document.id ||
        editSession.snapshot.hostRevisionId === view.document.versionId) return;
    if (!editSession.editTarget.instancePath?.canonical) {
      setEditSession((current) => current?.hostDocumentId === view.document.id && !current.editTarget.instancePath?.canonical
        ? { ...current, snapshot: { ...current.snapshot, hostRevisionId: view.document.versionId,
          targetRevisionId: view.document.versionId } } : current);
      return;
    }
    const target = editSession.editTarget;
    const generation = activationGate.current.begin();
    void prepareOccurrenceEditSession({ host: view,
      node: { kind: target.documentType, documentId: target.documentId, documentType: target.documentType,
        instancePath: target.instancePath }, activationGeneration: generation,
      getDesignSession: api.getProductDesignSession,
      getDocument: (id) => client.fetchQuery({ queryKey: queryKeys.document(id), queryFn: () => api.getDocument(id) }),
    }).then((prepared) => {
      if (!activationGate.current.isCurrent(generation)) return;
      client.setQueryData(queryKeys.document(prepared.targetView.document.id), prepared.targetView);
      setEditSession((current) => current && current.editTarget.documentId === target.documentId &&
        current.editTarget.instancePath?.canonical === target.instancePath?.canonical
        ? { ...prepared.session, workingBodyId: current.workingBodyId } : current);
    }).catch((error) => {
      if (activationGate.current.isCurrent(generation)) setProductUpdateFailure(
        {documentId:view.document.id,revisionId:view.document.versionId,diagnostic:`编辑上下文快照无法同步：${error instanceof Error ? error.message : String(error)}`});
    });
  // Re-resolve only when the host snapshot changes; target changes have their own activation flow.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, documentID, view?.document.versionId]);
  const selectedNamingIssue = selectionNamingIssue(store.selection, editingView, view);
  const repairableImport = editingView?.part?.features.find((feature) => feature.type === "IMPORT_BODY" && !feature.importDefinitionId);
  const activeNamingIssue = Object.values(editingView?.artifacts??{}).find(a=>a.topology.faces>0 && a.naming && !a.naming.canBind)?.naming;
  const discardNewSketch = () => {
    const session = newSketchSession.current;
    if (!session) return;
    newSketchSession.current = undefined;
    const latest = client.getQueryData<DocumentView>(queryKeys.document(session.documentId));
    if (!canDiscardNewSketch(session, latest)) return;
    // Explicit exit or target activation discards an unedited new sketch. Tab
    // switches suspend it in the document session instead of deleting it.
    void api.deleteNodes(session.documentId, [{ targetKind: "FEATURE", targetId: session.sketchId }])
      .then((updated) => refresh(updated))
      .catch((error: Error) => operationFeedback(error,"操作"));
  };
  const discardNewSketchOnUnmount = useRef(discardNewSketch);
  discardNewSketchOnUnmount.current = discardNewSketch;
  useEffect(() => () => discardNewSketchOnUnmount.current(), []);
  useEffect(() => {
    const session = newSketchSession.current;
    if (session && (store.activeSketchID !== session.sketchId || activeID !== session.documentId)) discardNewSketch();
  }, [store.activeSketchID, activeID, client, refresh, message]);
  const activeResolvedInstance = activeInstancePath
    ? view?.resolvedInstances?.find((instance) => instance.instancePath?.canonical === activeInstancePath) : undefined;
  const productUpdatePlan = useQuery({ queryKey: ["product-update-plan", documentID, view?.document.versionId],
    queryFn: () => api.getProductUpdatePlan(documentID), enabled: Boolean(view?.document.type === "PRODUCT") });
  latestDocumentVersion.current = editingView?.document.versionId;
  const followedIDs = useMemo(() => [...new Set([
    ...followedDocumentIDs(view), ...(view?.referenceUpdates ?? []).map((item) => item.sourceDocumentId),
    ...(activeID !== documentID ? [activeID] : []),
  ])].filter((id) => id !== documentID), [activeID, documentID, view?.followedDocumentIds, view?.product?.instances, view?.referenceUpdates]);
  useEffect(() => {
    if (isMockMode || !view || followedIDs.length === 0) return;
    let disposed = false; const unsubscribers: Array<() => void> = [];
    for (const dependencyID of followedIDs) void realtime.subscribe(dependencyID, (event) => {
      if (event.type === "document.snapshot.v1") {
        const snapshot = event.payload as { view: DocumentView };
        const previous=client.getQueryData<DocumentView>(queryKeys.document(dependencyID));
        client.setQueryData(queryKeys.document(dependencyID), snapshot.view);
        updateOpenDocumentSummary(client, snapshot.view.document);
        if(previous?.document.versionId!==snapshot.view.document.versionId){
          void client.invalidateQueries({queryKey:queryKeys.document(documentID)});
          void client.invalidateQueries({queryKey:["product-update-plan",documentID]});
        }
        return;
      }
      // A fresh root projection will drive the serialized leaf-to-root auto-update effect.
      void client.invalidateQueries({ queryKey: queryKeys.document(dependencyID) }).then(() => {
        const fresh = client.getQueryData<DocumentView>(queryKeys.document(dependencyID));
        if (fresh) updateOpenDocumentSummary(client, fresh.document);
      });
      void client.invalidateQueries({ queryKey: queryKeys.document(documentID) });
      void client.invalidateQueries({ queryKey: queryKeys.documentProperties(documentID), refetchType: "active" });
      void client.invalidateQueries({ queryKey: ["product-update-plan", documentID] });
    }).then((unsubscribe) => { if (disposed) unsubscribe(); else unsubscribers.push(unsubscribe); })
      .catch((error: Error) => { if (!disposed) operationFeedback(error,"操作"); });
    return () => { disposed = true; unsubscribers.forEach((unsubscribe) => unsubscribe()); };
  }, [client, documentID, followedIDs.join("|"), message, view]);
  const createDrawing=useCreateDrawing(view?.document);
  const drawingBranch=useDrawingBranch(view?.document);
  const [mountedDrawingKey, setMountedDrawingKey] = useState<string>();
  useEffect(() => {
    if (store.selections.length) setMountedDrawingKey(undefined);
  }, [store.selections]);
  const treeNodes = useMemo(() => {
    const displayView=motionDisplay?.view??view;
    const resolver = visibilityResolverForView(displayView, !motionDisplay&&editingView ? { view: editingView, occurrencePath: activeInstancePath,
      liveDefinitionProjection: Boolean(editSession && ["OWNER", "EDITOR"].includes(editingView.document.permission ?? "")) } : undefined);
    const decorate = (node: SpecificationTreeNode): SpecificationTreeNode => {
      const visibilityKey = node.selection ? selectionKey(node.selection) : node.key;
      const kind = node.kind === "SKETCH_INPUT_REFERENCE" ? "SKETCH" : node.kind;
      const semantic = (DISPLAY_KINDS as readonly string[]).includes(kind ?? "") && node.selection?.entityRef
        ? resolver.resolve({documentId: node.selection.entityRef.documentId,
          occurrencePath: node.instancePath?.canonical ?? "", kind: kind as DisplayKind,
          axis:node.axis, entityId: node.selection.entityRef.entityId, ownerEntityId: node.ownerEntityId, bodyId: node.bodyId},
          store.activeSketchID ? {id:store.activeSketchID, occurrencePath:activeInstancePath ?? ""} : undefined)
        : undefined;
      const ownVisible = semantic?.effectiveVisible ?? treeVisibilityOverride(visibilityKey, treeVisibilityOverrides) ?? node.localVisible ?? true;
      const actionOwner = node.kind === "INSTANCE" ? node.ownerDocumentId : node.documentId;
      const ownerEditable = node.kind==="MOTION_RESULT"?Boolean(!motionDisplay&&!motionCommandActive&&node.documentId===view?.document.id):Boolean(!motionDisplay && (!motionOpen||!motionCommandActive) && (!motionOpen||kinematicKinds.includes(node.kind??"")||node.kind==="JOINT_EXPANSION"||node.kind==="ASSEMBLY_GROUP_MEMBER_REFERENCE"&&Boolean(node.selection?.mechanismId)) && editingView && actionOwner === editingView.document.id &&
        ["OWNER", "EDITOR"].includes(editingView.document.permission ?? ""));
      return { ...node, hidden: !ownVisible, definitionVisible: semantic?.definitionVisible ?? node.definitionVisible, localVisible: semantic?.localVisible ?? node.localVisible,
        capabilities: ownerEditable ? node.capabilities : node.capabilities?.filter((capability) => capability !== "EDIT" && capability !== "DELETE" && capability !== "SUPPRESS" && capability !== "RENAME"),
        visibilityMode: semantic?.mode ?? node.visibilityMode,
        hiddenByAncestor: Boolean(semantic?.blockedBy && (semantic.blockedBy.kind !== kind || semantic.blockedBy.entityId !== node.entityId)),
        visibilityBlocker: semantic?.blockedBy ? `${semantic.blockedBy.kind} · ${semantic.blockedBy.entityId}` : undefined,
        children: node.children?.map(decorate) };
    };
    if (!displayView) return [];
    const roots=withMotionResults(treeData(displayView,motionDisplay?undefined:editingView),displayView,motionJobs.data??[],motionDraft).map(decorate);
    if (drawingBranch && roots.length===1) roots[0].children=[...(roots[0].children??[]),drawingBranch];
    return roots;
  }, [drawingBranch,view, motionDraft, motionJobs.data, motionDisplay, motionOpen, motionCommandActive, editingView, editSession, store.activeSketchID, activeInstancePath, treeVisibilityOverrides]);
  const paneNode = useMemo(() => {
    if (!partition || partition.path.rootDocumentId !== documentID) return;
    function find(nodes: SpecificationTreeNode[]): SpecificationTreeNode | undefined {
      for (const node of nodes) {
        if (
          node.documentId === partition!.documentId &&
          node.instancePath &&
          ["INSTANCE", "PART", "PRODUCT"].includes(node.kind ?? "") &&
          matchesPath(partition!.path, node.instancePath)
        )
          return node;
        const child = node.children && find(node.children);
        if (child) return child;
      }
    }
    return find(treeNodes);
  }, [treeNodes, partition, documentID]);
  useEffect(() => {
    if (partition && view?.document.id === documentID && !motionDisplay && treeNodes.length && !paneNode)
      changePartition();
  }, [partition, view, treeNodes, paneNode, motionDisplay, documentID]);
  useEffect(()=>{
    normalViewRequest.current+=1;
    return ()=>{normalViewRequest.current+=1;};
  },[store.selection,store.sketchPlane,store.activeSketchID,view?.document.versionId,documentID]);
  const normalToSelection = async (signal?:AbortSignal) => {
    const generation = ++normalViewRequest.current;
    if(store.sketchPlane){viewport.current?.normalToSketch();return;}
    const selection = store.selection;
    if (!selection || !view) return;
    try {
      const plane = selection.kind === "plane"
        ? selection.datumPlane ?? view.datumPlanes?.find(value=>value.id===(selection.entityId ?? selection.id))
        : selection.kind === "face" && selection.geometryKey
          ? exactNormalViewPlane(await api.getTopologyProperties(selection.documentId ?? view.document.id,
              selection.geometryKey,"FACE",selection.topologyId,selection.versionId)) : undefined;
      if (signal?.aborted||generation!==normalViewRequest.current) return;
      if (!plane && selection.kind !== "plane") { message.info("请选择基准平面或实体的平面面；曲面没有唯一法线视图。"); return; }
      if (!viewport.current?.normalToPlane(selection,plane)) message.info("所选平面当前不可用，请重新选择。");
    } catch (error) {
      if (!signal?.aborted&&generation===normalViewRequest.current) operationFeedback(error,"操作");
    }
  };
  const canEdit = (!activeVariant||activeVariant.status==="READY"&&activeVariant.baseRevisionId===baseEditingView?.document.versionId) && !motionOpen && !motionDisplay && Boolean(editSession) && (editingView?.document.permission === "OWNER" || editingView?.document.permission === "EDITOR");

  const liveMotionOwner=motionPanel.current?.motionSession();
  const liveMotionCanPause=Boolean(liveMotionOwner?.active&&liveMotionOwner.checkpoint?.qualified&&liveMotionOwner.identity?.baseRevisionId===view?.document.versionId);
  const canEditRoot = (!motionDisplay||liveMotionCanPause) && (view?.document.permission === "OWNER" || view?.document.permission === "EDITOR");
  useEffect(()=>{
    const session=new AnnotationLayoutSession(documentID,annotationLayoutAPI,layouts=>setMeasurementLayouts({documentId:documentID,layouts,save:canEditRoot?session.set:undefined}),retry=>{message.warning({content:<span>标注位置尚未保存。<Button type="link" size="small" onClick={retry}>重试</Button></span>,duration:0})});
    void session.load();return ()=>session.dispose();
  },[documentID,message,canEditRoot]);
  const canCreateHistorical=canEdit&&(!activeInstancePath?view?.document.type==="PART":canEditRoot&&!!editingView&&!!contextScopeForView(editingView));
  const allowWorkPosition=canCreateHistorical&&!activeInstancePath&&editingView?.document.id===documentID;
  const work=useMemo(()=>{
    if(!position||!allowWorkPosition||!editingView?.part||position.documentId!==documentID||position.versionId!==editingView.document.versionId)return;
    const {features,bodies}=editingView.part;
    const index=features.findIndex(feature=>feature.id===position.afterFeatureId&&feature.bodyId===position.bodyId);
    const anchor=features[index];
    if(!anchor||anchor.suppressed||anchor.evaluationStatus)return;
    const find=(nodes:SpecificationTreeNode[]):SpecificationTreeNode|undefined=>{
      for(const node of nodes){
        if(node.entityId===anchor.id&&node.documentId===documentID&&node.presentationRole!=="INPUT_REFERENCE"&&node.capabilities?.includes("INSERT_AFTER"))return node;
        const child=node.children&&find(node.children);if(child)return child;
      }
    };
    const node=find(treeNodes);
    if(!node)return;
    const sources=new Set(booleanInputStages(features.slice(0,index+1)).map(f=>f.bodyId));
    return {node,anchor,bodyName:bodies.find(b=>b.id===position.bodyId)?.name,
      later:new Set(features.slice(index+1).map(f=>f.id)),afterFeatureId:anchor.id,
      bodies:bodies.filter(body=>sources.has(body.id)||body.id===position.bodyId)};
  },[position,allowWorkPosition,editingView,documentID,treeNodes]);
  useEffect(()=>{
    if(position&&!work&&!command.isPending)setPosition(current=>current===position?undefined:current);
  },[work,position,command.isPending]);
  const workStage=useQuery({
    queryKey:["part-work-position",position??null],enabled:!!work&&!store.activeSketchID,
    staleTime:Infinity,retry:false,
    queryFn:async({signal})=>{
      if(!work||!position)throw new Error("工作位置已变化");
      const {versionId,bodyId,afterFeatureId}=position;
      const inputs=await Promise.all(work.bodies.map(b=>api.getFeatureInput(position.documentId,
        {versionId,afterFeatureId,bodyId,referenceBodyId:b.id===bodyId?undefined:b.id},signal)));
      return inputs.map(input=>input.artifact);
    }
  });
  const canDeleteMotionResult=!motionDisplay&&!motionCommandActive&&store.selections.length>0&&store.selections.every(s=>s.kind==="kinematic-object"&&s.entityKind==="MOTION_RESULT"&&motionJobs.data?.some(j=>j.id===s.id&&["SUCCEEDED","FAILED","CANCELED"].includes(j.state)));
  // Route rendering precedes the layout cleanup of the previous tab. A sketch
  // belongs to the active edit session; a previous Part's store state must not
  // select an impossible Product/Sketcher catalog context during that render.
  const sketchContextActive=Boolean(editSession&&editingView?.part&&store.sketchPlane&&store.activeSketchID);
  const sketchInteractionBusy=command.isPending||!!sketchReceipt;
  const commandFacts={canDeleteMotionResult,rootTarget:Boolean(view&&editingView?.document.id===view.document.id),motionActive:Boolean(motionOpen&&view&&editingView?.document.id===view.document.id&&!sketchContextActive),isMock:isMockMode,moveReceiptPending,hostType:view?.document.type??"PART",targetType:editingView?.document.type??"PART",sketchActive:sketchContextActive,canEdit,rootCanEdit:canEditRoot,busy:sketchInteractionBusy,selectionKind:store.selection?.kind??"",selectionCount:store.selections.length,hasWorkingBody:Boolean(workingBodyID)};
  const activeTabs=toolbarCatalog.data?contextTabs(toolbarCatalog.data,commandFacts):[];
 const activeWorkbench=activeTabs[0]?.workbench??"";
 const [activeToolbarTab]=useWorkbenchTab(documentSessions,documentID,activeWorkbench,activeTabs);
 const surfaceActive=activeToolbarTab?.id==="PART_DESIGN.wireframe-surface";
 const setMotionOpen=(open:boolean)=>{const selected=view?.product?.kinematics?.mechanisms.find(m=>store.selection?.kind==='kinematic-object'&&store.selection.id===m.id)?.id;commandRegistry.cancel();closeCommandPanels();store.setActiveTool("select","once");store.setSelections([]);setMotionSession(open?documentID:undefined);if(open)void motionPanel.current?.execute("enter",selected);};
 const restoredMotionDocument=useRef<string|undefined>(undefined);
 useEffect(()=>{
  if(!view?.product||document.isLoading||!editSession||!motionPanel.current||restoredMotionDocument.current===documentID)return;
  const params=new URLSearchParams(window.location.search),id=params.get('mechanismId');
  const m=view.product.kinematics?.mechanisms.find(m=>m.id===id);
  // Activate the panel before restoring its application. Its inactive cleanup
  // (including React's initial effect replay) must not invalidate that restore.
  if(params.get('application')==='mechanism'&&m&&!motionOpen){setMotionSession(documentID);return;}
  restoredMotionDocument.current=documentID;
  if(params.get('application')==='mechanism'&&m){motionSources.current=restoredApplicationSources(view,m,params);void motionPanel.current.execute('resume',m.id)}
  else if(params.get('application')==='mechanism'){replaceRouteQuery(params=>{for(const key of ['application','mechanismId','mechanismSources','applicationRevision'])params.delete(key)});message.warning('所选机械装置已不存在，已返回装配设计');}
 },[documentID,view?.product,document.isLoading,editSession,motionOpen]);
 const previousMotionOpen=useRef(motionOpen);
 useEffect(()=>{if(previousMotionOpen.current&&!motionOpen){commandRegistry.cancel();store.setActiveTool("select","once");store.setSelections([])}previousMotionOpen.current=motionOpen;},[motionOpen,commandRegistry]);

  useEffect(() => {
    if (!view || view.document.type !== "PRODUCT" || !canEditRoot || automaticUpdateRunning.current) return;
    if (!productUpdatePlan.dataUpdatedAt && !staleProductDocumentIDs(view).length) return;
    const signature = `${view.document.versionId}:${productUpdatePlan.dataUpdatedAt}`;
    if (automaticUpdateSignature.current === signature) return;
    automaticUpdateSignature.current = signature;
    automaticUpdateRunning.current = true;
    setProductUpdateFailure(undefined);
    let disposed = false;
    void (async () => {
      try {
        const updatedViews = await followProductUpdates(view, api);
        if (!disposed) for (const updated of updatedViews) {
          client.setQueryData(queryKeys.document(updated.document.id), updated);
          updateOpenDocumentSummary(client, updated.document);
        }
        if (!disposed && updatedViews.length) await Promise.all([
          client.invalidateQueries({ queryKey: queryKeys.document(documentID) }),
          client.invalidateQueries({ queryKey: ["product-update-plan", documentID] }),
        ]);
      } catch (cause) {
        if (!disposed) {
          const diagnostic = cause instanceof Error ? cause.message : String(cause);
          setProductUpdateFailure({documentId:view.document.id,revisionId:view.document.versionId,diagnostic});
          operationFeedback({message:diagnostic},"操作");
        }
      } finally {
        automaticUpdateRunning.current = false;
        // A new view/document may have arrived while the previous wave ran.
        // Reconsider it after releasing the single-flight guard.
        setAutomaticUpdateEpoch((value) => value + 1);
        if (disposed) void client.invalidateQueries({ queryKey: queryKeys.document(documentID) });
      }
    })();
    return () => { disposed = true; };
  }, [canEditRoot, client, documentID, message, view, productUpdatePlan.dataUpdatedAt, automaticUpdateEpoch]);

  useEffect(() => {
    if (replacingAssemblyReference === undefined || !store.selection || !view) return;
    const candidates=assemblyPublicationCandidates(view,store.selection,activeInstancePath??'');
    if(candidates.length>1){setPublicationChoice({choices:candidates,cancel:()=>{},choose:s=>store.setSelection(s)});return;}
    const reference = assemblyReferenceInContext(candidates[0]??store.selection,editingView?.document,activeInstancePath??'');
    if (!reference) {
      setReconnectError("请选择点、轴、平面、面、边、顶点或实体。");
      return;
    }
    if (replacingAssemblyReference === 2) {
      const second = editingAssemblyConstraint?.second ?? pendingAssemblyConstraint?.references[1];
      const error = angleAxisCandidateError(reference,second);
      if (error) { setReconnectError(error); return; }
      if (editingAssemblyConstraint) setEditingAssemblyConstraint({...editingAssemblyConstraint,angleAxis:reference,angleRelation:"DIRECTED"});
      if (pendingAssemblyConstraint) setPendingAssemblyConstraint({...pendingAssemblyConstraint,angleAxis:reference,angleRelation:"DIRECTED"});
    } else if (editingAssemblyConstraint) {
      const other = removedAssemblySupports.has(replacingAssemblyReference===0?1:0)?undefined:replacingAssemblyReference === 0 ? editingAssemblyConstraint.second : editingAssemblyConstraint.first;
      const validation = validateReconnectCandidate(reference, other);
      if (validation) { setReconnectError(validation); return; }
      setEditingAssemblyConstraint((current) => {
        if (!current) return current;
        const next = { ...current, ...(replacingAssemblyReference === 0 ? { first: reference } : { second: reference }) };
        return invalidateAngleReferenceDirection(next);
      });
    } else if (pendingAssemblyConstraint) {
      const references = [...pendingAssemblyConstraint.references];
      const other = removedAssemblySupports.has(replacingAssemblyReference===0?1:0)?undefined:references[replacingAssemblyReference === 0 ? 1 : 0];
      const validation = validateReconnectCandidate(reference, other);
      if (validation) { setReconnectError(validation); return; }
      references[replacingAssemblyReference] = reference;
      setPendingAssemblyConstraint(invalidateAngleReferenceDirection({ ...pendingAssemblyConstraint, references }));
    }
    setRemovedAssemblySupports(old=>{const next=new Set(old);next.delete(replacingAssemblyReference);return next});
    invalidateAssemblyDefinition();
    setAssemblyDefinitionDirty(true);
    setAssemblyPreviewEvaluation(undefined);
    setReconnectError(undefined);
    setReplacingAssemblyReference(undefined);
  }, [store.selection, replacingAssemblyReference, editingAssemblyConstraint, pendingAssemblyConstraint,removedAssemblySupports]);

  useEffect(() => {
    if(assemblyTextEditing.current)return;
    const previewState = assemblyPreviewActor.current?.getSnapshot().value;
    if (previewState && !assemblyAutomaticPreviewAllowed(previewState)) return;
    const constraint = editingAssemblyConstraint;
    const pending = pendingAssemblyConstraint;
    const references = resolvedAssemblyReferences;
    const kind = (constraint?.kind.toLowerCase() ?? pending?.kind) as AssemblyConstraintToolKind | undefined;
    const missingAngleAxis = kind === "angle" && (constraint?.angleRelation ?? pending?.angleRelation ?? "FREE") === "DIRECTED" && !(constraint?.angleAxis ?? pending?.angleAxis);
    if(editingView && kind && assemblyDraftBase.current &&
      (assemblyDraftBase.current.documentId!==editingView.document.id || assemblyDraftBase.current.revision!==editingView.document.versionId)) {
      const sequence=++assemblyPreviewSequence.current;assemblyPreviewAbort.current?.abort();assemblyPreviewID.current=undefined;
      assemblyCandidate.current.invalidate();viewport.current?.clearCommandPreview();
      assemblyPreviewActor.current?.send({type:"REQUEST",sequence});
      assemblyPreviewActor.current?.send({type:"REJECT",sequence,error:"STALE_PREVIEW_BASE：文档基线已变化；草稿已保留，请确认当前基线后重新预览。"});return;
    }
    if (missingAngleAxis || !assemblySupportsReady || !editingView || !kind || (!editingGroup&&references.length < (kind === "fix" ? 1 : 2)) || replacingAssemblyReference !== undefined) {
	  assemblyPreviewSequence.current+=1;assemblyPreviewAbort.current?.abort();viewport.current?.clearCommandPreview();
	  assemblyPreviewID.current=undefined;
      assemblyPreviewActor.current?.send({ type: "RESET" });
      return;
    }
    const sequence=++assemblyPreviewSequence.current;
    const bindingGeneration=assemblyCandidate.current.begin();
	assemblyPreviewID.current=undefined;
    setAssemblyPreviewEvaluation(undefined);
    assemblyPreviewActor.current?.send({ type: "REQUEST", sequence });
    assemblyPreviewAbort.current?.abort();
    const controller=new AbortController();assemblyPreviewAbort.current=controller;
    const timer = window.setTimeout(() => {
      let commandInput:ReturnType<typeof assemblyEditIntent>;
      try{commandInput = assemblyEditIntent(kind.toUpperCase(),assemblyConstraintForm.getFieldsValue(true),references,lengthUnit,
        constraint && {...constraint,angleAxis:resolvedAngleAxis}, {angleRelation:pending?.angleRelation,angleAxis:resolvedAngleAxis,
          reverseAngleAxis:pending?.reverseAngleAxis,angleReferenceDirection:pending?.angleReferenceDirection});}catch{void assemblyConstraintForm.validateFields(["quantityInput"]).catch(()=>{});assemblyPreviewActor.current?.send({type:"RESET"});return;}
      const initialize=!!pending&&assemblyInitialQuantity.current&&(kind==="distance"||kind==="angle"&&angleRelationSupportsMeasured(pending.angleRelation));
      if(initialize)commandInput={...commandInput,constraintMode:"MEASURED"};
      const key=assemblyIntentKey(commandInput,editingView.document.id,editingView.document.versionId,activeInstancePath);
	  void api.previewCommand(editingView.document.id, {...commandInput,
        interactionId:assemblyInteractionID.current},controller.signal).then((preview) => {
		if (!controller.signal.aborted&&sequence===assemblyPreviewSequence.current) {
          if(preview.baseVersionId!==editingView.document.versionId) {
            assemblyPreviewActor.current?.send({type:"REJECT",sequence,error:"STALE_PREVIEW_BASE：预览基线已变化；草稿已保留，请重新预览。"});return;
          }
          if(initialize){
            const measured=preview.parameterCandidates?.find(p=>p.ownerFeatureId===preview.constraintEvaluation?.constraintId)?.evaluatedValue?.siValue;
            if(measured===undefined||!Number.isFinite(measured))throw new CommandInputError("当前支撑无法测量，请检查支撑类型与方向");
            assemblyInitialQuantity.current=false;
            assemblyConstraintForm.setFieldsValue({value:kind==='angle'?measured*180/Math.PI:millimetersToDisplayLength(measured*1000,lengthUnit),quantityInput:undefined});
            invalidateAssemblyDefinition();return;
          }
		  assemblyPreviewID.current=preview.previewId;
          if(!assemblyCandidate.current.resolve(bindingGeneration,key,preview.previewId,commandInput,preview.expiresAt)) {
            assemblyPreviewActor.current?.send({type:"REJECT",sequence,error:"预览没有可提交候选，请修正输入并重新预览。"});return;
          }
          setAssemblyPreviewEvaluation(preview.constraintEvaluation);
          if (preview.instancePoses) viewport.current?.previewAssemblyPoses(preview.instancePoses);
          assemblyPreviewActor.current?.send({ type: "RESOLVE", sequence, components: preview.assemblyComponents, definitionOnly:preview.evaluationOutcome==="DEFINITION_ONLY" });
        }
      }).catch((cause: unknown) => {
        if (controller.signal.aborted) {
          assemblyPreviewActor.current?.send({ type: "CANCEL", sequence });
          return;
        }
        const error = cause instanceof Error ? cause : new Error(String(cause));
        const apiError = cause instanceof ApiError || cause instanceof RealtimeError ? cause : undefined;
		if (sequence === assemblyPreviewSequence.current) {
		  const supports = references.map((reference) => assemblySupportPresentation(reference));
		  setAssemblyPreviewEvaluation({
		    constraintId: constraint?.id ?? "preview",
		    status: assemblyStatusAfterPreviewFailure(apiError?.phase, Boolean(apiError?.retryable), supports),
		    summary: error.message,
		    first: { status: supports[0]?.status ?? "NOT_CONNECTED", diagnosticCode: supports[0]?.diagnosticCode, diagnostic: supports[0]?.diagnostic },
		    ...(supports[1] ? { second: { status: supports[1].status, diagnosticCode: supports[1].diagnosticCode, diagnostic: supports[1].diagnostic } } : {}),
		  });
		}
        if (sequence === assemblyPreviewSequence.current) assemblyPreviewActor.current?.send({ type: "REJECT", sequence, error: error.message,
          errorCode: apiError?.code, phase: apiError?.phase, retryable: apiError?.retryable });
      });
    }, 140);
    return () => {
      window.clearTimeout(timer);controller.abort();
      const state=assemblyPreviewActor.current?.getSnapshot().value;
      if(state && !assemblyAutomaticPreviewAllowed(state))return;
      assemblyCandidate.current.invalidate();assemblyPreviewActor.current?.send({type:"CANCEL",sequence});
    };
  }, [editingView, editingAssemblyConstraint, pendingAssemblyConstraint, replacingAssemblyReference,
    assemblyDirection, assemblyDistance, assemblyPreviewCommit, assemblyConstraintForm, assemblyPreviewActor, lengthUnit,assemblySupportsReady,editingGroup,activeInstancePath,assemblyInspection,axisInspection]);

  const editSketch = async (featureID: string, operations: SketchOperation[],intent?:SketchCommitIntent):Promise<DocumentView> => {
    const owner=editingView;
    if(!owner||store.activeSketchID!==featureID||historicalSketchId&&activeInstancePath&&!contextScopeForView(owner))throw new Error("草图编辑会话已结束");
    if(!intent?.retryReceipt&&intent?.baseVersionId&&intent.baseVersionId!==owner.document.versionId)throw new Error("草图版本已变化，请重新确认操作");
    const issue=operations.flatMap(operation=>operation.type==="ADD_EXTERNAL_GEOMETRY"||operation.type==="RECONNECT_EXTERNAL_GEOMETRY"?[topologyNamingIssue(operation.geometryKey,owner,view)].filter(Boolean):[])[0];
    if(issue)throw new Error(issue.diagnostic);
    if(!operations.length)throw new Error("没有有效的草图编辑");
    const updated=await commitAtPosition(owner,()=>api.command(owner.document.id,{...commandForView(owner,{}),...intent?.context,type:"EDIT_SKETCH",previewId:intent?.previewId,versionId:intent?.baseVersionId??owner.document.versionId,sketchId:featureID,operations,requestId:intent?.requestId??randomUUID()}),undefined,featureID);
    if(newSketchSession.current?.sketchId===featureID)newSketchSession.current.edited=true;
    await refresh(updated);
    return updated;
  };

  const moveInstance = async (ownerDocumentId:string,candidate:AssemblyInteractionCommit) => {
    if(!candidate.commitCommand)throw new Error("装配操纵缺少完整候选提交身份");
    // Server binds the exact final target/token/requestId. Do not reconstruct a
    // superficially equivalent MOVE or lose its idempotent receipt identity.
    await moveCommand.mutateAsync(()=>candidate.commitCommand!.type==='SAVE_KINEMATICS'&&motionPanel.current
      ?motionPanel.current.commitManipulation(()=>api.command(ownerDocumentId,candidate.commitCommand!))
      :api.command(ownerDocumentId,candidate.commitCommand!));
  };
  const executeHistory = (direction: "undo" | "redo") => {
    if (!editingView) return; command.mutate(() => direction === "undo" ? api.undo(editingView.document.id) : api.redo(editingView.document.id));
  };
  const openAssemblyConstraintEditor = (constraint: AssemblyConstraint) => {
    assemblyTextEditing.current=false;assemblyInitialQuantity.current=false;setConflictOpen(false);
    assemblyDialogLifecycle.current.invalidate();
    assemblyCandidate.current.invalidate();assemblyPreviewSequence.current++;assemblyPreviewAbort.current?.abort();assemblyPreviewID.current=undefined;
    assemblyDraftBase.current=editingView ? {documentId:editingView.document.id,revision:editingView.document.versionId} : undefined;
    setPendingAssemblyConstraint(undefined);setReplacingGroupMember(undefined);
    store.setActiveTool("select","once");
    constraint = assemblyPublicEditDraft(constraint);
    if(editingView&&constraint.kind==="FIX_TOGETHER")constraint={...constraint,groupMembers:[...new Map((constraint.groupMembers??[]).map(member=>{const resolved=groupMemberForInstance(editingView,member,constraint.id);return [groupMemberToken(resolved),resolved]})).values()]};
    assemblyInteractionID.current = randomUUID();
    assemblyPreviewActor.current?.send({ type: "START" });
    setEditingAssemblyConstraint({ ...constraint, angleRelation:constraint.kind === "ANGLE" ? constraint.angleRelation ?? "FREE" : undefined });
    setAssemblyDefinitionDirty(false);
    setAssemblyPreviewEvaluation(undefined);
    setReconnectError(undefined);
    setReplacingAssemblyReference(undefined);
    const instance = editingView?.product?.instances.find(value=>value.id===constraint.first?.instanceId);
    const fixedPose = constraint.fixedPose ?? {translation:instance?.translation ?? [0,0,0],rotation:instance?.rotation ?? [0,0,0,1]};
    assemblyConstraintForm.setFieldsValue({
      quantityInput:undefined,
      ...assemblyPublicInitialFields(constraint.kind,[constraint.first,...(constraint.second?[constraint.second]:[])],constraint),
      fixMode:constraint.fixMode??"SPACE",
      fixedTranslation: fixedPose.translation.map(v=>millimetersToDisplayLength(v,lengthUnit)),
      fixedAngles: fixedPoseAngles(fixedPose),
      value: constraint.kind === "ANGLE" ? (constraint.value ?? 0) * 180 / Math.PI
        : constraint.kind === "DISTANCE" ? millimetersToDisplayLength(constraint.value ?? 0, lengthUnit) : constraint.value ?? 0,
      directionRelation: constraint.directionRelation ?? "UNORIENTED",
      distanceRelation: constraint.distanceRelation ?? "UNSIGNED",
      ...(constraint.kind === "DISTANCE" ? offsetInitialFields(constraint) : {}),
      ...(constraint.kind === "ANGLE" ? assemblyQuantityInitialFields(constraint) : {}),
    });
  };
  const stopConflictAnalysis=()=>{
    conflictGate.current.invalidate();conflictAbort.current?.abort();
    if(conflictPending)setConflictError("分析已取消；未完成的探测不形成数值结论。");
    setConflictPending(false);
  };
  const analyzeConflicts=async(ids?:string[])=>{
    if(!editingView?.product)return;
    conflictAbort.current?.abort();
    const abort=new AbortController();conflictAbort.current=abort;
    const owner=editingView.document.id,revision=editingView.document.versionId;
    const generation=conflictGate.current.begin(owner,revision);
    const selectedIds=ids??store.selections.flatMap(s=>s.kind==="assembly-constraint"?[s.constraintId]:[]);
    setConflictPending(true);setConflictError(undefined);setConflictContextCurrent(false);
    try{
      const report=await api.analyzeAssemblyConflicts(owner,{analysisId:randomUUID(),baseRevisionId:revision,
        ...(selectedIds.length?{targetConstraintIds:selectedIds}:{})},abort.signal);
      if(conflictGate.current.accepts(generation,report)){setConflictReport(report);setConflictContextCurrent(true);}
      else if(!abort.signal.aborted)setConflictError("响应版本已失效，请重新分析当前装配。");
    }catch(error){if(!abort.signal.aborted){setConflictError(error instanceof Error?error.message:String(error));operationFeedback(error,"装配检查");}}
    finally{if(conflictAbort.current===abort)setConflictPending(false);}
  };
  const locateConflictMember=(member:AssemblyConflictMember,revisionId:string)=>{
    if(!editingView||revisionId!==editingView.document.versionId)return;
    const definition=editingView.product?.constraints?.find(c=>c.id===member.constraintId);
    if(!definition)return;
    store.setSelections([{kind:"assembly-constraint",id:definition.id,constraintId:definition.id,
      constraintType:definition.kind,documentId:editingView.document.id,occurrencePath:activeInstancePath}]);
    viewport.current?.focusAssemblyReference(member.first,activeInstancePath);
  };
  const selectDependencyNode=(node:import("../../cad/assembly/assembly-dependencies").DependencyNode,revision:string)=>{
    if(!editingView||revision!==editingView.document.versionId||node.missing)return;
    if(node.instanceId&&editingView.product?.instances.some(i=>i.id===node.instanceId))store.setSelections([{kind:"instance",id:node.instanceId,instanceId:node.instanceId,documentId:editingView.document.id,occurrencePath:activeInstancePath?[activeInstancePath,node.instanceId].join("/"):node.instanceId}]);
    else if(node.constraintId){const c=editingView.product?.constraints?.find(c=>c.id===node.constraintId);if(c)store.setSelections([{kind:"assembly-constraint",id:c.id,constraintId:c.id,constraintType:c.kind,documentId:editingView.document.id,occurrencePath:activeInstancePath}]);}
    else if(node.parameterId&&editingView.product?.parameters?.some(p=>p.parameterId===node.parameterId))store.setSelections([{kind:"parameter",id:node.parameterId,entityId:node.parameterId,documentId:editingView.document.id,versionId:revision,occurrencePath:activeInstancePath}]);
  };
  const repairConflictMember=(member:AssemblyConflictMember,action:AssemblyConflictRepair,revisionId:string)=>{
    if(!canEdit||!editingView||revisionId!==editingView.document.versionId)return;
    const definition=editingView.product?.constraints?.find(c=>c.id===member.constraintId);if(!definition)return;
    if(action==="EDIT"){openAssemblyConstraintEditor(definition);return;}
    command.mutate(()=>api.command(editingView.document.id,{type:"SET_ASSEMBLY_CONSTRAINT_STATE",constraintIds:[definition.id],
      ...(action==="SUPPRESS"?{suppressed:true}:{constraintMode:"MEASURED"})}));
  };
  const updateAssemblyConstraints = (action: "REFRESH_ASSEMBLY_CONSTRAINTS" | "UPDATE_ASSEMBLY_CONSTRAINTS", node?: SpecificationTreeNode) => {
    if (!canEdit || editingView?.document.type !== "PRODUCT" || (node && (node.documentId !== editingView.document.id ||
      (node.instancePath?.canonical ?? "") !== (activeInstancePath ?? "")))) return;
    command.mutate(() => api.command(editingView.document.id, {type: action, versionId: editingView.document.versionId,
      ...(node?.kind === "ASSEMBLY_CONSTRAINT" ? {targetId: node.entityId} : {})}), {onSuccess: updated => {
      const failure = assemblyConstraintActionFailure(action, updated.product?.constraints ?? [],
        node?.kind === "ASSEMBLY_CONSTRAINT" ? node.entityId : undefined);
      if (failure) operationFeedback(failure, "更新约束");
    }});
  };
  const selectFeature = (sourceView: DocumentView, featureID: string) => {
    const sourceNode = findStructureEntity(sourceView.structureTree, featureID);
    const node = activeInstancePath ? findStructureOccurrenceEntity(view?.structureTree, featureID,
      activeInstancePath, sourceNode?.bodyId) : sourceNode;
    if (!node) return;
    const selection = structureSelection(node, activeInstancePath && view ? view : sourceView);
    if (!selection) return;
    store.setSelection(selection);
  };
  const partDependencyTreeNode=(node:Pick<import('../../cad/part/part-dependency-graph').PartDependencyNode,'entityId'|'ownerFeatureId'>):SpecificationTreeNode|undefined=>{
    const find=(nodes:SpecificationTreeNode[]):SpecificationTreeNode|undefined=>{
      for(const n of nodes){
        if(n.documentId===editingView?.document.id&&n.entityId===node.entityId&&n.presentationRole!=='INPUT_REFERENCE'&&(n.selection?.occurrencePath??'')===(activeInstancePath??'')&&(!node.ownerFeatureId||!n.ownerEntityId||n.ownerEntityId===node.ownerFeatureId))return n;
        const child=n.children&&find(n.children);if(child)return child;
      }
    };return find(treeNodes);
  };
  const locatePartDependency=(node:import('../../cad/part/part-dependency-graph').PartDependencyNode,revision:string)=>{
    if(!editingView||revision!==editingView.document.versionId)return;
    const target=partDependencyTreeNode(node);if(!target)return;
    requestTreeReveal(documentSessions,documentID,{documentId:editingView.document.id,entityId:target.entityId!,occurrence:activeInstancePath,kind:target.kind as import('../../types').DocumentStructureNode['kind'],reason:'LOCATE'});
    if(target.selection){store.setSelections([target.selection]);viewport.current?.focusSelections([target.selection]);}
  };
  const finishSketch = () => {
    if (sketchInteractionBusy) return;
    const sketchID = store.activeSketchID;
    if(solidSketchWorkflow?.sketchId===sketchID)commandRegistry.cancel();
    const discard = newSketchSession.current && canDiscardNewSketch(newSketchSession.current, editingView);
    store.endSketch();
    if (discard) store.setSelection(null);
    else if (sketchID && editingView) selectFeature(editingView, sketchID);
    if(solidSketchWorkflow&&editingView&&view&&solidSketchWorkflow.sketchId===sketchID&&solidSketchWorkflowMatches(solidSketchWorkflow,editingView,view.document.id,activeInstancePath))restoreSolidSketchEditor(solidSketchWorkflow,editingView);
  };
  const restoreSolidSketchEditor=(workflow:SolidSketchWorkflow,current:DocumentView)=>{
    const resume=resumeSolidSketchDraft(workflow,current);
    setSolidSketchWorkflow(undefined);setCreatingSolidSketch(false);
    if(!resume){void message.warning('原特征已变化，请从结构树重新打开。');return;}
    const feature=resume.feature.id?current.part!.features.find(f=>f.id===resume.feature.id)!:resume.feature;
    const node=feature.id?findStructureEntity(current.structureTree,feature.id):undefined;
    setSolidEditor({feature,resume,digest:node?.definitionDigest,insertion:workflow.insertion?{...workflow.insertion,afterFeatureId:workflow.created&&workflow.sketchId?workflow.sketchId:workflow.insertion.afterFeatureId,versionId:current.document.versionId,context:contextScopeForView(current)}:undefined});
  };
  const enterSolidSketch=(draft:SolidFeatureDraft,sketchId?:string)=>{
    if(!editingView?.part||!view||sketchInteractionBusy||assistantHandoff.current)return;
    const workflow:SolidSketchWorkflow={documentId:editingView.document.id,rootDocumentId:view.document.id,occurrencePath:activeInstancePath,draft,insertion:solidEditor?.insertion,sketchId};
    if(!sketchId){
      if(solidEditor?.insertion)workflow.inputInsertion=solidEditor.insertion;
      else if(draft.feature.id){
        const index=editingView.part.features.findIndex(f=>f.id===draft.feature.id);
        const anchor=editingView.part.features.slice(0,index).reverse().find(f=>f.bodyId===draft.feature.bodyId&&!f.suppressed&&(f.sketch||isSolidStage(f)));
        if(!anchor){void message.warning('原特征之前没有可用输入位置，请先创建输入草图。');return;}
        workflow.inputInsertion={afterFeatureId:anchor.id,bodyId:anchor.bodyId!,versionId:editingView.document.versionId,context:contextScopeForView(editingView),occurrencePath:activeInstancePath,intentId:randomUUID(),label:`${editingView.part.bodies.find(b=>b.id===anchor.bodyId)?.name} / ${anchor.name}`};
      }
    }
    commandRegistry.cancel();
    if(!sketchId&&draft.inputRole==="SWEEP_NORMAL"&&draft.feature.sweep){
      // Cancelling the sweep clears the previous command's pick scope.
      sketchCreationScope.current.activate("create-sketch",sketchCreationContext);
      const generation=sketchCreationScope.current.latest();
      const path=draft.feature.sweep.path,position=workflow.inputInsertion;
      setSolidEditor(undefined);setFeatureSelection(undefined);setFeatureInputs(undefined);viewport.current?.clearCommandPreview();
      void (async()=>{
        const scope=contextScopeForView(editingView),versionId=editingView.document.versionId;
        const context=position?await api.getFeatureInput(editingView.document.id,{...scope,versionId,bodyId:position.bodyId,afterFeatureId:position.afterFeatureId}):undefined;
        if(!sketchCreationScope.current.current(generation))return;
        const updated=await commitInsertedSketch(editingView,{...scope,type:"CREATE_SKETCH",requestId:randomUUID(),versionId,
          sweepPath:path,bodyId:position?.bodyId??draft.feature.bodyId,afterFeatureId:position?.afterFeatureId,geometryKey:context?.artifact.geometryKey},position);
        if(!sketchCreationScope.current.current(generation))return;
        const sketch=createdSketchFeature(editingView,updated),plane=sketch&&featureSketchPlane(updated,sketch);
        if(!sketch||!plane)throw new CommandInputError('无法进入路径起点草图，请检查路径。');
        setSolidSketchWorkflow({...workflow,created:true,sketchId:sketch.id});
        newSketchSession.current=undefined;
        store.beginSketch(sketch.id,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));
      })().catch(error=>{
        if(!sketchCreationScope.current.current(generation))return;
        restoreSolidSketchEditor(workflow,editingView);
        operationFeedback(error,"创建路径起点草图");
      });
      return;
    }
    if(sketchId){
      const sketch=editingView.part.features.find(f=>f.id===sketchId),plane=sketch&&featureSketchPlane(editingView,sketch);
      if(!plane)return;
      setSolidSketchWorkflow(workflow);setSolidEditor(undefined);setGeometryEditor(undefined);viewport.current?.clearCommandPreview();setFeatureSelection(undefined);setFeatureInputs(undefined);
      store.beginSketch(sketchId,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));
    }else{
      setSolidSketchWorkflow(workflow);solidSketchCreated.current=false;setSolidEditor(undefined);setGeometryEditor(undefined);setCreatingSolidSketch(true);viewport.current?.clearCommandPreview();setFeatureSelection(undefined);setFeatureInputs(undefined);
    }
  };
  const startSketch = () => {
    if (selectedNamingIssue) { operationFeedback(selectedNamingIssue,"操作"); return; }
    if (!editingView || !store.selection) return;
    const generation=sketchCreationScope.current.latest();
    if (store.selection.kind === "sketch") {
      const feature = editingView.part?.features.find((candidate) => candidate.id === store.selection!.id);
      const localPlane = feature ? featureSketchPlane(editingView, feature) : undefined;
      const plane = localPlane ? occurrenceSketchPlane(localPlane, activeResolvedInstance?.translation, activeResolvedInstance?.rotation) : undefined;
      if (feature && plane) store.beginSketch(feature.id, plane);
      return;
    }
    if (store.selection.kind === "face") {
	  const selection = store.selection;
	  if (!selection.geometryKey || !selection.topologyId) return;
	  command.mutate(() => api.createSketch(editingView.document.id, { targetKind: "FACE", geometryKey: selection.geometryKey,
		  topologyId: selection.topologyId, versionId: selection.versionId ?? editingView.document.versionId,
          bodyId: surfaceActive?undefined:workingBodyID ?? selection.bodyId,sketchOwnerKind:surfaceActive?"GEOMETRICAL_SET":undefined,geometricalSetId:surfaceActive?workingGeometricalSetID:undefined }), { onSuccess: (updated) => {
		if(!sketchCreationScope.current.current(generation))return;
      const sketch = createdSketchFeature(editingView,updated);
		const localPlane = sketch ? featureSketchPlane(updated, sketch) : undefined;
		if (sketch && localPlane) {
          newSketchSession.current = { documentId: updated.document.id, sketchId: sketch.id, edited: false };
          store.beginSketch(sketch.id, occurrenceSketchPlane(localPlane, activeResolvedInstance?.translation, activeResolvedInstance?.rotation));
        }
	  }});
	  return;
	}
    if (store.selection.kind !== "plane") return;
    const datum = store.selection.datumPlane ?? editingView.datumPlanes?.find((candidate) => store.selection?.id.endsWith(candidate.id));
    if (!datum) return;
    const plane = occurrenceSketchPlane(sketchPlane(datum), activeResolvedInstance?.translation, activeResolvedInstance?.rotation);
    command.mutate(() => api.createSketch(editingView.document.id, { plane: datum.plane, datumPlaneId: datum.id,
      bodyId: surfaceActive?undefined:workingBodyID,sketchOwnerKind:surfaceActive?"GEOMETRICAL_SET":undefined,geometricalSetId:surfaceActive?workingGeometricalSetID:undefined }), { onSuccess: (updated) => {
      if(!sketchCreationScope.current.current(generation))return;
      const sketch = createdSketchFeature(editingView,updated);
      if (sketch) {
        newSketchSession.current = { documentId: updated.document.id, sketchId: sketch.id, edited: false };
        store.beginSketch(sketch.id, plane);
      }
    }});
  };
  const openFeatureEditor = (node: SpecificationTreeNode) => {
    if (!editingView || !node.entityId || !node.capabilities?.includes("EDIT")) return;
    endHistoryResult();setPosition(undefined);
    if(node.kind==="SKETCH_OFFSET_DEFINITION"&&node.ownerEntityId){
      closeCommandPanels();
      const owner=editingView.part?.features.find(f=>f.id===node.ownerEntityId);
      if(owner?.sketch?.offsets?.some(o=>o.id===node.entityId)){const plane=featureSketchPlane(editingView,owner);if(plane)store.beginSketch(owner.id,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));store.setActiveTool("select","once");setOffsetEditor({sketchId:owner.id,offsetId:node.entityId});}return;
    }
    if(node.kind==="SKETCH_PATTERN_DEFINITION"&&node.ownerEntityId){
      const owner=editingView.part?.features.find(f=>f.id===node.ownerEntityId),pattern=owner?.sketch?.patterns?.find(p=>p.id===node.entityId);
      if(owner&&pattern){const plane=featureSketchPlane(editingView,owner);if(plane)store.beginSketch(owner.id,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setBooleanDialog(undefined);store.setActiveTool("select","once");setSolidEditor({feature:{id:"",type:"SKETCH",profile:owner.id,bodyId:owner.bodyId,pattern:{...pattern,sourceKind:"SKETCH_FRAME",source:{bodyId:owner.bodyId!,featureId:owner.id}}}});}return;
    }
    if(!node.definitionDigest)return;
    const feature = editingView.part?.features.find(candidate => candidate.id === node.entityId);
    if(feature?.geometry){if(activeInstancePath){operationFeedback(new CommandInputError("请在独立零件窗口编辑曲线与曲面"),"编辑特征");return;}closeCommandPanels();store.setActiveTool("select","once");setGeometryEditor({feature,digest:node.definitionDigest});return;}
    if (feature && ["SWEEP", "HOLE", "SOLID_PATTERN", "SKETCH_PATTERN", "PAD", "LINEAR_EXTRUDE", "REVOLVE", "FILLET", "CHAMFER", "DRAFT", "SHELL", "DELETE_FACE","MERGE_FACES", "REPLACE_FACE", "SPLIT_FACE", "SPLIT_BODY", "LOFT"].includes(feature.type.toUpperCase())) {
      setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setBooleanDialog(undefined);store.setActiveTool("select","once");setSolidEditor({feature, digest: node.definitionDigest});
    } else if (feature?.type === "BOOLEAN") {
      setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setSolidEditor(undefined);setGeometryEditor(undefined);store.setActiveTool("select","once");setBooleanDialog({feature, digest: node.definitionDigest});
    }
  };
  const profileRepair = profileRegionRepairFeature(editingView);
  const terminationRepair = editingView?.part?.features.find(f=>["TO_PLANE","TO_NEXT","TO_LAST","TO_SURFACE"].includes(f.extent??"")&&f.evaluationStatus==="FAILED"&&/TO_PLANE|TERMINATION|TO_NEXT|TO_SURFACE/.test(f.diagnostic??""));
  const holeRepair=editingView?.part?.features.find(f=>f.type==="HOLE"&&f.evaluationStatus==="FAILED"&&/HOLE_POINT|HOLE_POSITION|HOLE_GROUP/.test(f.diagnostic??""));
  const thinRepair=editingView?.part?.features.find(f=>f.thinWall&&f.evaluationStatus==="FAILED"&&/THIN_|CURVE_CHAIN|CHAIN_/.test(f.diagnostic??""));
  const sweepRepair=editingView?.part?.features.find(f=>f.sweep&&f.evaluationStatus==="FAILED"&&/SWEEP_|CURVE_CHAIN|CHAIN_/.test(f.diagnostic??""));
  const loftRepair=editingView?.part?.features.find(f=>(f.loftStart||f.loftEnd)&&f.evaluationStatus==="FAILED");
  const replayRepair=editingView?.part?.features.find(f=>f.pattern&&f.evaluationStatus==="FAILED"&&f.diagnostic?.includes("PATTERN_MEMBER_FAILED"));
  const inputRepair = profileRepair ?? replayRepair ?? loftRepair ?? sweepRepair ?? thinRepair ?? terminationRepair ?? holeRepair;
  const repairLabel = profileRepair?(store.activeSketchID?"结束草图并修复区域":"修复轮廓区域"):replayRepair?"修复阵列成员":loftRepair?"修复放样条件":sweepRepair?"修复扫掠路径":thinRepair?"修复薄壁输入":terminationRepair?terminationRepair.extent==="TO_PLANE"?"修复终止平面":"修复终止限制":"修复孔位";
  const repairProfileRegion = (target=inputRepair) => {
    if(!target||!editingView||!canEdit||command.isPending||sketchReceipt)return;
    const find=(nodes:SpecificationTreeNode[]):SpecificationTreeNode|undefined=>{
      for(const node of nodes){
        if(node.entityId===target.id&&node.documentId===editingView.document.id&&node.presentationRole!=="INPUT_REFERENCE"&&node.capabilities?.includes("EDIT"))return node;
        const child=node.children&&find(node.children);if(child)return child;
      }
    };
    const node=find(treeNodes);if(!node)return;
    if(store.activeSketchID)finishSketch();
    openFeatureEditor(node);
  };
  const openSolidFeature = (generator: "LINEAR_EXTRUDE" | "REVOLVE", requestedOperation?: "NEW_BODY" | "ADD" | "REMOVE") => {
    if(sketchInteractionBusy)return;
    const activeSketch=editingView?.part?.features.find(f=>f.id===useWorkbenchStore.getState().activeSketchID);
    if(activeSketch)finishSketch();
    setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setBooleanDialog(undefined); store.setActiveTool("select","once");
    setSolidSketchWorkflow(undefined);
    const bodyId = activeSketch?.bodyId ?? workingBodyID;
    const operation = requestedOperation ?? defaultGeneratorOperation(editingView, bodyId);
    setSolidEditor({feature:{id:"",type:generator,bodyId,operation,...(generator==="REVOLVE"?{angle:360}:{length:40}),extent:"FINITE",reversed:defaultSolidReversed(generator,operation)}});
  };
  const createPartComponent = (values: { name?: string; description?: string }) => {
    if (view?.document.type !== "PRODUCT" || !newPartTarget) return;
    command.mutate(() => api.createPartComponent(view.document.id, { name: values.name?.trim() || undefined,
      description: values.description?.trim() || undefined,
      targetProductInstancePath: newPartTarget.instancePath }), {
      onSuccess: () => { setNewPartTarget(undefined); newPartForm.resetFields(); },
    });
  };
  const deleteTreeNodes = (nodes: SpecificationTreeNode[]) => {
    if(command.isPending)return;
    const candidates = [...new Map(nodes.filter((node) => node.entityId && node.kind && node.capabilities?.includes("DELETE") &&
      node.presentationRole !== "INPUT_REFERENCE").map((node) => [`${node.documentId}:${node.kind}:${node.entityId}`, node])).values()];
    if(candidates.some(node=>node.kind==='MEASUREMENT')){
      if(!canEditRoot||!view||candidates.length!==1||candidates[0].documentId!==view.document.id)return;
      command.mutate(()=>api.command(view.document.id,{type:'DELETE_MEASUREMENT',versionId:view.document.versionId,measurementId:candidates[0].entityId}));setMeasurementEditor(undefined);viewport.current?.showMeasurement();return;
    }
    if(candidates.some(node=>node.kind==='SPATIAL_ANALYSIS')){
      if(!canEditRoot||!view?.product||candidates.length!==1||candidates[0].documentId!==view.document.id)return;
      command.mutate(()=>api.command(view.document.id,{type:'DELETE_SPATIAL_ANALYSIS',versionId:view.document.versionId,targetId:candidates[0].entityId}));setSpatialEditor(undefined);setStaticInterferenceOpen(false);viewport.current?.showStaticInterference();return;
    }
    if(candidates.some(node=>node.kind==='MOTION_RESULT')){
      if(candidates.some(node=>node.kind!=='MOTION_RESULT'||node.documentId!==view?.document.id))return;
      void (async()=>{
        try{for(const node of candidates){await api.deleteMotionResult(node.entityId!);motionPanel.current?.removeResult(node.entityId!);}
          const ids=new Set(candidates.map(node=>node.entityId));
          store.setSelections(useWorkbenchStore.getState().selections.filter(s=>s.kind!=="kinematic-object"||s.entityKind!=="MOTION_RESULT"||!ids.has(s.id)));
        }catch(error){operationFeedback(error,'删除模拟结果')}
        finally{await client.invalidateQueries({queryKey:queryKeys.jobs})}
      })();return;
    }
    if (!editingView || !(canEdit||motionOpen&&canEditRoot&&!motionDisplay&&nodes.length>0&&nodes.every(node=>kinematicKinds.includes(node.kind??""))) || command.isPending) return;
    if(candidates.some(node=>kinematicKinds.includes(node.kind??""))){
 if(!view?.product?.kinematics||candidates.some(node=>!kinematicKinds.includes(node.kind??"")))return;
 command.mutate(async()=>{
  let base=view;
  if(mechanismDefinition&&candidates.some(n=>n.kind==='MECHANISM'&&motionSources.current.includes(n.entityId!))){
   base=await api.command(view.document.id,{type:'EXIT_MECHANISM',versionId:view.document.versionId,mechanismApplication:{baseRevisionId:view.document.versionId,sourceMechanismId:mechanismDefinition.id,sourceMechanismIds:motionSources.current}});
   motionPanel.current?.adoptProduct(base);
   setMotionAcceptedFrame((base.product?.instances??[]).map(v=>({instanceId:v.id,translation:v.translation,rotation:v.rotation??[0,0,0,1]})));setMechanismDefinition(undefined);setMotionPosePreview(undefined);setMotionDisplay(undefined);motionSources.current=[];
   replaceRouteQuery(params=>{for(const key of ['application','mechanismId','mechanismSources','applicationRevision'])params.delete(key)});await refresh(base);
  }
  const updated=await api.command(base.document.id,{type:"SAVE_KINEMATICS",versionId:base.document.versionId,kinematics:deleteMotionObjects(base.product!.kinematics!,candidates.map(n=>n.entityId!))});motionPanel.current?.adoptDefinition(updated);return updated;
 });return;
 }
 const selectedFeatures = new Set(candidates.filter((node) => !["SKETCH_ENTITY", "SKETCH_EXTERNAL_GEOMETRY", "SKETCH_CONSTRAINT", "ASSEMBLY_CONSTRAINT", "INSTANCE"].includes(node.kind!))
      .map((node) => node.entityId));
    const featureOrder = new Map((editingView.part?.features ?? []).map((feature, index) => [feature.id, index]));
    const targets = candidates.filter((node) => !node.ownerEntityId || !selectedFeatures.has(node.ownerEntityId)).sort((left, right) => {
      const rank = (node: SpecificationTreeNode) => node.kind === "SKETCH_CONSTRAINT" ? 0 : ["SKETCH_ENTITY","SKETCH_EXTERNAL_GEOMETRY"].includes(node.kind!) ? 1 : 2;
      const difference = rank(left) - rank(right); if (difference) return difference;
      return (featureOrder.get(right.entityId!) ?? 0) - (featureOrder.get(left.entityId!) ?? 0);
    });
    if (!targets.length) return;
    const ownerIDs = new Set(targets.map((node) => node.kind === "INSTANCE" ? node.ownerDocumentId : node.documentId));
    if (ownerIDs.size !== 1 || !ownerIDs.has(editingView.document.id)) {
      message.warning("请先激活同一所有者文档，再删除这些对象。");
      return;
    }
    if (targets.length === 1) {
      const node = targets[0], id = node.entityId!, documentId = editingView.document.id;
      if (node.kind === "PUBLICATION") { command.mutate(() => api.deletePublication(documentId, id)); return; }
      if (node.kind === "PARAMETER") { command.mutate(() => api.command(documentId, {type:"DELETE_PARAMETER",parameterId:id})); return; }
      if (node.kind === "PRODUCT_PUBLICATION") { command.mutate(() => api.deleteProductPublication(documentId, id)); return; }
      if (node.kind === "CONTEXT_INPUT") { command.mutate(() => api.deleteContextInput(documentId, id)); return; }
      if (node.kind === "CONTEXT_BINDING") { command.mutate(() => api.deleteContextBinding(documentId, id, editingView.document.versionId)); return; }
    }
    if (targets.some((node) => ["PUBLICATION", "PRODUCT_PUBLICATION", "PARAMETER", "CONTEXT_INPUT", "CONTEXT_BINDING"].includes(node.kind ?? ""))) {
      message.warning("请分别删除 Publication、上下文输入和绑定。");
      return;
    }
    const input=targets.map(objectDeleteTarget);
    if(editingView.part&&input.every(t=>managedPartKinds.has(t.targetKind))){closeCommandPanels();setDeleteTargets(input);return}
    command.mutate(() => api.deleteNodes(editingView.document.id,input));
  };
  const createVersion = async (values: { name: string; description: string }) => {
    if (!editingView) return; await api.createVersion(editingView.document.id, values.name, values.description); setVersionOpen(false);
    await client.invalidateQueries({ queryKey: queryKeys.history(editingView.document.id) });
  };

  const currentAssemblyCandidate = async (target:{id:string;versionId:string}, key:string, sequence:number, force=false) => {
    return assemblyCandidate.current.ensureCurrent(key, async input => {
      const controller=new AbortController();assemblyPreviewAbort.current?.abort();assemblyPreviewAbort.current=controller;
      assemblyPreviewActor.current?.send({type:assemblyPreviewActor.current.getSnapshot().matches("committing")?"REFRESH":"REQUEST",sequence});
      try {
        const preview=await api.previewCommand(target.id,{...input,interactionId:assemblyInteractionID.current},controller.signal);
        if(controller.signal.aborted || sequence!==assemblyPreviewSequence.current || preview.baseVersionId!==target.versionId)throw new Error("预览上下文已变化，请重新预览。");
        setAssemblyPreviewEvaluation(preview.constraintEvaluation);
        assemblyPreviewID.current=preview.previewId;
        if(preview.instancePoses)viewport.current?.previewAssemblyPoses(preview.instancePoses);
        assemblyPreviewActor.current?.send({type:"RESOLVE",sequence,components:preview.assemblyComponents,definitionOnly:preview.evaluationOutcome==="DEFINITION_ONLY"});
        return preview;
      } catch(cause) {
        if(sequence===assemblyPreviewSequence.current && !controller.signal.aborted)assemblyPreviewActor.current?.send({type:"REJECT",sequence,error:String(cause)});
        throw cause;
      }
    },force);
  };
  const commitAssemblyCandidate = async (target:{id:string;versionId:string},key:string,input:Record<string,unknown>,sequence:number) => {
    try {return await api.command(target.id,input);} catch(cause) {
      const failure=cause as {details?:string;message?:string};
      // Expiry/eviction may race the freshness check. Re-evaluate this exact
      // intent once; a changed base or mismatched payload still fails normally.
      if(!/candidate_expired|candidate_missing_or_consumed/.test(`${failure.details??""} ${failure.message??""}`) || sequence!==assemblyPreviewSequence.current)throw cause;
      const refreshed=await currentAssemblyCandidate(target,key,sequence,true);
      if(!refreshed || sequence!==assemblyPreviewSequence.current)throw cause;
      assemblyPreviewActor.current?.send({type:"CONFIRM"});
      return api.command(target.id,refreshed);
    }
  };

  const closeAssemblyCandidate=()=>{
    assemblyDialogLifecycle.current.invalidate();assemblyCandidate.current.invalidate();
    setReplacingGroupMember(undefined);setFeatureSelection(undefined);store.setActiveTool("select","once");
    assemblyPreviewActor.current?.send({type:"CANCEL",sequence:assemblyPreviewSequence.current});
    assemblyPreviewAbort.current?.abort();assemblyPreviewSequence.current+=1;assemblyPreviewID.current=undefined;
    viewport.current?.clearCommandPreview();setAssemblyPreviewEvaluation(undefined);setReplacingAssemblyReference(undefined);setRemovedAssemblySupports(new Set());
    setReconnectError(undefined);setAssemblyDefinitionDirty(false);setEditingAssemblyConstraint(undefined);setPendingAssemblyConstraint(undefined);
  };
  const closeCommandPanels=(nextCommand?:string)=>{
    setContainerTargets(undefined);
    setDeleteTargets(undefined);
    setSketchDiagnosticsOpen(false);
    setOffsetEditor(undefined);
    setRepairComparison(undefined);
    if(nextCommand&&!nextCommand.startsWith('sketch.')&&!nextCommand.startsWith('view.')&&nextCommand!=='tool.select'){setSolidSketchWorkflow(undefined);setCreatingSolidSketch(false);}
    setPinnedRevision(undefined);setShapeQualityOpen(false);viewport.current?.showShapeQuality();
    setMeasurementEditor(undefined);viewport.current?.showMeasurement();
    sketchCreationScope.current.cancel();
    setStaticInterferenceOpen(false);setSpatialEditor(undefined);viewport.current?.setSectionEdit();viewport.current?.showStaticInterference();
    closeAssemblyCandidate();stopConflictAnalysis();viewport.current?.showRemainingMotion();
    if(nextCommand!=="dmu.apply"||!motionDisplay)motionPanel.current?.closeCommand();
    setFeatureMove(undefined);setConflictOpen(false);setDependencyOpen(false);setSupportSketch(undefined);setSketchInsertion(undefined);setSolidEditor(undefined);setGeometryEditor(undefined);setBooleanDialog(undefined);setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setDatumPreview(undefined);
    setFeatureSelection(undefined);setNewPartTarget(undefined);
    setPropertyTargets(undefined);setReplacementOpen(false);setReplacementPreview(undefined);
    setInsertOpen(false);setPatternOpen(false);setVersionOpen(false);setShareResource(undefined);
    setParameterManagerOpen(false);setPublicationManagerOpen(false);setDesignAssociationOpen(false);setExternalParameterID(undefined);
    setEditingParameterID(undefined);setEditingPublication(undefined);
    setEditingContextInput(undefined);setDesignInputsOpen(false);
  };
  // The same Workbench component serves tab clicks and native POP navigation.
  // Command forms/previews belong to their host; safe view/edit state remains
  // in DocumentSessions and authoritative in-flight receipts stay intact.
  useLayoutEffect(() => {
    commandRegistry.cancel(); closeCommandPanels();
    store.setActiveTool("select", "once");
  }, [documentID]);
  const saveMeasurement=async(definition:Measurement,action='SAVE_MEASUREMENT')=>{
    if(!view||!canEditRoot)throw new Error('当前文档不可编辑');
    await viewport.current?.settleAssemblyInteraction();
    const updated=await command.mutateAsync(()=>api.command(view.document.id,{type:action,versionId:view.document.versionId,measurement:definition,measurementId:definition.id}));
    await refresh(updated);
  };
  const saveSpatial=async(definition:SpatialAnalysis,signal?:AbortSignal)=>{
    if(!view?.product||!canEditRoot)return;
    await viewport.current?.settleAssemblyInteraction();if(signal?.aborted)return;
    const input={type:'SAVE_SPATIAL_ANALYSIS',versionId:view.document.versionId,spatialAnalysis:definition};
    const preview=await api.previewCommand(view.document.id,input,signal);if(signal?.aborted)return;
    if(!preview.previewId)throw new Error('分析未完成，请重新分析。');
    const updated=await api.command(view.document.id,{...input,previewId:preview.previewId});await refresh(updated);
    if(!signal?.aborted)setSpatialEditor({kind:definition.kind==='BAND'?'DISTANCE':definition.kind,id:definition.id});
  };
  const openObjectProperties=(selections?:import("../../types").SelectionItem[])=>{
    if(!view)return;
    const selected=selections??useWorkbenchStore.getState().selections;
    setPropertyTargets((selected.length?selected:[undefined]).map(selection=>propertyEditorTarget(view,editingView,selection,activeInstancePath,canEdit,canEditRoot)));
  };
  const treeActions:StructureActions={
onInsertAfter:(node,type)=>{
 if(!editingView?.part||!canEdit||command.isPending||store.activeSketchID||node.documentId!==editingView.document.id||(node.selection?.occurrencePath??"")!==(activeInstancePath??"")||!node.capabilities?.includes("INSERT_AFTER"))return;
 const anchor=editingView.part.features.find(f=>f.id===node.entityId);if(!anchor)return;
 const insertion={context:contextScopeForView(editingView),intentId:randomUUID(),afterFeatureId:anchor.id,bodyId:anchor.bodyId!,versionId:editingView.document.versionId,occurrencePath:activeInstancePath,label:`${editingView.part.bodies.find(b=>b.id===anchor.bodyId)?.name} / ${anchor.name}`};
 if(!["FILLET","CHAMFER","DRAFT","SHELL","DELETE_FACE","MERGE_FACES","REPLACE_FACE","SPLIT_FACE","SPLIT_BODY"].includes(type)&&!canCreateHistorical)return;
 if(position&&position.afterFeatureId!==anchor.id)setPosition(undefined);
 closeCommandPanels();endHistoryResult();store.setSelection(null);
 if(type==="SKETCH"){setSketchInsertion(insertion);return;}
 if(type==="EXTRUDE_ADD"||type==="EXTRUDE_REMOVE"){
   const operation=type==="EXTRUDE_ADD"?"ADD":"REMOVE";
   setSolidEditor({feature:{id:"",type:"LINEAR_EXTRUDE",profile:anchor.sketch?anchor.id:undefined,profileSelection:anchor.sketch?{mode:"REGIONS",regionIds:defaultRegionIDs(editingView.sketchAnalyses?.[anchor.id])}:undefined,bodyId:anchor.bodyId,operation,length:10,extent:"FINITE",reversed:defaultSolidReversed("LINEAR_EXTRUDE",operation)},insertion});return;
 }
 if(type==="SOLID_PATTERN"||type==="MIRROR"){
   const mirror=type==="MIRROR";
   setSolidEditor({insertion,feature:{id:"",type:"SOLID_PATTERN",bodyId:anchor.bodyId,operation:"ADD",pattern:{id:"",kind:mirror?"MIRROR":"LINEAR",count:mirror?2:6,spacing:mirror?0:10,distribution:"FIXED_STEP",origin:[0,0,0],direction:[1,0,0],sourceKind:"AUTO",source:{bodyId:anchor.bodyId!,featureId:""}}}});return;
 }
 if(type==="SWEEP"){setSolidEditor({feature:{id:"",type,bodyId:anchor.bodyId,operation:"ADD",sweep:{path:{sketchId:"",entityIds:[]},frameMode:"CORRECTED_FRENET",cornerMode:"MITER"}},insertion});return;}
 if(type==="REVOLVE"||type==="HOLE"||type==="LOFT"){
   const feature:Feature=type==="HOLE"?{id:"",type,bodyId:anchor.bodyId,operation:"REMOVE",extent:"BLIND",diameter:5,depth:10,reversed:true}:type==="LOFT"?{id:"",type,bodyId:anchor.bodyId,operation:"ADD",sections:[]}: {id:"",type,bodyId:anchor.bodyId,operation:"ADD",profile:anchor.sketch?anchor.id:undefined,profileSelection:anchor.sketch?{mode:"REGIONS",regionIds:defaultRegionIDs(editingView.sketchAnalyses?.[anchor.id])}:undefined,angle:360,extent:"FINITE"};
   setSolidEditor({feature,insertion});return;
 }
 setSolidEditor({feature:defaultModifierFeature(type,anchor.bodyId),insertion});
},
onMove:(node,nodes)=>{
 const organized=nodes?.length?nodes:[node];
 if(editingView?.part&&canEdit&&!command.isPending&&organized.every(n=>n.documentId===editingView.document.id&&n.capabilities?.includes('MOVE')&&organizationalNode(n))){closeCommandPanels();setContainerTargets({targets:organized.map(objectDeleteTarget)});return}
 if(!editingView?.part||!canEdit||command.isPending||store.activeSketchID||node.documentId!==editingView.document.id||(node.selection?.occurrencePath??"")!==(activeInstancePath??"")||!node.capabilities?.includes("MOVE")||!node.definitionDigest)return;
 const targets=nodes?.length?nodes:[node];
 if(targets.some(n=>n.documentId!==node.documentId||(n.selection?.occurrencePath??"")!==(activeInstancePath??"")||!n.capabilities?.includes("MOVE")||!n.definitionDigest))return;
 const features=consecutiveSolidFeatures(editingView.part.features,targets.map(n=>n.entityId!));
 if(!features)throw new CommandInputError("请选择同一实体中连续的实体特征，包含区间内的抑制项。");
 if(!editingView.featureOrderDigest)throw new CommandInputError("模型顺序已更新，请刷新后重试。");
 closeCommandPanels();endHistoryResult();setFeatureMove({features,digests:Object.fromEntries(targets.map(n=>[n.entityId!,n.definitionDigest!])),orderDigest:editingView.featureOrderDigest});
},
onProperties:node=>{
  const selected=useWorkbenchStore.getState().selections;
  const selections=node.selection&&selected.some(s=>selectionKey(s)===selectionKey(node.selection!))?selected:node.selection?[node.selection]:undefined;
  openObjectProperties(selections);
},
onViewResult:async(node,asWork,operation)=>{
              if(!editingView?.part||node.documentId!==editingView.document.id||(node.selection?.occurrencePath??"")!==(activeInstancePath??"")||!node.entityId||solidEditor||booleanDialog||datumEditor||store.activeSketchID||command.isPending)return;
              if(asWork){
                const anchor=editingView.part.features.find(f=>f.id===node.entityId);
                if(!allowWorkPosition||!anchor?.bodyId||anchor.suppressed||anchor.evaluationStatus||node.presentationRole==="INPUT_REFERENCE"||!node.capabilities?.includes("INSERT_AFTER"))return;
                closeCommandPanels();endHistoryResult();store.setSelection(null);
                setPosition({documentId:node.documentId,versionId:editingView.document.versionId,afterFeatureId:anchor.id,bodyId:anchor.bodyId});
                return;
              }
              setPosition(undefined);
              const generation=++historyGeneration.current;
              await api.getFeatureInput(node.documentId,{versionId:editingView.document.versionId,featureId:node.entityId,resultStage:true}).then(result=>{
                if(historyGeneration.current!==generation||(operation&&!operation.current))return;
                viewport.current?.clearCommandPreview();setFeatureInputs([result.artifact]);setHistoryResult(String(node.entityId));
              }).catch(error=>{if(historyGeneration.current===generation&&(!operation||operation.current))operationFeedback(error,"查看步骤结果");});
            },
onOpenSplit:node=>{
  if(!node.instancePath?.canonical||!node.documentId||node.instancePath.rootDocumentId!==documentID)return
  changePartition({path:node.instancePath,documentId:node.documentId,ratio:partition?.ratio??.5,axis:partition?.axis??"columns"})
},
onOpenDocumentTab:async(node,operation) => {
              const targetDocumentId = node.kind === "INSTANCE" ? node.documentId : node.sourceDocumentId;
              if (targetDocumentId) await openDocumentTab(targetDocumentId, client, api.openDocument, path=>{if(!operation||operation.current)navigate(path);})
                .catch((error: Error) => {if(!operation||operation.current)operationFeedback(error,"操作");});
            },
onActivate:async(node,operation) => {
 if(node.kind==='GEOMETRICAL_SET'&&node.entityId&&node.documentId===editingView?.document.id){setEditSession(current=>current?withWorkingGeometricalSet(current,node.entityId!,editingView?.part?.geometricalSets??[]):current);return}
 if(node.kind==='MOTION_RESULT'){if(motionCommandActive||motionDisplay)return;setMotionSession(documentID);await motionPanel.current?.execute('result',node.entityId);return}
 if(node.kind==="JOINT_EXPANSION"||node.kind==="ASSEMBLY_GROUP_MEMBER_REFERENCE"){if(!motionDisplay)await commandRegistry.execute("tree.edit",{payload:{node}});return}
 if(node.kind==="MECHANISM"||node.kind==="MECHANISM_REFERENCE"){setMotionSession(documentID);motionPanel.current?.execute("enter",node.entityId);return}
 if(kinematicKinds.includes(node.kind??"")){if(!motionDisplay)await commandRegistry.execute("tree.edit",{payload:{node}});return}
              if (node.kind === "BODY" && node.documentId === editingView?.document.id && node.bodyId) {
                setEditSession((current) => current ? withWorkingBody(current, node.bodyId!) : current);
                return;
              }
              if (node.kind === "ASSEMBLY_CONSTRAINT" && node.entityId) {
                const constraint = editingView?.product?.constraints?.find((candidate) => candidate.id === node.entityId);
                if (constraint) openAssemblyConstraintEditor(constraint);
                return;
              }
              if (node.capabilities?.includes("EDIT")) { await commandRegistry.execute("tree.edit",{payload:{node}}); return; }
              if (node.documentId && ["PART", "PRODUCT", "INSTANCE"].includes(node.kind ?? "")) {
                await activateDocumentNode(node,operation); return;
              }
              if (!canEdit || !node.selection || !editingView) return;
              if (node.selection.kind === "sketch") {
                const feature=editingView.part?.features.find((candidate)=>candidate.id===node.selection!.id);
                if(feature?.sketch && ["FAILED_SUPPORT","BLOCKED"].includes(feature.sketch.support.status??"")){closeCommandPanels();setSupportSketch(feature);return;}
  const localPlane=feature?featureSketchPlane(editingView,feature):undefined;
                const plane=localPlane?occurrenceSketchPlane(localPlane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation):undefined;
                if(feature&&plane)store.beginSketch(feature.id,plane);
              } else if (node.selection.kind === "sketch-constraint") viewport.current?.editDimension(node.selection);
            },
onEdit:(node,operation) => {
 if(node.documentId&&node.entityId)requestTreeReveal(documentSessions,documentID,{documentId:node.documentId,entityId:node.entityId,kind:node.kind,occurrence:node.instancePath?.canonical,reason:"EDIT"});
 if(node.kind==='REFERENCE_POINT'&&node.entityId){closeCommandPanels();setReferenceEditor({kind:'point',id:node.entityId});return;}
 if(node.kind==='GEOMETRICAL_SET'&&node.entityId){const set=editingView?.part?.geometricalSets?.find(s=>s.id===node.entityId);if(set){closeCommandPanels();setGeometricalSetEditor({id:set.id,name:set.name,parentId:set.parentId??''})}return;}
 if(view&&node.kind==='MEASUREMENT'&&node.documentId===view.document.id){const m=measurements(view).find(m=>m.id===node.entityId);if(m){closeCommandPanels();setMeasurementEditor({kind:m.kind,id:m.id})}return;}

 if(node.kind==="SPATIAL_ANALYSIS"&&node.documentId===view?.document.id){const a=view?.product?.spatialAnalyses?.find(a=>a.id===node.entityId);if(a){closeCommandPanels();setSpatialEditor({kind:a.kind==="BAND"?"DISTANCE":a.kind,id:a.id});setStaticInterferenceOpen(a.kind==="CLASH")}return;}
 if((node.kind==="MECHANISM"||node.kind==="MECHANISM_REFERENCE")&&node.entityId){
  setMotionSession(documentID);return motionPanel.current?.execute("enter",node.entityId,operation);
 }
 if(node.kind==="SKETCH"&&node.entityId){
  const feature=editingView?.part?.features.find(candidate=>candidate.id===node.entityId);
  if(feature?.sketch && ["FAILED_SUPPORT","BLOCKED"].includes(feature.sketch.support.status??"")){closeCommandPanels();setSupportSketch(feature);return;}
  const localPlane=feature&&editingView?featureSketchPlane(editingView,feature):undefined;
  if(localPlane)store.beginSketch(node.entityId,occurrenceSketchPlane(localPlane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));
  return;
 }
 if(node.kind==="CONTEXT_INPUT"&&node.entityId){
  const input=editingView?.part?.contextInputs?.find(input=>input.id===node.entityId);
  if(input)setEditingContextInput({id:input.id,name:input.name,required:Boolean(input.required)});
  return;
 }
 if(node.kind==='ASSEMBLY_GROUP_MEMBER_REFERENCE'){
  if(node.selection?.mechanismId){setMotionSession(documentID);void motionPanel.current?.execute('edit-relation',node.selection.ownerEntityId,operation)}else{const group=editingView?.product?.constraints?.find(c=>c.id===node.selection?.ownerEntityId);if(group)openAssemblyConstraintEditor(group)}
  return;
 }

 if(node.kind==="JOINT_EXPANSION"){setMotionSession(documentID);void motionPanel.current?.execute("edit-relation",node.entityId,operation);return}
 if(kinematicKinds.includes(node.kind??"")){setMotionSession(documentID);motionPanel.current?.execute("edit",node.entityId,operation);return}
              if (node.kind === "ASSEMBLY_CONSTRAINT" && node.entityId) {
                const constraint = editingView?.product?.constraints?.find((candidate) => candidate.id === node.entityId);
                if (constraint) openAssemblyConstraintEditor(constraint);
              } else if (node.selection?.kind === "sketch-constraint") viewport.current?.editDimension(node.selection);
              else if (node.kind === "PARAMETER" && node.entityId) openParameterEditor(node.entityId);
 else if((node.kind==="PLANE"||node.kind==="DATUM_AXIS")&&node.entityId){const input=editingView?.part?.contextInputs?.find(p=>p.target.kind==='DATUM'&&p.target.targetId===node.entityId);if(input&&view?.product?.contextBindings?.some(b=>b.owningInstancePath.canonical===activeInstancePath&&b.contextInputId===input.id)){setDesignAssociationOpen(true);return;}const datum=node.kind==='PLANE'?editingView?.part?.datumPlanes.find(p=>p.id===node.entityId):editingView?.part?.datumAxes?.find(p=>p.id===node.entityId);if(datum?.construction){closeCommandPanels();setReferenceEditor({kind:node.kind==='PLANE'?'plane':'line',id:node.entityId});return;}setEditingDatumId(node.entityId);setDatumEditor(node.kind==="PLANE"?"plane":"axis");}
              else if (node.kind === "PUBLICATION" && node.entityId) openPublicationEditor(node.entityId,"PART");
              else if (node.kind === "PRODUCT_PUBLICATION" && node.entityId) openPublicationEditor(node.entityId,"PRODUCT");
              else openFeatureEditor(node);
            },
onCreatePart:(node) => {
			  if (node.documentType !== "PRODUCT") return;
			  newPartForm.resetFields(); setNewPartTarget(node);
			},
onReferenceMode:async(node, mode, operation) => {
			  const segment = node.instancePath?.segments.at(-1);
			  if (!segment) return;
              if(mode==='ADOPT_PINNED'){
                const owner=segment.ownerDocumentId===view?.document.id?view:await api.getDocument(segment.ownerDocumentId);
                if(operation&&!operation.current)return;
                if(!owner || owner.document.versionId!==segment.ownerVersionId)throw new CommandInputError("所属装配已有新版，请打开所属装配核对版本");
                closeCommandPanels();setPinnedRevision({owner,target:segment});return;
              }
              command.mutate(() => api.setReferenceMode(segment.ownerDocumentId, segment.instanceId, mode), {
			    onSuccess: async (updated) => {
			      client.setQueryData(queryKeys.document(updated.document.id), updated);
			      await client.invalidateQueries({ queryKey: queryKeys.document(documentID) });
			    },
			  });
			},
onReconnect:(node) => {
 if(node.kind==="SKETCH"&&node.documentId===editingView?.document.id&&canEdit){const f=editingView?.part?.features.find(f=>f.id===node.entityId);if(f?.sketch){store.endSketch();setSupportSketch(f);}return;}

              if (node.kind === "SKETCH_EXTERNAL_GEOMETRY" && node.entityId && node.ownerEntityId && editingView) {
                const feature = editingView.part?.features.find((candidate) => candidate.id === node.ownerEntityId);
                const localPlane = feature ? featureSketchPlane(editingView, feature) : undefined;
                const plane = localPlane ? occurrenceSketchPlane(localPlane, activeResolvedInstance?.translation, activeResolvedInstance?.rotation) : undefined;
                if (plane) store.beginSketch(node.ownerEntityId, plane);
                store.setActiveTool("sketch.project", "once");
                viewport.current?.beginExternalReconnect(node.entityId);
                return;
              }
            },
onDetach:(node) => {
              if (node.kind === "CONTEXT_REFERENCE" && node.entityId && node.documentId) {
                command.mutate(() => api.detachContextReference(node.documentId!, node.entityId!));
                return;
              }
              if(node.kind==="SKETCH_OFFSET_DEFINITION"&&node.ownerEntityId&&node.entityId){editSketch(node.ownerEntityId,[{type:"DETACH_OFFSET",offsetId:node.entityId}]);return;}
              if (node.kind === "SKETCH_EXTERNAL_GEOMETRY" && node.ownerEntityId && node.entityId)
                editSketch(node.ownerEntityId, [{type:"DETACH_EXTERNAL_GEOMETRY", externalId:node.entityId}]);
            },
onUpdate:(node) => updateAssemblyConstraints("UPDATE_ASSEMBLY_CONSTRAINTS", node),
onRefresh:(node) => {
 if(["ASSEMBLY_CONSTRAINT", "ASSEMBLY_CONSTRAINT_SET"].includes(node.kind??"")){updateAssemblyConstraints("REFRESH_ASSEMBLY_CONSTRAINTS", node);return;}
 if(view&&node.documentId===view.document.id&&['MEASUREMENT','MEASUREMENT_GROUP','SPATIAL_ANALYSIS','SPATIAL_ANALYSIS_GROUP'].includes(node.kind??'')){
 const targetKind=node.kind?.startsWith('MEASUREMENT')?'MEASUREMENT':'SPATIAL_ANALYSIS';
 command.mutate(()=>api.command(view.document.id,{type:'UPDATE_DERIVED',versionId:view.document.versionId,targetKind,targetId:node.entityId}));return;}
              if (node.kind === "CONTEXT_REFERENCE" && node.documentId) {
                command.mutate(() => api.updateReferences(node.documentId!));
                return;
              }
              if (node.kind === "CONTEXT_BINDING" && node.documentId && node.documentId === editingView?.document.id) {
                const plan = productUpdatePlan.data;
                command.mutate(() => plan && node.documentId === documentID ? api.acceptProductUpdatePlan(documentID, plan.digest) : api.updateReferences(node.documentId!));
              }
            },
onDelete:deleteTreeNodes,
onToggleVisibility:(node,scope)=>{
              const action = treeVisibilityAction(node, editSession);
              if (!action || action.scope !== scope) throw new Error("显示上下文已变化，请重新选择。");
              if (scope === "DEFINITION" && node.documentId && node.entityId) {
                command.mutate(() => api.command(node.documentId!, {type:"SET_DEFINITION_VISIBILITY",targetKind:node.kind,
                  targetId:node.entityId,axis:node.axis,ownerEntityId:node.ownerEntityId,visible:!(node.definitionVisible ?? node.localVisible ?? true)}));
                return;
              }
              if (scope === "OCCURRENCE" && view?.document.type === "PRODUCT" && node.instancePath && node.entityId) {
                command.mutate(() => api.command(view.document.id, {type:"SET_OCCURRENCE_VISIBILITY",instancePath:node.instancePath,
                  targetKind:node.kind,targetId:node.entityId,visibilityMode:action.mode}));
                return;
              }
              throw new Error("显示目标当前不可用，请重新选择。");
            },
onToggleSuppression:(node)=>{
              if(node.kind==="SKETCH_OFFSET_DEFINITION"&&node.documentId===editingView?.document.id&&node.ownerEntityId){const offset=editingView?.part?.features.find(f=>f.id===node.ownerEntityId)?.sketch?.offsets?.find(o=>o.id===node.entityId);if(offset)editSketch(node.ownerEntityId,[{type:"EDIT_OFFSET",offsetId:offset.id,offset:{...offset,suppressed:!offset.suppressed}}]);return;}
              if(node.kind==="SKETCH_PATTERN_DEFINITION"&&node.documentId===editingView?.document.id&&node.ownerEntityId){
                const pattern=editingView?.part?.features.find(f=>f.id===node.ownerEntityId)?.sketch?.patterns?.find(p=>p.id===node.entityId);
                if(pattern)editSketch(node.ownerEntityId,[{type:"EDIT_PATTERN",patternId:pattern.id,pattern:{...pattern,suppressed:!pattern.suppressed}}]);return;
              }
              if (node.documentId === editingView?.document.id && node.entityId && ["PAD","REVOLVE","FEATURE","SKETCH"].includes(node.kind ?? "") && node.definitionDigest) {
                const feature=editingView?.part?.features.find(f=>f.id===node.entityId);
                if(feature && editingView){
                  const input=featureSuppressionCommand(feature,node.definitionDigest,editingView.document.versionId);
                  closeCommandPanels();
                  command.mutate(()=>api.command(editingView.document.id,input));
                }
                return;
              }
              if(node.kind==="ASSEMBLY_CONSTRAINT"||node.kind==="ASSEMBLY_CONSTRAINT_SET") {
                const constraints=node.kind==="ASSEMBLY_CONSTRAINT"?[node]:node.children??[];
                if(!node.documentId)return;
                assemblyPreviewActor.current?.send({type:"CANCEL",sequence:assemblyPreviewSequence.current});
                assemblyPreviewAbort.current?.abort();assemblyPreviewSequence.current+=1;viewport.current?.clearCommandPreview();assemblyPreviewID.current=undefined;
                command.mutate(()=>api.command(node.documentId!,{type:"SET_ASSEMBLY_CONSTRAINT_STATE",constraintIds:constraints.flatMap(c=>c.entityId?[c.entityId]:[]),suppressed:!constraints.every(c=>c.suppressed)}));
                return;
              }
              const leaves:SpecificationTreeNode[]=[];const visit=(item:SpecificationTreeNode)=>{if(item.kind==="SKETCH_ENTITY"||item.kind==="SKETCH_CONSTRAINT")leaves.push(item);else item.children?.forEach(visit);};visit(node);
              const targetState=!leaves.every((item)=>item.suppressed);const bySketch=new Map<string,SketchOperation[]>();
              for(const item of leaves){if(!item.ownerEntityId||!item.entityId)continue;const operations=bySketch.get(item.ownerEntityId)??[];
                operations.push(item.kind==="SKETCH_ENTITY"?{type:"UPDATE_ENTITY_SUPPRESSION",entityId:item.entityId,suppressed:targetState}
                  :{type:"UPDATE_CONSTRAINT_SUPPRESSION",constraintId:item.entityId,suppressed:targetState});bySketch.set(item.ownerEntityId,operations);}
              for(const [sketchID,operations] of bySketch)editSketch(sketchID,operations);
            },
onToggleConstruction:(node)=>{
              if(!node.ownerEntityId||!node.entityId)return;
              editSketch(node.ownerEntityId,[{type:"UPDATE_ENTITY_ROLE",entityId:node.entityId,
                role:node.role==="CONSTRUCTION"?"PROFILE":"CONSTRUCTION"}]);
            }
  };
  const executeTree=(action:keyof StructureActions,payload:StructureInvocation)=>{void commandRegistry.execute(structureCommandIDs[action],{payload}).catch(error=>operationFeedback(error,"命令"));};
  const analysisMechanism=motionOpen?view?.product?.kinematics?.mechanisms.find(m=>m.id===mechanismDefinition?.id):undefined;
  useEffect(()=>{setMechanismAnalysisOpen(false)},[view?.document.id,analysisMechanism?.id]);
  const currentSolidItems=(values:readonly SelectionItem[])=>values.filter(s=>
    (s.ownerDocumentId??s.documentId)===editingView?.document.id&&
    (s.versionId??s.snapshotScope?.revisionId)===editingView?.document.versionId&&
    (s.instancePath?.canonical??s.occurrencePath??"")===(activeInstancePath??"")&&(!activeInstancePath||s.contextVariantKey===featureOccurrenceContext?.contextVariantKey&&
    (s.instancePath?.rootDocumentId??s.rootDocumentId)===documentID));
  const commandFormActive=Boolean(openingInsertedSketch||containerTargets||deleteTargets||shapeQualityOpen||geometryEditor||Boolean(sketchDiagnosticsOpen)||offsetEditor||repairComparison||creatingSolidSketch||referenceEditor||geometricalSetEditor||measurementEditor||staticInterferenceOpen||spatialEditor||sketchInsertion||designInputsOpen||replacementOpen||designAssociationOpen||featureMove||supportSketch||motionCommandActive||conflictOpen||dependencyOpen||solidEditor||booleanDialog||datumEditor||propertyTargets||newPartTarget||insertOpen||patternOpen||versionOpen||shareResource||parameterManagerOpen||publicationManagerOpen||externalParameterID||editingParameterID||editingPublication||editingContextInput||pendingAssemblyConstraint||editingAssemblyConstraint);
  const configuredToolbars=useWorkbenchCommandRegistration(commandRegistry,{createDrawing,beginInputSelection,
    routeCreation:id=>{
      if(!work)return;
      const type=historicalCommand(id,!!work.anchor.sketch);
      if(type===undefined)return;
      if(!type||!workStage.isSuccess||store.activeSketchID||command.isPending)return false;
      return ()=>treeActions.onInsertAfter?.(work.node,type);
    },openShapeQuality:()=>{closeCommandPanels();store.setActiveTool("select","once");setShapeQualityOpen(true)},shapeQualityOpen,openMeasurement:kind=>setMeasurementEditor({kind}),measurementKind:measurementEditor?.kind,measurementAllowed:!activeInstancePath&&!motionOpen&&!motionDisplay&&!motionPosePreview&&!replacementPreview&&!motionCommandActive&&!motionMutation.isPending,openSpatialAnalysis:kind=>{closeCommandPanels();setSpatialEditor({kind});setStaticInterferenceOpen(kind==="CLASH")},staticInterferenceAllowed:!motionOpen&&!motionDisplay&&!motionPosePreview&&!replacementPreview&&!motionCommandActive&&!motionMutation.isPending,setDeveloperOpen,openProperties:()=>openObjectProperties(),openOptions:globalOptions?.open,prepareAssemblyMove:async()=>{const owner=motionPanel.current?.motionSession();if(owner)await owner.prepareSpatial()},setMechanismAnalysisOpen,mechanismId:analysisMechanism?.id,setMotionOpen,motionOpen,motionCommandEnabled:action=>motionPanel.current?.enabled(action)??false,onMotionCommand:(action,operation)=>{motionPanel.current?.execute(action,undefined,operation)},treeActions,closePanels:closeCommandPanels,toolContinuation:Boolean(pendingAssemblyConstraint||editingAssemblyConstraint),
    openGeometryFeature:kind=>{closeCommandPanels();store.setActiveTool("select","once");const feature=defaultGeometricFeature(kind);const selectedSet=editingView?.part?.geometricalSets?.find(s=>s.id===store.selection?.entityId);if(!geometryBodyKind(kind))feature.geometricalSetId=workingGeometricalSetID??selectedSet?.id;setGeometryEditor({feature})},openReferenceElement:kind=>{closeCommandPanels();setReferenceEditor({kind});},openGeometricalSet:()=>{closeCommandPanels();setGeometricalSetEditor({name:"",parentId:""});},setDesignAssociationOpen,setDesignInputsOpen,openReplaceInstance:(id)=>{setReplacementInstanceId(id??store.selection?.instanceId);setReplacementOpen(true)},spatialAnalysisKind:spatialEditor?.kind,openSketchDiagnostics:auto=>{store.setActiveTool("select","once");setSketchDiagnosticsOpen(auto?"auto":"diagnostics")},formActive:commandFormActive,store,editingView,view,canEdit,canEditRoot,command,selectedNamingIssue,conflictOpen,dependencyOpen,setDependencyOpen,moveReceiptPending,workingBodyID,treeNodes,viewport,startSketch,finishSketch,normalToSelection,openSolidFeature,deleteTreeNodes,executeHistory,setConflictOpen,setParameterManagerOpen,setPublicationManagerOpen,setInsertOpen,setPatternOpen,setVersionOpen,setShareResource,setSolidEditor,setBooleanDialog,setDatumEditor,setEditingDatumId,showMessage:text=>{void message.info(text);}},toolbarCatalog.data,
    commandFacts,
    JSON.stringify([documentID,activeID,editSession?.activationGeneration,workingBodyID,workingGeometricalSetID]));


  // A successful domain command replaces the revision and closes its old
  // editor. Start the next invocation only after the new snapshot is active.
  useEffect(()=>{
    if(!repeatAfter)return;
    const doc=editingView?.document;
    if(doc?.id!==repeatAfter.document||activeInstancePath!==repeatAfter.path||
        doc.versionId!==repeatAfter.previous&&doc.versionId!==repeatAfter.revision){setRepeatAfter(undefined);return;}
    if(doc.versionId!==repeatAfter.revision||command.isPending||solidEditor)return;
    setRepeatAfter(undefined);
    if(!commandFormActive)void commandRegistry.execute(repeatAfter.id,{payload:{repeat:true}}).catch(error=>operationFeedback(error,"连续创建"));
  },[repeatAfter,editingView?.document.versionId,editingView?.document.id,activeInstancePath,command.isPending,solidEditor,commandFormActive]);
  const selected = selectedFeature(editingView ?? {} as DocumentView, store.selection);
  const publishParameter = (parameter: ParameterDefinition) => {
    if (!editingView) return;
    command.mutate(() => api.createPublication(editingView.document.id, {
      semanticPurpose: parameter.label, publicationType: "PARAMETER", targetKind: "PARAMETER", targetId: parameter.parameterId }));
  };
  const openPublicationEditor = (id:string,kind:"PART"|"PRODUCT") => {
    setEditingPublication({id,kind});setPublicationManagerOpen(true);
  };
  const openParameterEditor = (parameterID: string) => {
	const parameter = documentParameters(editingView).find((candidate) => candidate.parameterId === parameterID);
	if (!parameter) return;
	parameterForm.setFieldsValue({key:parameter.displayAlias ?? "",source:parameterSourceText(parameter, parameterInputUnit(parameter,lengthUnit))}); setEditingParameterID(parameterID);
  };
  const boundContextParameter=(id?:string)=>editingView?contextParameterBinding(editingView,id):undefined;
  const parameterDraftSource=Form.useWatch("source",parameterForm),parameterDraftKey=Form.useWatch("key",parameterForm);
 const previewParameter=documentParameters(editingView).find(p=>p.parameterId===editingParameterID);
 let parameterPreviewInput:Record<string,unknown>|undefined;
 try{if(editingParameterID&&editingView&&previewParameter&&previewParameter.role!=="OUTPUT"&&previewParameter.role!=="MEASURED"&&!previewParameter.source.produced&&!boundContextParameter(editingParameterID)&&!previewParameter.source.external&&typeof parameterDraftSource==="string"){
 const parsed=parseParameterSource(parameterEditSource(previewParameter,parameterDraftSource,parameterInputUnit(previewParameter,lengthUnit)),parameterInputUnit(previewParameter,lengthUnit));
 if(parsed.kind==="LITERAL"||parsed.expression)parameterPreviewInput={type:"EDIT_PARAMETER",parameterId:editingParameterID,name:parameterDraftKey?.trim()||previewParameter.key,...(parsed.kind==="LITERAL"?{value:parsed.value,unit:parsed.unit}:{expression:parsed.expression})};
 }}catch{}
 const parameterInputPreview=useFeaturePreview(editingView?.document.id??"",editingView?.document.versionId??"",parameterPreviewInput,undefined,()=>{});
  useOperationFailureNotification(parameterInputPreview.failure,"编辑参数");
  const commitParameterEdit = async () => {
	if (!editingView || !editingParameterID) return;
	const values = await parameterForm.validateFields();
	const current = documentParameters(editingView).find((candidate) => candidate.parameterId === editingParameterID);
    if(current?.source.produced||current?.role==="OUTPUT"||current?.role==="MEASURED"||current?.source.external||boundContextParameter(editingParameterID)){
      await command.mutateAsync(()=>api.command(editingView.document.id,{type:"RENAME_PARAMETER",parameterId:editingParameterID,name:values.key.trim()||current?.key}));
      setEditingParameterID(undefined);return;
    }
    if(current&&values.source===parameterSourceText(current,parameterInputUnit(current,lengthUnit))){
      const name=values.key.trim()||current.key;
      if(name!==(current.displayAlias??current.key))await command.mutateAsync(()=>api.command(editingView.document.id,{type:"RENAME_PARAMETER",parameterId:editingParameterID,name}));
      setEditingParameterID(undefined);return;
    }
	const source = parseParameterSource(current?parameterEditSource(current,values.source,parameterInputUnit(current,lengthUnit)):values.source, current ? parameterInputUnit(current,lengthUnit) : undefined);
	if(!parameterInputPreview.previewId||parameterInputPreview.pending){message.warning("请等待表达式检查成功");return;}
 command.mutate(() => api.command(editingView.document.id, {previewId:parameterInputPreview.previewId,type: "EDIT_PARAMETER", parameterId: editingParameterID,
		name: values.key.trim() || current?.key, ...(source.kind === "LITERAL" ? { value: source.value, unit: source.unit } : { expression: source.expression })}),
		{onSuccess:()=>setEditingParameterID(undefined)});
  };
  const editingParameterDefinition=documentParameters(editingView).find(parameter=>parameter.parameterId===editingParameterID);
  const parameterSourceReadonly=Boolean(editingParameterDefinition?.source.produced)||editingParameterDefinition?.role==="OUTPUT"||editingParameterDefinition?.role==="MEASURED"||Boolean(editingParameterDefinition?.source.external)||Boolean(boundContextParameter(editingParameterID));
  const endInteractionForActivation = () => {
    setDesignAssociationOpen(false);setPublicationManagerOpen(false);setFeatureSelection(undefined);
    viewport.current?.cancelAssemblyInteraction();stopConflictAnalysis();
    assemblyDialogLifecycle.current.invalidate();
    setDatumEditor(undefined);setReferenceEditor(undefined);setGeometricalSetEditor(undefined);setSolidEditor(undefined);setGeometryEditor(undefined); setBooleanDialog(undefined);
    assemblyPreviewActor.current?.send({ type: "CANCEL", sequence: assemblyPreviewSequence.current });
    assemblyPreviewAbort.current?.abort(); assemblyPreviewSequence.current += 1; assemblyPreviewID.current = undefined;
    viewport.current?.clearCommandPreview();
    store.endSketch(); store.setSelection(null);
  };
  const activateDocumentNode = async (node: SpecificationTreeNode,operation?:import("../../cad/command/command-registry").CommandOperation) => {
    if (!view || !node.documentId || !node.documentType ||
        !["PART", "PRODUCT", "INSTANCE"].includes(node.kind ?? "")) return;
    const generation = activationGate.current.begin();
    if (!node.instancePath?.canonical && node.documentId === view.document.id &&
        (node.kind === "PART" || node.kind === "PRODUCT")) {
      endInteractionForActivation();
      activationGate.current.commit(generation, rootEditSession(view, generation), setEditSession);
      return;
    }
    try {
      const prepared = await prepareOccurrenceEditSession({
        host: view,
        node: { kind: node.kind as "PART" | "PRODUCT" | "INSTANCE", documentId: node.documentId,
          documentType: node.documentType as "PART" | "PRODUCT", instancePath: node.instancePath },
        activationGeneration: generation,
        getDesignSession: api.getProductDesignSession,
        getDocument: (id) => client.fetchQuery({ queryKey: queryKeys.document(id), queryFn: () => api.getDocument(id) }),
      });
      if (!activationGate.current.isCurrent(generation)||(operation&&!operation.current)) return;
      client.setQueryData(queryKeys.document(prepared.targetView.document.id), prepared.targetView);
      endInteractionForActivation();
      activationGate.current.commit(generation, prepared.session, setEditSession);
      if(node.entityId)requestTreeReveal(documentSessions,documentID,{documentId:node.documentId,entityId:node.entityId,kind:node.kind,occurrence:node.instancePath?.canonical,expandTarget:true,reason:"ACTIVATE"});
    } catch (error) {
      if (activationGate.current.isCurrent(generation)&&(!operation||operation.current)) {
        operationFeedback(error,"操作");
      }
    }
  };
  const blockedAssociationEntry=productUpdatePlan.data?.rootProductRevisionId===view?.document.versionId?productUpdatePlan.data?.entries?.find(entry=>entry.kind!=="ASSEMBLY_SOLVE"&&entry.currency==="UPDATE_BLOCKED"):undefined;
  const associationUpdateBlocked=!productUpdatePlan.isFetching&&view?.document.type==='PRODUCT'&&(productUpdateFailure||productUpdatePlan.data?.hasUpdates&&!productUpdatePlan.data.canAccept);
  const retryAssociationUpdates=()=>{setProductUpdateFailure(undefined);automaticUpdateSignature.current="";void productUpdatePlan.refetch().finally(()=>setAutomaticUpdateEpoch(value=>value+1));};
  useOperationFailureNotification(associationUpdateBlocked?{diagnostic:productUpdateFailure??blockedAssociationEntry?.diagnostic,diagnosticCode:productUpdateFailure?undefined:blockedAssociationEntry?.diagnosticCode,retry:retryAssociationUpdates,retryLabel:'重试更新'}:undefined,'更新关联零件');
  const drawInputs=useMemo(()=>sketchStage&&sketchStage.sketchId===historicalSketchId&&sketchStage.scopeKey===historicalScopeKey?sketchStage.inputs:[],[sketchStage,historicalSketchId,historicalScopeKey]);
  const showWork=work&&!store.activeSketchID&&!solidEditor&&!sketchInsertion&&!creatingSolidSketch&&!booleanDialog&&!datumEditor?position:undefined;
  const inputBoundary=useMemo(()=>historicalSketchId?{afterFeatureId:historicalSketchId,versionId:editingView!.document.versionId,context:contextScopeForView(editingView!),occurrencePath:activeInstancePath}:(creatingSolidSketch?solidSketchWorkflow?.inputInsertion:undefined)??sketchInsertion??solidEditor?.insertion??showWork,[showWork,historicalSketchId,historicalScopeKey,activeInstancePath,sketchInsertion,solidEditor?.insertion,creatingSolidSketch,solidSketchWorkflow?.inputInsertion]);
  const sameWorkStage=work&&inputBoundary?.afterFeatureId===work.afterFeatureId&&inputBoundary.versionId===position?.versionId;
  const viewportInputs=historicalSketchId?drawInputs:showWork?workStage.data??drawInputs:featureInputs??(sameWorkStage?workStage.data:undefined);
  if (document.isLoading || view && !editSession) return <div className="workbench-loading"><Spin size="large" description="正在打开工作台…" /></div>;
  if (!view) return <Empty description="无法打开文档"><Space><Button onClick={()=>void document.refetch()}>重试</Button><Button onClick={()=>navigate("/",{replace:true})}>返回文档中心</Button></Space></Empty>;

  const assemblyPreviewPending = assemblyPreviewSnapshot.matches("pending");
  const assemblyPreviewFailed = assemblyPreviewSnapshot.matches("failed");
  const supportQueryError=assemblySupportQuery.error??assemblyCapabilityQuery.error??angleAxisQuery.error;
  const unsupportedPair=!editingGroup&&assemblyExactTypes?.length&&!assemblySupportsReady&&assemblyInspection?.supports.every(s=>s.status==='RESOLVED')&&!assemblyTargetSupports?.some(s=>s.constraintEligible!==true);
  const assemblyDialogError=reconnectError??(supportQueryError?engineeringProblem(supportQueryError):undefined)??(unsupportedPair?'所选几何不支持此关系':undefined)??(assemblyPreviewFailed?engineeringProblem({code:assemblyPreviewSnapshot.context.errorCode,message:assemblyPreviewSnapshot.context.error}):undefined);
  const assemblyPreviewFeedback=<AssemblyDialogStatus
    pending={assemblyPreviewPending||assemblySupportQuery.isFetching||assemblyCapabilityQuery.isFetching||angleAxisQuery.isFetching}
    error={assemblyDialogError}
    warning={assemblyPreviewSnapshot.matches('definitionReady')?'计算未完成':undefined}
    onRetry={()=>{if(supportQueryError){void assemblySupportQuery.refetch();void assemblyCapabilityQuery.refetch();if(angleAxis)void angleAxisQuery.refetch()}else invalidateAssemblyDefinition()}}/>;


  const activeTabIDs=new Set(activeTabs.map(tab=>tab.id));
  const visibleToolbars = contextualToolbars(configuredToolbars, activeWorkbench).filter(toolbar=>toolbar.tabIds?.some(id=>activeTabIDs.has(id)));
  const formCommandId=commandFormActive&&store.activeToolID==="select"?commandRegistry.activeCommandId:undefined;
  const activeToolName = visibleToolbars.flatMap((toolbar) => toolbar.items)
    .find((item) => item.commandId === (formCommandId??store.activeToolID))?.name ?? "选择";

  const applicationParams=new URLSearchParams(window.location.search);
  const restoringMechanism=!mechanismDefinition&&!motionAcceptedFrame&&applicationParams.get('application')==='mechanism'?view.product?.kinematics?.mechanisms.find(m=>m.id===applicationParams.get('mechanismId')):undefined;
  const restoringPoses=restoringMechanism?Object.entries(Object.assign({},...restoredApplicationSources(view,restoringMechanism,applicationParams).map(id=>view.product?.kinematics?.mechanisms.find(m=>m.id===id)?.poses??{})) as Record<string,import("../../cad/assembly/motion-study").MotionPose>).map(([instanceId,p])=>({instanceId,...p})):undefined;
  const diagnosticSelections=(entityIds:string[],constraintIds:string[],revision:string):SelectionItem[]=>{
    const feature=editingView?.part?.features.find(f=>f.id===store.activeSketchID);
    if(!editingView||!feature?.sketch||revision!==editingView.document.versionId)return [];
    return [...entityIds,...constraintIds].flatMap(id=>{
      const target=partDependencyTreeNode({entityId:id,ownerFeatureId:feature.id});
      return target?.selection?[target.selection]:[];
    });
  };
  const showDiagnosticItems=(ids:string[],constraints:string[],revision:string,focus:boolean)=>{
    if(!editingView||revision!==editingView.document.versionId)return;
    const selections=diagnosticSelections(ids,constraints,revision);
    const first=ids[0]??constraints[0];
    if(!first||!selections.length)return;
    const target=partDependencyTreeNode({entityId:first,ownerFeatureId:store.activeSketchID});
    store.setSelections(selections);
    if(target)requestTreeReveal(documentSessions,documentID,{documentId:editingView.document.id,entityId:first,ownerEntityId:target.ownerEntityId,occurrence:activeInstancePath,kind:target.kind,reason:"LOCATE"});
    if(focus)viewport.current?.focusSelections(selections);
  };
  return <CommandProvider registry={commandRegistry} catalog={toolbarCatalog.data}><CommandFormContext.Provider value={{select:items=>store.setSelections(items),locate:items=>{store.setSelections(items);viewport.current?.focusSelections(items)}}}><section className="cad-workbench">

    {containerTargets&&editingView?.part&&<PartContainerDialog view={editingView} {...containerTargets} workingSetID={workingGeometricalSetID} onSelectionSession={setFeatureSelection} onClose={()=>{setContainerTargets(undefined);setFeatureSelection(undefined)}} onApply={input=>command.mutateAsync(()=>api.command(editingView.document.id,input))}/>}
    {deleteTargets&&editingView?.part&&<PartDeleteDialog view={editingView} targets={deleteTargets} onClose={()=>setDeleteTargets(undefined)} onLocate={items=>{
      const ids=new Set(items.map(item=>item.id)),values:SelectionItem[]=[];const visit=(nodes:SpecificationTreeNode[])=>{for(const node of nodes){if(node.entityId&&ids.has(node.entityId)&&node.selection)values.push(node.selection);if(node.children)visit(node.children)}};visit(treeNodes);store.setSelections(values);viewport.current?.focusSelections(values);
    }} onApply={plan=>command.mutateAsync(()=>api.deleteNodes(editingView.document.id,deleteTargets,{versionId:plan.versionId,deleteOptions:plan.options,deletePlanDigest:plan.digest}))}/>}
    {pinnedRevision&&<PinnedRevisionDialog {...pinnedRevision} onClose={()=>setPinnedRevision(undefined)} onApply={async updated=>{
      client.setQueryData(queryKeys.document(updated.document.id),updated);
      await client.invalidateQueries({queryKey:queryKeys.document(documentID)});
    }}/>}
    {shapeQualityOpen&&<ShapeQualityPanel onRepair={canEdit&&!activeInstancePath?(kind,inputs)=>{
      closeCommandPanels();store.setActiveTool("select","once");
      const feature=defaultGeometricFeature(kind);feature.geometry!.inputs=inputs;
      if(!geometryBodyKind(kind))feature.geometricalSetId=workingGeometricalSetID;
      setGeometryEditor({feature});
    }:undefined} onLocatePoints={points=>viewport.current?.focusAnalysisPoints(points)} key={view.document.id} view={view} onClose={()=>{setShapeQualityOpen(false);setFeatureSelection(undefined);viewport.current?.showShapeQuality()}} onSelectionSession={setFeatureSelection} onShow={(r,mode,gain)=>viewport.current?.showShapeQuality(r,mode,gain)}/>}
    {measurementEditor&&<MeasurementPanel key={`${view.document.id}:${measurementEditor.kind}:${measurementEditor.id??'new'}`} view={view} kind={measurementEditor.kind} initial={measurements(view).find(m=>m.id===measurementEditor.id)} unit={lengthUnit} seed={store.selections} canSave={canEditRoot} blocked={!!(motionOpen||motionDisplay||motionPosePreview||replacementPreview||motionCommandActive||motionMutation.isPending||activeInstancePath)} onClose={()=>{setMeasurementEditor(undefined);setFeatureSelection(undefined);viewport.current?.showMeasurement();store.setPreselection(null)}} onSelectionSession={setFeatureSelection} onLocate={items=>{store.setSelections(items);viewport.current?.focusSelections(items)}} onShow={r=>viewport.current?.showMeasurement(r)} onSave={saveMeasurement}/>}
    {spatialEditor&&spatialEditor.kind!=='CLASH'&&view.product&&<SpatialAnalysisPanel initializeSection={d=>viewport.current?.initializeSection(d)??d} onSectionSession={s=>viewport.current?.setSectionEdit(s)} onCancelSection={()=>viewport.current?.cancelSectionGesture()??false} positionSection={(s,frame,signal)=>viewport.current!.positionSectionOnSelection(s,frame,signal)} key={`${spatialEditor.id??'new'}:${view.document.versionId}:${spatialEditor.kind}`} view={view} kind={spatialEditor.kind} initial={view.product.spatialAnalyses?.find(a=>a.id===spatialEditor.id)?spatialPathsForView(view,view.product.spatialAnalyses.find(a=>a.id===spatialEditor.id)!):undefined} unit={lengthUnit} seed={store.selections} canSave={canEditRoot} onSave={saveSpatial} blocked={!!(motionOpen||motionDisplay||motionPosePreview||replacementPreview||command.isPending||motionCommandActive||motionMutation.isPending||activeInstancePath)} onClose={()=>{viewport.current?.setSectionEdit();setSpatialEditor(undefined);setFeatureSelection(undefined);store.setSelections([]);store.setPreselection(null);viewport.current?.showSpatialAnalysis()}} onSelectionSession={setFeatureSelection} onLocate={items=>{store.setSelections(items);viewport.current?.focusSelections(items)}} onShow={(r,id)=>viewport.current?.showSpatialAnalysis(r,id)??false} onPrepare={async()=>{await viewport.current?.settleAssemblyInteraction();viewport.current?.clearCommandPreview()}}/>}
    {staticInterferenceOpen&&view.product&&<StaticInterferencePanel key={`${spatialEditor?.id??"new"}:${view.document.versionId}`} initial={view.product.spatialAnalyses?.find(a=>a.id===spatialEditor?.id)?spatialPathsForView(view,view.product.spatialAnalyses.find(a=>a.id===spatialEditor?.id)!):undefined} canSave={canEditRoot} onSave={saveSpatial} view={view} unit={lengthUnit} seed={store.selections} blocked={!!(motionOpen||motionDisplay||motionPosePreview||replacementPreview||command.isPending||motionCommandActive||motionMutation.isPending||activeInstancePath)} onClose={()=>{setStaticInterferenceOpen(false);setSpatialEditor(undefined);setFeatureSelection(undefined);store.setSelections([]);store.setPreselection(null);viewport.current?.showStaticInterference()}} onSelectionSession={setFeatureSelection} onLocate={items=>{store.setSelections(items);viewport.current?.focusSelections(items)}} onShow={(r,i,isolate)=>viewport.current?.showStaticInterference(r,i,isolate)??false} onPrepare={async()=>{await viewport.current?.settleAssemblyInteraction();viewport.current?.clearCommandPreview();}}/>}
    {mechanismAnalysisOpen&&analysisMechanism&&view.product&&<MechanismAnalysisPanel view={view} selection={store.selection} currentId={analysisMechanism.id} canEdit={["OWNER","EDITOR"].includes(view.document.permission??"")&&!motionCommandActive&&!motionDisplay&&!motionMutation.isPending} onClose={()=>{viewport.current?.showMechanismAnalysis();viewport.current?.showRemainingMotion();setMechanismAnalysisOpen(false)}} onLocate={store.setSelections} onShow={(m,r,j)=>viewport.current?.showMechanismAnalysis(m,r,j)??false} onMotion={showAnalysisMotion} onRepair={(m,j)=>{setMechanismAnalysisOpen(false);void motionPanel.current?.repairJoint(m,j)}}/>}
    {view.product&&<MotionStudyPanel onClash={(report,index)=>{setMotionClash(report?{report,index}:undefined);if(report&&index!==undefined){const pair=report.pairs[index];if(pair){const selections=[pair.firstId,pair.secondId].flatMap(id=>{const body=report.bodies.find(b=>b.id===id);return body?[staticBodySelection(view,body)]:[]});store.setSelections(selections);viewport.current?.focusSelections(selections)}}}} ref={motionPanel} onRepairContext={setMotionRepair} sourceMechanismIds={motionSources.current} onDraft={setMotionDraft} captureViewpoint={()=>viewport.current?.captureMotionViewpoint()} previewViewpoint={(v,documentId)=>{if(!documentId||documentId===view.document.id)viewport.current?.previewMotionViewpoint(v)}} onCommit={async command=>{const updated=await motionMutation.mutateAsync(()=>api.command(view.document.id,command));await refresh(updated);return updated}} active={motionOpen} selection={store.selection} view={view} canEdit={["OWNER","EDITOR"].includes(view.document.permission??"")} onCommandState={setMotionCommandActive} onMechanism={m=>{setMechanismDefinition(m);if(m&&motionOpen&&motionSources.current.at(-1)===m.id){replaceRouteQuery(params=>{params.set("application","mechanism");params.set("mechanismId",m.id);params.set("applicationRevision",view.document.versionId);params.set("mechanismSources",motionSources.current.join(','))})}}} onStatus={setMotionStatus} onSelectionSession={setFeatureSelection} onPreview={setMotionPosePreview} onSave={async (k,baseRevisionId)=>{if(motionMutation.isPending)throw new Error("当前机械装置命令尚未完成");const updated=await motionMutation.mutateAsync(()=>api.command(view.document.id,{type:"SAVE_KINEMATICS",versionId:baseRevisionId??view.document.versionId,kinematics:k}));const created=updated.product?.kinematics?.mechanisms.find(m=>!view.product?.kinematics?.mechanisms.some(v=>v.id===m.id));const acceptedId=created?.id??mechanismDefinition?.id;if(acceptedId&&motionOpen)motionSources.current=[...motionSources.current.filter(id=>id!==acceptedId&&updated.product?.kinematics?.mechanisms.some(m=>m.id===id)),acceptedId];setMechanismDefinition(m=>updated.product?.kinematics?.mechanisms.find(v=>v.id===m?.id));setMotionPosePreview(undefined);await refresh(updated);return updated}} onSwitch={async input=>{
      if(motionMutation.isPending)throw new Error("当前机械装置命令尚未完成");
      input={...input,sourceMechanismIds:input.sourceMechanismIds??motionSources.current.filter(id=>view.product?.kinematics?.mechanisms.some(m=>m.id===id))};
      if(!input.mechanismId&&!["OWNER","EDITOR"].includes(view.document.permission??""))input={...input,sourceMechanismId:undefined,sourceMechanismIds:[]};
      const prepared=await api.prepareMechanismApplication(view.document.id,input);
      if(!["OWNER","EDITOR"].includes(view.document.permission??"")){motionSources.current=input.mechanismId?[...new Set([...(input.sourceMechanismIds??[]),input.mechanismId])]:[];setMotionAcceptedFrame(prepared.instancePoses);return {...prepared,view}}
      const updated=await motionMutation.mutateAsync(()=>api.command(view.document.id,{type:input.mechanismId?"ACTIVATE_MECHANISM":"EXIT_MECHANISM",versionId:input.baseRevisionId,mechanismApplication:input}));
      const m=updated.product?.kinematics?.mechanisms.find(v=>v.id===input.mechanismId);motionSources.current=m?[...new Set([...(input.sourceMechanismIds??[]),m.id])]:[];const poses=m?prepared.instancePoses.map(v=>({instanceId:v.instanceId,...(m.poses?.[v.instanceId]??{translation:v.translation,rotation:v.rotation})})):(updated.product?.instances??[]).map(v=>({instanceId:v.id,translation:v.translation,rotation:v.rotation??[0,0,0,1] as [number,number,number,number]}));setMotionAcceptedFrame(poses);setMechanismDefinition(m);setMotionPosePreview(undefined);setMotionDisplay(undefined);await refresh(updated);
      return {view:updated,baseRevisionId:input.baseRevisionId,mechanism:m,instancePoses:poses}
    }} onApply={async motionApply=>{const updated=await motionMutation.mutateAsync(()=>api.command(view.document.id,{type:"APPLY_MOTION_FRAME",versionId:view.document.versionId,motionApply}));setMotionAcceptedFrame((updated.product?.instances??[]).map(v=>({instanceId:v.id,translation:v.translation,rotation:v.rotation??[0,0,0,1]})));setMechanismDefinition(undefined);setMotionPosePreview(undefined);setMotionDisplay(undefined);store.setSelections([]);await refresh(updated)}} onPlayback={setMotionDisplay} onHighlight={store.setSelections} onClose={()=>{replaceRouteQuery(params=>{for(const key of ["application","mechanismId","mechanismSources","applicationRevision"])params.delete(key)});motionSources.current=[];setMotionAcceptedFrame(undefined);setMotionSession(undefined);setMechanismDefinition(undefined);setMotionPosePreview(undefined);setMotionDisplay(undefined);store.setSelections([])}}/>}
    <WorkbenchLayout treeOpen={treeOpen} onTreeChange={setTreeOpen}
      inspectorOpen={inspectorOpen} onInspectorChange={setInspectorOpen} lightScene={sceneBackgroundIsLight(sceneSettings)}

      commands={<WorkbenchCommands documentSessions={documentSessions} hostDocumentId={documentID} toolbars={visibleToolbars} workbench={activeWorkbench} catalog={toolbarCatalog.data} tabs={activeTabs} />}
      status={<WorkbenchStatus assistantOpen={assistantOpen} onAssistantToggle={!isMockMode?()=>setAssistantOpen(value=>!value):undefined} busy={sketchInteractionBusy} canEdit={motionOpen&&!motionDisplay?canEditRoot:canEdit} selectionCount={store.selections.length}
        sketchActive={!!store.activeSketchID} sketchReceipt={sketchReceipt} onSketchReceiptCheck={()=>void viewport.current?.retrySketchReceipt()} sketchCommand={store.activeSketchID?sketchCommandState:undefined} onSketchAction={action=>viewport.current?.sketchCommandAction(action)}
        toolName={activeToolName} prompt={motionOpen?motionStatus:solidSketchWorkflow&&store.activeSketchID?'结束草图后返回特征定义；已确认的草图修改保留在历史中。':undefined} lengthUnit={lengthUnit} continuous={store.activeToolMode === "continuous"} />}
      tree={<WorkbenchTree key={documentID}
            repairAction={inputRepair&&canEdit&&!motionDisplay?<button type="button" className="tree-repair-action" aria-label={repairLabel} disabled={command.isPending||!!sketchReceipt||!!solidEditor||!!supportSketch||!!datumEditor||!!booleanDialog} onClick={()=>repairProfileRegion()}>{inputRepair.name} · <span>{repairLabel}</span></button>:undefined} documentSessions={documentSessions} hostDocumentId={documentID} nodes={treeNodes} selectedKeys={mountedDrawingKey && !store.selections.length ? [mountedDrawingKey] : treeKeysForSelections(treeNodes, store.selections)}
            ancestorHintKeys={ancestorHintKeysForSelections(treeNodes, store.selections)}
            selectionToken={selectionSetToken(store.selections)}
            editSession={editSession}
            activeDocumentId={activeID}
            activeInstancePath={activeInstancePath}
            workingBodyId={workingBodyID}
            workingGeometricalSetId={workingGeometricalSetID}
            allowHistoricalCreation={canCreateHistorical&&!store.activeSketchID}
            allowWorkPosition={allowWorkPosition&&!store.activeSketchID&&!commandFormActive&&!command.isPending}
            workPosition={work}
            onViewResult={(node,work)=>executeTree("onViewResult",{node,work})}
            onSelect={(nodes) => {
              const selections = [...new Map(nodes.flatMap((node) => node.selection ? [[selectionKey(node.selection), node.selection] as const] : [])).values()];
              if(featureSelection){for(const selection of selections)pickFeatureSelection(selection,featureSelection);return;}
              setMountedDrawingKey(nodes.length === 1 && nodes[0].openDocument ? nodes[0].key : undefined);
              if (!viewport.current?.captureToolSelections(selections)) store.setSelections(selections);
            }}
            onOpenSplit={view.product&&!motionDisplay?node=>executeTree("onOpenSplit",{node}):undefined}
            onOpenDocumentTab={node=>executeTree("onOpenDocumentTab",{node})}
            onActivate={node=>executeTree("onActivate",{node})}
			onEdit={node=>executeTree("onEdit",{node})}
            onMove={(node,nodes)=>executeTree("onMove",{node,nodes})}
            onInsertAfter={store.activeSketchID?undefined:(node,modifierType)=>executeTree("onInsertAfter",{node,modifierType})}
            onProperties={node=>executeTree("onProperties",{node})}
			onCreatePart={node=>executeTree("onCreatePart",{node})}
			onReferenceMode={(node,mode)=>executeTree("onReferenceMode",{node,referenceMode:mode})}
			onReplace={canEditRoot&&!motionOpen?node=>{void commandRegistry.execute("product.replace",{payload:{instanceId:node.entityId}})}:undefined} onReconnect={node=>executeTree("onReconnect",{node})}
			onDetach={node=>executeTree("onDetach",{node})}
            onRefresh={node=>executeTree("onRefresh",{node})}
            onUpdate={node=>executeTree("onUpdate",{node})}
            onHover={(node) => store.setPreselection(node?.selection ?? null)} onDelete={nodes=>executeTree("onDelete",{nodes})}
            onToggleVisibility={(node,scope,mode)=>executeTree("onToggleVisibility",{node,scope,visibilityMode:mode})}
            onToggleSuppression={node=>executeTree("onToggleSuppression",{node})}
            onToggleConstruction={node=>executeTree("onToggleConstruction",{node})} />}
      inspector={<WorkbenchInspectorPanel documentID={motionDisplay?documentID:activeID} view={motionDisplay?.view??editingView??view} selection={store.selection}
        feature={selected} workbench={activeWorkbench} sketchPlane={store.sketchPlane} activeTool={store.activeToolID}
        onEditParameter={openParameterEditor} onEditPublication={openPublicationEditor}
        navigationProfile={navigationProfile} canRestore={canEdit && !command.isPending}
        onRestore={(entry) => command.mutate(() => api.restore(activeID, entry.versionId))} />}>
        <AssemblyConflictPanel open={conflictOpen} pending={conflictPending} report={conflictReport}
          current={Boolean(conflictContextCurrent&&editingView&&assemblyConflictCurrent(conflictReport,editingView.document.id,editingView.document.versionId))}
          error={conflictError} canEdit={canEdit&&!command.isPending} view={editingView} evidence={engineeringEvidence.evidence} motionStatus={engineeringEvidence.status} motionError={engineeringEvidence.error} onRefreshMotion={()=>void engineeringEvidence.refresh()} onCancelMotion={engineeringEvidence.cancel}
          onMotion={showAnalysisMotion}
          selectedInstanceId={editingView&&store.selection?owningInstanceSelection(editingView,store.selection,activeInstancePath??'')?.instanceId:undefined}
          onSelectInstance={id=>{if(editingView?.product?.instances.some(instance=>instance.id===id))store.setSelections([{kind:"instance",id,instanceId:id,documentId:editingView.document.id,occurrencePath:activeInstancePath?[activeInstancePath,id].join("/"):id}]);}}
          ownerOccurrence={activeInstancePath} lengthUnit={lengthUnit}
          onLocateInstance={id=>{if(!editingView?.product?.instances.some(instance=>instance.id===id))return;
            store.setSelections([{kind:"instance",id,instanceId:id,documentId:editingView.document.id,occurrencePath:activeInstancePath?[activeInstancePath,id].join("/"):id}]);
            viewport.current?.focusAssemblyReference({instanceId:id,kind:"BODY"},activeInstancePath);}}
          onAnalyze={ids=>void analyzeConflicts(ids)} onStop={stopConflictAnalysis}
          onClose={()=>{viewport.current?.showRemainingMotion();stopConflictAnalysis();setConflictOpen(false);}} onLocate={locateConflictMember} onRepair={repairConflictMember}/>
        {dependencyOpen&&editingView?.product&&<Suspense fallback={<Spin size="small"/>}><AssemblyDependencyPanel key={`${editingView.document.id}/${activeInstancePath??''}`} view={editingView} ownerOccurrence={activeInstancePath} selection={store.selection} canEdit={canEdit&&!command.isPending}
          onClose={()=>setDependencyOpen(false)} onSelect={selectDependencyNode}
          onLocate={(node,revision)=>{selectDependencyNode(node,revision);if(revision!==editingView.document.versionId)return;
            if(node.instanceId)viewport.current?.focusAssemblyReference({instanceId:node.instanceId,kind:"BODY"},activeInstancePath);
            else if(node.constraintId){const c=editingView.product?.constraints?.find(c=>c.id===node.constraintId);if(c)viewport.current?.focusAssemblyReference(c.first,activeInstancePath);}
            else if(node.parameterId)requestTreeReveal(documentSessions,documentID,{documentId:editingView.document.id,entityId:node.parameterId,occurrence:activeInstancePath,kind:"PARAMETER",reason:"LOCATE"});}}
          onEdit={(id,revision)=>{if(revision!==editingView.document.versionId)return;const c=editingView.product?.constraints?.find(c=>c.id===id);if(c){setDependencyOpen(false);openAssemblyConstraintEditor(c);}}}
          onToggle={(id,suppressed,revision)=>{if(canEdit&&revision===editingView.document.versionId)command.mutate(()=>api.command(editingView.document.id,{type:"SET_ASSEMBLY_CONSTRAINT_STATE",versionId:revision,constraintIds:[id],suppressed}));}}/></Suspense>}
        {dependencyOpen&&editingView?.part&&<Suspense fallback={<Spin size="small"/>}><PartDependencyPanel replacement={!activeInstancePath&&!work&&!store.activeSketchID?{
          onPreview:(artifact,operation,siblings)=>{if(artifact)viewport.current?.previewArtifact(artifact,operation,undefined,siblings);else viewport.current?.clearCommandPreview()},
          onApply:input=>command.mutateAsync(()=>api.command(editingView.document.id,input))
        }:undefined} key={`${editingView.document.id}/${activeInstancePath??''}`} view={editingView} selection={store.selection} canEdit={canEdit&&!sketchInteractionBusy} comparisonAllowed={!solidEditor&&!booleanDialog&&!datumEditor&&!supportSketch&&!store.activeSketchID&&!sketchInteractionBusy&&!moveReceiptPending} onCompare={(node,revision)=>{if(revision===editingView.document.versionId){setDependencyOpen(false);setRepairComparison(node);}}} onClose={()=>setDependencyOpen(false)} onLocate={locatePartDependency} onEdit={(node,revision)=>{if(!canEdit||sketchInteractionBusy||revision!==editingView.document.versionId)return;const target=partDependencyTreeNode(node);if(target?.capabilities?.includes('EDIT')){setDependencyOpen(false);void executeTree('onEdit',{node:target});}}}/></Suspense>}
        {repairComparison&&editingView?.part&&<Suspense fallback={<Spin size="small"/>}><FeatureRepairPanel key={`${viewContextKey(editingView)}/${repairComparison.key}`} view={editingView} featureId={repairComparison.ownerFeatureId??repairComparison.entityId!} unit={lengthUnit} canEdit={canEdit&&!sketchInteractionBusy} onClose={()=>setRepairComparison(undefined)} onPreview={snapshot=>viewport.current?.showRepairComparison(snapshot)} onRepair={()=>{
          const target=partDependencyTreeNode(repairComparison),feature=editingView.part!.features.find(f=>f.id===(repairComparison.ownerFeatureId??repairComparison.entityId));
          setRepairComparison(undefined);viewport.current?.showRepairComparison();
          if(!feature)return;
          if(feature.sketch&&['FAILED_SUPPORT','BLOCKED'].includes(feature.sketch.support.status??'')){store.endSketch();setSupportSketch(feature);return;}
          if(target?.capabilities?.includes('RECONNECT')&&target.kind==='SKETCH_EXTERNAL_GEOMETRY'){void executeTree('onReconnect',{node:target});return;}
          if(target?.capabilities?.includes('EDIT'))void executeTree('onEdit',{node:target});
        }}/></Suspense>}
        {showWork&&work&&!commandFormActive&&<Alert style={{position:"absolute",zIndex:12,top:12,right:56,maxWidth:"calc(100% - 68px)"}} type={workStage.isError?"error":"info"}
          title={"工作位置 · "+work.bodyName+" / "+work.anchor.name}
          description={workStage.isError?"上游几何加载失败":workStage.isPending?"正在读取上游几何":undefined}
          action={<Space>
            {workStage.isError?<Button onClick={()=>void workStage.refetch()}>重试</Button>:
              <Dropdown trigger={["click"]} disabled={!workStage.isSuccess||command.isPending} menu={{items:historicalCreationTypes(!!work.anchor.sketch,true).map(type=>({
                key:type,label:historicalCreationName(type),onClick:()=>executeTree("onInsertAfter",{node:work.node,modifierType:type})
              }))}}><Button>在此位置创建</Button></Dropdown>}
            <Button disabled={command.isPending} onClick={()=>{setPosition(undefined);store.setSelection(null);}}>返回最终结果</Button>
          </Space>}/>}
        {historyResult&&<Alert style={{position:'absolute',zIndex:12,top:12,left:12}} type="info" title="正在查看历史步骤结果" action={<Button onClick={endHistoryResult}>恢复当前结果</Button>}/>}
        {view.document.type==="PRODUCT"&&productUpdatePlan.data?.parameterUpdates?.some(node=>node.needsUpdate)&&!productUpdateFailure&&
          <Button size="small" style={{position:"absolute",zIndex:12,top:12,left:"50%",transform:"translateX(-50%)"}}
            title="共享参数有待接受的更新" disabled={!canEditRoot||command.isPending||!productUpdatePlan.data.canAccept}
            onClick={()=>command.mutate(()=>api.acceptProductUpdatePlan(documentID,productUpdatePlan.data!.digest))}>更新关联零件</Button>}
        {(selectedNamingIssue ?? activeNamingIssue) && <Alert
          style={{position:"absolute",zIndex:12,bottom:12,left:12,maxWidth:520}}
          type="warning" showIcon message="当前几何暂不能用于关联建模"
          description="当前几何的引用信息暂不可用，请重新计算或重新选择。"
          action={repairableImport && canEdit ? <Button size="small" loading={command.isPending} onClick={() => command.mutate(() => api.command(editingView!.document.id, {type:"REPAIR_IMPORT_NAMING",targetId:repairableImport.id}))}>修复导入引用</Button> : undefined} />}
        <Suspense fallback={<div className="viewport-loading"><Spin size="large" /></div>}><CadViewport ref={viewport}
          partition={partition&&paneNode?.instancePath&&!motionDisplay?{
            pane:partition,title:paneNode.instancePath.segments.at(-1)?.instanceName||paneNode.instancePath.display,
            editing:activeInstancePath===partition.path.canonical&&activeID===partition.documentId,
            pinned:!!pinnedReferenceInPath(view.structureTree,partition.path.canonical),
            shared:!!view.resolvedInstances?.some(r=>r.documentId===partition.documentId&&r.occurrencePath!==partition.path.canonical),
            change:changePartition,activate:()=>executeTree("onActivate",{node:paneNode}),
          }:undefined}
          measurementLayouts={measurementLayouts?.documentId===documentID?measurementLayouts:undefined} onDocumentDisplayed={(documentId,revisionId)=>setAssistantDisplayed({documentId,revisionId})} onSceneMetrics={globalOptions?.setMetrics} applicationDisplay={motionOpen||motionRepair||restoringMechanism?applicationDisplay(motionDisplay?.view??view,mechanismDefinition??restoringMechanism,motionDisplay,motionPosePreview,motionAcceptedFrame??restoringPoses):undefined} view={replacementPreview?.document.versionId===view.document.versionId?replacementPreview:motionDisplay?.view??view} motionDisplay={motionDisplay} mechanism={motionOpen||motionRepair?mechanismDefinition:undefined} mechanismSelection={store.selection?.kind==="kinematic-object"?store.selection.id:undefined} documentSessions={documentSessions}
          editingView={motionDisplay?undefined:replacementPreview?.document.versionId===view.document.versionId&&baseEditingView&&activeInstancePath?acceptedContextView(baseEditingView,replacementPreview,activeInstancePath):editingView} activeInstancePath={motionDisplay?undefined:activeInstancePath} activeInstanceTranslation={replacementPreview?.resolvedInstances?.find(i=>i.occurrencePath===activeInstancePath)?.translation??activeResolvedInstance?.translation}
          liveDefinitionProjection={Boolean(canEdit && editSession?.hostDocumentId===view.document.id && activeInstancePath &&
            !pinnedReferenceInPath(view.structureTree,activeInstancePath))}
          activeInstanceRotation={replacementPreview?.resolvedInstances?.find(i=>i.occurrencePath===activeInstancePath)?.rotation??activeResolvedInstance?.rotation}
          activeBodyTreeNodeId={activeResolvedInstance?.bodyTreeNodeId}
          selections={motionSelectionTargets(motionDisplay?.view??view,store.selections)}
          treeVisibilityOverrides={treeVisibilityOverrides}
          sketchPlane={motionDisplay?undefined:store.sketchPlane} activeSketchID={motionDisplay?undefined:store.activeSketchID} activeToolID={motionDisplay?"select":store.activeToolID} navigationProfile={navigationProfile} catiaRotationSphereVisible={catiaRotationSphereVisible}
          propertyPreview={objectPreview} sceneSettings={sceneSettings} gridVisibility={{...gridVisibility,scene:true}} referenceVisibility={referenceVisibility} solidDisplay={solidDisplay}
          datumPreview={datumPreview} curveInputs={curveInputs} featureSelection={featureSelection} featureInputArtifacts={viewportInputs} featureInputBoundary={inputBoundary} preferredLengthUnit={lengthUnit} captureSettings={captureSettings} onSelectionsChange={store.setSelections} onPreselectionChange={store.setPreselection} onSketchOperations={editSketch} onDimensionOperations={editSketch} onSketchIntersections={(id,input,signal)=>api.sketchIntersections(id,input,signal)} onSketchPreview={(featureId,operations,signal)=>{if(!editingView||store.activeSketchID!==featureId)return Promise.reject(new Error("草图预览上下文已结束"));if(historicalSketchId&&activeInstancePath&&!contextScopeForView(editingView))return Promise.reject(new Error("关联输入尚未就绪"));return api.previewCommand(editingView.document.id,commandForView(editingView,{type:"EDIT_SKETCH",versionId:editingView.document.versionId,sketchId:featureId,operations}),signal);}} onSketchReceiptCheck={async receipt=>{const updated=await command.mutateAsync(()=>api.command(receipt.ownerDocumentId,{...(receipt.intent.context??commandForView(editingView!,{})),type:"EDIT_SKETCH",versionId:receipt.intent.baseVersionId,sketchId:receipt.featureId,operations:receipt.operations,requestId:receipt.intent.requestId}));await refresh(updated);return updated;}}
          onRevealSketchConstraint={selection=>{
            const owner=selection.ownerDocumentId??selection.documentId;
            if(!owner||selection.featureId!==store.activeSketchID)return;
            setTreeOpen(true);
            requestTreeReveal(documentSessions,documentID,{
              documentId:owner,ownerEntityId:selection.featureId,entityId:selection.constraintId,kind:"SKETCH_CONSTRAINT",
              occurrence:selection.occurrencePath??"",reason:"LOCATE",
            });
          }}
          onSketchReceiptChange={setSketchReceipt} onSketchCommandStateChange={setSketchCommandState} onToolUseComplete={store.completeToolUse} onActiveToolChange={id=>{setPublicationChoice(undefined);store.setActiveTool(id)}}
		  onAssemblyConstraint={(toolKind, references,groupMembers) => {
            const issue = references.flatMap((reference) => {
              if (!["FACE", "EDGE", "VERTEX"].includes(reference.kind)) return [];
              const issue = topologyNamingIssue(reference.geometryKey, editingView, view);
              return issue ? [issue] : [];
            })[0];
            if (issue) { operationFeedback(issue,"操作"); return; }
            const { kind, angleRelation } = assemblyConstraintEntry(toolKind);
			if (!editingView) return;
			assemblyDialogLifecycle.current.invalidate();
			assemblyCandidate.current.invalidate();assemblyPreviewSequence.current++;assemblyPreviewAbort.current?.abort();assemblyPreviewID.current=undefined;
			assemblyDraftBase.current={documentId:editingView.document.id,revision:editingView.document.versionId};
			assemblyInteractionID.current=randomUUID();
			assemblyPreviewActor.current?.send({type:"START"});
            setEditingAssemblyConstraint(undefined);setReplacingGroupMember(undefined);
            setAssemblyDefinitionDirty(true); setReconnectError(undefined); setReplacingAssemblyReference(undefined);
            assemblyInitialQuantity.current=kind==="distance"||kind==="angle";
            // Mesh/display measurements are not authoritative parameter or
            // branch defaults. Wait for exact server inspection for sign rules.
            assemblyConstraintForm.setFieldsValue({ quantityInput:undefined,value:0, directionRelation:"UNORIENTED", distanceRelation: "UNSIGNED",
              ...(kind === "distance" ? offsetInitialFields(undefined,references) : {}) });
            assemblyConstraintForm.setFieldsValue({...assemblyPublicInitialFields(kind.toUpperCase(),references),...(groupMembers?{groupMembers:[...new Set(groupMembers.map(member=>groupMemberToken(groupMemberForInstance(editingView,member))))]}:{}),...(kind==="angle"?assemblyQuantityInitialFields():{})});
            const instance=editingView.product?.instances.find(instance=>instance.id===references[0]?.instanceId);
            const pose={translation:instance?.translation??[0,0,0] as Vec3,rotation:instance?.rotation??[0,0,0,1] as [number,number,number,number]};
            assemblyConstraintForm.setFieldsValue({fixMode:"SPACE",fixedTranslation:pose.translation.map(v=>millimetersToDisplayLength(v,lengthUnit)) as Vec3,fixedAngles:fixedPoseAngles(pose)});
            setPendingAssemblyConstraint({ kind, references,
              angleRelation });
          }}
          onAssemblyInteractionBegin={(ownerDocumentId,input,signal)=>{
            if(!canEditRoot||!editingView)throw new Error("运动所属 Product 不可编辑");
            const owner=motionPanel.current?.motionSession();
            if(owner){
              if(!owner.active)throw new Error('机构会话正在准备或已结束');
              return owner.prepareSpatial().then(()=>{const identity=owner.identity!,sessionId='mechanism-gesture-'+randomUUID();motionGestures.current.set(sessionId,{owner,bodyId:input.instanceId,initialValues:Object.fromEntries(owner.checkpoint!.activeDriverIds.map(id=>{const driver=identity.drivers.find(d=>d.id===id)!,coordinate=editingView.product?.kinematics?.mechanisms.find(m=>m.id===driver.mechanismId)?.joints.flatMap(j=>j.coordinates??[]).find(c=>c.id===driver.coordinateId);return [id,{value:owner.checkpoint!.frame.commandValues[id],unit:coordinate?.dimension==='ANGLE'?'rad':'mm'}]}))});
                return {mode:'COMMAND_TRIAL' as const,sessionId,bodyId:input.instanceId,baseRevisionId:identity.baseRevisionId,inputDigest:identity.inputDigest,nominalPoses:Object.entries(owner.checkpoint!.frame.unitPoses).map(([instanceId,pose])=>({instanceId,...pose}))};});
            }
            return api.beginAssemblyInteraction(ownerDocumentId,{...input,...(input.mechanismId?{sourceMechanismIds:motionSources.current}:{}),editContext:{
              rootDocumentId:view.document.id,rootRevisionId:view.document.versionId,
              activeDocumentId:editingView.document.id,activeRevisionId:editingView.document.versionId,
              instancePath:editSession?.editTarget.instancePath}},signal);
          }}
          onAssemblyInteractionUpdate={async(ownerDocumentId,input,signal)=>{
            const gesture=motionGestures.current.get(input.sessionId);if(!gesture)return api.updateAssemblyInteraction(ownerDocumentId,input,signal);
            if(signal?.aborted)throw new DOMException('Canceled','AbortError');
            const response=await gesture.owner.request({spatialTarget:{...input.target,bodyId:gesture.bodyId}});
            if(!response||signal?.aborted)throw new DOMException('Canceled','AbortError');
            if(input.final)gesture.completed=true;
            return {sessionOutcome:response.accepted?'ACCEPTED':'RETAINED',previewId:'',requestId:response.sessionId+'/'+response.sequence,sessionId:input.sessionId,inputDigest:response.inputDigest,sequence:input.sequence,goalSequence:input.goalSequence,
              instancePoses:Object.entries(response.frame.unitPoses).map(([instanceId,pose])=>({instanceId,...pose})),interaction:{...response.interaction,status:response.accepted?(response.interaction?.status??'CONSTRAINED'):'FAILED',hardFeasible:response.frame.kinematicValid,targetConverged:response.accepted&&Boolean(response.interaction?.targetConverged),eligibleForCommit:false,targetError:response.interaction?.targetError??Number.NaN,targetOptimality:response.interaction?.targetOptimality??Number.NaN,targetSequence:input.sequence,diagnostic:response.failure?.message}};
          }}
          onAssemblyInteractionCancel={(ownerDocumentId,sessionId)=>{const gesture=motionGestures.current.get(sessionId);if(gesture){motionGestures.current.delete(sessionId);if(!gesture.completed&&gesture.owner.active)return gesture.owner.request({values:gesture.initialValues},false).then(()=>undefined);return Promise.resolve()}return api.cancelAssemblyInteraction(ownerDocumentId,sessionId)}}
          onPublicationChoice={setPublicationChoice}
          onInspectAssemblySupports={(owner,references,signal)=>api.inspectAssemblySupports(owner,references,signal)}
          onOperationFailed={error=>operationFeedback(error,"装配操纵")}
          onAssemblyInteractionState={(state,reason)=>{
            if(state==="blocked"&&reason?.startsWith("移动尚未保存"))setMoveReceiptPending(true);
            if(state==="committing"&&reason?.startsWith("提交结果未知")&&!receiptPrompt.current){
              setMoveReceiptPending(true);
              receiptPrompt.current=true;modal.confirm({title:"移动提交结果待确认",content:"连接中断时移动可能已经保存。请查询原请求回执，勿重复创建移动。",
                okText:"确定",cancelText:"取消",onOk:()=>{receiptPrompt.current=false;viewport.current?.retryAssemblyMoveCommit();},onCancel:()=>{receiptPrompt.current=false;}});
            }
            if(state==="committed"||state==="idle"||state==="failed"||state==="invalidated"){receiptPrompt.current=false;setMoveReceiptPending(false);}
          }}
          onInstanceMoved={moveInstance} /></Suspense>
      <WorkbenchViewControls toolbars={visibleToolbars} />
      {!work&&canEdit&&editingView?.part&&activeWorkbench==="PART_DESIGN"&&!store.activeSketchID&&!commandFormActive&&!command.isPending&&
        <SolidShortcuts view={editingView} items={currentSolidItems(store.selections)} last={lastSolid}
          enabled={id=>commandRegistry.state(id).enabled} run={(id,reuseId)=>void commandRegistry.execute(id,{payload:{reuseId}}).catch(error=>operationFeedback(error,"实体快捷操作"))}/>}
      {!isMockMode&&<AssistantPanel open={assistantOpen} onClose={()=>setAssistantOpen(false)} documentType={(editingView??view).document.type} key={(editingView??view).document.id} documentId={(editingView??view).document.id} documentName={(editingView??view).document.name} workingBodyId={workingBodyID}
        enabled={canEdit&&!command.isPending} readOnly={!canEdit} selectionCount={store.selections.length} selectionSummary={liveSelectionSummary(store.selections,editingView??view)} inOccurrence={Boolean(activeInstancePath)} displayed={assistantDisplayed}
        captureScope={()=>freezeScope({view:editingView??view,rootDocumentId:view.document.id,rootRevisionId:view.document.versionId,documentId:(editingView??view).document.id,revisionId:(editingView??view).document.versionId,workingBodyId:workingBodyID,
          instancePath:editSession?.editTarget.instancePath,selections:useWorkbenchStore.getState().selections},api.getTopologyProperties)}
        prepare={async()=>{commandRegistry.cancel();await viewport.current?.settleAssemblyInteraction();useWorkbenchStore.getState().setActiveTool("select")}}
        refresh={async()=>{await refresh(await api.getDocument(view.document.id));viewport.current?.retryDocumentDisplay();}}
        preview={value=>{if(value?.artifact)viewport.current?.previewArtifact(value.artifact);else viewport.current?.clearCommandPreview()}}
        executeCommand={async(id,targetId,handoff)=>{
          const node=targetId?assistantTarget(treeNodes,(editingView??view).document.id,targetId):undefined;
          if(targetId&&!node)throw new Error("对象已变化，请重新选择后打开工具");
          if(node?.selection){store.setSelections([node.selection]);await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))}
          assistantHandoff.current=handoff&&["part.fillet","part.chamfer"].includes(id)?{...handoff,state:"OPENED"}:undefined;
          try{await dispatchAssistantCommand(commandRegistry,id,node?{payload:{node,nodes:[node]}}:undefined)}catch(cause){assistantHandoff.current=undefined;throw cause;}
        }}
        locate={reference=>{const node=assistantTarget(treeNodes,reference.documentId,reference.id);if(node?.selection)store.setSelections([node.selection]);else message.info("当前结果中暂时无法定位该对象")}}/>}
    </WorkbenchLayout>
    {publicationChoice&&<CommandDialog id="assembly-publication-choice" onConfirm={()=>{}} open title="选择发布接口" size="S" footer={false} onClose={()=>{publicationChoice.cancel();setPublicationChoice(undefined);store.setPreselection(null)}}>
      <Space orientation="vertical" style={{width:'100%'}}>{publicationChoice.choices.map(s=><Button key={s.id} block onMouseEnter={()=>store.setPreselection(s)} onMouseLeave={()=>store.setPreselection(null)} onClick={()=>{const pending=publicationChoice;setPublicationChoice(undefined);store.setPreselection(null);pending.choose(s)}}>{s.documentId===view.document.id?view.document.name:s.instancePath?.display} : {s.productPublication?.name??s.publication?.name}</Button>)}</Space>
    </CommandDialog>}
    <CommandDialog commandStatus={assemblyPreviewFeedback} confirmText={assemblyPreviewSnapshot.matches("definitionReady")?"保存为待更新":"确定"} id="assembly-constraint-edit" open={Boolean(editingAssemblyConstraint)} title="约束定义" size="M"
      secondaryActions={editingAssemblyConstraint && <Space className="assembly-constraint-actions">
          <Button disabled={command.isPending} onClick={() => {
            if (!editingView) return;
            const constraint = editingAssemblyConstraint;
            assemblyPreviewActor.current?.send({type:"CANCEL", sequence:assemblyPreviewSequence.current});
            assemblyPreviewAbort.current?.abort();assemblyPreviewSequence.current+=1;viewport.current?.clearCommandPreview();assemblyPreviewID.current=undefined;
            command.mutate(() => api.command(editingView.document.id, {type:"SET_ASSEMBLY_CONSTRAINT_STATE",
              constraintIds:[constraint.id], suppressed:!constraint.suppressed}), {onSuccess:()=>setEditingAssemblyConstraint(undefined)});
          }}>{editingAssemblyConstraint.suppressed ? "激活约束" : "停用约束"}</Button>

        </Space>}
      onClose={closeAssemblyCandidate}
      onCancelPick={()=>{if(replacingAssemblyReference===undefined&&!replacingGroupMember&&!(editingGroup&&groupPicking))return false;setGroupPicking(false);setReplacingAssemblyReference(undefined);setReplacingGroupMember(undefined);setReconnectError(undefined);return true}} confirmLoading={command.isPending || assemblyPreviewPending} confirmDisabled={!assemblySupportsReady || !(assemblyPreviewSnapshot.matches("succeeded") || assemblyPreviewSnapshot.matches("definitionReady")) || replacingAssemblyReference !== undefined || !!replacingGroupMember ||
        Boolean(editingAssemblyConstraint?.kind === "ANGLE" && editingAssemblyConstraint.angleRelation === "DIRECTED" && !editingAssemblyConstraint.angleAxis)} onConfirm={async()=>{
        if(!editingView||!editingAssemblyConstraint)return;
        const constraint=editingAssemblyConstraint, target=editingView.document;
        await assemblyConstraintForm.validateFields();
        const intent=assemblyEditIntent(constraint.kind,assemblyConstraintForm.getFieldsValue(true),resolvedAssemblyReferences,lengthUnit,{...constraint,angleAxis:resolvedAngleAxis});
        const key=assemblyIntentKey(intent,target.id,target.versionId,activeInstancePath);
        const sequence=assemblyPreviewSequence.current;
        const dialogGeneration=assemblyDialogLifecycle.current.capture();
        const input=await currentAssemblyCandidate(target,key,sequence);
        if(!input){invalidateAssemblyDefinition();return;}
        if(sequence!==assemblyPreviewSequence.current || !(assemblyPreviewActor.current?.getSnapshot().matches("succeeded") || assemblyPreviewActor.current?.getSnapshot().matches("definitionReady")))return;
		assemblyPreviewActor.current?.send({type:"CONFIRM"});
        command.mutate(()=>commitAssemblyCandidate(target,key,input,sequence),assemblyDialogLifecycle.current.bindCallbacks<DocumentView>(dialogGeneration,{onSuccess:(updated)=>{assemblyPreviewActor.current?.send({type:"COMMIT_SUCCESS"});viewport.current?.clearCommandPreview(false);assemblyPreviewID.current=undefined;setAssemblyDefinitionDirty(false);setReconnectError(undefined);setEditingAssemblyConstraint(undefined);store.setSelection({kind:"assembly-constraint",id:constraint.id,constraintId:constraint.id,constraintType:constraint.kind,documentId:updated.document.id,
          occurrencePath:activeInstancePath??"",instancePath:editSession?.editTarget.instancePath,rootDocumentId:activeInstancePath?view?.document.id:undefined,
          treeNodeId:`${view?.constraintDisplayScopes?.find(scope=>scope.documentId===target.id && scope.instancePath.canonical===activeInstancePath)?.treeNodeId??`document:${updated.document.id}`}/assembly-constraints/constraint:${constraint.id}`});},
		  onError:(cause)=>{assemblyPreviewActor.current?.send({type:"COMMIT_FAILURE",error:String(cause)});}}));
      }}>
      <Form className="assembly-constraint-form" form={assemblyConstraintForm} layout="vertical" onValuesChange={changed=>invalidateAssemblyDefinition(!Object.keys(changed).some(key=>["quantityInput","fixedTranslation","fixedAngles"].includes(key)))}>
        {editingAssemblyConstraint?.kind === "ANGLE" && <AssemblyAngleParameters value={editingAssemblyConstraint} view={editingView}
          error={axisInspection?.supports.slice(1).find(s=>s.constraintEligible!==true)?.constraintDiagnostic} axisSourceType={axisInspection?.supports[0]?.exactType} axisExactType={axisInspection?.supports[1]?.exactType} onDerive={deriveAngleAxis} picking={replacingAssemblyReference===2} onLocate={()=>{if(resolvedAngleAxis)viewport.current?.focusAssemblyReference(resolvedAngleAxis)}}
          onChange={value=>{invalidateAssemblyDefinition();if(!angleRelationSupportsMeasured(value.angleRelation))assemblyConstraintForm.setFieldValue("constraintMode","DRIVING");if(value.angleRelation === "PERPENDICULAR") assemblyConstraintForm.setFieldValue("directionRelation", assemblyConstraintForm.getFieldValue("directionRelation") === "OPPOSITE" ? "OPPOSITE" : "SAME");setEditingAssemblyConstraint({...editingAssemblyConstraint,...value});}}
          onPick={()=>{store.setSelection(null);setReplacingAssemblyReference(2);store.setActiveTool("select","once");}} />}


        {editingAssemblyConstraint && <AssemblyConstraintFields kind={editingAssemblyConstraint.kind} view={editingView} lengthUnit={lengthUnit}
          groupPicking={groupPicking} onPickGroup={()=>setGroupPicking(true)} replacingMember={replacingGroupMember} onReplaceMember={token=>{setGroupPicking(true);setReplacingGroupMember(current=>current===token?undefined:token);store.setSelection(null);}}
          onLocateMember={locateAssemblyMember}
          supportIssues={assemblyTargetSupports?.map(s=>s.status!=="RESOLVED"?engineeringProblem({code:s.diagnosticCode,message:s.diagnostic}):s.constraintEligible!==true?s.constraintDiagnostic??"请选择适用的支撑类型":undefined)} exactTypes={assemblyExactTypes} sourceTypes={assemblySourceTypes} contactCapabilities={contactCapabilities} onDerive={deriveAssemblyReference}
          onSelectSupport={selectPublishedSupport} onHoverSupport={hoverPublishedSupport} onRemove={removeAssemblySupport} references={[editingAssemblyConstraint.first, editingAssemblyConstraint.second].map((r,i)=>removedAssemblySupports.has(i)?undefined:(resolvedAssemblyReferences[i]??r))} replacing={replacingAssemblyReference}
          constraint={editingAssemblyConstraint} previewEvaluation={assemblyPreviewEvaluation}

		  onValueCommit={invalidateAssemblyDefinition}
          onLocate={(reference)=>{selectPublishedSupport(reference);if(!viewport.current?.focusAssemblyReference(reference,activeInstancePath??""))setReconnectError("当前支持元素无法在视图区定位。");}}
		  onReplace={(index)=>{store.setSelection(null);setReconnectError(undefined);setReplacingAssemblyReference(index);store.setActiveTool("select","once");}} />}


      </Form>
    </CommandDialog>
    <CommandDialog commandStatus={assemblyPreviewFeedback} confirmText={assemblyPreviewSnapshot.matches("definitionReady")?"保存为待更新":"确定"} id="assembly-constraint-value" open={Boolean(pendingAssemblyConstraint)} title="约束定义" size="M"
      onClose={closeAssemblyCandidate}
      onCancelPick={()=>{if(replacingAssemblyReference===undefined&&!replacingGroupMember&&!(editingGroup&&groupPicking))return false;setGroupPicking(false);setReplacingAssemblyReference(undefined);setReplacingGroupMember(undefined);setReconnectError(undefined);return true}} confirmLoading={command.isPending || assemblyPreviewPending} confirmDisabled={!assemblySupportsReady || !(assemblyPreviewSnapshot.matches("succeeded") || assemblyPreviewSnapshot.matches("definitionReady")) || replacingAssemblyReference !== undefined || !!replacingGroupMember ||
        Boolean(pendingAssemblyConstraint?.kind === "angle" && pendingAssemblyConstraint.angleRelation === "DIRECTED" && !pendingAssemblyConstraint.angleAxis)}
      onConfirm={async () => {
        if (!editingView || !pendingAssemblyConstraint) return;
        const pending = pendingAssemblyConstraint;
        const target=editingView.document;
        await assemblyConstraintForm.validateFields();
        const intent=assemblyEditIntent(pending.kind.toUpperCase(),assemblyConstraintForm.getFieldsValue(true),resolvedAssemblyReferences,lengthUnit,undefined,
          {angleRelation:pending.angleRelation,angleAxis:resolvedAngleAxis,reverseAngleAxis:pending.reverseAngleAxis,angleReferenceDirection:pending.angleReferenceDirection});
        const key=assemblyIntentKey(intent,target.id,target.versionId,activeInstancePath);
        const sequence=assemblyPreviewSequence.current;
        const dialogGeneration=assemblyDialogLifecycle.current.capture();
        const input=await currentAssemblyCandidate(target,key,sequence);
        if(!input){invalidateAssemblyDefinition();return;}
        if(sequence!==assemblyPreviewSequence.current || !(assemblyPreviewActor.current?.getSnapshot().matches("succeeded") || assemblyPreviewActor.current?.getSnapshot().matches("definitionReady")))return;
		assemblyPreviewActor.current?.send({type:"CONFIRM"});
        command.mutate(() => commitAssemblyCandidate(target,key,input,sequence), assemblyDialogLifecycle.current.bindCallbacks<DocumentView>(dialogGeneration,{ onSuccess: (updated) => { assemblyPreviewActor.current?.send({type:"COMMIT_SUCCESS"});viewport.current?.clearCommandPreview(false); assemblyPreviewID.current=undefined; setReconnectError(undefined); setAssemblyDefinitionDirty(false); setPendingAssemblyConstraint(undefined); },
		  onError:(cause)=>{assemblyPreviewActor.current?.send({type:"COMMIT_FAILURE",error:String(cause)});} }));
      }}>
      <Form className="assembly-constraint-form" form={assemblyConstraintForm} layout="vertical" onValuesChange={changed=>invalidateAssemblyDefinition(!Object.keys(changed).some(key=>["quantityInput","fixedTranslation","fixedAngles"].includes(key)))}>
        {pendingAssemblyConstraint?.kind === "angle" && <AssemblyAngleParameters value={pendingAssemblyConstraint} view={editingView}
          error={axisInspection?.supports.slice(1).find(s=>s.constraintEligible!==true)?.constraintDiagnostic} axisSourceType={axisInspection?.supports[0]?.exactType} axisExactType={axisInspection?.supports[1]?.exactType} onDerive={deriveAngleAxis} picking={replacingAssemblyReference===2} onLocate={()=>{if(resolvedAngleAxis)viewport.current?.focusAssemblyReference(resolvedAngleAxis)}}
          onChange={value=>{invalidateAssemblyDefinition();if(!angleRelationSupportsMeasured(value.angleRelation))assemblyConstraintForm.setFieldValue("constraintMode","DRIVING");if(value.angleRelation === "PERPENDICULAR") assemblyConstraintForm.setFieldValue("directionRelation", assemblyConstraintForm.getFieldValue("directionRelation") === "OPPOSITE" ? "OPPOSITE" : "SAME");setPendingAssemblyConstraint({...pendingAssemblyConstraint,...value});}}
          onPick={()=>{store.setSelection(null);setReplacingAssemblyReference(2);store.setActiveTool("select","once");}} />}
        {pendingAssemblyConstraint && <AssemblyConstraintFields kind={pendingAssemblyConstraint.kind.toUpperCase() as AssemblyConstraint["kind"]} view={editingView} lengthUnit={lengthUnit}
          groupPicking={groupPicking} onPickGroup={()=>setGroupPicking(true)} replacingMember={replacingGroupMember} onReplaceMember={token=>{setGroupPicking(true);setReplacingGroupMember(current=>current===token?undefined:token);store.setSelection(null);}}
          onLocateMember={locateAssemblyMember}
          supportIssues={assemblyTargetSupports?.map(s=>s.status!=="RESOLVED"?engineeringProblem({code:s.diagnosticCode,message:s.diagnostic}):s.constraintEligible!==true?s.constraintDiagnostic??"请选择适用的支撑类型":undefined)} exactTypes={assemblyExactTypes} sourceTypes={assemblySourceTypes} contactCapabilities={contactCapabilities} onDerive={deriveAssemblyReference}
          onSelectSupport={selectPublishedSupport} onHoverSupport={hoverPublishedSupport} onRemove={removeAssemblySupport} references={pendingAssemblyConstraint.references.map((r,i)=>removedAssemblySupports.has(i)?undefined:(resolvedAssemblyReferences[i]??r))} replacing={replacingAssemblyReference}
          previewEvaluation={assemblyPreviewEvaluation}
          angleRelation={pendingAssemblyConstraint.angleRelation}
		  onValueCommit={invalidateAssemblyDefinition}
          onLocate={(reference)=>{selectPublishedSupport(reference);if(!viewport.current?.focusAssemblyReference(reference,activeInstancePath??""))setReconnectError("当前支持元素无法在视图区定位。");}}
		  onReplace={(index)=>{store.setSelection(null);setReconnectError(undefined);setReplacingAssemblyReference(index);store.setActiveTool("select","once");}} />}

      </Form>
    </CommandDialog>
    {propertyTargets&&<ObjectPropertiesDialog targets={propertyTargets} pending={command.isPending}
      onRefresh={async()=>{const latest=await api.getDocument(view.document.id);const editing=editingView&&editingView.document.id!==view.document.id?await api.getDocument(editingView.document.id):latest;const targets=refreshPropertyTargets(propertyTargets,latest,editing,activeInstancePath,canEdit,canEditRoot);await refresh(latest);setPropertyTargets(targets)}}
      onClose={()=>{if(!command.isPending)setPropertyTargets(undefined)}} onPreview={previewObjectProperties} onPreviewRequest={requestObjectPreview}
      onApply={async properties=>{const target=propertyTargets[0];await command.mutateAsync(async()=>{
        if(target.target.kind==="KINEMATIC_OBJECT"){
          if(!view.product?.kinematics||!properties.name)throw new Error("机构对象或名称已变化");
          const updated=await api.command(target.documentId,{type:"SAVE_KINEMATICS",versionId:target.versionId,kinematics:renameMotionObject(view.product.kinematics,target.target.id,properties.name)});motionPanel.current?.adoptDefinition(updated);return updated;
        }
        return api.command(target.documentId,{type:"SET_PROPERTIES",versionId:target.versionId,properties});
      });setPropertyTargets(undefined)}}
      onOpenOriginal={id=>{setPropertyTargets(undefined);void openDocumentTab(id,client,api.openDocument,navigate)}}/>}
	<CommandDialog id="parameter-manager" bodyClassName="parameter-dialog-body" scrollBody={false} open={parameterManagerOpen} title="参数与公式" size="M"
		onClose={() => setParameterManagerOpen(false)} onConfirm={() => setParameterManagerOpen(false)}>
		<div className="parameter-manager" aria-label="文档参数">
            {view.product&&<Select aria-label="参数所属文档" style={{width:'100%'}} value={activeInstancePath??''} options={(()=>{const options:{value:string;label:string;node:SpecificationTreeNode}[]=[];const walk=(nodes:SpecificationTreeNode[])=>{for(const node of nodes){if(['PART','PRODUCT','INSTANCE'].includes(node.kind??'')&&node.documentId&&node.documentType&&!options.some(option=>option.value===(node.instancePath?.canonical??'')))options.push({value:node.instancePath?.canonical??'',label:node.instancePath?.display||(node.documentId===view.document.id?view.document.name:node.documentId!),node});if(node.children)walk(node.children)}};walk(treeNodes);return options})()} onChange={async(value)=>{const find=(nodes:SpecificationTreeNode[]):SpecificationTreeNode|undefined=>{for(const node of nodes){if(['PART','PRODUCT','INSTANCE'].includes(node.kind??'')&&(node.instancePath?.canonical??'')===value)return node;const child=node.children&&find(node.children);if(child)return child}};const node=find(treeNodes);if(node){await activateDocumentNode(node);setParameterFilter('ALL')}}}/>}
            <Select aria-label="参数筛选" value={parameterFilter} onChange={setParameterFilter} options={[{value:'ALL',label:'全部参数'},{value:'USER',label:'用户参数'},{value:'OUTPUT',label:'测量结果'},{value:'SELECTED',label:'所选对象的参数'}]}/>
			<Form className="parameter-create-form" form={createUserParameterForm} layout="inline" initialValues={{value:0,unit:"mm"}}>
				<Form.Item name="name"><Input placeholder="别名（可选）" /></Form.Item>
				<Form.Item name="value" rules={[{required:true}]}><InputNumber placeholder="初始值" /></Form.Item>
				<Form.Item name="unit"><Select style={{width:105}} options={[{value:"mm",label:"mm"},{value:"deg",label:"deg"},{value:"mm2",label:"mm²"},{value:"mm3",label:"mm³"},{value:"",label:"无量纲"}]} /></Form.Item>
				<Form.Item><Button disabled={!canEdit || !editingView} onClick={async()=>{
					const values=await createUserParameterForm.validateFields(); if(!editingView)return;
					command.mutate(()=>api.command(editingView.document.id,{type:"CREATE_PARAMETER",name:values.name?.trim(),
						value:values.value,unit:values.unit}),{onSuccess:()=>createUserParameterForm.resetFields()});
				}}>新建参数</Button></Form.Item>
			</Form>
			<div className="parameter-manager-header"><span>参数 / 别名</span><span>来源</span><span>计算值</span><span /></div>
            <div className="parameter-manager-list" role="region" aria-label="参数列表">
			{(documentParameters(editingView)).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前文档尚无参数" />
				: (documentParameters(editingView)).filter(p=>parameterFilter==='ALL'||parameterFilter==='USER'&&p.lifecycle==='USER'||parameterFilter==='OUTPUT'&&p.role==='OUTPUT'||parameterFilter==='SELECTED'&&[store.selection?.entityId,store.selection&&'featureId' in store.selection?store.selection.featureId:undefined,store.selection?.id].includes(p.ownerFeatureId??'')).map((parameter: ParameterDefinition) => <div className="parameter-manager-row" key={parameter.parameterId}>
					<span><strong>{parameter.qualifiedDisplayPath ?? parameter.displayName ?? parameter.label}</strong>
						{parameter.displayAlias && <Typography.Text type="secondary">{parameter.displayAlias}</Typography.Text>}
						</span>
					<Space direction="vertical" size={0}><Typography.Text ellipsis={{tooltip:parameterSourceText(parameter)}}>{boundContextParameter(parameter.parameterId)?`关联输入 · ${boundContextParameter(parameter.parameterId)!.sourceInstancePath.display}`:parameterSourceText(parameter)}</Typography.Text>
						{editingView?.referenceUpdates?.find((item) => item.consumerKind === "EXTERNAL_PARAMETER" && item.consumerId === parameter.parameterId) && ((update) =>
							<Tag color={update.status === "CURRENT" ? "success" : update.status === "UPDATE_AVAILABLE" ? "processing" : "error"}
								title={engineeringLabel(update.status)}>{engineeringLabel(update.status)}</Tag>)(editingView.referenceUpdates.find((item) => item.consumerKind === "EXTERNAL_PARAMETER" && item.consumerId === parameter.parameterId)!)}</Space>
					<Typography.Text>{parameterDisplayValue(parameter, lengthUnit)}</Typography.Text>
					<Space size={4} wrap>
                        <Button size="small" disabled={!canEdit} onClick={() => openParameterEditor(parameter.parameterId)}>编辑</Button>
                        {parameter.role!=="OUTPUT"&&!parameter.source.produced&&<Button size="small" disabled={!canEdit} onClick={()=>{setParameterManagerOpen(false);setExternalParameterID(parameter.parameterId)}}>引用</Button>}
                        <Button size="small" type="text" disabled={!canEdit} onClick={()=>publishParameter(parameter)}>发布</Button>
                        {parameter.lifecycle==="USER"&&<Button size="small" type="text" danger disabled={!canEdit} onClick={()=>command.mutate(()=>api.command(editingView!.document.id,{type:"DELETE_PARAMETER",parameterId:parameter.parameterId}))}>删除</Button>}
                    </Space>
				</div>)}
            </div>
		</div>
	</CommandDialog>
 {externalParameterID&&!designAssociationOpen&&editingView&&documentParameters(editingView).find(p=>p.parameterId===externalParameterID)&&<ParameterExternalEditor view={editingView} parameter={documentParameters(editingView).find(p=>p.parameterId===externalParameterID)!} onClose={()=>setExternalParameterID(undefined)} onApply={refresh}/>}
 {designAssociationOpen&&editingView?.part&&<DesignAssociationDialog root={view} owner={editingView} initialParameterId={externalParameterID} path={activeResolvedInstance?.instancePath} activeSketchId={store.activeSketchID} canEdit={canEditRoot&&["OWNER","EDITOR"].includes(editingView.document.permission)} onClose={()=>{setDesignAssociationOpen(false);setReplacementPreview(undefined);setExternalParameterID(undefined);setFeatureSelection(undefined);viewport.current?.clearCommandPreview()}} onPreviewView={setReplacementPreview} onApply={async updated=>{await refresh(updated);await client.invalidateQueries({queryKey:queryKeys.document(editingView.document.id)})}} onPreview={artifact=>{if(artifact)viewport.current?.previewArtifact(artifact,"ADD");else viewport.current?.clearCommandPreview()}} onSelectionSession={setFeatureSelection} onLocate={selection=>store.setSelections([selection])} onOpenSource={id=>{setDesignAssociationOpen(false);setFeatureSelection(undefined);viewport.current?.clearCommandPreview();void openDocumentTab(id,client,api.openDocument,navigate)}}/>}
 {publicationManagerOpen&&editingView&&<PublicationManager key={`${editingView.document.id}/${activeInstancePath??''}/${editingPublication?.id??''}`} view={editingView} root={view} ownerPath={activeResolvedInstance?.instancePath} initialId={editingPublication?.id} seed={store.selection??undefined} canEdit={canEdit} onClose={()=>{setPublicationManagerOpen(false);setEditingPublication(undefined);setFeatureSelection(undefined)}} onSelectionSession={setFeatureSelection} onLocate={selection=>store.setSelections([selection])} onHover={selection=>store.setPreselection(selection??null)} onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))}/>}

	<CommandDialog id="context-input-edit" open={Boolean(editingContextInput)} title="编辑上下文输入" size="S"
    onClose={()=>setEditingContextInput(undefined)} confirmLoading={command.isPending}
    confirmDisabled={!canEdit||!editingContextInput?.name.trim()}
    onConfirm={()=>{if(editingView&&editingContextInput)command.mutate(()=>api.editContextInput(editingView.document.id,editingContextInput.id,editingContextInput.name.trim(),editingContextInput.required),{onSuccess:()=>setEditingContextInput(undefined)});}}>
    <CommandField label="名称" width="name"><Input aria-label="上下文输入名称" value={editingContextInput?.name??""} onChange={event=>setEditingContextInput(current=>current?{...current,name:event.target.value}:current)}/></CommandField>
    <Checkbox checked={editingContextInput?.required??false} onChange={event=>setEditingContextInput(current=>current?{...current,required:event.target.checked}:current)}>必需输入</Checkbox>
  </CommandDialog>
	<CommandDialog size="S" setPreviewField={parameterInputPreview.setPreviewField} id="parameter-edit" open={Boolean(editingParameterID)} title="编辑参数" onClose={() => setEditingParameterID(undefined)}
		confirmLoading={command.isPending} confirmDisabled={!canEdit||!parameterSourceReadonly&&parameterInputPreview.pending||Boolean(parameterInputPreview.error)} onConfirm={commitParameterEdit}>
		<Form form={parameterForm} layout="vertical">
			<Form.Item name="key" label="可读别名（可选）" rules={[{pattern:/^$|^[A-Za-z_][A-Za-z0-9_]*$/,
				message:"请输入 ASCII 标识符"}]}><Input /></Form.Item>
			<Form.Item name="source" label={`值或表达式${editingParameterDefinition?`（${parameterInputUnit(editingParameterDefinition,lengthUnit)}）`:""}`} rules={[{required:!parameterSourceReadonly}]}><ParameterReferenceInput disabled={parameterSourceReadonly} parameters={documentParameters(editingView)} excludeId={editingParameterID} unit={lengthUnit}/></Form.Item>
            <ContextInputSource view={editingView} binding={boundContextParameter(editingParameterID)}/>

		</Form>
	</CommandDialog>

    {developerOpen&&<DeveloperInfoPanel view={motionDisplay?.view??editingView??view} selection={store.selection} feature={selected} onClose={()=>setDeveloperOpen(false)}/> }
    {insertOpen && editingView?.document.type === "PRODUCT" && <InsertDocumentDialog key={activeID}
      targetFolderID={editingView.document.folderId} targetID={activeID} rootID={documentID} busy={command.isPending}
      onClose={() => setInsertOpen(false)}
      onInsertDocuments={(ids) => command.mutateAsync(() => api.insertMany(activeID, ids))} />}
    {creatingSolidSketch&&solidSketchWorkflow&&editingView?.part&&<SketchSupportEditor key={`solid-sketch:${editingView.document.id}`} creation insertion={solidSketchWorkflow.inputInsertion} view={editingView} feature={{id:'',type:'SKETCH',bodyId:solidSketchWorkflow.draft.feature.bodyId}} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext}
      onSelectionSession={setFeatureSelection} onInputs={setFeatureInputs} onFrame={frame=>setDatumPreview(frame?{...frame,translation:activeResolvedInstance?.translation,rotation:activeResolvedInstance?.rotation}:undefined)} onPreview={()=>{}}
      onApply={async input=>{
        const generation=sketchCreationScope.current.latest(),workflow=solidSketchWorkflow;
        const updated=await commitInsertedSketch(editingView,input,workflow.inputInsertion);
        if(!sketchCreationScope.current.current(generation))return updated;
        const sketch=createdSketchFeature(editingView,updated),plane=sketch&&featureSketchPlane(updated,sketch);
        if(!sketch||!plane)throw new CommandInputError('已创建草图，但无法进入编辑，请从结构树打开。');
        solidSketchCreated.current=true;setSolidSketchWorkflow({...workflow,created:true,sketchId:sketch.id});
        newSketchSession.current=undefined;store.beginSketch(sketch.id,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));return updated;
      }} onClose={()=>{setCreatingSolidSketch(false);setFeatureSelection(undefined);setFeatureInputs(undefined);setDatumPreview(undefined);if(!solidSketchCreated.current)restoreSolidSketchEditor(solidSketchWorkflow,editingView);}}/>}
    {sketchInsertion&&editingView?.part&&<SketchSupportEditor key={editingView.document.id+(sketchInsertion.intentId??sketchInsertion.afterFeatureId+sketchInsertion.versionId)} view={editingView} feature={{id:"",type:"SKETCH",bodyId:sketchInsertion.bodyId}} insertion={sketchInsertion} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext}
      onSelectionSession={setFeatureSelection} onInputs={setFeatureInputs} onFrame={frame=>setDatumPreview(frame?{...frame,translation:activeResolvedInstance?.translation,rotation:activeResolvedInstance?.rotation}:undefined)} onPreview={()=>{}}
      onApply={async input=>{
        const generation=sketchCreationScope.current.latest();
        const updated=await commitInsertedSketch(editingView,input,sketchInsertion);
        if(!sketchCreationScope.current.current(generation))return updated;
        const sketch=createdSketchFeature(editingView,updated),plane=sketch&&featureSketchPlane(updated,sketch);
        if(!sketch||!plane)throw new CommandInputError("已创建草图，但无法进入编辑，请从结构树打开。");
        newSketchSession.current={documentId:updated.document.id,sketchId:sketch.id,edited:false};store.beginSketch(sketch.id,occurrenceSketchPlane(plane,activeResolvedInstance?.translation,activeResolvedInstance?.rotation));
        return updated;
      }} onClose={()=>{sketchCreationScope.current.cancel();setSketchInsertion(undefined);setFeatureSelection(undefined);setFeatureInputs(undefined);setDatumPreview(undefined);viewport.current?.clearCommandPreview();}}/>}
    {supportSketch&&editingView?.part&&<SketchSupportEditor key={editingView.document.id+supportSketch.id} view={editingView} feature={supportSketch} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext}
      onSelectionSession={setFeatureSelection} onInputs={setFeatureInputs} onFrame={frame=>setDatumPreview(frame?{...frame,translation:activeResolvedInstance?.translation,rotation:activeResolvedInstance?.rotation}:undefined)}
      onPreview={artifact=>{if(artifact)viewport.current?.previewArtifact(artifact,"NEW_BODY",supportSketch.id);else viewport.current?.clearCommandPreview();}}
      onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))}
      onClose={()=>{viewport.current?.clearCommandPreview();setDatumPreview(undefined);setSupportSketch(undefined);}}/>}
    {designInputsOpen&&editingView?.part&&!activeInstancePath&&<DesignInputDialog view={editingView} onClose={()=>{setDesignInputsOpen(false);setFeatureSelection(undefined)}} onApply={refresh} onPreview={artifact=>{if(artifact)viewport.current?.previewArtifact(artifact,"ADD");else viewport.current?.clearCommandPreview()}} onSelectionSession={setFeatureSelection} onLocate={s=>store.setSelections([s])}/>}
    {replacementOpen&&view.product&&<ReplaceInstanceDialog key={view.document.id} view={view} initialInstanceId={replacementInstanceId} onApply={refresh} onClose={()=>{setReplacementOpen(false);setReplacementPreview(undefined);setFeatureSelection(undefined)}}/>}
    {featureMove&&editingView?.part&&<FeatureMoveDialog key={editingView.document.id+featureMove.features.map(f=>f.id).join("/")} view={editingView} features={featureMove.features} digests={featureMove.digests} orderDigest={featureMove.orderDigest}
      onClose={()=>{viewport.current?.clearCommandPreview();setFeatureMove(undefined)}}
      onPreview={(artifact,operation,siblings)=>{if(artifact)viewport.current?.previewArtifact(artifact,operation,undefined,siblings);else viewport.current?.clearCommandPreview()}}
      onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))}/>}
    {sketchDiagnosticsOpen&&editingView?.part&&store.activeSketchID&&editingView.part.features.find(f=>f.id===store.activeSketchID)?.sketch&&<SketchDiagnosticsPanel initialAuto={sketchDiagnosticsOpen==="auto"} key={JSON.stringify([editingView.document.id,store.activeSketchID,activeInstancePath,sketchDiagnosticsOpen])}
      repair={{
       scope:viewContextKey(editingView),
       selected:store.selections.flatMap(item=>item.kind==="visual"&&item.featureId===store.activeSketchID&&item.entityId&&item.documentId===editingView.document.id&&(item.occurrencePath??"")===(activeInstancePath??"")?[item.entityId]:[]),
       inspect:inspection=>viewport.current?.inspectSketch(store.activeSketchID!,editingView.document.versionId,inspection),
       showFeature:feature=>{
         const node=partDependencyTreeNode({entityId:feature.id});
         if(!node)return;
         requestTreeReveal(documentSessions,documentID,{documentId:editingView.document.id,entityId:feature.id,kind:node.kind,occurrence:activeInstancePath,reason:"LOCATE"});
         if(node.selection)store.setSelections([node.selection]);
       },
       analysis:editingView.sketchAnalyses?.[store.activeSketchID],
       dependents:editingView.part.features.filter(f=>sketchRoles(f,store.activeSketchID!).length>0),
       preview:(operations,signal)=>{
        if(historicalSketchId&&activeInstancePath&&!contextScopeForView(editingView))throw new Error("关联输入尚未就绪");
        return api.previewCommand(editingView.document.id,commandForView(editingView,{type:"EDIT_SKETCH",versionId:editingView.document.versionId,sketchId:store.activeSketchID,analyzeSketchPreview:true,operations}),signal)
       },
       apply:(operations,previewId,requestId)=>editSketch(store.activeSketchID!,operations,{requestId,previewId,baseVersionId:editingView.document.versionId}),
       reconnect:(id,queue)=>{setSketchDiagnosticsOpen(false);store.setActiveTool("sketch.project","once");viewport.current?.beginExternalReconnect(id,queue)},
       reselect:feature=>{setSketchDiagnosticsOpen(false);repairProfileRegion(feature)}
      }} feature={editingView.part.features.find(f=>f.id===store.activeSketchID)!} revision={editingView.document.versionId} canEdit={canEdit&&!sketchInteractionBusy&&!command.isPending} onClose={()=>setSketchDiagnosticsOpen(false)}
      onSelect={(ids,constraints,revision)=>showDiagnosticItems(ids,constraints,revision,false)}
      onLocate={(ids,constraints,revision)=>showDiagnosticItems(ids,constraints,revision,true)} onEdit={(constraintId,revision)=>{if(revision!==editingView.document.versionId)return;setSketchDiagnosticsOpen(false);viewport.current?.editDimension({...featureOccurrenceContext,kind:'sketch-constraint',id:`diagnostic:${constraintId}`,constraintId,constraintType:editingView.part!.features.find(f=>f.id===store.activeSketchID)!.sketch!.constraints.find(c=>c.id===constraintId)?.kind??'COINCIDENT',featureId:store.activeSketchID!,documentId:editingView.document.id,ownerDocumentId:editingView.document.id,versionId:revision,occurrencePath:activeInstancePath});}}
      onSuppress={async(constraintId,suppressed,revision)=>{if(revision!==editingView.document.versionId)throw new CommandInputError('草图版本已变化，请重新选择约束。');return editSketch(store.activeSketchID!,[{type:'UPDATE_CONSTRAINT_SUPPRESSION',constraintId,suppressed}]);}}/>}
    {offsetEditor&&editingView?.part&&<SketchOffsetEditor key={editingView.document.id+offsetEditor.sketchId+offsetEditor.offsetId+(activeInstancePath??"")} view={editingView} {...offsetEditor} unit={lengthUnit} onSelectionSession={setFeatureSelection} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext} onClose={()=>{viewport.current?.clearCommandPreview();setFeatureSelection(undefined);setOffsetEditor(undefined);}} onPreview={visualization=>{if(visualization)viewport.current?.previewSketch(visualization,offsetEditor.sketchId);else viewport.current?.clearCommandPreview();}} onApply={input=>command.mutateAsync(()=>api.command(editingView.document.id,input))}/> }
    {solidEditor && editingView?.part && <SolidFeatureEditor initialFace={store.selection?.kind==="face"&&currentSolidItems([store.selection]).length===1&&!solidEditor.insertion} continuous={solidEditor.continuous} inherited={solidEditor.inherited}
      onCreated={solidEditor.creation?(created,continuous,revision)=>{
        const id=creationCommand(created);
        if(!id||created.evaluationStatus)return;
        const quantities=reuseDimensions({type:created.type,id:"",operation:created.operation,
          thinWall:created.thinWall?.rib?created.thinWall:undefined,sweep:created.sweep?{...created.sweep,path:{sketchId:"",entityIds:[]}}:undefined},created);
        successfulSolid.current.set(id,quantities);setLastSolid(quantities);
        if(continuous)setRepeatAfter({id,document:editingView.document.id,revision,previous:editingView.document.versionId,path:activeInstancePath});
      }:undefined}
      key={editingView.document.id+solidEditor.feature.id+solidEditor.feature.type+(solidEditor.insertion?.intentId??"")} view={editingView} feature={solidEditor.feature} digest={solidEditor.digest} insertion={solidEditor.insertion} resume={solidEditor.resume} unit={solidEditor.resume?.unit??lengthUnit} onSketch={assistantHandoff.current?undefined:enterSolidSketch} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext} onSelectionSession={setFeatureSelection} onInputArtifact={featureInputChanged}
      intentRequestId={handoffEditorIntent(assistantHandoff.current,editingView.document.id,editingView.document.versionId,solidEditor.feature.type)}
      onClose={()=>{const handoff=assistantHandoff.current;assistantHandoff.current=undefined;if(handoff&&handoff.state!=="COMMITTED")void finishAssistantHandoff(handoff,handoff.state==="UNKNOWN"?"UNKNOWN":"CANCELLED");viewport.current?.clearCommandPreview();setSolidEditor(undefined);setGeometryEditor(undefined);}}
      onPreview={(artifact,operation,sketchFeatureId,sibling)=>{if(artifact)viewport.current?.previewArtifact(artifact,operation,sketchFeatureId,sibling);else viewport.current?.clearCommandPreview();}}
      onApply={async input=>{
        const handoff=assistantHandoff.current,matched=handoffMatchesCommit(handoff,editingView.document.id,editingView.document.versionId,input);
        if(handoff&&input.requestId===handoff.domainRequestId&&!matched)throw new Error(handoff.state==="UNKNOWN"?"原请求提交结果未知，请先在建模助手核对操作结果，勿再次提交":"接管目标、版本或操作已变化，请取消工具并重新规划");
        let updated:DocumentView;
        try{updated=await commitAtPosition(editingView,()=>api.command(editingView.document.id,input),solidEditor.insertion);}catch(cause){if(matched&&handoff)handoff.state="UNKNOWN";throw cause;}
        if(matched&&handoff){handoff.state="COMMITTED";void finishAssistantHandoff(handoff,"COMPLETED");}
        return updated;
      }} />}
    {geometryEditor&&editingView?.part&&<GeometricFeatureEditor onCurveInputs={setCurveInputs} key={editingView.document.id+":"+(geometryEditor.feature.id||"new")+":"+geometryEditor.feature.geometry?.kind} view={editingView} feature={geometryEditor.feature} digest={geometryEditor.digest} unit={lengthUnit} onSelectionSession={setFeatureSelection} onClose={()=>{viewport.current?.clearCommandPreview();setGeometryEditor(undefined)}} onPreview={(artifact,operation)=>{if(artifact)viewport.current?.previewArtifact(artifact,operation);else viewport.current?.clearCommandPreview()}} onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))}/>}
    {booleanDialog && editingView?.part && <BooleanFeatureDialog key={editingView.document.id+":"+(booleanDialog.feature?.id??"new")} view={editingView} initial={booleanDialog.feature} suggestion={booleanDialog.suggestion} digest={booleanDialog.digest} bodyId={workingBodyID} occurrencePath={activeInstancePath} occurrenceContext={featureOccurrenceContext} onSelectionSession={setFeatureSelection} onInputArtifacts={setFeatureInputs}
      onClose={()=>{viewport.current?.clearCommandPreview();setBooleanDialog(undefined);}}
      onPreview={(artifact,operation,siblings)=>{if(artifact)viewport.current?.previewArtifact(artifact,operation,undefined,siblings);else viewport.current?.clearCommandPreview();}}
      onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))} />}
    {patternOpen && editingView?.document.type === "PRODUCT" && <InstancePatternDialog
      view={editingView} seed={store.selection} onSelectionSession={setFeatureSelection}
      parentOccurrencePath={activeInstancePath} parentRotation={activeResolvedInstance?.rotation}
      busy={command.isPending} onPreview={previewInsertPattern}
      onClose={() => { previewInsertPattern(); setPatternOpen(false); }}
      onApply={(input) => command.mutateAsync(() => api.patternInstances(activeID, input))} />}
    <CommandDialog size="S" id="new-part-component" open={Boolean(newPartTarget)} title="新建零件"
      onClose={() => setNewPartTarget(undefined)} confirmLoading={command.isPending}
      onConfirm={async () => createPartComponent(await newPartForm.validateFields())}>
      <Form form={newPartForm} layout="vertical">
        <Form.Item name="name" label="零件名称" rules={[{ max: 120 }]}><Input placeholder="留空自动分配 Part1、Part2…" /></Form.Item>
        <Form.Item name="description" label="说明" rules={[{ max: 500 }]}><Input.TextArea rows={2} /></Form.Item>
      </Form>
    </CommandDialog>
    {referenceEditor&&editingView?.part&&<ReferenceElementEditor key={editingView.document.id+referenceEditor.kind+(referenceEditor.id??'')+(activeInstancePath??'')} kind={referenceEditor.kind} id={referenceEditor.id} defaultGeometricalSetID={workingGeometricalSetID} view={editingView} unit={lengthUnit} occurrencePath={activeInstancePath} placement={{translation:activeResolvedInstance?.translation,rotation:activeResolvedInstance?.rotation}} onClose={()=>setReferenceEditor(undefined)} onSelectionSession={setFeatureSelection} onPreview={setDatumPreview} onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))}/>}
    <CommandDialog id="geometrical-set-edit" open={!!geometricalSetEditor} size="S" title={geometricalSetEditor?.id?'编辑几何图形集':'创建几何图形集'} onClose={()=>setGeometricalSetEditor(undefined)} confirmLoading={command.isPending} onConfirm={()=>{if(!editingView||!geometricalSetEditor)return;const set=geometricalSetEditor;command.mutate(()=>api.command(editingView.document.id,{type:set.id?'EDIT_GEOMETRICAL_SET':'CREATE_GEOMETRICAL_SET',targetId:set.id,name:set.name,geometricalSetId:set.parentId}),{onSuccess:()=>setGeometricalSetEditor(undefined)})}}>
      <CommandField label="名称"><Input value={geometricalSetEditor?.name??''} placeholder="自动命名" onChange={event=>setGeometricalSetEditor(current=>current?{...current,name:event.target.value}:current)}/></CommandField>
      <CommandField label="父集合"><Select value={geometricalSetEditor?.parentId??''} options={[{value:'',label:'Part'},...(editingView?.part?.geometricalSets??[]).filter(set=>set.id!==geometricalSetEditor?.id).map(set=>({value:set.id,label:set.name}))]} onChange={value=>setGeometricalSetEditor(current=>current?{...current,parentId:value}:current)}/></CommandField>
      {geometricalSetEditor?.id&&<Button type="text" onClick={()=>{const id=geometricalSetEditor.id!;setGeometricalSetEditor(undefined);setContainerTargets({targets:[{targetKind:'GEOMETRICAL_SET',targetId:id}],dissolve:true})}}>解散集合…</Button>}
    </CommandDialog>
    {datumEditor && editingView?.part && <DatumEditor key={editingView.document.id+datumEditor+(editingDatumId??"")+(activeInstancePath ?? "")} kind={datumEditor} datumId={editingDatumId} view={editingView} seed={store.selections} unit={lengthUnit}
      occurrencePath={activeInstancePath} placement={{translation:activeResolvedInstance?.translation,rotation:activeResolvedInstance?.rotation}}
      onClose={()=>setDatumEditor(undefined)} onSelectionSession={setFeatureSelection} onPreview={setDatumPreview}
      onApply={input=>command.mutateAsync(Object.assign(()=>api.command(editingView.document.id,input),{inlineFailure:true}))} />}
    <CommandDialog size="S" id="version" open={versionOpen} title="创建命名版本" onClose={() => setVersionOpen(false)}
      onConfirm={async () => createVersion(await versionForm.validateFields())}>
      <Form form={versionForm} layout="vertical"><Form.Item name="name" label="版本名称" rules={[{ required: true }]}><Input placeholder="V1 - Initial concept" /></Form.Item>
        <Form.Item name="description" label="说明"><Input.TextArea rows={3} /></Form.Item></Form>
    </CommandDialog>
    <ShareDialog resource={shareResource} onClose={() => setShareResource(undefined)} />
  </section></CommandFormContext.Provider></CommandProvider>;
}

function SolidShortcuts({view,items,last,enabled,run}:{view:DocumentView;items:SelectionItem[];last?:Feature;enabled:(id:string)=>boolean;run:(id:string,reuseId?:string)=>void}){
  const labels:Record<string,string>={"part.pad":"拉伸","part.pocket":"切除","part.revolve":"旋转","part.loft":"放样","part.sweep":"扫掠","part.hole":"孔","part.fillet":"圆角","part.chamfer":"倒角","part.shell":"抽壳","part.draft":"拔模","part.boolean":"布尔运算"};
  const ids=solidSuggestions(items,view).filter(enabled);
  const item=items.length===1?items[0]:undefined;
  const source=item&&["feature","pad"].includes(item.kind)?view.part?.features.find(f=>f.id===(item.entityId??item.id)&&!f.evaluationStatus):undefined;
  const copy=source&&creationCommand(source),repeat=last&&creationCommand(last);
  const canCopy=copy&&enabled(copy),canRepeat=repeat&&repeat!=="part.shell"&&!ids.includes(repeat)&&enabled(repeat);
  if(!canCopy&&!canRepeat&&!ids.length)return null;
  return <div role="group" aria-label="实体快捷操作" className="solid-shortcuts">
    {ids.map(id=><button key={id} onClick={()=>run(id)}>{labels[id]}</button>)}
    {canCopy&&<button onClick={()=>run(copy,source!.id)}>沿用 {source?.name} 参数</button>}
    {canRepeat&&<button onClick={()=>run(repeat)}>重复{creationName(last!)}</button>}
  </div>;
}

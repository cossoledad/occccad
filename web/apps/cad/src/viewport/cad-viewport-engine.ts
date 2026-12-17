import {orientInOccurrence,followOccurrence} from "./occurrence-camera";
import {paneRect,detailCamera,matchesPath,within,type DetailPane} from "./viewport-partition";
import type {InspectionRegion,SketchInspection} from "../cad/sketch/sketch-diagnostics";
import {makeSurfaceGeometry,SurfaceGeometryPool} from "../cad/rendering/surface-geometry";
import { ViewportSnapshots } from "./viewport-snapshot";
import { meshTopologyIndex } from "../cad/rendering/mesh-topology-index";
import { triangleCount } from "../cad/visual/packed-mesh";
import type {EdgePresentation} from '../cad/rendering/natural-edges';
import {CurvatureOverlay} from '../cad/rendering/curvature-overlay';
import type {ShapeQualityReport,CurvatureMode} from '../cad/analysis/shape-quality';
import {geometryBindingKey,makeCurvePreview} from '../cad/rendering/geometry-feature-visual';
import {viewContextKey} from "../api/context-edit-scope";
import {SectionCaps} from '../cad/rendering/section-caps';
import {assemblyReferenceInContext} from "../cad/assembly/assembly-reference";
import {assemblyPublicationSelection,assemblyPublicationCandidates,type AssemblyPublicationChoice} from "../features/workbench/assembly-publication-selection";
import {SectionManipulator,type SectionEditSession} from "../cad/interaction/section-manipulator";
import {sectionClippingPlanes,sectionRepresentation} from "../cad/rendering/section-presentation";
import {snapFrame} from "../cad/interaction/manipulator-snap";
import {CommandInputError} from "../cad/command/operation-failure";
import type {SpatialAnalysis,SpatialReport} from "../cad/assembly/spatial-analysis";
import {MeasurementOverlay} from '../cad/measurement/measurement-overlay';
import {measurements,measurementSelection,measurementInteraction,type MeasurementReport} from '../cad/measurement/measurement';
import {interferenceDisplayIndex,type StaticInterferenceReport} from "../cad/assembly/static-interference";
import {contextScopeForView,contextResultMatchesActiveView} from "../api/context-edit-scope";
import {SketchIntersectionTool} from "../cad/tool/sketch-intersection-tool";
import {SketchIntersectionCache} from "../cad/interaction/sketch-intersections";
import type {CapturedSketchReference} from "../cad/sketch/sketch-point-capture";
import {InteractionGeometryCache} from "../cad/rendering/interaction-geometry-cache";
import {contourProjectionUpdater} from "../cad/rendering/contour-projection";
import {LineSegmentsGeometry} from "three/addons/lines/LineSegmentsGeometry.js";
import {makeHighlightLineMaterial} from "../cad/rendering/interaction-highlight";
import {LineSegments2} from "three/addons/lines/LineSegments2.js";
import type {LineMaterial} from "three/addons/lines/LineMaterial.js";
import {stableCadOpaqueSort} from "../cad/rendering/surface-depth-pass";
import {frameDocuments} from "./display-receipt";
import { ScenePresentation } from "../cad/rendering/scene-presentation";
import { DEFAULT_SCENE_SETTINGS, normalizeSceneSettings,sceneGridColor, sceneBackgroundIsLight, type SceneSettings } from "../cad/rendering/scene-settings";
import {validMotionPose} from "../cad/assembly/motion-study";
import {mechanismConstraints} from '../cad/assembly/mechanism-constraints';
import {isExternalProjectionSource,projectionScopeForView} from "../cad/interaction/external-projection-selection";
import { featureContribution, topologyFeatureAssociation, sameDisplayContext } from "../cad/interaction/feature-association";
import { patternEntityStatus } from "../features/workbench/pattern-selection";
import { DATUM_AXIS_PIXELS,DATUM_PLANE_PIXELS,STANDARD_REFERENCE_RANGE,makeDatumPlaneReference, makeDatumAxisReference, type DatumPreview } from "../cad/rendering/datum-reference";
import {palette, colorNumber} from "../design/visual-tokens";
import {curveStatusIcon} from "../cad/rendering/curve-status-icon";
import {displayCurveInputs,type CurveInputSession} from "../cad/interaction/curve-input-feedback";
import { featureSelectionHit, pickFeatureSelection, type FeatureSelectionSession } from "../cad/interaction/feature-selection";
import { makeSplineControlFeedback } from "../cad/rendering/spline-control-feedback";
import { useUIPreferences, sketchLabelPositionKey } from "../state/ui-preferences";
import { sketchMarqueeContains, type SketchScreenPoint } from "../cad/interaction/sketch-marquee";
import { SketchModalInputController } from "../cad/sketch/sketch-modal-input";
import type { SketchReferenceSelectionRequest } from "../cad/sketch/sketch-reference-selection-session";
import type { SketchEditCandidatePreview } from "../cad/sketch/sketch-edit-preview";
import { sketchCommitResultUnknown } from "../cad/tool/sketch-command-session";
import { SelectionInputResult } from "../cad/input/input-types";
import type { SketchCommandState, SketchCommandAction, SketchCommitIntent, SketchCommitResult, SketchCommitReceipt } from "../cad/tool/sketch-command-session";
import { VisualRepository, type DisplayArtifact as Artifact, type DisplayDocumentView as DocumentView } from "../cad/visual/visual-repository";
import { DEFAULT_VISUAL_PRECISION, type VisualPrecision } from "../cad/visual/visual-precision";
import { assemblyConstraintReferences } from "../cad/assembly/assembly-capability";
import type { DocumentSessions } from "../cad/document/document-session";
import { captureDocumentCamera, documentCameraState, documentCameraPose, restoreDocumentCamera } from "../cad/navigation/document-camera-state";
import type {MotionPresentation} from "../cad/assembly/motion-presentation";
import {applyMotionFrame,motionViewpointAt} from "../cad/assembly/motion-frame";
import {makeMotionMarkers,disposeMotionMarkers} from "../cad/assembly/motion-markers";
import {updateAnalysisGuides} from "../cad/rendering/analysis-guides";
import { AssemblyInteractionController,assemblyInteractionFailureState, type AssemblyInteractionBegin, type AssemblyInteractionSession, type AssemblyInteractionUpdate, type AssemblyInteractionFrame, type AssemblyInteractionCommit, type AssemblyInteractionState } from "../cad/assembly/assembly-interaction";
import { makeSketchReferenceAxis, sketchAxisEndpoints } from "../cad/rendering/sketch-reference-axis";
import { createStudioEnvironment } from "../cad/rendering/studio-environment";
import { raycastDatumAxis,raycastDatumPoint } from "../cad/interaction/datum-axis-picking";
import { applySolidDisplaySettings } from "../cad/rendering/solid-render-mode";
import { updateScreenLines } from "../cad/rendering/screen-space-lines";
import {SceneRenderIndex} from "../cad/rendering/scene-render-index";
import { DEFAULT_GRID_VISIBILITY, DEFAULT_SOLID_DISPLAY, DEFAULT_REFERENCE_VISIBILITY, referenceCategory, type ReferenceVisibility, type SolidDisplaySettings } from "../cad/rendering/display-settings";
import { instancePatternOffsets, type InstancePatternPreview } from "../features/workbench/instance-pattern";
import type { CadCamera } from "../cad/navigation/camera-rig";
import { convertProjection, resizeCamera, fitPerspectiveView, updatePerspectiveClipping, DEFAULT_PERSPECTIVE_FOV } from "../cad/navigation/projection-camera";
import { ViewTransition } from "../cad/navigation/view-transition";
import { normalViewFrame, type NormalViewPlane } from "../cad/navigation/normal-view";
import { makeFeatureEdges } from "../cad/rendering/feature-edges";
import {booleanRegionStyle,booleanRoleColors} from "../cad/rendering/boolean-region-style";
import { hideFeaturePreviewInput, makeFeaturePreview, type FeaturePreviewOperation } from "../cad/rendering/feature-preview";
import { adaptiveGridSpacing, PlaneGrid } from "../cad/rendering/plane-grid";
import { SceneGroundPlacement, includeVisibleSketchBounds, sceneGroundVisible, type SceneGridDisplay } from "../cad/rendering/scene-ground";
import { sceneSketchColors, SketchColorAdapter } from "../cad/rendering/sketch-colors";
import { showSketchAnnotations } from "../cad/rendering/sketch-scene-presentation";
import { fitOrthographicView, updateOrthographicClipping, orientPlaneView, restoreView, saveView, standardView, viewFocus, type SavedView } from "../cad/navigation/orthographic-view";
import * as THREE from "three";
import {occurrenceSnapshot,refreshOccurrenceSelection} from "../cad/assembly/assembly-occurrence-snapshot";
import {exactSnapCandidates,ManipulatorSnapCache,type SupportInspection} from "../cad/interaction/manipulator-snap";
import {assemblyGeometryRef} from "../cad/assembly/assembly-reference";
import { acceleratedRaycast } from "three-mesh-bvh";
import { InputManager } from "../cad/input/input-manager";
import { snapshotTransform, TransformTransitionSystem, type TransformPose } from "../cad/animation/transform-transition";
import type { InputState } from "../cad/input/input-types";
import { InteractionRouter } from "../cad/interaction/interaction-router";
import { SelectionController } from "../cad/interaction/selection-controller";
import { SelectionIndex } from "../cad/interaction/selection-index";
import { AssemblyManipulator, type ManipulatorAnchor } from "../cad/interaction/assembly-manipulator";
import { projectSketchFeatureSelection, selectionModeForTool, sketchContextLayerVisibility, type SelectionMode } from "../cad/interaction/selection-mode";
import { treeVisibilityOverride, type TreeVisibilityOverrides } from "../cad/interaction/tree-visibility";
import { visibilityResolverForView, type DisplayAddress, type VisibilityResolver } from "../cad/interaction/visibility-resolver";
import { sameSelection, sameSelections, selectionKey } from "../cad/interaction/selection-identity";
import { resolveSketchReference, type SketchReferencePickKind } from "../cad/interaction/sketch-reference-pick";
import { SketchSnapHint } from "../cad/rendering/sketch-snap-hint";
import { preferSketchCrossing, resolveSketchSnap, type SketchSnapResult } from "../cad/interaction/sketch-snap";
import { allowsSelection, allowsSelectionInContext, DEFAULT_CAPTURE_SETTINGS, type CaptureSettings } from "../cad/interaction/capture-settings";
import { NavigationController, type NavigationSnapshot } from "../cad/navigation/navigation-controller";
import { navigationCursor } from "../cad/navigation/navigation-cursor";
import { selectionOrbitTarget } from "../cad/navigation/navigation-orbit-target";
import { NavigationHUD } from "../cad/navigation/hud/navigation-hud";
import { CAD_GEOMETRY_LAYER, markNavigationPickable, NavigationPicker } from "../cad/navigation/navigation-picker";
import type { NavigationAction, NavigationProfileID } from "../cad/navigation/navigation-profile";
import { CadBackground } from "../cad/rendering/cad-background";
import { CadMaterialFactory } from "../cad/rendering/cad-material-factory";
import { surfaceAppearanceMaterials, scopedSurfaceAppearance, materialAllowsPick, applyEdgeAppearance, applyReferenceAppearance } from "../cad/rendering/surface-appearance";
import { visualSelection, visualType } from "../cad/rendering/visualization-render-model";
import { CATIA_VISUAL_THEME } from "../cad/rendering/cad-visual-theme";
import { SketchDragDisplay } from "../cad/rendering/sketch-drag-display";
import { SKETCH_FEEDBACK_ORDER, SKETCH_ELEMENT_STYLE, sketchGeometryPickPriority } from "../cad/rendering/sketch-feedback-style";
import { makeDatumReferenceLine, makeOcclusionVisibleHighlightLine, makeOcclusionVisibleSegments,
  makeSketchOverlayLine, updateHighlightLineResolution } from "../cad/rendering/interaction-highlight";
import { makeConstraintDimensionLabel, makeSketchConstraintRenderable, sketchAnnotationIssue } from "../cad/rendering/sketch-constraint-renderer";
import { arrangeSketchConstraintBadges } from "../cad/rendering/sketch-constraint-badges";
import { isDimensionConstraintKind, type ConstraintKind } from "../cad/sketch/sketch-constraint-definition";
import { sketchReferenceEntities, buildSketchConstraintLayout, sketchConstraintOnMovedGeometry, measureSketchDimension } from "../cad/sketch/sketch-constraint-layout";
import { sketchReferenceDimensions, SKETCH_INPUT_POLICY } from "../cad/sketch/sketch-input-policy";
import { sampleSketchEntity, ellipsePoint, sketchEntityPoint, splineEditablePoints, splineReferencePoint } from "../cad/sketch/sketch-geometry";
import { CadShaderLibrary } from "../cad/rendering/shader/cad-shader-library";
import { manipulatorFrame, transformAroundWorldPivot, viewportMetrics, worldUnitsPerCssPixel } from "../cad/rendering/viewport-metrics";
import { randomUUID } from "../utils/random-uuid";
import { assemblyConstraintGlyph } from "../cad/assembly/assembly-constraint-ux";
import { SlotSketchTool, CommonTangentTool, ControlSplineSketchTool, EllipseSketchTool, EllipticalArcSketchTool, CenterRectangleSketchTool, OrientedRectangleSketchTool, ThreePointCircleSketchTool, ThreePointArcSketchTool, ArcSketchTool, AssemblyConstraintTool, AssemblyMoveTool, CircleSketchTool, ConstraintSketchTool, LineSketchTool, LinearDimensionSketchTool, PointSketchTool, PolylineSketchTool, ProjectExternalGeometrySketchTool, RectangleSketchTool, RegularPolygonSketchTool, SelectTool, SplineSketchTool, type AssemblyConstraintToolKind, type ToolViewportPort } from "../cad/tool/cad-tool";
import { SketchEditTool } from "../cad/tool/sketch-edit-tool";
import { ToolManager } from "../cad/tool/tool-manager";
import type {
  Artifact as ArtifactDescriptor, AssemblyGeometryRef, AxisSystem, DatumAxis, DatumPlane, DocumentStructureNode, DocumentView as DocumentDescriptor, Feature, PlaneName, Publication, ReferenceGeometry, Selection, SelectionItem, SketchConstraint, SketchEntity, SketchGeometryRef, SketchOperation, SketchPlane, Vec2, Vec3, VisualizationManifest,
} from "../types";

type Callbacks = {
  publicationChoiceRequested?:(choice:AssemblyPublicationChoice)=>void;
  documentDisplayed?:(documentId:string,revisionId:string)=>void;
  sceneMetricsChanged?:(metrics:import("../cad/rendering/scene-settings").SceneMetrics)=>void;
  selectionsChanged: (selections: SelectionItem[]) => void;
  revealSketchConstraint: (selection:Extract<SelectionItem,{kind:"sketch-constraint"}>)=>void;
  preselectionChanged: (selection: Selection) => void;
  sketchOperations: (featureID: string, operations: SketchOperation[], intent?:SketchCommitIntent) => Promise<SketchCommitResult>;
  sketchCommandChanged?: (state:SketchCommandState|undefined)=>void;
  sketchReceiptChanged?:(receipt:SketchCommitReceipt|undefined)=>void;
  sketchReceiptCheck?:(receipt:SketchCommitReceipt)=>Promise<SketchCommitResult>;
  sketchIntersections?:(documentId:string,input:{versionId:string;sketchId:string;entityIds:string[]},signal:AbortSignal)=>Promise<import("../cad/interaction/sketch-intersections").SketchIntersections>;
  sketchPreview?:(featureId:string,operations:SketchOperation[],signal?:AbortSignal)=>Promise<import("../types").CommandPreview>;
  toolPromptChanged: (prompt: string) => void;
  toolUseCompleted: () => void;
  dimensionEditRequested: (request: { mode: "edit"; featureId: string; constraintId: string; value?: number; unit: "mm" | "deg"; x: number; y: number }) => void;
  dimensionCreateRequested: (request: { mode: "create"; featureId: string; kind: "DISTANCE"|"HORIZONTAL_DISTANCE"|"VERTICAL_DISTANCE"|"LENGTH"|"RADIUS"|"DIAMETER"|"MIN_CLEARANCE"|"MAX_SPAN"|"ARC_LENGTH"|"MAJOR_RADIUS"|"MINOR_RADIUS"|"ANGLE";
    angleSector?:SketchConstraint["angleSector"];references: SketchGeometryRef[]; labelPosition: Vec2; value: number; unit: "mm"|"deg"; x: number; y: number }) => void;
  activeToolChanged: (toolID: import("../state/workbench-store").WorkbenchToolID) => void;
  instanceMoved: (documentId: string, candidate: AssemblyInteractionCommit) => Promise<void>;
  assemblyInteractionBegin: (documentId: string, input: AssemblyInteractionBegin, signal: AbortSignal) => Promise<AssemblyInteractionSession>;
  assemblyInteractionUpdate: (documentId: string, input: AssemblyInteractionUpdate, signal: AbortSignal) => Promise<AssemblyInteractionFrame>;
  assemblyInteractionCancel: (documentId: string, sessionId: string) => Promise<unknown>;
  assemblyInteractionState?: (state: AssemblyInteractionState, reason?: string) => void;
  operationFailed?:(error:unknown)=>void;
  inspectAssemblySupports?:(documentId:string,references:AssemblyGeometryRef[],signal:AbortSignal)=>Promise<SupportInspection>;
  assemblyConstraintRequested: (kind: AssemblyConstraintToolKind, references: AssemblyGeometryRef[],members?:import("../types").AssemblyGroupMember[]) => void;
  documentViewReady?: (documentId: string, restoredCamera: boolean) => void;
  debugStateChanged?: (state: ViewportDebugState) => void;
};

type SolidContext = {
 result?:import("../types").GeometryResultReference;
  bodyId?: string;
  displayStageFeatureId?:string;
  contextVariantKey?: string;
  instancePath?: SelectionItem["instancePath"];
  documentId: string; versionId?: string; geometryKey: string; occurrencePath: string; treeNodeId: string; instanceId?: string;
};

type SolidBinding = { group: THREE.Group; mesh: THREE.Mesh; artifact: Artifact; context: SolidContext; appearance?:import("../types").ResolvedAppearance; defaultColor:number; renderedAppearanceDigest?:string };
export type ViewportEditContext = { view: DocumentDescriptor; occurrencePath?: string; translation?: Vec3;
  rotation?: [number, number, number, number]; bodyTreeNodeId?: string; historicalBoundary?:import("./feature-input-display").FeatureInputBoundary; liveDefinitionProjection?: boolean };

// A Product viewport owns the assembly scene, while sketch interaction belongs
// to the active occurrence's reference document. Keeping this decision in one
// place prevents hit testing and constraint tools from accidentally reading the
// root Product (which intentionally has no Part feature collection).
export function sketchInteractionView(view?: DocumentDescriptor, editContext?: ViewportEditContext): DocumentDescriptor | undefined {
  if (editContext?.view.document.type === "PART") return editContext.view;
  return view?.document.type === "PART" ? view : undefined;
}

export function datumAxisHitAccepted(distanceToRay: number | undefined, tolerance: number): boolean {
  return distanceToRay !== undefined && distanceToRay <= tolerance;
}

export function bindPublicationSelection(selection: SelectionItem, root?: DocumentStructureNode): SelectionItem {
  if (!root || selection.publicationId) return selection;
  const matches: Array<{ id: string; publication: Publication }> = [];
  const matchingBodyIds = new Set<string>();
  const scanBodies = (node: DocumentStructureNode) => {
    if (node.kind === "BODY" && node.documentId === selection.documentId && node.geometryKey === selection.geometryKey &&
        node.versionId === selection.versionId &&
        (node.instancePath?.canonical ?? "") === (selection.occurrencePath ?? "") && node.bodyId) {
      matchingBodyIds.add(node.bodyId);
    }
    node.children?.forEach(scanBodies);
  };
  scanBodies(root);
  const visit = (node: DocumentStructureNode) => {
    const source = node.publication;
    const forwarded = node.productPublication;
    const resolution = source?.resolution ?? forwarded?.resolution;
    const occurrencePath = source ? node.instancePath?.canonical ?? "" : forwarded?.target.instancePath.canonical ?? "";
    // Implicit binding may only use a port owned by the geometry document.
    // Product-owned ports are selected explicitly, never impersonate Part ports.
    if(node.documentId!==selection.documentId){node.children?.forEach(visit);return;}
    const topologyMatches = resolution?.status === "CONNECTED" && resolution.topologyKind?.toLowerCase() === selection.kind &&
      "topologyId" in selection && resolution.localId === selection.topologyId &&
      resolution.geometryKey === selection.geometryKey && (node.versionId??resolution.resolvedVersionId) === selection.versionId &&
      (source?.target.persistentSelection?.sourceBodyId
        ? source.target.persistentSelection.sourceBodyId === selection.bodyId
        : matchingBodyIds.size === 1 && matchingBodyIds.has(selection.bodyId ?? ""));
    const datumID = source?.target.datumId ?? resolution?.geometryId;
    const datumType = ({plane:'PLANE',axis:'AXIS','axis-system':'FRAME','reference-point':'POINT'} as Record<string,string>)[selection.kind];
    const axisMatches = selection.kind !== 'axis' || (source?.target.axis ?? '') === (selection.axis === 'DATUM' ? '' : selection.axis ?? '');
    const datumMatches = resolution?.status === "CONNECTED" &&
      datumType === (source?.type ?? forwarded?.type) && axisMatches && datumID && selection.entityId === datumID && (node.versionId??resolution.resolvedVersionId)===selection.versionId;
    if ((source || forwarded) && occurrencePath === (selection.occurrencePath ?? "") && (topologyMatches || datumMatches)) {
      const publication: Publication = source ?? {
        id: forwarded!.id, name: forwarded!.name, type: forwarded!.type, semanticPurpose: forwarded!.semanticPurpose,
        compatibilityVersion: forwarded!.compatibilityVersion,
        target: { kind: resolution?.topologyKind ? "TOPOLOGY" : "DATUM", sourceVersionId: resolution?.resolvedVersionId },
        contract: forwarded!.contract, resolution: forwarded!.resolution,
      };
      matches.push({ id: source?.id ?? forwarded!.id, publication });
    }
    node.children?.forEach(visit);
  };
  visit(root);
  return matches.length === 1 ? { ...selection, publicationId: matches[0].id, publication: matches[0].publication } : selection;
}

export type ViewportDebugState = {
  sceneGrid?:SceneGridDisplay;
  viewTransitionActive?: boolean;
  input: InputState;
  activeTool: string;
  selectionKeys?: string[];
  highlightedVisible?: number;
  featureSelection?:{role:string;count:number;overlays:number};
  datumPreview?:{kind:string;origin:Vec3;direction:Vec3};
  navigationProfile: NavigationProfileID;
  navigationAction: NavigationAction;
  navigation?: NavigationSnapshot;
  hudScreen?: { x: number; y: number };
};

const planeColors: Record<PlaneName | "CUSTOM", number> = { XY: CATIA_VISUAL_THEME.axisZ, XZ: CATIA_VISUAL_THEME.axisY, YZ: CATIA_VISUAL_THEME.axisX, CUSTOM: CATIA_VISUAL_THEME.reference };

function planeFrame(plane: PlaneName | SketchPlane): { origin: THREE.Vector3; normal: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3 } {
  if (typeof plane !== "string") {
    const normal = new THREE.Vector3().fromArray(plane.normal).normalize();
    const u = new THREE.Vector3().fromArray(plane.uDirection).normalize();
    return { origin: new THREE.Vector3().fromArray(plane.origin), normal, u, v: normal.clone().cross(u).normalize() };
  }
  if (plane === "XY") return { origin: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) };
  if (plane === "XZ") return { origin: new THREE.Vector3(), normal: new THREE.Vector3(0, -1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1) };
  return { origin: new THREE.Vector3(), normal: new THREE.Vector3(1, 0, 0), u: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(0, 0, 1) };
}

function localToWorld(plane: PlaneName | SketchPlane, point: Vec2): THREE.Vector3 {
  const frame = planeFrame(plane);
  return frame.origin.clone().addScaledVector(frame.u, point[0]).addScaledVector(frame.v, point[1]);
}

function worldToLocal(plane: PlaneName | SketchPlane, point: THREE.Vector3): Vec2 {
  const frame = planeFrame(plane); const relative = point.clone().sub(frame.origin);
  return [relative.dot(frame.u), relative.dot(frame.v)];
}

function sketchDiagnosticColor(status: string | undefined, construction = false): number {
  if (construction&&!['CONFLICTING','FAILED','INVALID','INVALID_MODEL','REDUNDANT'].includes(status??'')) return CATIA_VISUAL_THEME.sketchConstruction;
  switch (status) {
  case "SOLVED":
  case "FULLY_CONSTRAINED": return CATIA_VISUAL_THEME.sketchSolved;
  case "UNDER_CONSTRAINED": return colorNumber(palette.sketchUnderconstrained);
  case "CONFLICTING":
  case "FAILED":
  case "INVALID":
  case "INVALID_MODEL": return CATIA_VISUAL_THEME.sketchInvalid;
  case "REDUNDANT": return CATIA_VISUAL_THEME.sketchRedundant;
  default: return CATIA_VISUAL_THEME.sketchProfile;
  }
}

function rayPlane(plane: PlaneName | SketchPlane): THREE.Plane {
  const frame = planeFrame(plane);
  return new THREE.Plane().setFromNormalAndCoplanarPoint(frame.normal, frame.origin);
}

function constraintTreeNodeID(featureTreeNode: string, kind: ConstraintKind, constraintID: string): string {
  const group = isDimensionConstraintKind(kind) ? "dimensions" : "logical";
  return `${featureTreeNode}/constraints/${group}/constraint:${constraintID}`;
}

function makeGeometry(artifact: Artifact, pickable = true): THREE.BufferGeometry {
  return makeSurfaceGeometry(artifact.mesh,pickable);
}


export class CadViewportEngine {
  private readonly surfaceGeometries = new SurfaceGeometryPool();
  private moveFinalization?:Promise<void>;
  private toolActivationGeneration=0;
  async settleAssemblyInteraction():Promise<void>{
    await this.moveFinalization;
    if(this.moveCommitPending||this.moveInteraction.hasUncommittedFinal||this.moveManipulator.isDragging())
      throw Object.assign(new Error("请先确认、重试或取消尚未保存的移动。"),{code:"ASSEMBLY_OPERATION_PENDING"});
  }
  private readonly scene = new THREE.Scene();
  private readonly sceneObjects = new SceneRenderIndex(this.scene);
  private readonly analysisScene = new THREE.Scene();
  private readonly analysisObjects = new SceneRenderIndex(this.analysisScene);
  private motionMarkers?:THREE.Group;
  private motionPresentation?:MotionPresentation;
  showRemainingMotion(motion?:MotionPresentation):void {
    disposeMotionMarkers(this.motionMarkers);this.motionMarkers=undefined;this.motionPresentation=undefined;
    const context=this.editContext?.view??this.view;
    if(motion?.freedom&&context?.document.id===motion.documentId&&context.document.versionId===motion.revisionId&&motion.ownerOccurrence===(this.editContext?.occurrencePath??"")&&(!motion.configurationPoses||this.matchesAnalysisPoses(motion.configurationPoses))){
      const markers=makeMotionMarkers(motion,Math.max(1,this.camera.position.distanceTo(this.navigation.target)*0.08));
      if(this.editContext?.occurrencePath){markers.position.fromArray(this.editContext.translation??[0,0,0]);markers.quaternion.fromArray(this.editContext.rotation??[0,0,0,1]);}
      this.motionPresentation=motion;this.motionMarkers=markers;this.analysisScene.add(markers);
    }
    this.invalidate();
  }
  private staticInterferenceReport?:StaticInterferenceReport;
  private staticInterferenceMarkers?:THREE.Group;
  private interferenceRoleGroups=new Set<THREE.Object3D>();
  private analysisOutlinePositions=new WeakMap<THREE.BufferGeometry,{position:THREE.BufferAttribute|THREE.InterleavedBufferAttribute;version:number;index:THREE.BufferAttribute|null;indexVersion:number;positions:Float32Array}>();
  private analysisOutlineBytes=0;
  private analysisOutlineGeometry(geometry:THREE.BufferGeometry):THREE.BufferGeometry {
    const position=geometry.getAttribute('position'),index=geometry.index;
    const version=position instanceof THREE.InterleavedBufferAttribute?position.data.version:position.version,indexVersion=index?.version??-1;
    let cache=this.analysisOutlinePositions??=new WeakMap(),saved=cache.get(geometry);
    if(!saved||saved.position!==position||saved.version!==version||saved.index!==index||saved.indexVersion!==indexVersion){
      const edges=new THREE.EdgesGeometry(geometry),positions=new Float32Array(edges.getAttribute('position').array);edges.dispose();
      const budget=16*1024*1024;
      if((this.analysisOutlineBytes??0)+positions.byteLength>budget){cache=this.analysisOutlinePositions=new WeakMap();this.analysisOutlineBytes=0;}
      saved={position,version,index,indexVersion,positions};
      if(positions.byteLength<=budget){cache.set(geometry,saved);this.analysisOutlineBytes=(this.analysisOutlineBytes??0)+positions.byteLength;}
      // Collected/replaced WeakMap keys can conservatively over-count bytes;
      // clearing early is safe and keeps retained CPU buffers within budget.
    }
    // Cache only immutable CPU positions. Each overlay owns/disposes its GPU
    // geometry; WeakMap lifetime follows the actual source mesh, not an ID.
    return new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(saved.positions,3));
  }
  private interferenceVisibility=new Map<THREE.Object3D,boolean>();
  private readonly curvatureOverlay=new CurvatureOverlay();
  private curvatureScope?:{documentId:string;revisionId:string};
  focusAnalysisPoints(points:import('../types').Vec3[]):void {
    if(!this.curvatureScope||this.curvatureScope.documentId!==this.view?.document.id||this.curvatureScope.revisionId!==this.view.document.versionId||!points.length||points.length>128||points.some(p=>p.some(n=>!Number.isFinite(n))))return;
    const bounds=new THREE.Box3().setFromPoints(points.map(p=>new THREE.Vector3(...p)));bounds.expandByScalar(Math.max(bounds.getSize(new THREE.Vector3()).length()*.5,.1));
    const camera=this.camera.clone(),target=this.navigation.target.clone();if(camera instanceof THREE.PerspectiveCamera)fitPerspectiveView(camera,target,bounds);else fitOrthographicView(camera,target,bounds);this.animateView(saveView(camera,target));
  }
  showShapeQuality(report?:ShapeQualityReport,mode:CurvatureMode='mean',gain=1):boolean {
    this.curvatureOverlay.clear();this.curvatureScope=undefined;
    const valid=!!report&&report.documentId===this.view?.document.id&&report.revisionId===this.view.document.versionId&&!this.editContext?.occurrencePath;
    if(valid){this.curvatureOverlay.show(report!,mode,gain);this.curvatureScope={documentId:report!.documentId,revisionId:report!.revisionId}}
    this.invalidate();return !report||valid;
  }
  private measurementOverlay?:MeasurementOverlay;
  private measurementPreview?:MeasurementReport;
  setMeasurementLayouts(documentId:string,layouts:import("../cad/measurement/annotation-layout").AnnotationLayouts,save?:(id:string,position:[number,number,number]|undefined)=>void):void {this.measurementOverlay?.setLayouts(documentId,layouts,save);this.invalidate()}
  showMeasurement(report?:MeasurementReport):void {this.measurementPreview=report;this.invalidate();}
  private renderMeasurements(width:number,height:number):void {
    const view=this.view;if(!view){this.measurementOverlay?.render('',[],this.sketchLengthUnit,this.camera,width,height,false);return;}
    const preview=this.measurementPreview?.documentId===view.document.id&&this.measurementPreview.revisionId===view.document.versionId?this.measurementPreview:undefined;
    const saved=measurements(view).filter(m=>m.id!==preview?.definition.id).map(m=>({...m,visible:this.visibilityResolver?.resolve({documentId:view.document.id,occurrencePath:'',kind:'MEASUREMENT',entityId:m.id}).effectiveVisible??m.visible}));
    const items=preview?[...saved,{...preview.definition,result:preview.result,status:'CURRENT'}]:saved;
    this.measurementOverlay?.render(view.document.id,items,this.sketchLengthUnit,this.camera,width,height,this.sectionSceneReady()&&!this.sketchPlane,!this.featureSelection);
  }
  private staticInterferenceCompatible(report:StaticInterferenceReport):boolean {
    if(this.view?.document.id!==report.documentId||this.view.document.versionId!==report.revisionId||(report.source!=='MECHANISM'&&(this.motionDisplay||this.mechanismDefinition||this.assemblyPosePreview))||this.motionDisplay?.clock||this.preview||this.moveCommitPending||this.moveManipulator?.isDragging())return false;
    this.content.updateMatrixWorld(true);
    return report.bodies.filter(b=>!b.diagnosticCode).every(b=>{
      const binding=this.solidBindings.get(`${b.instancePath.canonical}/body:${b.bodyId}`);if(!binding||binding.artifact.geometryKey!==b.geometryKey)return false;
      const p=binding.group.getWorldPosition(new THREE.Vector3()),q=binding.group.getWorldQuaternion(new THREE.Quaternion());
      return p.distanceTo(new THREE.Vector3().fromArray(b.pose.translation))<1e-6&&1-Math.abs(q.dot(new THREE.Quaternion().fromArray(b.pose.rotation)))<1e-10;
    });
  }
  showStaticInterference(report?:StaticInterferenceReport,index?:number,isolate=false):boolean {
    const hadRoles=this.interferenceRoleGroups?.size;
    this.interferenceRoleGroups?.clear();
    for(const [object,visible] of this.interferenceVisibility??[])object.visible=visible;
    this.interferenceVisibility?.clear();
    this.savedSectionCaps?.clear();this.savedSectionCaps=undefined;
    disposeMotionMarkers(this.staticInterferenceMarkers);this.staticInterferenceMarkers=undefined;this.staticInterferenceReport=undefined;
    if(hadRoles&&this.highlightedRoots){this.refreshInteractionHighlights();this.invalidate()}
    if(!report){this.invalidate();return true}
    if(!this.staticInterferenceCompatible(report))return false;
    const pair=report.pairs[index??interferenceDisplayIndex(report)];if(!pair)return false;
    const group=new THREE.Group();group.name='static-interference';
    if(isolate){this.interferenceVisibility??=new Map();for(const [key,binding] of this.solidBindings){
      if(![pair.firstId,pair.secondId].includes(key)){this.interferenceVisibility.set(binding.group,binding.group.visible);binding.group.visible=false}
    }}
    for(const [i,id] of [pair.firstId,pair.secondId].entries()){
      const body=report.bodies.find(b=>b.id===id);if(!body||body.diagnosticCode)continue;
      const binding=this.solidBindings.get(`${body.instancePath.canonical}/body:${body.bodyId}`);if(!binding)continue;
      (this.interferenceRoleGroups??=new Set()).add(binding.group);
      const color=i===0?CATIA_VISUAL_THEME.selected:CATIA_VISUAL_THEME.hover;

      const wire=new THREE.LineSegments(this.analysisOutlineGeometry(binding.mesh.geometry),new THREE.LineBasicMaterial({color,transparent:true,opacity:.6,depthTest:true,depthWrite:false}));wire.userData.analysisRole=id;wire.applyMatrix4(binding.mesh.matrixWorld);wire.renderOrder=1;group.add(wire);
    }
    if(pair.overlapTriangles?.length){
      const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(pair.overlapTriangles.flat(),3));
      const wire=new THREE.LineSegments(new THREE.WireframeGeometry(geometry),new THREE.LineBasicMaterial({color:CATIA_VISUAL_THEME.analysisClash,transparent:true,opacity:.85,depthTest:false,depthWrite:false}));geometry.dispose();wire.renderOrder=3;group.add(wire);
    }
    if(pair.sectionPoints?.length){const segments:Array<[THREE.Vector3,THREE.Vector3]>=[];for(let n=0;n<pair.sectionPoints.length;n+=2)segments.push([new THREE.Vector3().fromArray(pair.sectionPoints[n]),new THREE.Vector3().fromArray(pair.sectionPoints[n+1])]);const lines=makeOcclusionVisibleSegments(segments,pair.classification==='CONTACT'?CATIA_VISUAL_THEME.analysisContact:CATIA_VISUAL_THEME.analysisClash,3);lines.renderOrder=4;group.add(lines)}
    if(pair.complete&&['DISTANCE','CONTACT'].includes(pair.witnessKind??'')&&pair.distanceExact!==false&&Number.isFinite(pair.distanceMm)&&[...pair.firstWitness,...pair.secondWitness].every(Number.isFinite)){
      const a=new THREE.Vector3().fromArray(pair.firstWitness),b=new THREE.Vector3().fromArray(pair.secondWitness);
      const connector=makeOcclusionVisibleSegments([[a,b]],CATIA_VISUAL_THEME.selected,2);connector.renderOrder=2;group.add(connector);
      const points=new THREE.Points(new THREE.BufferGeometry().setFromPoints([a,b]),new THREE.PointsMaterial({color:CATIA_VISUAL_THEME.hover,size:9,sizeAttenuation:false,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));points.renderOrder=3;group.add(points);
    }
    this.staticInterferenceReport=report;this.staticInterferenceMarkers=group;this.analysisScene.add(group);this.neutralizeInterferenceSurfaces();this.invalidate();return true;
  }
  private neutralizeInterferenceSurfaces():void {
    // Tree/list location retains semantic selection, while both roles use the
    // same outline presentation as motion. Never overwrite engineering colors.
    for(const group of this.interferenceRoleGroups??[])this.materials?.setInteractionState(group,'default');
  }
  showSpatialAnalysis(report?:SpatialReport,id?:string):boolean {
    if(!report){this.showStaticInterference();return true}
    if(!this.staticInterferenceCompatible(report.check)){this.showStaticInterference();return false;}
    if(report.definition.kind==='CLASH'||report.definition.kind==='DISTANCE'){
      const index=id?report.check.pairs.findIndex(p=>JSON.stringify([p.firstId,p.secondId])===id):interferenceDisplayIndex(report.check);return this.showStaticInterference(report.check,index);
    }
    this.showStaticInterference();const group=new THREE.Group();group.name='spatial-analysis';
    const d=report.definition;
    const cutPlanes:THREE.Plane[]=[],cutMeshes:THREE.Mesh[]=[];
    if(d.kind==='SECTION'&&!this.sectionRequested){
      group.add(sectionRepresentation(d));
      cutPlanes.push(...sectionClippingPlanes(d));
      if(d.cutMode!=='NONE'){
        for(const b of report.check.bodies){const binding=this.solidBindings.get(b.id);if(!binding)continue;this.interferenceVisibility.set(binding.group,binding.group.visible);binding.group.visible=false;const original=binding.mesh.material,materials=(Array.isArray(original)?original:[original]).map(m=>{const n=new THREE.MeshBasicMaterial({color:(m as THREE.MeshStandardMaterial).color??CATIA_VISUAL_THEME.surface,side:THREE.DoubleSide});n.clippingPlanes=cutPlanes;n.clipIntersection=d.cutMode==='KEEP_OUTSIDE'&&d.sectionType!=='PLANE';return n});const mesh=new THREE.Mesh(binding.mesh.geometry.clone(),Array.isArray(original)?materials:materials[0]);mesh.applyMatrix4(binding.mesh.matrixWorld);group.add(mesh);cutMeshes.push(mesh)}
        this.savedSectionCaps=new SectionCaps();this.savedSectionCaps.update(d,cutMeshes);group.add(this.savedSectionCaps.root);
      }
    }
    for(const body of report.geometry?.bodies??[]){if(!body.complete||id&&body.id!==id)continue;
      if(body.segments?.length){const segments:Array<[THREE.Vector3,THREE.Vector3]>=[];for(let i=0;i<body.segments.length;i+=2)segments.push([new THREE.Vector3().fromArray(body.segments[i]),new THREE.Vector3().fromArray(body.segments[i+1])]);const lines=makeOcclusionVisibleSegments(segments,CATIA_VISUAL_THEME.selected,1.5);group.add(lines)}
      if(d.kind!=='SECTION'&&body.triangles?.length){for(const region of d.kind==='BAND'?[0,1,2]:[1]){const points=body.triangles.flatMap((p,i)=>d.kind!=='BAND'||body.regions?.[Math.floor(i/3)]===region?p:[]);if(!points.length)continue;const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(points,3));const color=region===0?CATIA_VISUAL_THEME.analysisClash:region===1?CATIA_VISUAL_THEME.analysisClearance:0x888888;
        const wire=new THREE.LineSegments(new THREE.WireframeGeometry(geometry),new THREE.LineBasicMaterial({color,transparent:true,opacity:.75,depthTest:false,depthWrite:false}));wire.renderOrder=3;group.add(wire);geometry.dispose();}}
    }
    this.staticInterferenceMarkers=group;this.staticInterferenceReport=report.check;(d.kind==='SECTION'?this.scene:this.analysisScene).add(group);this.invalidate();return true;
  }
  private sectionManipulator?:SectionManipulator;
  private readonly sectionCaps=new SectionCaps();
  private savedSectionCaps?:SectionCaps;
  private sectionRequested?:SectionEditSession;
  private sectionEdgeVisibility=new Map<THREE.Object3D,boolean>();
  private sectionMaterials=new Map<THREE.Mesh,{id:string;original:THREE.Material|THREE.Material[];clones:THREE.Material[]}>();
  setSectionEdit(session?:SectionEditSession):void {this.sectionRequested=session;this.syncSectionEdit()}
  cancelSectionGesture():boolean{return this.sectionManipulator?.cancelGesture()??false}
  private sectionSceneReady():boolean {return !this.editContext?.occurrencePath&&!this.pendingVisualSnapshot&&!this.motionDisplay&&!this.mechanismDefinition&&!this.assemblyPosePreview&&!this.preview&&!this.moveCommitPending&&!this.moveManipulator?.isDragging()}
  private syncSectionEdit():void {
    const s=this.sectionRequested,valid=s&&this.view?.document.id===s.documentId&&this.view.document.versionId===s.revisionId&&this.sectionSceneReady();
    if(valid&&this.sectionManipulator&&!this.sectionManipulator.root.parent)this.scene.add(this.sectionManipulator.root);
    this.sectionManipulator?.setSession(valid?s:undefined);
    if(!valid)this.sectionManipulator?.root.removeFromParent();
  }
  initializeSection(d:SpatialAnalysis):SpatialAnalysis {
    this.content.updateMatrixWorld(true);const bounds=new THREE.Box3();
    for(const [id,b] of this.solidBindings)if(this.sectionIncludes(d,id))bounds.expandByObject(b.mesh);
    if(bounds.isEmpty())return d;const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    return {...d,frame:{...d.frame,translation:center.toArray()},size:[Math.max(1,size.x*1.2),Math.max(1,size.y*1.2),Math.max(1,size.z*.2)]};
  }
  private sectionIncludes(d:SpatialAnalysis,id:string):boolean {return d.scope==='ALL'||(d.selected??[]).some(p=>id.startsWith(p.canonical+'/body:')||id.startsWith(p.canonical+'/'))}
  private restoreSectionClipping():void {
    this.sectionCaps.clear();
    for(const [mesh,state] of this.sectionMaterials??[]){mesh.material=state.original;state.clones.forEach(m=>m.dispose())}this.sectionMaterials?.clear();for(const [object,visible] of this.sectionEdgeVisibility??[])object.visible=visible;this.sectionEdgeVisibility?.clear();
  }
  private previewSectionClipping(d?:SpatialAnalysis):void {
    const planes=d&&!this.sectionRequested?.picking?sectionClippingPlanes(d):[];
    for(const [object,visible] of this.sectionEdgeVisibility){object.visible=visible}this.sectionEdgeVisibility.clear();
    for(const [mesh,state] of this.sectionMaterials){const binding=this.solidBindings.get(state.id);if(!planes.length||binding?.mesh!==mesh||!this.sectionIncludes(d!,state.id)){mesh.material=state.original;state.clones.forEach(m=>m.dispose());this.sectionMaterials.delete(mesh)}}
    if(!d||!planes.length){this.sectionCaps.clear();return;}
    for(const [id,b] of this.solidBindings){if(!this.sectionIncludes(d,id))continue;const mesh=b.mesh;
      // Screen-space edge shaders have no clipping contract. Suppress their
      // uncut silhouettes during the draft; exact section curves remain visible.
      for(const child of b.group.children)if(child!==mesh){this.sectionEdgeVisibility.set(child,child.visible);child.visible=false}
      let state=this.sectionMaterials.get(mesh);if(!state){const original=mesh.material,clones=(Array.isArray(original)?original:[original]).map(m=>m.clone());state={id,original,clones};this.sectionMaterials.set(mesh,state);mesh.material=Array.isArray(original)?clones:clones[0]}
      for(const material of state.clones){const intersection=d.cutMode==='KEEP_OUTSIDE'&&d.sectionType!=='PLANE';if(material.clippingPlanes?.length!==planes.length||material.clipIntersection!==intersection)material.needsUpdate=true;material.clippingPlanes=planes;material.clipIntersection=intersection;}
    }
    const meshes=[...this.sectionMaterials.keys()].filter(mesh=>{for(let p:THREE.Object3D|null=mesh;p;p=p.parent)if(!p.visible)return false;return true});
    this.sectionCaps.update(d,meshes);if(!this.sectionCaps.root.parent)this.scene.add(this.sectionCaps.root);
  }
  async positionSectionOnSelection(selection:SelectionItem,frame:SpatialAnalysis['frame'],signal:AbortSignal):Promise<SpatialAnalysis['frame']>{
    const view=this.view,reference=assemblyGeometryRef(selection);if(!this.sectionSceneReady())throw new CommandInputError('请先结束位置预览或运动操作。');if(!view||!reference||!this.callbacks.inspectAssemblySupports)throw new CommandInputError('请选择当前装配中的点、平面、直线边或轴线。');
    const result=await this.callbacks.inspectAssemblySupports(view.document.id,[reference],signal);
    if(signal.aborted||!this.sectionSceneReady()||this.view?.document.id!==view.document.id||this.view.document.versionId!==view.document.versionId||result.versionId!==view.document.versionId)throw new CommandInputError('装配已更新，请重新选择定位对象。');
    const support=result.supports[0],descriptor=support?.descriptor,group=this.instanceGroups.get(reference.instancePath?.segments[0]?.instanceId??reference.instanceId);
    if(support?.status!=='RESOLVED'||!descriptor||descriptor.LengthUnit!=='mm'||!group)throw new CommandInputError('定位支撑不可用，请重新选择。');
    if(!['POINT','FRAME','PLANE','LINE','AXIS','CIRCLE','CYLINDER'].includes(descriptor.Kind))throw new CommandInputError('请选择点、平面、直线边、圆边或圆柱轴线。');
    group.updateWorldMatrix(true,false);const origin=new THREE.Vector3().fromArray(descriptor.Origin).applyMatrix4(group.matrixWorld);
    if(!origin.toArray().every(Number.isFinite))throw new CommandInputError('该几何没有可用的定位点。');
    if(descriptor.Kind==='POINT'||descriptor.Kind==='FRAME')return {translation:origin.toArray(),rotation:[...frame.rotation]};
    const q=group.getWorldQuaternion(new THREE.Quaternion()),normal=new THREE.Vector3().fromArray(descriptor.Direction).applyQuaternion(q).normalize();
    let point=new THREE.Vector3().fromArray(support.snapHints?.center??descriptor.Origin).applyMatrix4(group.matrixWorld);
    if(descriptor.Kind==='PLANE')point.addScaledVector(normal,-point.clone().sub(origin).dot(normal));else point=origin.clone().addScaledVector(normal,point.clone().sub(origin).dot(normal));
    const orientation=snapFrame(normal,true,new THREE.Quaternion().fromArray(frame.rotation));if(!orientation||!point.toArray().every(Number.isFinite))throw new CommandInputError('该几何没有可用的定位方向。');
    return {translation:point.toArray(),rotation:orientation.toArray()};
  }
  private camera: CadCamera = new THREE.PerspectiveCamera(DEFAULT_PERSPECTIVE_FOV, 1, 0.1, 5000);
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, stencil:true, powerPreference: "high-performance" });
  private readonly shaders = new CadShaderLibrary();
  private readonly visualTheme:{[K in keyof typeof CATIA_VISUAL_THEME]:number}={...CATIA_VISUAL_THEME};
  private readonly materials = new CadMaterialFactory(this.shaders,this.visualTheme);
  private sketchColors=sceneSketchColors(DEFAULT_SCENE_SETTINGS);
  private readonly sketchColorAdapter=new SketchColorAdapter();
  private showAllSketchConstraints = true;
  private readonly sketchGrid = new PlaneGrid(CATIA_VISUAL_THEME.sketchGrid, "sketch");
  private readonly groundGrid = new PlaneGrid(CATIA_VISUAL_THEME.gridMinor);
  private readonly worldGrid = new PlaneGrid(CATIA_VISUAL_THEME.gridMinor);
  private readonly scenePresentation:ScenePresentation;
  private sceneSettings:SceneSettings={...DEFAULT_SCENE_SETTINGS};
  private readonly groundBounds=new THREE.Box3();
  private readonly groundPlacement=new SceneGroundPlacement();
  private groundFootprint={center:new THREE.Vector2(),halfSize:10000};
  private modelGroundHeight=0;
  private groundHeight=0;
  private sceneMetricsSignature="";
  private sceneGridDisplay?:SceneGridDisplay;
  private readonly groundFrame={origin:new THREE.Vector3(),normal:new THREE.Vector3(0,0,1),u:new THREE.Vector3(1,0,0),v:new THREE.Vector3(0,1,0)};

  private readonly background = new CadBackground(this.shaders);
  private readonly moveManipulator: AssemblyManipulator;
  private moveTarget?: { group: THREE.Group; startPosition: THREE.Vector3; startQuaternion: THREE.Quaternion;
    startPivot: THREE.Vector3; localPivot: THREE.Vector3 };
  private readonly manipulatorPivots = new Map<string, THREE.Vector3>();
  private readonly manipulatorFrames = new Map<string, THREE.Quaternion>();
  private pendingManipulatorAnchor?:{instanceId:string;anchor:ManipulatorAnchor};
  private readonly manipulatorSnapCache=new ManipulatorSnapCache();
  private snapLock?:{key:string;anchor:ManipulatorAnchor};
  private snapInput?:{key:string;hit:THREE.Intersection};
  private lastManipulatorPick?:{selection:SelectionItem;hit:THREE.Intersection;revisionId:string};
  private readonly navigation: NavigationController;
  private readonly navigationHUD: NavigationHUD;
  private readonly tools: ToolManager;
  private readonly sketchModal:SketchModalInputController;
  private readonly selectionController: SelectionController;
  private readonly interaction: InteractionRouter;
  private readonly input: InputManager;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly content = new THREE.Group();
  private readonly helpers = new THREE.Group();
  private datumPreview?: DatumPreview;
  private datumPreviewGroup?: THREE.Group;
  private readonly sketchContext = new THREE.Group();
  private readonly environment = new THREE.Group();
  private readonly studioEnvironment: THREE.WebGLRenderTarget;
  private viewTransition!: ViewTransition;
  private readonly interruptViewTransition = () => {
    if(!this.viewTransition?.active)return;
    this.viewTransition.cancel();this.emitDebugState();this.invalidate();
  };
  private navigationPicker!: NavigationPicker;
  private readonly lighting = new THREE.Group();
  private readonly contentBounds = new THREE.Box3();
  private readonly selectable = new Map<string, THREE.Object3D>();
  private readonly selectionIndex = new SelectionIndex();
  private readonly solidBindings = new Map<string, SolidBinding>();
  private readonly instanceGroups = new Map<string, THREE.Group>();
  private insertPatternPreview?: THREE.Group;
  private readonly assemblyConstraintReferences = new Map<string, SelectionItem[]>();
  private assemblyConstraintMarkers = new Map<string,{signature:string;group:THREE.Group;selection:SelectionItem}>();
  private referenceVisibility: ReferenceVisibility = { ...DEFAULT_REFERENCE_VISIBILITY };
  private solidDisplay: SolidDisplaySettings = { ...DEFAULT_SOLID_DISPLAY };
  private edgePresentation:EdgePresentation='natural';
  private readonly screenStableReferences = new Map<THREE.Object3D, number>();
  private datumAxisPickToleranceWorld = 0;
  private selected: SelectionItem[] = [];
  private preselected: Selection = null;
  private selectedOverlays: THREE.Object3D[] = [];
  private preselectedOverlays: THREE.Object3D[] = [];
  private readonly interactionGeometry=new InteractionGeometryCache();
  private readonly overlayMaterials=new Map<string,LineMaterial>();
  private readonly overlaySignatures=new Map<string,string>();
  private overlayEpoch=0;
  private highlightedRoots = new Set<THREE.Object3D>();
  private view?: DocumentView;
  private renderGeometrySignature?: string;
  private publicationChoiceGeneration=0;
  private editContext?: ViewportEditContext;
  private sketchPlane?: SketchPlane;
  private activeSketchID?: string;
  // All sketch transient geometry, dimensions, snap and role feedback share
  // one non-pickable rendering layer. Their owning tool/modal retains lifecycle
  // and generation control; attaching display here never accepts model input.
  private sketchPreviewLayer?:THREE.Group;
  private attachSketchPreview(object:THREE.Object3D):void {
    if(!this.sketchPreviewLayer){
      this.sketchPreviewLayer=new THREE.Group();this.sketchPreviewLayer.name="sketch-preview";
      this.sketchPreviewLayer.userData.transient=true;this.scene.add(this.sketchPreviewLayer);
    }
    object.userData.transient=true;this.sketchPreviewLayer.add(object);
  }
  private preview?: THREE.Object3D;
  private referencePreview?: THREE.Object3D;
  private referenceHover?: THREE.Object3D;
  private snapHint?: SketchSnapHint;
  private sketchManipulator?:AssemblyManipulator;
  private sketchManipulatorChanged?:(value:{translation:Vec2;angle:number;origin:Vec2;finish?:boolean})=>void;
  private sketchManipulatorLastValue?:{translation:Vec2;angle:number;origin:Vec2};
  private sketchManipulatorOrigin:Vec2=[0,0];
  private sketchIntersections=new SketchIntersectionCache();
  private intersectionTicket="";
  private intersectionToolTicket="";
  private lastSketchSnap?: SketchSnapResult;
  private sketchDraftPoints: Vec2[] = [];
  private commandPreview?: THREE.Object3D;
  private previewBodies?: {group: THREE.Group; visible: boolean;restore:()=>void}[];
  private assemblyPosePreview?: Map<string, { position: THREE.Vector3; rotation: THREE.Quaternion }>;
  private dimensionDrag?: { selection: Extract<SelectionItem, { kind: "sketch-constraint" }>; constraint: SketchConstraint;
    root?: THREE.Object3D; rootParent?: THREE.Object3D; rootIndex?: number; startX: number; startY: number; position?: Vec2; scopeKey:string };
  private readonly moveInteraction: AssemblyInteractionController;
  private moveCommitPending?:{documentId:string;candidate:AssemblyInteractionCommit};
  private moveCommitInFlight=false;
  private moveGestureGeneration=0;
  private moveNominalBase?:{documentId:string;revisionId:string};
  private moveSessionDocumentId = "";
  private readonly moveSessionDocuments = new Map<string,string>();
  private moveNominalScene?: Map<string, TransformPose>;
  private moveFrameRotation?: [number,number,number,number];
  private desiredMovePose?:{translation:Vec3;rotation:[number,number,number,number]};
	private acceptedMovePose?:{translation:Vec3;rotation:[number,number,number,number];previewId?:string};
  private activeToolID = "select";
  private reconnectQueue:string[]=[];
  private featureSelection?: FeatureSelectionSession;
  private curveInputs?: CurveInputSession;
  private curveMarkers?: THREE.Group;
  private loftConnections?: THREE.Group;
  private profileRegionOverlay?: THREE.Group;
  private profileRegionBindings: {selection:SelectionItem;mesh:THREE.Mesh}[]=[];
  private releaseFeatureSketchPick?:()=>void;
  private selectionMode: SelectionMode = selectionModeForTool("select");
  private sketchReturnView?: SavedView;
  private navigationProfile: NavigationProfileID = "default";
  private captureSettings: CaptureSettings = DEFAULT_CAPTURE_SETTINGS;
  private treeVisibilityOverrides: TreeVisibilityOverrides = {};
  private visibilityResolver?: VisibilityResolver;
  private readonly resizeObserver: ResizeObserver;
  private animationFrame = 0;
  private readonly snapshots = new ViewportSnapshots();
  private readonly cancelSnapshots = () => this.snapshots.cancel(new Error("图形上下文已断开，请重试"));
  private applicationDisplay?:import('../cad/assembly/application-display').ApplicationDisplay;
  setApplicationDisplay(display?:import('../cad/assembly/application-display').ApplicationDisplay,selected?:string):void {
    if(this.motionDisplay?.clock!==display?.playback?.clock)this.motionClockFinished=false;
    this.applicationDisplay=display;
    this.mechanismDefinition=display?.mechanism;this.mechanismSelection=selected;
    this.motionDisplay=display?.playback;
    this.clearCommandPreview(false);
  }
  commitApplicationDisplay():void {
    const display=this.applicationDisplay;
    if(!display||display.documentId!==this.view?.document.id||display.revisionId!==this.view.document.versionId)return;
    if(this.moveNominalScene&&this.moveNominalBase?.revisionId===display.revisionId)return;
    if([...this.instanceGroups.keys()].some(id=>!validMotionPose(display.poses[id])))return;
    const targets=[...this.instanceGroups].map(([id,object])=>({object,target:this.transformPose(display.poses[id].translation,display.poses[id].rotation)}));
    if(display.playback){if(!applyMotionFrame(display.playback,this.view,this.instanceGroups,this.transforms))return;}
    else this.transforms.applyBatch(targets,"immediate");
    this.content.updateMatrixWorld(true);
    this.addAssemblyConstraintMarkers(this.view);this.refreshInteractionHighlights();this.refreshContentBounds();
    this.host.dataset.applicationMode=display.mode;this.host.dataset.applicationId=display.mechanism?.id??'PRODUCT';this.invalidate();
  }
  private analysisMechanism?:import('../cad/assembly/motion-study').Mechanism;
  private analysisJointId?:string;
  private matchesAnalysisPoses(poses:Record<string,import('../cad/assembly/motion-study').MotionPose>):boolean {
    return Object.keys(poses).length>0&&Object.entries(poses).every(([id,p])=>{
      const object=this.instanceGroups.get(id);if(!object||!validMotionPose(p))return false;
      const q=new THREE.Quaternion(...p.rotation).normalize(),a=object.quaternion.clone().normalize();
      const chord=Math.min(Math.hypot(a.x-q.x,a.y-q.y,a.z-q.z,a.w-q.w),Math.hypot(a.x+q.x,a.y+q.y,a.z+q.z,a.w+q.w));
      return object.position.distanceTo(new THREE.Vector3(...p.translation))<=1e-7&&chord<=5e-9;
    });
  }
  showMechanismAnalysis(m?:import('../cad/assembly/motion-study').Mechanism,report?:import('../cad/assembly/mechanism-analysis').MechanismAnalysis,jointId?:string):boolean {
    this.analysisMechanism=undefined;this.analysisJointId=undefined;this.showRemainingMotion();
    const matches=!!(m&&report&&this.view?.document.id===report.documentId&&this.view.document.versionId===report.revisionId&&m.id===report.mechanismId&&m.unitIds.length===Object.keys(report.poses??{}).length&&m.unitIds.every(id=>validMotionPose(report.poses?.[id]))&&!this.motionDisplay&&!this.assemblyPosePreview&&this.matchesAnalysisPoses(report.poses));
    if(matches){this.analysisMechanism={...m,poses:report!.poses,joints:m.joints.filter(j=>report!.joints.some(r=>r.joint.id===j.id&&r.supportStatus==='VALID'&&r.configurationStatus==='VALID'))};this.analysisJointId=jointId;}
    if(this.view)this.addAssemblyConstraintMarkers(this.view);this.invalidate();return matches;
  }
  private mechanismDefinition?:import('../cad/assembly/motion-study').Mechanism;
  private mechanismSelection?:string;
  showMechanism(m?:import('../cad/assembly/motion-study').Mechanism,selected?:string):void {
    const previous=this.mechanismDefinition;
    this.mechanismDefinition=m;this.mechanismSelection=selected;
    if(!this.motionDisplay&&!this.assemblyPosePreview&&m!==previous)this.applyMechanismEditingPoses();
    if(this.view)this.addAssemblyConstraintMarkers(this.view);
    this.invalidate();
  }
  private applyMechanismEditingPoses():void {
    const poses=this.mechanismDefinition?.poses;
    if(poses&&this.mechanismDefinition?.unitIds.some(id=>!validMotionPose(poses[id])))return;
    if(this.applicationDisplay){this.commitApplicationDisplay();return;}
    const targets=[...this.instanceGroups].flatMap(([id,object])=>{
      const p=poses?.[id]??this.view?.product?.instances.find(v=>v.id===id);
      return p?[{object,target:this.transformPose(p.translation,p.rotation??[0,0,0,1])}]:[];
    });
    this.transforms.applyBatch(targets,"immediate");this.content.updateMatrixWorld(true);
    this.refreshInteractionHighlights();this.refreshContentBounds();
  }
  private disposed = false;
  private motionDisplay?:import("../cad/assembly/motion-study").MotionPlayback;
  private motionClockFinished=false;
  private motionRestorePending=false;
  setMotionDisplay(display?:import("../cad/assembly/motion-study").MotionPlayback):void {
    if(this.motionDisplay?.clock!==display?.clock)this.motionClockFinished=false;
    if(!display&&this.motionDisplay)this.motionRestorePending=true;
    this.motionDisplay=display;
    if(!display)return;
    if(this.view?.document.id!==display.view.document.id||this.view?.document.versionId!==display.revisionId)return;
    this.moveManipulator.detach();this.setActiveTool("select");
    if(!applyMotionFrame(display,this.view,this.instanceGroups,this.transforms))return;
    if(display.study){const viewpoint=motionViewpointAt(display.study,display.clock?.timeSeconds??display.timeSeconds??display.frame.timeSeconds);if(viewpoint)this.previewMotionViewpoint(viewpoint)}
    this.content.updateMatrixWorld(true);this.refreshInteractionHighlights();this.refreshContentBounds();this.showMechanism(this.mechanismDefinition,this.mechanismSelection);this.invalidate();
  }
  private assemblyConstraintDisplayDirty = false;
  private readonly transforms = new TransformTransitionSystem(() => {
    this.assemblyConstraintDisplayDirty = true;
    this.invalidate();
  });

  constructor(private readonly host: HTMLElement, private readonly callbacks: Callbacks, private readonly documentSessions?: DocumentSessions) {
    this.scene.background = null;
    this.camera.position.set(300, -300, 300);
    this.camera.up.set(0, 0, 1);
    this.camera.layers.enable(CAD_GEOMETRY_LAYER);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.setOpaqueSort(stableCadOpaqueSort);
    this.renderer.localClippingEnabled=true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.studioEnvironment = createStudioEnvironment(this.renderer);
    this.scene.environment = this.studioEnvironment.texture;
    this.renderer.domElement.tabIndex=0;
    host.append(this.renderer.domElement,this.paneSurface);
    const canvas=this.renderer.domElement;
    canvas.addEventListener("pointerdown",this.routePane,true);
    canvas.addEventListener("pointermove",this.routePane,true);
    canvas.addEventListener("pointerup",this.routePane,true);
    canvas.addEventListener("pointercancel",this.routePane,true);

    this.renderer.domElement.addEventListener("webglcontextlost", this.cancelSnapshots);
    this.measurementOverlay=new MeasurementOverlay(this.paneSurface,{
      hover:id=>{if(this.featureSelection||!this.view)return;if(id)this.preselect(measurementSelection(this.view,id)??null,true);else if(this.preselected?.kind==='measurement')this.preselect(null,true)},
      select:(id,toggle)=>{if(this.featureSelection||!this.view)return;const selection=measurementSelection(this.view,id);if(!selection)return;this.selectMany(toggle?this.selected.some(s=>selectionKey(s)===selectionKey(selection))?this.selected.filter(s=>selectionKey(s)!==selectionKey(selection)):[...this.selected,selection]:[selection],true)},
    });

    this.moveInteraction = new AssemblyInteractionController({
      begin:(input,signal)=>{
        const documentId=this.moveSessionDocumentId,generation=this.moveGestureGeneration;
        return this.callbacks.assemblyInteractionBegin(documentId,input,signal).then(session=>{
          this.moveSessionDocuments.set(session.sessionId,documentId);
          if(generation===this.moveGestureGeneration&&!signal.aborted){
            // Rollback is the server's frozen nominal, not a possibly halfway
            // ordinary render transition sampled at pointerdown.
            this.moveNominalScene=new Map(session.nominalPoses.map(p=>[p.instanceId,this.transformPose(p.translation,p.rotation)]));
          }
          return session;
        });
      },
      update:(input,signal)=>this.callbacks.assemblyInteractionUpdate(this.moveSessionDocuments.get(input.sessionId)??this.moveSessionDocumentId,input,signal),
      cancel:sessionId=>{const documentId=this.moveSessionDocuments.get(sessionId)??this.moveSessionDocumentId;this.moveSessionDocuments.delete(sessionId);return this.callbacks.assemblyInteractionCancel(documentId,sessionId);},
      frame:frame=>this.applyAcceptedMoveFrame(frame),
      failure:error=>this.callbacks.operationFailed?.(this.moveInteraction.hasUncommittedFinal&&error&&typeof error==="object"?
        Object.assign(error,{retry:()=>this.retryAssemblyMoveCommit(),cancel:()=>this.cancelMovePreviewGesture("显式取消未保存移动")}):error),
      state:(state,reason)=>{
        // A numerical FAILED frame still owns a live, recoverable Session.
        // Only invalidation or a closed failed transport restores authority;
        // otherwise retain the last feasible display for same-goal recovery.
        if((state==="invalidated"||state==="failed"&&!this.moveInteraction.sessionId)&&!this.moveCommitPending)this.restoreMoveNominalScene();
        this.callbacks.assemblyInteractionState?.(state,reason);
      },
    });
    this.moveManipulator = new AssemblyManipulator(this.shaders, {
      dragStarted: () => { this.navigation.setEnabled(false); this.beginMovePreviewGesture(); },
      snapPivot: (x, y) => this.snapManipulatorPivot(x, y),
      pivotChanged: (anchor) => this.updateManipulatorPivot(anchor),
      poseChanged: () => { this.updateMoveTarget(); this.invalidate(); },
      visualChanged: () => this.invalidate(),
      dragFinished: (commit) => {
        this.navigation.setEnabled(true);
        if (commit) this.finishMovePreviewGesture();
        else this.cancelMovePreviewGesture();
      },
    });
    this.scene.add(this.moveManipulator.root);

    const hemisphere = new THREE.HemisphereLight(CATIA_VISUAL_THEME.lightSky, CATIA_VISUAL_THEME.lightGround, CATIA_VISUAL_THEME.hemisphereIntensity);
    hemisphere.position.set(0,0,1);
    const keyLight = new THREE.DirectionalLight(CATIA_VISUAL_THEME.lightKey, CATIA_VISUAL_THEME.keyIntensity);
    keyLight.position.set(-3, -4, 7);
    const fillLight = new THREE.DirectionalLight(CATIA_VISUAL_THEME.lightFill, CATIA_VISUAL_THEME.fillIntensity);
    fillLight.position.set(5, 2, 3);
    const rimLight = new THREE.DirectionalLight(CATIA_VISUAL_THEME.lightRim, CATIA_VISUAL_THEME.rimIntensity);
    rimLight.position.set(-4, 6, 3);
    this.lighting.add(hemisphere, keyLight, fillLight, rimLight);
    this.scenePresentation=new ScenePresentation(this.scene,this.lighting,this.environment,this.renderer);
    this.sketchContext.renderOrder = 0; // Child semantic orders own sketch layering.
    this.scene.add(this.curvatureOverlay.root);
    this.scene.add(this.environment, this.lighting, this.content, this.helpers, this.sketchContext, this.sketchGrid.object,this.groundGrid.object,this.worldGrid.object);
    this.sketchGrid.object.visible = false;

    const navigationPicker = this.navigationPicker = new NavigationPicker(
      this.camera,
      this.paneSurface,
      () => this.detailFocused?this.detailRoots():this.content.children,
      () => {
        const selected=this.preselected;
        if(this.sketchPlane&&selected?.sketchReference&&["POINT","START","END","CENTER","CONTROL"].includes(selected.sketchReference.subElement)){
          const point=this.sketchReferenceAnchor(selected.sketchReference);return point?localToWorld(this.sketchPlane,point):undefined;
        }
        if(selected?.kind==="vertex"){
          const binding=[...this.solidBindings.values()].find(b=>b.artifact.geometryKey===selected.geometryKey&&(b.context.occurrencePath??"")===(selected.occurrencePath??""));
          const point=binding?.artifact.mesh.topologyVertices?.find(v=>v.localId===selected.topologyId)?.point;
          return binding&&point?binding.mesh.localToWorld(new THREE.Vector3().fromArray(point)):undefined;
        }
        return undefined;
      },
      (x,y)=>{
        const selection=this.hitTest(x,y);
        if(!selection||['measurement','spatial-analysis','kinematic-object','parameter','sketch-constraint','assembly-constraint','tree'].includes(selection.kind))return;
        const binding=[...this.solidBindings.values()].find(b=>sameDisplayContext(selection,b.context));
        const ref=selection.sketchReference;
        const anchor=this.sketchPlane&&ref&&['POINT','START','END','CENTER','CONTROL'].includes(ref.subElement)?this.sketchReferenceAnchor(ref):undefined;
        binding?.mesh.updateWorldMatrix(true,false);
        return selectionOrbitTarget(selection,this.selectionIndex.objectsFor(selection).filter(object=>this.objectVisible(object)),
          binding?{data:binding.artifact.mesh,matrixWorld:binding.mesh.matrixWorld}:undefined,
          anchor&&this.sketchPlane?localToWorld(this.sketchPlane,anchor):undefined);
      },
    );
    this.navigation = new NavigationController(this.camera, () => ({
      width: this.paneSurface.clientWidth,
      height: this.paneSurface.clientHeight,
    }), () => {
      this.invalidate();
    }, navigationPicker, () => this.visibleContentCenter(), "default",
    import.meta.env.DEV && import.meta.env.VITE_INPUT_DEBUG === "true",
      () => this.visibleContentBounds(), () => this.fit(), () => Boolean(this.activeSketchID));
    this.viewTransition = new ViewTransition(this.camera, this.navigation.target);
    for (const event of ["pointerdown", "wheel", "keydown"])
      this.host.addEventListener(event, this.interruptViewTransition, true);
    this.navigationHUD = new NavigationHUD();
    this.tools = new ToolManager({ viewport: this.toolViewportPort() });
    this.tools.register(new SelectTool());
    this.tools.register(new AssemblyMoveTool());
    for (const kind of ["fix", "rigid", "fix_together", "contact", "coincident", "concentric", "angle", "parallel", "perpendicular", "distance"] as const)
      this.tools.register(new AssemblyConstraintTool(kind));
    this.tools.register(new PointSketchTool());
    this.tools.register(new SketchIntersectionTool());
    this.tools.register(new SketchIntersectionTool(true));
    this.tools.register(new ProjectExternalGeometrySketchTool());
    this.tools.register(new LineSketchTool());
    this.tools.register(new CircleSketchTool());
    this.tools.register(new ArcSketchTool());
    this.tools.register(new PolylineSketchTool());
    this.tools.register(new SplineSketchTool());
    this.tools.register(new ControlSplineSketchTool());
    this.tools.register(new RectangleSketchTool());
    this.tools.register(new RegularPolygonSketchTool());
    this.tools.register(new RegularPolygonSketchTool("CIRCUMSCRIBED"));
    this.tools.register(new CenterRectangleSketchTool());
    this.tools.register(new OrientedRectangleSketchTool());
    this.tools.register(new SlotSketchTool(false));
    this.tools.register(new SlotSketchTool(true));
    this.tools.register(new CommonTangentTool());
    this.tools.register(new ThreePointCircleSketchTool());
    this.tools.register(new ThreePointArcSketchTool());
    this.tools.register(new EllipseSketchTool());
    this.tools.register(new EllipticalArcSketchTool());
    for(const kind of ["delete","copy","move","mirror","split","trim","fillet","chamfer","extend","complement","close","offset","spline_insert","spline_delete","spline_close","spline_control","construction"] as const)this.tools.register(new SketchEditTool(kind));
    this.tools.register(new LinearDimensionSketchTool());
    for (const kind of ["COINCIDENT","PARALLEL","COLLINEAR","FIXED","HORIZONTAL","VERTICAL","PERPENDICULAR","TANGENT","EQUAL","DISTANCE","HORIZONTAL_DISTANCE","VERTICAL_DISTANCE","LENGTH","RADIUS","MAJOR_RADIUS","MINOR_RADIUS","ANGLE","CONCENTRIC","POINT_ON_OBJECT","MIDPOINT","SYMMETRY"] as const)
      this.tools.register(new ConstraintSketchTool(kind));
    this.tools.activate("select");
    this.selectionController = new SelectionController(
      (x, y, additive) => this.pick(x, y, additive),
      (x, y) => this.preselectAt(x, y),
      () => { this.preselect(null, true); this.clearSnapPreview(); },
      { enabled:()=>Boolean(this.activeSketchID&&this.activeToolID==="select"&&!this.featureSelection),
        preview:(from,to)=>this.showSketchMarquee(from,to),clear:()=>this.clearSketchMarquee(),select:(from,to,additive)=>this.selectSketchMarquee(from,to,additive) },
    );
    this.sectionManipulator=new SectionManipulator(this.shaders,()=>this.camera,this.paneSurface,d=>this.previewSectionClipping(d),()=>this.invalidate());
    this.interaction = new InteractionRouter(this.tools, this.selectionController, this.navigation,this.sectionManipulator);
    this.sketchModal=new SketchModalInputController(this.interaction,this.navigation,{
      blocked:()=>Boolean(this.repairComparisonActive||this.sketchCommitPending||this.sketchReceipt||this.activeSketchID&&this.pendingVisualSnapshot),
      pick:(request,event)=>request.featureId!==this.activeSketchID?undefined:this.sketchReferenceAt(event.x,event.y,request.pick,request.retained?{target:"ENTITY",entityId:request.retained.id,subElement:"WHOLE"}:undefined,request.allowed)??undefined,
      highlight:(request,reference)=>{if(reference)this.showReferencePreview(reference,request.references,request.slot,request.hoverOverridesRetained);else this.clearReferencePreview();},
    });
    this.input = new InputManager(this.renderer.domElement, this.sketchModal, {
      gestureEnd: () => this.finishPeerNavigation(),
      routeWheel: (event, dispatch) => {
        const prior = this.detailFocused;
        try {
          this.routePane(event);
          if (!event.cancelBubble) dispatch();
        } finally {
          this.focusDetail(prior);
        }
      },
      bounds: () => this.paneSurface.getBoundingClientRect(),
      keyDown: this.sketchModal.modalKeyDown,
      keyUp: this.sketchModal.modalKeyUp,
      retainNavigationCapture: (event) => this.navigation.retainsMouseCapture(event.pointerId, event.buttons),
    });
    this.input.subscribe(() => this.emitDebugState());
    this.tools.subscribe((toolID) => {
      this.publicationChoiceGeneration++;
      this.activeToolID = toolID ?? "select";
      this.selectionMode = selectionModeForTool(this.activeToolID);
      this.preselect(null, true);
      if (this.activeToolID !== "assembly.move") this.moveManipulator.detach();
      else {
        const selection=this.selected.length===1?this.selected[0]:undefined;
        const group=selection?.instanceId?this.instanceGroups.get(selection.instanceId):undefined;
        if(group&&selection?.kind!=="instance"){
          this.selected=[refreshOccurrenceSelection(this.view!,group.userData as SelectionItem)];
          this.callbacks.selectionsChanged(this.selected);
        }
        this.attachMoveManipulator();
        const picked=this.lastManipulatorPick;
        if(group&&picked&&picked.selection.instanceId===selection?.instanceId&&picked.revisionId===this.view?.document.versionId){
          const anchor=this.manipulatorAnchorFromIntersection(picked.hit,picked.selection);
          this.moveManipulator.attach(anchor.position,anchor.orientation??this.moveManipulator.frameQuaternion());this.updateManipulatorPivot(anchor);
        }
      }
      this.host.classList.toggle("drawing", Boolean(toolID?.startsWith("sketch.")) && Boolean(this.sketchPlane));
      this.updateSketchContextVisibility();
      this.applyTreeVisibility();
      this.invalidate();
      this.callbacks.activeToolChanged(this.activeToolID as import("../state/workbench-store").WorkbenchToolID);
      this.emitDebugState();
    });
    this.navigation.subscribe((action, profile, snapshot) => {
      this.navigationProfile = profile;
      this.renderer.domElement.style.cursor = navigationCursor(snapshot, sceneBackgroundIsLight(this.sceneSettings));
      this.host.classList.toggle("navigating", action !== "none" || Boolean(snapshot.catia?.hudVisible));
      if (action !== "none") this.clearSnapPreview();
      this.updateNavigationHUD(snapshot);
      this.invalidate();
      this.emitDebugState();
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.invalidate();
  }

  private sketchView(): DocumentDescriptor | undefined {
    return sketchInteractionView(this.view, this.editContext);
  }

  private visualPrecision = DEFAULT_VISUAL_PRECISION;
  private renderedVisualPrecision = DEFAULT_VISUAL_PRECISION;
  private visuals = new VisualRepository(undefined, DEFAULT_VISUAL_PRECISION);
  private currentLease?:()=>void;
  private pendingLease?:()=>void;
  private visualGeneration = 0;
  private pendingVisualSnapshot = false;
  private lastDisplayedSnapshot = "";
  private visualError?: HTMLDivElement;
  setVisualPrecision(precision: VisualPrecision): void {
    if (precision === this.visualPrecision) return;
    this.visualPrecision = precision;
    this.visualGeneration++;
    this.previewVisualGeneration++;
    this.previewVisuals?.dispose();
    this.visuals.dispose();
    this.visuals = new VisualRepository(undefined, precision);
  }
  private geometrySignature(view: DocumentDescriptor, editContext?: ViewportEditContext): string {
    const part = (value?: DocumentDescriptor) => value?.part && [
      value.part.bodies.map(body=>[body.id,body.geometryKey,body.consumed]),
      (value.part.features??[]).filter(f=>f.result).map(f=>[f.id,f.result,f.visible,f.suppressed]),
      value.part.geometricalSets?.map(s=>[s.id,s.parentId,s.visible]),
      value.part.datumPlanes.map(plane=>[plane.id,plane.origin,plane.normal,plane.uDirection,plane.size]),
      value.part.axisSystems.map(axis=>[axis.id,axis.origin,axis.xDirection,axis.yDirection,axis.zDirection]),
      value.part.datumAxes?.map(axis=>[axis.id,axis.origin,axis.direction]),
      value.part.datumPoints?.map(point=>[point.id,point.position]),
    ];
    return JSON.stringify([this.visualPrecision, view.document.id, view.document.type, part(view),view.referenceDisplayScopes?.map(scope=>[scope.documentId,scope.instancePath.canonical,scope.translation,scope.rotation,scope.referenceGeometry.datumPoints?.map(p=>[p.id,p.position]),scope.referenceGeometry.datumPlanes.map(p=>[p.id,p.origin,p.normal,p.uDirection,p.size]),scope.referenceGeometry.datumAxes?.map(a=>[a.id,a.origin,a.direction]),scope.referenceGeometry.axisSystems.map(a=>[a.id,a.origin,a.xDirection,a.yDirection,a.zDirection])]),
      view.referenceDisplayScopes?.map(scope=>[scope.instancePath.canonical,scope.results?.map(r=>[r.featureId,r.resultId,r.geometryKey,r.visible])]),
      view.resolvedInstances?.map((resolved) => [resolved.occurrencePath,resolved.bodyId, resolved.geometryKey, resolved.translation, resolved.rotation,
        resolved.ownedSketchIds]),
      view.product?.instances.map((instance) => [instance.id, instance.translation, instance.rotation]),
      view.contextVariants?.map((variant) => [variant.owningInstancePath.canonical, variant.variantKey]),
      editContext?.historicalBoundary, editContext?.occurrencePath, editContext?.translation, editContext?.rotation, part(editContext?.view)]);
  }
  render(view: DocumentDescriptor, editContext?: ViewportEditContext): void {
    if (this.view && this.view.document.id !== view.document.id) this.snapshots.cancel(new Error("文档已切换，请重新截图"));
    if(this.curvatureScope&&(this.curvatureScope.documentId!==view.document.id||this.curvatureScope.revisionId!==view.document.versionId||editContext?.occurrencePath))this.showShapeQuality();
    if(this.sectionRequested&&(view.document.id!==this.sectionRequested.documentId||view.document.versionId!==this.sectionRequested.revisionId||editContext?.occurrencePath))this.setSectionEdit();
    if(this.staticInterferenceReport&&this.staticInterferenceReport.revisionId!==view.document.versionId)this.showStaticInterference();
    const motionView=editContext?.view??view;
    if(this.analysisMechanism&&this.view?.document.versionId!==motionView.document.versionId)this.analysisMechanism=undefined;
    if(this.motionPresentation&&(this.motionPresentation.documentId!==motionView.document.id||this.motionPresentation.revisionId!==motionView.document.versionId||this.motionPresentation.ownerOccurrence!==(editContext?.occurrencePath??"")))this.showRemainingMotion();
    // The same owning-Product evidence may remain valid while its outer rigid
    // occurrence moves. Reproject the temporary guides, not their local data.
    if(this.motionMarkers){
      this.motionMarkers.position.fromArray(editContext?.occurrencePath?(editContext.translation??[0,0,0]):[0,0,0]);
      this.motionMarkers.quaternion.fromArray(editContext?.occurrencePath?(editContext.rotation??[0,0,0,1]):[0,0,0,1]);
    }
    if(this.view?.document.versionId!==view.document.versionId){this.manipulatorSnapCache?.clear();this.snapLock=undefined;}
    if(this.view&&(this.view.document.id!==view.document.id || (this.editContext?.view.document.id??this.view.document.id)!==(editContext?.view.document.id??view.document.id) || this.editContext?.occurrencePath!==editContext?.occurrencePath))this.cancelMovePreviewGesture("editing context changed");
    else this.moveInteraction.invalidate(view.document.versionId);
    const signature = this.geometrySignature(view, editContext);
    const generation = ++this.visualGeneration;
    if (this.renderGeometrySignature === signature && !this.pendingVisualSnapshot && this.view) {
      this.pendingLease?.();this.pendingLease=undefined;
      this.editContext=editContext;
      this.updateDisplayProjection(view);
      this.syncSectionEdit();
      return;
    }
    const scope = (display?: DocumentDescriptor, editing?: ViewportEditContext) => JSON.stringify([
      display?.document.id, display?.document.versionId,
      editing?.view.document.id, editing?.view.document.versionId, editing?.occurrencePath,
    ]);
    this.pendingVisualSnapshot = scope(this.view, this.editContext) !== scope(view, editContext);
    if (this.view?.document.id !== view.document.id) {
      this.captureDocumentView();
      this.visuals.clearReusablePreview();
      this.navigation.cancel();
      this.viewTransition.cancel();
      this.transforms.stopAll();
      this.moveManipulator.detach();
      this.clearInsertPatternPreview();
      this.clearCommandPreview();
      this.clearInteractionState();
      this.disposeGroup(this.content);
      this.clearProfileRegions();
      this.clearBooleanRegions();
      this.disposeGroup(this.helpers);
      this.disposeGroup(this.sketchContext);
      this.solidBindings.clear();
      this.instanceGroups.clear();
      this.selectable.clear();
      this.selectionIndex.clear();
      this.view = undefined;
      this.editContext = undefined;
      this.invalidate();
    }
    const lease=this.visuals.acquire([view,...(editContext?[editContext.view]:[])]);
    this.pendingLease?.();this.pendingLease=lease;
    const current=()=>generation===this.visualGeneration&&!this.disposed;
    void Promise.all([
      this.visuals.hydrate(view,current),
      editContext ? this.visuals.hydrate(editContext.view,current) : Promise.resolve(undefined),
    ]).then(([display, editing]) => {
      if (generation !== this.visualGeneration) return;
      this.visualError?.remove();
      this.visualError = undefined;

      this.renderReady(display, editContext && editing ? { ...editContext, view: editing } : undefined);
      this.renewDetail();
      this.currentLease?.();this.currentLease=lease;this.pendingLease=undefined;
      this.renderGeometrySignature = signature;
      this.pendingVisualSnapshot = false;
      this.syncSectionEdit();
    }).catch(error => {
      lease();
      if (generation !== this.visualGeneration) return;
      this.visualError?.remove();
      const message = document.createElement("div");
      message.setAttribute("role", "alert");
      message.textContent = `几何显示加载失败：${error instanceof Error ? error.message : String(error)}`;
      Object.assign(message.style, {
        position: "absolute", top: "48px", left: "12px", zIndex: "20",
        background: "white", padding: "8px", color: "#b42318",
      });
      this.host.append(message);
      this.visualError = message;
    });
  }

  private renderReady(view: DocumentView, editContext?: Omit<ViewportEditContext,"view"> & {view:DocumentView}): void {
	// Accepted 2D edits retain the exact Body display, GPU attributes and BVH.
	// Rebind the Revision and reconcile sketch objects before the next gesture.
	const rootPartContext=(context?:ViewportEditContext)=>!context||!context.occurrencePath&&context.view.document.id===view.document.id;
	if(this.renderedVisualPrecision===this.visualPrecision&&this.view?.document.type==='PART'&&view.document.type==='PART'&&rootPartContext(this.editContext)&&rootPartContext(editContext)&&this.geometrySignature(this.view)===this.geometrySignature(view)){
	  this.clearCommandPreview(false);
	  this.editContext=editContext;
	  this.updateDisplayProjection(view);
	  this.pendingVisualSnapshot=false;
	  this.renderGeometrySignature=this.geometrySignature(view,editContext);
	  this.callbacks.documentViewReady?.(view.document.id,false);
	  return;
	}
    this.renderedVisualPrecision = this.visualPrecision;
    this.clearInsertPatternPreview();
    this.navigation.cancel();
    const previousDocumentID = this.view?.document.id;
    // Loading an authorized input stage can finish after a fast preview. Keep
    // that current command result across display-only scene reconstruction;
    // cancellation/input changes clear the request, and revisions isolate it.
    const retainedPreview = previousDocumentID === view.document.id &&
      this.view?.document.versionId === view.document.versionId &&
      this.editContext?.view.document.id === editContext?.view.document.id &&
      this.editContext?.view.document.versionId === editContext?.view.document.versionId &&
      this.editContext?.occurrencePath === editContext?.occurrencePath
      ? this.commandPreviewRequest : undefined;
    let restoredCamera = false;
    if (previousDocumentID !== view.document.id) {
      this.viewTransition.cancel();
      this.sketchReturnView = undefined;
      this.sketchPlane = undefined; this.activeSketchID = undefined;this.sketchDraftPoints=[];
      this.disposeGroup(this.sketchContext);
    }
    const previousInstancePoses = new Map([...this.instanceGroups].map(([id, group]) => [id, snapshotTransform(group)]));
    const retainedSelections = previousDocumentID === view.document.id ? [...this.selected] : [];
    const retainedMoveSelection = this.activeToolID === "assembly.move" ? [...this.selected] : [];
	this.clearCommandPreview(false);
	this.transforms.stopAll();
	this.clearInteractionState();
    this.view = view;
    this.editContext = editContext;
    this.visibilityResolver = visibilityResolverForView(view, editContext);
    this.moveManipulator.detach();
    this.moveTarget = undefined;
    this.restoreSectionClipping();
    this.disposeGroup(this.content);
    this.disposeInteractionGeometry();
    this.clearProfileRegions();
    this.clearBooleanRegions();
    this.disposeGroup(this.helpers);
    this.selectable.clear();
    this.selectionIndex.clear();
    this.solidBindings.clear();
    this.instanceGroups.clear();
    this.assemblyConstraintReferences.clear();
    this.assemblyConstraintMarkers.clear();
    this.screenStableReferences.clear();
    if (view.document.type === "PART") this.renderPart(view);
    else this.renderProduct(view);
    if (view.document.type === "PRODUCT" && editContext?.view.document.type === "PART") {
      const consumedSketches = new Set((editContext.view.part?.features ?? []).flatMap((feature) => feature.profile ? [feature.profile] : []));
      for (const feature of editContext.view.part?.features ?? []) {
        if (feature.sketch) this.addSketch(feature, false, editContext.view, {
          documentId: editContext.view.document.id, bodyId:feature.bodyId, geometryKey:editContext.view.part?.bodies.find(b=>b.id===feature.bodyId)?.geometryKey??"",
          occurrencePath: editContext.occurrencePath ?? "", treeNodeId:view.resolvedInstances?.find(r=>r.occurrencePath===editContext.occurrencePath && r.bodyId===feature.bodyId)?.bodyTreeNodeId??"",
        }, editContext.translation, editContext.rotation, !consumedSketches.has(feature.id));
      }
    }
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.setDatumPreview(this.datumPreview);
    this.refreshContentBounds();
    if (previousDocumentID === view.document.id && view.document.type === "PRODUCT" && !this.motionDisplay && !this.motionRestorePending && !this.mechanismDefinition) {
      const starts: Array<{ object: THREE.Group; target: TransformPose }> = [];
      const targets: Array<{ object: THREE.Group; target: TransformPose; frame: () => void }> = [];
      for (const [id, group] of this.instanceGroups) {
        const previous = previousInstancePoses.get(id);
        if (!previous) continue;
        const target = snapshotTransform(group);
        starts.push({ object: group, target: previous });
        targets.push({ object: group, target, frame: () => this.syncAttachedManipulatorPosition(group) });
      }
      this.transforms.applyBatch(starts, "immediate");
      this.transforms.applyBatch(targets, "reconcile");
    }
    const validMoveSelection = retainedMoveSelection.filter((selection) => selection.kind === "instance" &&
      this.instanceGroups.has(selection.instanceId ?? selection.id));
    this.selectMany(this.activeToolID === "assembly.move" ? validMoveSelection : retainedSelections, false,"result");
    if (previousDocumentID !== view.document.id) {
      const saved = this.documentSessions?.read(view.document.id, documentCameraState);
      if (saved) {
        restoredCamera = true;
        const canvas = this.paneSurface;
        restoreDocumentCamera(this.camera, this.navigation.target, saved, canvas.clientWidth / Math.max(1, canvas.clientHeight));
        this.sketchReturnView = saved.sketchReturn ? documentCameraPose(saved.sketchReturn) : undefined;
        this.navigation.syncCamera(false);
      } else {
        standardView(this.camera, this.navigation.target, "ISO");
        this.frameContent();
      }
    }
    this.motionRestorePending=false;
    if(this.mechanismDefinition&&!this.motionDisplay)this.applyMechanismEditingPoses();
    if(this.motionDisplay)this.setMotionDisplay(this.motionDisplay);
    this.showMechanism(this.mechanismDefinition,this.mechanismSelection);
    this.commitApplicationDisplay();
    if(this.curveInputs)this.setCurveInputs(this.curveInputs);
    this.showProfileRegions(this.featureSelection);
    this.showBooleanRegions(this.featureSelection);
    this.refreshInteractionHighlights();
    if (retainedPreview) this.previewArtifact(retainedPreview.descriptor,retainedPreview.operation,retainedPreview.sketchFeatureId,retainedPreview.splitResult);
    this.emitDebugState();
    this.callbacks.documentViewReady?.(view.document.id, restoredCamera);
    this.invalidate();
  }

  isDocumentReady(documentId: string): boolean { return this.view?.document.id === documentId && !this.pendingVisualSnapshot; }

  clear(): void {
    this.clearInsertPatternPreview();
	this.clearCommandPreview(false);
	this.transforms.stopAll();
	this.clearInteractionState();
    this.view = undefined;
    this.sketchReturnView = undefined;
    this.sketchPlane = undefined; this.activeSketchID = undefined;this.sketchDraftPoints=[];
    this.moveManipulator.detach();
    this.moveTarget = undefined;
    this.disposeGroup(this.content);
    this.clearProfileRegions();
    this.clearBooleanRegions();
    this.disposeGroup(this.helpers);
    this.selectable.clear();
    this.instanceGroups.clear();
    this.contentBounds.makeEmpty();
    this.invalidate();
  }

  private propertyPreview?:import("../types").PropertyPreview;
  setPropertyPreview(preview?:import("../types").PropertyPreview):void {
    this.propertyPreview=preview;
    const referenceScopes=new Map<string,Record<string,import('../types').ResolvedAppearance>|undefined>();
    if(this.view)referenceScopes.set(this.view.document.id+'|',this.view.objectAppearances);
    for(const scope of this.view?.referenceDisplayScopes??[])referenceScopes.set(scope.documentId+'|'+scope.instancePath.canonical,scope.referenceGeometry.appearances);
    if(this.editContext)referenceScopes.set(this.editContext.view.document.id+'|'+(this.editContext.occurrencePath??''),this.editContext.view.objectAppearances);
    const valid=preview&&(preview.documentId===this.view?.document.id?preview.versionId===this.view.document.versionId:preview.documentId===this.editContext?.view.document.id&&preview.versionId===this.editContext.view.document.versionId);
    for(const root of [this.content,this.helpers])root.traverse(object=>{
      const id=object.userData.referenceObjectID;if(!id)return;
      const scope=object.userData.documentId+'|'+(object.userData.occurrencePath??'');
      if(referenceScopes.has(scope))object.userData.referenceAppearance=referenceScopes.get(scope)?.[id];
      const candidate=valid?preview.appearances.find(p=>p.objectId===id&&p.documentId===object.userData.documentId&&(p.occurrencePath||preview.occurrencePath||'')===(object.userData.occurrencePath??'')):undefined;
      applyReferenceAppearance(object,candidate?.appearance??object.userData.referenceAppearance);
    });
    for(const binding of this.solidBindings.values()){
      const {context,mesh,artifact}=binding;
      const valid=preview&&(preview.documentId===this.view?.document.id?preview.versionId===this.view.document.versionId:preview.documentId===this.editContext?.view.document.id&&preview.versionId===this.editContext.view.document.versionId);
      const candidate=valid?preview.appearances.find(p=>p.documentId===context.documentId&&(context.result?p.sourceResult?.featureId===context.result.featureId&&p.sourceResult?.resultId===context.result.resultId:!p.sourceResult&&!p.objectId&&p.bodyId===context.bodyId)&&
        (p.occurrencePath||preview.occurrencePath||"")===context.occurrencePath):undefined;
      const appearance=scopedSurfaceAppearance(candidate?.appearance??binding.appearance,artifact.geometryKey);
      const digest=JSON.stringify([appearance,Boolean(candidate)]);
      if(binding.renderedAppearanceDigest===digest)continue;
      binding.renderedAppearanceDigest=digest;
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])m.dispose();
      mesh.material=surfaceAppearanceMaterials(mesh.geometry,(artifact.mesh.buffers?.faceIds ?? artifact.mesh.faceIds),appearance,binding.defaultColor,(color,properties)=>artifact.geometryDomain==='SHEET_SET'||artifact.geometryDomain==='MIXED_SET'?this.materials.engineeringSurface(color,properties):this.materials.surface(color,properties));
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]){m.userData.propertyPreview=Boolean(candidate);if(artifact.geometryDomain==='SHEET_SET'||artifact.geometryDomain==='MIXED_SET')m.shadowSide=THREE.DoubleSide;}
      mesh.castShadow=(Array.isArray(mesh.material)?mesh.material:[mesh.material]).every(m=>!m.transparent);
      mesh.receiveShadow=true;
      this.materials.setSketchSolidContext(mesh, this.sketchPlane && this.activeSketchID ? this.sketchColors.solidContext : undefined);
      applyEdgeAppearance(binding.group,appearance,binding.group.userData.cadEngineeringCurve?this.visualTheme.engineeringCurve:CATIA_VISUAL_THEME.edge,m=>this.materials.sectionLine(m));
      for(const child of binding.group.children){const materials=(child as THREE.Mesh).material;for(const m of Array.isArray(materials)?materials:materials?[materials]:[])m.userData.propertyPreview=Boolean(candidate)}
      applySolidDisplaySettings(binding.group,this.solidDisplay,this.featureSelection?.topologyPick);
    }
    this.refreshInteractionHighlights();this.invalidate();
  }

  setSceneSettings(settings:SceneSettings):void {
    if(settings.groundMode==='AUTO'&&(this.sceneSettings.groundMode!=='AUTO'||this.sceneSettings.groundLocked&&!settings.groundLocked))this.groundPlacement.resetHeight();
    this.sceneSettings=normalizeSceneSettings(settings);
    this.renderer.domElement.style.cursor = navigationCursor(this.navigation.snapshot, sceneBackgroundIsLight(this.sceneSettings));
    const s=this.sceneSettings;
    this.switchProjection(s.projection);
    this.groundGrid.setStyle(sceneGridColor(s),s.gridOpacity,s.gridSpacing);
    this.worldGrid.setStyle(sceneGridColor(s),s.gridOpacity*.55,s.gridSpacing);
    this.sketchColors=sceneSketchColors(s);
    this.updateSketchSolidContext();
    this.sketchGrid.setStyle(new THREE.Color(this.sketchColors.grid).getStyle(),SKETCH_ELEMENT_STYLE.gridOpacity);
    Object.assign(this.visualTheme,{selected:this.sketchColors.selected,hover:this.sketchColors.hover,constraint:this.sketchColors.solved,engineeringCurve:sceneBackgroundIsLight(s)?CATIA_VISUAL_THEME.engineeringCurveLight:CATIA_VISUAL_THEME.engineeringCurve});
    for(const binding of this.solidBindings.values())if(binding.group.userData.cadEngineeringCurve)applyEdgeAppearance(binding.group,binding.appearance,this.visualTheme.engineeringCurve,m=>this.materials.sectionLine(m));
    this.refreshInteractionHighlights();
    this.sketchManipulator?.setPlanarContrast(sceneBackgroundIsLight(s));
    this.background.setColors(s.background==="THEME"?undefined:s.backgroundTop,s.background==="SOLID"?s.backgroundTop:s.background==="GRADIENT"?s.backgroundBottom:undefined);
    this.refreshSceneGround();this.invalidate();
  }
  setShowAllSketchConstraints(value: boolean): void {
    if (value === this.showAllSketchConstraints) return;
    this.showAllSketchConstraints = value;
    this.refreshInteractionHighlights();
    this.invalidate();
  }
  private switchProjection(projection:SceneSettings["projection"]):void {
    const next=convertProjection(this.camera,this.navigation.target,projection,this.paneSurface.clientWidth/Math.max(1,this.paneSurface.clientHeight));
    if(next===this.camera)return;
    this.viewTransition.cancel();this.camera=next;this.navigation.setCamera(next);this.viewTransition.setCamera(next);
    this.navigation.syncCamera(false);this.invalidate();
  }
  private refreshSceneGround():void {
    {
      this.groundBounds.makeEmpty();this.content.updateMatrixWorld(true);
      for(const {group,mesh,artifact} of this.solidBindings.values()){
        if(!this.objectVisible(group)||triangleCount(artifact.mesh)===0||artifact.historicalPreview||artifact.representationKind==="TRANSIENT_PREVIEW")continue;
        const box=new THREE.Box3(new THREE.Vector3().fromArray(artifact.bbox.min),new THREE.Vector3().fromArray(artifact.bbox.max));
        this.groundBounds.union(box.applyMatrix4(mesh.matrixWorld));
      }
      includeVisibleSketchBounds(this.groundBounds,this.content);
      includeVisibleSketchBounds(this.groundBounds,this.helpers);
    }
    const placement=this.groundPlacement.resolve(this.view?.document.id??'',this.groundBounds,this.sceneSettings);
    this.groundHeight=placement.height;this.modelGroundHeight=placement.modelHeight;this.groundFootprint=placement.footprint;
    this.groundFrame.origin.z=this.groundHeight;
    this.groundGrid.setFootprint(placement.footprint);this.worldGrid.setFootprint(placement.footprint);
    this.scenePresentation?.update(this.sceneSettings,this.groundBounds,this.groundHeight,Boolean(this.sketchPlane));
  }

  private gridVisibility = {...DEFAULT_GRID_VISIBILITY};
  setGridVisibility(value: {scene:boolean;sketch:boolean}): void {this.gridVisibility={...value};this.invalidate();}

  setDisplaySettings(references: ReferenceVisibility, display: SolidDisplaySettings): void {
    this.referenceVisibility = { ...references };
    this.solidDisplay = { ...display };
    this.applyTreeVisibility();
    for (const { group } of this.solidBindings.values()) applySolidDisplaySettings(group, this.solidDisplay,this.featureSelection?.topologyPick);
    this.preselect(null, true);
    this.invalidate();
  }

  /** Controlled engineering comparisons; does not change model or preferences. */
  setEdgePresentation(mode:EdgePresentation):void {
    this.edgePresentation=mode;
    for(const binding of this.solidBindings.values()){
      binding.group.userData.edgePresentation=mode;
      applyEdgeAppearance(binding.group,binding.appearance,binding.group.userData.cadEngineeringCurve?this.visualTheme.engineeringCurve:CATIA_VISUAL_THEME.edge,m=>this.materials.sectionLine(m));
      applySolidDisplaySettings(binding.group,this.solidDisplay,this.featureSelection?.topologyPick);
    }
    this.invalidate();
  }

  setTreeVisibilityOverrides(overrides: TreeVisibilityOverrides): void {
    this.treeVisibilityOverrides = { ...overrides };
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.invalidate();
  }

  updateDisplayProjection(view: DocumentDescriptor): void {
    if (!this.view || this.view.document.id !== view.document.id) return;
    this.view = {...this.view,...view,artifact:this.view.artifact,artifacts:this.view.artifacts};
    this.selectionIndex.setSemanticProjection(selection=>this.view?refreshOccurrenceSelection(this.view,selection):selection);
    // Geometry reuse must not reuse the old semantic snapshot. Pick closures
    // share the binding context; update it without replacing GPU resources.
    for(const binding of this.solidBindings.values()){
      const path=occurrenceSnapshot(view,binding.context.occurrencePath);
      if(path){binding.context.instancePath=path;binding.context.versionId=path.segments.at(-1)?.resolvedVersionId;
        binding.context.documentId=path.segments.at(-1)?.referencedDocumentId??binding.context.documentId;
        binding.context.contextVariantKey=view.contextVariants?.find(variant=>variant.owningInstancePath.canonical===binding.context.occurrencePath)?.variantKey;}
      if(!binding.context.occurrencePath)binding.context.versionId=view.document.versionId;
      binding.group.userData=refreshOccurrenceSelection(view,binding.group.userData as SelectionItem);
      const source=binding.context.result ? (binding.context.occurrencePath ? view.referenceDisplayScopes?.find(s=>s.instancePath.canonical===binding.context.occurrencePath)?.results?.find(r=>r.featureId===binding.context.result?.featureId&&r.resultId===binding.context.result?.resultId)?.appearance : view.resultAppearances?.[binding.context.result.featureId]) : binding.context.occurrencePath?view.resolvedInstances?.find(r=>r.occurrencePath===binding.context.occurrencePath&&r.bodyId===binding.context.bodyId)?.appearance:view.bodyAppearances?.[binding.context.bodyId??""];
      const editing=this.editContext;
      const local=editing?.view.document.id===binding.context.documentId&&editing?.occurrencePath===binding.context.occurrencePath?(binding.context.result?editing.view.resultAppearances?.[binding.context.result.featureId]:editing.view.bodyAppearances?.[binding.context.bodyId??""]):undefined;
      binding.appearance=scopedSurfaceAppearance(local??source,binding.artifact.geometryKey);

    }
    for(const group of this.instanceGroups.values()){
      const selection=group.userData as SelectionItem;
      group.userData=refreshOccurrenceSelection(view,selection);
      if(group.userData.kind)this.selectionIndex.register(group.userData as SelectionItem,group);
    }
    if(this.moveTarget&&!view.product?.instances.some(instance=>instance.id===this.moveTarget!.group.userData.id)){
      this.cancelMovePreviewGesture("运动组件已删除或替换");this.moveManipulator.detach();this.moveTarget=undefined;
    }
    this.selected=this.selected.map(selection=>refreshOccurrenceSelection(view,selection));
    if(this.preselected)this.preselected=refreshOccurrenceSelection(view,this.preselected);
    this.setPropertyPreview(this.propertyPreview);
    this.visibilityResolver = visibilityResolverForView(view, this.editContext);
    this.addAssemblyConstraintMarkers(this.view);
	if(view.document.type==='PART'&&(!this.editContext||!this.editContext.occurrencePath&&this.editContext.view.document.id===view.document.id))this.reconcilePartSketches(view);
	if(view.document.type==='PRODUCT')this.reconcileOccurrenceSketches(view);
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.invalidate();
  }

  private editingSketchScope(): import("../cad/interaction/visibility-resolver").EditingSketchScope | undefined {
    if(this.activeSketchID)return {id:this.activeSketchID,occurrencePath:this.editContext?.occurrencePath??""};
    const session=this.featureSelection;
    if(!session||!["profile","profile-region","axis","seam","point","sketch-point","geometry"].includes(session.role)||!session.sketchIds?.length)return;
    return {id:session.sketchIds[0],ids:session.sketchIds,documentId:session.documentId,occurrencePath:session.occurrencePath??""};
  }

  private semanticVisibilityAddress(entry: Partial<SelectionItem>): DisplayAddress | undefined {
    const documentId = entry.documentId;
    const occurrencePath = entry.occurrencePath ?? "";
    if (!documentId) return undefined;
    const referenceKind=entry.kind==="plane"?"PLANE":entry.kind==="axis-system"?"AXIS_SYSTEM":entry.kind==="datum-point"?"DATUM_POINT":entry.kind==="reference-point"?"REFERENCE_POINT":entry.kind==="axis"?(entry.axis==="DATUM"?"DATUM_AXIS":"AXIS"):undefined;
    if(referenceKind&&entry.entityId)return {documentId,occurrencePath,kind:referenceKind,entityId:entry.entityId,axis:entry.kind==="axis"?entry.axis:undefined};
    if(entry.kind==="assembly-constraint"&&entry.constraintId)return {documentId,occurrencePath,kind:"ASSEMBLY_CONSTRAINT",entityId:entry.constraintId};
    if (entry.kind === "feature" && entry.result) return {documentId,occurrencePath,kind:"FEATURE",entityId:entry.result.featureId};
    if (entry.kind === "body" && entry.bodyId) return {documentId, occurrencePath, kind:"BODY", entityId:entry.bodyId};
    if (entry.kind === "sketch" && entry.id) return {documentId, occurrencePath, kind:"SKETCH", entityId:entry.id, bodyId:entry.bodyId};
    if (entry.kind === "visual" && entry.featureId && entry.entityId) return {documentId, occurrencePath,
      kind:"SKETCH_ENTITY", entityId:entry.entityId, ownerEntityId:entry.featureId, bodyId:entry.bodyId};
    if (entry.kind === "sketch-constraint" && entry.featureId) return {documentId, occurrencePath,
      kind:"SKETCH", entityId:entry.featureId, bodyId:entry.bodyId};
    if (entry.kind === "instance" && entry.instanceId) {
      const node = this.view?.structureTree?.children?.find((candidate) => candidate.kind === "INSTANCE" && candidate.entityId === entry.instanceId);
      return {documentId: node?.ownerDocumentId ?? this.view?.document.id ?? documentId,
        occurrencePath: entry.occurrencePath ?? entry.instanceId, kind:"INSTANCE", entityId:entry.instanceId};
    }
    return undefined;
  }

  private applyTreeVisibility(): void {
    this.overlayEpoch++;
    this.restoreBooleanInputs();
    for (const root of [this.content, this.helpers]) root.traverse((object) => {
      const entry = object.userData as Partial<SelectionItem> & {visualizationPrimitive?: boolean; sketchFeatureID?: string};
      const semanticKey = typeof entry.kind === "string" && typeof entry.id === "string"
        ? selectionKey(entry as SelectionItem) : undefined;
      const legacyKey = typeof entry.treeNodeId === "string" ? entry.treeNodeId : undefined;
      const hidden = treeVisibilityOverride(semanticKey, this.treeVisibilityOverrides) ??
        treeVisibilityOverride(legacyKey, this.treeVisibilityOverrides);
      const address = this.semanticVisibilityAddress(entry);
      const semanticVisible = address ? this.visibilityResolver?.resolve(address, this.editingSketchScope()).effectiveVisible : undefined;
      const editingOverlayReplacesPrimitive = Boolean(this.editContext && this.activeSketchID && entry.visualizationPrimitive &&
        entry.sketchFeatureID === this.activeSketchID && entry.occurrencePath === this.editContext.occurrencePath);
      const category = referenceCategory(object.userData.kind, object.userData.axis);
      const projectionReference=this.tools?.activeToolID==="sketch.project"&&(entry.ownerDocumentId??entry.documentId)===this.sketchView()?.document.id&&(entry.occurrencePath??"")===(this.editContext?.occurrencePath??"");
      const featureReference = projectionReference || this.featureSelection && !this.featureSelection.localSketchId &&
        (entry.ownerDocumentId ?? entry.documentId) === this.featureSelection.documentId &&
        (entry.occurrencePath ?? "") === (this.featureSelection.occurrencePath ?? "") &&
        (["plane","direction"].includes(this.featureSelection.role) && entry.kind === "plane" || ["axis","direction"].includes(this.featureSelection.role) && ["axis","axis-system"].includes(entry.kind??"") || this.featureSelection.role === "point" && ["axis-system","datum-point","reference-point"].includes(entry.kind??""));
      if(object.userData.patternCenterMarker){ object.visible=this.featureSelection?.role==="point"&&!this.featureSelection.localSketchId;return; }
      if (category) object.visible = (this.referenceVisibility[category] || !!featureReference) &&
        !(root === this.helpers && this.sketchPlane && !featureReference) && (address ? semanticVisible !== false : hidden !== false);
      else if (editingOverlayReplacesPrimitive) object.visible = false;
      else if (semanticVisible !== undefined) object.visible = semanticVisible;
      else if (hidden === false) object.visible = false;
    });
    this.hideBooleanInputs();
    if (!this.featureSelection) for(const input of this.previewBodies??[]) input.group.visible=false;
    this.refreshInteractionHighlights();
    this.refreshSceneGround();
  }

  private objectVisible(object: THREE.Object3D): boolean {
    for (let current: THREE.Object3D | null = object; current; current = current.parent) if (!current.visible) return false;
    return true;
  }

  private animatePlaneView(focus: THREE.Vector3, normal: THREE.Vector3, up: THREE.Vector3): void {
    const destination = this.camera.clone();
    const target = this.navigation.target.clone();
    orientPlaneView(destination, target, focus, normal, up);
    this.animateView(saveView(destination, target));
  }

  private animateView(view: SavedView): void {
    this.navigation.cancel();
    const reduced=typeof window!=="undefined"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.viewTransition.start(view, performance.now(),reduced?0:280);
    this.emitDebugState();
    this.invalidate();
  }

  beginSketch(sketchID: string, plane: SketchPlane, preserveCamera = false): void {
    const entering = this.activeSketchID !== sketchID;
    if(entering&&this.partition&&!within(this.editContext?.occurrencePath,this.partition.path.canonical)&&!this.partition.maximized)this.focusDetail(false);
    if (entering && !this.sketchReturnView) this.sketchReturnView = saveView(this.camera, this.navigation.target);
    this.navigation.cancel();
    this.activeSketchID = sketchID;
    this.sketchPlane = plane;
    this.moveManipulator.detach();
    if (entering) this.select(null);
    this.navigation.setEnabled(true);
    if (entering && !preserveCamera) {
      const frame = planeFrame(plane);
      const focus = viewFocus(this.camera, this.navigation.target);
      // Keep the region being inspected, projected onto the support plane.
      focus.addScaledVector(frame.normal, -focus.clone().sub(frame.origin).dot(frame.normal));
      this.animatePlaneView(focus, frame.normal, frame.v);
    }
    this.buildSketchContext();
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.refreshSketchAnnotations();
    this.callbacks.toolPromptChanged("选择：选择草图元素，或从工具栏启动创建命令");
    this.invalidate();
  }

  normalToPlane(selection: SelectionItem, plane?: NormalViewPlane): boolean {
    // Datum meshes already carry their local frame; only their parent placement
    // belongs here. Topology descriptors are in the solid's local coordinates.
    let placement: THREE.Matrix4 | undefined;
    if (selection.kind === "plane") {
      // Fill only an omitted snapshot from this authoritative render projection.
      // An explicit stale Revision is never promoted into the current one.
      const resolved=!selection.versionId&&this.view?refreshOccurrenceSelection(this.view,selection):selection;
      if(resolved.documentId!==selection.documentId)return false;
      const capturedVersion=selection.instancePath?.segments.at(-1)?.resolvedVersionId;
      if(capturedVersion&&capturedVersion!==resolved.versionId)return false;
      const object = this.selectionIndex.objectsFor(resolved).find(value=>value.userData.kind === "plane");
      plane = object?.userData.datumPlane as NormalViewPlane | undefined;
      object?.updateWorldMatrix(true,false);
      placement = object?.parent?.matrixWorld;
    } else if (selection.kind === "face") {
      const binding = [...this.solidBindings.values()].find(value=>
        value.artifact.geometryKey === selection.geometryKey &&
        (value.context.occurrencePath ?? "") === (selection.occurrencePath ?? ""));
      binding?.mesh.updateWorldMatrix(true,false);
      placement = binding?.mesh.matrixWorld;
    }
    if (!placement || !plane) return false;
    const frame = normalViewFrame(plane,placement);
    if (!frame) return false;
    this.navigation.cancel();
    const focus = viewFocus(this.camera,this.navigation.target);
    focus.addScaledVector(frame.normal,-focus.clone().sub(frame.origin).dot(frame.normal));
    this.animatePlaneView(focus, frame.normal, frame.up);
    this.invalidate();
    return true;
  }

  normalToSketch(): void {
    if (!this.sketchPlane) return;
    this.navigation.cancel();
    const frame = planeFrame(this.sketchPlane);
    const focus = viewFocus(this.camera, this.navigation.target);
    focus.addScaledVector(frame.normal, -focus.clone().sub(frame.origin).dot(frame.normal));
    this.animatePlaneView(focus, frame.normal, frame.v);
  }

  endSketch(): void {
    this.clearSketchInspection();
    if (!this.activeSketchID && !this.sketchReturnView) return;
    this.navigation.cancel();
	this.preselect(null, false);
    this.clearReferencePreview();
    this.sketchPlane = undefined;
    this.activeSketchID = undefined;
    this.host.classList.remove("drawing");
    this.tools.cancel();
    this.clearSnapPreview();
    this.navigation.setEnabled(true);
    this.disposeGroup(this.sketchContext);
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.refreshInteractionHighlights();
    this.callbacks.toolPromptChanged("");
    if (this.sketchReturnView) {
      this.animateView(this.sketchReturnView);
      this.sketchReturnView = undefined;
      this.navigation.syncCamera(false);
    }
    this.invalidate();
  }

  setSketchDialogOpen(open:boolean):void {
    if(open)this.viewTransition.cancel(); // Freeze the current view, never orient or fit a dimension panel.
    this.sketchModal.setOpen(open);if(!open){this.clearDimensionDefinitionPreview();this.clearReferencePreview();}
  }
  private repairComparisonActive=false;
  private repairComparisonGroup?:THREE.Group;
  showRepairComparison(snapshot?:import('../cad/part/feature-repair-context').FeatureRepairSnapshot):void {
    this.repairComparisonActive=!!snapshot;
    if(this.repairComparisonGroup){this.repairComparisonGroup.removeFromParent();this.disposeRenderable(this.repairComparisonGroup);this.repairComparisonGroup=undefined;}
    this.clearCommandPreview();this.clearPreview();
    if(!snapshot){this.invalidate();return;}
    if(snapshot.artifacts[0])this.previewArtifact(snapshot.artifacts[0],'ADD');
    if(snapshot.feature.sketch&&snapshot.sketchFrame){
      const group=new THREE.Group(),plane:SketchPlane={datumPlaneId:'',plane:'CUSTOM',origin:snapshot.sketchFrame.origin,normal:snapshot.sketchFrame.normal,uDirection:snapshot.sketchFrame.uDirection};
      if(this.editContext?.occurrencePath){group.position.fromArray(this.editContext.translation??[0,0,0]);group.quaternion.fromArray(this.editContext.rotation??[0,0,0,1]);}
      for(const entity of snapshot.feature.sketch.entities){
        if(entity.suppressed)continue;const points=sampleSketchEntity(entity).map(p=>localToWorld(plane,p));if(!points.length)continue;
        const primitive=points.length===1?new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),this.materials.point(0x418de8,10,false)):makeSketchOverlayLine(points,0x418de8,2.75,true);
        primitive.renderOrder=SKETCH_FEEDBACK_ORDER.preview;updateHighlightLineResolution(primitive,this.paneSurface.clientWidth,this.paneSurface.clientHeight);group.add(primitive);
      }
      // Comparison primitives have no selection registration or topology IDs.
      this.repairComparisonGroup=group;this.helpers.add(group);
    }
    this.invalidate();
  }
  private dragDisplay?:SketchDragDisplay;
  private dimensionDefinitionPreview?:THREE.Group;
  private dimensionPreviewHidden=new Set<THREE.Object3D>();
  private dimensionPreviewGeneration=0;
  clearDimensionDefinitionPreview(restoreHighlights=true):void {
    this.dragDisplay=undefined;
    const hadPreview=!!this.dimensionDefinitionPreview;
    this.dimensionPreviewGeneration++;
    if(this.dimensionDefinitionPreview){this.dimensionDefinitionPreview.removeFromParent();this.disposeRenderable(this.dimensionDefinitionPreview);this.dimensionDefinitionPreview=undefined;}
    for(const root of this.dimensionPreviewHidden)root.visible=true;
    this.dimensionPreviewHidden.clear();if(hadPreview&&restoreHighlights)this.refreshInteractionHighlights();this.invalidate();
  }
  async previewDimensionDefinition(featureId:string,operations:SketchOperation[],signal:AbortSignal):Promise<void> {
    this.clearDimensionDefinitionPreview();
    if(!operations.length)return;
    const generation=this.dimensionPreviewGeneration,scope=this.dimensionGestureScope();
    const current=()=>!signal.aborted&&generation===this.dimensionPreviewGeneration&&scope===this.dimensionGestureScope()&&this.sketchModal.visible;
    const result=await this.toolViewportPort().previewSketchOperations!(operations,signal);
    if(!current()||featureId!==this.activeSketchID||!this.sketchPlane)return;
    this.showSketchDefinitionCandidate(featureId,operations,result.entities);
  }
  private showSketchDefinitionCandidate(featureId:string,operations:SketchOperation[],candidateEntities:SketchEntity[],source:"pointer"|"solved"="solved"):void {
    const drag=operations.length===1&&["DRAG_ENTITIES","UPDATE_ENTITY_POINT"].includes(operations[0].type);
    const previous=drag?this.dragDisplay:undefined;
    this.clearDimensionDefinitionPreview(!previous);this.clearPreview();
    if(featureId!==this.activeSketchID||!this.sketchPlane)return;
    const view=this.sketchView(),feature=view?.part?.features.find(feature=>feature.id===featureId);
    if(!feature?.sketch||!view)return;
    let frame:ReturnType<SketchDragDisplay["frame"]>|undefined;
    if(drag){
      const root=previous?.root.parent===this.helpers?previous.root:this.helpers.children.find(o=>{
        const d=o.userData;
        return d.sketchEditOverlay&&d.sketchFeatureID===featureId&&d.documentId===view.document.id&&
          (d.occurrencePath??"")===(this.editContext?.occurrencePath??"");
      });
      if(!root?.visible)return;
      this.dragDisplay=previous?.root===root?previous:new SketchDragDisplay(root,sketchReferenceEntities(feature),feature.sketch.constraints);
      frame=this.dragDisplay.frame(candidateEntities,this.dimensionPreviewHidden,source==="pointer"?operations[0]:undefined);
      candidateEntities=frame.entities;
    }
    const visible=frame?undefined:new Set(this.visibleSketchReferenceEntities().map(entity=>entity.id));
    for(const operation of operations)if(operation.type==='ADD_ENTITY')visible?.add(operation.entity.id);
    const group=new THREE.Group();
    for(const entity of frame?.curves??candidateEntities.filter(entity=>visible?.has(entity.id)&&!entity.suppressed)){
      const points=sampleSketchEntity(entity).map(point=>localToWorld(this.sketchPlane!,point));if(!points.length)continue;
      const primitive=entity.kind==="POINT"?new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),this.materials.sketchPoint(CATIA_VISUAL_THEME.preview)):makeSketchOverlayLine(points,CATIA_VISUAL_THEME.preview,entity.role==="CONSTRUCTION"?SKETCH_ELEMENT_STYLE.constructionWidth:SKETCH_ELEMENT_STYLE.profileWidth,entity.role==="CONSTRUCTION");
      primitive.renderOrder=entity.kind==='POINT'?SKETCH_FEEDBACK_ORDER.point:entity.role==="CONSTRUCTION"?SKETCH_FEEDBACK_ORDER.construction:SKETCH_FEEDBACK_ORDER.geometry;
      updateHighlightLineResolution(primitive,this.paneSurface.clientWidth,this.paneSurface.clientHeight);group.add(primitive);
      if(frame&&entity.kind==="SPLINE")group.add(makeSplineControlFeedback(
        splineEditablePoints(entity).map(p=>[p.x,p.y]),entity.mode??"FIT",point=>localToWorld(this.sketchPlane!,point),
        this.materials,{width:this.paneSurface.clientWidth,height:this.paneSurface.clientHeight},CATIA_VISUAL_THEME.preview));
    }
    const replacements=new Map(operations.flatMap(operation=>operation.type==="UPDATE_CONSTRAINT"?[[operation.constraintId,operation.constraint] as const]:operation.type==="ADD_CONSTRAINT"?[[operation.constraint.id,operation.constraint] as const]:[]));
    const deleted=new Set(operations.flatMap(operation=>operation.type==="DELETE_CONSTRAINT"?[operation.constraintId]:[]));
    const constraints=frame?.constraints??[...feature.sketch.constraints.filter(c=>!replacements.has(c.id)&&!deleted.has(c.id)),...replacements.values()];
    const baseline=this.dragDisplay?.baseline??sketchReferenceEntities(feature);
    const candidateIds=new Set(candidateEntities.map(entity=>entity.id));
    const entities=constraints.length?[...candidateEntities,...baseline.filter(entity=>!candidateIds.has(entity.id))]:candidateEntities;
    for(const original of constraints){
      if(original.suppressed)continue;
      if(!frame&&!isDimensionConstraintKind(original.kind)&&!this.showAllSketchConstraints&&!replacements.has(original.id))continue;
      const measured=isDimensionConstraintKind(original.kind)?measureSketchDimension(original.kind,original.references,entities,original.angleSector):undefined;
      const constraint=isDimensionConstraintKind(original.kind)?{...original,value:measured}:original;
      const placed=sketchConstraintOnMovedGeometry(this.displaySketchConstraint(this.sketchView()!.document.id,featureId,constraint),baseline,entities);
      group.add(makeSketchConstraintRenderable(placed,entities,point=>localToWorld(this.sketchPlane!,point),{width:this.paneSurface.clientWidth,height:this.paneSurface.clientHeight},undefined,true));
    }
    arrangeSketchConstraintBadges(group);
    // Hide only the active occurrence's normal display, never its pick index.
    // Reference replacement still picks the frozen authoritative model.
    if(!frame)this.helpers.traverse(root=>{const selection=root.userData;
      if(root.visible&&selection.featureId===featureId&&(selection.occurrencePath??"")===(this.editContext?.occurrencePath??"")&&(selection.kind==="visual"||selection.kind==="sketch-constraint"||selection.sketchProfileMarker)){
        root.visible=false;this.dimensionPreviewHidden.add(root);
      }
    });
    if(!previous){this.replaceTopologyOverlays("selected",[]);this.replaceTopologyOverlays("preselected",[]);}
    this.dimensionDefinitionPreview=group;this.attachSketchPreview(group);this.invalidate();
  }
  beginSketchReferenceSelection(request:SketchReferenceSelectionRequest):()=>void {
    if(request.featureId!==this.activeSketchID)throw new Error("引用选择不属于当前草图");
    return this.sketchModal.begin(request);
  }
  highlightSketchReference(featureId:string,reference:SketchGeometryRef|undefined,slot?:number):void {
    if(featureId!==this.activeSketchID)return;
    if(reference)this.showReferencePreview(reference,[],slot);else this.clearReferencePreview();
  }
  locateSketchReference(featureId:string,reference:SketchGeometryRef,slot?:number):void {
    if(featureId!==this.activeSketchID||!this.sketchPlane)return;
    const point=this.sketchReferenceAnchor(reference);if(!point)return;
    const anchor=localToWorld(this.sketchPlane,point),offset=this.camera.position.clone().sub(this.navigation.target);
    this.navigation.target.copy(anchor);this.camera.position.copy(anchor).add(offset);this.camera.lookAt(anchor);this.navigation.syncCamera(false);this.showReferencePreview(reference,[],slot);this.invalidate();
  }
  private sketchReferenceAnchor(reference:SketchGeometryRef):Vec2|undefined {
    if(reference.target==="SKETCH_ORIGIN")return [0,0];
    if(reference.target==="SKETCH_X_AXIS")return [1,0];if(reference.target==="SKETCH_Y_AXIS")return [0,1];
    const entity=this.visibleSketchReferenceEntities().find(e=>e.id===reference.entityId);if(!entity)return;
    if(reference.subElement==="CONTROL"&&entity.kind==="SPLINE")return splineReferencePoint(entity,reference.controlPointIndex??0,reference.controlPointId);
    if(["START","END","CENTER","POINT"].includes(reference.subElement))return sketchEntityPoint(entity,reference.subElement as "START"|"END"|"CENTER"|"POINT")??undefined;
    const sample=sampleSketchEntity(entity);return sample[Math.floor(sample.length/2)];
  }
  commitDimensionOperations(featureId:string,operations:SketchOperation[],intent?:SketchCommitIntent):Promise<SketchCommitResult> {
    if(featureId!==this.activeSketchID)return Promise.reject(new Error("草图编辑会话已变化"));
    return this.commitSketchOperations(operations,intent);
  }
  private sketchCommandState?:SketchCommandState;
  private sketchLengthUnit: "mm"|"cm"|"m"|"in"="mm";
  private selectionSource:import("../cad/input/input-types").SelectionInputSource="selection";
  setSketchLengthUnit(unit:"mm"|"cm"|"m"|"in"):void {this.sketchLengthUnit=unit;}
  private sketchCommitPending?:Promise<SketchCommitResult>;
  private sketchReceipt?:SketchCommitReceipt;
  private deferredToolFinish?:{exit?:boolean;toolId:string};
  async retrySketchReceipt():Promise<void> {
    const receipt=this.sketchReceipt;if(!receipt||receipt.status!=="unknown"||!this.callbacks.sketchReceiptCheck)return;
    const scope={owner:this.sketchView()?.document.id,feature:this.activeSketchID,occurrence:this.editContext?.occurrencePath};
    const current=()=>scope.owner===receipt.ownerDocumentId&&scope.owner===this.sketchView()?.document.id&&scope.feature===this.activeSketchID&&scope.occurrence===this.editContext?.occurrencePath;
    receipt.status="committing";this.callbacks.sketchReceiptChanged?.({...receipt});
    let confirmed=false;
    try {
      const updated=await this.callbacks.sketchReceiptCheck(receipt);confirmed=true;
      this.sketchReceipt=undefined;this.callbacks.sketchReceiptChanged?.(undefined);
      if(updated&&current()&&contextResultMatchesActiveView(this.sketchView(),receipt.intent,updated)) {
        this.pendingVisualSnapshot=true;
        const hydrated=await this.visuals.hydrate(updated);
        const contextRoot=updated.contextProduct?await this.visuals.hydrate(updated.contextProduct):undefined;
        if(current()&&contextResultMatchesActiveView(this.sketchView(),receipt.intent,updated)) {
          this.visualGeneration++;
          if(this.editContext&&this.view&&this.view.document.id!==updated.document.id)this.renderReady(contextRoot??this.view,{...this.editContext,view:hydrated});else this.renderReady(hydrated);
          this.pendingVisualSnapshot=false;
        }
      }
      if(current())this.tools.activate("select");
    } catch(error) {
      if(confirmed) {
        this.callbacks.toolPromptChanged("原请求已确认，几何显示加载失败，请重新读取；不会重复提交模型");this.callbacks.operationFailed?.(error);
        if(current())this.tools.activate("select");
      } else if(sketchCommitResultUnknown(error)) {
        receipt.status="unknown";receipt.error=error instanceof Error?error.message:String(error);this.callbacks.sketchReceiptChanged?.({...receipt});
      } else {
        this.sketchReceipt=undefined;this.callbacks.sketchReceiptChanged?.(undefined);this.callbacks.toolPromptChanged(`原请求明确失败：${error instanceof Error?error.message:String(error)}`);this.callbacks.operationFailed?.(error);
        if(current())this.tools.activate("select");
      }
    }
  }

  commandAction(action:SketchCommandAction):void { this.tools.commandAction(action); }
  private setSketchCommandState(state:SketchCommandState|undefined):void {
    if(JSON.stringify(this.sketchCommandState)===JSON.stringify(state))return;
    this.sketchCommandState=state;this.updateSketchParameterVisibility();
    this.callbacks.sketchCommandChanged?.(state);
    if(state) {
      const selections=state.selectedIds.flatMap(id=>{const entity=this.visibleSketchReferenceEntities().find(entity=>entity.id===id);return entity?[this.sketchEntitySelection(entity)]:[];});
      this.selectMany(selections,true,"command");
    }
  }
  private async commitSketchOperations(operations:SketchOperation[],intent?:SketchCommitIntent):Promise<SketchCommitResult> {
    if(this.sketchCommitPending)throw new Error("当前草图操作仍在提交，请等待结果");
    if(this.sketchReceipt?.status==="committing")throw new Error("正在确认原草图请求结果，请等待回执");
    if(this.pendingVisualSnapshot)throw new Error("正在加载已确认草图结果，请等待显示更新");
    if(this.sketchReceipt?.status==="unknown"&&intent?.requestId!==this.sketchReceipt.intent.requestId)throw new Error("先确认上一草图请求结果，避免重复编辑");
    const featureId=this.activeSketchID,owner=this.sketchView()?.document.id,occurrence=this.editContext?.occurrencePath,toolId=this.tools.activeToolID;
    if(!featureId||!owner)throw new Error("草图编辑会话已结束");
    if(!operations.length)throw new Error("操作为空，没有产生有效编辑");
    this.clearSnapPreview();
    const receipt:SketchCommitReceipt={ownerDocumentId:owner,featureId,operations:structuredClone(operations),intent:intent?structuredClone(intent):{requestId:randomUUID(),baseVersionId:this.sketchView()?.document.versionId},status:"committing"};
    receipt.intent.baseVersionId??=this.sketchView()?.document.versionId;
    const acceptedScope=this.sketchView()&&contextScopeForView(this.sketchView()!);
    if(acceptedScope&&!receipt.intent.context){const {documentId:_owner,...frozen}=acceptedScope;receipt.intent.context=frozen;}
    this.sketchReceipt=receipt;this.callbacks.sketchReceiptChanged?.(receipt);
    const pending=Promise.resolve().then(()=>this.callbacks.sketchOperations(featureId,receipt.operations,receipt.intent));
    this.sketchCommitPending=pending;
    let confirmed:SketchCommitResult;
    try {
      const updated=await pending;confirmed=updated;
      if(updated&&this.activeSketchID===featureId&&this.sketchView()?.document.id===owner&&this.editContext?.occurrencePath===occurrence&&contextResultMatchesActiveView(this.sketchView(),receipt.intent,updated)) {
        // The next gesture uses the accepted model only after its visual data is
        // ready. This does not reinterpret a failed request as a successful one.
        this.pendingVisualSnapshot=true;
        const display=await this.visuals.hydrate(updated);
        const contextRoot=updated.contextProduct?await this.visuals.hydrate(updated.contextProduct):undefined;
        if(this.activeSketchID===featureId&&this.sketchView()?.document.id===owner&&this.editContext?.occurrencePath===occurrence&&contextResultMatchesActiveView(this.sketchView(),receipt.intent,updated)) {
          this.visualGeneration++;
          if(this.editContext&&this.view&&this.view.document.id!==owner)this.renderReady(contextRoot??this.view,{...this.editContext,view:display});
          else this.renderReady(display);
          this.pendingVisualSnapshot=false;
        }
      }
      this.sketchReceipt=undefined;this.callbacks.sketchReceiptChanged?.(undefined);
      const finish=this.deferredToolFinish;this.deferredToolFinish=undefined;
      if(finish&&this.tools.activeToolID===finish.toolId){if(finish.exit)this.tools.activate("select");else this.callbacks.toolUseCompleted();}
      return updated;
    } catch(error) {
      if(confirmed){
        this.sketchReceipt=undefined;this.callbacks.sketchReceiptChanged?.(undefined);
        this.callbacks.toolPromptChanged("操作已确认，几何显示加载失败，请重新读取；不会重复提交模型");this.callbacks.operationFailed?.(error);
        const finish=this.deferredToolFinish;this.deferredToolFinish=undefined;if(finish&&this.tools.activeToolID===finish.toolId)this.callbacks.toolUseCompleted();
        return confirmed;
      }
      this.deferredToolFinish=undefined;
      if(sketchCommitResultUnknown(error)){receipt.status="unknown";receipt.error=error instanceof Error?error.message:String(error);this.callbacks.sketchReceiptChanged?.({...receipt});}
      else {this.sketchReceipt=undefined;this.callbacks.sketchReceiptChanged?.(undefined);this.callbacks.toolPromptChanged(`操作失败：${error instanceof Error?error.message:String(error)}`);this.callbacks.operationFailed?.(error);}
      throw error;
    } finally { if(this.sketchCommitPending===pending)this.sketchCommitPending=undefined; }
  }
  private sketchEntitySelection(entity:SketchEntity):SelectionItem {
    const view=this.sketchView()!,feature=view.part?.features.find(feature=>feature.id===this.activeSketchID);
    return {kind:"visual",id:`${this.editContext?.occurrencePath||"root"}:${this.activeSketchID}:${entity.id}`,visualType:entity.kind==="POINT"?"POINT":"CURVE",featureId:this.activeSketchID!,entityId:entity.id,documentId:view.document.id,ownerDocumentId:view.document.id,versionId:view.document.versionId,occurrencePath:this.editContext?.occurrencePath,bodyId:feature?.bodyId,role:entity.role};
  }
  private sketchEntitySelectionAt(x:number,y:number):SelectionItem|null {
    const ref=this.sketchReferenceAt(x,y,"ENTITY");
    const entity=ref&&(ref.target==="ENTITY"||ref.target==="EXTERNAL")&&this.visibleSketchReferenceEntities().find(entity=>entity.id===ref.entityId);
    return entity?this.sketchEntitySelection(entity):null;
  }
  private visibleSketchDeletionEntities():SketchEntity[] {
    const members=this.sketchView()?.sketchDerivedEntities?.[this.activeSketchID??""]??[];
    return [...this.visibleSketchReferenceEntities(),...members.filter(e=>{
      const selection=this.sketchEntitySelection(e),object=this.selectable.get(`visual:${selection.id}`);
      return !!object&&this.objectVisible(object);
    })];
  }
  private visibleSketchReferenceEntities():SketchEntity[] {
    const view=this.sketchView(),feature=view?.part?.features.find(feature=>feature.id===this.activeSketchID);
    if(!view||!feature?.sketch)return [];
    return sketchReferenceEntities(feature).filter(entity=>{
      if(entity.suppressed)return false;
      const address:DisplayAddress={documentId:view.document.id,occurrencePath:this.editContext?.occurrencePath??"",kind:"SKETCH_ENTITY",entityId:entity.id,ownerEntityId:feature.id,bodyId:feature.bodyId};
      const selection=this.sketchEntitySelection(entity),semantic=selectionKey(selection);
      return treeVisibilityOverride(semantic,this.treeVisibilityOverrides)!==false&&treeVisibilityOverride(selection.treeNodeId,this.treeVisibilityOverrides)!==false&&(this.visibilityResolver?.resolve(address,this.editingSketchScope()).effectiveVisible??true);
    });
  }
  captureToolSelections(selections: readonly SelectionItem[]): boolean {
    const result=this.tools.selectionInput(selections);
    if(result===SelectionInputResult.Unhandled)this.selectionSource="selection";
    return result!==SelectionInputResult.Unhandled;
  }

  setActiveTool(toolID: import("../state/workbench-store").WorkbenchToolID): void {
    if(this.motionDisplay)toolID="select";
    const generation=++this.toolActivationGeneration;
    if(this.moveFinalization||this.moveCommitPending||this.moveInteraction.hasUncommittedFinal){
      void this.settleAssemblyInteraction().then(()=>{
        if(!this.disposed&&generation===this.toolActivationGeneration)this.tools.activate(toolID);
      }).catch(error=>{if(!this.disposed&&generation===this.toolActivationGeneration)this.callbacks.operationFailed?.(error);});
      return;
    }
    this.tools.activate(toolID);
  }

  beginExternalReconnect(externalID: string,queue?:string[]): void {
    this.tools.activate("sketch.project");
    this.reconnectQueue=queue?.length?[...queue]:[externalID];
    const port=this.toolViewportPort();
    port.setToolPrompt("请重连 "+port.reconnectProgress?.()?.name+" · 剩余 "+this.reconnectQueue.length+" 项");
  }

  setCatiaRotationSphereVisible(visible: boolean): void {
    this.navigation.setCatiaRotationSphereVisible(visible);
  }

  setNavigationProfile(profile: NavigationProfileID): void {
    this.navigation.setProfile(profile);
  }

  setCaptureSettings(settings: CaptureSettings): void {
    this.captureSettings = settings;
    this.preselect(null, true);
    this.clearSnapPreview();
  }

  fit(): void {
    this.frameContent(true);
  }

  private commandPreviewRequest?:{descriptor:ArtifactDescriptor;operation:FeaturePreviewOperation;sketchFeatureId?:string;splitResult?:ArtifactDescriptor[]};
  private previewVisualGeneration = 0;
  private previewVisuals?: VisualRepository;
  private previewSketchHidden:THREE.Object3D[]=[];
  previewArtifact(descriptor: ArtifactDescriptor, operation: FeaturePreviewOperation = "NEW_BODY", sketchFeatureId?:string,splitResult?:ArtifactDescriptor[]): void {
    this.clearCommandPreview();
    const generation = this.previewVisualGeneration;
    if (!(descriptor.representationKind === "TRANSIENT_PREVIEW"||this.repairComparisonActive&&descriptor.representationKind==='HISTORICAL_COMPARISON') || !this.view) return;
    this.commandPreviewRequest={descriptor,operation,sketchFeatureId,splitResult};
    const view = { ...this.view, artifact: descriptor, artifacts: Object.fromEntries((splitResult??[]).map(a=>[a.geometryKey,a])) };
    this.previewVisuals = this.visuals.previewRepository();
    void this.previewVisuals.hydrate(view).then(display => {
      if (generation !== this.previewVisualGeneration || this.disposed || !display.artifact) return;
      if(sketchFeatureId!==undefined)this.showSketchPatternPreview(display.artifact.visualization,sketchFeatureId);
      else {
        this.showPreviewArtifact(display.artifact,operation,descriptor.previewFeatureId);
        for(const output of splitResult??[]){
          const artifact=display.artifacts?.[output.geometryKey];
          if(artifact)this.showPreviewArtifact({...artifact,bodyId:output.bodyId},this.solidBindings.has(geometryBindingKey(this.editContext?.occurrencePath,output.bodyId,artifact.result))?operation:"NEW_BODY");
        }
      }
    }).catch(error => {
      if (generation !== this.previewVisualGeneration || this.disposed) return;
      this.callbacks.toolPromptChanged(`预览显示加载失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  previewSketch(visualization:VisualizationManifest,featureId:string):void {
    this.clearCommandPreview();
    this.showSketchPatternPreview(visualization, featureId);
  }

  private showSketchPatternPreview(visualization:VisualizationManifest|undefined,featureId:string):void {
    const existing=new Set(this.sketchView()?.part?.features.map(feature=>feature.id)??[]);
    const group=new THREE.Group();
    for(const primitive of visualization?.primitives??[]) {
      if(primitive.entityType==="REFERENCE_POINT")continue;
      if(!(featureId?(primitive.patternId??primitive.featureId)===featureId:!existing.has(primitive.patternId??primitive.featureId))||!["SKETCH_CURVE","SKETCH_POINT"].includes(primitive.semantic))continue;
      const geometry=new THREE.BufferGeometry().setFromPoints(primitive.positions.map(position=>new THREE.Vector3().fromArray(position)));
      const object=primitive.kind==="POINTS"?new THREE.Points(geometry,new THREE.PointsMaterial({color:CATIA_VISUAL_THEME.selected,size:5,depthTest:false})):new THREE.Line(geometry,new THREE.LineBasicMaterial({color:CATIA_VISUAL_THEME.selected,depthTest:false}));
      group.add(object);
    }
    if(this.editContext?.translation)group.position.fromArray(this.editContext.translation);
    if(this.editContext?.rotation)group.quaternion.fromArray(this.editContext.rotation);
    for(const root of [this.helpers,this.content])root.traverse(object=>{
      if(!object.visible)return;
      const data=object.userData;
      if(data.patternId!==featureId&&data.featureId!==featureId&&data.sketchFeatureID!==featureId)return;
      if(this.activeSketchID===featureId&&!data.sketchDerivedMember)return;
      if((data.occurrencePath??"")!==(this.editContext?.occurrencePath??""))return;
      this.previewSketchHidden.push(object);object.visible=false;
    });
    this.scene.add(group);this.commandPreview=group;this.updateCameraClipping();this.invalidate();
  }

  private showPreviewArtifact(artifact: Artifact, operation: FeaturePreviewOperation, featureId?:string): void {
    const binding=this.solidBindings.get(geometryBindingKey(this.editContext?.occurrencePath,artifact.bodyId,artifact.result));
    if(!triangleCount(artifact.mesh)&&!artifact.mesh.edges?.length&&!artifact.mesh.topologyVertices?.length){
      if(binding){(this.previewBodies??=[]).push({group:binding.group,visible:binding.group.visible,restore:hideFeaturePreviewInput(binding.group)});binding.group.visible=false;this.invalidate()}
      return;
    }
    const contributions=featureId?featureContribution(artifact.visualization.featureAssociations,featureId).elements:[];
    const changed=new Set(contributions.filter(e=>e.kind==="FACE"&&e.status==="MAPPED").map(e=>e.localId));
    const group=triangleCount(artifact.mesh)?makeFeaturePreview(makeGeometry(artifact,false),operation,binding?.mesh.geometry,
      {result:artifact.mesh.edges??[],original:binding?.artifact.mesh.edges??[]},
      {ids:artifact.mesh.buffers?.faceIds??artifact.mesh.faceIds,changed}):makeCurvePreview(artifact,operation);
    if (binding) {
      (this.previewBodies??=[]).push({group:binding.group,visible:binding.group.visible,restore:hideFeaturePreviewInput(binding.group)});
      binding.group.visible = binding.group.visible && !!this.featureSelection;
    }
    if (this.editContext?.translation) group.position.fromArray(this.editContext.translation);
    if (this.editContext?.rotation) group.quaternion.fromArray(this.editContext.rotation);
    if(!this.commandPreview){this.commandPreview=new THREE.Group();this.scene.add(this.commandPreview);}
    this.commandPreview.add(group);
    this.host.dataset.featurePreview = operation;
    this.host.dataset.previewFaces=String(changed.size);
    this.updateCameraClipping(); this.invalidate();
  }

  clearCommandPreview(restore = true): void {
    this.commandPreviewRequest=undefined;
    this.previewVisualGeneration++;
    this.previewVisuals?.dispose();
    this.previewVisuals = undefined;
    delete this.host.dataset.featurePreview;
    delete this.host.dataset.previewFaces;
    for(const input of this.previewBodies??[]){input.restore();input.group.visible=input.visible;}
    this.previewBodies=undefined;
    for(const object of this.previewSketchHidden)object.visible=true;
    this.previewSketchHidden=[];
    if (this.commandPreview) {
      this.scene.remove(this.commandPreview); this.disposeRenderable(this.commandPreview);
      this.commandPreview = undefined;
    }
    if (this.assemblyPosePreview) {
      const targets = [];
      for (const [id, pose] of this.assemblyPosePreview) {
        const group = this.instanceGroups.get(id);
        if (!group) continue;
        if (restore) {const accepted=this.mechanismDefinition?.poses?.[id];targets.push({ object: group, target: this.transformPose(accepted?.translation??pose.position, accepted?.rotation??pose.rotation),
          frame: () => this.syncAttachedManipulatorPosition(group) });}
        else this.transforms.stop(group);
      }
      if (restore) this.transforms.applyBatch(targets, this.mechanismDefinition?"immediate":"rollback");
      this.assemblyPosePreview = undefined;
    }
    if(restore&&this.motionDisplay)this.setMotionDisplay(this.motionDisplay);
    this.invalidate();
  }

  clearInsertPatternPreview(): void {
    const preview=this.insertPatternPreview;
    if (!preview) return;
    this.scene.remove(preview);
    preview.traverse((object) => {
      const renderable=object as THREE.Mesh;
      const materials=Array.isArray(renderable.material)?renderable.material:[renderable.material];
      materials.forEach((material) => material?.dispose()); // Geometry and textures belong to the live instance.
    });
    this.insertPatternPreview=undefined;
    this.invalidate();
  }

  previewInsertPattern(input?: InstancePatternPreview): void {
    this.clearInsertPatternPreview();
    if (!input) return;
    let source: THREE.Group | undefined;
    if (input.parentOccurrencePath) {
      const prefix = `${input.parentOccurrencePath}/${input.sourceInstanceId}`;
      const assembly = new THREE.Group();
      this.content.updateMatrixWorld(true);
      for (const root of this.instanceGroups.values()) for (const child of root.children) {
        const path = child.userData.occurrencePath as string | undefined;
        if (path !== prefix && !path?.startsWith(`${prefix}/`)) continue;
        const copy = child.clone(true);
        child.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
        assembly.add(copy);
      }
      if (assembly.children.length > 0) source = assembly;
    } else source = this.instanceGroups.get(input.sourceInstanceId);
    if (!source) return;
    const offsets=instancePatternOffsets(input);
    if (offsets.length===0) return;
    const preview=new THREE.Group();
    preview.name="instance-pattern-preview";
    for (const offset of offsets) {
      const ghost=source.clone(true);
      const displacement = new THREE.Vector3().fromArray(offset);
      if (input.parentRotation) displacement.applyQuaternion(new THREE.Quaternion().fromArray(input.parentRotation));
      ghost.position.add(displacement);
      ghost.traverse((object) => {
        object.userData={};
        const renderable=object as THREE.Mesh;
        if (!renderable.material) return;
        const decorate=(material:THREE.Material) => {
          const copy=material.clone();copy.transparent=true;copy.opacity=.38;copy.depthWrite=false;
          return copy;
        };
        renderable.material=Array.isArray(renderable.material)?renderable.material.map(decorate):decorate(renderable.material);
      });
      preview.add(ghost);
    }
    this.scene.add(preview);
    this.insertPatternPreview=preview;
    this.invalidate();
  }

  previewAssemblyPoses(poses: Array<{instanceId:string;translation:Vec3;rotation:[number,number,number,number]}>, mode:"settle"|"immediate"="settle"): void {
    if (!this.assemblyPosePreview) {
      this.assemblyPosePreview = new Map([...this.instanceGroups].map(([id, group]) =>
        [id, { position: group.position.clone(), rotation: group.quaternion.clone() }]));
    }
    const targets = [];
    for (const pose of poses) {
      const group = this.instanceGroups.get(pose.instanceId);
      if (!group) continue;
      targets.push({ object: group, target: this.transformPose(pose.translation, pose.rotation),
        frame: () => this.syncAttachedManipulatorPosition(group) });
    }
    this.transforms.applyBatch(targets, mode);
    this.showMechanism(this.mechanismDefinition,this.mechanismSelection);
  }

  setStandardView(view: "TOP" | "FRONT" | "RIGHT" | "ISO"): void {
    const destination=this.camera.clone(),target=this.navigation.target.clone();
    standardView(destination,target,view);
    if(this.detailFocused&&this.detailPose)orientInOccurrence(destination,target,this.detailPose);
    this.animateView(view==="ISO"?this.fittedView(destination,target):saveView(destination,target));
  }

  select(selection: Selection, notify = true): void {
    this.selectMany(selection ? [selection] : [], notify);
  }

  requestDimensionEdit(selection: Extract<SelectionItem, { kind: "sketch-constraint" }>, x?: number, y?: number): boolean {
    const sketchView = this.sketchView();
    if (this.motionDisplay || !sketchView) return false;
    if ((selection.ownerDocumentId??selection.documentId)!==sketchView.document.id ||
        (selection.occurrencePath??"")!==(this.editContext?.occurrencePath??"") ||
        selection.versionId&&selection.versionId!==sketchView.document.versionId ||
        this.activeSketchID&&selection.featureId!==this.activeSketchID) {
      this.callbacks.toolPromptChanged("尺寸选择不属于当前文档、草图或 occurrence，请重新选择");return false;
    }
    const feature = sketchView.part?.features.find((candidate) => candidate.id === selection.featureId);
    const constraint = feature?.sketch?.constraints.find((candidate) => candidate.id === selection.constraintId);
    if(!constraint)return false;
    if(constraint.internal||["MIRROR","SAME_SUPPORT"].includes(constraint.kind)){this.callbacks.toolPromptChanged("生成操作的内部关系须通过对应几何编辑显式解除，不能直接改写");return false;}
    this.selectMany([selection]);
    this.callbacks.dimensionEditRequested({ mode: "edit", featureId: selection.featureId, constraintId: constraint.id,
      value: constraint.value, unit: constraint.unit==="deg"?"deg":"mm", x: x ?? this.paneSurface.clientWidth / 2,
      y: y ?? this.paneSurface.clientHeight / 2 });
    return true;
  }

  selectMany(selections: readonly SelectionItem[], notify = true, source:import("../cad/input/input-types").SelectionInputSource="selection"): void {
    if(notify)this.selectionSource=source;
    const projected=selections.map(selection=>this.view?refreshOccurrenceSelection(this.view,selection):selection);
    const unique = [...new Map(projected.map((selection) => [selectionKey(selection), selection])).values()];
    if (sameSelections(this.selected, unique) && !this.preselected) {
      if (notify) this.callbacks.selectionsChanged(unique);
      if(this.activeToolID==="assembly.move"&&(!this.moveManipulator.isAttached()||this.pendingManipulatorAnchor))this.attachMoveManipulator();
      return;
    }
    if(!sameSelections(this.selected,unique)){
      const motion=this.motionPresentation,path=motion?[motion.ownerOccurrence,motion.bodyId].filter(Boolean).join("/"):undefined;
      if(path&&!unique.some(s=>s.occurrencePath===path||s.occurrencePath?.startsWith(`${path}/`)))this.showRemainingMotion();
      // Resource hydration rebinds the same semantic selection after clearing
      // scene objects. Its temporary empty set is not a user selection change.
      if(source!=="result"&&!this.moveFinalization&&!this.moveInteraction.hasUncommittedFinal&&!this.moveCommitPending)this.cancelMovePreviewGesture("操纵选择已变化");
    }
    this.selected = unique;
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.preselected = null;
    this.moveManipulator.detach();
    this.refreshInteractionHighlights();
    if (this.activeToolID === "assembly.move" && unique.length === 1 && unique[0].kind === "instance") {
      this.attachMoveManipulator();
    }
    if (notify) this.callbacks.selectionsChanged(unique);
    this.emitDebugState();
    this.invalidate();
  }

  private attachMoveManipulator(): void {
    if(this.moveFinalization||this.moveInteraction.hasUncommittedFinal||this.moveCommitPending)return;
    if (this.selected.length !== 1 || this.selected[0].kind !== "instance") return;
    const object = this.selectable.get(`instance:${this.selected[0].instanceId ?? this.selected[0].id}`);
    if (!(object instanceof THREE.Group)) return;
    const instanceId = this.selected[0].instanceId ?? this.selected[0].id;
    const storedLocalPivot = this.manipulatorPivots.get(instanceId);
    const picked=this.pendingManipulatorAnchor?.instanceId===instanceId?this.pendingManipulatorAnchor.anchor:undefined;
    this.pendingManipulatorAnchor=undefined;
    const center = picked?.position??(storedLocalPivot ? object.localToWorld(storedLocalPivot.clone())
      : new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()));
    const localPivot = object.worldToLocal(center.clone());
    this.manipulatorPivots.set(instanceId, localPivot.clone());
    const objectRotation=object.getWorldQuaternion(new THREE.Quaternion());
    const orientation=picked?.orientation??objectRotation.clone().multiply(this.manipulatorFrames.get(instanceId)??new THREE.Quaternion());
    this.manipulatorFrames.set(instanceId,objectRotation.clone().invert().multiply(orientation));
    this.moveManipulator.attach(center,orientation);
    this.moveTarget = { group: object, startPosition: object.position.clone(), startQuaternion: object.quaternion.clone(),
      startPivot: center.clone(), localPivot };
    this.desiredMovePose = { translation: object.position.toArray(), rotation: object.quaternion.toArray() };
    this.acceptedMovePose = { translation: object.position.toArray(), rotation: object.quaternion.toArray() };
  }

  private updateManipulatorPivot(anchor:ManipulatorAnchor): void {
    const target = this.moveTarget;
    if (!target) return;
    const position=anchor.position;
    target.startPivot.copy(position);
    target.localPivot.copy(target.group.worldToLocal(position.clone()));
    const instanceId = target.group.userData.id as string | undefined;
    if (instanceId){
      this.manipulatorPivots.set(instanceId, target.localPivot.clone());
      if(anchor.orientation)this.manipulatorFrames.set(instanceId,target.group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(anchor.orientation));
    }
    this.invalidate();
  }

  private snapManipulatorPivot(x: number, y: number): ManipulatorAnchor | undefined {
    if (this.pendingVisualSnapshot) return undefined;
    this.updatePointer(x, y);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const worldPerPixel = worldUnitsPerCssPixel(this.camera, this.moveManipulator.object.getWorldPosition(new THREE.Vector3()),
      viewportMetrics(this.renderer,this.paneSurface));
    this.raycaster.params.Line = { threshold: worldPerPixel * 8 };
    this.raycaster.params.Points = { threshold: worldPerPixel * 11 };
    this.datumAxisPickToleranceWorld = worldPerPixel * 1.75;
    const hit=this.selectionIndex.pickWithIntersection(this.raycaster,selection=>Boolean(assemblyGeometryRef(selection)));
    if(!hit.selection||!hit.intersection){this.snapLock=undefined;return;}
    return this.manipulatorAnchorFromIntersection(hit.intersection,hit.selection);
  }

  private manipulatorAnchorFromIntersection(hit:THREE.Intersection,selection?:SelectionItem):ManipulatorAnchor{
    // Mesh is permitted as approximate pointer grab position, never as the
    // authority for a persistent/exact geometric direction objective.
    const fallback={position:hit.point.clone()};
    if(!selection||!this.view||!this.callbacks.inspectAssemblySupports)return fallback;
    const current=refreshOccurrenceSelection(this.view,selection),reference=assemblyGeometryRef(current);
    if(!reference)return fallback;
    const view=this.view,key=JSON.stringify([view.document.id,view.document.versionId,reference]);
    this.snapInput={key,hit};
    const controlled=this.moveTarget?.group.userData.id??current.instanceId;
    const frame=this.moveManipulator.frameQuaternion();
    const choose=(inspection:SupportInspection):ManipulatorAnchor=>{
      const support=inspection.supports[0],motionId=reference.instancePath?.segments[0]?.instanceId??reference.instanceId;
      const group=this.instanceGroups.get(motionId);
      if(inspection.versionId!==view.document.versionId||support?.status!=="RESOLVED"||!support.descriptor||!group)return fallback;
      group.updateWorldMatrix(true,false);
      const point=this.snapInput?.key===key?this.snapInput.hit.point:hit.point;
      const candidates=exactSnapCandidates(support.descriptor,support.snapHints,group.matrixWorld,point,frame);
      const pixels=(position:THREE.Vector3)=>{
        const a=position.clone().project(this.camera),b=point.clone().project(this.camera),metrics=viewportMetrics(this.renderer,this.paneSurface);
        return Math.hypot((a.x-b.x)*metrics.cssWidth/2,(a.y-b.y)*metrics.cssHeight/2);
      };
      const locked=this.snapLock?.key===key?this.snapLock:undefined;
      if(locked&&pixels(locked.anchor.position)<22)return locked.anchor;
      candidates.sort((a,b)=>pixels(a.position)-pixels(b.position));
      const candidate=candidates.find(c=>c.role!=="surface"&&pixels(c.position)<14)??
        (support.descriptor.Kind==="CIRCLE"?candidates.find(c=>c.role==="center"):undefined)??candidates.find(c=>c.role==="surface");
      const anchor=candidate??{...fallback,orientation:candidates[0]?.orientation};
      this.snapLock={key,anchor};return anchor;
    };
    const cached=this.manipulatorSnapCache.get(key);
    if(cached)return choose(cached);
    this.manipulatorSnapCache.request(key,signal=>this.callbacks.inspectAssemblySupports!(view.document.id,[reference],signal),inspection=>{
      if(this.snapInput?.key!==key||this.activeToolID!=="assembly.move"||this.view?.document.versionId!==view.document.versionId||this.view.document.id!==view.document.id||
        this.moveTarget?.group.userData.id!==controlled||this.moveManipulator.isDragging()&&!this.moveManipulator.isPivotDragging())return;
      const anchor=choose(inspection);
      this.moveManipulator.attach(anchor.position,anchor.orientation??frame);this.updateManipulatorPivot(anchor);
    });
    return fallback;
  }
  setAssemblyMoveDirection(instanceId:string,direction:Vec3,kind:"line"|"plane"):boolean{
    if(this.moveCommitPending||this.moveManipulator.isDragging())return false;
    const group=this.instanceGroups.get(instanceId);if(!group)return false;
    const axis=new THREE.Vector3(...direction);
    if(!Number.isFinite(axis.lengthSq())||axis.lengthSq()<1e-20)return false;
    axis.normalize().applyQuaternion(group.quaternion);
    this.manipulatorFrames.set(instanceId,group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(manipulatorFrame(axis,kind)));
    this.select({kind:"instance",id:instanceId,instanceId},true);
    this.setActiveTool("assembly.move");this.attachMoveManipulator();this.invalidate();return true;
  }
  cancelAssemblyInteraction():void{this.cancelMovePreviewGesture("用户取消操纵");}
  retryAssemblyMoveCommit():void{if(this.moveCommitPending)void this.submitMoveCommit();else if(this.moveInteraction.hasUncommittedFinal)this.finishMovePreviewGesture(true);}

  private updateMoveTarget(): void {
    if (!this.moveTarget || !this.moveManipulator.isAttached() || !this.moveManipulator.isDragging()) return;
    const pivot = this.moveManipulator.candidatePose();
    const transformed=transformAroundWorldPivot(this.moveTarget.startPosition,this.moveTarget.startQuaternion,
      this.moveTarget.startPivot,pivot.position,pivot.rotation);
    const position=transformed.position;
    const rotation=transformed.rotation.toArray();
    this.desiredMovePose={translation:position.toArray(),rotation};
    const components=this.moveManipulator.components(),frame=this.moveFrameRotation;
    if(components&&frame)this.moveInteraction.target({localGrabPoint:this.moveTarget.localPivot.toArray(),targetPose:this.desiredMovePose,frameRotation:frame,...components});
  }

  private beginMovePreviewGesture():void{
    if(this.preselected)this.preselect(null,true);
    this.manipulatorSnapCache?.cancelPending();
    if(this.moveCommitPending)return;
    this.showStaticInterference();
    this.showRemainingMotion();
    const target=this.moveTarget;
    if(target&&this.view){
      const instanceId=target.group.userData.id as string;
      const path=occurrenceSnapshot(this.view,instanceId);
      if(!path||!this.view.product?.instances.some(instance=>instance.id===instanceId)){
        this.cancelMovePreviewGesture("操纵对象已变化，请重新选择组件");this.moveManipulator.detach();return;
      }
      if(this.moveNominalScene)this.cancelMovePreviewGesture("开始新的操纵，先恢复未提交的权威基线");
      this.moveGestureGeneration++;
      this.moveNominalBase={documentId:this.view.document.id,revisionId:this.view.document.versionId};
      this.moveNominalScene=new Map([...this.instanceGroups].map(([id,group])=>[id,snapshotTransform(group)]));
      this.transforms.stop(target.group);
      target.startPosition.copy(target.group.position);
      target.startQuaternion.copy(target.group.quaternion);
      target.startPivot.copy(this.moveManipulator.object.getWorldPosition(new THREE.Vector3()));
      target.localPivot.copy(target.group.worldToLocal(target.startPivot.clone()));
      this.acceptedMovePose={translation:target.startPosition.toArray(),rotation:target.startQuaternion.toArray()};
      this.moveFrameRotation=this.moveManipulator.frameQuaternion().toArray();
      this.moveSessionDocumentId=this.view.document.id;
      this.moveInteraction.begin({baseRevisionId:this.view.document.versionId,mechanismId:this.mechanismDefinition?.id,instanceId,
        occurrencePath:path,localGrabPoint:target.localPivot.toArray(),frameRotation:this.moveFrameRotation});
    }
  }
  private cancelMovePreviewGesture(reason="cancelled"):void{
    this.manipulatorSnapCache?.cancelPending();this.snapInput=undefined;
    if(this.moveInteraction.state==="committing")return; // receipt recovery owns a submitted command
    this.moveGestureGeneration++;
    this.moveInteraction.cancel(reason);
    this.restoreMoveNominalScene();
    if(!this.moveFinalization&&this.activeToolID==="assembly.move"&&!this.moveManipulator.isAttached())this.attachMoveManipulator();
  }
  private restoreMoveNominalScene():void{
    if(this.moveNominalBase&&(this.pendingVisualSnapshot||this.view?.document.id!==this.moveNominalBase.documentId||this.view.document.versionId!==this.moveNominalBase.revisionId)){
      // An external/current Head is authoritative. Never rollback an old
      // session baseline over a newer rendered revision or incoming snapshot.
      this.moveNominalScene=undefined;this.moveNominalBase=undefined;return;
    }
    if(this.moveNominalScene){
      const batch=[...this.moveNominalScene].flatMap(([id,pose])=>{const object=this.instanceGroups.get(id);return object?[{object,target:pose}]:[];});
      this.transforms.applyBatch(batch,"immediate");this.moveNominalScene=undefined;this.moveNominalBase=undefined;
      if(this.moveTarget)this.syncMoveManipulatorToRenderedPose(this.moveTarget);
      if(this.view)this.addAssemblyConstraintMarkers(this.view);
      this.refreshContentBounds();this.invalidate();
    }
  }
  private finishMovePreviewGesture(retry=false):void{
    if(this.moveFinalization||this.moveCommitPending)return;
    const documentId=this.moveSessionDocumentId;
    const generation=this.moveGestureGeneration;
    const operation=(retry?this.moveInteraction.retryFinal():this.moveInteraction.finish()).then(async candidate=>{
      if(generation!==this.moveGestureGeneration)return;
      if(!candidate){
        if(this.moveInteraction.hasUncommittedFinal&&this.moveInteraction.state==="blocked"){
          this.callbacks.assemblyInteractionState?.("blocked","移动尚未保存；请重试确认当前目标或取消。");return;
        }
        // Budget/Failed/invalidated never commit an older frame, and never
        // become the next gesture's nominal baseline.
        const state=this.moveInteraction.state;
        this.moveInteraction.cancel(`${this.moveInteraction.reason??state}；最终目标没有合格候选，已恢复未提交的权威基线`,state);
        this.restoreMoveNominalScene();return;
      }
      if(candidate.unchanged||candidate.sessionOutcome){this.moveInteraction.committed();this.moveNominalScene=undefined;return;}
      this.moveInteraction.committing();
      this.moveCommitPending={documentId,candidate};
      await this.submitMoveCommit();
    });
    this.moveFinalization=operation;
    void operation.finally(()=>{
      if(this.moveFinalization!==operation)return;
      this.moveFinalization=undefined;
      // A committed snapshot can rebuild Groups before the receipt finishes.
      // Reattach to the current selection after the end barrier releases.
      if(!this.disposed&&this.activeToolID==="assembly.move"&&!this.moveManipulator.isAttached())this.attachMoveManipulator();
    });
  }
  private async submitMoveCommit():Promise<void>{
      const pending=this.moveCommitPending;if(!pending||this.moveCommitInFlight)return;
      this.moveCommitInFlight=true;
      try{
        await this.callbacks.instanceMoved(pending.documentId,pending.candidate);
        if(this.moveCommitPending!==pending)return;
        this.moveCommitPending=undefined;
        this.moveInteraction.committed();this.moveNominalScene=undefined;
        const target=this.moveTarget;
        if(target){target.startPosition.copy(target.group.position);target.startQuaternion.copy(target.group.quaternion);
          target.startPivot.copy(target.group.localToWorld(target.localPivot.clone()));
          this.moveManipulator.commitPreviewFrame();this.moveManipulator.setAuthoritativePose(target.startPivot);}
      }catch(error){
        const code=(error as {code?:string})?.code;
        if(!code||["CONNECTION_CLOSED","TIMEOUT","REALTIME_UNAVAILABLE","REALTIME_BUSY","DATABASE_BUSY"].includes(code)){
          // Submission may already have committed. Keep exact request/token for
          // receipt recovery; neither restore nominal nor generate a new MOVE.
          this.callbacks.assemblyInteractionState?.("committing",`提交结果未知；可重试同一请求回执。${String(error)}`);
        }else{
          this.callbacks.operationFailed?.(error);
          this.moveCommitPending=undefined;
          const state=assemblyInteractionFailureState(error);
          this.moveInteraction.cancel(String(error),state);
          this.restoreMoveNominalScene();
        }
      }finally{this.moveCommitInFlight=false;}
  }
  private applyAcceptedMoveFrame(frame:AssemblyInteractionFrame):void{
    const target=this.moveTarget;
    const batch=frame.instancePoses.flatMap(pose=>{const object=this.instanceGroups.get(pose.instanceId);
      return object?[{object,target:this.transformPose(pose.translation,pose.rotation)}]:[];});
    // Authoritative assembly states are atomic snapshots. Independent pose
    // interpolation can leave the hard manifold even if both endpoints satisfy it.
    this.transforms.applyBatch(batch,"immediate");
    if(target){
      const driven=frame.instancePoses.find(p=>p.instanceId===target.group.userData.id);
      if(driven)this.acceptedMovePose={translation:driven.translation,rotation:driven.rotation,previewId:frame.previewId};
      this.syncMoveManipulatorToRenderedPose(target);
    }
    this.content.updateMatrixWorld(true);
    if(this.view)this.addAssemblyConstraintMarkers(this.view);
    this.refreshContentBounds();this.invalidate();
  }

  preselect(selection: Selection, notify = false): void {
    // The move gesture owns visual feedback until its final pose is accepted.
    // This also covers preselection arriving from the tree or other overlays.
    if(this.moveManipulator?.isDragging()||this.moveFinalization||this.moveCommitPending)selection=null;
    if (sameSelection(this.preselected, selection)) return;
    this.preselected = selection;
    this.refreshInteractionHighlights();
    if (notify) this.callbacks.preselectionChanged(selection);
    this.invalidate();
  }

  private refreshSketchAnnotations(): void {
    const sketchView = this.sketchView();
    for (const object of this.sceneObjects?.sketchObjects ?? []) {
      const data = object.userData;
      if (!data.sketchEditOverlay) continue;
      const active = data.sketchFeatureID === this.activeSketchID && data.documentId === sketchView?.document.id
        && data.versionId === sketchView?.document.versionId && data.occurrencePath === (this.editContext?.occurrencePath ?? "");
      if (active && this.dimensionDefinitionPreview) continue;
      showSketchAnnotations(object, active, this.showAllSketchConstraints, this.featureSelection?.selections ?? this.selected,
        this.preselected, this.dimensionPreviewHidden, (annotation, state) => {
          this.applyHighlight(annotation, state);
          this.highlightedRoots.add(annotation);
        });
    }
  }

  private refreshInteractionHighlights(): void {
    if(this.view){const state=measurementInteraction(this.view,this.selected,this.preselected);this.measurementOverlay?.setInteraction(state.selected,state.hovered)}
    if(this.featureSelection?.localSketchId){
      const retained=this.featureSelection.selections.flatMap(s=>s.sketchReference?[s.sketchReference]:[]);
      const hovered=this.preselected?.sketchReference;
      if(hovered??retained[0])this.showReferencePreview(hovered??retained[0],retained,undefined,!!hovered);else this.clearReferenceHover();
    }
    for (const object of this.highlightedRoots) this.applyHighlight(object, "default");
    this.highlightedRoots.clear();
    this.refreshSketchAnnotations();
    const withAssemblyReferences = (selections: readonly SelectionItem[]) => selections.filter(s=>!this.featureSelection?.localSketchId||!s.sketchReference).map(selection=>selection.highlightTarget??selection).flatMap((selection) =>
      selection.kind === "assembly-constraint" ? [selection, ...(this.assemblyConstraintReferences.get(this.assemblyMarkerKey(selection.documentId ?? "",selection.occurrencePath ?? "",selection.constraintId)) ?? [])]
        : selection.kind === 'kinematic-object' ? [selection,...[...this.assemblyConstraintMarkers].filter(([,entry])=>entry.selection.kind==='kinematic-object'&&(entry.selection.id===selection.id||entry.selection.ownerEntityId===selection.id||selection.id===this.mechanismDefinition?.id)).flatMap(([key,entry])=>[entry.selection,...(this.assemblyConstraintReferences.get(key)??[])])]
        : [selection]).map(selection=>selection.highlightTarget??selection);
    for (const object of this.selectionIndex.objectsForMany(this.featureSelection?.contextSelections ?? [])) {
      if (!this.objectVisible(object)) continue;
      this.applyHighlight(object, "context"); this.highlightedRoots.add(object);
    }
    this.replaceTopologyOverlays("selected", withAssemblyReferences(this.featureSelection?.selections ?? this.selected));
    for (const object of this.selectionIndex.objectsForMany(withAssemblyReferences(this.featureSelection?.selections ?? this.selected))) {
      if (!this.objectVisible(object)) continue;
      this.applyHighlight(object, "selected"); this.highlightedRoots.add(object);
    }
    this.replaceTopologyOverlays("preselected", withAssemblyReferences(this.preselected ? [this.preselected] : []));
    if (this.preselected && !(this.featureSelection?.localSketchId&&this.preselected.sketchReference)) {
      for (const object of this.selectionIndex.objectsForMany(withAssemblyReferences([this.preselected]))) {
        if (!this.objectVisible(object)) continue;
        this.applyHighlight(object, "hover"); this.highlightedRoots.add(object);
      }
    }
    this.neutralizeInterferenceSurfaces();
  }

  private clearInteractionState(): void {
    this.clearDimensionDefinitionPreview(false);
	for (const object of this.highlightedRoots) this.applyHighlight(object, "default");
	this.highlightedRoots.clear();
	this.replaceTopologyOverlays("preselected", []);
	this.replaceTopologyOverlays("selected", []);
	this.clearReferencePreview();
	this.selected = [];
	this.preselected = null;
  }

  dispose(): void {
    this.clearSketchInspection();
    this.sceneObjects.dispose();this.analysisObjects.dispose();
    this.snapshots.dispose();
    this.renderer.domElement.removeEventListener("webglcontextlost", this.cancelSnapshots);
    this.curvatureOverlay.dispose();
    this.measurementOverlay?.dispose();
    this.sectionManipulator?.dispose();this.restoreSectionClipping();
    this.sketchIntersections.reset();
    this.captureDocumentView();
    this.showMechanism();
    disposeMotionMarkers(this.motionMarkers);
    this.savedSectionCaps?.clear();
    disposeMotionMarkers(this.staticInterferenceMarkers);
    this.cancelMovePreviewGesture("viewport interaction reset");
    this.clearSketchMarquee();this.clearDimensionDefinitionPreview(false);
    this.visualGeneration++;
    this.clearBooleanRegions();
    this.visuals.dispose();
    this.visualError?.remove();
    this.clearInsertPatternPreview();
    if (this.disposed) return;
    this.disposed = true;
    this.viewTransition.cancel();
    for (const event of ["pointerdown", "wheel", "keydown"])
      this.host.removeEventListener(event, this.interruptViewTransition, true);
    cancelAnimationFrame(this.animationFrame);
    this.resizeObserver.disconnect();
    this.input.dispose();
    this.clearPreview();
    this.clearReferencePreview();
    this.clearSnapPreview();
    this.clearCommandPreview(false);
    this.transforms.stopAll();
    this.moveManipulator.dispose();
    this.sketchManipulator?.dispose();
    this.navigationHUD.dispose();
    this.background.dispose();
    this.groundGrid.dispose();
    this.worldGrid.dispose();
    this.scenePresentation.dispose();
    this.sketchGrid.dispose();
    this.materials.surfaceDepth.dispose();
    this.disposeGroup(this.environment);
    this.disposeGroup(this.lighting);
    this.disposeGroup(this.content);
    this.disposeInteractionGeometry();
    this.clearProfileRegions();
    this.clearBooleanRegions();
    this.disposeGroup(this.helpers);
    this.disposeGroup(this.sketchContext);
    this.scene.environment = null;
    this.studioEnvironment.dispose();
    this.renderer.dispose();
    this.renderer.domElement.removeEventListener("pointerdown",this.routePane,true);
    this.renderer.domElement.removeEventListener("pointermove",this.routePane,true);
    this.renderer.domElement.removeEventListener("pointerup",this.routePane,true);
    this.renderer.domElement.removeEventListener("pointercancel",this.routePane,true);

    this.paneSurface.remove();
    this.renderer.domElement.remove();
  }

  private transformPose(position: Vec3 | THREE.Vector3, rotation: [number, number, number, number] | THREE.Quaternion,
    scale = new THREE.Vector3(1, 1, 1)): TransformPose {
    return {
      position: position instanceof THREE.Vector3 ? position.clone() : new THREE.Vector3().fromArray(position),
      rotation: rotation instanceof THREE.Quaternion ? rotation.clone().normalize()
        : new THREE.Quaternion().fromArray(rotation).normalize(),
      scale: scale.clone(),
    };
  }

  private syncAttachedManipulatorPosition(group: THREE.Group): void {
    const target = this.moveTarget;
    if (!target || target.group !== group || !this.moveManipulator.isAttached() || this.moveManipulator.isDragging()) return;
    this.moveManipulator.setAuthoritativePose(group.localToWorld(target.localPivot.clone()));
  }

  private syncMoveManipulatorToRenderedPose(target: { group: THREE.Group; startPosition: THREE.Vector3;
    startQuaternion: THREE.Quaternion; startPivot: THREE.Vector3; localPivot: THREE.Vector3 }): void {
    if (this.moveTarget !== target || !this.moveManipulator.isAttached()) return;
    const gestureDelta = target.group.quaternion.clone().multiply(target.startQuaternion.clone().invert()).normalize();
    const orientation = gestureDelta.multiply(this.moveManipulator.frameQuaternion()).normalize();
    this.moveManipulator.setPreviewPose(target.group.localToWorld(target.localPivot.clone()), orientation);
  }

  private renderPart(view: DocumentView): void {
    const rootPath = `document:${view.document.id}`;
    this.addReferenceGeometry({appearances:view.objectAppearances,datumPoints:view.part?.datumPoints,datumPlanes:view.datumPlanes??view.part?.datumPlanes??[],axisSystems:view.axisSystems??view.part?.axisSystems??[],datumAxes:view.datumAxes??view.part?.datumAxes??[]},this.helpers,{documentId:view.document.id,versionId:view.document.versionId,geometryKey:view.artifact?.geometryKey??'',occurrencePath:'',treeNodeId:rootPath});
    for (const body of view.part?.bodies ?? []) {
      if (body.consumed) continue;
      const displayKey = body.geometryKey;
      const artifact = displayKey ? view.artifacts?.[displayKey] : undefined;
      if (!artifact) continue;
      const bodyTreeNodeId = `${rootPath}/body:${body.id}`;
      const context: SolidContext = { bodyId:body.id, documentId:view.document.id,versionId:view.document.versionId,
        geometryKey:artifact.geometryKey,occurrencePath:"",treeNodeId:bodyTreeNodeId,displayStageFeatureId:artifact.displayStageFeatureId };
      this.addVisualPrimitives(view.sketchVisualization??artifact.visualization, this.helpers, context, true,
        new Set((view.part?.features??[]).filter(feature=>feature.type==="SKETCH_PATTERN"&&feature.bodyId===body.id&&!feature.suppressed).map(feature=>feature.id)));
      if (triangleCount(artifact.mesh)) {
        const solid=this.makeSolid(artifact,CATIA_VISUAL_THEME.surface,context,view.bodyAppearances?.[body.id]);
        this.content.add(solid);
      }
    }
    for(const feature of view.part?.features??[]){
      if(!feature.result||feature.suppressed||feature.evaluationStatus==='FAILED'||feature.evaluationStatus==='BLOCKED')continue;
      const artifact=view.artifacts?.[feature.result.geometryKey];if(!artifact)continue;
      const nodeID=`${rootPath}/geometrical-set:${feature.geometricalSetId}/feature:${feature.id}`;
      const context:SolidContext={documentId:view.document.id,versionId:view.document.versionId,geometryKey:artifact.geometryKey,occurrencePath:'',treeNodeId:nodeID,result:{featureId:feature.id,resultId:feature.result.id},displayStageFeatureId:feature.id};
      const object=this.makeSolid(artifact,CATIA_VISUAL_THEME.surface,context,view.resultAppearances?.[feature.id]);object.visible=feature.visible!==false;
      const seen=new Set<string>();let setId=feature.geometricalSetId;
      while(setId&&!seen.has(setId)){seen.add(setId);const set=view.part?.geometricalSets?.find(s=>s.id===setId);if(!set)break;if(set.visible===false)object.visible=false;setId=set.parentId;}
      this.content.add(object);
    }
    const consumedSketches = new Set((view.part?.features ?? []).flatMap((feature) => feature.profile ? [feature.profile] : []));
    for (const feature of view.part?.features ?? []) {
      if (feature.sketch) {
        this.addSketch(feature, false, view, undefined, undefined, undefined, !consumedSketches.has(feature.id));
      }
    }
	this.helpers.userData.partPatternSignature=this.partPatternSignature(view);
  }

  private renderProduct(view: DocumentView): void {
    const rootName = view.document.name;
    for (const instance of view.product?.instances ?? []) {
      const group = new THREE.Group();
      group.position.fromArray(instance.translation);
      const instanceRotation = new THREE.Quaternion().fromArray(instance.rotation ?? [0, 0, 0, 1]);
      group.quaternion.copy(instanceRotation);
      const instanceSelection = {
        kind: "instance" as const, id: instance.id,
        treeNodeId: `document:${view.document.id}/instance:${instance.id}`, documentId: instance.documentId,
        versionId: instance.versionId, occurrencePath: instance.id, instanceId: instance.id,
        instancePath: view.resolvedInstances?.find((resolved) => resolved.occurrencePath === instance.id)?.instancePath ??
          view.structureTree?.children?.find((node) => node.kind === "INSTANCE" && node.entityId === instance.id)?.instancePath,
        contextVariantKey: view.contextVariants?.find((variant) => variant.owningInstancePath.canonical === instance.id)?.variantKey,
      };
      group.userData = instanceSelection;
      this.content.add(group);
      this.instanceGroups.set(instance.id, group);
      this.selectable.set(`instance:${instance.id}`, group);
      this.selectionIndex.register(instanceSelection, group);
      const prefix = `${rootName}/${instance.id}`;
      const referencedOccurrences = new Set<string>();
      for (const resolved of view.resolvedInstances ?? []) {
        if (!resolved.id.startsWith(prefix)) continue;
        const artifact = view.artifacts?.[resolved.geometryKey || ""];
        if (!artifact) continue;
        const resolvedGroup = new THREE.Group();
        resolvedGroup.userData = { occurrencePath: resolved.occurrencePath };
        resolvedGroup.position.fromArray(resolved.translation).sub(new THREE.Vector3().fromArray(instance.translation))
          .applyQuaternion(instanceRotation.clone().invert());
        const resolvedRotation = new THREE.Quaternion().fromArray(resolved.rotation ?? [0, 0, 0, 1]);
        resolvedGroup.quaternion.copy(instanceRotation.clone().invert().multiply(resolvedRotation));
        if (triangleCount(artifact.mesh) > 0) {
          const context: SolidContext = {
            bodyId:resolved.bodyId, documentId: resolved.documentId, versionId: resolved.instancePath.segments.at(-1)?.resolvedVersionId, geometryKey: artifact.geometryKey,
            contextVariantKey: view.contextVariants?.find((variant) => variant.owningInstancePath.canonical === resolved.occurrencePath)?.variantKey,
            instancePath: resolved.instancePath, occurrencePath: resolved.occurrencePath, treeNodeId: resolved.bodyTreeNodeId, instanceId: instance.id
          };
          const solid = this.makeSolid(artifact, CATIA_VISUAL_THEME.productSurface, context,resolved.appearance);
          resolvedGroup.add(solid);
        }
        const visualContext = {
          bodyId:resolved.bodyId, documentId: resolved.documentId, versionId: resolved.instancePath.segments.at(-1)?.resolvedVersionId,
          contextVariantKey: view.contextVariants?.find((variant) => variant.owningInstancePath.canonical === resolved.occurrencePath)?.variantKey,
          geometryKey: artifact.geometryKey, occurrencePath: resolved.occurrencePath,
          instancePath: resolved.instancePath, treeNodeId: resolved.bodyTreeNodeId, instanceId: instance.id,
        };
        if (resolved.geometryKey && !referencedOccurrences.has(resolved.occurrencePath)) {
          const prefix=this.editContext?.historicalBoundary&&this.editContext.occurrencePath===resolved.occurrencePath?this.editContext.view.part:undefined;
          this.addReferenceGeometry(prefix?{datumPoints:prefix.datumPoints,datumPlanes:prefix.datumPlanes,datumAxes:prefix.datumAxes??[],axisSystems:prefix.axisSystems}:(view.referenceDisplayScopes?.find(scope=>scope.instancePath.canonical===resolved.occurrencePath)?.referenceGeometry??artifact.visualization.referenceGeometry), resolvedGroup, visualContext); referencedOccurrences.add(resolved.occurrencePath);
        }
        const sketchDisplay=view.referenceDisplayScopes?.find(scope=>scope.instancePath.canonical===resolved.occurrencePath)?.sketchVisualization;
		resolvedGroup.userData.sketchBodyId=resolved.bodyId;
		resolvedGroup.userData.sketchDisplaySignature=JSON.stringify([sketchDisplay?.primitives,resolved.ownedSketchIds]);
        if (resolved.geometryKey) this.addVisualPrimitives(sketchDisplay??artifact.visualization, resolvedGroup, visualContext, true,
          new Set(resolved.ownedSketchIds ?? []));
        if (resolvedGroup.children.length > 0) group.add(resolvedGroup);
      }
      for(const scope of view.referenceDisplayScopes??[]){
        const occurrence=scope.instancePath.canonical;if(scope.instancePath.segments[0]?.instanceId!==instance.id)continue;
        const referenceGroup=new THREE.Group();referenceGroup.userData={occurrencePath:occurrence};referenceGroup.position.fromArray(scope.translation).sub(new THREE.Vector3().fromArray(instance.translation)).applyQuaternion(instanceRotation.clone().invert());referenceGroup.quaternion.copy(instanceRotation.clone().invert().multiply(new THREE.Quaternion().fromArray(scope.rotation)));
        for(const result of scope.results??[]){
          const artifact=view.artifacts?.[result.geometryKey];if(!artifact)continue;
          const context:SolidContext={documentId:scope.documentId,versionId:scope.versionId,geometryKey:result.geometryKey,treeNodeId:'',occurrencePath:occurrence,instancePath:scope.instancePath,instanceId:instance.id,result:{featureId:result.featureId,resultId:result.resultId},displayStageFeatureId:result.featureId};
          const object=this.makeSolid(artifact,CATIA_VISUAL_THEME.productSurface,context,result.appearance);object.visible=result.visible;referenceGroup.add(object);
        }
        const prefix=this.editContext?.historicalBoundary&&this.editContext.occurrencePath===occurrence?this.editContext.view.part:undefined;
        if(!referencedOccurrences.has(occurrence))this.addReferenceGeometry(prefix?{datumPoints:prefix.datumPoints,datumPlanes:prefix.datumPlanes,datumAxes:prefix.datumAxes??[],axisSystems:prefix.axisSystems}:scope.referenceGeometry,referenceGroup,{documentId:scope.documentId,versionId:scope.versionId,geometryKey:'',treeNodeId:'',occurrencePath:occurrence,instancePath:scope.instancePath,instanceId:instance.id});
        group.add(referenceGroup);referencedOccurrences.add(occurrence);
      }
      // Publications also expose layout Parts with no solid artifact. Display
      // their accepted exact sketch snapshots, retaining original entity IDs.
      const published=this.addPublishedLayout(view,instance.id,group);
      if (group.children.length === 0 && !published && !(this.editContext?.historicalBoundary&&this.editContext.occurrencePath===instance.id)) {
        const placeholder = new THREE.Mesh(
          new THREE.BoxGeometry(20, 20, 20),
          this.materials.surface(CATIA_VISUAL_THEME.placeholder),
        );
        placeholder.userData = { kind: "instance", id: instance.id };
        markNavigationPickable(placeholder);
        group.add(placeholder);
      }
    }
    this.addAssemblyConstraintMarkers(view);
  }

  private addPublishedLayout(view:DocumentView,instanceId:string,group:THREE.Group):boolean {
    if(this.editContext?.historicalBoundary&&this.editContext.occurrencePath===instanceId)return false;
    const instance=view.product?.instances.find(v=>v.id===instanceId);
    if(!instance)return false;
    const nodes:import('../types').DocumentStructureNode[]=[];
    const visit=(node:import('../types').DocumentStructureNode)=>{if(node.instancePath?.canonical===instanceId&&node.publication)nodes.push(node);for(const child of node.children??[])visit(child)};
    if(view.structureTree)visit(view.structureTree);
    const sketches=new Map<string,{source:NonNullable<import('../types').Publication['resolution']['nativeSketch']>;entities:import('../types').SketchEntity[];node:import('../types').DocumentStructureNode}>();
    let displayed=false;
    for(const node of nodes){const p=node.publication!,r=p.resolution;if(r.status!=='CONNECTED')continue;
      const n=r.nativeSketch;
      if(n){displayed=true;if(this.editContext?.occurrencePath===instanceId)continue;
        let entry=sketches.get(n.sketchId);if(!entry){entry={source:n,entities:[],node};sketches.set(n.sketchId,entry)}
        if(!entry.entities.some(e=>e.id===n.entityId))entry.entities.push({...n.geometry,id:n.entityId,kind:n.geometry.kind as import('../types').SketchEntity['kind'],role:'CONSTRUCTION'});
      } else if(p.target.kind==='DATUM'&&p.target.datumId&&(p.type==='PLANE'||p.type==='AXIS')){
        const context:SolidContext={documentId:node.sourceDocumentId??node.documentId??node.instancePath?.segments.at(-1)?.referencedDocumentId??view.document.id,versionId:r.resolvedVersionId,geometryKey:'',occurrencePath:instanceId,instancePath:node.instancePath,instanceId,treeNodeId:node.id};
        const base={id:p.target.datumId,name:p.name,origin:r.origin??[0,0,0] as Vec3};
        const refs:ReferenceGeometry={datumPlanes:p.type==='PLANE'?[{...base,plane:'CUSTOM',normal:r.zDirection??[0,0,1],uDirection:r.xDirection??[1,0,0],size:200}]:[],datumAxes:p.type==='AXIS'?[{...base,direction:r.zDirection??[0,0,1]}]:[],axisSystems:[]};
        if(!view.resolvedInstances?.some(r=>r.occurrencePath===instanceId&&r.geometryKey))this.addReferenceGeometry(refs,group,context);
        displayed=true;
      }
    }
    for(const [id,{source:n,entities,node}] of sketches){
      const plane:DatumPlane={id:`publication-frame:${id}`,name:node.name,plane:'CUSTOM',origin:n.origin,normal:n.normal,uDirection:n.xDirection,size:200};
      const descriptor={...view,document:{...view.document,id:node.sourceDocumentId??node.documentId??node.instancePath?.segments.at(-1)?.referencedDocumentId??view.document.id,versionId:node.instancePath?.segments.at(-1)?.resolvedVersionId??view.document.versionId},datumPlanes:[plane]};
      const feature:Feature={id,type:'SKETCH',sketch:{schemaVersion:2,entities,constraints:[],solve:{status:'REFERENCE',degreesOfFreedom:0},support:{type:'DATUM_PLANE',plane:'CUSTOM',datumPlaneId:plane.id}}};
      this.addSketch(feature,false,descriptor,{documentId:descriptor.document.id,versionId:descriptor.document.versionId,geometryKey:'',occurrencePath:instanceId,instancePath:node.instancePath,instanceId,treeNodeId:node.id},instance.translation,instance.rotation,true);
    }
    return displayed;
  }

  private addAssemblyConstraintMarkers(view: DocumentView): void {
    // A separate projection from geometry: never hydrate GLB or rebuild bodies.
    this.assemblyConstraintDisplayDirty = false;
    this.assemblyConstraintMarkers ??= new Map();
    const live=new Set<string>();
    let scopes:Array<{view:DocumentDescriptor;occurrence:string;treeNodeId:string;instancePath?:import("../types").InstancePath}>=[{view,occurrence:"",treeNodeId:`document:${view.document.id}`},...(view.constraintDisplayScopes??[]).map(scope=>({
      view:{document:{...view.document,id:scope.documentId,versionId:scope.versionId},product:{instances:[],constraints:scope.constraints}},
      occurrence:scope.instancePath.canonical,treeNodeId:scope.treeNodeId,instancePath:scope.instancePath}))];
    // Only the explicitly editable occurrence follows its authoritative draft
    // document. Other occurrences keep their accepted immutable projections.
    const editing=this.editContext;
    if(editing?.liveDefinitionProjection && editing.view.document.type==="PRODUCT") {
      const scope=scopes.find(scope=>scope.occurrence===editing.occurrencePath && scope.view.document.id===editing.view.document.id);
      if(scope)scope.view=editing.view;
    }
    if(this.analysisMechanism&&!this.matchesAnalysisPoses(this.analysisMechanism.poses??{})){this.analysisMechanism=undefined;this.showRemainingMotion();}
    const markerMechanism=this.analysisMechanism??this.mechanismDefinition;
    if(markerMechanism)scopes=[{view:{...view,product:{...view.product!,constraints:mechanismConstraints(this.analysisJointId?{...markerMechanism,joints:markerMechanism.joints.filter(j=>j.id===this.analysisJointId)}:markerMechanism)}},occurrence:"",treeNodeId:`document:${view.document.id}`}];
    for(const scope of scopes)this.reconcileAssemblyConstraintMarkers(scope.view,scope.occurrence,live,scope.treeNodeId,scope.instancePath);
    for(const [key,entry] of this.assemblyConstraintMarkers)if(!live.has(key))this.removeAssemblyConstraintMarker(key,entry);
    this.refreshInteractionHighlights();
  }

  private refreshAssemblyConstraintDisplay(): void {
    if (!this.assemblyConstraintDisplayDirty) return;
    this.assemblyConstraintDisplayDirty = false;
    if (!this.view) return;
    // Transform batches share one display frame. Resolve anchors after every
    // participant has moved, including the final reconciliation frame.
    this.content.updateMatrixWorld(true);
    this.addAssemblyConstraintMarkers(this.view);
    this.refreshSceneGround();
  }

  private assemblyMarkerKey(documentId:string,occurrence:string,constraintId:string) {
    return JSON.stringify([documentId,occurrence,constraintId]);
  }

  private removeAssemblyConstraintMarker(key:string,entry:{group:THREE.Group;selection:SelectionItem},deleted=true) {
    this.selectionIndex.unregister(entry.selection,entry.group);
    entry.group.removeFromParent();this.disposeRenderable(entry.group);
    this.assemblyConstraintMarkers.delete(key);this.assemblyConstraintReferences.delete(key);
    const matches=(s:Selection)=>s?.kind==="assembly-constraint" && this.assemblyMarkerKey(s.documentId??"",s.occurrencePath??"",s.constraintId)===key;
    if(deleted){const priorCount=this.selected.length;this.selected=this.selected.filter(s=>!matches(s));
      if(this.selected.length!==priorCount)this.callbacks?.selectionsChanged(this.selected);
      if(matches(this.preselected)){this.preselected=null;this.callbacks?.preselectionChanged(null);}}
  }

  private reconcileAssemblyConstraintMarkers(view: DocumentDescriptor,occurrence:string,live:Set<string>,treePath:string,instancePath?:import("../types").InstancePath): void {
    const glyphs: Record<import("../types").AssemblyConstraint["kind"], number> = {
      FIX: 2, RIGID: 7, FIX_TOGETHER:7, CONTACT:6, COINCIDENT: 0, CONCENTRIC: 13, ANGLE: 12, DISTANCE: 8,
    };
    const statusColors: Record<import("../types").AssemblyConstraint["evaluationStatus"], number> = {
      VERIFIED: CATIA_VISUAL_THEME.constraint, NOT_UPDATED: CATIA_VISUAL_THEME.selected, IMPOSSIBLE: CATIA_VISUAL_THEME.sketchRedundant, BROKEN: CATIA_VISUAL_THEME.sketchInvalid,
    };
    for (const constraint of view.product?.constraints ?? []) {
      const key=this.assemblyMarkerKey(view.document.id,occurrence,constraint.id);live.add(key);
      const references = assemblyConstraintReferences(constraint, view.product?.constraints ?? []);
      const located = references.map((reference) => {
        const exact = this.resolveAssemblyConstraintReference(reference,occurrence);
        if (exact) return { reference, ...exact, exact: true };
        const instance = this.instanceGroups.get(occurrence.split("/")[0] || reference.instanceId);
        if (!instance) return undefined;
        const selection: SelectionItem = { kind: "instance", id: reference.instanceId, instanceId: reference.instanceId,
          occurrencePath: reference.instanceId, visualKey: `occurrence:${reference.instanceId}` };
        return { reference, selection, object: instance, anchor: new THREE.Box3().setFromObject(instance).getCenter(new THREE.Vector3()), exact: false };
      }).filter((value): value is NonNullable<typeof value> => Boolean(value));
      if (!located.length) {const old=this.assemblyConstraintMarkers.get(key);if(old)this.removeAssemblyConstraintMarker(key,old);continue;}
      const signature=JSON.stringify([constraint,located.map(l=>[l.anchor.toArray(),selectionKey(l.selection),
        l.selection.highlightTarget ? selectionKey(l.selection.highlightTarget) : undefined,l.object.uuid,l.exact])]);
      const prior=this.assemblyConstraintMarkers.get(key);
      if(prior?.signature===signature)continue;
      if(prior)this.removeAssemblyConstraintMarker(key,prior,false);
      const markerPosition = located.reduce((sum, value) => sum.add(value.anchor), new THREE.Vector3())
        .multiplyScalar(1 / located.length);
      const span = located.length > 1 ? located[0].anchor.distanceTo(located[1].anchor) : 0;
      markerPosition.z += Math.max(4, span * 0.08);
      let treeNodeId = `${treePath ?? `document:${view.document.id}`}/assembly-constraints/constraint:${constraint.id}`;
      const mechanism=this.analysisMechanism??this.mechanismDefinition;
      let selection:SelectionItem;
      if(mechanism){
        const find=(node:DocumentStructureNode):DocumentStructureNode|undefined=>(node.kind==='JOINT_EXPANSION'&&node.mechanismId===mechanism.id&&node.entityId===constraint.id)?node:node.children?.map(find).find(Boolean);
        treeNodeId=view.structureTree?find(view.structureTree)?.id??treeNodeId:treeNodeId;
        const owner=mechanism.joints.find(j=>j.constraints?.some(c=>c.id===constraint.id));
        selection={kind:'kinematic-object',id:constraint.id,mechanismId:mechanism.id,ownerEntityId:owner?.id,role:constraint.relationRole??(constraint.kind==='FIX'?'ground':'axis'),documentId:view.document.id,versionId:view.document.versionId,treeNodeId};
      }else selection = { kind: "assembly-constraint", id: constraint.id, constraintId: constraint.id,
        constraintType: constraint.kind, documentId: view.document.id, occurrencePath:occurrence, instancePath, rootDocumentId:occurrence ? this.view?.document.id : undefined, treeNodeId };
      const group = new THREE.Group(); group.position.copy(markerPosition); group.userData = selection;
      const address = this.semanticVisibilityAddress(selection);
      group.visible = !address || this.visibilityResolver?.resolve(address, this.editingSketchScope()).effectiveVisible !== false;
      const pointGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]);
      const glyph = new THREE.Points(pointGeometry, this.materials.constraintGlyph(
        assemblyConstraintGlyph(constraint.evaluationStatus, glyphs[constraint.kind]), constraint.suppressed ? 0x808080 : statusColors[constraint.evaluationStatus], 22));
      glyph.renderOrder = 92;
      group.add(glyph);
      if (located.some((value) => !value.anchor.equals(markerPosition))) {
        const leaders = makeOcclusionVisibleSegments(located.map((value) => [value.anchor.clone().sub(markerPosition), new THREE.Vector3()]),
          constraint.suppressed ? 0x808080 : statusColors[constraint.evaluationStatus], 1.75);
        leaders.renderOrder = 90; group.add(leaders);
      }
      this.helpers.add(group);
      this.selectionIndex.register(selection, group);
      this.selectionIndex.registerPick(glyph, () => selection, 90);
      this.assemblyConstraintMarkers.set(key,{signature,group,selection});
      this.assemblyConstraintReferences.set(key, located.flatMap(({reference,selection}) => {
        const result=reference.resolution?.result;
        if (!result?.support || result.status!=="RESOLVED" || !result.candidates?.length ||
            (selection.kind!=="edge" && selection.kind!=="face")) return [selection];
        return result.candidates.map(member=>({...selection,topologyId:member.localId,
          id:`${selection.occurrencePath}:${member.geometryKey}:${selection.kind}:${member.localId}`}));
      }));
      for (const value of located) {
        // Topology references are highlighted by exact face/edge/vertex overlays. Associating
        // their owning mesh group would incorrectly highlight the complete occurrence.
        if (!value.exact || !['FACE', 'EDGE', 'VERTEX'].includes(value.reference.kind))
          this.selectionIndex.associate(selection, value.object);
        this.selectionIndex.associate(value.selection, group);
        if (value.selection.highlightTarget) this.selectionIndex.associate(value.selection.highlightTarget, group);
      }
    }
  }

  measureAssemblyConstraint(kind: AssemblyConstraintToolKind, references: AssemblyGeometryRef[]): number {
    if (references.length < 2) return 0;
    const resolved = references.slice(0, 2).map((reference) => this.resolveAssemblyConstraintReference(reference));
    if (!resolved[0] || !resolved[1]) return 0;
    const direction = (reference: AssemblyGeometryRef, value: NonNullable<typeof resolved[number]>): THREE.Vector3 | undefined => {
      if (reference.kind === 'PLANE') {
        const datum = (value.selection as Extract<SelectionItem, { kind: 'plane' }>).datumPlane;
        return datum ? new THREE.Vector3().fromArray(datum.normal).transformDirection(value.object.matrixWorld) : undefined;
      }
      if (reference.kind === 'FACE') {
        const binding = [...this.solidBindings.values()].find((candidate) => candidate.context.instanceId === reference.instanceId &&
      (!reference.instancePath || candidate.context.occurrencePath === reference.instancePath.canonical) &&
          candidate.artifact.geometryKey === reference.geometryKey);
        if (!binding || !reference.topologyId) return undefined;
        const normal = new THREE.Vector3(); let count = 0;
        const topology=meshTopologyIndex(binding.artifact.mesh),positions=topology.buffers.positions;
        topology.forEachFaceTriangle(reference.topologyId,(ia,ib,ic) => {
          const a = new THREE.Vector3().fromArray(positions,ia*3);
          const b = new THREE.Vector3().fromArray(positions,ib*3);
          const c = new THREE.Vector3().fromArray(positions,ic*3);
          normal.add(b.sub(a).cross(c.sub(a))); count++;
        });
        return count && normal.lengthSq() > 0 ? normal.transformDirection(binding.mesh.matrixWorld) : undefined;
      }
      if (reference.kind === 'AXIS' || reference.kind === 'EDGE' || reference.kind === 'CYLINDER') {
        if (reference.kind === 'EDGE') {
          const binding = [...this.solidBindings.values()].find((candidate) => candidate.context.instanceId === reference.instanceId &&
      (!reference.instancePath || candidate.context.occurrencePath === reference.instancePath.canonical) &&
            candidate.artifact.geometryKey === reference.geometryKey);
          const edge = binding?.artifact.mesh.edges?.find((candidate) => candidate.localId === reference.topologyId);
          if (binding && edge && edge.points.length >= 2) {
            return new THREE.Vector3().fromArray(edge.points[edge.points.length - 1])
              .sub(new THREE.Vector3().fromArray(edge.points[0])).transformDirection(binding.mesh.matrixWorld);
          }
        }
        const geometry = (value.object as THREE.Line).geometry as THREE.BufferGeometry | undefined;
        const positions = geometry?.getAttribute('position');
        if (positions && positions.count >= 2) {
          const first = new THREE.Vector3().fromBufferAttribute(positions, 0);
          const second = new THREE.Vector3().fromBufferAttribute(positions, positions.count - 1);
          return second.sub(first).transformDirection(value.object.matrixWorld);
        }
      }
      return undefined;
    };
    const firstDirection = direction(references[0], resolved[0]);
    const secondDirection = direction(references[1], resolved[1]);
    if (kind === 'angle') {
      if (!firstDirection || !secondDirection) return 0;
      return Math.atan2(firstDirection.clone().cross(secondDirection).length(),
        THREE.MathUtils.clamp(firstDirection.dot(secondDirection), -1, 1)) * 180 / Math.PI;
    }
    if (kind !== 'distance') return 0;
    const firstPlane = references[0].kind === 'PLANE' || references[0].kind === 'FACE';
    const secondPlane = references[1].kind === 'PLANE' || references[1].kind === 'FACE';
    if (firstPlane && secondPlane) {
      if (!firstDirection || !secondDirection || Math.abs(firstDirection.dot(secondDirection)) < 1 - 1e-6) return 0;
      return Math.abs(resolved[0].anchor.clone().sub(resolved[1].anchor).dot(secondDirection));
    }
    if (firstPlane && firstDirection)
      return Math.abs(resolved[1].anchor.clone().sub(resolved[0].anchor).dot(firstDirection));
    if (secondPlane && secondDirection)
      return Math.abs(resolved[0].anchor.clone().sub(resolved[1].anchor).dot(secondDirection));
    const firstAxis = references[0].kind === 'AXIS' || references[0].kind === 'EDGE' || references[0].kind === 'CYLINDER';
    const secondAxis = references[1].kind === 'AXIS' || references[1].kind === 'EDGE' || references[1].kind === 'CYLINDER';
    if (firstAxis && secondAxis && firstDirection && secondDirection) {
      const cross = firstDirection.clone().cross(secondDirection);
      const delta = resolved[0].anchor.clone().sub(resolved[1].anchor);
      return cross.lengthSq() < 1e-12 ? delta.cross(secondDirection).length() : Math.abs(delta.dot(cross.normalize()));
    }
    if (firstAxis && firstDirection) return resolved[1].anchor.clone().sub(resolved[0].anchor).cross(firstDirection).length();
    if (secondAxis && secondDirection) return resolved[0].anchor.clone().sub(resolved[1].anchor).cross(secondDirection).length();
    return resolved[0].anchor.distanceTo(resolved[1].anchor);
  }

  focusSelections(items:readonly SelectionItem[]):boolean {
    this.replaceTopologyOverlays('selected',items);
    const objects=this.selectedOverlays.length?this.selectedOverlays:this.selectionIndex.objectsForMany(items);
    const box=new THREE.Box3();for(const object of objects)box.expandByObject(object);
    if(box.isEmpty())return false;
    const anchor=box.getCenter(new THREE.Vector3()),offset=this.camera.position.clone().sub(this.navigation.target);
    this.viewTransition.cancel();this.navigation.target.copy(anchor);this.camera.position.copy(anchor).add(offset);this.navigation.syncCamera();this.invalidate();return true;
  }

  focusAssemblyReference(reference: AssemblyGeometryRef,ownerOccurrence=""): boolean {
    const resolved = this.resolveAssemblyConstraintReference(reference,ownerOccurrence);
    const instance = this.instanceGroups.get(reference.instanceId);
    const anchor = resolved?.anchor ?? (instance ? new THREE.Box3().setFromObject(instance).getCenter(new THREE.Vector3()) : undefined);
    if (!anchor) return false;
    this.viewTransition.cancel();
    const offset = this.camera.position.clone().sub(this.navigation.target);
    this.navigation.target.copy(anchor);
    this.camera.position.copy(anchor).add(offset);
    this.navigation.syncCamera();
    this.invalidate();
    return true;
  }

  assemblyAngleReferenceDirection(references: AssemblyGeometryRef[]): Vec3 | undefined {
    if (references.length < 2) return undefined;
    const resolved = references.slice(0, 2).map((reference) => this.resolveAssemblyConstraintReference(reference));
    if (!resolved[0] || !resolved[1]) return undefined;
    const planeNormal = (reference: AssemblyGeometryRef, value: NonNullable<typeof resolved[number]>): THREE.Vector3 | undefined => {
      if (reference.kind === "PLANE") {
        const datum = (value.selection as Extract<SelectionItem, {kind:"plane"}>).datumPlane;
        return datum ? new THREE.Vector3().fromArray(datum.normal).transformDirection(value.object.matrixWorld) : undefined;
      }
      if (reference.kind !== "FACE") return undefined;
      const resolved = reference.resolution?.result;
      if (resolved?.status === "RESOLVED") {
        const plane = resolved.support ?? resolved.candidates?.[0]?.evidence;
        if (plane?.geometryType === "PLANE" && plane.direction)
          return new THREE.Vector3().fromArray(plane.direction).transformDirection(value.object.matrixWorld);
      }
      const binding=[...this.solidBindings.values()].find((candidate)=>candidate.context.instanceId===reference.instanceId&&candidate.artifact.geometryKey===reference.geometryKey);
      if(!binding||!reference.topologyId)return undefined;const normal=new THREE.Vector3();const samples:THREE.Vector3[]=[];
      const topology=meshTopologyIndex(binding.artifact.mesh),positions=topology.buffers.positions;
      topology.forEachFaceTriangle(reference.topologyId,(ia,ib,ic)=>{
        const a=new THREE.Vector3().fromArray(positions,ia*3),b=new THREE.Vector3().fromArray(positions,ib*3),c=new THREE.Vector3().fromArray(positions,ic*3);
        const sample=b.sub(a).cross(c.sub(a));if(sample.lengthSq()>1e-12){sample.normalize();samples.push(sample);normal.add(sample);}});
      if(!samples.length||normal.lengthSq()<1e-12)return undefined;normal.normalize();
      if(samples.some((sample)=>Math.abs(sample.dot(normal))<0.9999))return undefined;
      return normal.transformDirection(binding.mesh.matrixWorld);
    };
    const first=planeNormal(references[0],resolved[0]),second=planeNormal(references[1],resolved[1]);
    if(!first||!second)return undefined;
    const worldReference=first.clone().cross(second);
    const secondInstance=this.instanceGroups.get(references[1].instanceId);
    if(!secondInstance)return undefined;
    if(worldReference.lengthSq()<1e-10){
      const candidates=[new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1)]
        .map((axis)=>axis.applyQuaternion(secondInstance.getWorldQuaternion(new THREE.Quaternion())));
      const candidate=candidates.sort((a,b)=>Math.abs(a.dot(second))-Math.abs(b.dot(second)))[0];
      worldReference.copy(second).cross(candidate);
    }
    if(worldReference.lengthSq()<1e-12)return undefined;
    const inverse=secondInstance.getWorldQuaternion(new THREE.Quaternion()).invert();
    return worldReference.normalize().applyQuaternion(inverse).toArray();
  }

  private resolveAssemblyConstraintReference(reference: AssemblyGeometryRef,ownerOccurrence=""):
    { selection: SelectionItem; object: THREE.Object3D; anchor: THREE.Vector3 } | undefined {
    if(reference.publicationRef&&this.view){
      const selected=assemblyPublicationSelection(this.view,reference,ownerOccurrence),target=selected?.highlightTarget;
      if(!selected||!target)return;
      const raw=assemblyGeometryRef({...target,instanceId:target.instancePath?.segments[0]?.instanceId??reference.instanceId});
      const actual=raw?this.resolveAssemblyConstraintReference(raw):undefined;
      if(actual)return {...actual,selection:selected};
      const object=this.selectionIndex.objectsFor(target)[0];
      if(object)return {selection:selected,object,anchor:new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3())};
      return;
    }
    const scopedPath=ownerOccurrence ? `${ownerOccurrence}/${reference.instancePath?.canonical ?? reference.instanceId}` : reference.instancePath?.canonical;
    const instance = this.instanceGroups.get(ownerOccurrence.split("/")[0] || reference.instanceId);
    if (!instance) return undefined;
    const instanceSelection: SelectionItem = { kind: "instance", id: reference.instanceId, instanceId: reference.instanceId,
      occurrencePath: reference.instanceId, visualKey: `occurrence:${reference.instanceId}` };
    const instanceCenter = () => new THREE.Box3().setFromObject(instance).getCenter(new THREE.Vector3());
	if(reference.capturedFrame){
	  const pose=reference.capturedFrame.frame;
	  if(!validMotionPose(pose))return undefined;
	  instance.updateWorldMatrix(true,false);
	  const anchor=new THREE.Vector3(...pose.translation).applyMatrix4(instance.matrixWorld);
	  return {selection:instanceSelection,object:instance,anchor};
	}
    const resolvedTopology = reference.resolution?.result.status === "RESOLVED" ? reference.resolution.result.candidates?.[0] : undefined;
    const geometryKey = resolvedTopology?.geometryKey ?? reference.geometryKey;
    const topologyId = resolvedTopology?.localId ?? reference.topologyId;
    const members = reference.resolution?.result.support ? reference.resolution.result.candidates : undefined;
    const binding = [...this.solidBindings.values()].find((candidate) => (ownerOccurrence || candidate.context.instanceId === reference.instanceId) &&
      (!scopedPath || candidate.context.occurrencePath === scopedPath) &&
      (!geometryKey || candidate.artifact.geometryKey === geometryKey));
    if (reference.kind === "BODY") return {selection:binding ? binding.group.userData as SelectionItem : instanceSelection,object:binding?.group ?? instance,
      anchor:binding ? new THREE.Box3().setFromObject(binding.group).getCenter(new THREE.Vector3()) : instanceCenter()};
    if (reference.kind === "FACE" && binding && topologyId) {
      const anchor = new THREE.Vector3(); let count = 0;
      const topology=meshTopologyIndex(binding.artifact.mesh),positions=topology.buffers.positions;
      const sample = new THREE.Vector3();
      for (const id of members?.map(member => member.localId) ?? [topologyId]) {
        topology.forEachFaceTriangle(id, (a, b, c) => {
          for (const index of [a, b, c]) { anchor.add(sample.fromArray(positions, index * 3)); count++; }
        });
      }
      const selection: SelectionItem = { kind: "face", id: `${binding.context.occurrencePath}:${binding.artifact.geometryKey}:face:${topologyId}`,
        topologyId, ...binding.context };
      return { selection, object: binding.group, anchor: count ? binding.mesh.localToWorld(anchor.multiplyScalar(1 / count)) : instanceCenter() };
    }
    if (reference.kind === "EDGE" && binding && topologyId) {
      const ids = new Set(members?.map(member => member.localId) ?? [topologyId]);
      const anchor = new THREE.Vector3(), sample = new THREE.Vector3();
      let count = 0;
      for (const edge of binding.artifact.mesh.edges ?? []) {
        if (!ids.has(edge.localId)) continue;
        for (const point of edge.points) { anchor.add(sample.fromArray(point)); count++; }
        if (ids.size === 1) break;
      }
      const selection:SelectionItem={kind:"edge",id:`${binding.context.occurrencePath}:${binding.artifact.geometryKey}:edge:${topologyId}`,
        topologyId,...binding.context};
      return {selection,object:binding.group,anchor:count ? binding.mesh.localToWorld(anchor.multiplyScalar(1/count)) : instanceCenter()};
    }
    if (reference.kind === "VERTEX" && binding && topologyId) {
      const vertex=binding.artifact.mesh.topologyVertices?.find((candidate)=>candidate.localId===topologyId);
      const selection:SelectionItem={kind:"vertex",id:`${binding.context.occurrencePath}:${binding.artifact.geometryKey}:vertex:${topologyId}`,
        topologyId,...binding.context};
      return {selection,object:binding.group,anchor:vertex?binding.mesh.localToWorld(new THREE.Vector3().fromArray(vertex.point)):instanceCenter()};
    }
    let matched: THREE.Object3D | undefined;
    instance.traverse((object) => {
      if (matched || object.userData.entityId !== reference.geometryId ||
        (scopedPath && object.userData.occurrencePath !== scopedPath)) return;
      if (reference.kind === "PLANE" && object.userData.kind === "plane") matched = object;
      else if (reference.kind === "AXIS" && object.userData.kind === "axis" && (!reference.axis || object.userData.axis === reference.axis)) matched = object;
      else if (reference.kind === "POINT" && object.userData.kind === "axis-system") matched = object;
    });
    const selection = matched?.userData as SelectionItem | undefined;
    return selection && matched ? { selection, object: matched, anchor: new THREE.Box3().setFromObject(matched).getCenter(new THREE.Vector3()) }
      : undefined;
  }

  private addDatumPlane(datum: DatumPlane, parent: THREE.Group, selectable: boolean, context?: SolidContext): void {
    const { id, plane } = datum;
    const mesh=makeDatumPlaneReference(datum,this.materials.datumPlane(planeColors[plane]));
    const selection = {
      kind: "plane" as const, id: `${context?.occurrencePath || "root"}:${id}`, entityId: id, plane, datumPlane: datum,
      treeNodeId: context?.treeNodeId, documentId: context?.documentId, occurrencePath: context?.occurrencePath,
      versionId: context?.versionId,
      geometryKey: context?.geometryKey, instancePath: context?.instancePath, instanceId: context?.instanceId
    };
    mesh.userData = selection;
    parent.add(mesh);
    this.screenStableReferences.set(mesh, DATUM_PLANE_PIXELS);
    if (selectable || context) {
      this.selectable.set(`plane:${selection.id}`, mesh);
      this.selectionIndex.register(selection, mesh);
      this.selectionIndex.registerPick(mesh, () => selection, 200, 10);
    }
  }

  private addDatumAxis(axis: DatumAxis, parent: THREE.Group, context?: SolidContext): void {
    const reference = makeDatumAxisReference(axis);
    updateHighlightLineResolution(reference, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
    const pickLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.65, 0, 0), new THREE.Vector3(1, 0, 0),
    ]), new THREE.LineBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    const selection = { kind: "axis" as const, axis: "DATUM" as const,
      id: `${context?.occurrencePath || "root"}:${axis.id}`, entityId: axis.id, treeNodeId: context?.treeNodeId,
      documentId: context?.documentId, versionId: context?.versionId, occurrencePath: context?.occurrencePath, geometryKey: context?.geometryKey,
      instancePath: context?.instancePath, instanceId: context?.instanceId };
    pickLine.raycast = raycastDatumAxis;
    reference.userData = selection;
    pickLine.userData = selection;
    reference.add(pickLine);
    parent.add(reference);
    this.screenStableReferences.set(reference, DATUM_AXIS_PIXELS);
    this.selectionIndex.register(selection, reference); this.selectionIndex.registerPick(pickLine, (hit) =>
      datumAxisHitAccepted(this.raycaster.ray.distanceToPoint(hit.point), this.datumAxisPickToleranceWorld) ? selection : null, 200, 10);
  }

  private addAxisSystem(axis: AxisSystem, parent: THREE.Group, context?: SolidContext): void {
    const origin = new THREE.Vector3().fromArray(axis.origin);
    const system = new THREE.Group();
    system.position.copy(origin);
    this.screenStableReferences.set(system, DATUM_PLANE_PIXELS);
    const systemSelection = {
      ...context, kind: "axis-system" as const, id: `${context?.occurrencePath || "root"}:${axis.id}`,
      entityId: axis.id,
      treeNodeId: context?.treeNodeId, documentId: context?.documentId, occurrencePath: context?.occurrencePath,
      geometryKey: context?.geometryKey, instancePath: context?.instancePath, instanceId: context?.instanceId
    };
    const definitions = [["X", axis.xDirection, CATIA_VISUAL_THEME.axisX], ["Y", axis.yDirection, CATIA_VISUAL_THEME.axisY], ["Z", axis.zDirection, CATIA_VISUAL_THEME.axisZ]] as const;
    for (const [name, direction, color] of definitions) {
      const axisReference = new THREE.Group();
      const points=STANDARD_REFERENCE_RANGE.map(t=>new THREE.Vector3().fromArray(direction).multiplyScalar(t));
      const visibleLine = makeDatumReferenceLine(points, color);
      visibleLine.material.linewidth=1.5;
      updateHighlightLineResolution(visibleLine, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
      const pickLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
      const selection = {
        ...systemSelection, kind: "axis" as const, axis: name, id: `${systemSelection.id}:${name}`,
        treeNodeId: context?.treeNodeId ? `${context.treeNodeId}/${name.toLowerCase()}` : undefined
      };
      pickLine.raycast = raycastDatumAxis;
      axisReference.userData = selection;
      pickLine.userData = selection;
      axisReference.add(visibleLine, pickLine);
      system.add(axisReference);
      this.selectionIndex.register(selection, axisReference);
      this.selectionIndex.registerPick(pickLine, (hit) =>
        datumAxisHitAccepted(this.raycaster.ray.distanceToPoint(hit.point), this.datumAxisPickToleranceWorld) ? selection : null, 200, 10);
    }
    const originPoint = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]), this.materials.point(CATIA_VISUAL_THEME.vertex, 5, false));
    const pointSelection={...systemSelection,kind:"datum-point" as const,id:`${systemSelection.id}:point`,treeNodeId:systemSelection.treeNodeId?`${systemSelection.treeNodeId}/point`:undefined};
    originPoint.userData=pointSelection;
    originPoint.visible=true;originPoint.renderOrder=110;
    originPoint.raycast=(raycaster,hits)=>{const previous=raycaster.params.Points!.threshold;raycaster.params.Points!.threshold=Math.min(previous,this.datumAxisPickToleranceWorld*4/1.75);try{raycastDatumPoint.call(originPoint,raycaster,hits)}finally{raycaster.params.Points!.threshold=previous}};
    this.selectionIndex.register(pointSelection,originPoint);
    system.add(originPoint);
    this.selectionIndex.registerPick(originPoint, () => pointSelection, 230,11);
    system.userData = systemSelection; parent.add(system);
    this.selectionIndex.register(systemSelection, system);
  }

  private referenceTreeNode(context:SolidContext,entityId:string):string {
    const visit=(node:DocumentStructureNode|undefined):string|undefined=>{if(!node)return;if(node.entityId===entityId&&node.documentId===context.documentId&&(node.instancePath?.canonical??'')===(context.occurrencePath??'')&&node.presentationRole!=='INPUT_REFERENCE')return node.id;for(const child of node.children??[]){const result=visit(child);if(result)return result}};
    return visit(this.view?.structureTree)??"";
  }
  private addReferenceGeometry(reference: ReferenceGeometry | undefined, parent: THREE.Group, context: SolidContext): void {
    if (!reference) return;
    const firstGraphic=parent.children.length;
    for(const point of reference.datumPoints??[]){
      if(point.evaluationStatus)continue;
      const mesh=new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),this.materials.engineeringPoint(false));
      mesh.position.fromArray(point.position);
      const selection={...context,kind:'reference-point' as const,id:`${context.occurrencePath||'root'}:${point.id}`,entityId:point.id,treeNodeId:this.referenceTreeNode(context,point.id)};
      mesh.userData=selection;mesh.renderOrder=110;mesh.raycast=(raycaster,hits)=>{const previous=raycaster.params.Points!.threshold;raycaster.params.Points!.threshold=this.datumAxisPickToleranceWorld*2;try{raycastDatumPoint.call(mesh,raycaster,hits)}finally{raycaster.params.Points!.threshold=previous}};
      parent.add(mesh);this.selectionIndex.register(selection,mesh);this.selectionIndex.registerPick(mesh,()=>selection,230,11);
    }
    for (const datum of (reference.datumPlanes ?? []).filter(v=>!v.evaluationStatus)) this.addDatumPlane(datum, parent, false, {
      ...context, treeNodeId: this.referenceTreeNode(context,datum.id),
    });
    for (const axis of reference.axisSystems ?? []) this.addAxisSystem(axis, parent, {
      ...context, treeNodeId: this.referenceTreeNode(context,axis.id),
    });
    for (const axis of (reference.datumAxes ?? []).filter(v=>!v.evaluationStatus)) this.addDatumAxis(axis, parent, {
      ...context, treeNodeId: this.referenceTreeNode(context,axis.id),
    });
    for(const object of parent.children.slice(firstGraphic)){
      const kind=object.userData.kind==='plane'?'DATUM_PLANE':object.userData.kind==='axis'?'DATUM_AXIS':object.userData.kind==='reference-point'?'REFERENCE_POINT':undefined;
      const id=object.userData.entityId??object.userData.id;if(!kind||!id)continue;
      const objectID=kind+':'+id,appearance=reference.appearances?.[objectID];object.userData.referenceObjectID=objectID;object.userData.referenceAppearance=appearance;applyReferenceAppearance(object,appearance);
    }
  }

  private featureTreeNode(context: SolidContext, featureID: string): string | undefined {
    const visit = (node: DocumentStructureNode | undefined): string | undefined => {
      if (!node) return undefined;
      if (node.entityId === featureID && node.id.startsWith(context.treeNodeId)) return node.id;
      for (const child of node.children ?? []) {
        const found = visit(child);
        if (found) return found;
      }
      return undefined;
    };
    return visit(this.view?.structureTree);
  }

  private addVisualPrimitives(visualization: VisualizationManifest | undefined, parent: THREE.Group, context: SolidContext,
    includeSketch = true, ownedSketchIds?: ReadonlySet<string>): void {
    if (!visualization || (visualization.schemaVersion !== 1 && visualization.schemaVersion !== 2)) return;
    const sketchGroups = new Map<string, THREE.Group>();
    const featureTreeNodes = new Map<string, string | undefined>();
    for (const primitive of visualization.primitives ?? []) {
      const isSketch = primitive.semantic.startsWith("SKETCH_");
      if (isSketch && (!includeSketch || ownedSketchIds && !ownedSketchIds.has(primitive.patternId??primitive.featureId))) continue;
      if (primitive.positions.length === 0) continue;
      const construction = primitive.role === "CONSTRUCTION";
      // Only the editable sketch overlay owns annotations. Occurrences and
      // pattern copies from the display manifest expose geometry alone.
      if (primitive.semantic === "SKETCH_CONSTRAINT") continue;
      const color = sketchDiagnosticColor(primitive.status, construction);
      const points = primitive.positions.map((position) => new THREE.Vector3().fromArray(position));
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      let object: THREE.Object3D;
      const type = visualType(primitive);
      if (primitive.kind === "POINTS") {
        object = new THREE.Points(geometry, primitive.entityType==='POINT'?this.materials.sketchPoint(color):this.materials.point(color,SKETCH_ELEMENT_STYLE.endpointSize,false));
      } else if (primitive.kind === "POLYLINE") {
        geometry.dispose();
        object = makeSketchOverlayLine(points, color, 2.25, construction);
        updateHighlightLineResolution(object, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
      } else if (primitive.kind === "LINE_SEGMENTS") {
        object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: CATIA_VISUAL_THEME.constraint, depthTest: false }));
      } else {
        if (!primitive.indices || primitive.indices.length < 3) { geometry.dispose(); continue; }
        geometry.setIndex(primitive.indices);
        geometry.computeVertexNormals();
        object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false,
        }));
      }
      object.renderOrder = primitive.kind === "POINTS" ? primitive.entityType==='POINT'?SKETCH_FEEDBACK_ORDER.point:construction ? SKETCH_FEEDBACK_ORDER.constructionEndpoint : SKETCH_FEEDBACK_ORDER.endpoint : construction ? SKETCH_FEEDBACK_ORDER.construction : SKETCH_FEEDBACK_ORDER.geometry;
      if (!featureTreeNodes.has(primitive.featureId)) featureTreeNodes.set(primitive.featureId, this.featureTreeNode(context, primitive.featureId));
      const featureTreeNode = featureTreeNodes.get(primitive.featureId);
      let objectParent = parent;
      if (isSketch && ownedSketchIds) {
        let group = sketchGroups.get(primitive.featureId);
        if (!group) {
          group = new THREE.Group();
          const sketchSelection = {kind:"sketch" as const, patternId:primitive.patternId,patternMemberSlot:primitive.patternMemberSlot,id:primitive.featureId, entityId:primitive.featureId,
            documentId:context.documentId, bodyId:context.bodyId, versionId:context.versionId,
            contextVariantKey:context.contextVariantKey, instancePath:context.instancePath,
            occurrencePath:context.occurrencePath, treeNodeId:featureTreeNode};
          group.userData = {...sketchSelection, sketchFeatureID:primitive.featureId, visualizationPrimitive:true};
          parent.add(group);
          this.selectionIndex.register(sketchSelection, group, featureTreeNode);
          sketchGroups.set(primitive.featureId, group);
        }
        objectParent = group;
      }
      const selection = visualSelection(primitive, {
        treeNodeId: featureTreeNode ? `${featureTreeNode}/geometry/entity:${primitive.id}`
          : context.treeNodeId,
        documentId: context.documentId, versionId: context.versionId, bodyId: context.bodyId,
        contextVariantKey: context.contextVariantKey,
        instancePath: context.instancePath, occurrencePath: context.occurrencePath,
        geometryKey: context.geometryKey, instanceId: context.instanceId,
      });
      object.userData = { ...selection, entityId: primitive.displayEntityId ?? ("entityId" in selection ? selection.entityId : undefined),
        sketchFeatureID: primitive.featureId, visualizationPrimitive: true };
      object.traverse((child) => {
        child.userData = { ...child.userData, ...selection, entityId: primitive.displayEntityId ?? ("entityId" in selection ? selection.entityId : undefined),
          sketchFeatureID: primitive.featureId, visualizationPrimitive: true };
      });
      objectParent.add(object);
      if (primitive.selectable) {
        this.selectable.set(`visual:${selection.id}`, object);
        this.selectionIndex.register(selection, object, selection.treeNodeId);
        const pickables = object.children.length > 0 ? object.children : [object];
        for (const pickable of pickables) {
          this.selectionIndex.registerPick(pickable, () => selection, type === "POINT" ? 75 : type === "CURVE" ? 70 : 30,0,isSketch?"sketch":undefined);
        }
      }
    }
  }

  private buildSketchContext(): void {
    this.disposeGroup(this.sketchContext);
    if (!this.sketchPlane) return;
    const anchor = localToWorld(this.sketchPlane, [0, 0]);
    for (const [endpoint, color] of [[[1, 0], CATIA_VISUAL_THEME.axisX], [[0, 1], CATIA_VISUAL_THEME.axisY]] as const) {
      const direction = localToWorld(this.sketchPlane, [...endpoint]).sub(anchor);
      const muted = new THREE.Color(color).lerp(new THREE.Color(CATIA_VISUAL_THEME.backgroundBottom), 0.28);
      this.sketchContext.add(makeSketchReferenceAxis(anchor, direction, muted));
    }
    const origin = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints([localToWorld(this.sketchPlane, [0, 0])]),
      this.materials.point(CATIA_VISUAL_THEME.sketchProfile, 11, false),
    );
    origin.renderOrder = 18;
    this.sketchContext.add(origin);
  }

  private updateSketchContextVisibility(): void {
    const editing = Boolean(this.sketchPlane && this.activeSketchID);
    const inContext = Boolean(this.editContext?.occurrencePath);
    const layers = sketchContextLayerVisibility(editing ? this.activeSketchID : undefined, inContext);
    this.environment.visible = layers.environment;
    this.lighting.visible = layers.lighting;
    this.content.visible = layers.body;
    this.sketchContext.visible = layers.sketch;
    this.updateSketchSolidContext();
    for (const child of this.helpers.children) {
      if (child.userData.visualizationPrimitive) {
        child.visible = !editing;
      } else if (child.userData.sketchEditOverlay) {
        const address = this.semanticVisibilityAddress(child.userData as Partial<SelectionItem>);
        child.visible = address ? this.visibilityResolver?.resolve(address, this.editingSketchScope()).effectiveVisible ?? true : true;
        for (const sketchChild of child.children) {
          if (sketchChild.userData.sketchEntityOverlay) {
            const entityAddress = this.semanticVisibilityAddress(sketchChild.userData as Partial<SelectionItem>);
            sketchChild.visible = !this.dimensionPreviewHidden.has(sketchChild) && Boolean(child.visible && (entityAddress ? this.visibilityResolver?.resolve(entityAddress, this.editingSketchScope()).effectiveVisible : true));
          }
        }
      } else child.visible = !editing || child.userData.sketchFeatureID === this.activeSketchID;
    }
  }

  private updateSketchSolidContext(): void {
    const tint = this.sketchPlane && this.activeSketchID ? this.sketchColors.solidContext : undefined;
    for (const {mesh} of this.solidBindings.values()) this.materials.setSketchSolidContext(mesh, tint);
  }

  private addSketch(feature: Feature, _includeEntities = true, sourceView = this.view,
    sourceContext?: SolidContext, translation?: Vec3, rotation?: [number, number, number, number], visibleOutsideSketchEdit = true): void {
    const support = feature.sketch?.support;
    // A blocked support still carries the last frame for repair, never for display or picking.
    if (feature.evaluationStatus === "BLOCKED" || support?.status === "BLOCKED" || support?.status === "FAILED_SUPPORT") return;
    const datum = sourceView?.datumPlanes?.find((candidate) => candidate.id === support?.datumPlaneId)
      ?? sourceView?.artifact?.visualization.referenceGeometry.datumPlanes?.find((candidate) => candidate.id === support?.datumPlaneId);
    const facePlane: SketchPlane | undefined = (support?.type === "PLANAR_FACE" || support?.type==="PATH_NORMAL" || support?.placement) &&
      support.origin && support.normal && support.xDirection
      ? { datumPlaneId: support.datumPlaneId??`face:${support.persistentSelection?.anchor.featureId ?? feature.id}`, plane: "CUSTOM",
          origin: support.origin, normal: support.normal, uDirection: support.xDirection }
      : undefined;
    const plane: PlaneName | SketchPlane = facePlane ?? (datum ? { datumPlaneId: datum.id, plane: datum.plane, origin: datum.origin,
      normal: datum.normal, uDirection: datum.uDirection } : (support?.plane as PlaneName ?? feature.plane ?? "XY"));
    const group = new THREE.Group();
    if (translation) group.position.fromArray(translation);
    if (rotation) group.quaternion.fromArray(rotation);
    group.userData.sketchFeatureID = feature.id;
    const documentId = sourceView?.document.id ?? "";
    const context = sourceContext ? {...sourceContext, versionId:sourceContext.versionId??sourceView?.document.versionId} : { documentId, bodyId:feature.bodyId, geometryKey: sourceView?.part?.bodies.find(b=>b.id===feature.bodyId)?.geometryKey ?? "",
      occurrencePath: "", versionId: sourceView?.document.versionId,
      treeNodeId: `document:${documentId}/body:${feature.bodyId}` };
    const featureTreeNode = this.featureTreeNode(context, feature.id)
      ?? `${context.treeNodeId}/sketch:${feature.id}`;
    const sketchSelection = { kind: "sketch" as const, id: feature.id, documentId,
      bodyId: feature.bodyId, versionId: context.versionId, instancePath: context.instancePath,
      contextVariantKey: context.contextVariantKey,
      occurrencePath: context.occurrencePath, treeNodeId: featureTreeNode };
    const sketchEntityObjects = new Map<string, THREE.Object3D>();
    const activeConstraints=(feature.sketch?.constraints??[]).filter((constraint)=>!constraint.suppressed);
    const conflicting=new Set(feature.sketch?.solve.conflictingConstraintIds??[]);
    const conflictEntities=new Set<string>();
    let changed=true;while(changed){changed=false;for(const constraint of activeConstraints){
      const ids=constraint.references.flatMap((reference)=>reference.entityId?[reference.entityId]:[]);
      if(conflicting.has(constraint.id)||ids.some((id)=>conflictEntities.has(id))){
        if(!conflicting.has(constraint.id)){conflicting.add(constraint.id);changed=true;}
        for(const id of ids)if(!conflictEntities.has(id)){conflictEntities.add(id);changed=true;}
      }
    }}
    const patternMembers=sourceView?.sketchDerivedEntities?.[feature.id]??[];
    const patternIDs=new Set(feature.sketch?.patterns?.map(p=>p.id)??[]);
    const derivedMemberIDs=new Set(patternMembers.map(e=>e.id));
    const patternMemberIDs=new Set(patternMembers.filter(e=>patternIDs.has(e.createdByOperationId??"" )).map(entity=>entity.id));
    const patternSeeds=new Set(feature.sketch?.patterns?.filter(pattern=>!pattern.suppressed).flatMap(pattern=>pattern.entityIds)??[]);
    for (const entity of [...feature.sketch?.entities ?? [],...patternMembers]) {
      if (entity.suppressed || this.activeSketchID!==feature.id && patternSeeds.has(entity.id)) continue;
      const type = entity.kind === "POINT" ? "POINT" as const : "CURVE" as const;
      const entitySelection = { kind: "visual" as const, id: `${context.occurrencePath || "root"}:${feature.id}:${entity.id}`, visualType: type,
        featureId: feature.id, entityId: entity.id, role: entity.role, patternId:patternMemberIDs.has(entity.id)?entity.createdByOperationId:undefined,associatedSourceEntityId:patternMemberIDs.has(entity.id)?entity.sourceEntityId:undefined,sketchReference:entity.kind==="POINT"?{target:feature?.sketch?.externalGeometry?.some(e=>e.id===entity.id)?"EXTERNAL" as const:"ENTITY" as const,entityId:entity.id,subElement:"POINT" as const}:undefined,documentId, ownerDocumentId:documentId,
        bodyId: feature.bodyId, versionId: context.versionId, instancePath: context.instancePath,
        contextVariantKey: context.contextVariantKey,
        occurrencePath: context.occurrencePath,
        treeNodeId: this.featureTreeNode(context,entity.id)??`${featureTreeNode}/geometry/entity:${entity.id}` };
      let object: THREE.Object3D | undefined;
	  const diagnosticStatus=patternEntityStatus(feature.sketch!,entity);
      const entityColor=conflictEntities.has(entity.sourceEntityId??entity.id)?CATIA_VISUAL_THEME.sketchInvalid:sketchDiagnosticColor(diagnosticStatus, entity.role === "CONSTRUCTION");
      if (entity.kind === "POINT" && entity.point) {
        object = new THREE.Points(new THREE.BufferGeometry().setFromPoints([localToWorld(plane, [entity.point.x, entity.point.y])]),
          this.materials.sketchPoint(entityColor));
        object.renderOrder = SKETCH_FEEDBACK_ORDER.point;
      } else {
        const sampled=sampleSketchEntity(entity);
        if(sampled.length<2)continue;
        const positions=sampled.map((point)=>localToWorld(plane,point));
        object = makeSketchOverlayLine(positions, entityColor, entity.role === "CONSTRUCTION" ? SKETCH_ELEMENT_STYLE.constructionWidth : SKETCH_ELEMENT_STYLE.profileWidth, entity.role === "CONSTRUCTION");
        updateHighlightLineResolution(object, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
        object.renderOrder = entity.role === "CONSTRUCTION" ? SKETCH_FEEDBACK_ORDER.construction : SKETCH_FEEDBACK_ORDER.geometry;
        if (entity.kind === "SPLINE") {
          const controls=makeSplineControlFeedback(
            splineEditablePoints(entity).map(p => [p.x, p.y]), entity.mode ?? "FIT",
            point => localToWorld(plane, point), this.materials,
            {width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight}, CATIA_VISUAL_THEME.vertex);
          Object.assign(controls.userData,{...entitySelection,sketchEntityOverlay:true});
          group.add(controls);
        }
        const markerPoints:Vec2[] = entity.kind==="SPLINE"?[]
          :["CIRCLE","ELLIPSE"].includes(entity.kind)?[]:[worldToLocal(plane,positions[0]),worldToLocal(plane,positions.at(-1)!)];
        if(entity.center&&["CIRCLE","ARC","ELLIPSE","ELLIPTICAL_ARC"].includes(entity.kind))markerPoints.push([entity.center.x,entity.center.y]);
        if(entity.center&&["ELLIPSE","ELLIPTICAL_ARC"].includes(entity.kind)){
          const focal=Math.sqrt(entity.majorRadius!**2-entity.minorRadius!**2),c=Math.cos(entity.rotation??0),s=Math.sin(entity.rotation??0);
          markerPoints.push([entity.center.x+focal*c,entity.center.y+focal*s],[entity.center.x-focal*c,entity.center.y-focal*s]);
          for(const angle of [0,Math.PI/2]){const point=ellipsePoint(entity,angle);if(point)markerPoints.push(point);}
        }
        const markers=markerPoints.map(point=>localToWorld(plane,point));
        const endpointMarkers = new THREE.Points(new THREE.BufferGeometry().setFromPoints(markers),
          this.materials.point(CATIA_VISUAL_THEME.vertex, SKETCH_ELEMENT_STYLE.endpointSize, false));
        endpointMarkers.userData = { ...entitySelection, sketchEntityOverlay: true,sketchDerivedMember:derivedMemberIDs.has(entity.id) }; endpointMarkers.renderOrder = entity.role === "CONSTRUCTION" ? SKETCH_FEEDBACK_ORDER.constructionEndpoint : SKETCH_FEEDBACK_ORDER.endpoint; group.add(endpointMarkers);
        this.selectionIndex.registerPick(endpointMarkers,hit=>{
          const role = this.featureSelection?.role;
          if (role !== "point" && role !== "sketch-point") return null;
          const index = hit.index ?? 0;
          const hasEnds = ["LINE","ARC","ELLIPTICAL_ARC"].includes(entity.kind);
          const subElement = hasEnds && index < 2 ? (index === 0 ? "START" : "END")
            : entity.center && index === (hasEnds ? 2 : 0) ? "CENTER" : undefined;
          if(!subElement||derivedMemberIDs.has(entity.id))return null;
          return {...entitySelection,visualType:"POINT",sketchReference:{target:"ENTITY",entityId:entity.id,subElement}};
        },80,0,"sketch");
      }
      if (!object) continue;
      object.userData = { ...entitySelection, sketchEntityOverlay: true,sketchDerivedMember:derivedMemberIDs.has(entity.id) }; group.add(object);
      sketchEntityObjects.set(entity.id, object);
      // Associated members are rendered from the accepted server projection;
      // only their seed participates in solver-driven editing and drag inputs.
      if(derivedMemberIDs.has(entity.id)){
        object.renderOrder-=1;
        this.selectionIndex.associate({...entitySelection,kind:"feature",id:entity.createdByOperationId!,entityId:entity.createdByOperationId,sketchReference:undefined},object);
      }
      this.selectable.set(`visual:${entitySelection.id}`, object);
      this.selectionIndex.register(entitySelection, object);
      this.selectionIndex.registerPick(object, () => entitySelection, (type === "POINT" ? 75 : 70)+sketchGeometryPickPriority(entity.role),0,"sketch");
    }
    // Locations are computed by the server using the production Profile
    // graph. Displaying them never creates or guesses endpoint connectivity.
    const profileIssues = sourceView?.sketchAnalyses?.[feature.id]?.issues ?? [];
    for (const open of [true, false]) {
      const locations = profileIssues.flatMap(issue=>issue.position && (issue.code === "OPEN_ENDPOINT") === open
        ? [localToWorld(plane,[issue.position.x,issue.position.y])] : []);
      if (!locations.length) continue;
      const material = this.materials.point(open ? colorNumber(palette.sketchOpenEndpoint) : CATIA_VISUAL_THEME.sketchInvalid, 16, false);
      if (open) material.uniforms.uMarkerShape.value = 4;
      const markers = new THREE.Points(new THREE.BufferGeometry().setFromPoints(locations), material);
      markers.renderOrder = 85;
      markers.visible = false;
      markers.userData = {featureId:feature.id, occurrencePath:context.occurrencePath, sketchProfileMarker:open?"open":"problem"};
      group.add(markers);
    }
    const externalEntities = (feature.sketch?.externalGeometry ?? []).flatMap((external) => {
      const snapshot = external.snapshot;
      if (!snapshot) return [];
      const entity: SketchEntity = { infinite:Boolean(external.datumReference&&snapshot.kind==="LINE"),id: external.id, role: "CONSTRUCTION",
        ...snapshot };
      const type = snapshot.kind === "POINT" ? "POINT" as const : "CURVE" as const;
      const selection = { kind: "visual" as const, id: `${context.occurrencePath || "root"}:${feature.id}:${external.id}`, visualType: type,
        featureId: feature.id, entityId: external.id, role: "CONSTRUCTION" as const, documentId,
        bodyId: feature.bodyId, versionId: context.versionId, instancePath: context.instancePath,
        contextVariantKey: context.contextVariantKey,
        occurrencePath: context.occurrencePath,
        treeNodeId: `${featureTreeNode}/external-geometry/external:${external.id}` };
      let object: THREE.Object3D | undefined;
      const color = external.status === "CONNECTED" ? CATIA_VISUAL_THEME.sketchExternal : CATIA_VISUAL_THEME.sketchInvalid;
      if (snapshot.kind === "POINT" && snapshot.point) {
        object = new THREE.Points(new THREE.BufferGeometry().setFromPoints([localToWorld(plane, [snapshot.point.x, snapshot.point.y])]),
          this.materials.sketchPoint(color));
      } else if(entity.infinite&&snapshot.start&&snapshot.end){
        const origin=localToWorld(plane,[snapshot.start.x,snapshot.start.y]);
        const direction=localToWorld(plane,[snapshot.end.x,snapshot.end.y]).sub(origin);
        object=makeSketchReferenceAxis(origin,direction,new THREE.Color(color),2.75);
      } else {
        const sampled = sampleSketchEntity(entity);
        if (sampled.length >= 2) {
          object = makeSketchOverlayLine(sampled.map((point) => localToWorld(plane, point)), color, SKETCH_ELEMENT_STYLE.externalWidth, true);
          updateHighlightLineResolution(object, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
        }
      }
      if (object) {
        object.renderOrder = snapshot.kind==='POINT'?SKETCH_FEEDBACK_ORDER.point:SKETCH_FEEDBACK_ORDER.construction; object.userData = { ...selection, sketchEntityOverlay: true }; group.add(object);
        sketchEntityObjects.set(external.id, object); this.selectable.set(`visual:${selection.id}`, object);
        this.selectionIndex.register(selection, object); this.selectionIndex.registerPick(object, () => selection, type === "POINT" ? 65 : 60);
      }
      if (entity.center) {
        const reference = {target: "EXTERNAL" as const, entityId: external.id, subElement: "CENTER" as const};
        const center = new THREE.Points(new THREE.BufferGeometry().setFromPoints([localToWorld(plane,[entity.center.x,entity.center.y])]),this.materials.point(color,SKETCH_ELEMENT_STYLE.endpointSize,false));
        center.renderOrder=SKETCH_FEEDBACK_ORDER.constructionEndpoint;
        const centerSelection={...selection,visualType:"POINT" as const,sketchReference:reference};
        center.userData={...centerSelection,sketchEntityOverlay:true};group.add(center);
        this.selectionIndex.registerPick(center,()=>centerSelection,80);
        if(object)this.selectionIndex.associate(selection,center);
      }
      return [entity];
    });
    for (const constraint of feature.sketch?.constraints ?? []) {
      if (constraint.suppressed) continue;
      if (this.dimensionDrag?.selection.featureId === feature.id && this.dimensionDrag.constraint.id === constraint.id) continue;
      const constraintSelection = { kind: "sketch-constraint" as const,
        id: `${context.occurrencePath || "root"}:${feature.id}:constraint:${constraint.id}`, featureId: feature.id,
        constraintId: constraint.id, constraintType: constraint.kind, documentId,
        bodyId: feature.bodyId, versionId: context.versionId, instancePath: context.instancePath,
        contextVariantKey: context.contextVariantKey,
        occurrencePath: context.occurrencePath,
        treeNodeId: constraintTreeNodeID(featureTreeNode, constraint.kind, constraint.id) };
      const issue = sketchAnnotationIssue(feature.sketch!.solve, constraint.id);
      const constraintGroup = makeSketchConstraintRenderable(this.displaySketchConstraint(documentId,feature.id,constraint), [...(feature.sketch?.entities ?? []), ...externalEntities],
        (point) => localToWorld(plane, point),
        { width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight },
        issue);
      if (constraintGroup.children.length === 0) continue;
      constraintGroup.userData = { ...constraintSelection, sketchAnnotation: constraint, sketchAnnotationIssue: issue };
      constraintGroup.visible = false;
      constraintGroup.traverse((child) => { child.userData = {...child.userData,...constraintSelection};
        if (child !== constraintGroup && (!isDimensionConstraintKind(constraint.kind) || child.userData.sketchDimensionLabel || (child as THREE.Points).isPoints)) this.selectionIndex.registerPick(child, () => constraintSelection, 90); });
      group.add(constraintGroup);
      this.selectable.set(`sketch-constraint:${constraintSelection.id}`, constraintGroup);
      this.selectionIndex.register(constraintSelection, constraintGroup);
      for (const reference of constraint.references) {
        if (!reference.entityId) continue;
        const related = sketchEntityObjects.get(reference.entityId);
        if (related) this.selectionIndex.associate(constraintSelection, related);
      }
    }
    group.userData = { ...sketchSelection, sketchFeatureID: feature.id, sketchEditOverlay: true, visibleOutsideSketchEdit,
		  sketchDisplaySignature:JSON.stringify([feature,sourceView?.sketchDerivedEntities?.[feature.id],visibleOutsideSketchEdit,profileIssues]) };
    arrangeSketchConstraintBadges(group);
    this.helpers.add(group);
    this.selectable.set(`sketch:${feature.id}`, group);
    this.selectionIndex.register(sketchSelection, group);
  }

  private reconcilePartSketches(view:DocumentDescriptor):void {
	const features=new Map((view.part?.features??[]).filter(f=>f.sketch).map(f=>[f.id,f]));
	const consumed=new Set((view.part?.features??[]).flatMap(f=>f.profile?[f.profile]:[]));
	let changed=false;
	for(const group of [...this.helpers.children]){
	  if(!(group instanceof THREE.Group)||!group.userData.sketchEditOverlay)continue;
	  const id=group.userData.sketchFeatureID,feature=features.get(id);
	  const signature=feature&&JSON.stringify([feature,view.sketchDerivedEntities?.[id],!consumed.has(id),view.sketchAnalyses?.[id]?.issues??[]]);
	  if(signature===group.userData.sketchDisplaySignature){features.delete(id);group.userData.versionId=view.document.versionId;continue;}
	  this.removeSketchDisplay(group);
	  changed=true;
	}
	for(const feature of features.values()){this.addSketch(feature,false,this.view,undefined,undefined,undefined,!consumed.has(feature.id));changed=true;}
	if(view.sketchVisualization&&this.helpers.userData.partPatternSignature!==this.partPatternSignature(view)){
	  for(const group of [...this.helpers.children])if(group instanceof THREE.Group&&group.userData.visualizationPrimitive&&group.userData.sketchFeatureID)this.removeSketchDisplay(group);
	  for(const body of view.part?.bodies??[]){
	    const artifact=view.artifacts?.[body.geometryKey??''];if(!artifact||body.consumed)continue;
	    this.addVisualPrimitives(view.sketchVisualization,this.helpers,{bodyId:body.id,documentId:view.document.id,versionId:view.document.versionId,geometryKey:artifact.geometryKey,occurrencePath:'',treeNodeId:`document:${view.document.id}/body:${body.id}`},true,
	      new Set((view.part?.features??[]).filter(f=>f.type==='SKETCH_PATTERN'&&f.bodyId===body.id&&!f.suppressed).map(f=>f.id)));
	  }
	  this.helpers.userData.partPatternSignature=this.partPatternSignature(view);changed=true;
	}
	if(changed){this.overlayEpoch++;this.refreshInteractionHighlights();}
  }

  private partPatternSignature(view:DocumentDescriptor):string {
	return JSON.stringify(view.sketchVisualization?.primitives?.filter(p=>p.patternId));
  }

  private removeSketchDisplay(group:THREE.Group):void {
	this.selectionIndex.unregister(group.userData as SelectionItem,group);
	const removed=new Set<THREE.Object3D>();group.traverse(object=>removed.add(object));
	for(const [key,object] of this.selectable)if(removed.has(object))this.selectable.delete(key);
	this.disposeGroup(group);group.removeFromParent();
  }

  private reconcileOccurrenceSketches(view:DocumentDescriptor):void {
	const resolved=new Map((view.resolvedInstances??[]).map(r=>[JSON.stringify([r.occurrencePath,r.bodyId]),r]));
	const scopes=new Map((view.referenceDisplayScopes??[]).map(s=>[s.instancePath.canonical,s]));
	let changed=false;
	for(const instance of this.instanceGroups.values())for(const parent of instance.children){
	  if(!(parent instanceof THREE.Group)||!parent.userData.sketchBodyId)continue;
	  const source=resolved.get(JSON.stringify([parent.userData.occurrencePath,parent.userData.sketchBodyId]));
	  const visual=source&&scopes.get(source.occurrencePath)?.sketchVisualization;
	  if(!source||!visual)continue;
	  const signature=JSON.stringify([visual.primitives,source.ownedSketchIds]);
	  if(parent.userData.sketchDisplaySignature===signature)continue;
	  for(const group of [...parent.children])if(group instanceof THREE.Group&&group.userData.visualizationPrimitive&&group.userData.sketchFeatureID)this.removeSketchDisplay(group);
	  const context:SolidContext={bodyId:source.bodyId,documentId:source.documentId,versionId:source.instancePath.segments.at(-1)?.resolvedVersionId,
	    geometryKey:source.geometryKey,occurrencePath:source.occurrencePath,instancePath:source.instancePath,treeNodeId:source.bodyTreeNodeId,instanceId:source.instancePath.segments[0]?.instanceId,
	    contextVariantKey:view.contextVariants?.find(v=>v.owningInstancePath.canonical===source.occurrencePath)?.variantKey};
	  this.addVisualPrimitives(visual,parent,context,true,new Set(source.ownedSketchIds??[]));
	  parent.userData.sketchDisplaySignature=signature;changed=true;
	}
	if(changed){this.overlayEpoch++;this.refreshInteractionHighlights();}
  }

  private topologyAssociationContext(artifact:Artifact,context:SolidContext,kind:string,id:number):Pick<SelectionItem,"associatedFeatureIds"|"sourceFeatureIds"|"treeNodeId"|"patternId"|"patternMemberSlot"> {
    const association=topologyFeatureAssociation(artifact.visualization?.featureAssociations,kind,id);
    if(!association)return {};
    const primary=association.primary??[];
    const member=association.members?.length===1?association.members[0]:undefined;
    return {associatedFeatureIds:primary,sourceFeatureIds:association.origins,treeNodeId:primary.length===1?this.featureTreeNode(context,primary[0])??context.treeNodeId:context.treeNodeId,
      patternId:member?.patternId,patternMemberSlot:member?.slot};
  }

  private makeSolid(artifact: Artifact, color: number, context: SolidContext, appearance?: import("../types").ResolvedAppearance): THREE.Group {
    this.overlayEpoch++;
    context={...context,displayStageFeatureId:artifact.displayStageFeatureId??context.displayStageFeatureId};
    if(context.result&&triangleCount(artifact.mesh))color=CATIA_VISUAL_THEME.engineeringSurface;
    const geometryLease = this.surfaceGeometries.acquire(artifact.mesh,artifact.previousSurface);
    const geometry = geometryLease.geometry;
    geometry.userData.navigationFaceIds = artifact.mesh.buffers?.faceIds ?? artifact.mesh.faceIds;
    const group = new THREE.Group();
    const scopedAppearance = scopedSurfaceAppearance(appearance,artifact.geometryKey);
    const mesh = new THREE.Mesh(geometry, surfaceAppearanceMaterials(geometry,(artifact.mesh.buffers?.faceIds ?? artifact.mesh.faceIds),scopedAppearance,color,(value,properties)=>artifact.geometryDomain==='SHEET_SET'||artifact.geometryDomain==='MIXED_SET'?this.materials.engineeringSurface(value,properties):this.materials.surface(value,properties)));
    mesh.userData.cadGeometryRelease = geometryLease.release;
    mesh.userData.cadSurfaceKey=JSON.stringify([context.documentId,context.occurrencePath,context.bodyId,context.displayStageFeatureId??'']);
    mesh.raycast = acceleratedRaycast;
    markNavigationPickable(mesh);
    // Open sheets cast from both sides and participate in scene lighting.
    // The display depth bias remains confined to retained construction sheets.
    if(artifact.geometryDomain==='SHEET_SET'||artifact.geometryDomain==='MIXED_SET')for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])material.shadowSide=THREE.DoubleSide;
    mesh.castShadow = (Array.isArray(mesh.material)?mesh.material:[mesh.material]).every(m=>!m.transparent);
    mesh.receiveShadow = true;
    const bodySelection:SelectionItem=context.result?{kind:'feature',id:context.result.featureId,entityId:context.result.featureId,...context}:{kind:'body',id:context.occurrencePath?`${context.occurrencePath}:body:${context.bodyId}`:context.bodyId??'body',...context};
    group.userData = {...bodySelection,geometryDomain:artifact.geometryDomain,edgePresentation:this.edgePresentation};
    const engineeringCurve=artifact.geometryDomain==='WIRE_SET';
    const edgeColor=engineeringCurve?this.visualTheme.engineeringCurve:CATIA_VISUAL_THEME.edge;
    if(engineeringCurve)group.userData.cadEngineeringCurve=true;
    if(artifact.geometryDomain==='POINT_SET')group.userData.cadEngineeringPoint=true;
    this.selectionIndex.register(bodySelection, group);
    this.selectionIndex.registerVisualKey(`body:${bodySelection.id}`, group);
    const occurrenceParts = context.occurrencePath.split("/").filter(Boolean);
    for (let length = 1; length <= occurrenceParts.length; length++) {
      this.selectionIndex.registerVisualKey(`occurrence:${occurrenceParts.slice(0, length).join("/")}`, group);
    }
    this.selectable.set(`body:${bodySelection.id}`, group);
    if(!artifact.historicalPreview)this.selectionIndex.registerPick(mesh, (hit) => {
      if(!materialAllowsPick(mesh.material,hit.face?.materialIndex??0))return null;
      const triangle = hit.faceIndex ?? -1;
      const localID = triangle >= 0 ? ((artifact.mesh.buffers?.faceIds ?? artifact.mesh.faceIds)[triangle] ?? 0) : 0;
      return localID > 0 ? {
        kind: "face", id: `${context.occurrencePath || "root"}:${artifact.geometryKey}:face:${localID}`,
        topologyId: localID, ...context, ...this.topologyAssociationContext(artifact,context,"face",localID)
      } : bodySelection;
    }, 20);
    group.add(mesh);
    const edgePositions: number[] = [];
    const edgeIDs: number[] = [];
    for (const edge of artifact.mesh.edges ?? []) {
      for (let index = 1; index < edge.points.length; index++) {
        edgePositions.push(...edge.points[index - 1], ...edge.points[index]); edgeIDs.push(edge.localId);
      }
    }
    if (edgePositions.length > 0) {
      const edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(edgePositions, 3));
      edgeGeometry.userData.navigationEdgeIds = edgeIDs;
      edgeGeometry.userData.cadMesh=artifact.mesh;
      const edges = new THREE.LineSegments(edgeGeometry, this.materials.edge());
      edges.renderOrder=1;
      markNavigationPickable(edges);
      if(!artifact.historicalPreview)this.selectionIndex.registerPick(edges, (hit) => {
        if(!materialAllowsPick(edges.material))return null;
        const segmentIndex = ((hit.index ?? 0) / 2) | 0;
        const localID = edgeIDs[segmentIndex] ?? 0;
        return {
          kind: "edge", id: `${context.occurrencePath || "root"}:${artifact.geometryKey}:edge:${localID}`,
          topologyId: localID, ...context, ...this.topologyAssociationContext(artifact,context,"edge",localID)
        };
      }, 40);
      group.add(edges);
    } else {
      const edges=new THREE.LineSegments(makeFeatureEdges(geometry),this.materials.edge());edges.renderOrder=1;group.add(edges);
    }
    const topologyVertices = artifact.mesh.topologyVertices ?? [];
    if (topologyVertices.length > 0) {
      const pointGeometry = new THREE.BufferGeometry();
      pointGeometry.setAttribute("position", new THREE.Float32BufferAttribute(topologyVertices.flatMap((item) => item.point), 3));
      const points = new THREE.Points(pointGeometry, artifact.geometryDomain==='POINT_SET'?this.materials.engineeringPoint():this.materials.topologyPoint(CATIA_VISUAL_THEME.vertex, 4.5));
      markNavigationPickable(points);
      if(!artifact.historicalPreview)this.selectionIndex.registerPick(points, (hit) => {
        if(!materialAllowsPick(points.material))return null;
        const localID = topologyVertices[hit.index ?? 0]?.localId ?? 0;
        return {
          kind: "vertex", id: `${context.occurrencePath || "root"}:${artifact.geometryKey}:vertex:${localID}`,
          topologyId: localID, ...context, ...this.topologyAssociationContext(artifact,context,"vertex",localID)
        };
      }, 50);
      group.add(points);
    }
    applyEdgeAppearance(group,scopedAppearance,edgeColor,m=>this.materials.sectionLine(m));
    applySolidDisplaySettings(group, this.solidDisplay,this.featureSelection?.topologyPick);
    this.solidBindings.set(geometryBindingKey(context.occurrencePath,context.bodyId,context.result), { group, mesh, artifact, context, appearance:scopedAppearance,defaultColor:color,renderedAppearanceDigest:JSON.stringify([scopedAppearance,false]) });
    return group;
  }

  setDatumPreview(preview?: DatumPreview): void {
    this.datumPreview = preview;
    if (this.datumPreviewGroup) {
      this.datumPreviewGroup.traverse(child => this.screenStableReferences.delete(child));
      this.disposeGroup(this.datumPreviewGroup); this.datumPreviewGroup.removeFromParent();
      this.datumPreviewGroup = undefined;
    }
    if (preview) {
      const placement = new THREE.Group();
      placement.position.fromArray(preview.translation ?? [0,0,0]);
      placement.quaternion.fromArray(preview.rotation ?? [0,0,0,1]);
      let reference: THREE.Group | THREE.Mesh | THREE.Points | undefined;
      if(preview.point){reference=new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3().fromArray(preview.point.position)]),this.materials.point(CATIA_VISUAL_THEME.commandPreview,7,false));reference.renderOrder=110;}
      if (preview.axis) reference = makeDatumAxisReference(preview.axis, CATIA_VISUAL_THEME.commandPreview);
      if (preview.plane) {
        const p = preview.plane;
        reference=makeDatumPlaneReference(p,this.materials.datumPlane(CATIA_VISUAL_THEME.commandPreview));
        reference.renderOrder=95;
        if(preview.showFrame){
          this.screenStableReferences.set(reference,DATUM_PLANE_PIXELS);
          const frame=new THREE.Group();frame.add(reference);
          for(const [id,direction,color] of [["normal",p.normal,CATIA_VISUAL_THEME.axisZ],["x",p.uDirection,CATIA_VISUAL_THEME.axisX]] as const){
            const arrow=makeDatumAxisReference({id:`support-${id}`,name:id,origin:p.origin,direction},color);
            frame.add(arrow);this.screenStableReferences.set(arrow,DATUM_AXIS_PIXELS);
          }
          reference=frame;
        }
      }
      if (reference) { placement.add(reference); this.helpers.add(placement); if(!preview.showFrame&&!preview.point)this.screenStableReferences.set(reference, preview.axis?DATUM_AXIS_PIXELS:DATUM_PLANE_PIXELS); this.datumPreviewGroup = placement; }
      updateHighlightLineResolution(placement,this.paneSurface.clientWidth,this.paneSurface.clientHeight);
    }
    this.emitDebugState(); this.invalidate();
  }

  private booleanRegionLayer?:THREE.Group;
  private booleanRegionVisuals?:VisualRepository;
  private booleanRegionGeneration=0;
  private booleanRegionKey='';
  private booleanRegionFocus=0;
  private booleanRegionBindings:Array<{selection:SelectionItem;mesh:THREE.Mesh;outline:THREE.LineSegments;cell:NonNullable<FeatureSelectionSession['booleanRegions']>['cells'][number]}>=[];
  private booleanHiddenInputs:Array<{group:THREE.Group;visible:boolean}>=[];
  private clearBooleanRegions():void {
    if(!this.booleanRegionKey&&!this.booleanRegionLayer&&!this.booleanRegionVisuals)return;
    this.booleanRegionGeneration++;this.booleanRegionVisuals?.dispose();this.booleanRegionVisuals=undefined;
    for(const {selection,mesh} of this.booleanRegionBindings){this.selectionIndex.unregister(selection,mesh);this.highlightedRoots.delete(mesh);}
    this.booleanRegionBindings=[];this.booleanRegionKey='';this.booleanRegionFocus=0;
    if(this.booleanRegionLayer){this.booleanRegionLayer.removeFromParent();this.disposeGroup(this.booleanRegionLayer);this.booleanRegionLayer=undefined;}
    this.restoreBooleanInputs();delete this.host.dataset.booleanRegions;
  }
  private restoreBooleanInputs():void {if(!this.booleanHiddenInputs?.length)return;for(const {group,visible} of this.booleanHiddenInputs)group.visible=visible;this.booleanHiddenInputs=[];}
  private hideBooleanInputs():void {
    const session=this.featureSelection,data=session?.booleanRegions;if(!session||!data||!this.booleanRegionLayer)return;
    if(session.role==='boolean-region'||session.accept){
      for(const body of [data.targetBodyId,data.toolBodyId]){
        const binding=this.solidBindings.get(`${session.occurrencePath||'root'}/body:${body}`);
        if(binding){this.booleanHiddenInputs.push({group:binding.group,visible:binding.group.visible});binding.group.visible=false;}
      }
    }
  }
  private styleBooleanRegions(session:FeatureSelectionSession):void {
    const data=session.booleanRegions;if(!data)return;
    this.restoreBooleanInputs();this.hideBooleanInputs();
    for(const binding of this.booleanRegionBindings){
      const cell=data.cells.find(c=>c.reference.cellDigest===binding.cell.reference.cellDigest);if(!cell)continue;binding.cell=cell;
      const style=booleanRegionStyle(cell.retained,cell.eligible,cell.inTarget);
      const material=binding.mesh.material as THREE.MeshPhongMaterial;
      material.color.set(style.color);material.opacity=style.opacity;material.depthWrite=cell.retained;
      binding.mesh.userData.booleanRegionColor=style.color;binding.mesh.userData.booleanRegionOpacity=style.opacity;
      const outline=binding.outline.material as THREE.LineBasicMaterial;
      outline.color.set(style.color);outline.opacity=cell.retained?0.85:0.42;
      binding.mesh.visible=binding.outline.visible=!data.isolateId||data.isolateId===cell.reference.cellDigest;
      if(data.focusId===cell.reference.cellDigest){material.emissive.set(CATIA_VISUAL_THEME.selected);material.emissiveIntensity=0.16;}
      else material.emissive.set(0x000000);
    }
    this.booleanRegionLayer?.traverse(object=>{if(object.userData.booleanOperand)object.visible=!data.isolateId;});
    if(data.focusRequest&&data.focusRequest!==this.booleanRegionFocus&&data.focusId){
      this.booleanRegionFocus=data.focusRequest;
      const selection=this.booleanRegionBindings.find(b=>b.cell.reference.cellDigest===data.focusId)?.selection;
      if(selection)this.focusSelections([selection]);
    }
    this.host.dataset.booleanRegions=String(data.cells.filter(c=>c.eligible).length);
    this.updateCameraClipping();this.invalidate();
  }
  private showBooleanRegions(session?:FeatureSelectionSession):void {
    const data=session?.booleanRegions;
    const owner=this.editContext&&this.editContext.view.document.id===session?.documentId?this.editContext.view.document:this.view?.document;
    if(!data||!session||!this.view||owner?.id!==session.documentId||owner.versionId!==session.versionId){this.clearBooleanRegions();return;}
    const key=JSON.stringify([session.documentId,session.versionId,session.occurrencePath,data.cells.map(c=>[c.reference.inputDigest,c.reference.cellDigest])]);
    if(this.booleanRegionKey===key){this.styleBooleanRegions(session);return;}
    this.clearBooleanRegions();this.booleanRegionKey=key;
    const generation=this.booleanRegionGeneration,repository=this.booleanRegionVisuals=this.visuals.previewRepository();
    const descriptor={...this.view,document:{...this.view.document,id:session.documentId,versionId:session.versionId},artifact:undefined,artifacts:Object.fromEntries(data.cells.map(c=>[c.reference.cellDigest,c.artifact]))};
    void repository.hydrate(descriptor).then(display=>{
      if(this.disposed||generation!==this.booleanRegionGeneration||this.featureSelection?.versionId!==session.versionId)return;
      const group=new THREE.Group();
      if(session.occurrencePath&&session.occurrencePath===this.editContext?.occurrencePath){group.position.fromArray(this.editContext.translation??[0,0,0]);group.quaternion.fromArray(this.editContext.rotation??[0,0,0,1]);}
      for(const cell of data.cells){
        const artifact=display.artifacts?.[cell.reference.cellDigest];if(!artifact)continue;
        const geometry=makeGeometry(artifact),style=booleanRegionStyle(cell.retained,cell.eligible,cell.inTarget);
        const mesh=new THREE.Mesh(geometry,new THREE.MeshPhongMaterial({color:style.color,transparent:true,opacity:style.opacity,side:THREE.DoubleSide,depthWrite:cell.retained,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1}));
        const outline=new THREE.LineSegments(makeFeatureEdges(geometry),new THREE.LineBasicMaterial({color:style.color,transparent:true,opacity:0.6,depthWrite:false}));
        mesh.renderOrder=34;outline.renderOrder=35;
        const selection:SelectionItem={...session.instancePath&&{instancePath:session.instancePath},kind:'boolean-region',id:`boolean-region:${cell.reference.cellDigest}`,regionId:cell.reference.cellDigest,analysisId:cell.reference.inputDigest,documentId:session.documentId,versionId:session.versionId,occurrencePath:session.occurrencePath,contextVariantKey:session.contextVariantKey,rootDocumentId:session.rootDocumentId};
        mesh.name='boolean-region';mesh.userData.booleanRegion=true;
        this.selectionIndex.register(selection,mesh);this.selectionIndex.registerPick(mesh,()=>selection,0,25);
        this.booleanRegionBindings.push({selection,mesh,outline,cell});group.add(mesh,outline);
      }
      for(const [body,role] of [[data.targetBodyId,'target'],[data.toolBodyId,'tool']] as const){
        const binding=this.solidBindings.get(`${session.occurrencePath||'root'}/body:${body}`),frozen=data.inputs.find(a=>a.bodyId===body);
        if(!binding||binding.artifact.geometryKey!==frozen?.geometryKey)continue;
        const reference=new THREE.LineSegments(makeFeatureEdges(binding.mesh.geometry),new THREE.LineBasicMaterial({color:booleanRoleColors[role],transparent:true,opacity:0.3,depthWrite:false}));
        reference.userData.booleanOperand=true;reference.renderOrder=33;group.add(reference);
      }
      this.helpers.add(group);this.booleanRegionLayer=group;group.updateMatrixWorld(true);
      if(this.featureSelection)this.styleBooleanRegions(this.featureSelection);
    }).catch(error=>{
      if(generation!==this.booleanRegionGeneration||this.disposed)return;
      this.callbacks.operationFailed?.(error);
    });
  }

  private clearProfileRegions():void {
    for(const {selection,mesh} of this.profileRegionBindings){this.selectionIndex.unregister(selection,mesh);this.highlightedRoots.delete(mesh);}
    this.profileRegionBindings=[];
    if(this.profileRegionOverlay){this.profileRegionOverlay.removeFromParent();this.disposeGroup(this.profileRegionOverlay);this.profileRegionOverlay=undefined;}
  }

  private regionGeometry(region:InspectionRegion,plane:SketchPlane){
      const shape=new THREE.Shape(region.outer.map(p=>new THREE.Vector2(p.x,p.y)));
      for(const hole of region.holes??[])shape.holes.push(new THREE.Path(hole.map(p=>new THREE.Vector2(p.x,p.y))));
      const geometry=new THREE.ShapeGeometry(shape);
      const position=geometry.getAttribute("position");
      for(let i=0;i<position.count;i++){const p=localToWorld(plane,[position.getX(i),position.getY(i)]);position.setXYZ(i,p.x,p.y,p.z);}
      geometry.computeVertexNormals();
      return geometry;
  }

  // Inspection is display-only. Keep it out of picking and selection indices
  // so a highlighted gap or region never intercepts the next geometry pick.
  private sketchInspection?:THREE.Group;
  private clearSketchInspection(){
    if(!this.sketchInspection)return;
    this.sketchInspection.removeFromParent();
    this.disposeGroup(this.sketchInspection);
    this.sketchInspection=undefined;
    this.invalidate();
  }
  inspectSketch(featureId:string,revision:string,inspection?:SketchInspection){
    this.clearSketchInspection();
    const plane=this.sketchPlane;
    if(!inspection||!plane||featureId!==this.activeSketchID||this.sketchView()?.document.versionId!==revision)return;
    const group=new THREE.Group();
    const color=this.sketchColors.selected;
    for(const region of inspection.regions?.length?inspection.regions:inspection.region?[inspection.region]:[]){
      const fill=new THREE.Mesh(this.regionGeometry(region,plane),new THREE.MeshBasicMaterial({
        color,side:THREE.DoubleSide,transparent:true,opacity:.27,depthTest:false,depthWrite:false,
      }));
      fill.renderOrder=94;
      group.add(fill);
    }
    const points=(inspection.points??[]).map(p=>localToWorld(plane,[p.x,p.y]));
    for(const e of inspection.curves??[]){
      const path=sampleSketchEntity(e).map(p=>localToWorld(plane,p));
      if(path.length===1)points.push(path[0]);
      if(path.length<2)continue;
      const line=makeSketchOverlayLine(path,CATIA_VISUAL_THEME.preview,3,e.role==='CONSTRUCTION');
      line.renderOrder=112;
      group.add(line);
    }
    if(points.length){
      const markers=new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),
        new THREE.PointsMaterial({color:this.sketchColors.hover,size:11,sizeAttenuation:false,depthTest:false,depthWrite:false}));
      markers.renderOrder=115;
      group.add(markers);
    }
    if(!group.children.length)return;
    this.sketchInspection=group;
    this.scene.add(group);
    this.invalidate();
  }

  private showProfileRegions(session?:FeatureSelectionSession):void {
    this.clearProfileRegions();
    if(!session?.profileRegions?.length)return;
    const group=new THREE.Group();
    if(session.occurrencePath&&session.occurrencePath===this.editContext?.occurrencePath){
      group.position.fromArray(this.editContext.translation??[0,0,0]);group.quaternion.fromArray(this.editContext.rotation??[0,0,0,1]);
    }
    for(const candidate of session.profileRegions)for(const region of candidate.regions){
      const geometry=this.regionGeometry(region,candidate.plane);
      const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:0x418de8,side:THREE.DoubleSide,transparent:true,opacity:0.075,depthTest:false,depthWrite:false}));
      mesh.renderOrder=94;
      const selection:SelectionItem={kind:"profile-region",id:`${candidate.sketchId}/${region.id}`,featureId:candidate.sketchId,regionId:region.id,instancePath:session.instancePath,bodyId:candidate.bodyId,documentId:session.documentId,versionId:session.versionId,occurrencePath:session.occurrencePath,contextVariantKey:session.contextVariantKey,rootDocumentId:session.rootDocumentId};
      this.selectionIndex.register(selection,mesh);this.selectionIndex.registerPick(mesh,()=>selection,0,20);
      this.profileRegionBindings.push({selection,mesh});group.add(mesh);
    }
    this.helpers.add(group);this.profileRegionOverlay=group;group.updateMatrixWorld(true);
  }

  setCurveInputs(session?: CurveInputSession): void {
    this.curveInputs=session;
    if(this.curveMarkers){
      this.curveMarkers.removeFromParent();
      this.disposeGroup(this.curveMarkers);
      this.curveMarkers=undefined;
    }
    this.invalidate();
    if(!session || this.view?.document.id!==session.documentId || this.view.document.versionId!==session.versionId){
      return;
    }
    const check=displayCurveInputs(this.view,session);
    session.report(check.pause);
    if(!check.markers.length && !session.deviationPoint)return;
    const group = new THREE.Group();
    const addMarkers = (kind: typeof check.kind, points: Vec3[], order: number) => {
      if(!points.length)return;
      const material = kind === "endpoint" ? this.materials.topologyPoint(colorNumber(palette.surface), 12, false) : curveStatusIcon(kind);
      if (kind === "endpoint" && material instanceof THREE.ShaderMaterial) {
        material.uniforms.uCenterColor.value.set(palette.primary);
        material.uniforms.uCenterRadius.value = 1.75 / material.userData.cssPointSize;
      }
      const markers = new THREE.Points(new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p))), material);
      markers.name = `curve-${kind}`;
      markers.renderOrder = order;
      group.add(markers);
    };
    addMarkers(check.kind, check.markers, 110);
    if(session.deviationPoint)addMarkers("warning", [session.deviationPoint], 111);
    this.helpers.add(group);this.curveMarkers=group;
  }

  setFeatureSelection(session?: FeatureSelectionSession): void {
    if(this.releaseFeatureSketchPick){this.releaseFeatureSketchPick();this.releaseFeatureSketchPick=undefined;this.sketchModal.setOpen(false);}

    if(this.featureSelection?.localSketchId&&!session?.localSketchId)this.clearReferenceHover();
    const previousTopologyPick=this.featureSelection?.topologyPick;
    this.featureSelection = session;
    if(previousTopologyPick!==session?.topologyPick)for(const {group} of this.solidBindings.values())applySolidDisplaySettings(group,this.solidDisplay,session?.topologyPick);
    this.showProfileRegions(session);
    this.showBooleanRegions(session);
    if(this.loftConnections){this.loftConnections.removeFromParent();this.disposeGroup(this.loftConnections);this.loftConnections=undefined;}
    if(session?.connectionLines?.length){
      const group=new THREE.Group();
      // Points belong to the preview Part frame, including occurrence placement.
      if(session.occurrencePath && session.occurrencePath===this.editContext?.occurrencePath){
        group.position.fromArray(this.editContext.translation??[0,0,0]);
        group.quaternion.fromArray(this.editContext.rotation??[0,0,0,1]);
      }
      session.connectionLines.forEach((line,index)=>{
        const points=line.map(p=>new THREE.Vector3(...p));
        const active=index===session.activeConnection;
        // Draw in the transparent overlay pass, after the solid preview.
        const link=makeSketchOverlayLine(points,active?0xf2941a:0x418de8,active?3:1.5,!active);
        link.renderOrder=active?113:112;
        group.add(link);
        if(active){
          const vertices=new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),
            new THREE.PointsMaterial({color:0xf2941a,size:8,sizeAttenuation:false,depthTest:false,depthWrite:false,transparent:true,toneMapped:false}));
          vertices.renderOrder=115;
          group.add(vertices);
        }
      });
      this.helpers.add(group);this.loftConnections=group;
      updateHighlightLineResolution(group,this.paneSurface.clientWidth,this.paneSurface.clientHeight);
    }

    this.preselect(null);
    this.updateSketchContextVisibility();
    this.applyTreeVisibility();
    this.refreshInteractionHighlights();
    if(session?.localSketchId){
      const selection=(reference:SketchGeometryRef):SelectionItem=>({kind:"visual",id:`${session.localSketchId}:${reference.entityId??reference.target}:${reference.subElement}`,featureId:session.localSketchId!,entityId:reference.entityId??reference.target,visualType:session.role==="point"?"POINT":"CURVE",sketchReference:reference,documentId:session.documentId,versionId:session.versionId,occurrencePath:session.occurrencePath});
      this.releaseFeatureSketchPick=this.sketchModal.begin({featureId:session.localSketchId,slot:0,pick:session.role==="point"?"POINT":session.role==="axis"?"LINE":"ENTITY",references:session.selections.flatMap(s=>s.sketchReference?[s.sketchReference]:[]),hoverOverridesRetained:true,
        allowed:reference=>session.role==="geometry"?reference.target==="ENTITY":session.role!=="point"||["POINT","START","END","CENTER"].includes(reference.subElement),
        onCandidate:reference=>{session.onPick(selection(reference));this.preselect(null,true);return false;},
        onPreview:reference=>this.preselect(reference?selection(reference):null,true),onCancel:()=>this.preselect(null,true)});
    }
    this.refreshInteractionHighlights();
    this.emitDebugState();
    this.invalidate();
  }

  private pick(x: number, y: number, additive: boolean): void {
    if (this.moveManipulator.isDragging()) return;
    const hit = this.hitTest(x, y,true);
    if (this.featureSelection) {
      const session=this.featureSelection;
      const pending=!hit&&session.pendingCandidate?this.selectionIndex.pick(this.raycaster,session.pendingCandidate):null;
      pickFeatureSelection(hit??(pending&&bindPublicationSelection(pending,this.view?.structureTree)),session);
      return;
    }
    if (!hit) { if (!additive) this.selectMany([]); return; }
    if (!additive) { this.selectMany([hit]); return; }
    const key = selectionKey(hit);
    this.selectMany(this.selected.some((selection) => selectionKey(selection) === key)
      ? this.selected.filter((selection) => selectionKey(selection) !== key) : [...this.selected, hit]);
  }

  private sketchMarquee?:HTMLDivElement;
  private clearSketchMarquee():void {this.sketchMarquee?.remove();this.sketchMarquee=undefined;}
  private showSketchMarquee(from:SketchScreenPoint,to:SketchScreenPoint):void {
    const rectangle=this.sketchMarquee??=document.createElement("div");
    rectangle.setAttribute("aria-hidden","true");rectangle.dataset.sketchMarquee="true";
    Object.assign(rectangle.style,{position:"absolute",pointerEvents:"none",zIndex:"5",border:`1px ${to.x<from.x?"dashed":"solid"} #368bd6`,background:"rgba(54,139,214,0.08)",left:`${Math.min(from.x,to.x)}px`,top:`${Math.min(from.y,to.y)}px`,width:`${Math.abs(to.x-from.x)}px`,height:`${Math.abs(to.y-from.y)}px`});
    if(!rectangle.parentElement)this.host.append(rectangle);
  }
  private selectSketchMarquee(from:SketchScreenPoint,to:SketchScreenPoint,additive:boolean):void {
    if(!this.sketchPlane||!this.activeSketchID||this.pendingVisualSnapshot||this.activeToolID!=="select")return;
    this.camera.updateMatrixWorld();const metrics=viewportMetrics(this.renderer,this.paneSurface);
    const selections=this.visibleSketchDeletionEntities().filter(entity=>{
      const selection=this.sketchEntitySelection(entity);
      if(!allowsSelectionInContext(this.captureSettings,selection,this.activeSketchID))return false;
      const points=sampleSketchEntity(entity).map(point=>{
        const screen=localToWorld(this.sketchPlane!,point).project(this.camera);
        return [(screen.x+1)*metrics.cssWidth/2,(1-screen.y)*metrics.cssHeight/2] as Vec2;
      });
      return sketchMarqueeContains(points,from,to);
    }).map(entity=>this.sketchEntitySelection(entity));
    this.selectMany(additive?[...this.selected,...selections]:selections,true,"selection");
  }

  private preselectAt(x: number, y: number): void {
    if (this.moveManipulator.isDragging() || this.navigation.activeAction !== "none") return;
    if (this.activeToolID === "select") this.clearSnapPreview();
    this.preselect(this.hitTest(x, y), true);
  }

  private hitTest(x: number, y: number, captureManipulatorAnchor = false): Selection {
    if (this.pendingVisualSnapshot) return null;
    this.updateScreenStableReferences();
    const metrics = viewportMetrics(this.renderer,this.paneSurface);
    updateScreenLines(this.scene, this.camera, metrics.cssWidth, metrics.cssHeight);
    this.updatePointer(x, y);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const worldPerPixel = worldUnitsPerCssPixel(this.camera, this.navigation.target, viewportMetrics(this.renderer,this.paneSurface));
    this.raycaster.params.Line = { threshold: worldPerPixel * 5 };
    this.raycaster.params.Points = { threshold: worldPerPixel * 7 };
    this.datumAxisPickToleranceWorld = worldPerPixel * 1.75;
    if(this.activeSketchID&&this.featureSelection&&(this.featureSelection.role==="point"||this.featureSelection.role==="axis")){
      const role=this.featureSelection.role,ref=this.sketchReferenceAt(x,y,role==="point"?"POINT":"LINE");
      const view=this.sketchView();
      if(ref&&view)return {kind:"visual",id:`${this.activeSketchID}:${ref.entityId??ref.target}:${ref.subElement}`,featureId:this.activeSketchID,entityId:ref.entityId??ref.target,visualType:role==="point"?"POINT":"CURVE",sketchReference:ref,documentId:view.document.id,versionId:view.document.versionId,occurrencePath:this.editContext?.occurrencePath};
      if(this.featureSelection.localSketchId)return null;
    }
    if(this.activeSketchID&&this.featureSelection?.localSketchId&&this.featureSelection.role==="geometry"){
      return featureSelectionHit(this.sketchEntitySelectionAt(x,y),this.featureSelection);
    }
    if(this.activeSketchID&&!this.featureSelection&&this.activeToolID!=="sketch.project"){
      const view=this.sketchView(),feature=view?.part?.features.find(feature=>feature.id===this.activeSketchID);
      const current=(selection:SelectionItem)=>"featureId" in selection&&selection.featureId===this.activeSketchID&&(selection.ownerDocumentId??selection.documentId)===view?.document.id&&(selection.occurrencePath??"")===(this.editContext?.occurrencePath??"")&&(!selection.versionId||selection.versionId===view?.document.versionId)&&(!selection.bodyId||selection.bodyId===feature?.bodyId)&&allowsSelectionInContext(this.captureSettings,selection,this.activeSketchID);
      const marker=this.selectionIndex.pick(this.raycaster,selection=>selection.kind==="sketch-constraint"&&current(selection));
      if(marker)return marker;
      const entity=this.sketchEntitySelectionAt(x,y);
      if(entity&&current(entity))return entity;
      return this.selectionIndex.pick(this.raycaster,selection=>!!selection.associatedSourceEntityId&&current(selection));
    }
    const projectionView=this.sketchView();
    const projectionScope=projectionView?projectionScopeForView(projectionView,this.editContext?.occurrencePath):undefined;
    // Aggregate fields rank history only within 0.0001 CSS pixels of depth.
    // Keep the normal 5-pixel topology band for all other command fields.
    const hit = this.selectionIndex.pickWithIntersection(this.raycaster, (selection) =>
      this.detailFocused&&this.partition&&!within(selection.occurrencePath,this.partition.path.canonical)?false:
      this.featureSelection ? !!featureSelectionHit(selection, this.featureSelection) :
      this.activeToolID === "sketch.project"
        ? isExternalProjectionSource(selection, projectionScope) && allowsSelection(this.captureSettings, selection)
        : allowsSelectionInContext(this.captureSettings, selection, this.activeSketchID),
      {preferSolidTopology:!this.activeSketchID,depthTolerance:worldPerPixel*(this.featureSelection?.coincidentPreference?1e-4:5),preference:this.featureSelection?.coincidentPreference});
    const raw=hit.selection && bindPublicationSelection(hit.selection, this.view?.structureTree);
    if(captureManipulatorAnchor&&raw&&hit.intersection&&this.view)
      this.lastManipulatorPick={selection:raw,hit:hit.intersection,revisionId:this.view.document.versionId};
    if(captureManipulatorAnchor&&this.activeToolID==="assembly.move"&&raw?.instanceId&&hit.intersection){
      this.pendingManipulatorAnchor={instanceId:raw.instanceId,anchor:this.manipulatorAnchorFromIntersection(hit.intersection,raw)};
    }
    return this.featureSelection ? featureSelectionHit(raw, this.featureSelection) : this.selectionMode.project(projectSketchFeatureSelection(raw, this.activeSketchID));
  }

  private dimensionConstraintAt(selection: Extract<SelectionItem,{kind:"sketch-constraint"}>) {
    const sketchView = this.sketchView();
    if (!sketchView) return undefined;
    const feature = sketchView.part?.features.find((candidate) => candidate.id === selection.featureId);
    const constraint = feature?.sketch?.constraints.find((candidate) => candidate.id === selection.constraintId);
    if (!constraint || !isDimensionConstraintKind(constraint.kind)) return undefined;
    return { selection, constraint, feature };
  }

  private rawSketchPoint(x: number, y: number): Vec2 | undefined {
    if (!this.sketchPlane) return undefined;
    this.updatePointer(x, y); this.raycaster.setFromCamera(this.pointer, this.camera);
    const world = this.raycaster.ray.intersectPlane(rayPlane(this.sketchPlane), new THREE.Vector3());
    return world ? worldToLocal(this.sketchPlane, world) : undefined;
  }

  private displaySketchConstraint(documentId:string,sketchId:string,constraint:SketchConstraint):SketchConstraint {
    const position=useUIPreferences.getState().sketchLabelPositions[sketchLabelPositionKey(documentId,sketchId,constraint.id)];
    const anchor=this.sketchLabelAnchor(sketchId,constraint);
    if(position&&!position.anchor&&anchor)useUIPreferences.getState().setSketchLabelPosition(documentId,sketchId,constraint.id,position,anchor);
    return position?{...constraint,labelPosition:{x:position.x+(position.anchor&&anchor?anchor.x-position.anchor.x:0),y:position.y+(position.anchor&&anchor?anchor.y-position.anchor.y:0)}}:constraint;
  }
  private sketchLabelAnchor(sketchId:string,constraint:SketchConstraint):{x:number;y:number}|undefined {
    if(constraint.labelPosition)return constraint.labelPosition;
    const feature=this.sketchView()?.part?.features.find(f=>f.id===sketchId);if(!feature)return;
    const point=buildSketchConstraintLayout(constraint,sketchReferenceEntities(feature)).label?.position;
    return point?{x:point[0],y:point[1]}:undefined;
  }
  private dimensionGestureScope():string {const view=this.sketchView();return JSON.stringify([view?.document.id,view?.document.versionId,this.activeSketchID,this.editContext?.occurrencePath]);}

  private beginDimensionDrag(x: number, y: number, selection: Extract<SelectionItem,{kind:"sketch-constraint"}>): boolean {
    if (!this.sketchPlane || !this.activeSketchID) return false;
    const hit = this.dimensionConstraintAt(selection);
    if (!hit || hit.selection.featureId !== this.activeSketchID) return false;
    this.selectMany([hit.selection]);
    const root = this.selectable.get(`sketch-constraint:${hit.selection.id}`);
    this.dimensionDrag = { selection: hit.selection, constraint: hit.constraint, root, startX: x, startY: y,scopeKey:this.dimensionGestureScope() };
    return true;
  }

  private updateDimensionDrag(x: number, y: number): void {
    const sketchView = this.sketchView();
    if (!this.dimensionDrag || !this.sketchPlane || !sketchView) return;
    if(this.dimensionDrag.scopeKey!==this.dimensionGestureScope()){this.cancelDimensionDrag();return;}
    if (Math.hypot(x - this.dimensionDrag.startX, y - this.dimensionDrag.startY) < 3 && !this.dimensionDrag.position) return;
    const position = this.rawSketchPoint(x, y); if (!position||!position.every(Number.isFinite)){this.cancelDimensionDrag();return;}
    if (!this.dimensionDrag.position) {
      this.selectMany([]);
      const root = this.dimensionDrag.root;
      const parent = root?.parent;
      if (root && parent) {
        this.dimensionDrag.rootParent = parent;
        this.dimensionDrag.rootIndex = parent.children.indexOf(root);
        parent.remove(root);
      }
    }
    this.dimensionDrag.position = position;
    this.clearReferencePreview();
    const feature = sketchView.part?.features.find((candidate) => candidate.id === this.dimensionDrag!.selection.featureId);
    if (!feature?.sketch) return;
    const previewConstraint = { ...this.dimensionDrag.constraint, labelPosition: { x: position[0], y: position[1] } };
    this.referencePreview = makeSketchConstraintRenderable(previewConstraint, sketchReferenceEntities(feature),
      (point) => localToWorld(this.sketchPlane!, point),
      { width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight }, undefined, true);
    this.scene.add(this.referencePreview); this.invalidate();
  }

  private finishDimensionDrag(): void {
    if(this.dimensionDrag&&this.dimensionDrag.scopeKey!==this.dimensionGestureScope()){this.cancelDimensionDrag();return;}
    const drag = this.dimensionDrag; this.dimensionDrag = undefined;
    if (!drag) return;
    this.clearReferencePreview();
    if (drag.position) {
      const view=this.sketchView(),feature=view?.part?.features.find(feature=>feature.id===drag.selection.featureId);
      if(view&&feature?.sketch&&this.sketchPlane){
        const entities = sketchReferenceEntities(feature);
        const placement = { ...drag.constraint, labelPosition: {x:drag.position[0], y:drag.position[1]} };
        const center = buildSketchConstraintLayout(placement, entities).label?.position;
        if (center) useUIPreferences.getState().setSketchLabelPosition(view.document.id,feature.id,drag.constraint.id,
          {x:center[0],y:center[1]},this.sketchLabelAnchor(feature.id,drag.constraint));
        const issue = sketchAnnotationIssue(feature.sketch.solve, drag.constraint.id);
        const replacement=makeSketchConstraintRenderable(this.displaySketchConstraint(view.document.id,feature.id,drag.constraint),entities,point=>localToWorld(this.sketchPlane!,point),{width:this.paneSurface.clientWidth,height:this.paneSurface.clientHeight},issue);
        replacement.userData={...drag.selection,sketchAnnotation:drag.constraint,sketchAnnotationIssue:issue};
        const related=this.selectionIndex.objectsFor(drag.selection).filter(object=>object!==drag.root);
        if(drag.root)this.selectionIndex.unregister(drag.selection,drag.root);
        replacement.traverse(child=>{
          child.userData={...child.userData,...drag.selection};
          if(child!==replacement&&(child.userData.sketchDimensionLabel||(child as THREE.Points).isPoints))this.selectionIndex.registerPick(child,()=>drag.selection,90);
        });
        this.selectionIndex.register(drag.selection,replacement);
        for(const object of related)this.selectionIndex.associate(drag.selection,object);
        const parent=drag.rootParent??drag.root?.parent;
        parent?.add(replacement);
        this.selectable.set(`sketch-constraint:${drag.selection.id}`,replacement);
        if(drag.root){drag.root.removeFromParent();this.disposeRenderable(drag.root);}
        this.refreshInteractionHighlights();
      }else if(drag.root&&drag.rootParent)drag.rootParent.add(drag.root);
    }
    this.invalidate();
  }

  private cancelDimensionDrag(): void {
    const drag = this.dimensionDrag;
    if (drag?.root && drag.rootParent && !drag.root.parent) {
      drag.rootParent.add(drag.root);
      const currentIndex = drag.rootParent.children.indexOf(drag.root);
      const targetIndex = Math.max(0, Math.min(drag.rootIndex ?? currentIndex, drag.rootParent.children.length - 1));
      drag.rootParent.children.splice(currentIndex, 1);
      drag.rootParent.children.splice(targetIndex, 0, drag.root);
    }
    this.dimensionDrag = undefined; this.clearReferencePreview(); this.invalidate();
  }

  private editDimensionAt(x: number, y: number, selection: Extract<SelectionItem,{kind:"sketch-constraint"}>): boolean {
    const hit = this.dimensionConstraintAt(selection);
    if (!hit || hit.selection.featureId !== this.activeSketchID ||
      (hit.constraint.unit !== "mm" && hit.constraint.unit !== "deg")) return false;
    return this.requestDimensionEdit(hit.selection, x, y);
  }

  private replaceTopologyOverlays(layer: "selected" | "preselected", selections: readonly SelectionItem[]): void {
    const signature=this.overlayEpoch+':'+JSON.stringify([this.featureSelection?.failedInputs,this.featureSelection?.limits?.map(selectionKey)])+selections.map(selectionKey).join('\0');
    const reusable=selections.every(selection=>['part','instance','body','face','edge','vertex','feature'].includes(selection.kind));
    if(reusable&&this.overlaySignatures.get(layer)===signature)return;
    const property = layer === "selected" ? "selectedOverlays" : "preselectedOverlays";
    for (const previous of this[property]) {
      previous.parent?.remove(previous);
      this.disposeRenderable(previous);
    }
    this[property] = [];
    for (const selection of selections) this.addTopologyOverlay(layer, selection);
    this.overlaySignatures.set(layer,signature);
  }

  private disposeInteractionGeometry():void {
    this.interactionGeometry.dispose();this.overlaySignatures.clear();
    for(const material of this.overlayMaterials.values())material.dispose();this.overlayMaterials.clear();
    this.selectedOverlays=[];this.preselectedOverlays=[];
  }

  private addTopologyOverlay(layer: "selected" | "preselected", selection: SelectionItem, ids?:ReadonlySet<number>): void {
    if(['body','instance','part','product'].includes(selection.kind)){
      const targets=new Set(this.selectionIndex.objectsFor(selection));
      for(const binding of this.solidBindings.values()){
        if(!this.objectVisible(binding.group))continue;let matches=false;
        for(let root:THREE.Object3D|null=binding.group;root;root=root.parent)if(targets.has(root)){matches=true;break}
        if(!matches)continue;
        for(const kind of ['face','edge'] as const)this.addMeshOverlay(layer,binding,kind);
        if(binding.artifact.geometryDomain==='POINT_SET')this.addMeshOverlay(layer,binding,'vertex');
      }
      return;
    }
    if(["pad","feature","import"].includes(selection.kind)) {
      const binding=[...this.solidBindings.values()].find(b=>sameDisplayContext(selection,b.context));
      if(!binding||!this.objectVisible(binding.group))return;
      if(binding.context.result){
        if(binding.context.result.featureId!==(selection.entityId??selection.id))return;
        // Independent results own their whole display snapshot. Material Body
        // features below still require their exact current contribution mapping.
        for(const kind of ['face','edge','vertex'] as const){
          if(kind==='vertex'&&binding.artifact.geometryDomain!=='POINT_SET')continue;
          this.addMeshOverlay(layer,binding,kind);
        }
        return;
      }
      const contribution=featureContribution(binding.artifact.visualization?.featureAssociations,selection.entityId??selection.id);
      for(const kind of ["face","edge"] as const) {
        const locators=new Set(contribution.elements.filter(e=>e.kind===kind.toUpperCase()).map(e=>e.localId));
        if(locators.size)this.addTopologyOverlay(layer,{...selection,kind,topologyId:[...locators][0]},locators);
      }
      return;
    }
    if(selection.kind==="visual"&&this.activeSketchID&&selection.featureId===this.activeSketchID){
      const owner=this.sketchView()?.document;
      const feature=this.sketchView()?.part?.features.find(feature=>feature.id===this.activeSketchID);
      if(selection.bodyId&&selection.bodyId!==feature?.bodyId)return;
      if((selection.ownerDocumentId??selection.documentId)!==owner?.id||(selection.occurrencePath??"")!==(this.editContext?.occurrencePath??"")||selection.versionId&&selection.versionId!==owner?.versionId)return;
      // Registered sketch curves already receive material feedback. A second
      // solid stroke would widen them and fill the gaps in construction lines.
      if(this.dimensionDefinitionPreview||this.selectionIndex?.objectsFor(selection).some(o=>
        o.userData.sketchEntityOverlay&&o.userData.entityId===selection.entityId&&"isLine2" in o))return;
      const entity=this.visibleSketchReferenceEntities().find(candidate=>candidate.id===selection.entityId);
      if(!entity)return;
      const overlay=this.makeReferencePreview({target:"ENTITY",entityId:entity.id,subElement:"WHOLE"},layer==="selected"?CATIA_VISUAL_THEME.selected:CATIA_VISUAL_THEME.hover);
      if(!overlay)return;
      overlay.traverse(child=>child.renderOrder=layer==="selected"?SKETCH_FEEDBACK_ORDER.selected:SKETCH_FEEDBACK_ORDER.hover);
      this.scene.add(overlay);(layer==="selected"?this.selectedOverlays:this.preselectedOverlays).push(overlay);return;
    }
    if(selection.kind==="sketch-constraint"){
      const constraint=this.sketchView()?.part?.features.find((feature)=>feature.id===selection.featureId)?.sketch?.constraints
        .find((candidate)=>candidate.id===selection.constraintId);
      const color=layer==="selected"?CATIA_VISUAL_THEME.selected:CATIA_VISUAL_THEME.hover;
      for(const reference of constraint?.references??[]){
        if(reference.target!=="SKETCH_X_AXIS"&&reference.target!=="SKETCH_Y_AXIS")continue;
        const overlay=this.makeReferencePreview(reference,color);if(!overlay)continue;
        overlay.renderOrder=layer==="selected"?102:101;this.scene.add(overlay);
        (layer==="selected"?this.selectedOverlays:this.preselectedOverlays).push(overlay);
      }
      return;
    }
    if (selection.kind !== "face" && selection.kind !== "edge" && selection.kind !== "vertex") return;
    const binding = [...this.solidBindings.values()].find(b => sameDisplayContext(selection,b.context));
    if (!binding || !selection.topologyId) return;
    const selectedIDs=ids??new Set([selection.topologyId]);
    const tone=layer!=="selected"?undefined:this.featureSelection?.failedInputs?"previewIssue":
      this.featureSelection?.limits?.some(s=>selectionKey(s)===selectionKey(selection))?"previewLimit":undefined;
    this.addMeshOverlay(layer,binding,selection.kind,selectedIDs,tone);
  }

  private topologyOverlayMaterial(layer:'selected'|'preselected',silhouette:boolean,tone?:'previewIssue'|'previewLimit'):LineMaterial {
    const key=layer+':'+silhouette+':'+tone;let material=this.overlayMaterials.get(key);
    if(!material){
      material=makeHighlightLineMaterial(tone?colorNumber(palette[tone]):layer==='selected'?CATIA_VISUAL_THEME.selected:CATIA_VISUAL_THEME.hover,layer==='selected'?2.25:1.75);
      material.depthTest=true;material.userData.cadContour=true;material.userData.cadSilhouette=silhouette;
      material.userData.cadSharedMaterial=true;this.materials.sectionLine(material);this.overlayMaterials.set(key,material);
    }
    return material;
  }

  private addMeshOverlay(layer:'selected'|'preselected',binding:SolidBinding,kind:'face'|'edge'|'vertex',ids?:ReadonlySet<number>,tone?:'previewIssue'|'previewLimit'):void {
    const color = layer === "selected" ? CATIA_VISUAL_THEME.selected : CATIA_VISUAL_THEME.hover;
    let overlay: THREE.Object3D | undefined;
    if(kind==='face'||kind==='edge'){
      if(kind==='face'&&!triangleCount(binding.artifact.mesh))return;
      if(kind==='edge'&&!binding.artifact.mesh.edges?.length)return;
      if(kind==='face'){
        const line=new LineSegments2(new LineSegmentsGeometry(),this.topologyOverlayMaterial(layer,true,tone));
        const projection=contourProjectionUpdater(line,eye=>this.interactionGeometry.acquire(binding.artifact.mesh,'face',ids,eye));
        line.userData.cadUpdateContour=projection.update;line.userData.cadGeometryRelease=projection.release;overlay=line;
      }else{
        const lease=this.interactionGeometry.acquire(binding.artifact.mesh,kind,ids);
        if((lease.geometry as LineSegmentsGeometry).instanceCount===0){lease.release();return;}
        overlay=new LineSegments2(lease.geometry as LineSegmentsGeometry,this.topologyOverlayMaterial(layer,false,tone));overlay.userData.cadGeometryRelease=lease.release;
      }
    } else {
      const vertices = (binding.artifact.mesh.topologyVertices ?? []).filter(item=>!ids||ids.has(item.localId));
      if (vertices.length) {
        const geometry = new THREE.BufferGeometry().setFromPoints(vertices.map(vertex=>new THREE.Vector3().fromArray(vertex.point)));
        const material=binding.artifact.geometryDomain==='POINT_SET'?this.materials.engineeringPoint(false):this.materials.topologyPoint(color, layer === "selected" ? 6 : 5, false);
        if(binding.artifact.geometryDomain==='POINT_SET')material.uniforms.uColor.value.setHex(color);
        overlay = new THREE.Points(geometry, material);
      }
    }
    if (!overlay) return;
    overlay.userData.cadTopologyOverlay = true;
    overlay.renderOrder = layer === "selected" ? 102 : 101;
    updateHighlightLineResolution(overlay, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
    binding.group.add(overlay);
    (layer === "selected" ? this.selectedOverlays : this.preselectedOverlays).push(overlay);
  }

  private sketchPoint(x: number, y: number, geometryOnly=false, refresh?:()=>void): Vec2 | null {
    if (!this.sketchPlane) return null;
    this.updatePointer(x, y);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const point = this.raycaster.ray.intersectPlane(rayPlane(this.sketchPlane), new THREE.Vector3());
    if (!point) { this.clearSnapPreview(); return null; }
    const raw = worldToLocal(this.sketchPlane, point);
    return this.snapSketchLocalPoint(raw, geometryOnly, undefined, refresh);
  }

  private snapSketchLocalPoint(raw: Vec2, geometryOnly=false, excludedEntityId?:string, refresh?:()=>void): Vec2 {
    if (!this.sketchPlane) return raw;
    const snapEntities = this.visibleSketchReferenceEntities().filter(entity=>entity.id!==excludedEntityId);
    const screen = (local: Vec2) => {
      const projected = localToWorld(this.sketchPlane!, local).project(this.camera);
      return [(projected.x + 1) * this.paneSurface.clientWidth / 2,
        (1 - projected.y) * this.paneSurface.clientHeight / 2] as Vec2;
    };
    const first = screen(raw), second = screen([raw[0] + 1, raw[1]]);
    const pixelsPerUnit = Math.max(Math.hypot(second[0] - first[0], second[1] - first[1]), 1.0e-6);
    let snap = this.captureSettings.enabled
      ? resolveSketchSnap(raw, snapEntities, pixelsPerUnit, geometryOnly || !this.captureSettings.sketch.includes("GRID") ? 1 : adaptiveGridSpacing(this.camera, this.paneSurface.clientHeight,localToWorld(this.sketchPlane!,[0,0])),
        SKETCH_INPUT_POLICY.snapThresholdPixels, geometryOnly?this.captureSettings.sketch.filter(kind=>kind!=="GRID"&&kind!=="ORIGIN"&&kind!=="AXIS"):this.captureSettings.sketch, screen, geometryOnly?[]:this.sketchDraftPoints) : undefined;
    this.intersectionTicket = "";
    if (this.captureSettings.enabled && this.captureSettings.sketch.includes("INTERSECTION")
        && snapEntities.some(e => e.kind !== "LINE" && e.kind !== "POINT")
        && preferSketchCrossing(snap,0)) {
      const scope = this.dimensionGestureScope(), tool = this.activeToolID;
      const ticket = JSON.stringify([scope,tool,raw,excludedEntityId,geometryOnly]);
      this.intersectionTicket = ticket;
      const hit = this.exactIntersectionsNear(raw,[],()=>{
        if (ticket !== this.intersectionTicket || !this.sketchPlane || scope !== this.dimensionGestureScope() || tool !== this.activeToolID) return;
        // A delayed curve crossing also changes the drawing preview and
        // the target accepted by Enter, even if the pointer stays still.
        if (refresh) refresh();
        else this.snapSketchLocalPoint(raw,geometryOnly,excludedEntityId);
      },excludedEntityId,true).find(h=>h.constraintSupported);
      if (hit) {
        const p=screen(hit.point), d=Math.hypot(p[0]-first[0],p[1]-first[1]);
        if (preferSketchCrossing(snap,d))
          snap={kind:"INTERSECTION",point:hit.point,distancePixels:d,intersection:hit};
      }
    }
    if (!geometryOnly) this.lastSketchSnap = snap;
    if (snap) this.showSnapPreview(snap,snapEntities);
    else this.snapHint?.clear();
    return snap?.point ?? raw;
  }

  private exactIntersectionsNear(raw:Vec2,required:readonly string[]=[],onReady=()=>{this.invalidate()},excludedEntityId?:string,skipStraightPairs=false){
    const view=this.sketchView();if(!view||!this.activeSketchID||!this.sketchPlane||!this.callbacks.sketchIntersections)return [];
    const sketchId=this.activeSketchID,versionId=view.document.versionId,documentId=view.document.id;
    const project=(p:Vec2):Vec2=>{const v=localToWorld(this.sketchPlane!,p).project(this.camera);return[(v.x+1)*this.paneSurface.clientWidth/2,(1-v.y)*this.paneSurface.clientHeight/2]};
    return this.sketchIntersections.near(`${documentId}/${versionId}/${sketchId}/${this.editContext?.occurrencePath??""}`,versionId,sketchId,raw,this.visibleSketchReferenceEntities().filter(e=>e.id!==excludedEntityId),project,(entityIds,signal)=>this.callbacks.sketchIntersections!(documentId,{versionId,sketchId,entityIds},signal),onReady,required,skipStraightPairs);
  }
  private showSnapPreview(snap: SketchSnapResult, entities = this.visibleSketchReferenceEntities()): void {
    if (!this.sketchPlane) return;
    this.snapHint ??= new SketchSnapHint();
    this.snapHint.show(this.paneSurface, snap, localToWorld(this.sketchPlane, snap.point), entities);
    this.snapHint.update(this.camera,this.paneSurface.clientWidth,this.paneSurface.clientHeight);
  }

  private clearSnapPreview(): void {
    this.intersectionTicket = this.intersectionToolTicket = "";
    this.lastSketchSnap = undefined;
    this.snapHint?.clear();
  }

  private updatePointer(x: number, y: number): void {
    const width = Math.max(this.paneSurface.clientWidth, 1);
    const height = Math.max(this.paneSurface.clientHeight, 1);
    this.pointer.set((x / width) * 2 - 1, -(y / height) * 2 + 1);
  }

  private drawPreview(points2: Vec2[], closed: boolean, plane: PlaneName | SketchPlane): void {
    this.clearPreview();
    const localPoints = closed && points2.length > 0 ? [...points2, points2[0]] : points2;
    const points = localPoints.map((point) => localToWorld(plane, point));
    const group=new THREE.Group();
    const line = makeSketchOverlayLine(points,CATIA_VISUAL_THEME.preview,2.5);
    updateHighlightLineResolution(line,this.paneSurface.clientWidth,this.paneSurface.clientHeight);
    line.renderOrder=SKETCH_FEEDBACK_ORDER.preview;group.add(line);this.preview=group;this.attachSketchPreview(group);
    this.invalidate();
  }

  private drawPointPreview(point: Vec2, plane: PlaneName | SketchPlane): void {
    this.clearPreview();
    const group=new THREE.Group();const marker = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints([localToWorld(plane, point)]),
      this.materials.sketchPoint(CATIA_VISUAL_THEME.preview),
    );
    marker.renderOrder = SKETCH_FEEDBACK_ORDER.snap;group.add(marker);this.preview=group;this.attachSketchPreview(group);
    this.invalidate();
  }

  private showSketchEditCandidate(candidate:SketchEditCandidatePreview):void {
    this.clearPreview();if(!this.sketchPlane)return;
    const group=new THREE.Group();
    const draw=(entities:SketchEntity[],color:number,dashed:boolean)=>{for(const entity of entities){
      const points=sampleSketchEntity(entity).map(point=>localToWorld(this.sketchPlane!,point));if(!points.length)continue;
      const line=points.length===1?new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),this.materials.point(color,12,false)):makeSketchOverlayLine(points,color,dashed?4:2.75,dashed);
      line.renderOrder=dashed?SKETCH_FEEDBACK_ORDER.trim:SKETCH_FEEDBACK_ORDER.preview;
      updateHighlightLineResolution(line,this.paneSurface.clientWidth,this.paneSurface.clientHeight);group.add(line);
      if (!dashed && entity.kind === "SPLINE") group.add(makeSplineControlFeedback(
        splineEditablePoints(entity).map(p => [p.x, p.y]), entity.mode ?? "FIT",
        point => localToWorld(this.sketchPlane!, point), this.materials,
        {width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight}, color, SKETCH_FEEDBACK_ORDER.preview + 3));
    }};
    draw(candidate.entities,CATIA_VISUAL_THEME.preview,false);
    draw(candidate.hitEntities,0xe05252,true);
    (candidate.dimensions??[]).forEach((dimension,index)=>{
      const renderable=makeSketchConstraintRenderable(dimension,[...candidate.entities,...candidate.dimensionEntities??[],...this.visibleSketchReferenceEntities()],point=>localToWorld(this.sketchPlane!,point),{width:this.paneSurface.clientWidth,height:this.paneSurface.clientHeight},undefined,true);
      renderable.traverse(child=>{if(child.userData.sketchDimensionLabel)child.userData.dimensionInputField=index;});group.add(renderable);
    });
    this.preview=group;this.attachSketchPreview(group);this.updateSketchParameterVisibility();this.invalidate();
  }
  private clearPreview(): void {
    if (!this.preview) return;
    this.preview.removeFromParent();
    this.disposeRenderable(this.preview);
    this.preview = undefined;
    this.invalidate();
  }

  private sketchParameterEditing=false;
  setSketchParameterEditing(editing:boolean):void {this.sketchParameterEditing=editing;this.updateSketchParameterVisibility();this.invalidate();}
  private updateSketchParameterVisibility():void {
    const field=this.sketchCommandState?.input?.fieldIndex??0;
    for(const root of [this.preview,this.referencePreview])root?.traverse(child=>{if(child.userData.sketchDimensionLabel)child.visible=!(this.sketchParameterEditing&&(child.userData.dimensionInputField??0)===field);});
  }
  private clearReferenceHover():void {
    if(!this.referenceHover)return;this.referenceHover.removeFromParent();this.disposeRenderable(this.referenceHover);this.referenceHover=undefined;this.invalidate();
  }
  private clearConstraintPreview(): void {
    if (!this.referencePreview) return;
    this.referencePreview.removeFromParent();
    this.disposeRenderable(this.referencePreview);
    this.referencePreview = undefined;
    this.invalidate();
  }

  private clearReferencePreview():void {this.clearReferenceHover();this.clearConstraintPreview();}

  private makeReferencePreview(reference: SketchGeometryRef, color: number): THREE.Object3D | undefined {
    if (!this.sketchPlane) return undefined;
    if (reference.target === "SKETCH_ORIGIN") {
      return new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([localToWorld(this.sketchPlane, [0, 0])]),
        this.materials.point(color, 15, false),
      );
    }
    if (reference.target === "SKETCH_X_AXIS" || reference.target === "SKETCH_Y_AXIS") {
      const origin = localToWorld(this.sketchPlane, [0, 0]);
      const direction = localToWorld(this.sketchPlane, reference.target === "SKETCH_X_AXIS" ? [1, 0] : [0, 1]).sub(origin);
      const line = makeSketchReferenceAxis(origin, direction, new THREE.Color(color), 4);
      updateHighlightLineResolution(line, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
      return line;
    }
    const sketchView = this.sketchView();
    if (!sketchView || !reference.entityId) return undefined;
    const entity = sketchReferenceEntities(sketchView.part?.features.find((feature) => feature.id === this.activeSketchID))
      .find((candidate) => candidate.id === reference.entityId);
    if (!entity) return undefined;
    if (entity.kind === "POINT" && entity.point) {
      return new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([localToWorld(this.sketchPlane, [entity.point.x, entity.point.y])]),
        this.materials.sketchPoint(color, 15),
      );
    }
    if (["POINT", "START", "END", "CENTER"].includes(reference.subElement)) {
      const point = sketchEntityPoint(entity, reference.subElement as "POINT" | "START" | "END" | "CENTER");
      if (point) return new THREE.Points(new THREE.BufferGeometry().setFromPoints([localToWorld(this.sketchPlane, point)]),
        this.materials.point(color, 15, false));
    }
    if(reference.subElement==="CONTROL"&&reference.controlPointIndex!==undefined&&entity.kind==="SPLINE"){
      const point=splineReferencePoint(entity,reference.controlPointIndex,reference.controlPointId);if(point)return new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([localToWorld(this.sketchPlane,point)]),this.materials.point(color,15,false));
    }
    const sampled = sampleSketchEntity(entity);
    if (sampled.length < 2) return undefined;
    const line = makeOcclusionVisibleHighlightLine(sampled.map((point) => localToWorld(this.sketchPlane!, point)), color, 4);
    updateHighlightLineResolution(line, this.paneSurface.clientWidth, this.paneSurface.clientHeight);
    return line;
  }

  private showReferencePreview(reference: SketchGeometryRef, retained: readonly SketchGeometryRef[] = [], slot?:number, hoverOverridesRetained=false): void {
    this.clearReferenceHover();
    if(hoverOverridesRetained)retained=retained.filter(item=>!(item.target===reference.target&&item.entityId===reference.entityId&&(item.subElement===reference.subElement||item.subElement==="WHOLE"||reference.subElement==="WHOLE")));
    const group = new THREE.Group();
    const same=retained.some((item)=>item.target===reference.target&&item.entityId===reference.entityId&&item.subElement===reference.subElement);
    for(const item of retained){const selected=this.makeReferencePreview(item,CATIA_VISUAL_THEME.selected);if(selected){selected.traverse(child=>child.renderOrder=SKETCH_FEEDBACK_ORDER.selected);group.add(selected);}}
    if(!same){const candidate=this.makeReferencePreview(reference,CATIA_VISUAL_THEME.hover);if(candidate){candidate.traverse(child=>child.renderOrder=SKETCH_FEEDBACK_ORDER.hover);group.add(candidate);}}

    if (group.children.length === 0) return;
    this.referenceHover = group;
    this.referenceHover.renderOrder = 0;
    this.attachSketchPreview(this.referenceHover);
    this.invalidate();
  }

  private showConstraintPreview(kind: ConstraintKind, references: readonly SketchGeometryRef[], value?: number, labelPosition?: Vec2, angleSector?:SketchConstraint["angleSector"]): void {
    this.clearConstraintPreview();
    const sketchView = this.sketchView();
    if (!this.sketchPlane || !sketchView) return;
    const feature = sketchView.part?.features.find((candidate) => candidate.id === this.activeSketchID);
    if (!feature?.sketch) return;
    const group = new THREE.Group();
    for (const reference of references) {
      const highlight = this.makeReferencePreview(reference, CATIA_VISUAL_THEME.selected);
      if (highlight){highlight.traverse(child=>child.renderOrder=SKETCH_FEEDBACK_ORDER.selected);group.add(highlight);}
    }
    const constraint: SketchConstraint = {
      id: "constraint-preview", kind, angleSector, references: [...references],
      ...(value === undefined ? {} : { value, unit: kind === "ANGLE" ? "deg" : "mm" }),
      ...(labelPosition ? { labelPosition: { x: labelPosition[0], y: labelPosition[1] } } : {}),
    };
    group.add(makeSketchConstraintRenderable(constraint, sketchReferenceEntities(feature),
      (point) => localToWorld(this.sketchPlane!, point),
      { width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight }, undefined, true));
    this.referencePreview = group;
    this.attachSketchPreview(group);this.updateSketchParameterVisibility();
    this.invalidate();
  }

  private showSketchManipulator(origin:Vec2,mode:"translate"|"rotate"|"both",changed:(value:{translation:Vec2;angle:number;origin:Vec2;finish?:boolean})=>void):void {
    if(!this.sketchPlane)return;
    if(!this.sketchManipulator){
      const notify=(finish?:boolean)=>{
        if(!this.sketchPlane||!this.sketchManipulator)return;
        const candidate=this.sketchManipulator.candidatePose(),position=worldToLocal(this.sketchPlane,candidate.position);
        const normal=localToWorld(this.sketchPlane,[1,0]).sub(localToWorld(this.sketchPlane,[0,0])).cross(localToWorld(this.sketchPlane,[0,1]).sub(localToWorld(this.sketchPlane,[0,0]))).normalize();
        const angle=2*Math.atan2(new THREE.Vector3(candidate.rotation.x,candidate.rotation.y,candidate.rotation.z).dot(normal),candidate.rotation.w);
        this.sketchManipulatorLastValue={origin:[...this.sketchManipulatorOrigin],translation:[position[0]-this.sketchManipulatorOrigin[0],position[1]-this.sketchManipulatorOrigin[1]],angle};
        this.sketchManipulator.setPreviewPose(candidate.position,candidate.rotation.clone().multiply(this.sketchManipulator.frameQuaternion()));
        this.sketchManipulatorChanged?.({...this.sketchManipulatorLastValue,finish});
      };
      this.sketchManipulator=new AssemblyManipulator(this.shaders,{
        poseChanged:()=>notify(),visualChanged:()=>this.invalidate(),dragStarted:()=>{},
        dragFinished:commit=>{if(commit&&this.sketchManipulatorLastValue)this.sketchManipulatorChanged?.({...this.sketchManipulatorLastValue,finish:true});},
        snapPivot:(x,y)=>{const point=this.sketchPoint(x,y,true);return point&&this.sketchPlane?{position:localToWorld(this.sketchPlane,point)}:undefined;},
        pivotChanged:anchor=>{if(this.sketchPlane)this.sketchManipulatorOrigin=worldToLocal(this.sketchPlane,anchor.position);},
      },true);
      this.sketchManipulator.setPlanarContrast(sceneBackgroundIsLight(this.sceneSettings));
      this.attachSketchPreview(this.sketchManipulator.root);
    }
    this.sketchManipulatorOrigin=[...origin];this.sketchManipulatorLastValue=undefined;this.sketchManipulatorChanged=changed;
    const zero=localToWorld(this.sketchPlane,[0,0]),u=localToWorld(this.sketchPlane,[1,0]).sub(zero).normalize(),v=localToWorld(this.sketchPlane,[0,1]).sub(zero).normalize();
    this.sketchManipulator.attach(localToWorld(this.sketchPlane,origin),new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u,v,u.clone().cross(v))));
    this.sketchManipulator.setPlanarMode(mode);this.invalidate();
  }
  private clearSketchManipulator():void {this.clearSnapPreview();this.sketchManipulatorChanged=undefined;this.sketchManipulator?.detach();this.invalidate();}
  private toolViewportPort(): ToolViewportPort {
    return {
      assemblySelection:(pick,remainder=[])=>{
       const view=this.view,owner=this.editContext?.view.document,scope=this.editContext?.occurrencePath??'';
       const choices=view?assemblyPublicationCandidates(view,pick,scope):[];
       if(choices.length>1){
        const generation=++this.publicationChoiceGeneration,tool=this.tools.activeToolID,revision=view?.document.versionId;
        this.callbacks.publicationChoiceRequested?.({choices,cancel:()=>{this.publicationChoiceGeneration++;this.callbacks.toolPromptChanged('装配约束：继续选择元素')},choose:chosen=>{if(this.publicationChoiceGeneration!==generation||this.tools.activeToolID!==tool||this.view?.document.versionId!==revision)return;this.tools.selectionInput([chosen,...remainder])}});
        this.callbacks.toolPromptChanged('请选择发布接口');return;
       }
       const selection=choices[0]??pick,reference=assemblyReferenceInContext(selection,owner,scope);
       return reference?{selection,reference}:undefined;
      },
      showSketchManipulator:(origin,mode,changed)=>this.showSketchManipulator(origin,mode,changed),
      clearSketchManipulator:()=>this.clearSketchManipulator(),
      sketchManipulatorPointerDown:(id,x,y)=>{this.sketchManipulator?.updateScale(this.camera,viewportMetrics(this.renderer,this.paneSurface));return this.sketchManipulator?.pointerDown(id,x,y,this.camera,this.paneSurface)??false;},
      sketchManipulatorPointerMove:(id,x,y)=>this.sketchManipulator?.pointerMove(id,x,y,this.camera,this.paneSurface)??false,
      sketchManipulatorPointerUp:(id,commit)=>this.sketchManipulator?.pointerUp(id,commit)??false,
      reportPreviewFailure:error=>this.callbacks.operationFailed?.(error),
      reportSketchFailure:(message,unknown)=>{if(this.sketchCommandState)this.setSketchCommandState({...this.sketchCommandState,error:message,phase:unknown?"unknown":"failed"});},
      sketchPoint: (x, y, refresh) => this.sketchPoint(x, y, false, refresh),
      setSketchDraftPoints: points => { this.sketchDraftPoints = [...points]; },
      snapSketchEditPoint: (point, entityId) => this.snapSketchLocalPoint(point, true, entityId),
      retrySketchIntersections:()=>this.sketchIntersections.retry(),
      sketchIntersectionAt:(x,y,ids)=>{
        const p=this.rawSketchPoint(x,y);
        if (!p) return;
        const scope=this.dimensionGestureScope(), tool=this.activeToolID;
        const ticket=JSON.stringify([scope,tool,p,ids]);
        this.intersectionToolTicket=ticket;
        const find = () => {
          const hit=this.exactIntersectionsNear(p,ids,refresh)[0];
          if (hit) this.showSnapPreview({kind:"INTERSECTION",point:hit.point,intersection:hit,distancePixels:0});
          return hit;
        };
        const refresh=()=>{
          if(ticket!==this.intersectionToolTicket || tool!==this.activeToolID || scope!==this.dimensionGestureScope() || !this.sketchPlane)return;
          const hit=find();
          if(hit && (tool==="sketch.intersection"||tool==="sketch.edit.split_intersections"))this.drawPointPreview(hit.point,this.sketchPlane);
        };
        return find();
      },
      sketchSnapReference: ():CapturedSketchReference|undefined => {
        const snap=this.lastSketchSnap;
        if(!snap)return undefined;
        if (snap.axis) {
          const ref:SketchGeometryRef = {target:snap.axis,subElement:"DIRECTION"};
          return {...ref,capture:{kind:"POINT_ON_OBJECT",references:[ref]}};
        }
        if (snap.intersection) {
          const external=this.sketchView()?.part?.features.find(f=>f.id===this.activeSketchID)?.sketch?.externalGeometry;
          const refs=snap.intersection.references.map(ref=>ref.entityId && external?.some(e=>e.id===ref.entityId)
            ? {...ref,target:"EXTERNAL" as const} : ref);
          return {...refs[0],capture:{kind:"POINT_ON_OBJECT",references:refs}};
        }
        if(snap.kind==="ORIGIN"){const ref={target:"SKETCH_ORIGIN" as const,subElement:"POINT" as const};return {...ref,capture:{kind:"COINCIDENT",references:[ref]}};}
        if(snap.entityId) {
          const feature=this.sketchView()?.part?.features.find(f=>f.id===this.activeSketchID),entity=this.visibleSketchReferenceEntities().find(e=>e.id===snap.entityId);
          const target=feature?.sketch?.externalGeometry?.some(e=>e.id===snap.entityId)?"EXTERNAL":"ENTITY";
          const point=["POINT","START","END","CENTER","CONTROL"].includes(snap.subElement??"");
          const ref:SketchGeometryRef={target,entityId:snap.entityId,subElement:point?snap.subElement!:"WHOLE",...(snap.subElement==="START"&&entity?.startPointId?{pointId:entity.startPointId}:snap.subElement==="END"&&entity?.endPointId?{pointId:entity.endPointId}:{}),...(snap.subElement==="CONTROL"?{controlPointIndex:snap.controlPointIndex,controlPointId:snap.controlPointId}:{})};
          if(point)return {...ref,capture:{kind:"COINCIDENT",references:[ref]}};
          if(entity&&["LINE","CIRCLE","ARC","ELLIPSE","ELLIPTICAL_ARC"].includes(entity.kind))return {...ref,capture:{kind:snap.kind==="MIDPOINT"&&entity.kind==="LINE"?"MIDPOINT":"POINT_ON_OBJECT",references:[ref]}};
        }
        return undefined;
      },
      sketchPlacementPoint: (x, y) => this.rawSketchPoint(x, y) ?? null,
      showPolylinePreview: (points, closed = false) => {
        if (this.sketchPlane) this.drawPreview(points, closed, this.sketchPlane);
        if (this.activeToolID==="sketch.line" && this.lastSketchSnap?.axis && points.length===2)
          this.showSnapPreview({...this.lastSketchSnap,point:points[1]});
      },
      showSplineControlPreview: (points, mode) => {
        if (!this.preview || !this.sketchPlane) return;
        this.preview.add(makeSplineControlFeedback(points, mode, point => localToWorld(this.sketchPlane!, point),
          this.materials, {width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight},
          CATIA_VISUAL_THEME.preview, SKETCH_FEEDBACK_ORDER.preview + 3));
        this.invalidate();
      },
      showPointPreview: (point,options) => {
        if(options?.clearSnap)this.clearSnapPreview();
        if (this.sketchPlane) this.drawPointPreview(point, this.sketchPlane);
      },
      showReferenceDimensions: (geometry) => {
        if(!this.preview||!this.sketchPlane)return;
        const dimensions=sketchReferenceDimensions(geometry);
        // Keep temporary readings away from the snap marker at any zoom.
        if(this.lastSketchSnap && this.snapHint && dimensions.length===1 && ["sketch.point","sketch.line","sketch.circle"].includes(this.activeToolID)){
          this.snapHint.showReading(dimensions[0].text);
          return;
        }
        for(const dimension of dimensions){const label=makeConstraintDimensionLabel(dimension.text,point=>localToWorld(this.sketchPlane!,point),undefined,"preview");
          label.position.copy(localToWorld(this.sketchPlane,dimension.position));label.renderOrder=31;this.preview.add(label);}
        this.invalidate();
      },
      clearToolPreview: (keepSnap) => {this.clearPreview();this.clearDimensionDefinitionPreview();if (!keepSnap) this.clearSnapPreview();},
      commitSketchOperations: (operations,intent) => {const result=this.commitSketchOperations(operations,intent);void result.catch(()=>{});return result;},
      setSketchCommandState: state=>this.setSketchCommandState(state),
      isFeatureSelectionActive:()=>!!this.featureSelection,
      sketchEntityAt:(x,y)=>this.sketchEntitySelectionAt(x,y),
      hasActiveSketch: () => Boolean(this.sketchPlane && this.activeSketchID),
      sketchReferenceAt: (x, y, kind, retained,allowed) => this.sketchReferenceAt(x, y, kind, retained,allowed),
      showReferencePreview: (reference, retained) => this.showReferencePreview(reference, retained),
      showConstraintPreview: (kind, references, value, labelPosition,angleSector) => this.showConstraintPreview(kind, references, value, labelPosition,angleSector),
      measureDimension: (kind, references,angleSector) => {
        const sketchView = this.sketchView();
        const sketch = sketchView?.part?.features.find((feature) => feature.id === this.activeSketchID)?.sketch;
        const feature = sketchView?.part?.features.find((candidate) => candidate.id === this.activeSketchID);
        return sketch && feature ? measureSketchDimension(kind, references, sketchReferenceEntities(feature),angleSector) : undefined;
      },
      requestDimensionCreation: (kind, references, value, unit, labelPosition, x, y,angleSector) => {
        if (!this.activeSketchID || !isDimensionConstraintKind(kind)) return;
        this.callbacks.dimensionCreateRequested({ mode: "create", featureId: this.activeSketchID, kind,
          references: [...references], labelPosition, value, unit, x, y,angleSector });
      },
      beginDimensionDrag: (x, y, selection) => this.beginDimensionDrag(x, y, selection),
      revealSketchConstraint: selection => this.callbacks.revealSketchConstraint(selection),
      updateDimensionDrag: (x, y) => this.updateDimensionDrag(x, y),
      finishDimensionDrag: () => this.finishDimensionDrag(),
      cancelDimensionDrag: () => this.cancelDimensionDrag(),
      editDimensionAt: (x, y, selection) => this.editDimensionAt(x, y, selection),
      clearReferencePreview: () => this.clearReferencePreview(),
      clearReferenceHover:()=>this.clearReferenceHover(),
      clearInteractionSelection:()=>{this.select(null,true);this.preselect(null,true);this.clearReferencePreview();this.clearSnapPreview();},
      setToolPrompt: (prompt) => this.callbacks.toolPromptChanged(prompt),
      finishToolUse: (exit) => {
        if(exit){this.tools.activate("select");return;}
        if(this.sketchCommitPending){this.deferredToolFinish={toolId:this.tools.activeToolID??"select"};return;}
        this.callbacks.toolUseCompleted();
      },
      selectionAt: (x, y) => this.hitTest(x, y, true),
      cancelReconnect:()=>{this.reconnectQueue=[]},
      reconnectProgress:()=>{
        const id=this.reconnectQueue[0];
        if(!id)return;
        const sketch=this.sketchView()?.part?.features.find(f=>f.id===this.activeSketchID)?.sketch;
        const source=sketch?.externalGeometry?.find(e=>e.id===id);
        const section=source?.projectionKind==="SECTION";
        return {count:this.reconnectQueue.length,section,name:(source?.name||"所选投影")+(section?" 的截面来源面":"")};
      },
      commitExternalProjection: async (selection,mode) => {
        if (!this.activeSketchID || !selection.versionId) return;
        const externalID = this.reconnectQueue[0] ?? randomUUID();
        const type = this.reconnectQueue[0] ? "RECONNECT_EXTERNAL_GEOMETRY" as const : "ADD_EXTERNAL_GEOMETRY" as const;
        const scope=this.sketchView();if(!scope||(selection.ownerDocumentId??selection.documentId)!==scope.document.id||(selection.occurrencePath??"")!==(this.editContext?.occurrencePath??"")||selection.versionId!==scope.document.versionId)throw new Error("投影引用不属于当前草图的文档、Revision 或 occurrence");
        let source:Partial<import("../types").SketchOperation>;
        if(selection.kind==="axis"||selection.kind==="axis-system"||selection.kind==="datum-point"||selection.kind==="reference-point"){
          const ref:import("../types").DatumReference={kind:selection.kind==="axis"?(selection.axis==="DATUM"?"AXIS":"AXIS_SYSTEM"):"POINT",entityId:selection.entityId,...(selection.kind==="axis"&&selection.axis!=="DATUM"?{axis:selection.axis}:{})};source={datumReference:ref};
        }else if(selection.kind==="edge"||selection.kind==="vertex"||selection.kind==="face")source={geometryKey:selection.geometryKey,topologyId:selection.topologyId,topologyKind:selection.kind.toUpperCase() as "EDGE"|"VERTEX"|"FACE"};else throw new Error("投影来源不支持");
        const result=await this.commitSketchOperations([{...source,type,mode,externalId:externalID,sourceVersionId:selection.versionId} as import("../types").SketchOperation]);
        if(this.reconnectQueue[0]===externalID)this.reconnectQueue.shift();
        return result;
      },
      currentModifiers:()=>this.input.getState().modifiers,
      currentSketchReferenceEntities:()=>this.visibleSketchReferenceEntities(),
      showSketchDefinitionCandidate:(operations,entities,source)=>{if(this.activeSketchID)this.showSketchDefinitionCandidate(this.activeSketchID,operations,entities,source)},
      previewSketchOperations:async(operations,signal)=>{
        const featureId=this.activeSketchID,scope=this.sketchView()?.document;
        if(!featureId||!scope||!this.callbacks.sketchPreview)throw new Error("草图权威预览不可用");
        const preview=await this.callbacks.sketchPreview(featureId,operations,signal);
        const candidate=preview.sketchCandidates?.find(candidate=>candidate.featureId===featureId);
        if(preview.baseVersionId!==scope.versionId||!candidate)throw new Error("草图候选已失效或无法求值");
        return {featureId,versionId:preview.baseVersionId,previewId:preview.previewId,entities:candidate.entities};
      },
      currentSketchConstraints: () => this.sketchView()?.part?.features.find(feature=>feature.id===this.activeSketchID)?.sketch?.constraints ?? [],
      currentSketchDeletableEntities:()=>this.visibleSketchDeletionEntities(),
      currentSketchEntities: () => this.visibleSketchReferenceEntities().filter(entity=>!this.sketchView()?.part?.features.find(feature=>feature.id===this.activeSketchID)?.sketch?.externalGeometry?.some(external=>external.id===entity.id)),
      currentSketchIdentity: () => {const view=this.sketchView();return view&&this.activeSketchID?{documentId:view.document.id,versionId:view.document.versionId,sketchId:this.activeSketchID,occurrencePath:this.editContext?.occurrencePath,contextKey:viewContextKey(view),rootDocumentId:view.contextProduct?.document.id??view.document.id}:undefined;},
      currentProjectionScope:()=>{const view=this.sketchView();return view?projectionScopeForView(view,this.editContext?.occurrencePath):undefined;},
      showSketchEditCandidate:candidate=>this.showSketchEditCandidate(candidate),
      showSketchEntityPreview: (entities) => {
        this.clearPreview();if(!this.sketchPlane)return;
        const group=new THREE.Group();
        for(const entity of entities){const points=sampleSketchEntity(entity).map(point=>localToWorld(this.sketchPlane!,point));
          if(!points.length)continue;
          const primitive=entity.kind==="POINT"?new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),this.materials.sketchPoint(CATIA_VISUAL_THEME.preview)):
            makeSketchOverlayLine(points,CATIA_VISUAL_THEME.preview,2.75,entity.role==="CONSTRUCTION");
          primitive.renderOrder=SKETCH_FEEDBACK_ORDER.preview;updateHighlightLineResolution(primitive,this.paneSurface.clientWidth,this.paneSurface.clientHeight);group.add(primitive);
          if (entity.kind === "SPLINE") group.add(makeSplineControlFeedback(
            splineEditablePoints(entity).map(p => [p.x, p.y]), entity.mode ?? "FIT", point => localToWorld(this.sketchPlane!, point),
            this.materials, {width: this.paneSurface.clientWidth, height: this.paneSurface.clientHeight},
            CATIA_VISUAL_THEME.preview, SKETCH_FEEDBACK_ORDER.preview + 3));
        }
        this.preview=group;this.attachSketchPreview(group);this.invalidate();
      },
      currentSelections: () => [...this.selected],
      retainSelections: (selections,source="command") => this.selectMany(selections.map(selection=>{
        const scope=this.sketchView()?.document;
        if(selection.kind!=="visual"||selection.featureId!==this.activeSketchID||(selection.ownerDocumentId??selection.documentId??scope?.id)!==scope?.id||(selection.occurrencePath??"")!==(this.editContext?.occurrencePath??""))return selection;
        const entity=this.visibleSketchReferenceEntities().find(entity=>entity.id===selection.entityId);
        return entity?this.sketchEntitySelection(entity):selection;
      }),true,source),
      currentSelectionSource:()=>this.selectionSource,
      consumeActivationSelection:()=>{this.selectionSource="command";},
      currentLengthUnit:()=>this.sketchLengthUnit,
      projectSketchPoint:point=>{
        if(!this.sketchPlane)return undefined;
        const p=localToWorld(this.sketchPlane,point).project(this.camera);
        return [(p.x+1)*this.paneSurface.clientWidth/2,(1-p.y)*this.paneSurface.clientHeight/2];
      },
      requestAssemblyConstraint: (kind, references,members) => this.callbacks.assemblyConstraintRequested(kind, references,members),
      moveManipulatorPointerDown: (pointerId, x, y) => {
        const handled=!this.moveFinalization&&!this.moveCommitPending&&!this.moveInteraction.hasUncommittedFinal&&this.moveManipulator.pointerDown(pointerId, x, y, this.camera, this.paneSurface);
        if(handled)this.preselect(null,true); // pivot drags do not start a solve session
        return handled;
      },
      moveManipulatorPointerMove: (pointerId, x, y) => this.moveManipulator.pointerMove(pointerId, x, y, this.camera, this.paneSurface),
      moveManipulatorPointerUp: (pointerId, commit) => {
        this.manipulatorSnapCache.cancelPending();this.snapInput=undefined;
        const handled=this.moveManipulator.pointerUp(pointerId,commit);
        if(!commit&&!handled)this.cancelMovePreviewGesture(); // Esc/blur after pointerup while final solve is pending
        return handled;
      },
    };
  }

  private sketchReferenceAt(x: number, y: number, kind: SketchReferencePickKind, retained?: SketchGeometryRef,allowed?:(reference:SketchGeometryRef)=>boolean) {
    const sketchView = this.sketchView();
    if (!this.sketchPlane || !sketchView) return null;
    const width = Math.max(this.paneSurface.clientWidth, 1);
    const height = Math.max(this.paneSurface.clientHeight, 1);
    const screen = (point: Vec2) => {
      const projected = localToWorld(this.sketchPlane!, point).project(this.camera);
      return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 };
    };
    const feature = sketchView.part?.features.find((candidate) => candidate.id === this.activeSketchID);
    const entities = this.visibleSketchReferenceEntities();
    const origin = localToWorld(this.sketchPlane, [0, 0]);
    const extents = ([[1, 0], [0, 1]] as Vec2[]).map(axis => {
      const ends = sketchAxisEndpoints(this.camera, origin, localToWorld(this.sketchPlane!, axis).sub(origin), width, height);
      return ends ? ends[1].distanceTo(origin) : 0;
    }) as Vec2;
    const reference = resolveSketchReference({ x, y }, entities, screen, kind, 12, extents, retained,allowed);
    if (!reference) return null;
    if (reference.entityId && feature?.sketch?.externalGeometry?.some((external) => external.id === reference.entityId)) reference.target = "EXTERNAL";
    const captureKind = reference.target === "SKETCH_ORIGIN" ? "ORIGIN"
      : reference.subElement === "START" || reference.subElement === "END" ? "ENDPOINT"
      : reference.subElement === "CENTER" ? "CENTER" : reference.subElement === "POINT" ? "POINT" : "CURVE";
    // Explicit role picking is independent of automatic snapping preferences.
    return reference;
  }

  private emitDebugState(): void {
    if (this.disposed) return;
    this.callbacks.debugStateChanged?.({
      input: this.input.getState(), activeTool: this.activeToolID,
      navigationProfile: this.navigationProfile, navigationAction: this.navigation.activeAction,
      selectionKeys: (this.featureSelection?.selections??this.selected).map(selectionKey),
      datumPreview: this.datumPreview?.axis ? {kind:"axis",origin:this.datumPreview.axis.origin,direction:this.datumPreview.axis.direction} : this.datumPreview?.plane ? {kind:"plane",origin:this.datumPreview.plane.origin,direction:this.datumPreview.plane.normal} : undefined,
      featureSelection: this.featureSelection?{role:this.featureSelection.role,count:this.featureSelection.selections.length,overlays:this.selectedOverlays.length}:undefined,
      highlightedVisible: [...this.highlightedRoots].filter((root) => {
        for (let object: THREE.Object3D | null = root; object; object = object.parent) if (!object.visible) return false;
        return true;
      }).length,
      navigation: this.navigation.snapshot, hudScreen: this.navigationHUD.screenPosition,
      viewTransitionActive: this.viewTransition.active,
      sceneGrid:this.sceneGridDisplay,
    });
  }

  private updateNavigationHUD(snapshot = this.navigation.snapshot): void {
    this.navigationHUD.update(
      snapshot,
      this.camera,
      this.paneSurface.clientWidth,
      this.paneSurface.clientHeight,
      sceneBackgroundIsLight(this.sceneSettings),
    );
  }

  private applyHighlight(object: THREE.Object3D, state: "default" | "hover" | "selected" | "context"): void {
    if(object.userData.booleanRegion){
      const material=(object as THREE.Mesh).material as THREE.MeshPhongMaterial;
      material.color.set(state==='selected'?CATIA_VISUAL_THEME.selected:state==='hover'?CATIA_VISUAL_THEME.hover:object.userData.booleanRegionColor);
      material.opacity=state==='selected'?0.9:state==='hover'?0.6:object.userData.booleanRegionOpacity;
      return;
    }
    this.materials.setInteractionState(object, state);
    object.traverse((child) => {
      if(child.userData.sketchEntityOverlay&&"isLine2" in child){
        child.userData.sketchBaseOrder??=child.renderOrder;
        child.renderOrder=state==="selected"?SKETCH_FEEDBACK_ORDER.selected:
          state==="hover"?SKETCH_FEEDBACK_ORDER.hover:child.userData.sketchBaseOrder;
      }
      const material = (child as THREE.Mesh).material;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.opacity = state === "selected" ? 0.28 : state === "hover" ? 0.18 : 0.075;
      } else if (material instanceof THREE.LineBasicMaterial) {
        material.userData.baseColor ??= material.color.getHex();
        material.color.setHex(state === "selected" ? CATIA_VISUAL_THEME.selected : state === "hover" ? CATIA_VISUAL_THEME.hover : Number(material.userData.baseColor));
      } else if (material instanceof THREE.PointsMaterial) {
        material.userData.baseColor ??= material.color.getHex();
        material.color.setHex(state === "selected" ? CATIA_VISUAL_THEME.selected : state === "hover" ? CATIA_VISUAL_THEME.hover : Number(material.userData.baseColor));
      }
    });
  }

  private fittedView(camera=this.camera.clone(),target=this.navigation.target.clone()):SavedView {
    const restore=this.detailFocused?this.isolateDetail():undefined;
    const box = this.visibleContentBounds();
    restore?.();
    if (box.isEmpty()||box.getSize(new THREE.Vector3()).length()<1e-9) box.setFromCenterAndSize(box.isEmpty()?new THREE.Vector3():box.getCenter(new THREE.Vector3()), new THREE.Vector3(180, 180, 100));
    if(camera instanceof THREE.PerspectiveCamera)fitPerspectiveView(camera,target,box);
    else fitOrthographicView(camera,target,box);
    return saveView(camera,target);
  }

  private frameContent(animate=false): void {
    const destination=this.fittedView();
    if(animate){this.animateView(destination);return;}
    this.viewTransition.cancel();this.navigation.cancel();
    restoreView(this.camera,this.navigation.target,destination);
    this.navigation.syncCamera(false);
  }

  private captureDocumentView(): void {
    if (!this.view || !this.documentSessions)return;
    const id=this.view.document.id,main=this.detailFocused?this.otherPane:undefined;
    this.documentSessions.write(id,documentCameraState,captureDocumentCamera(main?.camera??this.camera,main?.target??this.navigation.target,this.detailFocused?undefined:this.sketchReturnView));
    if(this.partition&&this.otherPane){
      const peer=this.detailFocused?undefined:this.otherPane;
      this.documentSessions.write(id,detailCamera,{path:this.partition.path.canonical,documentId:this.partition.documentId,camera:captureDocumentCamera(peer?.camera??this.camera,peer?.target??this.navigation.target)});
    }
  }
  captureMotionViewpoint():import('../cad/assembly/motion-study').MotionViewpoint {
    const canonical=convertProjection(this.camera,this.navigation.target,"ORTHOGRAPHIC",this.paneSurface.clientWidth/Math.max(1,this.paneSurface.clientHeight));
    const {sketchReturn:_,projection:__,fov:___,...state}=captureDocumentCamera(canonical,this.navigation.target);
    return state;
  }
  previewMotionViewpoint(state:import('../cad/assembly/motion-study').MotionViewpoint):void {
    this.viewTransition.cancel();
    restoreDocumentCamera(this.camera,this.navigation.target,state,this.paneSurface.clientWidth/Math.max(1,this.paneSurface.clientHeight));
    this.navigation.syncCamera(false);this.invalidate();
  }

  private updateCameraClipping(box?: THREE.Box3): void {
    const bounds = (box ?? this.contentBounds).clone();
    // A sketch can exist without a solid. Include its geometry and fixed-pixel
    // references, otherwise zooming produces a far plane in front of the sketch.
    for (const root of [this.helpers, this.sketchContext, this.preview, this.referencePreview, this.referenceHover, this.dimensionDefinitionPreview,this.commandPreview,this.repairComparisonGroup]) {
      if (!root) continue;
      root.updateMatrixWorld(true);
      root.traverseVisible(object => {
        const geometry = (object as THREE.Mesh).geometry;
        if (!geometry) return;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (geometry.boundingBox) bounds.union(geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
      });
    }
    if (this.sketchPlane) bounds.expandByPoint(localToWorld(this.sketchPlane, [0, 0]));
    if (bounds.isEmpty()) bounds.expandByPoint(this.navigation.target);
    if(this.booleanRegionLayer){this.booleanRegionLayer.updateMatrixWorld(true);for(const {mesh} of this.booleanRegionBindings)if(mesh.visible)bounds.union(new THREE.Box3().setFromObject(mesh));}
    if (this.commandPreview) bounds.union(new THREE.Box3().setFromObject(this.commandPreview));
    if(this.profileRegionOverlay?.visible)bounds.union(new THREE.Box3().setFromObject(this.profileRegionOverlay));
    if(this.repairComparisonGroup?.visible)bounds.union(new THREE.Box3().setFromObject(this.repairComparisonGroup));
    if(this.camera instanceof THREE.PerspectiveCamera)updatePerspectiveClipping(this.camera,this.navigation.target,bounds,()=>{
      const canvas=this.paneSurface;
      const hit=this.navigationPicker.pickSurface(canvas.clientWidth/2,canvas.clientHeight/2);
      return hit?.point.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new THREE.Vector3()));
    });
    else updateOrthographicClipping(this.camera, bounds);
  }

  // The canvas is shared. The overlay surface supplies CSS metrics to tools
  // that expect a local viewport, including the manipulator drag plane.
  private readonly overlaySurface = document.createElement("div");
  private get paneSurface() {
    return this.overlaySurface ?? this.renderer.domElement;
  }
  private partition?: DetailPane;
  private detailFocused = false;
  private otherPane?: { camera: CadCamera; target: THREE.Vector3 };
  private detailLease?: () => void;
  private detailPose?: THREE.Matrix4;
  // Keep the camera relative to the observed root while retaining the exact
  // host-space transforms for picking, measurements and downstream commands.
  private occurrencePose() {
    const path = this.partition?.path.canonical;
    if (!path) return;
    const top = this.instanceGroups.get(path.split("/")[0]);
    if (!top) return;
    top.updateWorldMatrix(true, false);
    if (!path.includes("/")) return top.matrixWorld.clone();
    const local = top.children.find((o) => o.userData.occurrencePath === path);
    if (local) {
      local.updateWorldMatrix(true, false);
      return local.matrixWorld.clone();
    }
    const scope = this.view?.referenceDisplayScopes?.find((s) => s.instancePath.canonical === path);
    if (scope)
      return new THREE.Matrix4().compose(
        new THREE.Vector3().fromArray(scope.translation),
        new THREE.Quaternion().fromArray(scope.rotation),
        new THREE.Vector3(1, 1, 1),
      );
  }
  private followDetail() {
    if (!this.otherPane) return;
    const pose = this.occurrencePose();
    if (!pose) return;
    if (this.detailPose && !pose.equals(this.detailPose)) {
      if (this.detailFocused) {
        followOccurrence(this.camera, this.navigation.target, this.detailPose, pose);
        this.navigation.syncCamera(false);
      } else followOccurrence(this.otherPane.camera, this.otherPane.target, this.detailPose, pose);
    }
    this.detailPose = pose;
  }
  private paneRectangle(detail = this.detailFocused) {
    return paneRect(
      Math.max(1, this.host.clientWidth),
      Math.max(1, this.host.clientHeight),
      this.partition,
      detail,
    );
  }
  private syncPaneSize() {
    const rect = this.paneRectangle();
    Object.assign(this.paneSurface.style, {
      position: "absolute",
      pointerEvents: "none",
      overflow: "hidden",
      left: rect.x + "px",
      top: rect.y + "px",
      width: rect.clientWidth + "px",
      height: rect.clientHeight + "px",
    });
    resizeCamera(this.camera, rect.clientWidth / rect.clientHeight);
    if (this.otherPane) {
      const peer = this.paneRectangle(!this.detailFocused);
      resizeCamera(this.otherPane.camera, peer.clientWidth / peer.clientHeight);
    }
    this.renderer.domElement.dataset.pane = this.detailFocused ? "detail" : "main";
    this.updateNavigationHUD();
    this.invalidate();
  }
  private detailRoots() {
    const root = this.partition?.path.canonical;
    if (!root) return this.content.children;
    const group = this.instanceGroups.get(root.split("/")[0]);
    return group?.visible ? group.children.filter((c) => within(c.userData.occurrencePath, root)) : [];
  }
  private isolateDetail() {
    const root = this.partition?.path.canonical;
    const hidden: THREE.Object3D[] = [];
    if (root) {
      const top = this.instanceGroups.get(root.split("/")[0]);
      const hide = (o: THREE.Object3D) => {
        if (o.visible) {
          o.visible = false;
          hidden.push(o);
        }
      };
      for (const group of this.content.children) if (group !== top) hide(group);
      for (const child of top?.children ?? []) if (!within(child.userData.occurrencePath, root)) hide(child);
      if (!within(this.editContext?.occurrencePath, root)) {
        hide(this.helpers);
        hide(this.sketchContext);
        if (this.commandPreview) hide(this.commandPreview);
        for (const preview of [this.sketchPreviewLayer, this.preview, this.referencePreview, this.referenceHover, this.dimensionDefinitionPreview]) {
          if (preview) hide(preview);
        }
        for (const overlay of [...this.selectedOverlays, ...this.preselectedOverlays])
          if (overlay.parent === this.scene) hide(overlay);
      }
    }
    return () => {
      for (const group of hidden) group.visible = true;
    };
  }
  private renewDetail() {
    const pane = this.partition,
      view = this.view;
    if (!pane || !view || view.document.id !== pane.path.rootDocumentId) return;
    const path = pane.path.canonical;
    const members = view.resolvedInstances?.filter((r) => within(r.occurrencePath, path)) ?? [];
    const keys = new Set(members.map((r) => r.geometryKey));
    const lease = this.visuals.acquire([view], (artifact) => keys.has(artifact.geometryKey));
    this.detailLease?.();
    this.detailLease = lease;
    if (this.otherPane) return;
    const camera = this.camera.clone(),
      target = new THREE.Vector3(),
      rect = this.paneRectangle(true);
    resizeCamera(camera, rect.clientWidth / rect.clientHeight);
    this.detailPose = this.occurrencePose();
    const saved = this.documentSessions?.read(view.document.id, detailCamera);
    if (saved?.path === path && saved.documentId === pane.documentId) {
      restoreDocumentCamera(camera, target, saved.camera, rect.clientWidth / rect.clientHeight);
    } else {
      const restore = this.isolateDetail();
      try {
        standardView(camera, target, "ISO");
        if (this.detailPose) orientInOccurrence(camera, target, this.detailPose);
        this.fittedView(camera, target);
      } finally {
        restore();
      }
    }
    this.otherPane = { camera, target };
    if (pane.maximized) this.focusDetail(true);
  }
  setPartition(pane?: DetailPane) {
    const previous = this.partition;
    if (previous === pane) return;
    this.input.cancelCapturedGesture();
    this.finishPeerNavigation();
    if (!pane || previous?.documentId !== pane.documentId || !previous || !matchesPath(previous.path, pane.path)) {
      if (this.activeSketchID && this.detailFocused && this.otherPane)
        this.sketchReturnView = saveView(this.otherPane.camera, this.otherPane.target);
      this.focusDetail(false);
      this.detailPose = undefined;
      this.detailLease?.();
      this.detailLease = undefined;
      this.otherPane = undefined;
    }
    this.partition = pane;
    if (pane && !this.otherPane) this.renewDetail();
    if (pane?.maximized) this.focusDetail(true);
    this.syncPaneSize();
  }
  focusDetail(detail: boolean) {
    if (!this.otherPane || this.detailFocused === detail) return;
    this.viewTransition.cancel();
    this.navigation.cancel();
    const { camera, target } = this.otherPane;
    this.otherPane = { camera: this.camera, target: this.navigation.target.clone() };
    this.camera = camera;
    this.navigation.target.copy(target);
    this.detailFocused = detail;
    this.navigation.setCamera(camera);
    this.viewTransition.setCamera(camera);
    this.navigation.syncCamera(false);
    this.syncPaneSize();
    this.preselect(null, true);
  }
  private returnAfterNavigation?: boolean;
  private ignoredPointer?: number;
  private finishPeerNavigation() {
    const previous = this.returnAfterNavigation;
    this.returnAfterNavigation = undefined;
    if (previous !== undefined && !this.disposed) this.focusDetail(previous);
  }
  private routePane = (event: PointerEvent | WheelEvent) => {
    // A rejected press must not synthesize a new down when the pointer
    // crosses the divider, or deliver an unmatched release to a tool.
    if ("pointerId" in event && this.ignoredPointer === event.pointerId) {
      if (event.type === "pointerdown" || (event.type === "pointermove" && !event.buttons))
        this.ignoredPointer = undefined;
      else {
        if (!event.buttons) this.ignoredPointer = undefined;
        event.stopImmediatePropagation();
        return;
      }
    }
    if (event.type === "pointerup" || event.type === "pointercancel") return;
    if (!this.partition || !this.otherPane) return;
    if ("pointerId" in event && this.renderer.domElement.hasPointerCapture(event.pointerId)) return;
    const bounds = this.renderer.domElement.getBoundingClientRect(),
      rect = this.paneRectangle(true);
    const detail = event.clientX - bounds.left >= rect.x && event.clientY - bounds.top >= rect.y;
    if (detail === this.detailFocused) return;
    const owned = !!this.activeSketchID || this.activeToolID !== "select" || !!this.featureSelection;
    if (
      event.type === "pointermove" ||
      this.navigation.activeAction !== "none" ||
      this.moveManipulator.isDragging() ||
      (event.type === "pointerdown" && owned && event.button !== 1)
    ) {
      if (event.type === "pointerdown" && "pointerId" in event) this.ignoredPointer = event.pointerId;
      event.stopImmediatePropagation();
      return;
    }
    // A middle-button navigation gesture can borrow the other camera.
    // The command keeps its original pane after release, cancel or blur.
    if (event.type === "pointerdown" && owned) this.returnAfterNavigation = this.detailFocused;
    this.focusDetail(detail);
  };
  private setPaneScissor(detail: boolean) {
    const r = this.paneRectangle(detail),
      bottom = this.host.clientHeight - r.y - r.clientHeight;
    this.renderer.setViewport(r.x, bottom, r.clientWidth, r.clientHeight);
    this.renderer.setScissor(r.x, bottom, r.clientWidth, r.clientHeight);
    this.renderer.setScissorTest(true);
    return r;
  }
  private drawOtherPane() {
    const peer = this.otherPane;
    if (!peer || this.partition?.maximized) return;
    const detail = !this.detailFocused;
    const { clientWidth: w, clientHeight: h } = this.setPaneScissor(detail);
    const restore = detail ? this.isolateDetail() : undefined;
    const camera = peer.camera;
    const decorations = [this.groundGrid.object, this.worldGrid.object, this.sketchGrid.object].filter(
      (x) => x.visible,
    );
    for (const o of decorations) o.visible = false;
    try {
      const box = this.visibleContentBounds();
      if (!box.isEmpty()) {
        if (camera instanceof THREE.PerspectiveCamera) updatePerspectiveClipping(camera, peer.target, box);
        else updateOrthographicClipping(camera, box);
      }
      // Camera-dependent geometry and the directional shadow map must agree
      // with this pane's visible occurrence set, even when it has no focus.
      this.updateScreenStableReferences(camera, {
        cssWidth: w, cssHeight: h, devicePixelRatio: this.renderer.getPixelRatio(),
      });
      this.scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      this.scenePresentation.prepareShadows(camera);
      updateScreenLines(this.scene, camera, w, h);
      for (const root of [...this.selectedOverlays, ...this.preselectedOverlays])
        root.traverse((o) => o.userData.cadUpdateContour?.(camera));
      this.materials.surfaceDepth.render(
        this.renderer,
        this.scene,
        camera,
        this.sceneSettings.ambientOcclusion && !this.sketchPlane && this.solidDisplay.mode === "shaded",
        this.sceneSettings.aoIntensity,
        true,
      );
      this.renderer.clear(true, true, true);
      this.background.render(this.renderer);
      this.renderer.clearDepth();
      this.renderer.render(this.scene, camera);
    } finally {
      for (const o of decorations) o.visible = true;
      restore?.();
    }
  }
  viewportStatistics() {
    const surfaces = new Set([...this.solidBindings.values()].map((v) => v.mesh.geometry));
    return {
      ...this.visuals.statistics(),
      panes: this.otherPane ? 2 : 1,
      active: this.detailFocused ? "detail" : "main",
      surfaces: surfaces.size,
      bvh: new Set([...surfaces].map((g) => g.boundsTree).filter(Boolean)).size,
      gpuGeometries: this.renderer.info.memory.geometries,
      current: captureDocumentCamera(this.camera, this.navigation.target),
      other: this.otherPane && captureDocumentCamera(this.otherPane.camera, this.otherPane.target),
    };
  }
  private resize(): void {
    const width = Math.max(this.host.clientWidth, 1);
    const height = Math.max(this.host.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.syncPaneSize();
    for (const overlay of [...this.preselectedOverlays, ...this.selectedOverlays]) {
      updateHighlightLineResolution(overlay, width, height);
    }
    for(const root of [this.helpers,this.preview,this.referencePreview,this.referenceHover,this.dimensionDefinitionPreview])if(root)updateHighlightLineResolution(root,width,height);
    this.updateNavigationHUD();
    this.invalidate();
  }

  private refreshContentBounds(): void {
    this.contentBounds.setFromObject(this.content);
  }

  private visibleContentBounds(): THREE.Box3 {
    const bounds = new THREE.Box3();
    this.content.updateMatrixWorld(true);
    this.content.traverseVisible((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
      for(let reference:THREE.Object3D|null=object;reference&&reference!==this.content;reference=reference.parent){
        if(this.screenStableReferences.has(reference)){
          // Fixed-pixel helpers retain a meaningful origin, but their current
          // zoom-dependent drawn length must not change the next Fit result.
          bounds.expandByPoint(reference.getWorldPosition(new THREE.Vector3()));return;
        }
      }
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (geometry.boundingBox) bounds.union(geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
    });
    // Root Part references live in helpers rather than the B-Rep content.
    // Their finite point positions participate in Fit; screen-sized planes
    // and axes must not expand the frame with their zoom-dependent glyphs.
    this.helpers.updateMatrixWorld(true);
    this.helpers.traverseVisible(object=>{
      if(object.userData.kind==='reference-point')bounds.expandByPoint(object.getWorldPosition(new THREE.Vector3()));
    });
    if (this.commandPreview?.visible) bounds.union(new THREE.Box3().setFromObject(this.commandPreview));
    return bounds;
  }

  private visibleContentCenter(): THREE.Vector3 {
    const bounds = this.visibleContentBounds();
    return bounds.isEmpty() ? this.navigation.target.clone() : bounds.getCenter(new THREE.Vector3());
  }

  private disposeGroup(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      this.disposeRenderable(child);
    }
  }

  private disposeRenderable(root: THREE.Object3D): void {
    root.traverse((object) => {
      const renderable = object as THREE.Mesh;
      if(typeof object.userData.cadGeometryRelease==='function'){object.userData.cadGeometryRelease();delete object.userData.cadGeometryRelease;delete object.userData.cadUpdateContour;}
      else renderable.geometry?.dispose();
      const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      materials.forEach((material) => {
        if (material?.userData.ownedTexture instanceof THREE.Texture) material.userData.ownedTexture.dispose();
        if(!material?.userData.cadSharedMaterial)material?.dispose();
      });
    });
  }

  captureScreenshot(): Promise<Blob> {
    if (this.disposed || this.renderer.getContext().isContextLost() || !this.host.clientWidth || !this.host.clientHeight)
      return Promise.reject(new Error("视口尚未就绪"));
    const snapshot = this.snapshots.request();
    this.invalidate();
    return snapshot;
  }

  private invalidate(): void {
    if (this.disposed || this.animationFrame) return;
    this.animationFrame = requestAnimationFrame((now) => {
      this.animationFrame = 0;
      if (!this.disposed) {
        const playback=this.motionDisplay,clock=playback?.clock;
        if(clock&&!this.motionClockFinished&&applyMotionFrame(playback!,this.view,this.instanceGroups,this.transforms,now)){
          if(playback!.study){const viewpoint=motionViewpointAt(playback!.study,Math.min(clock.frames.at(-1)?.timeSeconds??0,clock.timeSeconds+Math.max(0,now-clock.startedAt)/1000));if(viewpoint)this.previewMotionViewpoint(viewpoint)}
          this.content.updateMatrixWorld(true);this.refreshContentBounds();
          this.motionClockFinished=clock.timeSeconds+Math.max(0,now-clock.startedAt)/1000>=(clock.frames.at(-1)?.timeSeconds??0);
        }
        if (this.viewTransition.update(now)) this.navigation.syncCamera(false);
        this.refreshAssemblyConstraintDisplay();
        if(this.analysisMechanism&&!this.matchesAnalysisPoses(this.analysisMechanism.poses??{})){this.analysisMechanism=undefined;if(this.view)this.addAssemblyConstraintMarkers(this.view);}
        if(this.staticInterferenceReport&&!this.staticInterferenceCompatible(this.staticInterferenceReport))this.showStaticInterference();
        if(this.motionPresentation?.configurationPoses&&!this.matchesAnalysisPoses(this.motionPresentation.configurationPoses))this.showRemainingMotion();
        this.followDetail();
        this.drawOtherPane();
        if(this.otherPane)this.setPaneScissor(this.detailFocused);
        const restore=this.detailFocused?this.isolateDetail():undefined;
        try{
        this.updateNavigationHUD();
        if(this.sectionRequested){const s=this.sectionRequested,wanted=this.view?.document.id===s.documentId&&this.view.document.versionId===s.revisionId&&this.sectionSceneReady();if(Boolean(wanted)!==this.sectionManipulator?.root.visible)this.syncSectionEdit()}
        this.sectionManipulator?.updateScale(viewportMetrics(this.renderer,this.paneSurface));
        this.moveManipulator.updateScale(this.camera, viewportMetrics(this.renderer,this.paneSurface));
        this.sketchManipulator?.updateScale(this.camera,viewportMetrics(this.renderer,this.paneSurface));
        this.updateScreenStableReferences();
        const metrics=viewportMetrics(this.renderer,this.paneSurface);
        this.renderMeasurements(metrics.cssWidth,metrics.cssHeight);
        updateScreenLines(this.scene, this.camera, metrics.cssWidth, metrics.cssHeight);
        this.updateSketchParameterAnchor();
        this.updateCameraClipping();
        this.scene.updateMatrixWorld(true);this.camera.updateMatrixWorld(true);
        this.snapHint?.update(this.camera, metrics.cssWidth, metrics.cssHeight);
        this.scenePresentation.prepareShadows(this.camera);
        for(const root of [...this.selectedOverlays,...this.preselectedOverlays])root.traverse(object=>object.userData.cadUpdateContour?.(this.camera));
        this.materials.surfaceDepth.render(this.renderer,this.scene,this.camera,this.sceneSettings.ambientOcclusion&&!this.sketchPlane&&this.solidDisplay.mode==='shaded',this.sceneSettings.aoIntensity,true);
        const sketchView=this.sketchView();
        const sketchScope=this.sketchPlane&&this.activeSketchID?{featureId:this.activeSketchID,documentId:sketchView?.document.id,versionId:sketchView?.document.versionId,occurrencePath:this.editContext?.occurrencePath??''}:null;
        this.sketchColorAdapter.applyOwned(this.content,this.sketchColors,sketchScope);
        this.sketchColorAdapter.applyOwned(this.helpers,this.sketchColors,sketchScope);
        this.sketchColorAdapter.apply(this.sketchContext,this.sketchColors);
        if(this.sketchPreviewLayer)this.sketchColorAdapter.apply(this.sketchPreviewLayer,this.sketchColors);
        if(this.sketchPlane)for(const root of [this.preview,this.referencePreview,this.referenceHover,this.dimensionDefinitionPreview])if(root)this.sketchColorAdapter.apply(root,this.sketchColors);
        for(const object of this.sceneObjects.points){
          const material=(object as THREE.Points).material;
          if(material instanceof THREE.ShaderMaterial&&material.uniforms.uPointSize&&typeof material.userData.cssPointSize==="number")
            material.uniforms.uPointSize.value=material.userData.cssPointSize*metrics.devicePixelRatio;
        }
        this.sketchGrid.object.visible = false;
        if (this.sketchPlane && this.gridVisibility.sketch) this.sketchGrid.update(this.camera, this.paneSurface.clientHeight, planeFrame(this.sketchPlane));
        this.renderer.clear(true, true, true);
        this.background.render(this.renderer);
        const sceneGrid=sceneGroundVisible(this.environment.visible,this.gridVisibility.scene,Boolean(this.sketchPlane));
        this.groundGrid.object.visible=false;this.worldGrid.object.visible=false;
        if(sceneGrid&&this.sceneSettings.grid&&this.sceneSettings.groundMode!=="OFF")this.groundGrid.update(this.camera,this.paneSurface.clientHeight,this.groundFrame);
        if(sceneGrid&&this.sceneSettings.worldGrid&&(this.sceneSettings.groundMode==="OFF"||this.groundHeight!==0||!this.sceneSettings.grid))this.worldGrid.update(this.camera,this.paneSurface.clientHeight);
        const footprint=this.groundFootprint;
        this.sceneGridDisplay={ground:this.groundGrid.object.visible,world:this.worldGrid.object.visible,sketch:this.sketchGrid.object.visible,height:this.groundHeight,center:footprint.center.toArray(),halfSize:footprint.halfSize,sketchGridColor:this.sketchColors.grid};
        const sceneMetrics={groundHeight:this.groundHeight,gridSpacing:this.sceneSettings.gridSpacing,modelGroundHeight:this.modelGroundHeight};
        const signature=JSON.stringify([sceneMetrics,this.sceneGridDisplay]);if(signature!==this.sceneMetricsSignature){this.sceneMetricsSignature=signature;this.callbacks.sceneMetricsChanged?.(sceneMetrics);this.emitDebugState();}
        this.renderer.clearDepth();
        this.renderer.render(this.scene, this.camera);
        if(this.view && !this.pendingVisualSnapshot && !this.visualError){
          const documents=frameDocuments(this.view,this.editContext),snapshot=JSON.stringify(documents);
          if(snapshot!==this.lastDisplayedSnapshot){this.lastDisplayedSnapshot=snapshot;for(const value of documents)this.callbacks.documentDisplayed?.(value.documentId,value.revisionId);}
        }
        if(this.analysisScene.children.length){
          updateAnalysisGuides(this.analysisScene,this.camera,metrics);
          updateScreenLines(this.analysisScene,this.camera,metrics.cssWidth,metrics.cssHeight);
          this.renderer.clearDepth();
          this.renderer.render(this.analysisScene,this.camera);
        }
        this.navigationHUD.render(this.renderer);
        }finally{
          restore?.();
          if(this.otherPane){this.renderer.setScissorTest(false);this.renderer.setViewport(0,0,this.host.clientWidth,this.host.clientHeight)}
        }
        this.snapshots.captureFrame(this.renderer.domElement, this.host.querySelectorAll<SVGSVGElement>("svg.measurement-overlay"));
        if (this.viewTransition.active) this.invalidate();
      }
    });
  }

  private updateSketchParameterAnchor():void {
    const state=this.sketchCommandState,point=state?.input?.modelAnchor;
    if(!state?.input||!point||!this.sketchPlane)return;
    const anchor=this.toolViewportPort().projectSketchPoint?.(point);if(!anchor)return;
    const previous=state.input.anchor;if(previous&&Math.hypot(anchor[0]-previous[0],anchor[1]-previous[1])<1)return;
    this.sketchCommandState={...state,input:{...state.input,anchor}};
    this.callbacks.sketchCommandChanged?.(this.sketchCommandState);
  }

  private updateScreenStableReferences(
    camera = this.camera,
    metrics?: ReturnType<typeof viewportMetrics>,
  ): void {
    if (!this.screenStableReferences.size) return;
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.scene.updateMatrixWorld(true);
    metrics ??= viewportMetrics(this.renderer, this.paneSurface);
    const worldPosition = new THREE.Vector3();
    for (const [object, cssPixels] of this.screenStableReferences) {
      object.getWorldPosition(worldPosition);
      const scale = worldUnitsPerCssPixel(camera, worldPosition, metrics) * cssPixels;
      if (Number.isFinite(scale) && scale > 0) object.scale.setScalar(scale);
    }
    this.scene.updateMatrixWorld(true);
  }
}

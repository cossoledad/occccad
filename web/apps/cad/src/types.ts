export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type PlaneName = "XY" | "XZ" | "YZ";
export type SketchPlane = { datumPlaneId: string; plane: PlaneName | "CUSTOM"; origin: Vec3; normal: Vec3; uDirection: Vec3 };
export type ToolbarCatalogItem = { variantLabel?:string;commandId:string;name:string;helpText:string;iconKey:string;groupKey:string;sortOrder:number;repeatable:boolean };
export type ToolbarCatalogEntry = { id:string;name:string;workbench:string;section?:string;tabIds?:string[];
  position:"top-left"|"top-center"|"top-right"|"bottom-left"|"bottom-center"|"bottom-right";
  orientation:"horizontal"|"vertical";styleKey:"standard"|"part"|"sketch"|"assembly"|"debug";sortOrder:number;items:ToolbarCatalogItem[] };
export type ToolbarCatalog = import("./cad/command/workbench-catalog").WorkbenchCatalog & { toolbars:ToolbarCatalogEntry[] };

export type EdgeProfile = {
  source: "OCCT_EDGE_USE_V1";
  positions: Float32Array; normalA: Float32Array; normalB: Float32Array;
  /** Per segment: edge local ID, face A, face B, kind | quality << 8. */
  metadata: Uint32Array;
};
export type MeshData = {
  edgeProfile?: EdgeProfile;
  readonly contourIncidence?: import('./cad/rendering/mesh-contour-incidence').ContourIncidence;
  buffers?: {positions:Float32Array;indices:Uint32Array;normals?:Float32Array;faceIds:Uint32Array};
  previousSurface?: WeakRef<MeshData>;
  normals?: Vec3[];
  vertices: Vec3[];
  triangles: [number, number, number][];
  faceIds: number[];
  edges: Array<{ localId: number; points: Vec3[] }> | null;
  topologyVertices: Array<{ localId: number; point: Vec3 }> | null;
};

export type NamingAvailability = { status: "READY" | "UNAVAILABLE" | "FAILED" | "CORRUPT" | "INCOMPATIBLE"; canBind: boolean; diagnosticCode?: string; diagnostic?: string };

export type GraphicProperties={lineStyle?:"SOLID"|"DASHED";pointSize?:number;pointSymbol?:"CROSS"|"DOT"|"PLUS";opacity?:number;roughness?:number;metalness?:number;edgeColor?:string;edgeWidth?:number;edges?:boolean;pickable?:boolean;edgeOpacityMode?:"FOLLOW"|"CLEAR"};
export type DeleteOptions={deleteDependents?:boolean;deleteExclusiveParents?:boolean};
export type DeleteImpactItem={kind:string;id:string;name:string;state:string;reason?:string};
export type PartDeletePlan={versionId:string;digest:string;options:DeleteOptions;deleted:DeleteImpactItem[];affected:DeleteImpactItem[];publications:DeleteImpactItem[]};
export type SurfaceStyle=GraphicProperties&{color?:string};
export type SurfaceAppearance = SurfaceStyle&{ faces?: Array<SurfaceStyle&{anchor:SemanticTopologyRef;inheritedFields?:string[]}> };
export type AppearanceSource={kind:string;bodyId?:string;occurrencePath?:string};
export type ResolvedAppearance = SurfaceStyle&{sources?:Record<string,AppearanceSource>;faceSources?:Record<number,Record<string,AppearanceSource>>; geometryKey?: string; faces?: Record<number, string>; faceProperties?:Record<number,GraphicProperties>;faceInherit?:Record<number,string[]>; unresolvedFaces?: number;issues?:Array<{code:string;occurrencePath?:string;bodyId?:string}> };
export type PropertyTarget={kind:string;id:string;sourceResult?:{featureId:string;resultId:string};bodyId?:string;instancePath?:InstancePath;geometryKey?:string;localId?:number};
export type PropertyUpdateRequest={targets:PropertyTarget[];name?:string;description?:string;appearance?:Partial<Record<keyof SurfaceStyle,string|number|boolean|null>>;clearFaceOverrides?:boolean};
export type OccurrenceAppearance={instancePath:InstancePath;bodyId?:string;name?:string;appearance?:SurfaceAppearance};
export type PropertyAppearanceProjection={sourceResult?:{featureId:string;resultId:string};objectId?:string;documentId:string;occurrencePath:string;bodyId:string;appearance:ResolvedAppearance};
export type PropertyPreview={documentId:string;versionId:string;occurrencePath?:string;appearances:PropertyAppearanceProjection[]};
export type PartBody = { appearance?: SurfaceAppearance; consumed?: boolean; id: string; name: string; visible: boolean; geometryKey?: string; createdByFeatureId?: string };

export type FeatureInputResolution = { status: "RESOLVED" | "MISSING" | "AMBIGUOUS" | "TYPE_MISMATCH" | "SOURCE_UNAVAILABLE" | "CONTRACT_MISMATCH" | "OUTSIDE_CURRENT_TIP"; diagnosticCode?: string; diagnostic?: string };
export type FeatureInput = {
 edgeProblem?:string;
 edges?:{localId:number;definition:NonNullable<Feature["selections"]>[number]}[];
 properties?:TopologyElementProperties;
 referenceGeometry?:{datumPlanes:DatumPlane[];datumAxes:DatumAxis[];axisSystems:AxisSystem[]};
 pointPick?:FeatureInputResolution;
 loftStartPicks?:NonNullable<FeatureInput["neutralPick"]>[];loftEndPicks?:NonNullable<FeatureInput["neutralPick"]>[];
 terminationPick?:FeatureInput["neutralPick"];
 oppositePick?:FeatureInput["neutralPick"];
 profileFacePick?:FeatureInput["neutralPick"];
  versionId: string; sourceFeatureId: string; artifact: Artifact; artifacts?: Artifact[];
  picks: Array<FeatureInputResolution & {index: number; kind: string; localId?: number}>;
  neutralPick?: FeatureInputResolution & {kind: string; localId?: number; bodyId: string; geometryKey: string; displayStageFeatureId?: string};
  selection?: NonNullable<Feature["selections"]>[number];
};

export type Artifact = {
 previewFeatureId?:string;
 result?:GeometryResultReference;geometryDomain?:"POINT_SET"|"WIRE_SET"|"SHEET_SET"|"SOLID_SET"|"MIXED_SET";
 displayStageFeatureId?:string;historicalPreview?:boolean;
  visualNamingDigest?: string;
  bodyId?: string;
  naming?: NamingAvailability;
  geometryKey: string;
  geometryId: string;
  representationKind: "PERSISTENT" | "TRANSIENT_PREVIEW" | "HISTORICAL_COMPARISON";
  representations: Record<string,{objectId:string;digest:string;schemaVersion:number;size:number;contentType:string;url?:string}>;
  triangleCount:number;
  displayVertexCount:number;
  bbox: { min: Vec3; max: Vec3 };
  topology: { faces: number; edges: number; vertices: number; solids: number };
  validationPolicy: string;
  occtVersion: string;
  glbBytes: number;
	brepBytes: number;
	evaluatorVersion: string;
	workerId: string;
	storageState: "OBJECT";
	createdAt: string;
	visualization: VisualizationManifest;
};

export type AssemblyBodyFreedom = {
  bodyId: string; relativeToBodyId?: string;
  linearizationPose: { translation: Vec3; rotation: [number,number,number,number] };
  kind: 0|1|2|3|4|5|6|7;
  translationDof: number; rotationDof: number;
  allowedBasis: number[][]; blockedBasis: number[][];
  translationDirections: Vec3[];
  rotations: Array<{direction:Vec3;axisPoint:Vec3;pitch:number}>;
  rankThreshold: number;
};
export type AssemblyComponentDof = {
  componentId: string; bodyIds: string[]; relativeDof: number; gaugeDof: number; solved: boolean;
  preference: { status: 0|1|2|3; geometricallyFeasible: boolean;
    referenceObjective: number; totalObjective: number; referenceOptimality: number; totalOptimality: number;
    lengthScale: number; angleScale: number; iterations: number;
    bodies: Array<{bodyId:string;role:0|1|2;translation:number;rotation:number}> };
  freedoms: AssemblyBodyFreedom[];
};
export type CommandPreview = {
  drawingDigest?:string;
  drawingIssues?:{sheetId:string;viewId:string;supportId:string;kind:string;reason:string}[];
  drawing?:import("./features/drawing/model").DrawingBook;

  previewFeatureId?:string;
  resolvedMembers?:string[];
  replacementView?:DocumentView;
  propertyAppearances?:PropertyAppearanceProjection[];
  expiresAt?: string;
 suppressionIssues?:{featureId:string;name:string;status:string;diagnostic:string;inputs?:{featureId:string;name:string;role:string;outputSlot?:string}[]}[];
 memberChanges?:{featureId:string;name:string;role:string;added?:string[];removed?:string[]}[];
 repairRequired?:{featureId:string;name:string;diagnostic:string}[];referenceGeometry?:ReferenceGeometry;parameterCandidates?:ParameterDefinition[];
  sketchCandidates?: Array<{visualization?:VisualizationManifest;profile?:SketchProfileAnalysis;featureId:string;entities:SketchEntity[];solve:SketchFeature["solve"]}>;
  evaluationOutcome?: "DEFINITION_ONLY";
  evaluationFailure?: AssemblyEvaluationFailure;
  assemblySolverBuild?: string;
  assemblyComponents?: AssemblyComponentDof[];
  loftSections?: Feature["sections"];
  loftSeams?: ({entityId:string;angle:number}[]|null)[];
  loftConnections?: [number,number,number][][];
  previewId: string;
  baseVersionId: string;
  baseSequence: number;
  modelHash: string;
  artifact?: Artifact;
  resultBodyId?: string;
  outputArtifacts?:Artifact[];
  splitResultArtifact?: Artifact;
  resultBodyName?: string;
  bodyAssignment?: "TARGET_BODY" | "EXPLICIT_NEW_BODY";
  constraintLimited?: boolean;
  instancePoses?: Array<{instanceId:string;translation:Vec3;rotation:[number,number,number,number]}>;
  constraintEvaluation?: { failure?:AssemblyEvaluationFailure;constraintId: string; status: AssemblyConstraint["evaluationStatus"]; summary?: string;
    first: { status: "CONNECTED" | "NOT_CONNECTED"; diagnosticCode?: string; diagnostic?: string };
    second?: { status: "CONNECTED" | "NOT_CONNECTED"; diagnosticCode?: string; diagnostic?: string } };
};

export type GeometricalSet={appearance?:SurfaceAppearance;id:string;name:string;parentId?:string;visible?:boolean};
export type ReferenceConstruction={mode:string;inputs?:DatumReference[];coordinates:Vec3;direction:Vec3;ratio:number;offset:number;angle:number;coefficients:[number,number,number,number]};
export type DatumPoint={evaluationStatus?:string;diagnostic?:string;appearance?:SurfaceAppearance;id:string;name:string;geometricalSetId:string;visible?:boolean;construction:ReferenceConstruction;position:Vec3};
export type DatumReference = {kind:"PLANE"|"AXIS"|"AXIS_SYSTEM"|"POINT"|"SKETCH_LINE"|"TOPOLOGY";entityId?:string;axis?:"X"|"Y"|"Z";featureId?:string;selection?:PersistentSelection;sourceVersionId?:string};
export type DatumTransform = {source:DatumReference;rotationAxis?:DatumReference;translationDirection?:DatumReference;angle:number;distance:number};
export type DatumPlane = {evaluationStatus?:string;diagnostic?:string; appearance?:SurfaceAppearance;geometricalSetId?:string;construction?:ReferenceConstruction;visible?:boolean; id: string; name: string; definition?:DatumTransform; plane: PlaneName | "CUSTOM"; origin: Vec3; normal: Vec3; uDirection: Vec3; size: number };
export type DatumAxis = {evaluationStatus?:string;diagnostic?:string; appearance?:SurfaceAppearance;geometricalSetId?:string;construction?:ReferenceConstruction;visible?:boolean; id: string; name: string; definition?:DatumTransform; origin: Vec3; direction: Vec3 };
export type AxisSystem = {visible?:boolean;pointVisible?:boolean;axisVisibility?:Partial<Record<"X"|"Y"|"Z",boolean>>; id: string; name: string; origin: Vec3; xDirection: Vec3; yDirection: Vec3; zDirection: Vec3 };
export type ReferenceGeometry = {appearances?:Record<string,ResolvedAppearance>;datumPoints?:DatumPoint[]; datumPlanes: DatumPlane[]; axisSystems: AxisSystem[]; datumAxes?: DatumAxis[] };
export type VisualPrimitive = {
 patternId?:string;patternMemberSlot?:number;sketchMemberId?:string;pointReference?:SketchGeometryRef;
  id: string; displayEntityId?: string; featureId: string; kind: "POINTS" | "POLYLINE" | "LINE_SEGMENTS" | "TRIANGLES";
  semantic: "SKETCH_POINT" | "SKETCH_CURVE" | "SKETCH_EXTERNAL" | "SKETCH_CONSTRAINT" | "CURVE" | "SURFACE";
  entityType?: string;
  role?: "PROFILE" | "CONSTRUCTION"; status?: string; positions: Vec3[];
  label?: string; labelPosition?: Vec3;
  relatedEntityIds?: string[];
  indices?: number[]; selectable: boolean;
};
export type FeatureTopologyAssociation = {kind:"FACE"|"EDGE"|"VERTEX";localId:number;origins:string[];primary:string[];modifiers?:string[];supports?:string[];members?:{patternId:string;slot:number}[];status:"MAPPED"|"MAPPING_MISSING"};
export type FeatureAssociationIndex = {features:string[];elements:FeatureTopologyAssociation[]};
export type VisualizationManifest = {
 precision?:import("./cad/visual/visual-precision").VisualPrecision;
 featureAssociations?:FeatureAssociationIndex;
 featureContributions?:Record<string,"CURRENT"|"NO_CURRENT_CONTRIBUTION"|"MAPPING_MISSING">;
  schemaVersion: 1 | 2; referenceGeometry: ReferenceGeometry;
  // Lightweight Artifact descriptors omit display primitives; GLB owns the full payload.
  primitives?: VisualPrimitive[] | null;
};

export type DocumentProperties = {
  documentId: string; versionId: string; documentType: "PART" | "PRODUCT" | "DRAWING"; units: string;
  artifacts: Artifact[];
  aggregate: { artifactCount: number; triangleCount: number; vertexCount: number; solidCount: number;
    glbBytes: number; brepBytes: number; resolvedInstanceCount: number };
  worker: { available: boolean; workerId?: string; occtVersion?: string; residentGeometryCount?: number; error?: string };
};

export type PatternDefinition = { directionReference?:SketchGeometryRef; reversed?:boolean; centerReference?:{sketchId?:string;axisEntityId?:string;reference:SketchGeometryRef}; axisEntityId?:string; id:string; kind:"LINEAR"|"CIRCULAR"|"MIRROR"|"GRID"|"PATH"|"REFERENCE"|"FOLLOW"; secondCount?:number;secondSpacing?:number; mirrorPlaneId?:string; mirrorPlane?:NonNullable<Feature["selections"]>[number]; distribution:"FIXED_STEP"|"TOTAL_SPAN"|"FULL_CIRCLE"; count:number; spacing?:number; angle?:number; phase?:number; origin:Vec3; direction:Vec3; skippedSlots?:number[]; suppressed?:boolean };
export type SketchPattern = PatternDefinition & {name?:string;entityIds:string[]};
export type ChainFollow="CONTINUOUS"|"TANGENT";
export type ThinWallDefinition={follow?:ChainFollow;rib?:boolean;input:"REGIONS"|"CHAINS";mode:"ONE_SIDED"|"TWO_SIDED"|"SYMMETRIC";side:"LEFT"|"RIGHT";join:"MITER"|"ROUND";thickness:number;thickness2?:number;entityIds?:string[];reversed?:boolean;directions?:Array<{entityId:string;reversed?:boolean}>};
export type LoftBoundaryDefinition={condition:"NORMAL"|"DIRECTION"|"G1"|"G2";magnitude:number;direction?:GeometricInput;directionEntityId?:string;reversed?:boolean;supports?:NonNullable<Feature["selections"]>};
export type GeometryResultReference={featureId:string;resultId:string};
export type GeometricInput={kind:"RESULT"|"TOPOLOGY"|"SKETCH"|"PLANE"|"DATUM"|"POINT";datum?:DatumReference;point?:{sketchId?:string;axisEntityId?:string;reference:SketchGeometryRef};featureId?:string;resultId?:string;entityIds?:string[];selection?:NonNullable<Feature["selections"]>[number];planeId?:string;reversed?:boolean};
export type GeometryControlPoint={id:string;position:Vec3;pointId?:string;reference?:GeometricInput};
export type GeometryKind="HELIX"|"CYLINDRICAL_WRAP"|"IMPORTED"|"LINE"|"CIRCLE"|"ARC"|"SPLINE"|"POINT_ON_CURVE"|"EXTRACT"|"BOUNDARY"|"COMPOSITE"|"SURFACE_EXTRUDE"|"SURFACE_REVOLVE"|"SURFACE_MUTUAL_TRIM"|"SECTION_SOLID" | "THICKEN"|"MOVE_PLANAR_FACE"|"RESIZE_BORE"|"RESIZE_SHAFT"|"TRANSLATE_FACE"|"ROTATE_FACE"|"TRANSLATE"|"ROTATE"|"MIRROR"|"SPLIT"|"TRIM"|"EXTEND"|"G1_CONNECT"|"OFFSET"|"PROJECT"|"INTERSECTION"|"SURFACE_SWEEP"|"SURFACE_LOFT"|"SURFACE_FILL"|"SURFACE_TRIM"|"SURFACE_EXTEND"|"SURFACE_JOIN"|"SURFACE_SEW"|"SURFACE_OFFSET"|"CLOSE_SURFACE"|"SURFACE_BOUNDARY"|"SURFACE_BLEND";
export type GeometrySectionControl={id:string;section:GeometricInput;bore?:GeometricInput;closingPoint?:GeometricInput;stationPoint?:GeometricInput;couplings?:{id:string;point?:GeometricInput}[]};
export type GeometryBoundaryControl={id:string;boundary:GeometricInput;support?:GeometricInput;continuity:"G0"|"G1"|"G2";tension:number};
export type GeometrySurfaceDefinition={ruled:boolean;frameMode?:"FRENET"|"CORRECTED_FRENET"|"GUIDE_FRAME"|"GUIDE_BORDER";tolerance?:number;spine?:GeometricInput;guide?:GeometricInput;sections?:GeometrySectionControl[];boundaries?:GeometryBoundaryControl[]};
export type GeometricFeatureDefinition={toleranceMode?:"AUTO"|"MANUAL";constructionTolerance?:number;secondKeepPoint?:GeometricInput;surface?:GeometrySurfaceDefinition;keepPoint?:GeometricInput;kind:GeometryKind;direction?:GeometricInput;axis?:GeometricInput;mirrorPlane?:GeometricInput;inputs?:GeometricInput[];curve?:{support?:GeometricInput;framePlaneId?:string;points:GeometryControlPoint[];normal:Vec3;xDirection:Vec3;radius?:number;startAngle?:number;endAngle?:number;degree?:number;knots?:number[];multiplicities?:number[];weights?:number[];closed?:boolean};parameters:{direction:Vec3;origin:Vec3;distance:number;angle:number;start:number;end:number;side?:"START"|"END"|"BOTH";tension:number}};
export type SolidPointReference = (NonNullable<PatternDefinition["centerReference"]> & {geometry?:never}) | {geometry:GeometricInput;sketchId?:never;axisEntityId?:never;reference?:never};
export type MaterialScope={mode:"SELECTED"|"INTERSECTING";bodyIds?:string[]};
export type Feature = {
 materialScope?:MaterialScope;scopeOwnerId?:string;scopeSkipped?:boolean;
 importedAppearance?:SurfaceAppearance;appearance?:SurfaceAppearance;
 geometricalSetId?:string;geometry?:GeometricFeatureDefinition;result?:{id:string;domain:"POINT_SET"|"WIRE_SET"|"SHEET_SET"|"SOLID_SET"|"MIXED_SET";geometryKey:string};
 loftStart?:LoftBoundaryDefinition;loftEnd?:LoftBoundaryDefinition;
 sweep?:{alignProfile?:boolean;path:{follow?:ChainFollow;geometry?:GeometricInput;sketchId:string;entityIds:string[];direction?:{entityId:string;reversed:boolean};reversed?:boolean};frameMode:"CORRECTED_FRENET"|"FRENET"|"FIXED";cornerMode:"MITER"|"G1_ONLY"};
 mergeScope?:"SELECTED"|"BODY";
 splitOffset?:number;filletStations?:{position:number;radius:number}[];filletMode?:"VARIABLE_MIDPOINT"|"TWO_RADII";filletRadius2?:number;
 chamferMode?:"TWO_DISTANCES"|"DISTANCE_ANGLE";
 thinWall?:ThinWallDefinition;
 order?:number;
 holeGroup?:{sketchId:string;kind:"POINT"|"CIRCLE"};holeDirection?:GeometricInput; holePoints?:SolidPointReference[];drillTipAngle?:number;depthConvention?:"CYLINDER"|"TIP";thread?:{mode:"ANNOTATION";designation:string;hand:"RIGHT"|"LEFT";majorDiameter:number;pitch:number;depth:number};
 holePoint?:SolidPointReference;diameter?:number;depth?:number;holeStandard?:string; holeKind?:"SIMPLE"|"COUNTERBORE"|"COUNTERSINK";recessDiameter?:number;recessDepth?:number;countersinkAngle?:number;
 terminationPlaneId?:string;terminationPlane?:NonNullable<Feature["selections"]>[number];
 terminationSurface?:NonNullable<Feature["selections"]>[number];startOffset?:number;endOffset?:number;
  extrusionVector?:Vec3;
  extrusionDraft?:number;
  extrusionDirection?:GeometricInput;
  profileFace?:Feature["terminationPlane"];
  additionalProfiles?:{sketchId:string;profileSelection?:Feature["profileSelection"]}[];
  oppositeExtent?:"FINITE"|"TO_NEXT"|"TO_LAST"|"THROUGH_ALL"|"TO_PLANE"|"TO_SURFACE";
  oppositePlaneId?:string;
  oppositePlane?:Feature["terminationPlane"];
  oppositeSurface?:Feature["terminationSurface"];
  oppositeOffset?:number;
  pattern?:PatternDefinition & {layoutFeatureId?:string;secondAxis?:GeometricInput;path?:GeometricInput;referencePoints?:Array<{slot:number;point:GeometricInput}>;nextReferenceSlot?:number;targetBodyIds?:string[];axisReference?:GeometricInput;centerGeometry?:GeometricInput;additionalSources?:Array<{source:{bodyId:string;featureId:string};sourceKind:"AUTO"|"GENERATOR_TOOL"|"BODY_STAGE"|"FEATURE_DELTA"|"FEATURE_REEXECUTION";startFeatureId?:string}>;startFeatureId?:string;resultMode?:"COMBINE"|"INDEPENDENT";source:{bodyId:string;featureId:string};sourceKind:"AUTO"|"SKETCH_FRAME"|"GENERATOR_TOOL"|"BODY_STAGE"|"FEATURE_DELTA"|"FEATURE_REEXECUTION"};
  profileSelection?: {mode:"WHOLE_SKETCH"|"REGIONS";regionIds?:string[]};
  profileMemberSlot?:number;
  evaluationStatus?: "FAILED" | "BLOCKED" | "SUPPRESSED";
  diagnostic?: string;
  sections?:{sketchId:string;bore?:{loopId:string;seamEntityId:string;seamAngle?:number;reversed?:boolean};memberSlot?:number;reversed?:boolean;seamEntityId?:string;seamAngle?:number;correspondenceResolved?:boolean;point?:SolidPointReference}[];
  ruled?:boolean;
  edgeScope?:"TANGENT"|"CONTINUOUS"|"LOOP"|"SIMILAR"|"OUTER"|"INNER";
  selections?:{localValue?:number;edgeExcluded?:boolean;secondaryFillet?:boolean;selection:PersistentSelection;sourceVersionId:string;sourceFeatureId?:string}[];
  neutralPlaneId?:string;
  neutralPlane?: NonNullable<Feature["selections"]>[number];
  extent?: "FINITE"|"TWO_SIDED"|"SYMMETRIC"|"THROUGH_ALL"|"TO_PLANE"|"TO_NEXT"|"TO_LAST"|"TO_SURFACE"|"BLIND";
  length2?:number;
  tools?: {bodyId:string; featureId:string}[];
  booleanResult?:import("./features/workbench/boolean-region-model").BooleanResultSelection;
  keepTools?: boolean;
  suppressed?: boolean;
  bodyId?: string;
  visible?: boolean;
  importDefinitionId?: string;
  id: string;
  loftGuides?:{curve:GeometricInput;anchors?:string[]}[];
  splitSurface?:GeometricInput;
  splitKeepSide?: "POSITIVE"|"NEGATIVE";
  splitBodyId?: string;
  splitParentId?: string;
  type: "GEOMETRY" | "CYLINDRICAL_WRAP" | "SECTION_SOLID" | "THICKEN" | "MOVE_PLANAR_FACE" | "RESIZE_BORE"|"RESIZE_SHAFT"|"TRANSLATE_FACE"|"ROTATE_FACE" | "CLOSE_SURFACE" | "SWEEP" | "SKETCH_PATTERN" | "SOLID_PATTERN" | "SKETCH" | "sketch" | "PAD" | "pad" | "LINEAR_EXTRUDE" | "REVOLVE" | "IMPORT_BODY" | "BOOLEAN" | "FILLET" | "CHAMFER" | "DRAFT" | "SHELL" | "SPLIT_BODY" | "SPLIT_RESULT" | "PATTERN_RESULT" | "DELETE_FACE" | "MERGE_FACES" | "REPLACE_FACE" | "SPLIT_FACE" | "LOFT" | "HOLE";
  name?: string;
  plane?: PlaneName | "CUSTOM";
  sketch?: SketchFeature;
  profile?: string;
  length?: number;
  angle2?: number;
  angle?: number;
  axisEntityId?: string;
  axisReference?:GeometricInput;
  reversed?: boolean;
  operation?: "NEW_BODY" | "ADD" | "REMOVE" | "INTERSECT";
  geometryKey?: string;
  fileName?: string;
  sourceFormat?: "STEP" | "BREP";
};

export type SketchPoint2 = { x: number; y: number };
export type SketchGeometryRef = { target: "ENTITY" | "EXTERNAL" | "SKETCH_ORIGIN" | "SKETCH_X_AXIS" | "SKETCH_Y_AXIS"; entityId?: string; subElement: "WHOLE" | "POINT" | "START" | "END" | "CENTER" | "DIRECTION" | "CONTROL"; controlPointIndex?: number; controlPointId?: string; pointId?: string };
export type SketchEntity = {name?:string; infinite?:boolean; id: string; createdByOperationId?: string; sourceEntityId?: string; startPointId?:string; endPointId?:string; kind: "POINT" | "LINE" | "CIRCLE" | "ARC" | "ELLIPSE" | "ELLIPTICAL_ARC" | "SPLINE"; role: "PROFILE" | "CONSTRUCTION"; visible?: boolean; suppressed?: boolean; point?: SketchPoint2; start?: SketchPoint2; end?: SketchPoint2; center?: SketchPoint2; radius?: number; majorRadius?: number; minorRadius?: number; rotation?: number; startAngle?: number; endAngle?: number; controlPoints?: SketchPoint2[]; controlPointIds?: string[]; degree?: number; closed?: boolean; mode?: "FIT" | "CONTROL"; poles?: SketchPoint2[]; poleIds?: string[]; knots?: number[]; multiplicities?: number[]; weights?: number[]; periodic?: boolean; parameterStart?: number; parameterEnd?: number };
export type SketchExternalGeometry = { sourceFeatureId?:string; localInput?:ContextInputLocalValue; contextInputId?:string; name?:string;datumReference?:DatumReference;id:string;projectionKind:"ORTHOGONAL"|"SECTION";geometryKind?:"POINT"|"LINE"|"CIRCLE"|"ARC"|"ELLIPSE"|"ELLIPTICAL_ARC";persistentSelection:PersistentSelection;sourceVersionId:string;
  sourceDocumentId?:string;contextReferenceId?:string;
  status:"PENDING"|"CONNECTED"|"UNRESOLVED_EXTERNAL";diagnosticCode?:string;diagnostic?:string;resolvedSourceDigest?:string;
  snapshot?:{kind:"POINT"|"LINE"|"CIRCLE"|"ARC"|"ELLIPSE"|"ELLIPTICAL_ARC";point?:SketchPoint2;start?:SketchPoint2;end?:SketchPoint2;center?:SketchPoint2;radius?:number;majorRadius?:number;minorRadius?:number;rotation?:number;startAngle?:number;endAngle?:number};
  dependencySnapshot?:{geometryKey:string;manifestDigest:string;policyDigest:string;evidenceDigest?:string};
  affectedConstraintIds?:string[];affectedProfileRegionIds?:string[];downstreamFeatureIds?:string[] };
export type SketchPointCapture={kind:"COINCIDENT"|"POINT_ON_OBJECT"|"MIDPOINT";references:SketchGeometryRef[]};
export type SketchAngleSector={firstReversed:boolean;secondReversed:boolean;clockwise:boolean};
export type SketchConstraint = {angleSector?:SketchAngleSector;name?:string; id: string; kind: "COINCIDENT" | "PARALLEL" | "COLLINEAR" | "FIXED" | "FIXED_POINT" | "HORIZONTAL" | "VERTICAL" | "PERPENDICULAR" | "TANGENT" | "EQUAL" | "DISTANCE" | "HORIZONTAL_DISTANCE" | "VERTICAL_DISTANCE" | "LENGTH" | "RADIUS" | "DIAMETER" | "ARC_LENGTH" | "MIN_CLEARANCE" | "MAX_SPAN" | "MAJOR_RADIUS" | "MINOR_RADIUS" | "ANGLE" | "CONCENTRIC" | "POINT_ON_OBJECT" | "MIDPOINT" | "SYMMETRY" | "MIRROR" | "SAME_SUPPORT"; references: SketchGeometryRef[]; reference?: boolean; suppressed?: boolean; fixedPoint?: SketchPoint2; value?: number; unit?: "mm" | "deg"; parameterId?: string; labelPosition?: SketchPoint2; internal?: boolean; selfMirrorMode?: "ON_AXIS" | "PAIRED" | "MAJOR_PARALLEL" | "MAJOR_PERPENDICULAR" };
export type SketchSupport = {
 placement?:{mode:"LOCAL";x:number;y:number;rotation:number};
 sourceFeatureId?:string; type: "DATUM_PLANE" | "PLANAR_FACE" | "PATH_NORMAL"; sweepPath?:NonNullable<Feature["sweep"]>["path"]; datumPlaneId?: string; plane: PlaneName | "CUSTOM";
  persistentSelection?: PersistentSelection; sourceVersionId?: string; origin?: Vec3; xDirection?: Vec3; normal?: Vec3;
  orientationRule?: string; status?: "CONNECTED" | "FAILED_SUPPORT" | "BLOCKED"; diagnosticCode?: string; diagnostic?: string;
  dependencySnapshot?: { geometryKey: string; manifestDigest: string; policyDigest: string; evidenceDigest?: string } };
export type SketchOffset={id:string;name?:string;entityIds:string[];distance:number;join:"MITER"|"ROUND";suppressed?:boolean};
export type SketchFeature = { offsets?:SketchOffset[]; patterns?:SketchPattern[]; schemaVersion: 2; support: SketchSupport; entities: SketchEntity[]; externalGeometry?:SketchExternalGeometry[]; constraints: SketchConstraint[]; solve: { status: string; definitionStatus?: "FULLY_CONSTRAINED"|"UNDER_CONSTRAINED"|"UNRESOLVED"; degreesOfFreedom: number; diagnostic?: string; conflictingConstraintIds?: string[]; redundantConstraintIds?: string[]; components?: Array<{entityIds:string[];constraintIds:string[];status:string;definitionStatus?:"FULLY_CONSTRAINED"|"UNDER_CONSTRAINED"|"UNRESOLVED";degreesOfFreedom:number}> } };
export type SketchOperation = {type:"CREATE_OFFSET"|"EDIT_OFFSET";offset:SketchOffset;offsetId?:string;parameterSource?:string}|{type:"DELETE_OFFSET"|"DETACH_OFFSET";offsetId:string}|{type:"CREATE_INTERSECTION"|"SPLIT_INTERSECTION";operationId:string;entityIds:string[];parameters:number[];mode?:string}| {type:"CREATE_PATTERN"|"EDIT_PATTERN";pattern:SketchPattern;patternId?:string;patternParameterExpressions?:Record<string,string>} | {type:"DELETE_PATTERN"|"DETACH_PATTERN";patternId:string} | { type: "ADD_ENTITY"; entity: SketchEntity } | { type: "ADD_CONSTRAINT"; constraint: SketchConstraint; parameterSource?: string; parameterKey?: string }
  | { type: "UPDATE_CONSTRAINT"; constraintId: string; constraint: SketchConstraint; parameterSource?: string; parameterKey?: string; restoreMode?: "ORIGINAL" | "MEASUREMENT" }
  | {type:"ADD_EXTERNAL_GEOMETRY";mode?:"BOUNDARY"|"SECTION"|"OUTLINE";externalId:string;geometryKey?:string;topologyId?:number;topologyKind?:"EDGE"|"VERTEX"|"FACE";datumReference?:DatumReference;sourceVersionId:string}
  | {type:"RECONNECT_EXTERNAL_GEOMETRY";externalId:string;geometryKey?:string;topologyId?:number;topologyKind?:"EDGE"|"VERTEX"|"FACE";datumReference?:DatumReference;sourceVersionId:string}
  | {type:"DETACH_EXTERNAL_GEOMETRY";externalId:string}
  | { type: "UPDATE_CONSTRAINT_VALUE"; constraintId: string; value: number }
  | {type:"CREATE_POLYGON";operationId:string;point:SketchPoint2;value:number;angle:number;sides:number;mode:"INSCRIBED"|"CIRCUMSCRIBED";role:"PROFILE"|"CONSTRUCTION";firstReference?:SketchGeometryRef;firstCapture?:SketchPointCapture}
  | { type: "ADD_RECTANGLE"; first: SketchPoint2; second: SketchPoint2; firstReference?: SketchGeometryRef; secondReference?: SketchGeometryRef;firstCapture?:SketchPointCapture;secondCapture?:SketchPointCapture }
  | { type: "UPDATE_ENTITY_ROLE"; entityId: string; role: "PROFILE" | "CONSTRUCTION" }
  | { type: "UPDATE_ENTITY_POINT"; entityId: string; subElement: "POINT" | "CENTER" | "CONTROL" | "START" | "END"; controlPointIndex?: number; controlPointId?: string; point: SketchPoint2 }
  | { type: "UPDATE_ENTITY_SUPPRESSION"; entityId: string; suppressed: boolean }
  | { type: "UPDATE_CONSTRAINT_SUPPRESSION"; constraintId: string; suppressed: boolean }
  | { type: "DELETE_CONSTRAINT"; constraintId: string }
  | { type: "DELETE_ENTITIES"; entityIds: string[] }
  | { type: "COPY_ENTITIES"; operationId: string; entityIds: string[]; origin?: SketchPoint2; translation?: SketchPoint2; angle?: number; constraintPolicy?: "INTERNAL" | "GEOMETRY_ONLY" }
  | { type: "DRAG_ENTITIES"; operationId: string; entityIds: string[]; origin?: SketchPoint2; translation?: SketchPoint2; angle?: number }
  | { type: "TRANSFORM_ENTITIES"; operationId: string; entityIds: string[]; origin?: SketchPoint2; translation?: SketchPoint2; angle?: number; copy?: boolean; constraintPolicy?: "INTERNAL" | "GEOMETRY_ONLY"; detachConstraintIds?: string[] }
  | { type: "MIRROR_ENTITIES"; operationId: string; entityIds: string[]; axis: SketchGeometryRef; mirrorMode?: "INDEPENDENT" | "LINKED"; constraintPolicy?: "INTERNAL" | "GEOMETRY_ONLY" }
  | {type:"EDIT_SPLINE_POINT";operationId:string;entityId:string;pointAction:"INSERT"|"DELETE";pointIndex?:number;controlPointId?:string;point?:SketchPoint2;knotParameter?:number;detachConstraintIds?:string[]}
  | {type:"SET_SPLINE_CLOSED";operationId:string;entityId:string;closed:boolean;detachConstraintIds?:string[]}
  | {type:"CONVERT_SPLINE_TO_CONTROL";operationId:string;entityId:string;detachConstraintIds?:string[]}
  | { type: "SPLIT_ENTITY"; operationId: string; entityIds: string[]; parameters: number[]; firstReference?: SketchGeometryRef; secondReference?:SketchGeometryRef; detachConstraintIds?: string[] }
  | { type:"TRIM_ENTITY";operationId:string;entityIds:string[];parameters:[number,number];detachConstraintIds?:string[] }
  | { type:"QUICK_TRIM";operationId:string;entityIds:string[];boundaryIds:string[];hitParameter:number;trimMode:"DELETE_HIT"|"KEEP_HIT"|"BREAK";detachConstraintIds?:string[] }
  | {type:"FILLET_ENTITIES";parameterSource?:string;operationId:string;entityIds:[string,string];firstReference:SketchGeometryRef;secondReference:SketchGeometryRef;point:SketchPoint2;value:number;trimMode:"TRIM"|"KEEP"}
  | {type:"CHAMFER_ENTITIES";parameterSource?:string;operationId:string;entityIds:[string,string];firstReference:SketchGeometryRef;secondReference:SketchGeometryRef;point:SketchPoint2;chamferMode:"EQUAL"|"TWO_LENGTHS"|"LENGTH_ANGLE";chamferFirst:number;chamferSecond?:number;chamferAngle?:number;trimMode:"TRIM"|"KEEP"}
  | {type:"EXTEND_ENTITY";operationId:string;entityIds:string[];firstReference:SketchGeometryRef;boundaryIds:[]|[string];point:SketchPoint2;detachConstraintIds?:string[]}
  | {type:"ARC_COMPLEMENT"|"CLOSE_CURVE";operationId:string;entityIds:string[];detachConstraintIds?:string[]}
  | {type:"OFFSET_ENTITIES";operationId:string;entityIds:string[];value:number;mode:"MITER"|"ROUND";parameterSource?:string};

export type HistoryEntry = {
  position: number;
  versionId: string;
  sequence: number;
  commandType: string;
  createdAt: string;
  isHead: boolean;
  versionName?: string;
};

export type DocumentHealth = { severity: "NORMAL" | "WARNING" | "ERROR"; message?: string };

export type ProductInstance = {
  health?: DocumentHealth;
  id: string;
  name: string;
  documentId: string;
  versionId: string;
  translation: Vec3;
  rotation?: [number, number, number, number];
  referenceMode?: "FOLLOW_HEAD" | "FOLLOW_WORKSPACE_WITH_ACCEPT" | "PINNED";
  resolvedVersionId?: string;
  headChanged?: boolean;
};

export type AssemblyGeometryRef = { capturedFrame?:{id:string;policy:string;lengthUnit:"mm";frame:import("./cad/assembly/motion-study").MotionPose}; capturedDirection?:[number,number,number]; derivedRole?:string; instancePath?: InstancePath; instanceId: string; kind: "BODY" | "POINT" | "AXIS" | "PLANE" | "CYLINDER" | "CIRCLE" | "SPHERE" | "CONE" | "FRAME" | "FACE" | "EDGE" | "VERTEX";
  geometryId?: string; axis?: string; geometryKey?: string; topologyId?: number; sourceVersionId?: string;
  persistentSelection?: PersistentSelection; resolution?: { sourceVersionId: string; targetVersionId: string;
    manifestDigest: string; policyDigest: string; result: SelectionResolution };
  publicationRef?: { scope?:"LOCAL"|"OCCURRENCE"; ownerPath?:InstancePath; publicationId:string; expectedType:string; compatibilityVersion:string; persistentSelection?:PersistentSelection };
  publicationResolution?: Publication["resolution"] };
export type AssemblyEvaluationFailure = { diagnosticId?:string;code:string;phase:string;retryable:boolean};
export type AssemblyConstraint = {
  groupRelations?:Array<{instanceId:string;relativePose:import("./cad/assembly/motion-study").MotionPose}>;
  groupCapturePending?:boolean;groupCaptureDigest?:string;
  relationRole?:string;
  visible?: boolean; evaluationFailure?:AssemblyEvaluationFailure; id: string; definitionVersion?:number;family?:"Coincidence"|"Contact"|"Offset"|"Angle"|"Fix"|"FixTogether";subtype?:string;name?:string; contactKind?:"FACE"|"LINE"|"POINT"|"RING";contactSide?:"EXTERNAL"|"INTERNAL";contactBranch?:number;groupMembers?:Array<{instanceId?:string;instancePath?:InstancePath;groupId?:string}>; fixMode?: "SPACE" | "RELATIVE"; fixedPose?: {translation:Vec3;rotation:[number,number,number,number]}; angleRelation?: "FREE" | "DIRECTED" | "PARALLEL" | "PERPENDICULAR"; measuredValue?: number; suppressed?: boolean; mode?: "DRIVING" | "MEASURED" | "CONTROLLED"; kind: "FIX" | "RIGID" | "COINCIDENT" | "CONCENTRIC" | "ANGLE" | "DISTANCE" | "CONTACT" | "FIX_TOGETHER";
  first: AssemblyGeometryRef; second?: AssemblyGeometryRef; value?: number; directionRelation?: string; distanceRelation?: string;
  quantityParameter?: {parameterId:string;key:string;source:{literal?:{siValue:number};expression?:{sourceText:string}}};
  angleAxis?: AssemblyGeometryRef; reverseAngleAxis?: boolean; angleReferenceDirection?: Vec3; evaluationStatus: "NOT_UPDATED" | "BROKEN" | "IMPOSSIBLE" | "VERIFIED";
  evaluationSummary?: string };

export type InstancePathSegment = {
  ownerDocumentId: string;
  ownerVersionId: string;
  instanceId: string;
  instanceName: string;
  referencedDocumentId: string;
  resolvedVersionId: string;
};
export type AssemblyGroupMember={instanceId?:string;instancePath?:InstancePath;groupId?:string};

export type InstancePath = {
  rootDocumentId: string;
  segments: InstancePathSegment[];
  canonical: string;
  display: string;
};

export type DocumentSummary = {
  health?: DocumentHealth;
  id: string;
  name: string;
  description: string;
  type: "PART" | "PRODUCT" | "DRAWING";
  versionId: string;
  canUndo: boolean;
  canRedo: boolean;
  createdAt: string;
  lastUpdated: string;
  deletedAt?: string;
  folderId?: string;
  lastOpenedAt?: string;
  copiedFromDocumentId?: string;
  workspaceName?: string;
  permission: "OWNER" | "EDITOR" | "VIEWER";
};

export type DocumentScope = "active" | "trash" | "all";

export type DocumentPage = {
  documents: DocumentSummary[];
  total: number;
  limit: number;
  offset: number;
};

export type FolderSummary = {
  id: string;
  parentId?: string;
  name: string;
  description: string;
  documentCount: number;
  trashCount: number;
  childCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  permission: "OWNER" | "EDITOR" | "VIEWER";
};

export type User = {
  id: string; email: string; displayName: string;
  status: "PENDING" | "ACTIVE" | "DISABLED";
  platformRole?: "ADMIN" | "MEMBER";
  mustChangePassword?: boolean;
  createdAt?: string;
  lastLoginAt?: string;
};
export type Team = { id: string; name: string; description: string; ownerUserId: string; memberCount: number };
export type AccessRole = "VIEWER" | "EDITOR" | "OWNER";
export type ShareGrant = {
  id: string; subjectType: "USER" | "TEAM"; subjectId: string; subjectName: string;
  role: "VIEWER" | "EDITOR"; inherited: boolean; sourceName?: string;
};
export type AuditEvent = {
  id: number; actorName: string; action: string; resourceType?: string; resourceId?: string;
  requestId?: string; metadata: Record<string, unknown>; createdAt: string;
};
export type Job = {
  fileName?: string;
  warnings?: Array<{code: string; message: string; definitionId?: string; count?: number}>;
  id: string; type: string;
  state: "QUEUED" | "RUNNING" | "RETRY_WAIT" | "SUCCEEDED" | "FAILED" | "CANCELED";
  documentId?: string; versionId?: string; progress: number; errorCode?: string; errorMessage?: string;
  resultObjectId?: string; payload: Record<string, unknown>; attemptCount: number; maxAttempts: number;
  createdAt: string; startedAt?: string; completedAt?: string; cancelRequestedAt?: string;
  canCancel: boolean; canRetry: boolean; userVisible: boolean;
};

export type ResolvedInstance = {
  appearance?: ResolvedAppearance;
  bodyId: string; bodyVisible: boolean;
  ownedSketchIds?: string[];
  id: string;
  name: string;
  documentId: string;
  geometryKey: string;
  translation: Vec3;
  rotation?: [number, number, number, number];
  occurrencePath: string;
  instancePath: InstancePath;
  bodyTreeNodeId: string;
};

export type EntityRef = { documentId: string; entityKind: string; entityId: string };
export type OccurrenceRef = { rootDocumentId: string; instancePath: InstancePath };
export type SnapshotScope = { revisionId: string; contextVariantKey?: string; geometryKey?: string };

export type DocumentStructureNode = {
  health?: DocumentHealth;
  parameterAlias?: string;
 inputRole?:string;inputOrder?:number;inputEntityId?:string;
 patternId?:string;patternMemberSlot?:number;
  id: string;
  subject?: EntityRef;
  occurrence?: OccurrenceRef;
  snapshot?: SnapshotScope;
  kind: "DRAWING" | "DRAWING_LAYER" | "MEASUREMENT" | "MEASUREMENT_GROUP" | "SPATIAL_ANALYSIS" | "SPATIAL_ANALYSIS_GROUP" | "KINEMATICS_GROUP" | "MECHANISM_REFERENCE" | "APPLICATIONS" | "MECHANISM" | "MECHANISM_JOINT" | "MOTION_DRIVER" | "MOTION_STUDY" | "INTERFERENCE_ANALYSIS" | "JOINT_EXPANSION" | "JOINT_SUPPORT" | "JOINT_SOURCE" | "MOTION_ASSOCIATION" | "SKETCH_PATTERN_MEMBER" | "SKETCH_PATTERN_DEFINITION" | "SKETCH_PATTERN_ENTITY" | "SKETCH_OFFSET_DEFINITION" | "SKETCH_OFFSET_ENTITY" | "PART" | "PRODUCT" | "INSTANCE" | "DATUM_POINT" | "GEOMETRICAL_SET" | "REFERENCE_POINT" | "ORIGIN" | "PLANE" | "AXIS_SYSTEM" | "AXIS" | "DATUM_AXIS" | "BODY" | "SKETCH" | "SKETCH_INPUT_REFERENCE" | "FEATURE_INPUT_REFERENCE" | "DATUM_INPUT_REFERENCE" | "PAD" | "REVOLVE" | "IMPORT" | "FEATURE" | "PARAMETER_GROUP" | "PARAMETER_SET" | "PARAMETER" | "PUBLICATION_SET" | "PUBLICATION" | "PRODUCT_PUBLICATION_SET" | "PRODUCT_PUBLICATION" | "CONTEXT_REFERENCE_SET" | "CONTEXT_REFERENCE" | "CONTEXT_INPUT_SET" | "CONTEXT_INPUT" | "CONTEXT_BINDING_SET" | "CONTEXT_BINDING" | "SKETCH_GEOMETRY_SET" | "SKETCH_EXTERNAL_GEOMETRY_SET" | "SKETCH_EXTERNAL_GEOMETRY" | "SKETCH_CONSTRAINT_SET" | "SKETCH_LOGICAL_CONSTRAINT_SET" | "SKETCH_DIMENSION_SET" | "SKETCH_ENTITY" | "SKETCH_CONSTRAINT" | "ASSEMBLY_CONSTRAINT_SET" | "ASSEMBLY_GROUP_MEMBER_REFERENCE" | "ASSEMBLY_CONSTRAINT" | "REFERENCE_CYCLE";
  presentationRole?: "DEFINITION" | "FEATURE_INPUT" | "INPUT_REFERENCE" | "GROUP";
  ownerDocumentId?: string;
  bodyId?: string;
  localVisible?: boolean;
  visibilityMode?: "SHOW" | "HIDE";
  consumed?: boolean;
  childrenState?: "COMPLETE" | "EMPTY" | "UNLOADED" | "LOADING" | "FAILED";
  connectionStatus?: string;
  currencyStatus?: string;
  evaluationStatus?: string;
  resolutionStatus?: string;
  contextVariantKey?: string;
  sourceDocumentId?: string;
  sourceRevisionId?: string;
  sourceDisplayPath?: string;
  name: string;
  referenceName?: string;
  instanceName?: string;
  entityId?: string;
  documentId?: string;
  documentType?: "PART" | "PRODUCT" | "DRAWING";
  versionId?: string;
  plane?: PlaneName | "CUSTOM";
  axis?: "X" | "Y" | "Z";
  geometryKey?: string;
  topologyId?: number;
  referenceMode?: "FOLLOW_HEAD" | "FOLLOW_WORKSPACE_WITH_ACCEPT" | "PINNED" | "ISOLATED";
  instancePath?: InstancePath;
  mechanismId?: string;
  relationRole?:string;
  ownerEntityId?: string;
  entityType?: string;
  operation?: Feature["operation"];
  role?: "PROFILE" | "CONSTRUCTION";
  suppressed?: boolean;
  diagnostic?: string;
  definitionDigest?: string;
  publication?: Publication;
  productPublication?: ProductPublication;
  contextInput?: ContextInput;
  contextBinding?: ContextBinding;
  capabilities?: Array<"RENAME" | "ACTIVATE" | "DEACTIVATE" | "MOVE" | "INSERT_AFTER" | "DELETE" | "SUPPRESS" | "EDIT" | "DETACH" | "RECONNECT" | "REFRESH" | "UPDATE" | "CREATE_PART" | "UPDATE_REFERENCES" | "PIN_VERSION" | "FOLLOW_HEAD">;
  children?: DocumentStructureNode[];
};

export type SketchProfileAnalysis = {
  memberships?:{featureId:string;name:string;role:string;ids?:string[];diagnostic?:string}[];
  geometryVerified?: boolean;
  status: "EMPTY" | "OPEN" | "INVALID" | "CLOSED";
  regionCount: number;
  loopCount: number;
  regionIds?: string[];
  regionViews?: {id:string;interior?:boolean;entityIds?:string[];outer:SketchPoint2[];holes?:SketchPoint2[][]}[];
  issues: Array<{ code: string; regionId?:string; message: string; entityIds: string[]; references?: SketchGeometryRef[]; position?: SketchPoint2 }>;
};

export type DocumentView = {
  drawingFrames?:Record<string,import("./features/drawing/model").Frame>;
  drawing?:import("./features/drawing/model").DrawingBook;
featureOrderDigest?:string;baseView?:DocumentView;contextOccurrencePath?:string;contextProduct?:DocumentView;
  sketchVisualization?: VisualizationManifest;
  bodyAppearances?: Record<string, ResolvedAppearance>;
  resultAppearances?: Record<string, ResolvedAppearance>;
  objectAppearances?:Record<string,ResolvedAppearance>;
 holeStandards?:Record<string,number>;
 replicationSources?:Record<string,{sourceKind?:"SKETCH_FRAME"|"GENERATOR_TOOL"|"FEATURE_DELTA"|"FEATURE_REEXECUTION";startFeatureId?:string;operation?:Feature["operation"];tool:boolean;reexecution?:boolean;rangeStart:boolean;rangeModifier:boolean;bodyStage:boolean;diagnostic?:string}>;
  sketchDerivedEntities?:Record<string,SketchEntity[]>;
  document: DocumentSummary;
  sketchAnalyses?: Record<string, SketchProfileAnalysis>;
  datumPlanes?: DatumPlane[];
  axisSystems?: AxisSystem[];
  datumAxes?: DatumAxis[];
  part?: {geometryDefaultAppearance?:SurfaceAppearance; retiredReferences?:Array<{kind:string;id:string;name:string}>;geometricalSets?:GeometricalSet[];datumPoints?:DatumPoint[]; measurements?:import('./cad/measurement/measurement').Measurement[]; metadata?:{name:string;description:string}; defaultAppearance?:SurfaceAppearance; originVisible?:boolean; bodies: PartBody[]; activeBodyId: string; units: string; datumPlanes: DatumPlane[]; axisSystems: AxisSystem[]; datumAxes?: DatumAxis[]; features: Feature[]; parameters?: ParameterDefinition[]; publications?: Publication[]; contextInputs?:ContextInput[]; contextReferences?:ContextReference[] };
  product?: { parameters?: ParameterDefinition[]; measurements?:import('./cad/measurement/measurement').Measurement[]; spatialAnalyses?:import("./cad/assembly/spatial-analysis").SpatialAnalysis[]; metadata?:{name:string;description:string}; defaultAppearance?:SurfaceAppearance;appearanceOverrides?:OccurrenceAppearance[]; kinematics?:import("./cad/assembly/motion-study").KinematicsDefinitions; instances: ProductInstance[]; constraints?: AssemblyConstraint[]; publications?:ProductPublication[]; contextBindings?:ContextBinding[];
    visibilityOverrides?: Array<{instancePath:InstancePath;entityKind:string;entityId:string;mode:"SHOW"|"HIDE"}> };
  artifact?: Artifact;
  artifacts?: Record<string, Artifact>;
  resolvedInstances?: ResolvedInstance[];
  referenceDisplayScopes?:Array<{documentId:string;versionId:string;instancePath:InstancePath;translation:Vec3;rotation:[number,number,number,number];referenceGeometry:ReferenceGeometry;sketchVisualization?:VisualizationManifest;results?:Array<{featureId:string;resultId:string;geometryKey:string;domain:string;visible:boolean;appearance:ResolvedAppearance}>}>;
  constraintDisplayScopes?: Array<{documentId:string;versionId:string;instancePath:InstancePath;treeNodeId:string;constraints:AssemblyConstraint[]}>;
  structureTree?: DocumentStructureNode;
  referenceUpdates?: ReferenceUpdate[];
  followedDocumentIds?: string[];
  followedProductIds?: string[];
  designSession?: ProductDesignSession;
  contextVariants?: ContextVariantSnapshot[];
};

export type ReferenceUpdate = { consumerKind:string;consumerId:string;sourceDocumentId:string;acceptedRevisionId:string;
  candidateRevisionId?:string;status:"CURRENT"|"UPDATE_AVAILABLE"|"BROKEN";diagnosticCode?:string;diagnostic?:string };

export type Dimension = { Length: number; Mass: number; Time: number; Current: number; Temperature: number; Amount: number; Luminous: number; Semantic: string };
export type Quantity = { siValue: number; dimension: Dimension };
export type ExternalParameterRef = { sourceDocumentId: string; revision: { mode: "PINNED"|"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"; revisionId: string };
  publicationId: string; expectedType: "QUANTITY" | "REAL"; expectedDimension: Dimension; contractVersion: string;
  resolvedRevisionId: string; resolvedValue: Quantity; resolvedValueDigest: string;
  resolutionSnapshot?:{sourceRevisionId:string;publicationId:string;contractDigest:string;valueDigest:string;status:string} };
export type ParameterDefinition = { parameterId: string; key: string; label: string; ownerFeatureId?: string; propertySlot?: string;
  lifecycle?: "FEATURE_REQUIRED" | "ASSEMBLY_REQUIRED" | "SKETCH_DIMENSION" | "USER" | "DATUM_REQUIRED" | "ANALYSIS_OUTPUT"; displayName?: string; displayAlias?: string; qualifiedDisplayPath?: string;
  valueType: "QUANTITY" | "REAL";
  dimension: Dimension; displayUnit: string; role: string; source: { produced?:{kind:string;entityId:string;outputSlot:string}; literal?: Quantity; expression?: { sourceText: string; reads?:string[] }; external?: ExternalParameterRef };
  evaluatedValue?: Quantity;currencyStatus?:string };

export type ElementPresentation = {name:string;path:string;bodyId?:string;featureId?:string};
export type Publication = { id: string; name: string; type: "POINT" | "AXIS" | "PLANE" | "FRAME" | "CURVE" | "SURFACE" | "BODY" | "PARAMETER";
  semanticPurpose?: string; compatibilityVersion: string;
  target: { kind: "DATUM" | "TOPOLOGY" | "BODY_RESULT" | "FEATURE_OUTPUT" | "PARAMETER" | "SKETCH_ENTITY"; sketchId?:string;entityId?:string;entityKind?:string; bodyId?: string; datumId?: string; axis?: "X" | "Y" | "Z";
    persistentSelection?: PersistentSelection; sourceVersionId?: string;sourceGeometryKey?:string; featureId?: string; outputSlot?: string; parameterId?: string };
  contract: { geometryKind?: string; valueType?: "QUANTITY" | "REAL"; dimension?: Dimension; unitPolicy?: string;
    bounds?: { minimum?: Quantity; maximum?: Quantity }; symmetry?: string };
  resolution: { element?:ElementPresentation;currencyStatus?:string;nativeSketch?:{sketchId:string;entityId:string;geometry:NonNullable<SketchExternalGeometry["snapshot"]>;origin:Vec3;xDirection:Vec3;normal:Vec3};status: "CONNECTED" | "BROKEN_PUBLICATION" | "PENDING"; diagnosticCode?: string; diagnostic?: string;
    resolvedVersionId?: string; geometryKey?: string; geometryId?: string; topologyKind?: "FACE" | "EDGE" | "VERTEX";
    geometryKind?: string; symmetry?: string; localId?: number; radius?: number;
    origin?: Vec3; xDirection?: Vec3; yDirection?: Vec3; zDirection?: Vec3; sourceDigest?: string; value?: Quantity;
    valueDigest?: string; manifestDigest?: string; namingPolicyDigest?: string; evaluatorVersion?: string; workerId?: string; occtVersion?: string } };

export type ProductPublication = { id:string;name:string;type:Publication["type"];semanticPurpose?:string;compatibilityVersion:string;
  target:{instancePath:InstancePath;publicationId:string;parameterId?:string;element?:Publication["target"]};contract:Publication["contract"];resolution:Publication["resolution"] };
export type ContextInput = { default?:{external?:SketchExternalGeometry["snapshot"];parameterSource?:ParameterDefinition["source"];plane?:DatumPlane;axis?:DatumAxis}; id:string;name:string;type:Publication["type"];required?:boolean;
  target:{kind:"PARAMETER"|"DATUM"|"SKETCH_EXTERNAL_GEOMETRY"|"FEATURE_INPUT";targetId:string};contract:Publication["contract"] };
export type ContextInputLocalValue={type:Publication["type"];value?:Quantity;geometryKind?:string;origin?:Vec3;direction?:Vec3;xDirection?:Vec3;radius?:number;parameterStart?:number;parameterEnd?:number};
export type ContextBinding = {local?:ContextInputLocalValue; id:string;name:string;owningInstancePath:InstancePath;contextInputId:string;
  sourceInstancePath:InstancePath;publication:{publicationId:string;expectedType:string;compatibilityVersion:string};
  referenceMode:"PINNED"|"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT";transform:{translation:Vec3;rotation:[number,number,number,number]};
  resolution:Publication["resolution"];accepted:{rootProductRevisionId:string;sourceRevisionId:string;owningRevisionId:string;
    contractDigest:string;sourceDigest?:string;status:string} };
export type ContextReference = { id:string;name:string;owningWorkspace:string;sourceDocumentId:string;
  referenceMode:"PINNED"|"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"|"ISOLATED";rootProductDocumentId?:string;rootProductRevisionId?:string;
  rootProductSnapshotDigest?:string;
  sourceInstancePath?:InstancePath;owningInstancePath?:InstancePath;contextVariantId?:string;publication:{publicationId:string;expectedType:string;compatibilityVersion:string;selectionSourceVersionId?:string};
  transform:{translation:Vec3;rotation:[number,number,number,number]};resolvedRevisionId:string;resolution:Publication["resolution"];localTargetId?:string };
export type ProductDesignSession = { rootProductDocumentId:string;rootProductRevisionId:string;rootSnapshotDigest:string;
  activeInstancePath?:InstancePath;activeDocumentId:string;activeRevisionId:string;contextCatalogDigest:string };
export type ContextCatalogPublication = { instancePath:InstancePath;documentId:string;revisionId:string;publication:Publication;
  displayPath:string;selectable:boolean;diagnostic?:string };
export type ContextCatalog = { rootProductDocumentId:string;rootProductRevisionId:string;activeInstancePath?:InstancePath;
  expectedType?:string;digest:string;publications:ContextCatalogPublication[] };
export type ContextVariantSnapshot = {holeStandards?:DocumentView["holeStandards"];replicationSources?:DocumentView["replicationSources"];sketchDerivedEntities?:DocumentView["sketchDerivedEntities"];part?:DocumentView["part"];sketchAnalyses?:DocumentView["sketchAnalyses"];variantKey:string;owningInstancePath:InstancePath;baseDocumentId:string;baseRevisionId:string;
  bindingIds:string[];bindingDigest:string;evaluationManifestDigest?:string;bodies:PartBody[];status:"READY"|"FAILED";
  publications?:Publication[];diagnosticCode?:string;diagnostic?:string};
export type ProductUpdatePlanEntry = {referenceMode?:"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"|"PINNED";kind:"CONTEXT_BINDING"|"OCCURRENCE_REFERENCE"|"ASSEMBLY_SOLVE";bindingId:string;name:string;sourceDisplayPath:string;owningDisplayPath:string;
  sourceProductDocumentId?:string;sourceProductRevisionId?:string;sourceUpdatePlanDigest?:string;
  acceptedRevisionId:string;candidateRevisionId?:string;connection:"CONNECTED"|"BROKEN"|"INCOMPATIBLE";
  currency:"CURRENT"|"UPDATE_AVAILABLE"|"UPDATE_BLOCKED";evaluation:"READY"|"FAILED"|"BLOCKED_BY_UPSTREAM";
  diagnosticCode?:string;diagnostic?:string};
export type ProductUpdatePlan = {rootProductDocumentId:string;rootProductRevisionId:string;digest:string;canAccept:boolean;
  parameterUpdates?:Array<{documentId:string;revisionId:string;needsUpdate:boolean;dependencies?:string[]}>;
  hasUpdates:boolean;entries:ProductUpdatePlanEntry[];contextVariants:ContextVariantSnapshot[];affectedConstraintIds?:string[]};
export type AssemblySolveManifestResult = {manifestDigest:string;requestId:string;resultDigest?:string;status:string;
  diagnostic?:string;result:unknown};

export type SelectionIdentity = {
  entityType?:string;
  mechanismId?:string;ownerEntityId?:string;role?:string;
 patternId?:string;patternMemberSlot?:number;associatedSourceEntityId?:string;sketchReference?:SketchGeometryRef;
  entityRef?: EntityRef;
  occurrenceRef?: OccurrenceRef;
  snapshotScope?: SnapshotScope;
  bodyId?: string;
  id: string;
  entityKind?: string;
  ownerDocumentId?: string;
  rootDocumentId?: string;
  contextVariantKey?: string;
  highlightTarget?: SelectionItem;
  associatedFeatureIds?:string[];
  sourceFeatureIds?:string[];
  result?:GeometryResultReference;displayStageFeatureId?:string;
  treeNodeId?: string;
  expandTreeDescendants?: boolean;
  documentId?: string;
  versionId?: string;
  occurrencePath?: string;
  instancePath?: InstancePath;
  geometryKey?: string;
  instanceId?: string;
  entityId?: string;
  visualKey?: string;
  publicationId?: string;
  publication?: Publication;
  productPublication?: ProductPublication;
};

export type SelectionItem =
  | (SelectionIdentity & {kind:"boolean-region";regionId:string;analysisId:string})
  | (SelectionIdentity & {kind:"profile-region";featureId:string;regionId:string})
  | (SelectionIdentity & { kind: "measurement" | "spatial-analysis" | "kinematic-object" | "part" | "product" | "feature" | "publication" | "external-reference" | "context-input" | "context-binding" | "parameter" })
  | (SelectionIdentity & { kind: "plane"; plane: PlaneName | "CUSTOM"; datumPlane?: DatumPlane })
  | (SelectionIdentity & {kind:"datum-point"})
  | (SelectionIdentity & {kind:"reference-point"})
  | (SelectionIdentity & { kind: "axis-system" })
  | (SelectionIdentity & { kind: "axis"; axis: "X" | "Y" | "Z" | "DATUM" })
  | (SelectionIdentity & { kind: "sketch" })
  | (SelectionIdentity & { kind: "pad" })
  | (SelectionIdentity & { kind: "import" })
  | (SelectionIdentity & { kind: "instance" })
  | (SelectionIdentity & { kind: "body" })
  | (SelectionIdentity & { kind: "solid" })
  | (SelectionIdentity & { kind: "visual"; visualType: "POINT" | "CURVE" | "SURFACE";
      featureId: string; entityId: string; role?: "PROFILE" | "CONSTRUCTION" })
  | (SelectionIdentity & { kind: "sketch-constraint"; featureId: string; constraintId: string; constraintType: string })
  | (SelectionIdentity & { kind: "assembly-constraint"; constraintId: string; constraintType: string })
  | (SelectionIdentity & { kind: "face" | "edge" | "vertex"; topologyId: number })
  | (SelectionIdentity & { kind: "tree" });
export type Selection = SelectionItem | null;

export type TopologyElementProperties = {
  recognizedKind?: string; coaxialFaces?: number[]; tangentFaces?: number[];
  element?:ElementPresentation;
  geometryKey: string; geometryId: string; kind: "BODY" | "FACE" | "EDGE" | "VERTEX"; localId: number;
  geometryType: string; bbox?: { min: Vec3; max: Vec3 }; point?: Vec3;
  properties: Record<string, number | boolean | string | Vec3>; workerId: string; occtVersion: string;
  namingDiagnostic?: NamingAvailability;
  namingStatus: "FAILED" | "CORRUPT" | "INCOMPATIBLE" | "RESOLVED" | "MISSING" | "AMBIGUOUS" | "TYPE_MISMATCH" | "OUTSIDE_CURRENT_TIP" | "UNAVAILABLE" | "";
  persistentSelection?: PersistentSelection;
  namingResolution?: SelectionResolution;
};

export type SemanticTopologyRef = { featureId: string; outputSlot: string; sourceIds?: string[] };
export type SelectionEvidence = { geometryType?: string; measureSI?: number; measureDimension?: string;
  centroid?: Vec3; origin?: Vec3; direction?: Vec3; adjacent?: SemanticTopologyRef[]; evidenceDigest?: string };
export type PersistentSelection = { schemaVersion: number; sourceDocumentId: string; sourceBodyId: string;sourceResult?:GeometryResultReference;
  anchor: SemanticTopologyRef; expectedType: "FACE" | "EDGE" | "VERTEX";
  selector: { kind: string; operands?: SemanticTopologyRef[] }; creationEvidence: SelectionEvidence };
export type SelectionResolution = { support?: {geometryType:"LINE"|"PLANE"|"CYLINDER";origin:Vec3;direction:Vec3;radiusMM?:number;materialSide?:number}; status: string; supportingElementStatus: "CONNECTED" | "NOT_CONNECTED";
  candidates?: Array<{ geometryId: string; geometryKey: string; type: string; localId: number;
    semanticRef: SemanticTopologyRef; evidence: SelectionEvidence }>;
  diagnosticCode?: string; diagnostic?: string; evidenceDigest?: string };

import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../../package.json", import.meta.url));
const { createServer } = await import(require.resolve("vite"));
const THREE = await import(require.resolve("three"));

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const {
    ConstraintSketchTool,
    LinearDimensionSketchTool,
    CircleSketchTool,
    LineSketchTool,
    PointSketchTool,
    PolylineSketchTool,
    ProjectExternalGeometrySketchTool,
    RectangleSketchTool,
    SplineSketchTool,
  } = await server.ssrLoadModule("/src/cad/tool/cad-tool.ts");
  const { buildSketchRenderModel } = await server.ssrLoadModule("/src/cad/rendering/sketch-render-model.ts");
  const { visualSelection, visualType } = await server.ssrLoadModule("/src/cad/rendering/visualization-render-model.ts");
  const { resolveSketchSnap } = await server.ssrLoadModule("/src/cad/interaction/sketch-snap.ts");
  const { allowsSelection, allowsSelectionInContext, DEFAULT_CAPTURE_SETTINGS, selectionCaptureKind } = await server.ssrLoadModule("/src/cad/interaction/capture-settings.ts");
  const { ToolManager } = await server.ssrLoadModule("/src/cad/tool/tool-manager.ts");
  const { SelectionIndex } = await server.ssrLoadModule("/src/cad/interaction/selection-index.ts");
  const { resultBodyFeatureTreeNode } = await server.ssrLoadModule("/src/cad/interaction/selection-hierarchy.ts");
  const { SelectionController } = await server.ssrLoadModule("/src/cad/interaction/selection-controller.ts");
  const { projectSketchFeatureSelection, sketchContextLayerVisibility } = await server.ssrLoadModule("/src/cad/interaction/selection-mode.ts");
  const { sketchTreeVisible } = await server.ssrLoadModule("/src/cad/interaction/tree-visibility.ts");
  const { closestTreeKey, resolveTreeSelection } = await server.ssrLoadModule("/src/features/workbench/tree-selection.ts");
  const { resolveSketchReference } = await server.ssrLoadModule("/src/cad/interaction/sketch-reference-pick.ts");
  const { constraintDefinition, TOOLBAR_CONSTRAINT_KINDS } = await server.ssrLoadModule("/src/cad/sketch/sketch-constraint-definition.ts");
  const { buildSketchConstraintLayout, measureSketchDimension } = await server.ssrLoadModule("/src/cad/sketch/sketch-constraint-layout.ts");
  const { sampleInterpolatingSpline } = await server.ssrLoadModule("/src/cad/sketch/sketch-geometry.ts");
  const { formatSketchDimensionValue, sketchReferenceDimensions } = await server.ssrLoadModule("/src/cad/sketch/sketch-input-policy.ts");
  const { CadShaderLibrary } = await server.ssrLoadModule("/src/cad/rendering/shader/cad-shader-library.ts");
  const { AssemblyManipulator } = await server.ssrLoadModule("/src/cad/interaction/assembly-manipulator.ts");
  const { datumAxisHitAccepted, sketchInteractionView } = await server.ssrLoadModule("/src/viewport/cad-viewport-engine.ts");
  const { defaultOrbitPivot } = await server.ssrLoadModule("/src/cad/navigation/navigation-controller.ts");
  const { perspectiveWorldUnitsPerPixel } = await server.ssrLoadModule("/src/cad/rendering/sketch-constraint-renderer.ts");
  const { axisDragWorldDelta, stableAxisDragWorldDelta, stableAngularDragDelta,
    manipulatorFrame, solveScreenConstrainedParameter, transformAroundWorldPivot,
    worldUnitsPerCssPixel } = await server.ssrLoadModule("/src/cad/rendering/viewport-metrics.ts");
  const { makeDatumReferenceLine, makeOcclusionVisibleHighlightLine,
    makeSketchOverlayLine } = await server.ssrLoadModule("/src/cad/rendering/interaction-highlight.ts");
  const { defaultDocumentName } = await server.ssrLoadModule("/src/features/documents/document-utils.ts");
  const sketchEntitySelection = { kind: "visual", id: "root:sketch-1:line-1", visualType: "CURVE", featureId: "sketch-1",
    entityId: "line-1", documentId: "part-1", treeNodeId: "document:part-1/body/sketch:sketch-1/geometry/entity:line-1" };
  assert.deepEqual(projectSketchFeatureSelection(sketchEntitySelection), {
    kind: "sketch", patternId:undefined,patternMemberSlot:undefined,id: "sketch-1", entityId: "sketch-1", documentId: "part-1", ownerDocumentId: undefined,
    bodyId: undefined, versionId: undefined, contextVariantKey: undefined, rootDocumentId: undefined,
    occurrencePath: undefined, instancePath: undefined,
    instanceId: undefined, geometryKey: undefined, treeNodeId: "document:part-1/body/sketch:sketch-1", expandTreeDescendants: true,
  });
  assert.equal(projectSketchFeatureSelection(sketchEntitySelection, "sketch-1"), sketchEntitySelection,
    "Sketcher must preserve entity-level selection while the sketch is active");
  assert.equal(sketchTreeVisible({featureID:"sketch-new",defaultVisible:true,overrides:{}}), true,
    "an unconsumed sketch remains visible after leaving Sketcher");
  assert.equal(sketchTreeVisible({featureID:"sketch-consumed",defaultVisible:false,overrides:{}}), false,
    "a consumed profile stays hidden outside Sketcher");
  assert.equal(sketchTreeVisible({featureID:"sketch-consumed",activeSketchID:"sketch-consumed",defaultVisible:false,overrides:{}}), true,
    "editing temporarily reveals a consumed profile");
  assert.deepEqual(sketchContextLayerVisibility("sketch-consumed", false),
    { body: true, lighting: true, environment: true, sketch: true },
    "direct Part Sketcher keeps the evaluated Body visible while hiding unrelated helpers");
  assert.deepEqual(sketchContextLayerVisibility("sketch-consumed", true),
    { body: true, lighting: true, environment: true, sketch: true },
    "in-context Product editing keeps surrounding occurrence context visible");
  assert.equal(sketchTreeVisible({featureID:"sketch-consumed",selected:true,defaultVisible:false,overrides:{}}), true,
    "selecting a consumed sketch temporarily reveals its geometry without changing visibility preferences");
  const operations = [];
  const prompts = [];
  const previews = [];
  const dimensionRequests = [];
  let snapReference;
  let completions = 0;
  const externalSelections = [];
  const references = [
    { target: "ENTITY", entityId: "line-a", subElement: "END" },
    { target: "ENTITY", entityId: "line-b", subElement: "START" },
    { target: "ENTITY", entityId: "line-b", subElement: "START" },
  ];
  const viewport = {
    sketchPoint: (x, y) => [x, y],
    sketchSnapReference: () => snapReference,
    sketchPlacementPoint: (x, y) => [x, y],
    showPolylinePreview: (points, closed) => previews.push({ points, closed }),
    showPointPreview: (point) => previews.push({ point }),
    showReferenceDimensions: (geometry) => previews.push({ referenceDimensions: sketchReferenceDimensions(geometry) }),
    clearToolPreview: () => previews.push("clear"),
    commitSketchOperations: (value) => operations.push(value),
    hasActiveSketch: () => true,
    sketchReferenceAt: () => references.shift() ?? null,
    showReferencePreview: (value, retained) => previews.push({ reference: value, retained }),
    showConstraintPreview: (kind, value, dimension, labelPosition) => previews.push({ constraintPreview: kind, value, dimension, labelPosition }),
    measureDimension: () => 12.5,
    requestDimensionCreation: (kind, selectedReferences, value, unit, labelPosition, x, y) => {
      dimensionRequests.push({ kind, selectedReferences, value, unit, labelPosition, x, y });
      operations.push([{ type: "ADD_CONSTRAINT", constraint: { id: "dimension-request", kind,
        references: selectedReferences, value, unit, labelPosition: { x: labelPosition[0], y: labelPosition[1] } } }]);
    },
    beginDimensionDrag: () => false, updateDimensionDrag: () => {}, finishDimensionDrag: () => {}, cancelDimensionDrag: () => {},
    editDimensionAt: () => false,
    clearReferencePreview: () => previews.push("clear-reference"),
    setToolPrompt: (value) => prompts.push(value),
    finishToolUse: () => { completions += 1; },
    selectionAt: () => null,
    commitExternalProjection: (selection) => externalSelections.push(selection),
    retainSelections: () => {}, requestAssemblyConstraint: () => {},
    moveManipulatorPointerDown:()=>false,moveManipulatorPointerMove:()=>false,moveManipulatorPointerUp:()=>false,
  };
  const context = { viewport };
  const pointer = (x, y, phase = "move") => ({
    phase,
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    x,
    y,
    deltaX: 0,
    deltaY: 0,
    originalEvent: { detail: 1 },
    state: { buttons: { left: false, middle: false, right: false },
      modifiers: { ctrl: false, shift: false, alt: false, meta: false }, keys: new Set(), pointer: { x, y, deltaX: 0, deltaY: 0 } },
  });

  const projection = new ProjectExternalGeometrySketchTool();
  viewport.currentSketchIdentity = () => ({documentId:"part",versionId:"revision",sketchId:"sketch"});
  viewport.selectionAt = () => ({kind:"edge",id:"edge",documentId:"part",topologyId:17,geometryKey:"geometry",versionId:"revision"});
  projection.activate(context);
  assert.equal(projection.pointerDown(pointer(4,4,"down"),context),"capture");
  projection.pointerUp(pointer(4,4,"up"),context);
  assert.equal(externalSelections[0].topologyId,17,"projection tool must preserve the stable topology pick for binding");
  completions = 0;

  const rectangle = new RectangleSketchTool();
  rectangle.activate(context);
  assert.equal(rectangle.pointerDown(pointer(2, 3, "down"), context), "capture");
  assert.equal(rectangle.pointerUp(pointer(2, 3, "up"), context), "release-capture");
  rectangle.pointerMove(pointer(8, 9), context);
  assert.equal(rectangle.pointerDown(pointer(8, 9, "down"), context), "capture");
  assert.equal(rectangle.pointerUp(pointer(8, 9, "up"), context), "release-capture");
  assert.equal(operations[0][0].type, "ADD_RECTANGLE");
  assert.equal(completions, 1);
  assert.equal(previews.some((value) => value?.closed === true), true);
  assert.equal(previews.some((value) => value?.referenceDimensions?.length === 2), true,
    "rectangle reference dimensions must be derived from two foundational lines");

  const line = new LineSketchTool();
  line.activate(context);
  assert.equal(line.pointerMove(pointer(0.2, 0.3), context), "consumed");
  line.pointerDown(pointer(1, 1, "down"), context);
  line.pointerUp(pointer(1, 1, "up"), context);
  line.pointerMove(pointer(5, 5), context);
  line.pointerDown(pointer(5, 5, "down"), context);
  line.pointerUp(pointer(5, 5, "up"), context);
  assert.equal(operations[1][0].entity.kind, "LINE");
  assert.equal(completions, 2);

  snapReference = { target: "ENTITY", entityId: "line-a", subElement: "END" };
  const connectedLine = new LineSketchTool();
  connectedLine.activate(context);
  connectedLine.pointerDown(pointer(5, 5, "down"), context);
  connectedLine.pointerUp(pointer(5, 5, "up"), context);
  snapReference = { target: "ENTITY", entityId: "line-b", subElement: "START" };
  connectedLine.pointerDown(pointer(9, 5, "down"), context);
  connectedLine.pointerUp(pointer(9, 5, "up"), context);
  assert.deepEqual(operations[2].slice(1).map((operation) => operation.constraint.kind), ["COINCIDENT", "COINCIDENT"]);
  assert.deepEqual(operations[2][1].constraint.references[1], { target: "ENTITY", entityId: "line-a", subElement: "END" });
  snapReference = undefined;

  const cancelledLine = new LineSketchTool();
  cancelledLine.activate(context);
  cancelledLine.pointerDown(pointer(1, 1, "down"), context);
  cancelledLine.pointerUp(pointer(1, 1, "up"), context);
  assert.equal(cancelledLine.keyDown({ key: "Escape" }, context), "consumed");

  const point = new PointSketchTool();
  point.pointerMove(pointer(4, 5), context);
  assert.equal(point.pointerDown(pointer(4, 5, "down"), context), "capture");
  assert.equal(point.pointerUp(pointer(4, 5, "up"), context), "release-capture");
  assert.equal(operations[3][0].entity.role, "PROFILE");
  assert.equal(completions, 4);
  assert.equal(previews.some((value) => value?.point?.[0] === 4), true);

  const coincident = new ConstraintSketchTool("sketch.constraint.coincident");
  coincident.activate(context);
  coincident.pointerDown(pointer(0, 0, "down"), context);
  coincident.pointerUp(pointer(0, 0, "up"), context);
  assert.equal(coincident.pointerMove(pointer(4, 0), context), "consumed");
  assert.deepEqual(previews.at(-1), { reference: references[0], retained: [{ target: "ENTITY", entityId: "line-a", subElement: "END" }] });
  coincident.pointerDown(pointer(0, 0, "down"), context);
  coincident.pointerUp(pointer(0, 0, "up"), context);
  assert.equal(operations[4][0].constraint.kind, "COINCIDENT");
  assert.equal(completions, 5);
  assert.equal(prompts.some((value) => value.includes("第二个点")), true);

  const axisReferences = [
    { target: "ENTITY", entityId: "line-a", subElement: "START" },
    { target: "SKETCH_Y_AXIS", subElement: "DIRECTION" },
    { target: "ENTITY", entityId: "line-a", subElement: "END" },
  ];
  const symmetryViewport = { ...viewport, sketchReferenceAt: () => axisReferences.shift() ?? null };
  const symmetry = new ConstraintSketchTool("SYMMETRY");
  symmetry.activate({ viewport: symmetryViewport });
  for (const [x, y] of [[0, 0], [10, 0]]) {
    symmetry.pointerDown(pointer(x, y, "down"), { viewport: symmetryViewport });
    symmetry.pointerUp(pointer(x, y, "up"), { viewport: symmetryViewport });
  }
  symmetry.pointerMove(pointer(20, 0), { viewport: symmetryViewport });
  assert.equal(previews.at(-1).retained.some((reference) => reference.target === "SKETCH_Y_AXIS"), true,
    "selected UV axis must remain highlighted while choosing the final symmetry point");
  symmetry.cancel({ viewport: symmetryViewport });

  const circleIndex = operations.length;
  const circle = new CircleSketchTool();
  circle.pointerDown(pointer(0, 0, "down"), context); circle.pointerUp(pointer(0, 0, "up"), context);
  circle.pointerDown(pointer(0, 10, "down"), context); circle.pointerUp(pointer(0, 10, "up"), context);
  assert.equal(operations[circleIndex][0].entity.kind, "CIRCLE");
  assert.equal(operations[circleIndex][0].entity.radius, 10);

  const polylineIndex = operations.length;
  const polyline = new PolylineSketchTool();
  polyline.pointerDown(pointer(0, 0, "down"), context); polyline.pointerUp(pointer(0, 0, "up"), context);
  polyline.pointerDown(pointer(10, 0, "down"), context); polyline.pointerUp(pointer(10, 0, "up"), context);
  polyline.pointerDown(pointer(10, 10, "down"), context); polyline.pointerUp(pointer(10, 10, "up"), context);
  polyline.keyDown({ key: "Enter" }, context);
  assert.equal(operations[polylineIndex].filter((item) => item.type === "ADD_ENTITY").length, 2);
  assert.equal(operations[polylineIndex].filter((item) => item.type === "ADD_CONSTRAINT").length, 1);

  const splineIndex = operations.length;
  const spline = new SplineSketchTool();
  for (const [x, y, timeStamp] of [[0, 30, 1000], [10, 35, 2000], [20, 30, 3000], [20, 30, 3200]]) {
    const down = { ...pointer(x, y, "down"), originalEvent: { timeStamp } };
    spline.pointerDown(down, context);
    spline.pointerUp({ ...pointer(x, y, "up"), originalEvent: { timeStamp: timeStamp + 20 } }, context);
  }
  assert.equal(operations[splineIndex][0].entity.kind, "SPLINE");
  assert.equal(operations[splineIndex][0].entity.controlPoints.length, 3);

  references.push({ target: "ENTITY", entityId: "line-dimension", subElement: "DIRECTION" });
  const dimensionIndex = operations.length;
  const length = new ConstraintSketchTool("LENGTH");
  length.pointerDown(pointer(0, 0, "down"), context); length.pointerUp(pointer(0, 0, "up"), context);
  length.pointerMove(pointer(10, 8), context);
  length.pointerDown(pointer(10, 8, "down"), context); length.pointerUp(pointer(10, 8, "up"), context);
  length.keyDown({ key: "2" }, context); length.keyDown({ key: "5" }, context); length.keyDown({ key: "Enter" }, context);
  assert.equal(operations[dimensionIndex][0].constraint.value, 12.5);
  assert.equal(operations[dimensionIndex][0].constraint.unit, "mm");
  assert.deepEqual(operations[dimensionIndex][0].constraint.labelPosition, { x: 10, y: 8 });

  references.push({ target: "ENTITY", entityId: "line-smart", subElement: "WHOLE" });
  const smartLengthIndex = operations.length;
  const smartLength = new LinearDimensionSketchTool();
  smartLength.pointerDown(pointer(2, 2, "down"), context); smartLength.pointerUp(pointer(2, 2, "up"), context);
  smartLength.pointerMove(pointer(12, 9), context);
  smartLength.pointerDown(pointer(12, 9, "down"), context); smartLength.pointerUp(pointer(12, 9, "up"), context);
  smartLength.keyDown({ key: "4" }, context); smartLength.keyDown({ key: "0" }, context); smartLength.keyDown({ key: "Enter" }, context);
  assert.equal(operations[smartLengthIndex][0].constraint.kind, "LENGTH");

  references.push({ target: "ENTITY", entityId: "line-smart", subElement: "START" },
    { target: "ENTITY", entityId: "line-smart", subElement: "END" });
  const smartDistanceIndex = operations.length;
  const smartDistance = new LinearDimensionSketchTool();
  for (const [x, y] of [[0, 0], [20, 0]]) {
    smartDistance.pointerDown(pointer(x, y, "down"), context); smartDistance.pointerUp(pointer(x, y, "up"), context);
  }
  smartDistance.pointerDown(pointer(10, 10, "down"), context); smartDistance.pointerUp(pointer(10, 10, "up"), context);
  smartDistance.keyDown({ key: "2" }, context); smartDistance.keyDown({ key: "0" }, context); smartDistance.keyDown({ key: "Enter" }, context);
  assert.equal(operations[smartDistanceIndex][0].constraint.kind, "DISTANCE");
  assert.equal(dimensionRequests.length, 3,"all dimensional placement paths open the common editor");
  assert.equal(dimensionRequests.at(-2).kind,"LENGTH");
  assert.equal(dimensionRequests.at(-1).kind,"DISTANCE");
  await new Promise(resolve=>setImmediate(resolve));

  const renderModel = buildSketchRenderModel({
    id: "sketch-1", type: "SKETCH", sketch: { entities: [
      { id: "point-1", kind: "POINT", role: "PROFILE", point: { x: 4, y: 5 } },
      { id: "line-1", kind: "LINE", role: "PROFILE", start: { x: 0, y: 0 }, end: { x: 2, y: 0 } },
    ] },
  });
  assert.deepEqual(renderModel.profilePoints, [[4, 5]]);
  assert.deepEqual(renderModel.profileLines, [[0, 0], [2, 0]]);
  assert.deepEqual(renderModel.endpoints, [[0, 0], [2, 0]]);

  const draftPoints=[[12,8],[35,8],[35,30]];
  assert.deepEqual(resolveSketchSnap([12.6,8.5],[],10,10,11,["ENDPOINT"],undefined,draftPoints)?.point,[12,8]);
  assert.equal(resolveSketchSnap([35.6,8.3],[],10,10,11,["ENDPOINT"],undefined,draftPoints)?.draftPointIndex,1);
  assert.equal(resolveSketchSnap([12.6,8.5],[],10,10,11,["GRID"],undefined,draftPoints),undefined);
  let draft=[];
  const draftViewport={...context.viewport,setSketchDraftPoints:points=>{draft=[...points]},
    sketchPoint:(x,y)=>resolveSketchSnap([x,y],[],10,10,11,["ENDPOINT"],undefined,draft)?.point??[x,y]};
  const closing=new PolylineSketchTool(),closingContext={...context,viewport:draftViewport},closingIndex=operations.length;
  for(const [x,y] of [[12,8],[35,8],[35,30],[12.6,8.5]]){closing.pointerDown(pointer(x,y,"down"),closingContext);closing.pointerUp(pointer(x,y,"up"),closingContext);}
  assert.equal(operations[closingIndex].filter(o=>o.type==="ADD_ENTITY").length,3);
  assert.equal(operations[closingIndex].filter(o=>o.type==="ADD_CONSTRAINT"&&o.constraint.kind==="COINCIDENT").length,3);
  assert.deepEqual(draft,[],"commit releases transient endpoints");
  const snapEntities = [{ id: "line-a", kind: "LINE", role: "PROFILE",
    start: { x: 0, y: 0 }, end: { x: 20, y: 0 } }];
  assert.deepEqual(resolveSketchSnap([0.7, 0.4], snapEntities, 10), {
    point: [0, 0], kind: "ORIGIN", distancePixels: Math.hypot(0.7, 0.4) * 10,
  });
  const endpointSnap = resolveSketchSnap([19.4, 0.2], snapEntities, 10);
  assert.deepEqual({ ...endpointSnap, distancePixels: undefined }, {
    point: [20, 0], kind: "ENDPOINT", distancePixels: undefined, entityId: "line-a", subElement: "END",
  });
  assert.ok(Math.abs(endpointSnap.distancePixels - Math.hypot(0.6, 0.2) * 10) < 1e-10);
  assert.equal(resolveSketchSnap([30.1, 24.9], [], 1), undefined);
  assert.equal(resolveSketchSnap([30.1, 24.9], [], 1, 10, 11, ["GRID"])?.kind, "GRID");
  assert.equal(resolveSketchSnap([10.2, 0.6], snapEntities, 10)?.kind, "MIDPOINT");
  assert.equal(resolveSketchSnap([0.1, 0.1], snapEntities, 10, 10, 11, ["GRID"])?.kind, "GRID");
  assert.equal(resolveSketchSnap([19.9, 0.1], snapEntities, 10, 10, 11, ["MIDPOINT"]), undefined);
  const curvedSnapEntities = [
    { id: "circle-a", kind: "CIRCLE", role: "PROFILE", center: { x: 30, y: 30 }, radius: 10 },
    { id: "arc-a", kind: "ARC", role: "PROFILE", center: { x: 0, y: 30 }, radius: 10, startAngle: 0, endAngle: Math.PI },
    { id: "spline-a", kind: "SPLINE", role: "PROFILE", controlPoints: [{ x: 0, y: 50 }, { x: 10, y: 55 }, { x: 20, y: 50 }], degree: 2 },
  ];
  assert.equal(resolveSketchSnap([30.2, 29.9], curvedSnapEntities, 10)?.kind, "CENTER");
  assert.equal(resolveSketchSnap([39.8, 30.1], curvedSnapEntities, 10)?.kind, "CURVE");
  assert.equal(resolveSketchSnap([10.1, 30.1], curvedSnapEntities, 10)?.kind, "ENDPOINT");
  assert.equal(resolveSketchSnap([4.375, 53.125], curvedSnapEntities, 10), undefined, "unsupported spline interior cannot silently lose an automatic point-on-object relationship");
  assert.equal(selectionCaptureKind({ kind: "plane", id: "xy", plane: "XY" }), "DATUM_PLANE");
  assert.equal(selectionCaptureKind({ kind: "axis", id: "x", axis: "X" }), "DATUM_AXIS");
  assert.equal(selectionCaptureKind({ kind: "vertex", id: "v1", topologyId: 1 }), "POINT");
  assert.equal(allowsSelection({ ...DEFAULT_CAPTURE_SETTINGS, selection: ["POINT"] },
    { kind: "vertex", id: "v1", topologyId: 1 }), true);
  assert.equal(allowsSelection({ ...DEFAULT_CAPTURE_SETTINGS, selection: ["POINT"] },
    { kind: "face", id: "f1", topologyId: 1 }), false);
  assert.equal(allowsSelectionInContext(DEFAULT_CAPTURE_SETTINGS,
    { kind: "visual", id: "current", visualType: "CURVE", featureId: "sketch-a", entityId: "line-a" }, "sketch-a"), true);
  assert.equal(allowsSelectionInContext(DEFAULT_CAPTURE_SETTINGS,
    { kind: "visual", id: "other", visualType: "CURVE", featureId: "sketch-b", entityId: "line-b" }, "sketch-a"), false);
  assert.equal(allowsSelectionInContext(DEFAULT_CAPTURE_SETTINGS,
    { kind: "plane", id: "pad-plane", plane: "XY" }, "sketch-a"), false);

  const THREE = await import(require.resolve("three"));
  const index = new SelectionIndex();
  const near = new THREE.Mesh(new THREE.PlaneGeometry(10, 10)); near.position.z = -1; near.updateMatrixWorld();
  const far = new THREE.Mesh(new THREE.PlaneGeometry(10, 10)); far.position.z = -2; far.updateMatrixWorld();
  index.registerPick(near, () => ({ kind: "face", id: "near", topologyId: 1 }));
  index.registerPick(far, () => ({ kind: "vertex", id: "far", topologyId: 2 }));
  assert.equal(index.pick(new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)),
    (selection) => selection.kind === "vertex")?.id, "far");
  const layeredIndex = new SelectionIndex();
  const modelFace = new THREE.Mesh(new THREE.PlaneGeometry(10, 10)); modelFace.position.z = -1; modelFace.updateMatrixWorld();
  const datumPlane = new THREE.Mesh(new THREE.PlaneGeometry(10, 10)); datumPlane.position.z = -3; datumPlane.updateMatrixWorld();
  layeredIndex.registerPick(modelFace, () => ({ kind: "face", id: "model-face", topologyId: 1 }), 20);
  layeredIndex.registerPick(datumPlane, () => ({ kind: "plane", id: "datum-plane", plane: "XY" }), 200, 10);
  assert.equal(layeredIndex.pick(new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)))?.id, "datum-plane",
    "datum interaction layer must win even when model geometry is closer to the camera");
  const hiddenParent=new THREE.Group(),hiddenPick=new THREE.Mesh(new THREE.SphereGeometry(1),new THREE.MeshBasicMaterial());
  hiddenPick.position.z=-1;hiddenParent.add(hiddenPick);hiddenParent.visible=false;
  const hiddenIndex=new SelectionIndex();hiddenIndex.registerPick(hiddenPick,()=>({kind:"plane",id:"hidden",plane:"XY"}),100);
  assert.equal(hiddenIndex.pick(new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,0,-1))),null,
    "a pick root with any hidden ancestor must not be selectable");
  const childObject = new THREE.Group();
  index.register({ kind: "sketch", id: "sketch-1", treeNodeId: "document/body/sketch:1" }, childObject);
  assert.equal(index.objectsFor({ kind: "face", id: "face-1", topologyId: 1,
    treeNodeId: "document/body" }).includes(childObject), false);
  assert.equal(index.objectsFor({ kind: "tree", id: "body", treeNodeId: "document/body",
    expandTreeDescendants: true }).includes(childObject), true);
  const relatedLine = new THREE.Group();
  const constraintSelection = { kind: "sketch-constraint", id: "constraint-1", featureId: "sketch-1",
    constraintId: "length-1", constraintType: "LENGTH" };
  index.register(constraintSelection, childObject);
  index.associate(constraintSelection, relatedLine);
  assert.equal(index.objectsFor(constraintSelection).includes(relatedLine), true);
  near.geometry.dispose(); far.geometry.dispose();

  assert.deepEqual(resolveTreeSelection(["a", "b", "c", "d"], [], "b", undefined, {}), ["b"]);
  assert.deepEqual(resolveTreeSelection(["a", "b", "c", "d"], ["b"], "d", "b", { ctrl: true }), ["b", "d"]);
  assert.deepEqual(resolveTreeSelection(["a", "b", "c", "d"], ["b", "d"], "b", "d", { ctrl: true }), ["d"]);
  assert.deepEqual(resolveTreeSelection(["a", "b", "c", "d"], ["a"], "d", "b", { shift: true }), ["b", "c", "d"]);
  assert.deepEqual(resolveTreeSelection(["a", "b", "c", "d"], ["a"], "d", "b", { ctrl: true, shift: true }), ["a", "b", "c", "d"]);
  assert.equal(closestTreeKey([{ key: "document", children: [{ key: "document/body" }] }],
    "document/body/imported-face:42"), "document/body");
  assert.equal(resultBodyFeatureTreeNode({ id: "document", kind: "PART", name: "Part", children: [
    { id: "document/body", kind: "BODY", name: "PartBody", children: [
      { id: "document/body/import:1", kind: "IMPORT", name: "Import" },
      { id: "document/body/pad:2", kind: "PAD", name: "Extrude" },
    ] },
  ] }, "document/body"), "document/body/pad:2");

  let additivePick = false;
  const selector = new SelectionController((_x, _y, additive) => { additivePick = additive; }, () => {}, () => {});
  const controlPointer = { ...pointer(5, 5, "down"), state: { ...pointer(5, 5, "down").state,
    modifiers: { ctrl: true, shift: false, alt: false, meta: false } } };
  selector.pointerDown(controlPointer);
  selector.pointerUp({ ...controlPointer, phase: "up" });
  assert.equal(additivePick, true);

  let dimensionDragUpdates=0,dimensionDragFinished=0,dimensionEdits=0;
  const revealed=[];
  let annotation={kind:"sketch-constraint",featureId:"sketch",constraintId:"length"};
  viewport.selectionAt=()=>annotation;
  viewport.revealSketchConstraint=selection=>revealed.push(selection.constraintId);
  viewport.beginDimensionDrag=()=>true;
  viewport.updateDimensionDrag=()=>{dimensionDragUpdates+=1;};
  viewport.finishDimensionDrag=()=>{dimensionDragFinished+=1;};
  viewport.editDimensionAt=()=>{dimensionEdits+=1;return true;};
  const dimensionSelector=new (await server.ssrLoadModule("/src/cad/tool/cad-tool.ts")).SelectTool();
  const dragDown=pointer(8,8,"down");
  assert.equal(dimensionSelector.pointerDown(dragDown,context),"capture");
  dimensionSelector.pointerMove({...pointer(12,12),pointerId:dragDown.pointerId},context);
  assert.equal(dimensionSelector.pointerUp({...pointer(12,12,"up"),pointerId:dragDown.pointerId},context),"release-capture");
  assert.equal(dimensionDragUpdates,1);assert.equal(dimensionDragFinished,1);
  const firstClickDown={...pointer(8,8,"down"),originalEvent:{timeStamp:100}};
  assert.equal(dimensionSelector.pointerDown(firstClickDown,context),"capture");
  assert.equal(dimensionSelector.pointerUp({...pointer(8,8,"up"),originalEvent:{timeStamp:120}},context),"release-capture");
  const secondClickDown={...pointer(8,8,"down"),originalEvent:{timeStamp:200}};
  assert.equal(dimensionSelector.pointerDown(secondClickDown,context),"capture");
  assert.equal(dimensionSelector.pointerUp({...pointer(8,8,"up"),originalEvent:{timeStamp:220}},context),"release-capture");
  assert.equal(dimensionEdits,1);
  viewport.beginDimensionDrag=()=>false;
  viewport.editDimensionAt=()=>false;
  assert.deepEqual(revealed,["length"]);
  const oldRetain=viewport.retainSelections;
  viewport.retainSelections=()=>{};
  const clickBadge=(id,time)=>{
    annotation={...annotation,constraintId:id};
    assert.equal(dimensionSelector.pointerDown(firstClickDown,context),"capture");
    dimensionSelector.pointerUp({...pointer(8,8,"up"),originalEvent:{timeStamp:time}},context);
  };
  clickBadge("horizontal",400);clickBadge("parallel",500);
  assert.deepEqual(revealed,["length"],"two different overlapping badges never form a double click");
  clickBadge("parallel",600);
  assert.deepEqual(revealed,["length","parallel"]);
  assert.equal(dimensionEdits,1);
  assert.equal(dimensionDragFinished,3,"badge gestures do not finish dimension drags");
  viewport.retainSelections=oldRetain;
  viewport.selectionAt=()=>null;

  const {AssemblyConstraintTool,AssemblyMoveTool,assemblyGeometryRef}=await server.ssrLoadModule("/src/cad/tool/cad-tool.ts");
  assert.deepEqual(assemblyGeometryRef({kind:"edge",id:"edge",instanceId:"a",geometryKey:"g",topologyId:7}),
    {instanceId:"a",kind:"EDGE",geometryKey:"g",topologyId:7});
  assert.deepEqual(assemblyGeometryRef({kind:"vertex",id:"vertex",instanceId:"b",geometryKey:"g",topologyId:3}),
    {instanceId:"b",kind:"VERTEX",geometryKey:"g",topologyId:3});
  const {selectionModeForTool}=await server.ssrLoadModule("/src/cad/interaction/selection-mode.ts");
  const precise={kind:"face",id:"face-a",instanceId:"instance-a",occurrencePath:"root/instance-a/body",geometryKey:"g",topologyId:1};
  assert.equal(selectionModeForTool("select").project(precise),precise,"default mode preserves exact geometry identity");
  assert.deepEqual(selectionModeForTool("assembly.move").project(precise),{
    kind:"instance",id:"instance-a",instanceId:"instance-a",occurrencePath:"instance-a",visualKey:"occurrence:instance-a",
    documentId:undefined,
  },"move mode projects geometry hits to their owning instance");
  assert.equal(selectionModeForTool("assembly.fix").project(precise)?.kind,"instance","fix only selects occurrences");
  assert.equal(selectionModeForTool("assembly.rigid").project(precise)?.kind,"instance","rigid only selects occurrences");
  let manipulatorActive=true,moveSelectionCalls=0;
  viewport.moveManipulatorPointerDown=()=>manipulatorActive;
  viewport.moveManipulatorPointerMove=()=>false;
  viewport.moveManipulatorPointerUp=()=>false;
  viewport.retainSelections=()=>{moveSelectionCalls+=1;};
  const moveTool=new AssemblyMoveTool();
  assert.equal(moveTool.pointerDown(pointer(5,5,"down"),context),"capture","gizmo pointerdown is owned by the move tool");
  assert.equal(moveSelectionCalls,0);
  manipulatorActive=false;viewport.selectionAt=()=>null;
  assert.equal(moveTool.pointerDown(pointer(5,5,"down"),context),"consumed");assert.equal(moveSelectionCalls,1,"explicit blank click clears the move target");
  const assemblySelections=[
    {kind:"face",id:"face-a",instanceId:"instance-a",geometryKey:"geometry-a",topologyId:2},
    {kind:"face",id:"face-b",instanceId:"instance-b",geometryKey:"geometry-b",topologyId:4},
  ];
  let assemblyPick=0,retainedAssembly=[],assemblyRequest;
  viewport.selectionAt=()=>assemblySelections[assemblyPick++];
  viewport.retainSelections=(values)=>{retainedAssembly=values;};
  viewport.requestAssemblyConstraint=(kind,references)=>{assemblyRequest={kind,references};};
  const assemblyTool=new AssemblyConstraintTool("coincident");
  const assemblyFirst=pointer(10,10,"down");
  assert.equal(assemblyTool.pointerDown(assemblyFirst,context),"capture");
  assert.equal(assemblyTool.pointerUp({...pointer(10,10,"up"),pointerId:assemblyFirst.pointerId},context),"release-capture");
  assert.equal(retainedAssembly.length,1,"the first assembly pick must survive pointerup");
  const assemblySecond=pointer(20,20,"down");
  assert.equal(assemblyTool.pointerDown(assemblySecond,context),"capture");
  assert.deepEqual(assemblyRequest,{kind:"coincident",references:[
    {instanceId:"instance-a",kind:"FACE",geometryKey:"geometry-a",topologyId:2},
    {instanceId:"instance-b",kind:"FACE",geometryKey:"geometry-b",topologyId:4},
  ]});
  assert.equal(retainedAssembly.length,2);

  const manager = new ToolManager(context);
  manager.register(new (await server.ssrLoadModule("/src/cad/tool/cad-tool.ts")).SelectTool());
  manager.register(new LineSketchTool());
  manager.activate("sketch.line");
  assert.equal(manager.keyDown({ key: "Escape" }), "consumed");
  assert.equal(manager.activeToolID, "select");
  const project = ([x, y]) => ({ x: x * 10, y: y * 10 });
  assert.deepEqual(resolveSketchReference({ x: 3, y: 2 }, snapEntities, project, "POINT"),
    { target: "SKETCH_ORIGIN", subElement: "POINT" });
  assert.deepEqual(resolveSketchReference({ x: 0, y: 0 }, snapEntities, project, "SYMMETRY_CENTER"),
    { target: "SKETCH_ORIGIN", subElement: "POINT" }, "origin must win over both intersecting intrinsic axes");
  assert.deepEqual(resolveSketchReference({ x: 198, y: 1 }, snapEntities, project, "POINT"),
    { target: "ENTITY", entityId: "line-a", subElement: "END" });
  assert.deepEqual(resolveSketchReference({ x: 400, y: 2 }, [], project, "LINE"),
    { target: "SKETCH_X_AXIS", subElement: "DIRECTION" });
  assert.deepEqual(resolveSketchReference({ x: 2, y: 400 }, [], project, "LINE"),
    { target: "SKETCH_Y_AXIS", subElement: "DIRECTION" });
  const constraintEntities = [
    { id: "point-a", kind: "POINT", role: "PROFILE", point: { x: 0, y: 0 } },
    { id: "point-b", kind: "POINT", role: "PROFILE", point: { x: 20, y: 10 } },
    { id: "line-a", kind: "LINE", role: "PROFILE", start: { x: 0, y: 0 }, end: { x: 20, y: 0 } },
    { id: "line-b", kind: "LINE", role: "PROFILE", start: { x: 0, y: 0 }, end: { x: 0, y: 20 } },
    { id: "circle-a", kind: "CIRCLE", role: "PROFILE", center: { x: 30, y: 20 }, radius: 8 },
    { id: "arc-a", kind: "ARC", role: "PROFILE", center: { x: 50, y: 20 }, radius: 8, startAngle: 0, endAngle: Math.PI },
    { id: "spline-a", kind: "SPLINE", role: "PROFILE", controlPoints: [{ x: 0, y: 30 }, { x: 10, y: 35 }, { x: 20, y: 30 }], degree: 2 },
  ];
  const ref = (entityId, subElement = "WHOLE") => ({ target: "ENTITY", entityId, subElement });
  const fixtures = {
    COINCIDENT: [ref("point-a", "POINT"), ref("line-a", "START")],
    PARALLEL: [ref("line-a", "DIRECTION"), ref("line-b", "DIRECTION")], FIXED: [ref("line-a")],
    FIXED_POINT: [ref("point-a", "POINT")], HORIZONTAL: [ref("line-a", "DIRECTION")],
    VERTICAL: [ref("line-b", "DIRECTION")], PERPENDICULAR: [ref("line-a", "DIRECTION"), ref("line-b", "DIRECTION")],
    TANGENT: [ref("line-a"), ref("circle-a")], EQUAL: [ref("line-a"), ref("line-b")],
    DISTANCE: [ref("point-a", "POINT"), ref("point-b", "POINT")], LENGTH: [ref("line-a", "DIRECTION")],
    RADIUS: [ref("circle-a")], DIAMETER: [ref("arc-a")], ANGLE: [ref("line-a", "DIRECTION"), ref("line-b", "DIRECTION")],
    CONCENTRIC: [ref("circle-a"), ref("arc-a")], POINT_ON_OBJECT: [ref("point-a", "POINT"), ref("line-a")],
    MIDPOINT: [ref("point-a", "POINT"), ref("line-a", "DIRECTION")],
    SYMMETRY: [ref("point-a", "POINT"), ref("line-a", "DIRECTION"), ref("point-b", "POINT")],
  };
  assert.equal(measureSketchDimension("LENGTH", fixtures.LENGTH, constraintEntities), 20);
  assert.equal(measureSketchDimension("DISTANCE", fixtures.DISTANCE, constraintEntities), Math.hypot(20, 10));
  assert.equal(measureSketchDimension("DISTANCE", [ref("point-b", "POINT"),
    { target: "SKETCH_X_AXIS", subElement: "DIRECTION" }], constraintEntities), 10);
  assert.equal(measureSketchDimension("RADIUS", fixtures.RADIUS, constraintEntities), 8);
  assert.equal(measureSketchDimension("DIAMETER", fixtures.DIAMETER, constraintEntities), 16);
  assert.equal(measureSketchDimension("ANGLE", fixtures.ANGLE, constraintEntities), 90);
  assert.ok(Math.abs(measureSketchDimension("ANGLE", [ref("line-a", "DIRECTION"), ref("line-obtuse", "DIRECTION")],
    [...constraintEntities, { id: "line-obtuse", kind: "LINE", role: "PROFILE", start: { x: 0, y: 0 },
      end: { x: -10, y: 10 * Math.sqrt(3) } }]) - 120) < 1e-10);
  assert.equal(TOOLBAR_CONSTRAINT_KINDS.length, 22);
  for (const [kind, refs] of Object.entries(fixtures)) {
    const definition = constraintDefinition(kind);
    assert.equal(definition.picks.length, refs.length, `${kind} selection count`);
    const layout = buildSketchConstraintLayout({ id: `constraint-${kind}`, kind, references: refs,
      fixedPoint: kind === "FIXED_POINT" ? { x: 0, y: 0 } : undefined,
      value: definition.unit ? 12.5 : undefined, unit: definition.unit }, constraintEntities);
    assert.ok(layout.anchors.length > 0 || layout.segments.length > 0, `${kind} must have a viewport glyph`);
    if (definition.dimension !== "none") {
      assert.ok(layout.segments.length >= 3, `${kind} must have leaders and arrow geometry`);
      assert.ok(layout.label?.text, `${kind} must have a dimension label`);
    }
  }
  const placedLayout = buildSketchConstraintLayout({ id: "placed-length", kind: "LENGTH",
    references: [ref("line-a", "DIRECTION")], value: 20, unit: "mm", labelPosition: { x: 10, y: -12 } }, constraintEntities);
  assert.deepEqual(placedLayout.label?.position, [10, -12]);
  const identityProject = ([x, y]) => ({ x, y });
  assert.equal(resolveSketchReference({ x: 10, y: 32 }, constraintEntities, identityProject, "SOLVER_CURVE")?.target,
    "SKETCH_Y_AXIS", "point-on-object must expose intrinsic axes while rejecting splines");
  assert.equal(resolveSketchReference({ x: 38, y: 20 }, constraintEntities, identityProject, "EQUAL_CURVE", 12, 110,
    ref("line-a")), null, "equal line must reject a circular second element");
  assert.equal(resolveSketchReference({ x: 38, y: 20 }, constraintEntities, identityProject, "EQUAL_CURVE", 12, 110,
    ref("circle-a"))?.entityId, "arc-a", "accepted circle is excluded; the other compatible arc remains selectable");
  assert.equal(resolveSketchReference({ x: 10, y: 0 }, constraintEntities, identityProject, "TANGENT_CURVE", 12, 110,
    ref("line-b")), null, "line-line tangent must be rejected while selecting");
  assert.equal(resolveSketchReference({ x: 38, y: 20 }, constraintEntities, identityProject, "TANGENT_CURVE", 12, 110,
    ref("line-a"))?.entityId, "arc-a", "an eligible arc endpoint wins inside its point marker range");
  assert.equal(resolveSketchReference({ x: 10, y: 0 }, constraintEntities, identityProject, "SYMMETRY_CENTER")?.subElement,
    "POINT", "an exposed point marker is preferred to the supporting line inside its capture radius");
  assert.equal(formatSketchDimensionValue(12.3456, "mm"), "12.35");
  assert.equal(formatSketchDimensionValue(12.3456, "deg"), "12.35");
  assert.equal(perspectiveWorldUnitsPerPixel(200, 50, 800), perspectiveWorldUnitsPerPixel(100, 50, 800)*2,
    "sprite world scale must compensate camera depth to preserve screen pixels");
  assert.equal(axisDragWorldDelta(new THREE.Vector2(12,0),new THREE.Vector2(2,0)),6,
    "assembly translation must reproduce the pointer displacement through the camera projection");
  assert.equal(axisDragWorldDelta(new THREE.Vector2(12,0),new THREE.Vector2(20,0)),0.6,
    "a zoomed projected axis needs less world displacement for the same CSS drag");
  assert.equal(stableAxisDragWorldDelta(new THREE.Vector2(3,0),new THREE.Vector2(0.001,0),0.1),0,
    "an axis that is nearly parallel to the view must not amplify the first pointer move");
  assert.equal(stableAxisDragWorldDelta(new THREE.Vector2(3,0),new THREE.Vector2(10,0),0.1),0.3,
    "a well-conditioned projected axis must reproduce incremental screen displacement");
  assert.equal(stableAngularDragDelta(new THREE.Vector2(3,0),new THREE.Vector2(0.01,0)),0,
    "an edge-on rotation tangent must not create a first-frame angle jump");
  assert.ok(Math.abs(stableAngularDragDelta(new THREE.Vector2(4,0),new THREE.Vector2(80,0))-0.05)<1e-12);
  const perspectiveAxis=(parameter)=>new THREE.Vector2(100+10*parameter/(1+0.01*parameter),50);
  const projectedParameter=solveScreenConstrainedParameter(new THREE.Vector2(130,50),0,perspectiveAxis,0.1);
  assert.ok(perspectiveAxis(projectedParameter).distanceTo(new THREE.Vector2(130,50))<1e-7,
    "axis drag must solve the handle endpoint screen position as perspective depth changes");
  const rotationCircle=(angle)=>new THREE.Vector2(200+80*Math.cos(angle),150+45*Math.sin(angle));
  const projectedAngle=solveScreenConstrainedParameter(rotationCircle(0.32),0,rotationCircle,1e-3,8,Math.PI/8);
  assert.ok(rotationCircle(projectedAngle).distanceTo(rotationCircle(0.32))<1e-7,
    "rotation drag must keep the axis-end circle under the pointer on a projected ellipse");
  const translatedPose=transformAroundWorldPivot(new THREE.Vector3(125,40,-10),new THREE.Quaternion(),
    new THREE.Vector3(130,40,-10),new THREE.Vector3(142,40,-10),new THREE.Quaternion());
  assert.deepEqual(translatedPose.position.toArray(),[137,40,-10],
    "a non-origin instance must preserve its initial offset while its manipulator follows the pointer");
  const quarterTurn=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI/2);
  const rotatedPose=transformAroundWorldPivot(new THREE.Vector3(125,40,-10),new THREE.Quaternion(),
    new THREE.Vector3(120,40,-10),new THREE.Vector3(120,40,-10),quarterTurn);
  assert.ok(rotatedPose.position.distanceTo(new THREE.Vector3(120,45,-10))<1e-10,
    "rotation must retain the selected world pivot without an initial angle jump");
  const faceNormal=new THREE.Vector3(0.2,-0.4,0.8).normalize();
  const faceFrame=manipulatorFrame(faceNormal,"plane");
  assert.ok(new THREE.Vector3(0,0,1).applyQuaternion(faceFrame).distanceTo(faceNormal)<1e-10,
    "a face pick must align manipulator Z with the world face normal");
  const edgeDirection=new THREE.Vector3(-0.3,0.7,0.2).normalize();
  const edgeFrame=manipulatorFrame(edgeDirection,"line");
  assert.ok(new THREE.Vector3(1,0,0).applyQuaternion(edgeFrame).distanceTo(edgeDirection)<1e-10,
    "an edge pick must align manipulator X with the world edge tangent");
  const fitPoints = [[0, 0], [5, 8], [10, -2], [15, 4]];
  const interpolated = sampleInterpolatingSpline(fitPoints, false, 48);
  for (const fitPoint of fitPoints) assert.equal(interpolated.some((point) => Math.hypot(point[0]-fitPoint[0], point[1]-fitPoint[1]) < 1e-9), true);
  const pointMaterial = new CadShaderLibrary().createMaterial("cad.point");
  assert.match(pointMaterial.fragmentShader, /abs\(p\.x - p\.y\)/);
  pointMaterial.dispose();
  const constraintMaterial = new CadShaderLibrary().createMaterial("cad.constraint.glyph");
  assert.match(constraintMaterial.fragmentShader, /uniform float uGlyph/);
  assert.equal(constraintMaterial.depthTest, false);
  assert.equal(constraintMaterial.depthWrite, false);
  constraintMaterial.dispose();
  const datumPlaneMaterial = new CadShaderLibrary().createMaterial("cad.datum.plane");
  assert.equal(datumPlaneMaterial.depthTest, false, "datum planes must remain visible and selectable through solids");
  assert.equal(datumPlaneMaterial.depthWrite, false);
  assert.match(datumPlaneMaterial.fragmentShader, /border/);
  assert.match(datumPlaneMaterial.fragmentShader, /0\.92/,
    "datum plane outlines must remain legible over body surfaces");
  datumPlaneMaterial.dispose();
  const datumLineMaterial = new CadShaderLibrary().createMaterial("cad.datum.line");
  assert.equal(datumLineMaterial.depthTest, false, "datum axes must remain visible and selectable through solids");
  assert.match(datumLineMaterial.fragmentShader, /uDashed/,
    "datum axes expose a dedicated dashed visual style instead of looking like model edges");
  assert.equal(datumAxisHitAccepted(1.7, 1.75), true);
  assert.equal(datumAxisHitAccepted(1.8, 1.75), false,
    "datum axes use a tighter per-pixel acceptance threshold than ordinary model edges");
  assert.equal(datumAxisHitAccepted(undefined, 1.75), false);
  datumLineMaterial.dispose();
  const manipulatorMaterial = new CadShaderLibrary().createMaterial("cad.manipulator.glyph");
  assert.match(manipulatorMaterial.fragmentShader, /abs\(length\(p\)-0\.30\)/,
    "the manipulator center must be an anti-aliased hollow screen glyph");
  assert.doesNotMatch(manipulatorMaterial.fragmentShader, /uGlyph/,
    "only the center ring may use the camera-facing manipulator glyph shader");
  assert.equal(manipulatorMaterial.depthTest, false);
  manipulatorMaterial.dispose();
  let manipulatorPoseChanges=0,manipulatorVisualChanges=0,manipulatorPivotChanges=0;
  const manipulator=new AssemblyManipulator(new CadShaderLibrary(),{
    poseChanged:()=>manipulatorPoseChanges++,visualChanged:()=>manipulatorVisualChanges++,pivotChanged:()=>manipulatorPivotChanges++,
    snapPivot:()=>undefined,dragStarted:()=>{},dragFinished:()=>{},
  });
  const manipulatorCamera=new THREE.PerspectiveCamera(42,800/600,0.1,100);
  manipulatorCamera.position.set(3,-4,3);manipulatorCamera.lookAt(0,0,0);manipulatorCamera.updateMatrixWorld(true);
  manipulator.attach(new THREE.Vector3());manipulator.updateScale(manipulatorCamera,{cssWidth:800,cssHeight:600,devicePixelRatio:1});
  assert.ok(Math.abs(manipulator.object.scale.x-worldUnitsPerCssPixel(manipulatorCamera,new THREE.Vector3(),
    {cssWidth:800,cssHeight:600,devicePixelRatio:1})*98*1.2)<1e-12,
  "the complete manipulator must use the requested 1.2 screen-size scale");
  manipulator.root.updateMatrixWorld(true);
  const fakeSurface={clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({width:800,height:600})};
  assert.equal(manipulator.pointerMove(1,400,300,manipulatorCamera,fakeSurface),true);
  assert.equal(manipulatorPoseChanges,0,"hovering after pointerup must never issue another MOVE preview");
  assert.equal(manipulatorVisualChanges,1);
  const screenPoint=(point)=>{const projected=point.project(manipulatorCamera);return new THREE.Vector2(
    (projected.x+1)*400,(1-projected.y)*300);};
  const rotationStart=screenPoint(manipulator.object.localToWorld(new THREE.Vector3(0.88,0,0)));
  assert.equal(manipulator.pointerDown(2,rotationStart.x,rotationStart.y,manipulatorCamera,fakeSurface),true);
  const rotationTarget=screenPoint(manipulator.object.localToWorld(new THREE.Vector3(Math.cos(0.2)*0.88,Math.sin(0.2)*0.88,0)));
  manipulator.pointerMove(2,rotationTarget.x,rotationTarget.y,manipulatorCamera,fakeSurface);
  const requestedManipulatorRotation=manipulator.candidatePose().rotation;
  assert.ok(manipulator.object.quaternion.angleTo(new THREE.Quaternion())<1e-12,
    "pointer movement must not advance the manipulator before the authoritative preview response");
  manipulator.setPreviewPose(new THREE.Vector3(),requestedManipulatorRotation);
  manipulator.pointerUp(2,true);
  const retainedManipulatorFrame=manipulator.object.quaternion.clone();
  manipulator.commitPreviewFrame();
  manipulator.setAuthoritativePose(new THREE.Vector3());
  assert.ok(manipulator.object.quaternion.angleTo(retainedManipulatorFrame)<1e-12,
    "a committed rotation must remain the manipulator frame after pointerup and authoritative pose rebasing");
  assert.equal(manipulatorPivotChanges,1,"a committed rotation must persist the updated manipulator frame");
  manipulator.dispose();
  const sceneCenter=new THREE.Vector3(12,20,8),vertexPoint=new THREE.Vector3(3,4,5);
  const topologyPoints=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial());
  assert.deepEqual(defaultOrbitPivot({point:vertexPoint,distance:1,object:topologyPoints,source:"raycast"},sceneCenter).toArray(),
    vertexPoint.toArray(),"a topology point must be the pivot for the current default orbit gesture");
  assert.deepEqual(defaultOrbitPivot(undefined,sceneCenter).toArray(),sceneCenter.toArray(),
    "the next default orbit gesture must fall back to the current visible-bounds center");
  topologyPoints.geometry.dispose();topologyPoints.material.dispose();
  const highlightLine = makeOcclusionVisibleHighlightLine([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0),
  ], 0xffa62b, 5);
  assert.equal(highlightLine.material.depthTest, false);
  assert.equal(highlightLine.material.depthWrite, false);
  assert.equal(highlightLine.material.linewidth, 5);
  highlightLine.geometry.dispose(); highlightLine.material.dispose();
  const projectedLine = makeSketchOverlayLine([new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0)], 0x52c7ea, 2.75, true);
  assert.equal(projectedLine.material.depthTest, false, "projected geometry must stay legible over coincident body edges");
  assert.equal(projectedLine.material.dashed, true, "projected geometry keeps a distinct dashed semantic style");
  assert.equal(projectedLine.material.linewidth, 2.75);
  projectedLine.geometry.dispose(); projectedLine.material.dispose();
  const datumReferenceLine = makeDatumReferenceLine([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0),
  ], 0xd89422, true);
  assert.equal(datumReferenceLine.material.depthTest, false,
    "datum references use the same occlusion-visible screen-space line contract as selection overlays");
  assert.equal(datumReferenceLine.material.worldUnits, false);
  assert.equal(datumReferenceLine.material.linewidth, 2.25);
  assert.equal(datumReferenceLine.material.dashed, true);
  assert.equal(datumReferenceLine.renderOrder, 92);
  datumReferenceLine.geometry.dispose(); datumReferenceLine.material.dispose();
  assert.equal(defaultDocumentName("PART", [{ name: "Part.1" }, { name: "part.3" }]), "Part.4");
  assert.equal(defaultDocumentName("PRODUCT", [{ name: "Product.1" }, { name: "Product.2" }]), "Product.3");
  const persistedLine = { id: "line-1", featureId: "sketch-1", kind: "POLYLINE",
    semantic: "SKETCH_CURVE", role: "PROFILE", positions: [[0, 0, 0], [2, 0, 0]], selectable: true };
  assert.equal(visualType(persistedLine), "CURVE");
  assert.deepEqual(visualSelection(persistedLine, {
    documentId: "part-1", bodyId: "body-a", versionId: "revision-1", geometryKey: "geometry-1", occurrencePath: "instance-a",
    instanceId: "instance-a", treeNodeId: "product/instance-a/reference/body/sketch:sketch-1",
  }), {
    kind: "visual", patternId:undefined,patternMemberSlot:undefined,sketchReference:undefined,id: "instance-a:sketch-1:line-1", visualType: "CURVE",
    featureId: "sketch-1", entityId: "line-1", role: "PROFILE",
    documentId: "part-1", bodyId: "body-a", versionId: "revision-1", contextVariantKey: undefined,
    instancePath: undefined, geometryKey: "geometry-1", occurrencePath: "instance-a",
    instanceId: "instance-a", treeNodeId: "product/instance-a/reference/body/sketch:sketch-1",
  });
  const persistedConstraint = { id: "parallel-1", featureId: "sketch-1", kind: "LINE_SEGMENTS",
    semantic: "SKETCH_CONSTRAINT", entityType: "PARALLEL", positions: [[0, 0, 0], [0, 2, 0]], selectable: true };
  assert.equal(visualType(persistedConstraint), "CURVE");
  assert.deepEqual(visualSelection(persistedConstraint, {
    documentId: "part-1", bodyId: "body-a", versionId: "revision-1", geometryKey: "geometry-1", occurrencePath: "instance-a",
    instanceId: "instance-a", treeNodeId: "product/instance-a/reference/body/sketch:sketch-1/constraints/logical/constraint:parallel-1",
  }), {
    kind: "sketch-constraint", id: "instance-a:sketch-1:constraint:parallel-1",
    featureId: "sketch-1", constraintId: "parallel-1", constraintType: "PARALLEL",
    documentId: "part-1", bodyId: "body-a", versionId: "revision-1", contextVariantKey: undefined,
    instancePath: undefined, geometryKey: "geometry-1", occurrencePath: "instance-a",
    instanceId: "instance-a", treeNodeId: "product/instance-a/reference/body/sketch:sketch-1/constraints/logical/constraint:parallel-1",
  });

  const rootProductView = { document: { id: "product", type: "PRODUCT" } };
  const activePartView = { document: { id: "part", type: "PART" }, part: { features: [{ id: "sketch-1" }] } };
  assert.equal(sketchInteractionView(rootProductView, { view: activePartView }), activePartView,
    "Product in-context sketch tools must read the active occurrence's Part view");
  assert.equal(sketchInteractionView(activePartView), activePartView);

  console.log("Sketch tool interaction tests passed.");
} finally {
  await server.close();
}

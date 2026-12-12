import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const {createServer}=await import(require.resolve('vite'));
const drawn=[],strokes=[];
class Surface extends EventTarget {style={};tabIndex=0;setAttribute(){}focus(){}closest(){return null;}getBoundingClientRect(){return {left:0,top:0};}captures=new Set();setPointerCapture(id){this.captures.add(id);}hasPointerCapture(id){return this.captures.has(id);}releasePointerCapture(id){this.captures.delete(id);}}
globalThis.window=new EventTarget();globalThis.HTMLElement=Surface;
globalThis.document=Object.assign(new EventTarget(),{createElement:()=>({width:256,height:48,getContext:()=>({measureText:text=>({width:text.length*15}),strokeText:text=>strokes.push(text),fillText:text=>drawn.push(text)})})});
const server=await createServer({appType:'custom',logLevel:'silent',server:{middlewareMode:true}});
try {
 const THREE=await server.ssrLoadModule('three');
 const {CadViewportEngine}=await server.ssrLoadModule('/src/viewport/cad-viewport-engine.ts');
 const {CadMaterialFactory}=await server.ssrLoadModule('/src/cad/rendering/cad-material-factory.ts');
 const {CadShaderLibrary}=await server.ssrLoadModule('/src/cad/rendering/shader/cad-shader-library.ts');
 const {CATIA_VISUAL_THEME:theme}=await server.ssrLoadModule('/src/cad/rendering/cad-visual-theme.ts');
 const {SKETCH_FEEDBACK_ORDER:order}=await server.ssrLoadModule('/src/cad/rendering/sketch-feedback-style.ts');
 assert(order.leader<order.construction&&order.leader<order.geometry,'dimension lines remain behind all design geometry');
 assert(order.point>order.geometry&&order.constructionEndpoint>order.geometry,'points and construction endpoints remain visible on overlapping curves');
 const {SketchEditTool}=await server.ssrLoadModule('/src/cad/tool/sketch-edit-tool.ts');
 const {ToolManager}=await server.ssrLoadModule('/src/cad/tool/tool-manager.ts');
 const {InputManager}=await server.ssrLoadModule('/src/cad/input/input-manager.ts');
 const {InteractionRouter}=await server.ssrLoadModule('/src/cad/interaction/interaction-router.ts');
 const {SelectionController}=await server.ssrLoadModule('/src/cad/interaction/selection-controller.ts');
 const {InputResult}=await server.ssrLoadModule('/src/cad/input/input-types.ts');
 const {LinearDimensionSketchTool}=await server.ssrLoadModule('/src/cad/tool/cad-tool.ts');
 const entities=[{id:'a',kind:'LINE',role:'PROFILE',start:{x:10,y:10},end:{x:30,y:10}},{id:'b',kind:'LINE',role:'PROFILE',start:{x:10,y:20},end:{x:30,y:20}}];
 const engine=Object.create(CadViewportEngine.prototype);
 Object.assign(engine,{view:{document:{id:'part',versionId:'v1',type:'PART'},part:{bodies:[],features:[{id:'sketch',type:'SKETCH',bodyId:'body',sketch:{entities,constraints:[]}}]}},activeSketchID:'sketch',sketchPlane:'XY',scene:new THREE.Scene(),renderer:{domElement:{clientWidth:800,clientHeight:600}},materials:new CadMaterialFactory(new CadShaderLibrary()),treeVisibilityOverrides:{},selectedOverlays:[],preselectedOverlays:[],invalidate(){}});
 const ref=id=>({target:'ENTITY',entityId:id,subElement:'WHOLE'});
 engine.showConstraintPreview('LENGTH',[ref('a')],20,[20,5]);const dimension=engine.referencePreview;
 engine.showReferencePreview(ref('b'),[ref('a')]);assert.equal(engine.referencePreview,dimension,'hover must not erase the dimension preview');assert(engine.referenceHover);assert.equal(engine.referenceHover.children.at(-1).material.color.getHex(),theme.hover);assert(!drawn.some(text=>text.startsWith('#')),'reference feedback is geometry only');
 assert.equal(strokes.length,0,"the reusable text texture is an ink mask");
 let textOrder;dimension.traverse(child=>{if(child.userData.sketchDimensionLabel)textOrder=child.renderOrder;});assert.equal(textOrder,order.label);
 const firstHover=engine.referenceHover;engine.showConstraintPreview('LENGTH',[ref('a')],20,[22,5]);assert.equal(engine.referenceHover,firstHover,'label placement must not erase the hovered second object');
 engine.referenceHover.traverse(child=>{if(child.isLine2)assert(child.renderOrder>textOrder);});
 engine.showSketchEditCandidate({entities:[],hitEntities:[entities[1]]});assert.equal(engine.preview.children[0].renderOrder,order.trim);assert(engine.preview.children[0].material.transparent,'trim and dimensions must use the same transparent render queue');assert.equal(engine.preview.children[0].material.linewidth,4);
 assert.equal(engine.referenceHover.parent,engine.sketchPreviewLayer);assert.equal(engine.referencePreview.parent,engine.sketchPreviewLayer);assert(engine.sketchPreviewLayer.userData.transient);engine.clearReferenceHover();assert.equal(engine.referenceHover,undefined);assert(engine.referencePreview);engine.clearReferencePreview();assert.equal(engine.referencePreview,undefined);
 engine.addTopologyOverlay('selected',{kind:'visual',entityId:'a',featureId:'sketch',documentId:'part',versionId:'v1',id:'a'});assert.equal(engine.selectedOverlays.length,1);assert.equal(engine.selectedOverlays[0].renderOrder,order.selected);
 engine.addTopologyOverlay('selected',{kind:'visual',entityId:'a',featureId:'sketch',documentId:'part',versionId:'v1',occurrencePath:'different-occurrence',id:'a'});assert.equal(engine.selectedOverlays.length,1,'equal entity IDs cannot leak across occurrences');
 engine.addTopologyOverlay('selected',{kind:'visual',entityId:'a',featureId:'sketch',documentId:'part',versionId:'v1',bodyId:'other-body',id:'a'});assert.equal(engine.selectedOverlays.length,1);
 let canonical;engine.selectMany=(items)=>{canonical=items;};engine.toolViewportPort().retainSelections([{kind:'visual',id:'a',entityId:'a',featureId:'sketch',ownerDocumentId:'part'}]);assert.equal(canonical[0].documentId,'part');assert.equal(canonical[0].versionId,'v1');assert.equal(canonical[0].bodyId,'body');
 // Real dimension object: support-plane orientation and CSS-pixel zoom scale.
 const {makeConstraintDimensionLabel}=await server.ssrLoadModule('/src/cad/rendering/sketch-constraint-renderer.ts');
 const {updateScreenLines}=await server.ssrLoadModule('/src/cad/rendering/screen-space-lines.ts');
 const {SelectionIndex}=await server.ssrLoadModule('/src/cad/interaction/selection-index.ts');
 const {resolveSketchReference}=await server.ssrLoadModule('/src/cad/interaction/sketch-reference-pick.ts');
 const {sketchMarqueeContains}=await server.ssrLoadModule('/src/cad/interaction/sketch-marquee.ts');
 const label=makeConstraintDimensionLabel('R5',([x,y])=>new THREE.Vector3(x,0,y));assert(label.isMesh&&!label.isSprite);
 const normal=new THREE.Vector3(0,0,1).applyQuaternion(label.quaternion);assert(normal.distanceTo(new THREE.Vector3(0,-1,0))<1e-12);
 const dot=engine.materials.sketchPoint(theme.sketchConstruction),cross=engine.materials.point(theme.vertex,8,false);
 assert.equal(dot.uniforms.uMarkerShape.value,1);assert.equal(cross.uniforms.uMarkerShape.value,0,'ordinary endpoints retain their cross');assert.equal(dot.depthWrite,false);
 const {SketchColorAdapter,sceneSketchColors}=await server.ssrLoadModule('/src/cad/rendering/sketch-colors.ts');const colors=sceneSketchColors({background:'SOLID',backgroundTop:'#ffffff'}),adapter=new SketchColorAdapter();const point=new THREE.Points(new THREE.BufferGeometry(),dot);adapter.apply(point,colors);assert.equal(dot.uniforms.uCenterColor.value.getHex(),colors.vertex,'point centre adapts to a light scene');
 for(const state of ['default','hover','selected','default','hover','default']){
  engine.applyHighlight(label,state);
  adapter.apply(label,colors);
  assert.equal(label.material.uniforms.uOpacity.value,1,'active text is at full opacity');
  assert.equal(label.children.length,0,'a single pickable label');
  assert.equal(label.material.uniforms.uInk.value.getHex(),state==='hover'?colors.hover:state==='selected'?colors.selected:colors.dimension);
  assert.equal(label.material.defines.SKETCH_BADGE,undefined,'dimension values have no frame or fill');
  assert.equal(label.material.uniforms.uFill.value.getHex(),colors.annotationFill);
  assert.equal(label.material.uniforms.uBorder.value.getHex(),state==='hover'?colors.hover:state==='selected'?colors.selected:colors.annotationBorder);
 }
 const {makeSketchConstraintRenderable}=await server.ssrLoadModule('/src/cad/rendering/sketch-constraint-renderer.ts');
 const {buildSketchConstraintLayout}=await server.ssrLoadModule('/src/cad/sketch/sketch-constraint-layout.ts');
 const inclined=[{id:'slant',kind:'LINE',start:{x:0,y:0},end:{x:20,y:20}},{id:'horizontal',kind:'LINE',start:{x:0,y:0},end:{x:20,y:0}}];
 const toWorld=([x,y])=>new THREE.Vector3(x,0,y),lineDimension={id:'aligned',kind:'LENGTH',references:[ref('slant')],value:Math.sqrt(800),unit:'mm'};
 for(const definition of [lineDimension,{id:'angular',kind:'ANGLE',references:[ref('horizontal'),ref('slant')],value:45,unit:'deg'}]){
  const layout=buildSketchConstraintLayout(definition,inclined),display=makeSketchConstraintRenderable(definition,inclined,toWorld,{width:800,height:600});
  const text=display.children.find(c=>c.userData.sketchDimensionLabel);
  const baseline=new THREE.Vector3(1,0,0).applyQuaternion(text.quaternion),expected=toWorld(layout.label.direction).normalize();
  assert(Math.abs(baseline.dot(expected))>1-1e-12,'dimension text follows its leader or angle arc tangent on the sketch plane');
  engine.applyHighlight(display,'hover');engine.applyHighlight(display,'default');adapter.apply(display,colors);assert.equal(text.material.uniforms.uOpacity.value,1);assert.equal(text.material.uniforms.uInk.value.getHex(),colors.dimension);
 }
 const diagnostic=makeSketchConstraintRenderable(lineDimension,inclined,toWorld,{width:800,height:600},'CONFLICTING');
 const diagnosticInk=diagnostic.children.find(c=>c.userData.sketchDimensionLabel).material.uniforms.uInk.value;
 engine.applyHighlight(diagnostic,'selected');adapter.apply(diagnostic,colors);assert.equal(diagnosticInk.getHex(),colors.invalid,'selection preserves diagnostic ink');engine.applyHighlight(diagnostic,'default');adapter.apply(diagnostic,colors);assert.equal(diagnosticInk.getHex(),colors.invalid,'reset preserves diagnostic state color');
 const root=new THREE.Group();root.add(label);const camera=new THREE.OrthographicCamera(-50,50,50,-50,.1,1000);camera.position.set(0,-100,0);camera.up.set(0,0,1);camera.lookAt(0,0,0);updateScreenLines(root,camera,800,600);const beforeScale=label.scale.y,beforeQuaternion=label.quaternion.clone();camera.zoom=2;camera.updateProjectionMatrix();camera.position.set(50,-100,30);camera.lookAt(0,0,0);updateScreenLines(root,camera,800,600);assert(Math.abs(label.scale.y-beforeScale/2)<1e-12);assert(label.quaternion.equals(beforeQuaternion),'orbit never billboards a sketch label');
 label.geometry.computeBoundingBox();assert.equal(label.geometry.boundingBox.getCenter(new THREE.Vector3()).length(),0,'the glyph quad is centered on its layout anchor');
 // Camera roll may reverse reading direction, but only a plane-preserving half-turn is allowed.
 camera.rotateZ(Math.PI);updateScreenLines(root,camera,800,600);
 const uprightNormal=new THREE.Vector3(0,0,1).applyQuaternion(label.quaternion);assert(uprightNormal.distanceTo(normal)<1e-12);
 assert(Math.abs(label.quaternion.angleTo(beforeQuaternion)-Math.PI)<1e-10);
 const anchor=label.getWorldPosition(new THREE.Vector3()),baselineDirection=new THREE.Vector3(1,0,0).applyQuaternion(label.quaternion);
 const projectedStart=anchor.clone().project(camera),projectedEnd=anchor.clone().add(baselineDirection).project(camera);
 assert(projectedEnd.x>projectedStart.x,'baseline stays readable after a half-turn of the camera');
 for(const angle of [-170,-100,-45,45,100,170]){
  const direction=[Math.cos(angle*Math.PI/180),Math.sin(angle*Math.PI/180)];
  const text=makeConstraintDimensionLabel('80',toWorld,direction);root.add(text);updateScreenLines(root,camera,800,600);
  const axis=new THREE.Vector3(1,0,0).applyQuaternion(text.quaternion),support=toWorld(direction).normalize();
  assert(Math.abs(axis.dot(support))>1-1e-10,'text remains parallel to the dimension line');
  const a=text.getWorldPosition(new THREE.Vector3()),b=a.clone().add(axis);a.project(camera);b.project(camera);assert(b.x>=a.x-1e-10,'inclined labels do not read backwards');
 }

 const coincident=[{...entities[0],id:'construction',role:'CONSTRUCTION'},entities[0]];
 for(const sequence of [coincident,[...coincident].reverse()])for(const scale of [.2,1,20])assert.equal(resolveSketchReference({x:20*scale,y:10*scale},sequence,([x,y])=>({x:x*scale,y:y*scale}),'ENTITY')?.entityId,'a','coincident profile geometry wins regardless of model order/zoom/dash phase');
 assert(sketchMarqueeContains([[0,0],[10,10]],{x:-1,y:-1},{x:11,y:11}));assert(!sketchMarqueeContains([[0,0],[20,20]],{x:-1,y:-1},{x:11,y:11}));assert(sketchMarqueeContains([[-10,5],[30,5]],{x:10,y:0},{x:0,y:10}),'crossing selects through-segment even when both endpoints are outside');
 // Solved neighbours persist across pointer-only samples but are replaced
 // as a set on the next solve, including a real return to the original shape.
 {
  const {SketchDragDisplay}=await server.ssrLoadModule('/src/cad/rendering/sketch-drag-display.ts');
  const root=new THREE.Group(),hidden=new Set();
  const originals=entities.map(({id})=>{
   const o=new THREE.Group();o.userData={sketchEntityOverlay:true,entityId:id};root.add(o);return o;
  });
  const label=new THREE.Group();label.userData={sketchAnnotation:true,constraintId:'dim'};root.add(label);
  const dimension={id:'dim',kind:'LENGTH',references:[ref('b')],reference:true};
  const display=new SketchDragDisplay(root,entities,[dimension]);
  const render=(candidate,op)=>{
   hidden.forEach(o=>o.visible=true);hidden.clear();
   return display.frame(candidate,hidden,op);
  };
  const moved=[{...entities[0],start:{x:14,y:10},end:{x:34,y:10}},{...entities[1],start:{x:14,y:20}}];
  const op={type:'UPDATE_ENTITY_POINT',entityId:'a',subElement:'END'};
  render(moved);
  for(const x of [40,45,39]){
   const frame=render([{...entities[0],end:{x,y:10}}],op);
   assert.deepEqual(frame.curves,[{...moved[0],end:{x,y:10}},moved[1]]);
   assert.deepEqual(frame.constraints,[dimension]);assert(!label.visible&&!originals[1].visible);
  }
  assert.deepEqual(render([],op).curves,moved,'intermediate failure restores the last solve');
  assert.deepEqual(render(entities).curves,[]);assert(label.visible&&originals.every(o=>o.visible));
  assert.deepEqual(render([],op).curves,[],'discard old deltas after a solve returns to baseline');
  assert.deepEqual(entities[0].start,{x:10,y:10});
 }
 // The actual viewport preview path uses immutable candidates, not local writes.
 Object.assign(engine,{helpers:new THREE.Group(),dimensionPreviewHidden:new Set(),dimensionPreviewGeneration:0,sketchModal:{visible:true},selected:[],preselected:null,selectionIndex:new SelectionIndex(),highlightedRoots:new Set(),overlaySignatures:new Map(),overlayMaterials:new Map(),callbacks:{},camera,viewTransition:{cancel(){this.cancelled=true;}}});
 const geometry=new THREE.Group();geometry.userData={kind:'visual',featureId:'sketch'};engine.helpers.add(geometry);
 const promises=[];let geometryResult=[{...entities[0],end:{x:50,y:10}},entities[1]];
 engine.toolViewportPort=()=>({previewSketchOperations:(_ops,signal)=>new Promise(resolve=>promises.push({signal,resolve})),projectSketchPoint:()=>[123,234]});
 const operation={type:'UPDATE_CONSTRAINT',constraintId:'length',constraint:{id:'length',kind:'LENGTH',references:[ref('a')],value:40,unit:'mm'},parameterSource:'40 mm'};
 engine.view.part.features[0].sketch.constraints=[{...operation.constraint,value:20}];
 const old=engine.previewDimensionDefinition('sketch',[operation],new AbortController().signal);const latest=engine.previewDimensionDefinition('sketch',[operation],new AbortController().signal);promises[1].resolve({entities:geometryResult});await latest;assert(engine.dimensionDefinitionPreview);assert.equal(geometry.visible,false);assert.equal(engine.view.part.features[0].sketch.entities[0].end.x,30,'preview never updates authoritative geometry');const acceptedPreview=engine.dimensionDefinitionPreview;promises[0].resolve({entities:entities});await old;assert.equal(engine.dimensionDefinitionPreview,acceptedPreview,'late generation cannot replace newest candidate');engine.clearDimensionDefinitionPreview();assert.equal(geometry.visible,true);
 // A length edit remeasures every dimension, including an unrelated angle
 // whose first ray points opposite the line's stored parameter direction.
 const reversed={id:'angle',kind:'ANGLE',unit:'deg',value:80,references:[ref('a'),ref('b')],
  angleSector:{firstReversed:true,secondReversed:false,clockwise:false}};
 const radians=260*Math.PI/180;
 const triangle=[geometryResult[0],{...entities[1],start:{x:10,y:10},end:{x:10+20*Math.cos(radians),y:10+20*Math.sin(radians)}}];
 engine.view.part.features[0].sketch.constraints.push(reversed);
 drawn.length=0;
 engine.showSketchDefinitionCandidate('sketch',[operation],triangle);
 assert(drawn.includes('80°')&&!drawn.includes('100°'),'preview respects the saved sector of other dimensions');
 engine.clearDimensionDefinitionPreview();
 const aborted=new AbortController();const closing=engine.previewDimensionDefinition('sketch',[operation],aborted.signal);aborted.abort();engine.clearDimensionDefinitionPreview();promises.at(-1).resolve({entities:geometryResult});await closing;assert.equal(engine.dimensionDefinitionPreview,undefined,'cancelled dialog cannot acquire a late candidate');
 const pose=camera.position.clone(),rotation=camera.quaternion.clone();engine.sketchModal={setOpen(){},visible:true};engine.setSketchDialogOpen(true);assert(camera.position.equals(pose)&&camera.quaternion.equals(rotation));assert(engine.viewTransition.cancelled,'opening freezes a pending view transition without moving the camera');
 engine.sketchCommandState={input:{id:'parameter',fieldIndex:0,modelAnchor:[1,2],anchor:[0,0]},fields:[{value:'2 * width'}]};engine.updateSketchParameterAnchor();assert.deepEqual(engine.sketchCommandState.input.anchor,[123,234]);assert.equal(engine.sketchCommandState.fields[0].value,'2 * width','navigation reprojects parameter targeting without resetting its source');
 // Native scene registration, model picking and marquee share real identities.
 const {DEFAULT_CAPTURE_SETTINGS}=await server.ssrLoadModule('/src/cad/interaction/capture-settings.ts');
 delete engine.selectMany;delete engine.toolViewportPort;
 Object.assign(engine,{activeToolID:'select',captureSettings:DEFAULT_CAPTURE_SETTINGS,screenStableReferences:new Map(),pointer:new THREE.Vector2(),raycaster:new THREE.Raycaster(),navigation:{target:new THREE.Vector3()},selectable:new Map(),moveInteraction:{hasUncommittedFinal:false},moveManipulator:{detach(){}},updateSketchContextVisibility(){},applyTreeVisibility(){},cancelMovePreviewGesture(){},emitDebugState(){},callbacks:{selectionsChanged:items=>{canonical=items;}}});engine.renderer.getPixelRatio=()=>1;
 camera.position.set(0,0,100);camera.up.set(0,1,0);camera.lookAt(0,0,0);camera.zoom=1;camera.updateProjectionMatrix();camera.updateMatrixWorld();
 const feature=engine.view.part.features[0];feature.sketch.solve={};feature.sketch.entities.unshift({...entities[0],id:'support',role:'CONSTRUCTION'});feature.sketch.constraints[0].labelPosition={x:20,y:5};engine.addSketch(feature,true,engine.view);engine.scene.add(engine.helpers);
 engine.sceneObjects={sketchObjects:engine.helpers.children};engine.refreshSketchAnnotations();
 const rendered=engine.selectable.get('visual:root:sketch:a'),support=engine.selectable.get('visual:root:sketch:support');assert.equal(rendered.renderOrder,order.geometry);assert.equal(support.renderOrder,order.construction);assert(support.material.transparent&&rendered.material.transparent);
 const screen=([x,y])=>{const p=new THREE.Vector3(x,y,0).project(camera);return [(p.x+1)*400,(1-p.y)*300];};
 assert.equal(engine.hitTest(...screen([20,10])).entityId,'a','normal viewport selection agrees with typed role picking at overlapping construction geometry');
 const annotation=engine.selectable.get('sketch-constraint:root:sketch:constraint:length').children.find(c=>c.userData.sketchDimensionLabel);annotation.geometry.computeBoundingBox();const annotationCenter=annotation.geometry.boundingBox.getCenter(new THREE.Vector3());annotation.localToWorld(annotationCenter);assert.equal(engine.hitTest(...screen([annotationCenter.x,annotationCenter.y])).kind,'sketch-constraint','centered dimension text remains explicitly selectable');
 engine.selectSketchMarquee({x:470,y:230},{x:650,y:250},false);assert.deepEqual(engine.selected.map(selection=>selection.entityId),['support','a']);assert.equal(canonical[1].documentId,'part');assert.equal(canonical[1].bodyId,'body');engine.selectSketchMarquee({x:470,y:170},{x:650,y:190},true);assert.deepEqual(engine.selected.map(selection=>selection.entityId),['support','a','b']);
 // Real tool phases publish separate candidate/selection feedback, with no writes on hover.
 let hit=ref('b'),state;const hover=[],sent=[],selection=[];
 const port={hasActiveSketch:()=>true,currentSketchIdentity:()=>({documentId:'part',sketchId:'sketch',versionId:'v1'}),currentSketchEntities:()=>entities,currentSketchReferenceEntities:()=>entities,currentSketchConstraints:()=>[],currentSelections:()=>[],sketchReferenceAt:(_x,_y,kind)=>hit&&kind==="LINE"?{...hit,subElement:"DIRECTION"}:hit,sketchEntityAt:()=>hit?{kind:'visual',id:hit.entityId,entityId:hit.entityId,featureId:'sketch',ownerDocumentId:'part'}:null,sketchPlacementPoint:(x,y)=>[x,y],setSketchCommandState:s=>{state=s;},setToolPrompt(){},retainSelections:s=>selection.push(s),showReferencePreview:(candidate,retained)=>hover.push({candidate,retained}),clearReferenceHover:()=>hover.push(null),clearReferencePreview(){},clearToolPreview(){},showSketchEntityPreview(){},showConstraintPreview(){},measureDimension:()=>20,commitSketchOperations:ops=>{sent.push(ops);},finishToolUse(){}};
 const manager=new ToolManager({viewport:port});manager.register(new SketchEditTool('move'));manager.register(new SketchEditTool('mirror'));manager.register(new LinearDimensionSketchTool());
 const surface=new Surface(),navigation={pointerDown:()=>InputResult.Ignored,pointerMove:()=>InputResult.Ignored,pointerUp:()=>InputResult.Ignored,keyDown:()=>InputResult.Ignored,keyChanged:()=>InputResult.Ignored,cancel(){},wantsPointerPriority:()=>false};
 const input=new InputManager(surface,new InteractionRouter(manager,new SelectionController(()=>assert.fail('selection cannot steal a command gesture'),()=>{},()=>{}),navigation));
 const pointer=type=>{const e=new Event(type,{cancelable:true});Object.assign(e,{clientX:20,clientY:10,pointerId:1,pointerType:'mouse',button:0,buttons:type==='pointerdown'?1:0,ctrlKey:false,metaKey:false,shiftKey:false,altKey:false});surface.dispatchEvent(e);};
 const click=()=>{pointer('pointerdown');pointer('pointerup');};
 manager.activate('sketch.edit.move');pointer('pointermove');assert.equal(hover.at(-1).candidate.entityId,'b');click();assert.deepEqual(state.selectedIds,['b']);assert.equal(selection.at(-1)[0].entityId,'b');hit=null;pointer('pointermove');assert.equal(hover.at(-1),null);
 hit=ref('a');manager.activate('sketch.edit.mirror');click();hit=ref('b');pointer('pointermove');assert.equal(hover.at(-1).candidate.entityId,'b');assert.equal(hover.at(-1).retained[0].entityId,'a');assert.equal(state.selectedIds.length,0);assert.equal(sent.length,0);
 manager.activate('sketch.dimension.linear');hit=ref('a');click();hit=ref('b');pointer('pointermove');assert.equal(hover.at(-1).candidate.entityId,'b');assert.deepEqual(state.references,[ref('a')],'hover cannot accept the second dimension reference');assert.equal(sent.length,0);

 const conics=[{id:'arc-controls',kind:'ARC',role:'PROFILE',center:{x:3,y:4},radius:5,startAngle:0,endAngle:Math.PI/2},{id:'ellipse-controls',kind:'ELLIPTICAL_ARC',role:'PROFILE',center:{x:20,y:30},majorRadius:10,minorRadius:6,rotation:0,startAngle:0,endAngle:Math.PI}];
 const controlsFeature={id:'control-sketch',type:'SKETCH',sketch:{entities:conics,constraints:[],solve:{}}};engine.addSketch(controlsFeature,true,engine.view);
 const controlsGroup=engine.helpers.children.find(child=>child.userData.sketchFeatureID==='control-sketch');
 const markerPositions=id=>{const marker=controlsGroup.children.find(child=>child.isPoints&&child.userData.entityId===id);return Array.from(marker.geometry.attributes.position.array);};
 assert.equal(markerPositions('arc-controls').length,9,'arc displays two endpoints and center');
 const ellipseMarkers=markerPositions('ellipse-controls');assert.equal(ellipseMarkers.length,21,'ellipse arc displays endpoints, center, two foci and axis tips');
 for(const expected of [[20,30,0],[28,30,0],[12,30,0],[30,30,0],[20,36,0]])assert(ellipseMarkers.some((_,i)=>i%3===0&&expected.every((value,j)=>Math.abs(ellipseMarkers[i+j]-value)<1e-6)),'derived control marker missing '+expected);
 input.dispose();
 console.log('PASS production sketch feedback: independent hover/dimensions, no role badges, selected overlays, move/mirror/linear roles');
} finally {await server.close();}

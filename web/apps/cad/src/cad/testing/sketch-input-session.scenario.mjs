import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const {createServer}=await import(require.resolve('vite'));
class Surface extends EventTarget {
  style={};tabIndex=-1;captures=new Set();focusCount=0;editable=false;
  setAttribute(){}getBoundingClientRect(){return {left:0,top:0};}closest(selector){return this.editable&&selector.includes("input,")?this:null;}
  focus(){this.focusCount++;}setPointerCapture(id){this.captures.add(id);}hasPointerCapture(id){return this.captures.has(id);}releasePointerCapture(id){this.captures.delete(id);const event=new Event("lostpointercapture");Object.assign(event,{pointerId:id});this.dispatchEvent(event);}
}
globalThis.HTMLElement=Surface;globalThis.window=new EventTarget();globalThis.document=new EventTarget();document.visibilityState='visible';
const server=await createServer({appType:'custom',logLevel:'silent',server:{middlewareMode:true}});
try {
 const {InputManager}=await server.ssrLoadModule('/src/cad/input/input-manager.ts');
 const {InteractionRouter}=await server.ssrLoadModule('/src/cad/interaction/interaction-router.ts');
 const {ToolManager}=await server.ssrLoadModule('/src/cad/tool/tool-manager.ts');
 const {SelectionController}=await server.ssrLoadModule('/src/cad/interaction/selection-controller.ts');
 const {LinearDimensionSketchTool,ConstraintSketchTool,SelectTool}=await server.ssrLoadModule('/src/cad/tool/cad-tool.ts');
 const {InputResult,SelectionInputResult}=await server.ssrLoadModule('/src/cad/input/input-types.ts');
 const line={id:'line',kind:'LINE',start:{x:0,y:0},end:{x:10,y:0}},other={id:'other',kind:'LINE',start:{x:0,y:10},end:{x:10,y:10}};
 const scope={documentId:'part',sketchId:'sketch',versionId:'rev',occurrencePath:'product/part'};
 const selection=id=>({kind:'visual',id:`visual:${id}`,visualType:'CURVE',featureId:'sketch',entityId:id,ownerDocumentId:'part',occurrencePath:'product/part'});
 let selected=[],hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'},finishes=0,picks=0,modal=false,modalEsc=0;
 const previews=[],requests=[],pointerUps=[];const settle=()=>new Promise(resolve=>setImmediate(resolve));
 const port={currentSelections:()=>selected,currentSketchEntities:()=>[line,other],currentSketchConstraints:()=>[],currentSketchIdentity:()=>scope,
  hasActiveSketch:()=>true,sketchReferenceAt:()=>hit,sketchPlacementPoint:(x,y)=>[x,y],measureDimension:kind=>kind==='LENGTH'?10:5,
  showConstraintPreview:(kind,refs,value,pos)=>previews.push({kind,refs:structuredClone(refs),value,pos}),showReferencePreview:()=>{},clearReferencePreview:()=>{},clearToolPreview:()=>{},setToolPrompt:()=>{},
  commitSketchOperations:async ops=>{const constraint=ops[0].constraint;requests.push({kind:constraint.kind,refs:structuredClone(constraint.references),operation:structuredClone(ops[0])});},
  requestDimensionCreation:(kind,refs,...rest)=>requests.push({kind,refs:structuredClone(refs),rest}),finishToolUse:()=>{finishes++;manager.activate('select');},beginDimensionDrag:()=>false,cancelDimensionDrag:()=>{},selectionAt:()=>null};
 const manager=new ToolManager({viewport:port});manager.register(new SelectTool());manager.register(new LinearDimensionSketchTool());manager.register(new ConstraintSketchTool('DISTANCE'));
 assert.throws(()=>manager.register(new SelectTool()),/Duplicate CAD tool/,'installed implementations are reused rather than replaced');
 const selectionController=new SelectionController(()=>picks++,()=>{},()=>{});
 const nav={wantsPointerPriority:()=>false,pointerDown:()=>InputResult.Ignored,pointerMove:()=>InputResult.Ignored,pointerUp:()=>InputResult.Ignored,cancel:()=>{},keyChanged:()=>InputResult.Ignored,wheel:()=>InputResult.Ignored,auxiliaryClick:()=>InputResult.Ignored};
 const router=new InteractionRouter(manager,selectionController,nav),surface=new Surface();
 const input=new InputManager(surface,router,{keyDown:event=>{if(modal&&event.key==='Escape'){modalEsc++;return InputResult.Consumed;}return InputResult.Ignored;}});
 const pointer=(type,x,y,buttons=0)=>{const event=new Event(type,{cancelable:true});Object.assign(event,{clientX:x,clientY:y,pointerId:1,pointerType:'mouse',button:0,buttons,ctrlKey:false,metaKey:false,shiftKey:false,altKey:false});surface.dispatchEvent(event);return event;};
 const click=(x,y)=>{pointer('pointerdown',x,y,1);pointer('pointerup',x,y,0);};
 const key=(value,target=surface,composing=false)=>{const event=new Event('keydown',{cancelable:true});Object.assign(event,{key:value,code:value,repeat:false,isComposing:composing,keyCode:composing?229:0,ctrlKey:false,metaKey:false,shiftKey:false,altKey:false});Object.defineProperty(event,'target',{value:target});window.dispatchEvent(event);return event;};
 manager.activate('sketch.dimension.linear');click(5,0);hit={target:'ENTITY',entityId:'other',subElement:'WHOLE'};
 pointer('pointermove',5,10);assert.equal(previews.at(-1).kind,'DISTANCE');assert.deepEqual(previews.at(-1).refs.map(ref=>ref.entityId),['line','other']);assert.equal(surface.captures.size,0,'hover never gains physical capture');
 key('Enter');click(5,10);assert.equal(requests.length,1,'placing opens the shared dimension editor without submitting');await settle();assert.equal(requests.at(-1).rest[0],10,'editor receives exact measured value');assert.equal(requests.at(-1).kind,'LENGTH');assert.deepEqual(requests.at(-1).refs.map(ref=>ref.entityId),['line']);assert.equal(finishes,1);assert.equal(manager.activeToolID,'select');assert.equal(picks,0,'completing tool consumes its pointerup even after synchronous Select activation');assert.equal(surface.captures.size,0);
 selected=[selection('line'),selection('other')];manager.activate('sketch.dimension.linear');pointer('pointermove',9,7);click(9,7);key('Enter');await settle();assert.equal(requests.at(-1).kind,'DISTANCE');assert.equal(requests.at(-1).refs.length,2);assert.equal(finishes,2);
 selected=[];manager.activate('sketch.constraint.distance');hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'};click(1,0);hit={target:'ENTITY',entityId:'other',subElement:'WHOLE'};click(1,10);click(5,5);assert.equal(requests.at(-1).kind,'DISTANCE');assert.equal(finishes,3);
 manager.activate('sketch.dimension.linear');assert.equal(manager.selectionInput([selection('line')]),SelectionInputResult.Accepted);assert.equal(manager.selectionInput([selection('other')]),SelectionInputResult.Accepted);assert.equal(previews.at(-1).kind,'DISTANCE');
 const panel=new Surface();panel.editable=true;const panelEscape=key('Escape',panel);assert(!panelEscape.defaultPrevented);assert.equal(manager.activeToolID,'sketch.dimension.linear');
 key('Escape',surface,true);assert.equal(manager.activeToolID,'sketch.dimension.linear','IME composition cannot cancel CAD');modal=true;assert(key('Escape',panel).defaultPrevented);assert.equal(modalEsc,1);assert.equal(manager.activeToolID,'sketch.dimension.linear','modal reference stage owns its Escape');modal=false;
 const arrow=new Surface();let expanded=true;arrow.closest=selector=>selector.includes("data-cad-tool-control")||selector.includes("button")?arrow:null;arrow.getAttribute=name=>name==="aria-expanded"?String(expanded):null;
 assert(!key('Escape',arrow).defaultPrevented);assert.equal(manager.activeToolID,'sketch.dimension.linear','an expanded toolbar trigger owns menu Escape');
 expanded=false;assert(key('Escape',arrow).defaultPrevented);assert.equal(manager.activeToolID,'select','the next Escape from restored toolbar focus follows the real tool route');
 manager.activate('sketch.dimension.linear');
 assert(key('Escape').defaultPrevented);assert.equal(manager.activeToolID,'select','one Escape exits ordinary dimension editing');
 manager.activate('sketch.dimension.linear');hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'};pointer('pointerdown',0,0,1);assert(surface.captures.has(1));window.dispatchEvent(new Event('blur'));assert.equal(surface.captures.size,0);pointer('pointerup',0,0,0);assert.equal(requests.length,3,'blur discards current definition and stale final pointer');
 // Owned selection end cannot be stolen by a tool that consumes hover.
 let hovering=false;manager.register({id:'hover',pointerDown:()=>InputResult.Ignored,pointerMove:()=>hovering?InputResult.Capture:InputResult.Ignored,pointerUp:()=>{pointerUps.push('tool');return InputResult.Consumed;}});manager.activate('hover');pointer('pointerdown',2,2,1);hovering=true;pointer('pointermove',3,3,1);pointer('pointerup',3,3,0);assert.equal(picks,1);assert.deepEqual(pointerUps,[]);assert.equal(surface.captures.size,0);
 const {SketchEditTool,sketchEditPreview}=await server.ssrLoadModule('/src/cad/tool/sketch-edit-tool.ts');
 const states=[],commits=[];port.setSketchCommandState=state=>states.push(state?structuredClone(state):undefined);port.showSketchEntityPreview=()=>{};port.showPointPreview=()=>{};port.retainSelections=next=>{const changed=JSON.stringify(selected)!==JSON.stringify(next);selected=structuredClone(next);if(changed)manager.selectionInput(selected);};
 let pickedEntity='line';port.sketchEntityAt=()=>selection(pickedEntity);
 manager.register(new SketchEditTool('mirror'));manager.register(new SketchEditTool('trim'));manager.register(new SketchEditTool('move'));
 let clearOnPublish=true;const publishState=port.setSketchCommandState;port.setSketchCommandState=state=>{publishState(state);if(clearOnPublish&&state?.selectedIds.length===0)selected=[];};
 selected=[selection('line'),selection('other')];const clearDuringActivation=manager.subscribe(id=>{if(id==='sketch.edit.mirror')selected=[];});manager.activate('sketch.edit.mirror');assert.deepEqual(states.at(-1).selectedIds,['line','other'],'activation seed survives listener and real command publication clearing global selection');clearDuringActivation();clearOnPublish=false;key('Escape');selected=[];
 manager.activate('sketch.edit.mirror');hit={target:'SKETCH_Y_AXIS',subElement:'DIRECTION'};click(0,0);assert.equal(states.at(-1).role,'选择要镜像的元素');pickedEntity='line';click(1,0);pickedEntity='other';click(1,10);assert.deepEqual(states.at(-1).selectedIds,['line','other']);pickedEntity='line';click(1,0);assert.deepEqual(states.at(-1).selectedIds,['other'],'mirror source click toggles an existing source');
 manager.selectionInput([selection('other')]);manager.selectionInput([selection('other')]);assert.deepEqual(states.at(-1).selectedIds,['other'],'selection event replay must not toggle a source');
 key('Escape');assert.equal(manager.activeToolID,'select');assert.equal(surface.captures.size,0);
 selected=[selection('line')];manager.activate('sketch.edit.trim');key('Enter');assert.equal(states.at(-1).role,'选择要删除的曲线段');assert.equal(states.at(-1).fields.length,0,'trim selection does not invent parameter inputs');key('Escape');assert.equal(manager.activeToolID,'select','one Escape exits trim definition with no formal command');assert.equal(commits.length,0);
 let resolveCommit,rejectCommit;
 port.previewSketchOperations=async ops=>({entities:sketchEditPreview([line,other],[0,0],[ops[0].translation.x,ops[0].translation.y],ops[0].angle)});
 port.commitSketchOperations=(ops,intent)=>{commits.push({ops:structuredClone(ops),intent:structuredClone(intent)});return new Promise((resolve,reject)=>{resolveCommit=resolve;rejectCommit=reject;});};
 manager.activate('sketch.edit.move');manager.commandAction({type:'confirm'});manager.commandAction({type:'field',index:0,value:'7'});manager.commandAction({type:'confirm'});await settle();assert.equal(states.at(-1).phase,'committing');const pendingFinish=finishes;manager.commandAction({type:'confirm'});assert.equal(commits.length,1,'duplicate confirmation while pending cannot enqueue another command');assert.equal(finishes,pendingFinish);
 scope.versionId='authority-head';resolveCommit({document:{id:'part',versionId:scope.versionId},part:{features:[]}});await Promise.resolve();await Promise.resolve();assert.equal(manager.activeToolID,'select');assert.equal(finishes,pendingFinish+1,'tool finishes only after authoritative async acceptance');assert.equal(commits[0].intent.baseVersionId,'rev');assert(commits[0].intent.requestId);
 manager.activate('sketch.edit.move');manager.commandAction({type:'confirm'});manager.commandAction({type:'field',index:0,value:'7'});manager.commandAction({type:'confirm'});await settle();rejectCommit(Object.assign(new Error('fixed relation prevents movement'),{code:'VALIDATION_ERROR'}));await Promise.resolve();await Promise.resolve();assert.equal(states.at(-1).phase,'failed');assert.equal(manager.activeToolID,'sketch.edit.move');assert.deepEqual(states.at(-1).selectedIds,['line']);assert.equal(finishes,pendingFinish+1);
 const failedRequestID=commits.at(-1).intent.requestId;manager.commandAction({type:'field',index:0,value:'3'});manager.commandAction({type:'confirm'});await settle();assert.notEqual(commits.at(-1).intent.requestId,failedRequestID,'modified confirmed-failure retry creates a fresh request');rejectCommit(Object.assign(new Error('response lost'),{code:'TIMEOUT'}));await Promise.resolve();await Promise.resolve();assert.equal(states.at(-1).phase,'unknown');const unknownRequest=structuredClone(commits.at(-1)),unknownCount=commits.length;manager.commandAction({type:'confirm'});assert.equal(commits.length,unknownCount,'ordinary confirm cannot replay an unknown result');assert.equal(commits.at(-1).intent.requestId,unknownRequest.intent.requestId);
 manager.commandAction({type:'retry'});assert.equal(commits.at(-1).intent.requestId,unknownRequest.intent.requestId);assert.equal(commits.at(-1).intent.baseVersionId,unknownRequest.intent.baseVersionId);assert.equal(commits.at(-1).intent.retryReceipt,true);assert.deepEqual(commits.at(-1).ops,unknownRequest.ops,'unknown receipt retry preserves request and operation identity');scope.versionId='authority-second';resolveCommit({document:{id:'part',versionId:scope.versionId},part:{features:[]}});await Promise.resolve();await Promise.resolve();assert.equal(manager.activeToolID,'select');assert.equal(finishes,pendingFinish+2);
 manager.activate('sketch.edit.move');manager.commandAction({type:'confirm'});manager.commandAction({type:'field',index:0,value:'7'});manager.commandAction({type:'confirm'});await settle();const cancelledFinish=finishes;manager.commandAction({type:'cancel'});resolveCommit({document:{id:'part',versionId:'late-head'}});await Promise.resolve();await Promise.resolve();assert.equal(manager.activeToolID,'select');assert.equal(finishes,cancelledFinish+1,'cancelled command cannot finish again from late acceptance');
 delete port.previewSketchOperations;
 selected=[];manager.register(new ConstraintSketchTool('PARALLEL'));manager.activate('sketch.constraint.parallel');assert.equal(states.at(-1).presentation,'inline','automatic logical selection uses status without an advanced card');hit={target:'ENTITY',entityId:'line',subElement:'DIRECTION'};click(1,0);hit={target:'ENTITY',entityId:'other',subElement:'DIRECTION'};const beforeLogicalFinish=finishes;click(1,10);assert.equal(states.at(-1).phase,'committing');assert.equal(finishes,beforeLogicalFinish);const firstLogical=structuredClone(commits.at(-1));manager.commandAction({type:'confirm'});assert.equal(commits.at(-1).intent.requestId,firstLogical.intent.requestId);
 rejectCommit(Object.assign(new Error('parallel solve failed'),{code:'VALIDATION_ERROR'}));await Promise.resolve();await Promise.resolve();assert.equal(states.at(-1).phase,'failed');assert.equal(states.at(-1).presentation,'advanced','failed logical relation keeps explicit recovery controls reachable');assert.equal(states.at(-1).references.length,2);assert.equal(manager.activeToolID,'sketch.constraint.parallel');
 manager.commandAction({type:'confirm'});assert.notEqual(commits.at(-1).intent.requestId,firstLogical.intent.requestId);assert.equal(commits.at(-1).ops[0].constraint.id,firstLogical.ops[0].constraint.id,'failed logical retry retains draft constraint identity');rejectCommit(Object.assign(new Error('logical response unknown'),{code:'TIMEOUT'}));await Promise.resolve();await Promise.resolve();assert.equal(states.at(-1).phase,'unknown');const logicalUnknown=structuredClone(commits.at(-1));manager.commandAction({type:'retry'});assert.equal(commits.at(-1).intent.requestId,logicalUnknown.intent.requestId);assert.equal(commits.at(-1).intent.retryReceipt,true);assert.deepEqual(commits.at(-1).ops,logicalUnknown.ops);scope.versionId='logical-authority';resolveCommit({document:{id:'part',versionId:scope.versionId}});await Promise.resolve();await Promise.resolve();assert.equal(finishes,beforeLogicalFinish+1);assert.equal(manager.activeToolID,'select');
 selected=[];const pointA={id:'point-a',kind:'POINT',point:{x:1,y:2}},pointB={id:'point-b',kind:'POINT',point:{x:7,y:8}};port.currentSketchEntities=()=>[line,other,pointA,pointB];manager.activate('sketch.dimension.linear');hit={target:'ENTITY',entityId:'point-a',subElement:'POINT'};click(1,2);assert.equal(manager.selectionInput([{...selection('point-b'),visualType:'POINT'}]),SelectionInputResult.Accepted,'legal tree postselection completes the second point role');hit={target:'ENTITY',entityId:'other',subElement:'WHOLE'};pointer('pointermove',2,9);click(2,9);key('Enter');assert.equal(requests.at(-1).kind,'HORIZONTAL_DISTANCE');assert.deepEqual(requests.at(-1).refs.map(ref=>ref.entityId),['point-a','point-b']);await settle();
 const {LineSketchTool,PolylineSketchTool}=await server.ssrLoadModule('/src/cad/tool/cad-tool.ts');manager.register(new LineSketchTool());manager.register(new PolylineSketchTool());port.sketchPoint=(x,y)=>[x,y];port.sketchSnapReference=()=>undefined;port.showPolylinePreview=()=>{};port.showReferenceDimensions=()=>{};
 selected=[];manager.activate('sketch.line');click(4,5);pointer('pointermove',10,5);key('2');key('0');const creationFinish=finishes;key('Enter');const lineDraft=structuredClone(commits.at(-1).ops[0].entity);assert.deepEqual(lineDraft.start,{x:4,y:5});assert.deepEqual(lineDraft.end,{x:10,y:5});assert.equal(finishes,creationFinish);pointer('pointermove',100,100);key('Enter');assert.deepEqual(commits.at(-1).ops[0].entity,lineDraft,'pending creation cannot modify or resubmit frozen definition');rejectCommit(Object.assign(new Error('line rejected'),{code:'VALIDATION_ERROR'}));await settle();assert.equal(finishes,creationFinish);key('Enter');assert.deepEqual(commits.at(-1).ops[0].entity.start,lineDraft.start);assert.deepEqual(commits.at(-1).ops[0].entity.end,lineDraft.end,'pointer line draft survives authority rejection');scope.versionId='line-authority';resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(finishes,creationFinish+1);assert.equal(manager.activeToolID,'select');
 selected=[];manager.activate('sketch.polyline');click(0,0);click(10,0);const polylineFinish=finishes;key('Enter');assert.equal(finishes,polylineFinish);pointer('pointermove',50,50);click(50,50);rejectCommit(Object.assign(new Error('contour rejected'),{code:'VALIDATION_ERROR'}));await settle();key('Enter');const retriedPolyline=commits.at(-1).ops.filter(op=>op.entity).map(op=>op.entity);assert.equal(retriedPolyline.length,1);assert.deepEqual(retriedPolyline[0].start,{x:0,y:0});assert.deepEqual(retriedPolyline[0].end,{x:10,y:0},'polyline segment and point data remain untouched until acceptance');const beforeCreationCancel=finishes;key('Escape');assert.equal(manager.activeToolID,'select');resolveCommit({document:{id:'part',versionId:'late-polyline'}});await settle();assert.equal(finishes,beforeCreationCancel+1,'cancelled creator does not complete again on a late authoritative result');


 // Direct analytic extension and construction conversion use the real input route.
 manager.register(new SketchEditTool('extend'));manager.register(new SketchEditTool('construction'));
 selected=[];manager.activate('sketch.edit.extend');hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'};click(9,0);
 assert.equal(states.at(-1).role,'移动预览，点击目标位置或边界');const extendBefore=commits.length;
 hit=null;pointer('pointermove',14,0);assert.equal(commits.length,extendBefore,'extension hover is read only');click(14,0);
 assert.equal(commits.length,extendBefore+1);assert.equal(commits.at(-1).ops[0].type,'EXTEND_ENTITY');assert.deepEqual(commits.at(-1).ops[0].boundaryIds,[]);assert.equal(commits.at(-1).ops[0].firstReference.subElement,'END');key('Enter');assert.equal(commits.length,extendBefore+1,'no duplicate while pending');
 resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(manager.activeToolID,'select');

 selected=[];manager.activate('sketch.edit.extend');hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'};const dragBefore=commits.length;
 pointer('pointerdown',9,0,1);hit=null;pointer('pointermove',16,0,1);pointer('pointerup',16,0,0);
 assert.equal(commits.length,dragBefore+1,'drag release accepts one extension');assert.equal(commits.at(-1).ops[0].point.x,16);assert.equal(surface.captures.size,0);resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();
 selected=[];pickedEntity='line';manager.activate('sketch.edit.construction');const constructionBefore=commits.length;click(3,0);
 assert.equal(commits.length,constructionBefore+1,'command selection feedback cannot recursively submit construction twice');assert.equal(commits.at(-1).ops[0].type,'UPDATE_ENTITY_ROLE');
 resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();

 // Removing a dialog must retain visible, explicitly accepted reference recovery.
 port.currentSketchConstraints=()=>[{id:'driver',kind:'LENGTH',references:[{target:'ENTITY',entityId:'line',subElement:'WHOLE'}],value:10}];
 selected=[];manager.activate('sketch.edit.trim');hit={target:'ENTITY',entityId:'line',subElement:'WHOLE'};click(3,0);
 assert(!commits.at(-1).ops[0].detachConstraintIds);rejectCommit(Object.assign(new Error('dependent length must be handled'),{code:'VALIDATION_ERROR'}));await settle();
 assert.equal(states.at(-1).phase,'failed');assert.equal(states.at(-1).recovery.action,'release');assert(states.at(-1).error);
 manager.commandAction({type:'release'});assert(states.at(-1).error.includes('线段长度')||states.at(-1).error.includes('长度'));
 click(3,0);assert.deepEqual(commits.at(-1).ops[0].detachConstraintIds,['driver'],'only an explicit recovery action releases affected relations');
 resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();port.currentSketchConstraints=()=>[];
 // Every exposed edit command publishes a usable stage and exits with one real Escape.
 const {mockToolbarCatalog}=await server.ssrLoadModule('/src/api/mock-toolbar-catalog.ts');
 const editEntries=mockToolbarCatalog.toolbars.flatMap(toolbar=>toolbar.commands??toolbar.items??[]).filter(command=>command.commandId?.startsWith('sketch.edit.'));
 assert(editEntries.length===17,'production catalog supplies all supported editing commands');assert(!editEntries.some(e=>['sketch.edit.scale','sketch.edit.quick_trim','sketch.edit.rotate'].includes(e.commandId)),'one trim entry, no scaling or separate rotation');
 for(const entry of editEntries){selected=[];if(!manager.has(entry.commandId))manager.register(new SketchEditTool(entry.commandId.slice('sketch.edit.'.length)));const before=states.length;manager.activate(entry.commandId);assert(states.length>before&&states.at(-1),`${entry.commandId} publishes an activation stage`);assert(key('Escape').defaultPrevented);assert.equal(manager.activeToolID,'select',`${entry.commandId} exits through real input with one Escape`);}
 const {ProjectExternalGeometrySketchTool}=await server.ssrLoadModule('/src/cad/tool/cad-tool.ts');manager.register(new ProjectExternalGeometrySketchTool());
 const external={kind:'edge',id:'edge:1',geometryKey:'body-artifact',versionId:scope.versionId,occurrencePath:scope.occurrencePath,topologyId:7,ownerDocumentId:'part'};const projections=[];
 port.selectionAt=()=>external;port.commitExternalProjection=source=>{projections.push(structuredClone(source));return new Promise((resolve,reject)=>{resolveCommit=resolve;rejectCommit=reject;});};
 selected=[];manager.activate('sketch.project');const projectionFinish=finishes;click(5,5);assert.equal(finishes,projectionFinish);key('Enter');assert.equal(projections.length,1,'pending projection cannot duplicate a submission');rejectCommit(Object.assign(new Error('projection rejected'),{code:'VALIDATION_ERROR'}));await settle();key('Enter');assert.deepEqual(projections.at(-1),external,'failed projection retains original stable topology reference');scope.versionId='projection-authority';resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(finishes,projectionFinish+1);assert.equal(manager.activeToolID,'select');
 external.versionId=scope.versionId;manager.activate('sketch.project');click(5,5);const cancelledProjectionFinish=finishes;key('Escape');resolveCommit({document:{id:'part',versionId:'late-projection'}});await settle();assert.equal(manager.activeToolID,'select');assert.equal(finishes,cancelledProjectionFinish,'cancelled projection has no late finish callback');

 const faceModes=[];
 port.selectionAt=()=>({...external,kind:'face',id:'face:1'});
 port.commitExternalProjection=(_,mode)=>{faceModes.push(mode)};
 for(const tabs of [0,1,2]){
  manager.activate('sketch.project');click(5,5);
  assert.equal(faceModes.length,tabs,'face pick waits for explicit confirmation');
  for(let i=0;i<tabs;i++)key('Tab');
  key('Enter');manager.activate('select');
 }
 assert.deepEqual(faceModes,['BOUNDARY','SECTION','OUTLINE']);
 port.selectionAt=()=>external;

 const spline={id:'quick-spline',kind:'SPLINE',role:'PROFILE',mode:'CONTROL',poles:[{x:0,y:0},{x:5,y:5},{x:10,y:0}],degree:2,knots:[0,1],multiplicities:[3,3],weights:[1,1,1],parameterStart:0,parameterEnd:1};
 let currentCurves=[spline,other],resolvePreview;const previewCalls=[];
 port.currentSketchEntities=()=>currentCurves;port.currentSketchReferenceEntities=()=>currentCurves;port.previewSketchOperations=(ops,signal)=>{previewCalls.push({ops:structuredClone(ops),signal});return new Promise(resolve=>{resolvePreview=resolve;});};
 const regularFinish=port.finishToolUse;port.finishToolUse=exit=>{if(!exit&&manager.activeToolID==='sketch.edit.trim'){finishes++;manager.activate('sketch.edit.trim');}else regularFinish();};
 selected=[];manager.activate('sketch.edit.trim');hit={target:'ENTITY',entityId:spline.id,subElement:'WHOLE'};const quickCommitCount=commits.length;click(5,2.5);assert.equal(states.at(-1).preview,'pending');const initialPreview=previewCalls.at(-1);pointer('pointermove',9,1);click(9,1);assert.equal(previewCalls.at(-1),initialPreview);assert(!initialPreview.signal.aborted,'pending authoritative hit candidate survives subsequent hover/down');assert.equal(commits.length,quickCommitCount);
 const trimmed={...spline,id:'trimmed-spline',sourceEntityId:spline.id,parameterStart:0.2,parameterEnd:0.8};resolvePreview({featureId:'sketch',versionId:scope.versionId,entities:[trimmed,other]});await settle();assert.equal(commits.length,quickCommitCount+1,'original frozen hit produces exactly one commit after exact candidate');assert.equal(commits.at(-1).ops[0].entityIds[0],spline.id);scope.versionId='quick-authority';currentCurves=[trimmed,other];resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(manager.activeToolID,'sketch.edit.trim','continuous tool is reactivated only after authoritative completion');assert.equal(states.at(-1).phase,'selection');assert.deepEqual(states.at(-1).selectedIds,[]);hit={target:'ENTITY',entityId:trimmed.id,subElement:'WHOLE'};click(5,2.5);assert.equal(previewCalls.at(-1).ops[0].entityIds[0],trimmed.id,'next continuous gesture picks the accepted new baseline');key('Escape');assert(previewCalls.at(-1).signal.aborted);port.finishToolUse=regularFinish;

 // Split consumes a stable on-curve endpoint snap through the complete input chain.
 manager.activate('select');port.previewSketchOperations=undefined;
 const splitLine={id:'split-line',kind:'LINE',start:{x:0,y:0},end:{x:20,y:0}},touchArc={id:'touch-arc',kind:'ARC',center:{x:5,y:-5},radius:5,startAngle:0,endAngle:Math.PI/2,endPointId:'contact-end'};
 currentCurves=[splitLine,touchArc];port.projectSketchPoint=p=>[p[0]*10,p[1]*10];selected=[selection(splitLine.id)];
 if(!manager.has('sketch.edit.split'))manager.register(new SketchEditTool('split'));manager.activate('sketch.edit.split');hit={target:'ENTITY',entityId:splitLine.id,subElement:'WHOLE'};
 const splitCount=commits.length;pointer('pointermove',5.4,.3);assert.equal(commits.length,splitCount);click(5.4,.3);
 assert.equal(commits.length,splitCount+1);const splitOperation=commits.at(-1).ops[0];assert.deepEqual(splitOperation.entityIds,[splitLine.id]);assert(Math.abs(splitOperation.parameters[0]-.25)<1e-12);assert.equal(splitOperation.firstReference.pointId,'contact-end');
 resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(manager.activeToolID,'select');

 const circle={id:'snap-circle',kind:'CIRCLE',center:{x:0,y:0},radius:5},aPoint={id:'a-point',kind:'POINT',point:{x:0,y:5}},bPoint={id:'b-point',kind:'POINT',point:{x:0,y:-5}};
 currentCurves=[circle,aPoint,bPoint];selected=[];manager.activate('sketch.edit.split');hit={target:'ENTITY',entityId:circle.id,subElement:'WHOLE'};
 const circularSplitCount=commits.length;click(.1,4.9);assert.equal(commits.length,circularSplitCount,'first split position never persists a half-circle');key('Escape');assert.equal(commits.length,circularSplitCount);
 manager.activate('sketch.edit.split');click(.1,4.9);click(.1,-4.9);assert.equal(commits.length,circularSplitCount+1);assert.equal(commits.at(-1).ops[0].firstReference.entityId,aPoint.id);assert.equal(commits.at(-1).ops[0].secondReference.entityId,bPoint.id);
 resolveCommit({document:{id:'part',versionId:scope.versionId}});await settle();assert.equal(manager.activeToolID,'select');
 input.dispose();console.log('PASS real InputManager/Router/ToolManager frozen dimensions, seed result, pointer ownership, finish, panel/IME/modal keyboard and blur');
}finally{await server.close();}

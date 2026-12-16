import {measuredArtifactVolume} from "./measurement-oracle";
import {searchTool as openCommand} from './command-helpers';
import {confirmCommandName,quantityLabel,chooseExtent} from "./command-labels";
import {treeNavigator} from "./tree-helpers";
import {viewportProbe,expectViewport} from "./camera-helpers";
import {worldScreen} from "./camera-helpers";
import {expect,test,type Page} from "@playwright/test";

async function login(page:Page){
 if(!process.env.OCCCCAD_ADMIN_PASSWORD)throw new Error("Requires running application and configured login");
 const response=await page.request.post("/api/auth/login",{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??"admin@occccad.local",password:process.env.OCCCCAD_ADMIN_PASSWORD}});
 expect(response.ok()).toBeTruthy();await page.goto("/");
}

async function clickWorld(page:Page,point:number[]){
 const position=await worldScreen(page,point);
 await page.mouse.click(position.x,position.y);
}
async function pickHolePoint(page:Page,dialog:ReturnType<Page["getByRole"]>,point:number[]){
 const field=dialog.getByRole("button",{name:"选择定位点",exact:true});if(await field.getAttribute("aria-pressed")!=="true")await field.click();
 await expect.poll(async()=>{const screen=await worldScreen(page,point);return page.evaluate(({x,y})=>{const e=(window as any).__cameraEngine,r=document.querySelector("canvas")!.getBoundingClientRect(),hit=e.hitTest(x-r.x,y-r.y,true);return hit?.kind+":"+hit?.visualType},screen)}).toBe("visual:POINT");
 await clickWorld(page,point);await expect(dialog.locator(".feature-pick-field").filter({hasText:"定位点"}).getByText(/已选择定位点/)).toBeVisible();
}
async function current(page:Page,id:string){return (await page.request.get(`/api/documents/${id}`)).json();}
// The shared development server may reject a concurrent read while a
// command is being accepted. Only poll GETs and require a successful snapshot.
async function pollPart(page:Page,id:string){
 const response=await page.request.get(`/api/documents/${id}`);
 if(response.status()===503){
  console.warn('Document temporarily unavailable during command, polling again',id);
  return undefined;
 }
 if(!response.ok())throw new Error('Document read failed with HTTP '+response.status());
 const v=await response.json();
 if(!v.part)throw new Error('Expected a Part document');
 return v.part;
}
async function ready(page:Page,dialog:ReturnType<Page["getByRole"]>){
 const field=dialog.locator("input:focus,textarea:focus");if(await field.count())await field.blur();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeEnabled();
 await expect(page.locator("[data-feature-preview]")).toHaveCount(1);
}

test('global display precision retessellates a frozen Body and preserves its face pick', async ({page}, info) => {
 const errors: string[] = [];
 page.on('pageerror', error => errors.push(error.message));
 await login(page);
 const seed = await page.evaluate(async () => {
  // @ts-ignore production Vite module
  const {restApi: api} = await import('/src/api.ts');
  let view = await api.createDocument('PART', 'Frozen display precision acceptance');
  const id = view.document.id;
  view = await api.command(id, {type: 'CREATE_SKETCH', plane: 'XY'});
  const sketchId = view.part!.features.at(-1)!.id;
  await api.command(id, {type: 'EDIT_SKETCH', sketchId, operations: [{type: 'ADD_ENTITY', entity: {id: 'precision-profile', kind: 'CIRCLE', role: 'PROFILE', center: {x: 0, y: 0}, radius: 40}}]});
  view = await api.command(id, {type: 'CREATE_SOLID_FEATURE', generator: 'LINEAR_EXTRUDE', sketchId, operation: 'ADD', length: 20});
  return {id, revision: view.document.versionId, key: view.part!.bodies[0].geometryKey!};
 });
 await page.goto(`/documents/${seed.id}`);
 const point = await worldScreen(page, [8, 0, 20]);
 const snapshot = () => page.evaluate(({x,y,key}) => {
  const e = (window as any).__cameraEngine;
  const artifact = e.view?.artifacts?.[key] ?? e.view?.artifact;
  const rect = e.renderer.domElement.getBoundingClientRect();
  const selection = e.hitTest(x-rect.x, y-rect.y);
  return {precision:artifact?.visualization?.precision, triangles:artifact?.mesh?.buffers?.faceIds.length,
   revision:e.view?.document.versionId, geometry:artifact?.geometryId, naming:artifact?.representations?.NAMING?.digest,
   pick: selection && [selection.kind, selection.topologyId, selection.geometryKey]};
 }, {...point,key:seed.key});
 await expect.poll(async () => (await snapshot()).precision).toBe('balanced');
 const before = await snapshot();
 expect(before.pick?.[0]).toBe('face');
 await page.getByRole('button', {name: '选项', exact: true}).click();
 const dialog = page.getByRole('dialog', {name: '选项', exact: true});
 await dialog.getByRole('menuitem', {name: '显示', exact: true}).click();
 const request = page.waitForResponse(response => response.url().includes('precision=fine'));
 await dialog.getByRole('combobox', {name: '三维显示精度'}).click();
 await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText('精细（0.05 mm）', {exact: true}).click();
 const response = await request;
 expect(response.ok()).toBeTruthy();
 await dialog.getByRole('button', {name: '关闭', exact: true}).click();
 await expect.poll(async () => (await snapshot()).precision).toBe('fine');
 const after = await snapshot();
 expect(after.triangles).toBeGreaterThan(before.triangles);
 expect([after.revision, after.geometry, after.naming, after.pick]).toEqual([seed.revision, before.geometry, before.naming, before.pick]);
 await info.attach('precision comparison', {body: JSON.stringify({before, after, timing:response.request().timing(), contentLength:response.headers()['content-length']}), contentType:'application/json'});
 await page.reload();
 await worldScreen(page, [8, 0, 20]);
 await expect.poll(async () => (await snapshot()).precision).toBe('fine');
 expect((await current(page, seed.id)).document.versionId).toBe(seed.revision);
 expect(errors).toEqual([]);
});

test('face sketch drawing retains accepted Body buffers and BVH',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch display isolation acceptance');
  v=await api.command(v.document.id,{type:'CREATE_SKETCH',plane:'XY'});const profile=v.part!.features.at(-1)!.id;
  v=await api.command(v.document.id,{type:'EDIT_SKETCH',sketchId:profile,operations:[{type:'ADD_RECTANGLE',first:{x:-40,y:-30},second:{x:40,y:30}}]});
  v=await api.command(v.document.id,{type:'CREATE_SOLID_FEATURE',sketchId:profile,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  return {id:v.document.id,body:v.part!.activeBodyId,geometryKey:v.part!.bodies[0].geometryKey};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[10,8,20]);
 await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine?.solidBindings.size)).toBeTruthy();
 await page.evaluate(()=>{const e=(window as any).__cameraEngine,b=[...e.solidBindings.values()][0] as any;
  (window as any).__retainedPartDisplay={group:b.group,geometry:b.mesh.geometry,bvh:b.mesh.geometry.boundsTree,positions:b.mesh.geometry.attributes.position,disposals:0};
  b.mesh.geometry.addEventListener('dispose',()=>{(window as any).__retainedPartDisplay.disposals++});
  const ready=e.renderReady;e.__sketchRenderTransitions=[];e.renderReady=function(v:any,c:any){this.__sketchRenderTransitions.push({sameSignature:this.geometrySignature(this.view,this.editContext)===this.geometrySignature(v,c),previousContext:!!this.editContext,nextContext:!!c,previousPath:this.editContext?.occurrencePath,nextPath:c?.occurrencePath});return ready.call(this,v,c)};
 });
 await clickWorld(page,[10,8,20]);await expectViewport(viewportProbe(page,'viewport-selection')).toContainText('"face"');
 await openCommand(page,'草图','sketch.start');
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.activeSketchID)).toBeTruthy();
 await openCommand(page,'直线','sketch.line');
 await clickWorld(page,[-8,-6,20]);await clickWorld(page,[8,-6,20]);
 await expect.poll(async()=>{const v=await current(page,seed.id);return v.part.features.at(-1).sketch.entities.length}).toBeGreaterThan(0);
 await expect.poll(()=>page.evaluate(()=>{
  const e=(window as any).__cameraEngine,b=[...e.solidBindings.values()][0] as any,s=(window as any).__retainedPartDisplay;
  return {pending:Boolean(e.pendingVisualSnapshot),sameGroup:b?.group===s.group,sameGeometry:b?.mesh.geometry===s.geometry,sameBVH:b?.mesh.geometry.boundsTree===s.bvh,samePositions:b?.mesh.geometry.attributes.position===s.positions,disposals:s.disposals,transitions:e.__sketchRenderTransitions};
 })).toMatchObject({pending:false,sameGroup:true,sameGeometry:true,sameBVH:true,samePositions:true,disposals:0});
 const accepted=await current(page,seed.id);expect(accepted.part.bodies[0].geometryKey).toBe(seed.geometryKey);
 const evidence=await page.evaluate(()=>{const e=(window as any).__cameraEngine,s=(window as any).__retainedPartDisplay;
  const sketch=e.helpers.children.find((g:any)=>g.userData.sketchFeatureID===e.activeSketchID);
  return {disposals:s.disposals,sketchObjects:sketch?.children.length??0,triangles:s.geometry.index.count/3,revision:e.view.document.versionId};
 });
 expect(evidence.sketchObjects).toBeGreaterThan(0);expect(evidence.revision).toBe(accepted.document.versionId);expect(errors).toEqual([]);
 await info.attach('sketch-display-isolation',{body:JSON.stringify({seed,evidence,errors},null,2),contentType:'application/json'});
 await info.attach('sketch-on-body',{body:await page.screenshot(),contentType:'image/png'});
});

test("Hole preview keeps one shaded result through picking and cancel",async({page},info)=>{
 page.setDefaultTimeout(15_000);
 const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Hole preview surface acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const profile=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:profile,operations:[{type:"ADD_RECTANGLE",first:{x:-30,y:-20},second:{x:30,y:20}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:profile,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[{type:"ADD_ENTITY",entity:{id:"point",kind:"POINT",role:"CONSTRUCTION",point:{x:0,y:0}}}]});
  return {id,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await openCommand(page,"孔");const d=page.getByRole("dialog",{name:"创建 孔",exact:true});
 await d.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("16");await d.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill("12");
 await d.getByRole("switch",{name:"反向",exact:true}).check();await pickHolePoint(page,d,[0,0,20]);await ready(page,d);
 await page.mouse.move(600,850);await page.screenshot({path:info.outputPath("hole-preview.png")});
 const snapshot=()=>page.evaluate(()=>{
  const e=(window as any).__cameraEngine;let originalSurfaces=0,previewSurfaces=0;
  e.scene.traverseVisible((o:any)=>{if(!o.isMesh)return;const materials=Array.isArray(o.material)?o.material:[o.material];if(!materials.some((m:any)=>m.visible&&m.opacity>0))return;
   if(o.name==="feature-preview-result")previewSurfaces++;
   if(o.name==="feature-preview-original"||o===e.solidBindings.values().next().value?.mesh)originalSurfaces++;
  });return {originalSurfaces,previewSurfaces};
 });
 await info.attach("preview-surfaces",{body:JSON.stringify(await snapshot()),contentType:"application/json"});
 expect(await snapshot()).toEqual({originalSurfaces:0,previewSurfaces:1});
 await d.getByRole("button",{name:"选择定位点",exact:true}).click();
 await page.mouse.move(600,850);await page.screenshot({path:info.outputPath("hole-preview-picking.png")});
 expect(await snapshot()).toEqual({originalSurfaces:0,previewSurfaces:1});
 await page.keyboard.press("Escape");await expect(d).toBeVisible();await ready(page,d);
 expect(await snapshot()).toEqual({originalSurfaces:0,previewSurfaces:1});
 await d.getByRole("button",{name:"选择定位点",exact:true}).click();await pickHolePoint(page,d,[0,0,20]);await ready(page,d);
 expect(await snapshot()).toEqual({originalSurfaces:0,previewSurfaces:1});
 await d.getByRole("button",{name:/取\s*消/}).click();await expect(d).toHaveCount(0);
 await expect.poll(async()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;const b=e.solidBindings.values().next().value;return !e.commandPreview&&b.group.visible&&b.mesh.material.visible})).toBe(true);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await openCommand(page,"孔");await d.getByRole("switch",{name:"反向",exact:true}).check();await pickHolePoint(page,d,[0,0,20]);await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const committed=await current(page,seed.id),hole=committed.part.features.at(-1);
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.some((f:any)=>f.id===hole.id)).toBe(false);
 await page.getByRole("button",{name:"重做",exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(hole.id);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();
 await treeNavigator(page)(hole.name);await page.getByRole("treeitem").filter({hasText:hole.name}).first().dblclick();
 const edit=page.getByRole("dialog",{name:"编辑 孔",exact:true});await ready(page,edit);
 await worldScreen(page,[0,0,20]);
 await expect.poll(snapshot).toEqual({originalSurfaces:0,previewSurfaces:1});
 await page.screenshot({path:info.outputPath("hole-edit-preview.png")});await edit.getByRole("button",{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test("new datum plane binds a body face, previews, commits and reopens",async({page})=>{
 const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let view=await api.createDocument("PART","Associated datum acceptance");const id=view.document.id;
  view=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=view.part!.features.at(-1)!.id;
  view=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:0,y:0},second:{x:20,y:20}}]});
  view=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length:10});
  return {id,version:view.document.versionId,bodyId:view.part!.activeBodyId,featureId:view.part!.features.at(-1)!.id};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await expect(async()=>{
  await clickWorld(page,[10,10,10]);
  await expectViewport(viewportProbe(page,"viewport-selection")).toContainText('"face"',{timeout:1000});
 }).toPass({timeout:20_000});
 await openCommand(page,"基准面");const dialog=page.getByRole("dialog",{name:"创建基准面",exact:true});
 await expect(dialog.getByRole("radio",{name:"关联参考",exact:true})).toBeChecked();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeEnabled();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id),plane=committed.part.datumPlanes.at(-1);
 expect(committed.document.versionId).not.toBe(seed.version);
 expect(plane.definition.source).toMatchObject({kind:"TOPOLOGY",featureId:seed.featureId,selection:{sourceBodyId:seed.bodyId,expectedType:"FACE"}});
 expect(plane.origin[2]).toBeCloseTo(10,6);expect(plane.normal).toEqual([0,0,1]);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();
 expect((await current(page,seed.id)).part.datumPlanes.find((candidate:{id:string})=>candidate.id===plane.id)).toEqual(plane);expect(errors).toEqual([]);
});

test("viewport Boolean tools toggle, auto preview, commit and reopen",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let view=await api.createDocument("PART","Viewport Boolean acceptance");const id=view.document.id;
  const rectangle=async(x:number,y:number,w:number,h:number,length:number)=>{
   view=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=view.part!.features.at(-1)!.id;
   view=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x,y},second:{x:x+w,y:y+h}}]});
   view=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"NEW_BODY",length});return view.part!.features.at(-1)!;
  };
  const base=await rectangle(0,0,20,20,10),tool=await rectangle(5,5,5,5,20);
  view=await api.command(id,{type:"SET_ACTIVE_BODY",bodyId:base.bodyId});
  return {id,version:view.document.versionId,base:base.bodyId!,tool:tool.bodyId!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await openCommand(page,"布尔");const dialog=page.getByRole("dialog",{name:"布尔运算",exact:true});
 await expect(dialog.getByRole("combobox")).toHaveCount(0);
 // Wait for the exact current scene to be pickable before the first click.
 await expect.poll(async()=>{const position=await worldScreen(page,[7,7,20]);return page.evaluate(({x,y})=>{const e=(window as any).__cameraEngine,r=document.querySelector('canvas')!.getBoundingClientRect();return e.hitTest(x-r.x,y-r.y,true)?.bodyId},position)}).toBe(seed.tool);
 await clickWorld(page,[7,7,20]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"工具实体"}).getByText("1 项",{exact:true})).toBeVisible();
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await clickWorld(page,[7,7,20]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"工具实体"}).getByText("0 项",{exact:true})).toBeVisible();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await clickWorld(page,[7,7,20]);await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id);expect(committed.document.versionId).not.toBe(seed.version);
 expect(committed.part.bodies.find((b:{id:string})=>b.id===seed.tool).consumed).toBe(true);
 const body=committed.part.bodies.find((b:{id:string})=>b.id===seed.base);
 expect((await measuredArtifactVolume(page,committed.artifacts[body.geometryKey]))).toBeCloseTo(3750,5);
 const feature=committed.part.features.at(-1);
 await treeNavigator(page)(feature.name);
 await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
 const edit=page.getByRole("dialog",{name:"编辑布尔",exact:true});await expect(edit).toBeVisible();await ready(page,edit);
 // Consumed definitions reappear temporarily at their saved input stage.
 await clickWorld(page,[7,7,20]);await expect(edit.locator(".feature-pick-field").filter({hasText:"工具实体"}).getByText("0 项",{exact:true})).toBeVisible();
 await expect(edit.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 expect((await current(page,seed.id)).document.versionId).toBe(committed.document.versionId);
 await clickWorld(page,[7,7,20]);await expect(edit.locator(".feature-pick-field").filter({hasText:"工具实体"}).getByText("1 项",{exact:true})).toBeVisible();await ready(page,edit);
 await edit.getByRole("button",{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const edited=await current(page,seed.id);
 expect(edited.part.bodies.find((b:{id:string})=>b.id===seed.tool).consumed).toBe(true);
 expect((await measuredArtifactVolume(page,edited.artifacts[edited.part.bodies.find((b:{id:string})=>b.id===seed.base).geometryKey]))).toBeCloseTo(3750,5);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await expect(page.getByRole("tree").getByLabel("状态 已用于布尔")).toBeVisible();expect(errors).toEqual([]);
});

test("preselected chamfer edge, automatic preview, input-stage edit and toggle",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Viewport chamfer acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"NEW_BODY",length:10});
  return {id,bodyId:v.part!.activeBodyId,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await expect(async()=>{await clickWorld(page,[10,0,10]);await expectViewport(viewportProbe(page,"viewport-selection")).toContainText('"edge"');}).toPass({timeout:30_000});
 await openCommand(page,"倒角");const dialog=page.getByRole("dialog",{name:"创建 倒角",exact:true});
 await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await ready(page,dialog);
 await page.screenshot({path:"../../../build/acceptance/feature-form-modeling.png"});
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 // A failed preview clears the candidate and cannot submit stale geometry.
 await dialog.getByRole("combobox").fill("1000");await dialog.getByRole("combobox").blur();
 await expect(page.locator(".cad-operation-notification")).toBeVisible();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await expect(dialog.getByRole("button",{name:"试算较小距离"})).toBeVisible();
 await dialog.getByRole("button",{name:"试算较小距离"}).click();
 await expect(dialog.getByRole("button",{name:/采用已试算的距离/})).toBeVisible();
 await dialog.getByRole("button",{name:/采用已试算的距离/}).click();
 await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole("combobox").fill("1");await ready(page,dialog);
 await expect(page.locator(".cad-operation-notification")).toHaveCount(0);
 await clickWorld(page,[0,-10,10]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("2 项",{exact:true})).toBeVisible();await ready(page,dialog);
 await dialog.getByRole("button",{name:"局部距离 2",exact:true}).click();
 const local=dialog.getByRole("spinbutton",{name:"距离 2",exact:true});
 await local.fill("1000");await local.blur();
 await dialog.getByRole("button",{name:"逐项试算边集"}).click();
 await expect(dialog.getByRole("button",{name:"定位边 2"})).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole("button",{name:"排除边 2 并重新预览"}).click();
 await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id);const body=committed.part.bodies.find((b:{id:string})=>b.id===seed.bodyId);
 expect((await measuredArtifactVolume(page,committed.artifacts[body.geometryKey]))).toBeCloseTo(3990,5);
 const feature=committed.part.features.at(-1);const revealTree=treeNavigator(page);await revealTree(feature.name);
 await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
 const edit=page.getByRole("dialog",{name:"编辑 倒角",exact:true});await expect(edit).toBeVisible();
 await expect(edit.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await ready(page,edit);
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-overlays","1");
 await page.screenshot({path:"../../../build/acceptance/feature-form-chamfer-edit.png"});
 await clickWorld(page,[10,0,10]);await expect(edit.getByRole('group',{name:'边集',exact:true}).getByRole('listitem')).toHaveCount(0);await expect(edit.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await clickWorld(page,[10,0,10]);await expect(edit.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await ready(page,edit);
 await edit.getByRole("button",{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const edited=await current(page,seed.id);expect(edited.part.features.at(-1).selections[0].sourceFeatureId).toBeTruthy();
 expect((await measuredArtifactVolume(page,edited.artifacts[edited.part.bodies.find((b:{id:string})=>b.id===seed.bodyId).geometryKey]))).toBeCloseTo(3990,5);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("rectangle to circle loft previews directly from viewport sections",async({page},testInfo)=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Rectangle circle loft acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const bottom=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:bottom,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"Top",datumPlaneId:"datum-xy",origin:[0,0,30],normal:[0,0,1],uDirection:[1,0,0]});
  const plane=v.part!.datumPlanes.at(-1)!.id;
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:plane,plane:"CUSTOM"});const top=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:top,operations:[{type:"ADD_ENTITY",entity:{id:crypto.randomUUID(),kind:"CIRCLE",role:"PROFILE",center:{x:0,y:0},radius:10}}]});
  return {id,version:v.document.versionId,bottom,top,bodyId:v.part!.activeBodyId,bodyCount:v.part!.bodies.length};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await openCommand(page,"放样");const dialog=page.getByRole("dialog",{name:"创建 放样",exact:true});
 await expect(dialog.getByRole("group",{name:"截面",exact:true}).getByRole("combobox")).toHaveCount(0);
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","profile");
 await clickWorld(page,[10,-5,0]);await expect(dialog.getByRole("group",{name:"截面",exact:true}).getByText("1 项",{exact:true})).toBeVisible();
 await clickWorld(page,[-10,0,30]);await expect(dialog.getByRole("group",{name:"截面",exact:true}).getByText("2 项",{exact:true})).toBeVisible();await ready(page,dialog);
 await dialog.getByRole("button",{name:"上移截面 2",exact:true}).click();await ready(page,dialog);
 const firstSection=dialog.getByRole('group',{name:'截面',exact:true}).getByRole('listitem').first();await expect(firstSection).toContainText('Sketch.2');
 await dialog.getByRole("button",{name:"下移截面 1",exact:true}).click();await ready(page,dialog);
 await dialog.getByRole("switch",{name:"显示连接线"}).click();
 const links=dialog.getByRole("group",{name:"截面对应"});
 await expect(links).toContainText("1 / 4");
 await links.getByRole("button",{name:"下一条连接线"}).click();
 await expect(links).toContainText("2 / 4");
 await expect.poll(()=>page.evaluate(()=>{
  const links=(window as any).__cameraEngine.loftConnections?.children??[];
  return links.filter((o:any)=>o.visible&&o.material.transparent&&o.renderOrder>31).map((o:any)=>o.type);
 })).toEqual(["Line2","Line2","Points","Line2","Line2"]);
 await page.screenshot({path:testInfo.outputPath("loft-current-body.png")});
 await links.getByRole("button",{name:"截面 2"}).click();await ready(page,dialog);
 await expect(links).toContainText("1 / 4");
 await links.getByRole("button",{name:"上一条连接线"}).click();
 await links.getByRole("button",{name:"截面 2"}).click();await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id);const f=committed.part.features.at(-1);
 expect(f.type).toBe("LOFT");expect(f.sections.map((s:{sketchId:string})=>s.sketchId)).toEqual([seed.bottom,seed.top]);
 expect(f.operation).toBe("ADD");expect(f.bodyId).toBe(seed.bodyId);expect(committed.part.bodies).toHaveLength(seed.bodyCount);
 const a=committed.artifacts[committed.part.bodies.find((b:{id:string})=>b.id===f.bodyId).geometryKey];
 expect(a.topology.solids).toBe(1);expect((await measuredArtifactVolume(page,a))).toBeGreaterThan(30*Math.PI*100);expect((await measuredArtifactVolume(page,a))).toBeLessThan(12000);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

for(const fixture of [
 {name:"thin loft shell",box:[-15,-15,15,15],height:40,radius:10},
 {name:"expanding loft shell",box:[-82.8172482034993,-87.47795914135841,111.25953546530698,69.55214784189991],height:100,radius:90},
]) test(`${fixture.name} uses a persistent opening, rejects stale preview and survives editing`,async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async fixture=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART",`${fixture.name} acceptance`);const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const bottom=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:bottom,operations:[{type:"ADD_RECTANGLE",first:{x:fixture.box[0],y:fixture.box[1]},second:{x:fixture.box[2],y:fixture.box[3]}}]});
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"Top",origin:[0,0,fixture.height],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:v.part!.datumPlanes.at(-1)!.id,plane:"CUSTOM"});const top=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:top,operations:[{type:"ADD_ENTITY",entity:{id:crypto.randomUUID(),kind:"CIRCLE",role:"PROFILE",center:{x:0,y:0},radius:fixture.radius}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",feature:{type:"LOFT",operation:"NEW_BODY",sections:[{sketchId:bottom},{sketchId:top}]}});
  return {id,version:v.document.versionId,bodyId:v.part!.activeBodyId!};
 },fixture);
 test.info().annotations.push({type:"document",description:seed.id});
 console.log("Shell acceptance document",seed.id);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await openCommand(page,"抽壳");const dialog=page.getByRole("dialog",{name:"创建 抽壳",exact:true});
 await clickWorld(page,[0,0,fixture.height]);
 await expect(dialog.locator(".feature-pick-field").filter({hasText:"面集"}).getByText("1 项",{exact:true})).toBeVisible();
 await dialog.getByLabel(quantityLabel('厚度','mm'),{exact:true}).fill("0.5");await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByLabel(quantityLabel('厚度','mm'),{exact:true}).fill("1000");
 await expect(page.locator(".cad-operation-notification")).toBeVisible();await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByLabel(quantityLabel('厚度','mm'),{exact:true}).fill("0.5");await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const created=await current(page,seed.id),feature=created.part.features.at(-1);
 expect(feature.type).toBe("SHELL");expect(feature.length).toBe(.5);expect(feature.selections).toHaveLength(1);
 expect(feature.selections[0].selection.anchor.outputSlot).toContain("LOFT_END_CAP");
 const artifact=(view:any)=>view.artifacts[view.part.bodies.find((b:any)=>b.id===seed.bodyId).geometryKey];
 const volume=(await measuredArtifactVolume(page,artifact(created)));expect(volume).toBeGreaterThan(0);expect(artifact(created).topology.solids).toBe(1);
 await treeNavigator(page)(feature.name);
 await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
 const edit=page.getByRole("dialog",{name:"编辑 抽壳",exact:true});await ready(page,edit);
 await expect(edit.locator(".feature-pick-field").filter({hasText:"面集"}).getByText("1 项",{exact:true})).toBeVisible();
 await edit.getByLabel(quantityLabel('厚度','mm'),{exact:true}).fill("1");await ready(page,edit);
 expect((await current(page,seed.id)).document.versionId).toBe(created.document.versionId);
 await edit.getByRole("button",{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const edited=await current(page,seed.id);expect((await measuredArtifactVolume(page,artifact(edited)))).toBeGreaterThan(volume);
 await page.evaluate(async id=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");await api.command(id,{type:"UNDO"});
 },seed.id);
 const undone=await current(page,seed.id);expect(undone.document.versionId).not.toBe(edited.document.versionId);
 expect((await measuredArtifactVolume(page,artifact(undone)))).toBeCloseTo(volume,5);
 await page.evaluate(async id=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");await api.command(id,{type:"REDO"});
 },seed.id);
 const redone=await current(page,seed.id);expect(redone.document.versionId).not.toBe(undone.document.versionId);
 expect(artifact(redone).geometryKey).toBe(artifact(edited).geometryKey);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();
 const reopened=await current(page,seed.id);expect(artifact(reopened).geometryKey).toBe(artifact(edited).geometryKey);
 expect(reopened.part.features.at(-1).selections).toEqual(edited.part.features.at(-1).selections);
 await page.screenshot({path:test.info().outputPath("shell-reopened.png")});
 expect(errors).toEqual([]);
});

for (const round of [false, true]) test(`shell ${round ? 'cylinder' : 'box'} ownership agrees with interior picking and complete tree highlight`, async ({page}) => {
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async round=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Shell topology ownership');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  const operation=round?{type:'ADD_ENTITY',entity:{id:crypto.randomUUID(),kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:10}}:{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}};
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[operation]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  return {id,base:v.part!.features.at(-1)!,version:v.document.versionId};
 },round);
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,20]);
 await openCommand(page,'抽壳');const dialog=page.getByRole('dialog',{name:'创建 抽壳',exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","face");
 await expect.poll(async()=>{
  const p=await worldScreen(page,[2,2,20]);
  return page.evaluate(p=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();return e.hitTest(p.x-r.x,p.y-r.y)?.kind},p);
 }).toBe('face');
 await clickWorld(page,[2,2,20]);await expect(dialog.locator('.feature-pick-field').getByText('1 项',{exact:true})).toBeVisible();await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const created=await current(page,seed.id),shell=created.part.features.at(-1),revealTree=treeNavigator(page);
 const row=()=>page.locator(`[role=treeitem][data-tree-key$="feature:${shell.id}"]`);
 const checkHighlight=async()=>{
  await revealTree(shell.name);await row().click();
  await expect.poll(()=>page.evaluate(async ({id,bodyId})=>{
   // @ts-ignore production Vite module
   const {meshTopologyIndex}=await import('/src/cad/rendering/mesh-topology-index.ts');
   const e=(window as any).__cameraEngine;
   const binding=[...e.solidBindings.values()].find(b=>b.context.bodyId===bodyId);
   if(!binding)return;
   const {mesh,visualization}=binding.artifact,index=meshTopologyIndex(mesh);
   const ids=(kind:string)=>new Set<number>(visualization.featureAssociations.elements
    .filter((v:any)=>v.kind===kind&&v.primary?.includes(id)).map((v:any)=>v.localId));
   const faces=ids('FACE'),edges=ids('EDGE');
   const camera=binding.group.matrixWorld.clone().invert().multiply(e.camera.matrixWorld);
   const perspective=e.camera.isPerspectiveCamera===true,offset=perspective?12:8;
   const [x,y,z]=camera.elements.slice(offset,offset+3);
   // LineSegments2 shares a template mesh. The actual segments live in per-instance attributes.
   const matches=(silhouette:boolean,expected:Float32Array)=>{
    const line=e.selectedOverlays.find((o:any)=>o.parent===binding.group&&o.material?.userData.cadSilhouette===silhouette);
    if(!expected.length||!line?.visible||line.geometry.instanceCount*6!==expected.length)return false;
    const {instanceStart,instanceEnd}=line.geometry.attributes;
    return expected.every((value,i)=>
     (i%6<3?instanceStart:instanceEnd).getComponent(Math.floor(i/6),i%3)===value);
   };
   return {faces:faces.size,overlays:e.selectedOverlays.length,
    contours:matches(true,index.contours(faces,{x,y,z,perspective}).positions),
    edges:matches(false,index.edgeSegments(edges))};
  },{id:shell.id,bodyId:shell.bodyId})).toEqual({faces:round?2:5,overlays:2,contours:true,edges:true});
 };
 await checkHighlight();await page.keyboard.press('Escape');await revealTree('');
 await page.getByRole('button',{name:'顶视图',exact:true}).click();
 await worldScreen(page,[0,0,1]);
 const interior=await page.evaluate(id=>{
  const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();
  for(let y=40;y<r.height-40;y+=5)for(let x=40;x<r.width-40;x+=5){
   if(document.elementFromPoint(r.x+x,r.y+y)!==e.renderer.domElement)continue;
   const hit=e.hitTest(x,y);if(hit?.kind==='face'&&hit.associatedFeatureIds?.includes(id))return {x:r.x+x,y:r.y+y};
  }
 },shell.id);
 expect(interior).toBeTruthy();
 await page.mouse.move(interior!.x,interior!.y);await page.mouse.click(interior!.x,interior!.y);
 await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return e.selected.map((s:any)=>({kind:s.kind,owners:s.associatedFeatureIds}))})).toContainEqual({kind:'face',owners:[shell.id]});
 await revealTree(shell.name);
 await expect(row()).toHaveClass(/selected-descendant/);
 // Inspect the actual hit through the authoritative topology endpoint, not only display metadata.
 const property=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  const s=(window as any).__cameraEngine.selected[0];
  return api.getTopologyProperties(s.documentId,s.geometryKey,s.kind.toUpperCase(),s.topologyId,s.versionId);
 });
 expect(property.persistentSelection?.anchor.featureId).toBe(shell.id);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'等轴测',exact:true}).click();
 const outside=await worldScreen(page,round?[Math.SQRT1_2*10,-Math.SQRT1_2*10,20]:[10,-10,10]);
 await page.mouse.click(outside.x,outside.y);
 await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return e.selected.map((s:any)=>({kind:s.kind,owners:s.associatedFeatureIds}))})).toContainEqual({kind:'edge',owners:[seed.base.id]});
 await checkHighlight();await page.screenshot({path:test.info().outputPath('shell-interior-highlight.png')});
 await row().dblclick();const edit=page.getByRole('dialog',{name:'编辑 抽壳',exact:true});await ready(page,edit);await edit.getByRole('button',{name:/取\s*消/}).click();
 expect((await current(page,seed.id)).document.versionId).toBe(created.document.versionId);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(seed.base.id);
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(shell.id);
 await page.reload();await worldScreen(page,[0,0,20]);await checkHighlight();expect(errors).toEqual([]);
});

test("revolve picks an individual sketch line and previews parameter changes",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Viewport revolve axis acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:5,y:2},second:{x:10,y:10}}]});
  const axisId=v.part!.features.at(-1)!.sketch!.entities.find(e=>e.kind==="LINE"&&e.start?.x===5&&e.end?.x===5)!.id;
  return {id,version:v.document.versionId,sketchId,axisId,sketchName:v.part!.features.at(-1)!.name!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 const canvas=await page.locator("canvas").boundingBox();
 const beforeZoom=await viewportProbe(page,"navigation-camera").textContent();
 await page.mouse.move(canvas!.x+canvas!.width/2+50,canvas!.y+canvas!.height/2);await page.mouse.wheel(0,-500);
 await expectViewport(viewportProbe(page,"navigation-camera")).not.toHaveText(beforeZoom!);
 const camera=await viewportProbe(page,"navigation-camera").textContent();
 const originScreen=await worldScreen(page,[0,0,0]);
 await openCommand(page,"旋转");const dialog=page.getByRole("dialog",{name:"创建 旋转",exact:true});
 const currentCamera=await viewportProbe(page,"navigation-camera").textContent(),currentOrigin=await worldScreen(page,[0,0,0]);
 expect(currentCamera!.split(" / ").slice(1)).toEqual(camera!.split(" / ").slice(1));
 expect(Math.abs(currentOrigin.x-originScreen.x)).toBeLessThan(.1);expect(Math.abs(currentOrigin.y-originScreen.y)).toBeLessThan(.1);
 await expect(dialog.getByRole("combobox")).toHaveCount(0);
 await dialog.getByText('整张草图',{exact:true}).click();
 await treeNavigator(page)(seed.sketchName);
 await page.getByRole('treeitem').filter({has:page.getByText(seed.sketchName,{exact:true})}).last().click();
 const pickAxis=dialog.getByRole("button",{name:"选择旋转轴",exact:true});if(await pickAxis.getAttribute("aria-pressed")!=="true")await pickAxis.click();await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","axis");
 await clickWorld(page,[5,6,0]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"旋转轴"}).getByText("已选择 1 条轴线",{exact:true})).toBeVisible();await ready(page,dialog);
 await page.screenshot({path:"/tmp/occccad-revolve-profile-axis.png"});
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByLabel(quantityLabel('角度','deg'),{exact:true}).fill("180");await ready(page,dialog);
 await dialog.getByText("双向",{exact:true}).click();
 await dialog.getByLabel(quantityLabel('主侧角度','deg'),{exact:true}).fill("120");
 await dialog.getByLabel(quantityLabel('反侧角度','deg'),{exact:true}).fill("60");
 await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id),f=committed.part.features.at(-1);
 expect(f).toMatchObject({type:"REVOLVE",extent:"TWO_SIDED"});expect(f.angle).toBeCloseTo(120,8);expect(f.angle2).toBeCloseTo(60,8);expect(f.axisEntityId).toBe(`SKETCH_LINE:${seed.sketchId}:${seed.axisId}`);
 expect((await measuredArtifactVolume(page,committed.artifacts[committed.part.bodies.find((b:{id:string})=>b.id===f.bodyId).geometryKey]))).toBeCloseTo(100*Math.PI,5);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("chamfered box fillet and shell retain exact history, independent modeling and tree suppression",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Chamfer modifier regression");const id=v.document.id;
  const apply=async(input:Record<string,unknown>)=>v=await api.command(id,input);
  await apply({type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  await apply({type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:0,y:0},second:{x:20,y:30}}]});
  await apply({type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"NEW_BODY",length:40});
  const bodyId=v.part!.activeBodyId!;
  const picks=async(kind:"EDGE"|"FACE",predicate:(p:any)=>boolean)=>{
   const a=v.artifacts![v.part!.bodies.find(b=>b.id===bodyId)!.geometryKey!];const found=[];
   for(let i=1;i<=Number(a.topology[kind==="EDGE"?"edges":"faces"]);i++){
    const p=await api.getTopologyProperties(id,a.geometryKey,kind,i,v.document.versionId);
    if(p.persistentSelection&&predicate(p))found.push({selection:p.persistentSelection,sourceVersionId:v.document.versionId});
   }return found;
  };
  const vertical=await picks("EDGE",p=>p.persistentSelection.anchor.outputSlot.startsWith("VERTICAL_FROM_PROFILE_ENDPOINTS/"));
  if(vertical.length!==4)throw new Error("box must have four upright edges");
  await apply({type:"CREATE_MODIFY_FEATURE",feature:{type:"CHAMFER",bodyId,length:2,selections:vertical}});
  const chamfer=v.part!.features.at(-1)!;
  const bottom=await picks("EDGE",p=>p.geometryType==="LINE"&&Math.abs(p.properties.origin[2])<1e-7&&Math.abs(p.properties.direction[2])<1e-7);
  if(bottom.length!==8)throw new Error(`expected eight bottom edges, got ${bottom.length}`);
  await apply({type:"CREATE_MODIFY_FEATURE",feature:{type:"FILLET",bodyId,length:1,selections:bottom}});
  const filletVolume=Number((await api.getTopologyProperties(v.document.id,(v.artifacts![v.part!.bodies.find(b=>b.id===bodyId)!.geometryKey!]).geometryKey!,"BODY",0,v.document.versionId)).properties.volume);
  await apply({type:"UNDO"});
  const node=(featureId:string):any=>{
   const find=(nodes:any[]):any=>{for(const n of nodes){if(n.entityId===featureId)return n;const found=find(n.children??[]);if(found)return found;}};
   return find([v.structureTree]);
  };
  await apply({type:"EDIT_FEATURE",targetId:chamfer.id,expectedFeatureDigest:node(chamfer.id).definitionDigest,feature:{...chamfer,length:.5}});
  const top=await picks("FACE",p=>p.persistentSelection.anchor.outputSlot.startsWith("END_CAP/"));
  await apply({type:"CREATE_MODIFY_FEATURE",feature:{type:"SHELL",bodyId,length:1,selections:top}});
  const shell=v.part!.features.at(-1)!;
  const shellVolume=Number((await api.getTopologyProperties(v.document.id,(v.artifacts![v.part!.bodies.find(b=>b.id===bodyId)!.geometryKey!]).geometryKey!,"BODY",0,v.document.versionId)).properties.volume);
  await apply({type:"EDIT_FEATURE",targetId:chamfer.id,expectedFeatureDigest:node(chamfer.id).definitionDigest,feature:{...chamfer,length:1000}});
  await apply({type:"CREATE_SKETCH",plane:"XY"});
  const free=v.part!.features.at(-1)!;
  await apply({type:"EDIT_SKETCH",sketchId:free.id,operations:[{type:"ADD_RECTANGLE",first:{x:40,y:0},second:{x:50,y:10}}]});
  return {id,bodyId,free,chamferName:chamfer.name,shellName:shell.name,filletVolume,shellVolume};
 });
 expect(seed.filletVolume).toBeGreaterThan(0);expect(seed.filletVolume).toBeLessThan(23680);
 expect(seed.shellVolume).toBeCloseTo(4324,5);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await expect(page.locator(".cad-failed-body-notice")).toHaveCount(0);
 const failed=await current(page,seed.id),body=failed.part.bodies.find((b:{id:string})=>b.id===seed.bodyId);
 expect(body.geometryKey??"").toBe("");expect(body.displayFallback).toBeUndefined();
 expect(Object.values(failed.artifacts??{}).some((a:any)=>a.bodyId===seed.bodyId)).toBeFalsy();
 await worldScreen(page,[0,0,0]);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.solidBindings.size)).toBe(0);
 expect(failed.structureTree.health?.severity).not.toBe("ERROR");
 expect(failed.structureTree.children.find((n:any)=>n.entityId===seed.bodyId)?.evaluationStatus).toBe("FAILED");
 await expect(page.locator(`[role=treeitem][data-tree-key$="body:${seed.bodyId}"]`).getByLabel("状态 计算失败")).toBeVisible();
 await page.screenshot({path:test.info().outputPath("failed-body-display.png")});
 await page.reload();await expect(page.locator(".cad-failed-body-notice")).toHaveCount(0);
 const revealTree=treeNavigator(page);
 await revealTree(seed.free.name!,`sketch:${seed.free.id}`);
 await page.locator(`[role=treeitem][data-tree-key$="sketch:${seed.free.id}"]`).click();
 await openCommand(page,"拉伸");
 const dialog=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 await expect(dialog.locator(".ant-segmented-item-selected").filter({hasText:"新实体"})).toBeVisible();
 await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();
 await expect(dialog).toHaveCount(0);
 const independent=await current(page,seed.id);
 expect(independent.part.bodies).toHaveLength(3);
 expect(independent.part.bodies.at(-1).geometryKey).toBeTruthy();
 expect(independent.part.bodies.find((b:any)=>b.id===seed.bodyId).geometryKey).toBeFalsy();
 await worldScreen(page,[0,0,0]);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.solidBindings.size)).toBe(1);
 for(const name of [seed.shellName,seed.chamferName]){
  await revealTree(name);const feature=page.getByRole("treeitem").filter({hasText:name}).first();
  await feature.click({button:"right"});await page.getByRole("menuitem",{name:/对象/}).hover();
  const suppress=page.getByRole("menuitem",{name:"抑制",exact:true});await expect(suppress).toBeVisible();await suppress.click();
  await expect(feature.getByLabel("状态 已抑制")).toBeVisible();
 }
 await expect(page.locator(".cad-failed-body-notice")).toHaveCount(0);
 const recovered=await current(page,seed.id),readyBody=recovered.part.bodies.find((b:{id:string})=>b.id===seed.bodyId);
 expect(readyBody.displayFallback).toBeUndefined();expect((await measuredArtifactVolume(page,recovered.artifacts[readyBody.geometryKey]))).toBeCloseTo(24000,5);
 expect(errors).toEqual([]);
});

for (const featureType of ["FILLET","CHAMFER","SHELL","DRAFT"] as const) {
 test(`repairs lost topology inputs for ${featureType} through actual viewport picks`,async({page},testInfo)=>{
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
  const seed=await page.evaluate(async featureType=>{
   // @ts-ignore production Vite module, real API/Router/Worker
   const {restApi:api}=await import("/src/api.ts");
   let v=await api.createDocument("PART",`Lost input ${featureType}`);const id=v.document.id;
   const apply=async(r:Record<string,unknown>)=>{v=await api.command(id,r);};
   const pad=async(x:number,y:number,w:number,h:number,length:number)=>{
    await apply({type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
    await apply({type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x,y},second:{x:x+w,y:y+h}}]});
    await apply({type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length});return v.part!.features.at(-1)!;
   };
   const base=await pad(-20,-20,40,40,10),stem=await pad(-5,-5,10,10,20);
   const pick=async(featureId:string,kind:"EDGE"|"FACE",slot:string,front=false,excludeSlot?:string,bodyId=base.bodyId)=>{
    const a=v.artifacts![v.part!.bodies.find(b=>b.id===bodyId)!.geometryKey!];
    for(let localId=1;localId<=Number(a.topology[kind==="EDGE"?"edges":"faces"]);localId++){
     const p=await api.getTopologyProperties(id,a.geometryKey,kind,localId,v.document.versionId),s=p.persistentSelection;
     if(s?.anchor.featureId===featureId&&s.anchor.outputSlot.startsWith(slot)&&s.anchor.outputSlot!==excludeSlot&&(!front||((p.properties.snapCenter??p.properties.centroid) as number[])[1]<-19))return{selection:s,sourceVersionId:v.document.versionId};
    }
    throw new Error("required stable topology not found");
   };
   const kind=featureType==="FILLET"||featureType==="CHAMFER"?"EDGE":"FACE";
   const slot=kind==="EDGE"?"END_BOUNDARY_FROM_PROFILE_EDGE/":featureType==="DRAFT"?"SIDE_FROM_PROFILE_EDGE/":"END_CAP/";
   const lost=await pick(stem.id,kind,slot),kept=await pick(base.id,kind,slot,featureType==="FILLET");
   const selections=featureType==="FILLET"?[kept,lost]:featureType==="DRAFT"?[kept]:featureType==="CHAMFER"?[lost,await pick(stem.id,kind,slot,false,lost.selection.anchor.outputSlot)]:[lost];
   let neutralPlane,neutralSource:typeof stem|undefined;
   if(featureType==="DRAFT"){
    await apply({type:"CREATE_BODY"});neutralSource=await pad(-5,-5,10,10,20);
    neutralPlane=await pick(neutralSource.id,"FACE","END_CAP/",false,undefined,neutralSource.bodyId);
    await apply({type:"SET_ACTIVE_BODY",bodyId:base.bodyId});
   }
   await apply({type:"CREATE_MODIFY_FEATURE",feature:{type:featureType,bodyId:base.bodyId,length:.5,angle:2,selections,neutralPlane}});
   const feature=v.part!.features.at(-1)!;const downstream=await pad(-2,-2,4,4,25);
   const digest=(target:string)=>{const find=(node:any):any=>node.entityId===target&&node.presentationRole!=="INPUT_REFERENCE"?node.definitionDigest:node.children?.map(find).find(Boolean);return find(v.structureTree);};
   await apply({type:"SET_FEATURE_SUPPRESSION",targetId:stem.id,expectedFeatureDigest:digest(stem.id),suppressed:true});
   if(neutralSource)await apply({type:"SET_FEATURE_SUPPRESSION",targetId:neutralSource.id,expectedFeatureDigest:digest(neutralSource.id),suppressed:true});
   if(v.part!.features.find(f=>f.id===feature.id)!.evaluationStatus!=="FAILED")throw new Error("fixture did not invalidate saved topology");
   return{id,feature,downstream:downstream.id,failedHead:v.document.versionId};
  },featureType);
  await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
  const name={FILLET:"圆角",CHAMFER:"倒角",SHELL:"抽壳",DRAFT:"拔模"}[featureType];
  const open=async()=>{await treeNavigator(page)(seed.feature.name);await page.getByRole("treeitem").filter({hasText:seed.feature.name}).first().dblclick();};
  await open();let dialog=page.getByRole("dialog",{name:`编辑 ${name}`,exact:true});
  await expect(page.locator(".cad-operation-notification")).toBeVisible();
  await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
  await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
  expect((await current(page,seed.id)).document.versionId).toBe(seed.failedHead);
  if(featureType==="FILLET"){
   await expect(dialog.locator('[data-state="RESOLVED"]')).toHaveCount(1);
   await expect(dialog.locator('[data-state="OUTSIDE_CURRENT_TIP"]')).toHaveCount(1);
  }
  if(featureType==="DRAFT")await dialog.getByRole("button",{name:"选择中性平面",exact:true}).click();
  else await dialog.getByRole("button",{name:`选择${["FILLET","CHAMFER"].includes(featureType)?"边":"面"} ${featureType==="FILLET"?2:1}`,exact:true}).click();
  await clickWorld(page,featureType==="FILLET"||featureType==="CHAMFER"?[20,0,10]:[10,-10,10]);
  if(featureType==="CHAMFER"){
   await expect(dialog.locator('[data-state="RESOLVED"]')).toHaveCount(1);
   await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
   await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
   await dialog.getByRole("button",{name:"移除边 2",exact:true}).click();
  }
  await ready(page,dialog);
  expect((await current(page,seed.id)).document.versionId).toBe(seed.failedHead);
  if(featureType==="FILLET"){
   // Cancel an actual successful repair preview, then restore the saved broken inputs.
   await dialog.getByRole("button",{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
   await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
   expect((await current(page,seed.id)).document.versionId).toBe(seed.failedHead);
   await open();dialog=page.getByRole("dialog",{name:`编辑 ${name}`,exact:true});
   await expect(dialog.locator('[data-state="OUTSIDE_CURRENT_TIP"]')).toHaveCount(1);
   await dialog.getByRole("button",{name:"选择边 2",exact:true}).click();
   await clickWorld(page,[20,0,10]);await ready(page,dialog);
  }
  await page.screenshot({path:testInfo.outputPath(`repaired-${featureType}.png`)});
  await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
  const repaired=await current(page,seed.id),feature=repaired.part.features.find((f:any)=>f.id===seed.feature.id);
  expect(feature).toMatchObject({id:seed.feature.id,name:seed.feature.name,order:seed.feature.order,bodyId:seed.feature.bodyId});
  expect(feature.evaluationStatus).not.toBe("FAILED");expect(repaired.part.features.find((f:any)=>f.id===seed.downstream).evaluationStatus).not.toBe("BLOCKED");
  if(featureType==="FILLET")expect(feature.selections[0]).toEqual(seed.feature.selections[0]);
  await page.reload();await expect(page.locator("canvas")).toBeVisible();expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.feature.id)).toEqual(feature);
  expect(errors).toEqual([]);
 });
}

for(const generator of ["LINEAR_EXTRUDE","REVOLVE"] as const){
 test(`explicit profile regions ${generator}: viewport toggles, frozen sets and repair`,async({page},testInfo)=>{
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
  const seed=await page.evaluate(async()=>{
   // @ts-ignore production Vite module
   const {restApi:api}=await import("/src/api.ts");
   let v=await api.createDocument("PART","Explicit region viewport acceptance");const id=v.document.id;
   v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
   const circle=(id:string,x:number,r:number)=>({type:"ADD_ENTITY",entity:{id,kind:"CIRCLE",role:"PROFILE",center:{x,y:15},radius:r}});
   v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[circle("outer",-15,5),circle("hole",-15,2),circle("other",15,4),{type:"ADD_ENTITY",entity:{id:"axis",kind:"LINE",role:"CONSTRUCTION",start:{x:-30,y:0},end:{x:30,y:0}}}]});
   return {id,sketchId,version:v.document.versionId};
  });
  await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
  const tool=generator==="REVOLVE"?"旋转":"拉伸";
  await openCommand(page,tool);let dialog=page.getByRole("dialog",{name:`创建 ${tool}`,exact:true});
  await expect(dialog.getByRole("radio",{name:/选定区域/})).toBeChecked();
  const count=(n:number)=>dialog.locator(".feature-pick-field").filter({hasText:"轮廓"}).getByText(`${n} 项`,{exact:true});
  await clickWorld(page,[-11.5,15,0]);await expect(count(1)).toBeVisible();
  if(generator==="LINEAR_EXTRUDE"){
   const bulk=async (name:string)=>{
    await dialog.getByRole("button",{name:"批量选择轮廓区域"}).click();
    await page.getByRole("menuitem",{name,exact:true}).click();
   };
   await bulk("全选材料区域（保留内孔）");await expect(count(2)).toBeVisible();
   await expect(dialog.getByText(/已选 1 个内区/)).toHaveCount(0);
   await bulk("反选区域");await expect(count(1)).toBeVisible();
   await expect(dialog.getByText(/已选 1 个内区/)).toBeVisible();
   await bulk("全选区域（包括内孔）");await expect(count(3)).toBeVisible();
   await bulk("清空区域");await expect(count(3)).toHaveCount(0);
   await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
   await clickWorld(page,[-11.5,15,0]);await expect(count(1)).toBeVisible();
  }
  // Only a deliberate pick includes the disk inside the ring. Toggle it
  // back off and verify that the resulting solid still has the hole.
  await clickWorld(page,[-15,15,0]);await expect(count(2)).toBeVisible();
  await clickWorld(page,[-15,15,0]);await expect(count(1)).toBeVisible();
  await clickWorld(page,[15,15,0]);await expect(count(2)).toBeVisible();
  await clickWorld(page,[15,15,0]);await expect(count(1)).toBeVisible();
  if(generator==="REVOLVE"){
   const pickAxis=dialog.getByRole("button",{name:"选择旋转轴",exact:true});if(await pickAxis.getAttribute("aria-pressed")!=="true")await pickAxis.click();await clickWorld(page,[8,0,0]);
   await expect(dialog.locator(".feature-pick-field").filter({hasText:"旋转轴"}).getByText("已选择 1 条轴线",{exact:true})).toBeVisible();
  }else await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill("5");
  await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
  await page.screenshot({path:testInfo.outputPath("selected-region.png")});
  await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
  const created=await current(page,seed.id),feature=created.part.features.at(-1),selection=feature.profileSelection;
  expect(selection.mode).toBe("REGIONS");expect(selection.regionIds).toHaveLength(1);
  const volume=async (v:any,body:string)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===body).geometryKey]));
  const factor=generator==="REVOLVE"?30*Math.PI:5;
  expect((await volume(created,feature.bodyId))).toBeCloseTo(21*Math.PI*factor,5);
  const expanded=await page.evaluate(async({seed,generator,firstRegion})=>{
   // @ts-ignore production Vite module
   const {restApi:api}=await import("/src/api.ts");
   let v=await api.getDocument(seed.id);
   const other=v.sketchAnalyses![seed.sketchId].regionViews!.find(r=>!r.interior&&r.id!==firstRegion)!.id;
   v=await api.command(seed.id,{type:"CREATE_SOLID_FEATURE",sketchId:seed.sketchId,generator,operation:"NEW_BODY",length:5,angle:360,axisEntityId:`SKETCH_LINE:${seed.sketchId}:axis`,profileSelection:{mode:"REGIONS",regionIds:[other]}});
   const second=v.part!.features.at(-1)!;
   v=await api.command(seed.id,{type:"EDIT_SKETCH",sketchId:seed.sketchId,operations:[{type:"ADD_ENTITY",entity:{id:"third",kind:"CIRCLE",role:"PROFILE",center:{x:40,y:15},radius:3}}]});
   return {v,second};
  },{seed,generator,firstRegion:selection.regionIds[0]});
  expect(expanded.v.part.features.find((f:any)=>f.id===feature.id).profileSelection).toEqual(selection);
  expect((await volume(expanded.v,feature.bodyId))).toBeCloseTo((await volume(created,feature.bodyId)),5);
  expect((await volume(expanded.v,expanded.second.bodyId!))).toBeCloseTo(16*Math.PI*factor,5);
  await page.reload();await expect(page.locator("canvas")).toBeVisible();
  const editFeature=async()=>{
   await openCommand(page,"适合窗口");
   const canvas=await page.locator("canvas").boundingBox();await page.mouse.move(canvas!.x+canvas!.width/2,canvas!.y+canvas!.height/2);await page.mouse.wheel(0,700);
   await expectViewport(viewportProbe(page,"navigation-camera")).toHaveAttribute("data-transition-active","false");
   await treeNavigator(page)(feature.name);
   await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
   dialog=page.getByRole("dialog",{name:`编辑 ${tool}`,exact:true});await expect(dialog).toBeVisible();
  };
  await editFeature();await expect(count(1)).toBeVisible();await ready(page,dialog);
  await count(1).click();await clickWorld(page,[15,15,0]);await expect(count(2)).toBeVisible();await ready(page,dialog);
  await dialog.getByRole("button",{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
  expect((await current(page,seed.id)).document.versionId).toBe(expanded.v.document.versionId);
  await page.evaluate(async seed=>{
   // @ts-ignore production Vite module
   const {restApi:api}=await import("/src/api.ts");
   await api.command(seed.id,{type:"EDIT_SKETCH",sketchId:seed.sketchId,operations:[{type:"DELETE_ENTITIES",entityIds:["outer","hole"]}]});
  },seed);
  await page.reload();await expect(page.locator("canvas")).toBeVisible();await editFeature();
  await expect(page.locator(".cad-operation-notification")).toBeVisible();await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
  await expect(dialog.getByRole("button",{name:"批量选择轮廓区域"})).toBeDisabled();
  await dialog.getByRole("button",{name:"选择区域 1",exact:true}).click();await clickWorld(page,[40,15,0]);
  await expect(dialog.getByRole("button",{name:"批量选择轮廓区域"})).toBeEnabled();
  await expect(page.locator(".cad-operation-notification")).toHaveCount(0);await ready(page,dialog);
  await page.screenshot({path:testInfo.outputPath("repaired-region.png")});
  await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
  const repaired=await current(page,seed.id),result=repaired.part.features.find((f:any)=>f.id===feature.id);
  expect(result.id).toBe(feature.id);expect(result.bodyId).toBe(feature.bodyId);expect(result.name).toBe(feature.name);expect(result.order).toBe(feature.order);
  expect(result.evaluationStatus).toBeFalsy();expect((await volume(repaired,feature.bodyId))).toBeCloseTo(9*Math.PI*factor,5);
  if(generator==="LINEAR_EXTRUDE"){
   await page.evaluate(async({id,bodyId})=>{
    // @ts-ignore production Vite module
    const {restApi:api}=await import("/src/api.ts");await api.command(id,{type:"SET_ACTIVE_BODY",bodyId});
   },{id:seed.id,bodyId:feature.bodyId});
   await page.reload();await expect(page.locator("canvas")).toBeVisible();await openCommand(page,"适合窗口");
   const canvas=await page.locator("canvas").boundingBox();await page.mouse.move(canvas!.x+canvas!.width/2,canvas!.y+canvas!.height/2);await page.mouse.wheel(0,700);
   await openCommand(page,"切除");const cut=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
   await expect(cut.getByRole("radio",{name:/选定区域/})).toBeChecked();
   await expectViewport(viewportProbe(page,"navigation-camera")).toHaveAttribute("data-transition-active","false");
   await clickWorld(page,[40,15,0]);await expect(cut.locator(".feature-pick-field").filter({hasText:"轮廓"}).getByText("1 项",{exact:true})).toBeVisible();
   await cut.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill("2");
   const reversed=cut.getByRole("switch",{name:"反向",exact:true});if(await reversed.isChecked())await reversed.click();
   await ready(page,cut);await cut.getByRole("button",{name:confirmCommandName}).click();await expect(cut).toHaveCount(0);
   const cutView=await current(page,seed.id);expect(cutView.part.features.at(-1).profileSelection).toEqual(result.profileSelection);
   expect(cutView.part.features.at(-1).operation).toBe("REMOVE");expect((await volume(cutView,feature.bodyId))).toBeCloseTo(27*Math.PI,5);
  }
  await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
 });
}

test("sketch support changes and repairs a lost face through upstream viewport picks",async({page},testInfo)=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Sketch support viewport acceptance");const id=v.document.id;
  const pad=async(x:number,y:number,w:number,h:number,length:number)=>{v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x,y},second:{x:x+w,y:y+h}}]});v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length});return v.part!.features.at(-1)!};
  const base=await pad(-20,-20,40,40,10),tip=await pad(-5,-5,10,10,20);
  const body=v.part!.bodies.find(b=>b.id===base.bodyId)!,a=v.artifacts![body.geometryKey!]!;let face:number|undefined;
  for(let local=1;local<=Number(a.topology!.faces);local++){const p=await api.getTopologyProperties(id,body.geometryKey!,"FACE",local,v.document.versionId);if(p.persistentSelection?.anchor.featureId===base.id&&p.persistentSelection.anchor.outputSlot.startsWith("END_CAP/")){face=local;break}}
  if(!face)throw new Error("fixture plane missing");
  v=await api.command(id,{type:"CREATE_SKETCH",targetKind:"FACE",geometryKey:body.geometryKey,topologyId:face,versionId:v.document.versionId});const sketch=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch.id,operations:[{type:"ADD_RECTANGLE",first:{x:-15,y:-15},second:{x:-10,y:-10}}]});
  const regionIds=v.sketchAnalyses![sketch.id].regionIds!;
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:sketch.id,generator:"LINEAR_EXTRUDE",operation:"ADD",length:3,profileSelection:{mode:"REGIONS",regionIds}});const child=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,30],normal:[0,-1,0],uDirection:[1,0,0]});const datum=v.part!.datumPlanes.at(-1)!;
  return {id,base,tip,sketch:v.part!.features.find(f=>f.id===sketch.id)!,child,datum,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 const open=async()=>{
  await treeNavigator(page)(seed.sketch.name!);
  const node=page.getByRole("treeitem").filter({hasText:seed.sketch.name!}).last();await node.click({button:"right"});
  await page.getByRole("menuitem",{name:"对象",exact:true}).hover();
  await page.getByRole("menuitem",{name:"更换草图支撑…",exact:true}).click({timeout:10_000});
  await expect(page.getByRole("dialog",{name:"更换草图支撑",exact:true})).toBeVisible();
 };
 await open();let dialog=page.getByRole("dialog",{name:"更换草图支撑",exact:true});
 // Pick a custom datum through the ordinary tree, then cancel a real preview.
 await treeNavigator(page)(seed.datum.name);
 await page.locator(`[role=treeitem][data-tree-key$="/plane:${seed.datum.id}"]`).click();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeEnabled();
 await worldScreen(page,[0,0,30]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.datumPreview?.plane?.normal)).toEqual([0,-1,0]);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole('combobox',{name:'草图定位'}).click();
 await page.locator('.ant-select-item-option').filter({hasText:'指定局部坐标系'}).last().click();
 await dialog.getByLabel('局部 x',{exact:true}).fill('3');
 await dialog.getByLabel('局部 rotation',{exact:true}).fill('90');
 await dialog.getByLabel('局部 rotation',{exact:true}).blur();
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.datumPreview?.plane?.origin)).toEqual([3,0,30]);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.datumPreview?.plane?.uDirection?.[2])).toBeCloseTo(1,6);
 await page.screenshot({path:testInfo.outputPath("support-datum-preview.png")});
 await dialog.getByRole("button",{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 // Invalidate the saved support by a legal upstream change, keeping the stem valid.
 const failed=await page.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");const v=await api.getDocument(seed.id);
  const find=(n:any):any=>n.entityId===seed.base.id&&n.definitionDigest?n:n.children?.map(find).find(Boolean);
  return api.command(seed.id,{type:"SET_FEATURE_SUPPRESSION",targetId:seed.base.id,expectedFeatureDigest:find(v.structureTree).definitionDigest,suppressed:true});
 },seed);
 expect(failed.part!.features.find((f:any)=>f.id===seed.sketch.id).sketch.support.status).toBe("FAILED_SUPPORT");
 expect(failed.part!.features.find((f:any)=>f.id===seed.child.id).evaluationStatus).toBe("BLOCKED");
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await worldScreen(page,[0,0,0]);await openCommand(page,'零件依赖');const dependencies=page.getByRole('dialog',{name:/零件依赖 ·/});await dependencies.getByRole('combobox',{name:'依赖分析对象',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText(seed.sketch.name!,{exact:true}).click();await dependencies.getByRole('button',{name:'健康历史对照',exact:true}).click();const history=page.getByRole('dialog',{name:`历史对照 · ${seed.sketch.name}`,exact:true});await expect(history.getByRole('switch',{name:'显示历史几何',exact:true})).toBeEnabled();await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.repairComparisonGroup)).toBe(true);expect((await current(page,seed.id)).document.versionId).toBe(failed.document.versionId);await page.screenshot({path:testInfo.outputPath('healthy-sketch-support-comparison.png')});await history.getByRole('button',{name:'使用当前输入修复',exact:true}).click();dialog=page.getByRole("dialog",{name:"更换草图支撑",exact:true});
 await expect(dialog.getByText("原草图支撑已失效",{exact:true})).toBeVisible();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 // This hit must be the reconstructed prefix, even though the Body's final result is failed.
 await expect(async()=>{await clickWorld(page,[0,0,20]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"新支撑"}).getByText("已选上游实体平面",{exact:true})).toBeVisible({timeout:1000})}).toPass({timeout:20_000});
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeEnabled();expect((await current(page,seed.id)).document.versionId).toBe(failed.document.versionId);
 await page.screenshot({path:testInfo.outputPath("support-face-repair.png")});
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const repaired=await current(page,seed.id),sketch=repaired.part.features.find((f:any)=>f.id===seed.sketch.id),child=repaired.part.features.find((f:any)=>f.id===seed.child.id);
 expect(sketch).toMatchObject({id:seed.sketch.id,name:seed.sketch.name,bodyId:seed.sketch.bodyId,order:seed.sketch.order});
 expect(sketch.sketch.entities).toEqual(seed.sketch.sketch!.entities);expect(sketch.sketch.constraints).toEqual(seed.sketch.sketch!.constraints);
 expect(sketch.sketch.support).toMatchObject({type:"PLANAR_FACE",sourceVersionId:failed.document.versionId,sourceFeatureId:seed.tip.id,status:"CONNECTED"});
 expect(child.profileSelection).toEqual(seed.child.profileSelection);expect(child.evaluationStatus).toBeFalsy();
 const head=repaired.document.versionId;
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.sketch.id).sketch.support.status).toBe("FAILED_SUPPORT")).toPass();
 await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.sketch.id).sketch.support.status).toBe("CONNECTED")).toPass();
 expect((await current(page,seed.id)).document.versionId).not.toBe(head);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("sketch support without upstream solids offers datum planes without an unavailable warning",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Sketch support empty upstream regression");
  v=await api.command(v.document.id,{type:"CREATE_SKETCH",plane:"XY"});
  const sketch=v.part!.features[0];
  const input=await api.getFeatureInput(v.document.id,{versionId:v.document.versionId,featureId:sketch.id,bodyId:sketch.bodyId});
  if(input.artifact?.geometryKey||input.artifacts?.length)throw new Error("fixture unexpectedly has upstream geometry");
  return {id:v.document.id,version:v.document.versionId,name:sketch.name!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await treeNavigator(page)(seed.name);
 const response=page.waitForResponse(r=>r.url().includes(`/api/documents/${seed.id}/feature-input`)&&r.request().method()==="POST");
 await page.getByRole("treeitem").filter({hasText:seed.name}).last().click({button:"right"});
 await page.getByRole("menuitem",{name:"对象",exact:true}).hover();
 await page.getByRole("menuitem",{name:"更换草图支撑…",exact:true}).click();
 expect((await response).ok()).toBeTruthy();
 const dialog=page.getByRole("dialog",{name:"更换草图支撑",exact:true});await expect(dialog).toBeVisible();
 await expect(page.locator(".cad-operation-notification")).toHaveCount(0);
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await treeNavigator(page)("XZ Plane");
 await page.getByRole("treeitem").filter({hasText:"XZ Plane"}).last().click();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeEnabled();
 await expect(page.locator(".cad-operation-notification")).toHaveCount(0);
 await dialog.getByRole("button",{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 expect(errors).toEqual([]);
});

test("closed sketch after boundary replacement offers explicit region repair and restores the original extrusion",async({page},testInfo)=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Reclosed profile repair acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-20,y:-20},second:{x:20,y:20}}]});
  const before=v.part!.features[0].sketch!,edge=before.entities[0],regionIds=v.sketchAnalyses![sketchId].regionIds!;
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length:5,profileSelection:{mode:"REGIONS",regionIds}});const feature=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"DELETE_ENTITIES",entityIds:[edge.id]}]});
  if(v.sketchAnalyses![sketchId].status!=="OPEN"||v.part!.features.at(-1)!.evaluationStatus!=="FAILED")throw new Error("fixture did not fail after deletion");
  const replacement={...edge,id:"reclosed-edge",startPointId:undefined,endPointId:undefined};
  const operations:any[]=[{type:"ADD_ENTITY",entity:replacement}];
  for(const old of before.constraints){if(old.kind!=="COINCIDENT"||!old.references.some(r=>r.entityId===edge.id))continue;
   operations.push({type:"ADD_CONSTRAINT",constraint:{...old,id:`reclose-coincident-${operations.length}`,references:old.references.map(r=>r.entityId===edge.id?{...r,entityId:replacement.id,pointId:undefined}:r)}});
  }
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations});
  if(v.sketchAnalyses![sketchId].status!=="CLOSED"||!v.part!.features.at(-1)!.diagnostic?.includes("PROFILE_REGION_MISSING"))throw new Error("fixture did not separate closed geometry from saved region identity");
  return {id,sketchId,sketchName:v.part!.features[0].name!,feature,head:v.document.versionId,regionIds:v.sketchAnalyses![sketchId].regionIds};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await expect(page.locator(`[role=treeitem][data-tree-key$="body:${seed.feature.bodyId}"]`).getByLabel("状态 计算失败")).toBeVisible();
 await expect(page.getByRole("button",{name:"修复轮廓区域",exact:true})).toBeVisible();
 await expect(page.locator(".cad-operation-notification")).toHaveCount(0);
 await treeNavigator(page)(seed.feature.name);
 await expect(page.getByLabel("状态 轮廓已变化，请重选区域")).toBeVisible();
 // Enter the actual sketch editor, then follow the repair action back into the
 // existing Feature editor; leaving sketch mode must not write a Revision.
 await treeNavigator(page)(seed.sketchName);
 await page.getByRole("treeitem").filter({hasText:seed.sketchName}).first().dblclick();
 await page.getByRole("button",{name:"结束草图并修复区域",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});await expect(dialog).toBeVisible();
 await expect(page.locator(".cad-operation-notification")).toBeVisible();
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await dialog.getByRole("button",{name:"选择区域 1",exact:true}).click();await clickWorld(page,[0,0,0]);
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.screenshot({path:testInfo.outputPath("reclosed-region-repair.png")});
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const repaired=await current(page,seed.id),feature=repaired.part.features.find((f:any)=>f.id===seed.feature.id);
 expect(feature).toMatchObject({id:seed.feature.id,bodyId:seed.feature.bodyId,name:seed.feature.name,order:seed.feature.order});
 expect(feature.evaluationStatus).toBeFalsy();expect(feature.profileSelection.regionIds).toEqual(seed.regionIds);
 expect((await measuredArtifactVolume(page,repaired.artifacts[repaired.part.bodies.find((b:any)=>b.id===feature.bodyId).geometryKey]))).toBeCloseTo(8000,5);
 await expect(page.getByRole("button",{name:"修复轮廓区域",exact:true})).toHaveCount(0);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("to-plane extent picks datum and upstream face, cancels and repairs a lost target",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","To-plane viewport acceptance");const id=v.document.id;
  const rectangle=async(x:number,y:number,w:number,h:number)=>{
   v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const s=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:"EDIT_SKETCH",sketchId:s,operations:[{type:"ADD_RECTANGLE",first:{x,y},second:{x:x+w,y:y+h}}]});return s;
  };
  let s=await rectangle(-20,-10,15,20);v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:s,generator:"LINEAR_EXTRUDE",operation:"ADD",length:10});const base=v.part!.features.at(-1)!;
  s=await rectangle(-15,-5,5,10);v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:s,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const tip=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"终止目标",origin:[0,0,10],normal:[-.2,0,1],uDirection:[1,0,.2]});const datum=v.part!.datumPlanes.at(-1)!;
  v=await api.command(id,{type:"CREATE_BODY"});const body=v.part!.activeBodyId;
  const sketch=await rectangle(5,-5,10,10);
  return {id,base,tip,datum,body,sketch,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.solidBindings.size)).toBeGreaterThan(0);await page.getByRole("button",{name:"顶视图",exact:true}).click();await worldScreen(page,[0,0,0]);
 const revealTree=treeNavigator(page);
 const datumPick=async()=>{await revealTree(seed.datum.name,`plane:${seed.datum.id}`);await page.locator(`[role=treeitem][data-tree-key$="plane:${seed.datum.id}"]`).click();};
 const create=async()=>{
  await revealTree("");await openCommand(page,"拉伸");const dialog=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
  await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.featureSelection?.role)).toBe("profile-region");await revealTree("Sketch",`sketch:${seed.sketch}`);await page.locator(`[role=treeitem][data-tree-key$="sketch:${seed.sketch}"]`).click();await expect(dialog.locator(".feature-pick-field").filter({hasText:"轮廓"}).getByText("1 项",{exact:true})).toBeVisible();
  await chooseExtent(dialog,'平面');await expect(dialog.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveCount(0);return dialog;
 };
 let dialog=await create();await datumPick();await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await page.screenshot({path:testInfo.outputPath("to-plane-inclined-datum.png")});
 await dialog.getByRole("button",{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 dialog=await create();
 await expect(async()=>{await clickWorld(page,[-18,0,10]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"终止平面"}).getByText("已选择上游实体平面",{exact:true})).toBeVisible({timeout:1000})}).toPass({timeout:20_000});
 await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const created=await current(page,seed.id),feature=created.part.features.at(-1);
 expect(feature.extent).toBe("TO_PLANE");expect(feature.terminationPlane.sourceFeatureId).toBe(seed.tip.id);expect(feature.terminationPlane.selection.anchor.featureId).toBe(seed.base.id);
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]));
 expect((await volume(created))).toBeCloseTo(1000,5);
 const failed=await page.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");const v=await api.getDocument(seed.id);
  const find=(n:any):any=>n.entityId===seed.base.id&&n.definitionDigest?n:n.children?.map(find).find(Boolean);
  return api.command(seed.id,{type:"SET_FEATURE_SUPPRESSION",targetId:seed.base.id,expectedFeatureDigest:find(v.structureTree).definitionDigest,suppressed:true});
 },seed);
 expect(failed.part!.features.find((f:any)=>f.id===feature.id).evaluationStatus).toBe("FAILED");
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await page.getByRole("button",{name:"修复终止平面",exact:true}).click();
 dialog=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});await expect(dialog.locator(".feature-pick-field").filter({hasText:"终止平面"}).getByText("原对象已不在上游结果中",{exact:true})).toBeVisible();await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await dialog.getByRole("button",{name:"选择终止平面",exact:true}).click();
 await expect(async()=>{await clickWorld(page,[-12,0,20]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"终止平面"}).getByText("已选择上游实体平面",{exact:true})).toBeVisible({timeout:1000})}).toPass({timeout:20_000});
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(failed.document.versionId);
 await page.screenshot({path:testInfo.outputPath("to-plane-face-repair.png")});
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const repaired=await current(page,seed.id),result=repaired.part.features.find((f:any)=>f.id===feature.id);
 expect(result).toMatchObject({id:feature.id,name:feature.name,bodyId:feature.bodyId,order:feature.order,profileSelection:feature.profileSelection});
 expect(result.terminationPlane.sourceVersionId).toBe(failed.document.versionId);expect(result.terminationPlane.sourceFeatureId).toBe(seed.tip.id);expect(result.evaluationStatus).toBeFalsy();expect((await volume(repaired))).toBeCloseTo(2000,5);
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===feature.id).evaluationStatus).toBe("FAILED")).toPass();
 await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await volume(await current(page,seed.id)))).toBeCloseTo(2000,5)).toPass();
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await revealTree(feature.name);await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
 dialog=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});await ready(page,dialog);
 await dialog.getByRole("button",{name:"选择终止平面",exact:true}).click();await datumPick();await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const inclined=await current(page,seed.id);expect((await volume(inclined))).toBeCloseTo(1200,5);expect(inclined.part.features.find((f:any)=>f.id===feature.id).terminationPlaneId).toBe(seed.datum.id);
 expect(errors).toEqual([]);
});

test("to-plane cut selects a hole region and reverse datum termination",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","To-plane cut acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const base=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:base,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:base,generator:"LINEAR_EXTRUDE",operation:"ADD",length:30});const body=v.part!.activeBodyId;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"切除起始面",origin:[0,0,30],normal:[0,0,1],uDirection:[1,0,0]});const start=v.part!.datumPlanes.at(-1)!;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"切除终止面",origin:[0,0,20],normal:[-.25,0,1],uDirection:[1,0,.25]});const end=v.part!.datumPlanes.at(-1)!;
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:start.id});const sketch=v.part!.features.at(-1)!.id;
  const circle=(id:string,r:number)=>({type:"ADD_ENTITY",entity:{id,kind:"CIRCLE",role:"PROFILE",center:{x:0,y:0},radius:r}});
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[circle("outer",4),circle("hole",2)]});return {id,body,end,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.solidBindings.size)).toBeGreaterThan(0);await page.getByRole("button",{name:"顶视图",exact:true}).click();await worldScreen(page,[0,0,0]);await openCommand(page,"切除");
 const dialog=page.getByRole("dialog",{name:"创建 拉伸",exact:true});await expect(dialog.getByRole("radio",{name:/选定区域/})).toBeChecked();
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.profileRegionBindings.length)).toBeGreaterThan(0);
 await clickWorld(page,[3,0,30]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"轮廓"}).getByText("1 项",{exact:true})).toBeVisible();
 await chooseExtent(dialog,'平面');await treeNavigator(page)(seed.end.name,`plane:${seed.end.id}`);await page.locator(`[role=treeitem][data-tree-key$="plane:${seed.end.id}"]`).click();
 const reversed=dialog.getByRole("switch",{name:"反向",exact:true});if(!await reversed.isChecked())await reversed.click();
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("to-plane-reverse-cut-hole.png")});
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),feature=v.part.features.at(-1);expect(feature).toMatchObject({extent:"TO_PLANE",operation:"REMOVE",reversed:true,terminationPlaneId:seed.end.id});
 expect((await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]))).toBeCloseTo(12000-120*Math.PI,5);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("Hole picks one explicit point, edits, repairs and keeps mouth chamfer editable",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Independent Hole acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const base=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:base,operations:[{type:"ADD_RECTANGLE",first:{x:-20,y:-15},second:{x:20,y:15}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:base,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const body=v.part!.activeBodyId;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"孔定位面",origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});const plane=v.part!.datumPlanes.at(-1)!.id;
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:plane});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[{type:"ADD_ENTITY",entity:{id:"p",kind:"POINT",role:"CONSTRUCTION",point:{x:-5,y:0}}},{type:"ADD_ENTITY",entity:{id:"q",kind:"POINT",role:"CONSTRUCTION",point:{x:5,y:0}}}]});
  return {id,body,sketch,plane,version:v.document.versionId,featureCount:v.part!.features.length};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.solidBindings.size)).toBeGreaterThan(0);await page.getByRole("button",{name:"顶视图",exact:true}).click();await worldScreen(page,[0,0,0]);
 const revealTree=treeNavigator(page);
 const open=async()=>{await openCommand(page,"孔");const dialog=page.getByRole("dialog",{name:"创建 孔",exact:true});await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();return dialog;};
 let dialog=await open();await pickHolePoint(page,dialog,[-5,0,20]);await expect(dialog.locator(".feature-pick-field").filter({hasText:"定位点"}).getByText(/已选择定位点/)).toBeVisible();
 await dialog.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("6");await dialog.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill("8");await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("hole-blind-preview.png")});
 await dialog.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 dialog=await open();await pickHolePoint(page,dialog,[-5,0,20]);await dialog.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("6");await dialog.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill("8");await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const created=await current(page,seed.id),hole=created.part.features.at(-1);
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]));
 expect(created.part.features).toHaveLength(seed.featureCount+1);expect(hole).toMatchObject({type:"HOLE",operation:"REMOVE",diameter:6,depth:8,holePoint:{sketchId:seed.sketch,reference:{target:"ENTITY",entityId:"p",subElement:"POINT"}}});expect(hole.profile).toBeUndefined();expect((await volume(created))).toBeCloseTo(24000-72*Math.PI,5);
 const edit=async()=>{await revealTree(hole.name);await page.getByRole("treeitem").filter({hasText:hole.name}).first().dblclick();const d=page.getByRole("dialog",{name:"编辑 孔",exact:true});await expect(d).toBeVisible();return d;};
 dialog=await edit();await ready(page,dialog);await dialog.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("8");await dialog.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill("5");await ready(page,dialog);
 await dialog.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(created.document.versionId);
 dialog=await edit();await ready(page,dialog);await pickHolePoint(page,dialog,[5,0,20]);await ready(page,dialog);
 await dialog.getByText("单向贯穿",{exact:true}).click();await expect(dialog.getByLabel(quantityLabel('深度','mm'),{exact:true})).toHaveCount(0);await ready(page,dialog);
 const reversed=dialog.getByRole("switch",{name:"反向",exact:true});await reversed.click();await expect(page.locator(".cad-operation-notification")).toContainText(/孔的所选方向没有可切除的目标材料/);await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(created.document.versionId);await reversed.click();await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const through=await current(page,seed.id);expect((await volume(through))).toBeCloseTo(24000-180*Math.PI,5);expect(through.part.features.find((f:any)=>f.id===hole.id)).toMatchObject({extent:"THROUGH_ALL",holePoint:{reference:{entityId:"q"}}});expect(through.part.parameters.filter((p:any)=>p.ownerFeatureId===hole.id).map((p:any)=>p.propertySlot)).toEqual(["diameter"]);
 const failed=await page.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");return api.command(seed.id,{type:"EDIT_SKETCH",sketchId:seed.sketch,operations:[{type:"DELETE_ENTITIES",entityIds:["q"]}]});
 },seed);
 expect(failed.part!.features.find((f:any)=>f.id===hole.id).diagnostic).toContain("HOLE_POINT_MISSING");
 let releasePointInput!:()=>void,inputArrived!:()=>void;
 const heldPointInput=new Promise<void>(resolve=>{releasePointInput=resolve}),pointInputArrived=new Promise<void>(resolve=>{inputArrived=resolve});
 await page.route('**/feature-input',async route=>{const response=await route.fetch();inputArrived();await heldPointInput;await route.fulfill({response})});
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await page.getByRole("button",{name:"修复孔位",exact:true}).click();dialog=page.getByRole("dialog",{name:"编辑 孔",exact:true});await expect(dialog.getByText("孔位需要修复",{exact:true})).toBeVisible();await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await pointInputArrived;await pickHolePoint(page,dialog,[-5,0,20]);releasePointInput();await ready(page,dialog);await page.unroute("**/feature-input");await page.screenshot({path:testInfo.outputPath("hole-point-repair.png")});
 await dialog.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(failed.document.versionId);
 await page.getByRole("button",{name:"修复孔位",exact:true}).click();dialog=page.getByRole("dialog",{name:"编辑 孔",exact:true});await pickHolePoint(page,dialog,[-5,0,20]);await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const repaired=await current(page,seed.id),restored=repaired.part.features.find((f:any)=>f.id===hole.id);expect(restored).toMatchObject({id:hole.id,name:hole.name,bodyId:hole.bodyId,order:hole.order,holePoint:{reference:{entityId:"p"}}});expect(restored.evaluationStatus).toBeFalsy();
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===hole.id).evaluationStatus).toBe("FAILED")).toPass();await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await volume(await current(page,seed.id)))).toBeCloseTo(24000-180*Math.PI,5)).toPass();
 await revealTree("");await openCommand(page,"倒角");const chamfer=page.getByRole("dialog",{name:"创建 倒角",exact:true});await clickWorld(page,[-5+3*Math.SQRT1_2,3*Math.SQRT1_2,20]);await expect(chamfer.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await chamfer.getByRole("combobox").fill("0.5");await ready(page,chamfer);await chamfer.getByRole("button",{name:confirmCommandName}).click();await expect(chamfer).toHaveCount(0);
 const finished=await current(page,seed.id),child=finished.part.features.at(-1);expect(child.type).toBe("CHAMFER");expect(child.selections[0].selection.anchor.featureId).toBe(hole.id);
 dialog=await edit();await ready(page,dialog);await dialog.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("7");await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===child.id).evaluationStatus).toBeFalsy();await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

test("Hole support reassignment and both through directions protect the opposite half",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Directional Hole support acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const base=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:base,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:base,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const body=v.part!.activeBodyId;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketch=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch.id,operations:[{type:"ADD_ENTITY",entity:{id:"center",kind:"POINT",role:"CONSTRUCTION",point:{x:0,y:0}}}]});
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"孔中间面",origin:[0,0,10],normal:[0,0,1],uDirection:[1,0,0]});
  return {id,body,sketch,plane:v.part!.datumPlanes.at(-1)!,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();await page.getByRole("button",{name:"顶视图",exact:true}).click();const box=await page.locator("canvas").boundingBox();await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.wheel(0,700);
 await openCommand(page,"孔");let dialog=page.getByRole("dialog",{name:"创建 孔",exact:true});await pickHolePoint(page,dialog,[0,0,0]);await dialog.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("4");await dialog.getByText("单向贯穿",{exact:true}).click();await dialog.getByRole("switch",{name:"反向",exact:true}).click();await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const created=await current(page,seed.id),hole=created.part.features.at(-1);
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]));expect((await volume(created))).toBeCloseTo(8000-80*Math.PI,5);
 const revealTree=treeNavigator(page);await revealTree(seed.sketch.name!);await page.getByRole("treeitem",{name:new RegExp(`^(?:折叠|展开) ${seed.sketch.name}$`)}).click({button:"right"});await page.getByRole("menuitem",{name:"对象",exact:true}).hover();await page.getByRole("menuitem",{name:"更换草图支撑…",exact:true}).click();
 const support=page.getByRole("dialog",{name:"更换草图支撑",exact:true});await expect(support).toBeVisible();await revealTree(seed.plane.name);await page.getByRole("treeitem").filter({hasText:seed.plane.name}).last().click();await expect(support.getByRole("button",{name:confirmCommandName})).toBeEnabled();expect((await current(page,seed.id)).document.versionId).toBe(created.document.versionId);
 await support.getByRole("button",{name:confirmCommandName}).click();await expect(support).toHaveCount(0);const moved=await current(page,seed.id);expect((await volume(moved))).toBeCloseTo(8000-40*Math.PI,5);expect(moved.part.features.find((f:any)=>f.id===hole.id).holePoint).toEqual(hole.holePoint);
 await revealTree(hole.name);await page.getByRole("treeitem").filter({hasText:hole.name}).first().dblclick();dialog=page.getByRole("dialog",{name:"编辑 孔",exact:true});await ready(page,dialog);await dialog.getByRole("switch",{name:"反向",exact:true}).click();await ready(page,dialog);await page.screenshot({path:testInfo.outputPath("hole-reversed-half-through.png")});await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const reverse=await current(page,seed.id);expect((await volume(reverse))).toBeCloseTo(8000-40*Math.PI,5);expect(reverse.part.bodies.find((b:any)=>b.id===seed.body).geometryKey).not.toBe(moved.part.bodies.find((b:any)=>b.id===seed.body).geometryKey);
 // The opposite half still accepts a full blind tool through the real API/Worker.
 const probe=await page.evaluate(async({seed,hole})=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");return api.previewCommand(seed.id,{type:"CREATE_SOLID_FEATURE",feature:{...hole,id:"",extent:"BLIND",depth:3,reversed:false}});
 },{seed,hole});expect(probe.properties!.properties.volume).toBeCloseTo(8000-52*Math.PI,5);expect((await current(page,seed.id)).document.versionId).toBe(reverse.document.versionId);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();
});

test("constrained feature move previews tree order, restores history and rejects source crossing",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Constrained feature move acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const profile=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:profile,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:profile,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const base=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const location=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:location,operations:[{type:"ADD_ENTITY",entity:{id:"center",kind:"POINT",role:"CONSTRUCTION",point:{x:0,y:0}}}]});
  const key=v.part!.bodies.find(b=>b.id===base.bodyId)!.geometryKey!,artifact=v.artifacts[key];let selection;
  for(let i=1;i<=Number(artifact.topology.edges);i++){const p=await api.getTopologyProperties(id,key,"EDGE",i,v.document.versionId);if(p.persistentSelection?.anchor.featureId===base.id&&p.persistentSelection.anchor.outputSlot.startsWith("VERTICAL_FROM_PROFILE_ENDPOINTS/")){selection=p.persistentSelection;break;}}
  if(!selection)throw Error("outer edge unavailable");
  v=await api.command(id,{type:"CREATE_MODIFY_FEATURE",feature:{type:"FILLET",bodyId:base.bodyId,length:1,selections:[{selection,sourceVersionId:v.document.versionId}]}});const fillet=v.part!.features.at(-1)!;
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",feature:{type:"HOLE",bodyId:base.bodyId,operation:"REMOVE",extent:"BLIND",diameter:4,depth:5,reversed:true,holePoint:{sketchId:location,reference:{target:"ENTITY",entityId:"center",subElement:"POINT"}}}});const hole=v.part!.features.at(-1)!;
  return {id,base,fillet,hole,version:v.document.versionId,ids:v.part!.features.map(f=>f.id),volume:Number((await api.getTopologyProperties(v.document.id,(v.artifacts[v.part!.bodies.find(b=>b.id===base.bodyId)!.geometryKey!]).geometryKey!,"BODY",0,v.document.versionId)).properties.volume)};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 const revealTree=treeNavigator(page);
 const open=async(name:string)=>{await revealTree(name);await page.getByRole("treeitem").filter({hasText:name}).first().click({button:"right"});await page.getByRole("menuitem",{name:"对象",exact:true}).hover();await page.getByRole("menuitem",{name:"调整特征顺序",exact:true}).click();const d=page.getByRole("dialog",{name:"调整特征顺序",exact:true});await expect(d).toBeVisible();return d;};
 const anchor=async(d:ReturnType<Page["getByRole"]>,name:string)=>{await d.getByRole("combobox",{name:"锚点特征"}).click();await page.locator(".ant-select-item-option-content").filter({hasText:name}).click();};
 const confirm=async(d:ReturnType<Page["getByRole"]>)=>{await ready(page,d);await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);};
 let d=await open(seed.hole.name!);await anchor(d,seed.fillet.name!);await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("feature-move-preview.png")});
 await d.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 d=await open(seed.hole.name!);await anchor(d,seed.fillet.name!);await confirm(d);
 const first=await current(page,seed.id),firstIds=first.part.features.map((f:any)=>f.id);expect(firstIds).toEqual([...seed.ids.slice(0,-2),seed.hole.id,seed.fillet.id]);
 expect((await measuredArtifactVolume(page,first.artifacts[first.part.bodies.find((b:any)=>b.id===seed.base.bodyId).geometryKey]))).toBeCloseTo(seed.volume,5);
 await revealTree("");const bodyNode=page.getByRole("treeitem").filter({hasText:"Body.1 · 工作中"});if(await bodyNode.getByRole("button",{name:"展开",exact:true}).count())await bodyNode.getByRole("button",{name:"展开",exact:true}).click();await expect(async()=>{const labels=await page.locator(".specification-tree-label").allTextContents();expect(labels).toContain(seed.hole.name!);expect(labels).toContain(seed.fillet.name!);expect(labels.indexOf(seed.hole.name!)).toBeLessThan(labels.indexOf(seed.fillet.name!));}).toPass();
 const stage=await page.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");const v=await api.getDocument(seed.id);return api.getFeatureInput(seed.id,{includeProperties:true,versionId:v.document.versionId,featureId:seed.hole.id,resultStage:true});
 },seed);expect(stage.properties!.properties.volume).toBeCloseTo(8000-20*Math.PI,5);
 d=await open(seed.hole.name!);await anchor(d,seed.fillet.name!);await d.getByText("之后",{exact:true}).click();await confirm(d);
 for(const expected of [firstIds,seed.ids]){await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.map((f:any)=>f.id)).toEqual(expected)).toPass();}
 for(const expected of [firstIds,seed.ids]){await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.map((f:any)=>f.id)).toEqual(expected)).toPass();}
 await revealTree(seed.hole.name!);await page.getByRole("treeitem").filter({hasText:seed.hole.name!}).first().dblclick();d=page.getByRole("dialog",{name:"编辑 孔",exact:true});await ready(page,d);await d.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("5");await confirm(d);
 // A real downstream mouth reference must block crossing its Hole source.
 const child=await page.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.getDocument(seed.id);const key=v.part!.bodies.find(b=>b.id===seed.base.bodyId)!.geometryKey!,a=v.artifacts[key];let selection;
  for(let i=1;i<=Number(a.topology.edges);i++){const p=await api.getTopologyProperties(seed.id,key,"EDGE",i,v.document.versionId);if(p.persistentSelection?.anchor.featureId===seed.hole.id&&p.persistentSelection.anchor.outputSlot.startsWith("START_BOUNDARY_FROM_PROFILE_EDGE/")){selection=p.persistentSelection;break;}}
  if(!selection)throw Error("mouth unavailable");v=await api.command(seed.id,{type:"CREATE_MODIFY_FEATURE",feature:{type:"CHAMFER",bodyId:seed.base.bodyId,length:.2,selections:[{selection,sourceVersionId:v.document.versionId}]}});return {feature:v.part!.features.at(-1)!,version:v.document.versionId};
 },seed);
 await page.reload();await expect(page.locator("canvas")).toBeVisible();d=await open(child.feature.name!);await anchor(d,seed.hole.name!);await expect(page.locator(".cad-operation-notification")).toContainText(child.feature.id);await expect(d.getByRole("button",{name:confirmCommandName})).toBeDisabled();await expect(page.locator("[data-feature-preview]")).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(child.version);await page.screenshot({path:testInfo.outputPath("feature-move-source-blocked.png")});await d.getByRole("button",{name:/取\s*消/}).click();
 await revealTree(seed.base.name!);await page.getByRole("treeitem").filter({hasText:seed.base.name!}).first().click({button:"right"});await expect(page.getByRole("menu").first()).toBeVisible();const objectMenu=page.getByRole("menuitem",{name:"对象",exact:true});if(await objectMenu.count())await objectMenu.hover();await expect(page.getByRole("menuitem",{name:"调整特征顺序",exact:true})).toHaveCount(0);await page.keyboard.press("Escape");
 await page.reload();await expect(page.locator("canvas")).toBeVisible();const final=await current(page,seed.id);expect(final.part.features.find((f:any)=>f.id===seed.hole.id)).toMatchObject({id:seed.hole.id,bodyId:seed.hole.bodyId,name:seed.hole.name,diameter:5});expect(final.part.features.every((f:any)=>!f.evaluationStatus)).toBeTruthy();expect(errors).toEqual([]);
});

test("fillet keeps untouched opposite edge owned by extrusion during real picking",async({page},testInfo)=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Fillet edge ancestry acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:sketch,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const base=v.part!.features.at(-1)!;
  const key=v.part!.bodies[0].geometryKey!;let selection;
  for(let i=1;i<=Number(v.artifacts[key].topology.edges);i++){const p=await api.getTopologyProperties(id,key,"EDGE",i,v.document.versionId);if((p.properties.centroid as number[] | undefined)?.every((x:number,j:number)=>Math.abs(x-[10,10,10][j])<1e-7)){selection=p.persistentSelection;break;}}
  if(!selection)throw Error("round input missing");v=await api.command(id,{type:"CREATE_MODIFY_FEATURE",feature:{type:"FILLET",bodyId:base.bodyId,length:1,selections:[{selection,sourceVersionId:v.document.versionId}]}});
  return {id,base,fillet:v.part!.features.at(-1)!,version:v.document.versionId};
 });
 const pickOppositeEdge = async () => {
  const point = [10, -10, 10];
  // The canvas mounts before the accepted visual and the edge session are ready.
  await expect.poll(async () => {
   const screen = await worldScreen(page, point);
   return page.evaluate(({x,y}) => {
    const engine = (window as any).__cameraEngine;
    if (engine.featureSelection?.role !== "edge") return null;
    const box = document.querySelector("canvas")!.getBoundingClientRect();
    const hit = engine.hitTest(x-box.x, y-box.y);
    return hit ? {kind: hit.kind, bodyId: hit.bodyId, versionId: hit.versionId} : null;
   }, screen);
  }).toEqual({kind: "edge", bodyId: seed.base.bodyId, versionId: seed.version});
  await clickWorld(page, point);
 };
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();await openCommand(page,"倒角");let dialog=page.getByRole("dialog",{name:"创建 倒角",exact:true});
 await pickOppositeEdge();await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await dialog.getByRole("combobox").fill("0.2");await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("extrude-edge-after-fillet-pick.png")});await dialog.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await openCommand(page,"倒角");dialog=page.getByRole("dialog",{name:"创建 倒角",exact:true});await pickOppositeEdge();await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await dialog.getByRole("combobox").fill("0.2");await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),chamfer=v.part.features.at(-1);expect(chamfer.selections[0].selection.anchor.featureId).toBe(seed.base.id);expect(chamfer.selections[0].selection.anchor.outputSlot).toMatch(/^VERTICAL_FROM_PROFILE_ENDPOINTS\//);expect(chamfer.evaluationStatus).toBeFalsy();await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

async function seedInsertionStage(page:Page){
 return await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Insert after solid stage acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:sketch,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const base=v.part!.features.at(-1)!;
  const key=v.part!.bodies[0].geometryKey!;let selection;
  for(let i=1;i<=Number(v.artifacts[key].topology.edges);i++){const p=await api.getTopologyProperties(id,key,"EDGE",i,v.document.versionId);if((p.properties.centroid as number[] | undefined)?.every((x:number,j:number)=>Math.abs(x-[10,10,10][j])<1e-7)){selection=p.persistentSelection;break;}}
  if(!selection)throw Error("chamfer seed edge missing");v=await api.command(id,{type:"CREATE_MODIFY_FEATURE",feature:{type:"CHAMFER",bodyId:base.bodyId,length:1,selections:[{selection,sourceVersionId:v.document.versionId}]}});
  const find=(n:any):string|undefined=>n.entityId===base.id&&n.capabilities?.includes("INSERT_AFTER")?n.id:n.children?.map(find).find(Boolean);
  const baseKey=find(v.structureTree);
  if(!baseKey)throw Error("base feature has no insertion command");
  return {id,base,baseKey,chamfer:v.part!.features.at(-1)!,version:v.document.versionId,features:v.part!.features,parameters:v.part!.parameters};
 });
}

async function pinInsertionStage(page:Page,seed:Awaited<ReturnType<typeof seedInsertionStage>>){
   const revealTree=treeNavigator(page);
   await revealTree(seed.base.name!,seed.baseKey);
   await page.locator(`[role=treeitem][data-tree-key=${JSON.stringify(seed.baseKey)}]`).click({button:"right"});
   await page.getByRole("menuitem",{name:"对象",exact:true}).hover();
   await page.getByRole("menuitem",{name:"定义为工作对象",exact:true}).click();
   await expect(page.getByText("工作位置 · Body.1 / "+seed.base.name,{exact:true})).toBeVisible();
   await expect(page.getByRole("button",{name:"在此位置创建"})).toBeEnabled();
}

test("Part work position hands the accepted sketch to the editor and continues with a pocket",async({page})=>{
 await login(page);
 const seed=await seedInsertionStage(page);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 await pinInsertionStage(page,seed);
 const create=async(name:string)=>{
   await page.getByRole("button",{name:"在此位置创建"}).click();
   await page.getByRole("menuitem",{name,exact:true}).click();
 };
 await create("草图");
 const support=page.getByRole("dialog",{name:"创建草图",exact:true});
 await expect(support).toBeVisible();
 await page.getByText("XY Plane",{exact:true}).first().click();
 await support.getByRole("button",{name:confirmCommandName}).click();
 const finish=page.getByRole("button",{name:"退出草图",exact:true});
 await expect(finish).toBeVisible();
 await page.getByRole("button",{name:"正对草图平面",exact:true}).click();
 await worldScreen(page,[0,0,0]);
 await openSketchCommand(page,"矩形");
 await clickReadySketchWorld(page,[-3,-3,0]);
 await clickWorld(page,[3,3,0]);
 await expect.poll(async()=>(await current(page,seed.id)).part.features[2].sketch.entities.length).toBe(4);
 await page.keyboard.press("Escape");
 await finish.click();
 const sketch=(await current(page,seed.id)).part.features[2];
 await expect(page.getByText("工作位置 · Body.1 / "+sketch.name,{exact:true})).toBeVisible();
 await create("拉伸切除");
 const pocket=page.getByRole("dialog").filter({has:page.getByRole("group",{name:"插入位置"})});
 await expect(pocket.getByRole("group",{name:"插入位置"})).toHaveText("Body.1 / "+sketch.name+" 之后");
 const reverse=pocket.getByRole("switch",{name:"反向",exact:true});
 if(await reverse.isChecked())await reverse.click();
 await ready(page,pocket);
 await pocket.getByRole("button",{name:confirmCommandName}).click();
 await expect(pocket).toHaveCount(0);
 const result=await current(page,seed.id);
 expect(result.part.features[3]).toMatchObject({operation:"REMOVE",profile:sketch.id});
 expect(result.part.features.at(-1).id).toBe(seed.chamfer.id);
 // Use the accepted rectangle since a pointer click is quantized to screen pixels.
 const points=sketch.sketch.entities.flatMap((line:any)=>[line.start,line.end]);
 const span=(axis:string)=>Math.max(...points.map((p:any)=>p[axis]))-Math.min(...points.map((p:any)=>p[axis]));
 const area=span("x")*span("y");
 expect(area).toBeGreaterThan(32);
 expect(area).toBeLessThan(40);
 expect(await measuredArtifactVolume(page,result.artifacts[result.part.bodies[0].geometryKey])).toBeCloseTo(7990-area*10,4);
});

test("Part work position advances across two insertions and returns to the final result",async({page},testInfo)=>{
 page.setDefaultTimeout(15000);
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await seedInsertionStage(page);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 const pin=()=>pinInsertionStage(page,seed);
 await pin();
 const dialog=page.getByRole("dialog",{name:"创建 圆角",exact:true});
 await openCommand(page,"圆角");
 await expect(dialog.getByRole("group",{name:"插入位置"})).toHaveText("Body.1 / "+seed.base.name+" 之后");
 await dialog.getByRole("button",{name:/取\s*消/}).click();
 await expect(page.getByRole("button",{name:"返回最终结果"})).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 let previous=seed.base;
 for(const x of [10,-10]){
   if(x===10)await openCommand(page,"圆角");
   else{
     await page.getByRole("button",{name:"在此位置创建"}).click();
     await page.getByRole("menuitem",{name:"圆角",exact:true}).click();
   }
   await expect(dialog.getByRole("group",{name:"插入位置"})).toHaveText("Body.1 / "+previous.name+" 之后");
   await expect(dialog.locator("fieldset.feature-input-fields")).toHaveAttribute("aria-busy","false");
   await expect.poll(async()=>{
    const point=await worldScreen(page,[x,-10,10]);
    return page.evaluate(({x,y})=>{
     const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();
     return !e.pendingVisualSnapshot&&e.hitTest(x-r.left,y-r.top)?.kind;
    },point);
   }).toBe("edge");
   await clickWorld(page,[x,-10,10]);
   await expect(dialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();
   await dialog.getByRole("combobox").fill("1");await ready(page,dialog);
   await dialog.getByRole("button",{name:confirmCommandName}).click();
   await expect(dialog).toHaveCount(0);
   const result=await current(page,seed.id);
   const created=result.part.features.at(-2);
   expect(created.type).toBe("FILLET");
   expect(created.selections[0].sourceFeatureId).toBe(previous.id);
   expect(result.part.features.at(-1).id).toBe(seed.chamfer.id);
   await expect(page.getByText("工作位置 · Body.1 / "+created.name,{exact:true})).toBeVisible();
   await expect(page.getByRole("button",{name:"在此位置创建"})).toBeEnabled();
   previous=created;
 }
 const end=await current(page,seed.id);
 expect(await measuredArtifactVolume(page,end.artifacts[end.part.bodies[0].geometryKey])).toBeCloseTo(7990-40*(1-Math.PI/4),5);
 await expect(page.locator(".specification-tree-label").filter({hasText:previous.name+" · 工作位置"})).toHaveCount(1);
 await expect(page.locator(".specification-tree-label").filter({hasText:seed.chamfer.name+" · 后续"})).toHaveCount(1);
 await page.screenshot({path:testInfo.outputPath("work-position.png")});
 await page.getByRole("button",{name:"返回最终结果"}).click();
 expect((await current(page,seed.id)).document.versionId).toBe(end.document.versionId);
 await pin();
 await page.getByRole("button",{name:"撤销",exact:true}).click();
 await expect(page.getByRole("button",{name:"返回最终结果"})).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).part.features.map((f:any)=>f.type)).toEqual(["SKETCH",seed.base.type,"FILLET","CHAMFER"]);
 expect(errors).toEqual([]);
});

test("insert fillet after an exact base stage before existing chamfer in one history step",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await seedInsertionStage(page);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();const revealTree=treeNavigator(page);
 const open=async(kind="圆角")=>{await revealTree(seed.base.name!);await page.locator(`[role=treeitem][data-tree-key=${JSON.stringify(seed.baseKey)}]`).click({button:"right"});await page.getByRole("menuitem",{name:"对象",exact:true}).hover();await page.getByRole("menuitem",{name:/^在此步骤后插入/}).hover();await page.getByRole("menuitem",{name:kind,exact:true}).click();const d=page.getByRole("dialog",{name:`创建 ${kind}`,exact:true});await expect(d).toBeVisible();await expect(d.getByRole("group",{name:"插入位置"})).toHaveText(`Body.1 / ${seed.base.name} 之后`);return d;};
 let d=await open();await clickWorld(page,[10,-10,10]);await expect(d.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await d.getByRole("combobox").fill("1");await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("insertion-stage-preview.png")});await d.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await expect(page.locator("[data-feature-preview]")).toHaveCount(0);
 // A Revision change disposes the temporary insertion context and its picks.
 d=await open("倒角");const peer=await page.context().newPage();await peer.goto("/");const changed=await peer.evaluate(async seed=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");return api.command(seed.id,{type:"SET_ACTIVE_BODY",bodyId:seed.base.bodyId});
 },seed);expect(changed.document.versionId).not.toBe(seed.version);await expect(d).toHaveCount(0);await peer.close();
 const before=await current(page,seed.id);d=await open();await clickWorld(page,[10,-10,10]);await expect(d.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await d.getByRole("combobox").fill("1");await ready(page,d);await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const committed=await current(page,seed.id),inserted=committed.part.features[2];expect(inserted.type).toBe("FILLET");expect(committed.part.features.at(-1).id).toBe(seed.chamfer.id);expect(inserted.selections[0]).toMatchObject({sourceVersionId:before.document.versionId,sourceFeatureId:seed.base.id,selection:{anchor:{featureId:seed.base.id}}});expect(committed.part.features.map((f:any)=>f.order)).toEqual([1,2,3,4]);
 const a=committed.artifacts[committed.part.bodies[0].geometryKey];expect((await measuredArtifactVolume(page,a))).toBeCloseTo(7990-20*(1-Math.PI/4),5);
 await revealTree("");const bodyNode=page.getByRole("treeitem").filter({hasText:"Body.1 · 工作中"});if(await bodyNode.getByRole("button",{name:"展开",exact:true}).count())await bodyNode.getByRole("button",{name:"展开",exact:true}).click();await expect(async()=>{const labels=await page.locator(".specification-tree-label").allTextContents();expect(labels).toContain(inserted.name);expect(labels).toContain(seed.chamfer.name);expect(labels.indexOf(inserted.name)).toBeLessThan(labels.indexOf(seed.chamfer.name!));}).toPass({timeout:15_000});
 const stage=await page.evaluate(async({seed,inserted})=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");const v=await api.getDocument(seed.id);return api.getFeatureInput(seed.id,{includeProperties:true,versionId:v.document.versionId,featureId:inserted.id,resultStage:true});
 },{seed,inserted});expect(stage.properties!.properties.volume).toBeCloseTo(8000-20*(1-Math.PI/4),5);
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>{const v=await current(page,seed.id);expect(v.part.features).toEqual(before.part.features);expect(v.part.parameters).toEqual(before.part.parameters);}).toPass({timeout:15_000});await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features[2].id).toBe(inserted.id)).toPass({timeout:15_000});
 await page.reload();await expect(page.locator("canvas")).toBeVisible();expect((await current(page,seed.id)).part.features.every((f:any)=>!f.evaluationStatus)).toBeTruthy();
 // ResultStage remains read-only; insertion is a separate authorized context.
 const illegal=await page.request.post(`/api/documents/${seed.id}/feature-input`,{data:{versionId:(await current(page,seed.id)).document.versionId,featureId:seed.base.id,resultStage:true,geometryKey:stage.artifact.geometryKey,kind:"EDGE",localId:1}});expect(illegal.ok()).toBeFalsy();expect(errors).toEqual([]);
});

test("merged loft side picks highlight the generating Feature rather than section sketches",async({page},testInfo)=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Loft section ownership acceptance");const id=v.document.id,sections=[];
  for(const z of [0,30]){
   let datumPlaneId;
   if(z){v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,z],normal:[0,0,1],uDirection:[1,0,0]});datumPlaneId=v.part!.datumPlanes.at(-1)!.id;}
   v=await api.command(id,{type:"CREATE_SKETCH",...(datumPlaneId?{datumPlaneId}:{plane:"XY"})});const sketchId=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-30,y:-30},second:{x:30,y:30}}]});sections.push({sketchId});
  }
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",feature:{type:"LOFT",operation:"NEW_BODY",sections}});const loft=v.part!.features.at(-1)!,body=v.part!.bodies.find(b=>b.id===loft.bodyId)!,key=body.geometryKey!;
  let face;
  for(let i=1;i<=Number(v.artifacts[key].topology.faces);i++){const p=await api.getTopologyProperties(id,key,"FACE",i,v.document.versionId);if(p.persistentSelection?.anchor.outputSlot.startsWith("MERGED_FROM/")&&p.persistentSelection.creationEvidence!.direction[1]<-.9){face=p;break}}
  if(!face)throw Error("Expected a merged visible side from real Naming");return {id,loft,body,face,version:v.document.versionId,sections};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();
 const revealTree=treeNavigator(page);await revealTree("Loft 1");
 const row=page.locator(`[data-tree-key$="/feature:${seed.loft.id}"]`);
 const selected=()=>page.evaluate(async()=>{
  // @ts-ignore read-only observation of the real viewport selection
  const {useWorkbenchStore}=await import("/src/state/workbench-store.ts");return useWorkbenchStore.getState().selection;
 });
 const pick=async()=>{
  await expect(async()=>{await clickWorld(page,seed.face.properties.snapCenter as [number,number,number]);expect((await selected())?.topologyId).toBe(seed.face.localId);}).toPass({timeout:20_000});
  await expect(row).toHaveClass(/selected-descendant/);
  const hit=await selected();expect(hit).toMatchObject({kind:"face",bodyId:seed.body.id,associatedFeatureIds:[seed.loft.id],sourceFeatureIds:[seed.loft.id]});expect(hit!.treeNodeId).toContain(`/feature:${seed.loft.id}`);
 };
 await pick();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("loft-merged-face-feature-highlight.png")});
 await page.reload();await expect(page.locator("canvas")).toBeVisible();await revealTree("Loft 1");await pick();expect(errors).toEqual([]);
});

test("command forms keep field ownership across late picks, IME, expressions and history",async({page},testInfo)=>{
 page.setDefaultTimeout(20000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','命令表单交互验收');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'NEW_BODY',length:10});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'安装支撑平面 · 长名称用于窄窗口定位检查',origin:[0,0,3],normal:[0,0,1],uDirection:[1,0,0]});
  return {id,version:v.document.versionId,plane:v.part!.datumPlanes.at(-1)!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,0,10]);
 await openCommand(page,'基准面');let dialog=page.getByRole('dialog',{name:'创建基准面',exact:true});
 const source=()=>dialog.locator('.feature-pick-field').filter({hasText:'源基准'});
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();const original=await source().locator('.feature-pick-value').innerText();
 let release=()=>{},started=false,fulfilled=false;const gate=new Promise<void>(r=>release=r);
 const pattern=`**/api/documents/${seed.id}/topology-properties?*`;
 await page.route(pattern,async route=>{const response=await route.fetch();if(new URL(route.request().url()).searchParams.get('kind')==='FACE'){started=true;await gate;}await route.fulfill({response});fulfilled=true;});
 await dialog.getByRole('button',{name:'选择源基准',exact:true}).click();await clickWorld(page,[-5,0,10]);await expect.poll(()=>started).toBeTruthy();
 await dialog.getByRole('button',{name:'选择旋转轴',exact:true}).click();release();await expect.poll(()=>fulfilled).toBeTruthy();
 await openCommand(page,'开发信息');const developer=page.getByRole('dialog',{name:'开发信息',exact:true});await expect(developer).toBeVisible();await expect(dialog).toBeVisible();await expect(dialog.getByRole('button',{name:'选择旋转轴',exact:true})).toHaveAttribute('aria-pressed','true');await developer.getByRole('button',{name:'关闭',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'选择旋转轴',exact:true})).toHaveAttribute('aria-pressed','true');await expect(source().locator('.feature-pick-value')).toHaveText(original);
 await page.unroute(pattern);await page.keyboard.press('Escape');await expect(dialog).toBeVisible();await expect(dialog.locator('[data-pick-active]')).toHaveCount(0);
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await openCommand(page,'基准面');dialog=page.getByRole('dialog',{name:'创建基准面',exact:true});await dialog.getByRole('button',{name:'选择源基准',exact:true}).click();
 const revealTree=treeNavigator(page);await revealTree(seed.plane.name);await page.getByRole('treeitem').filter({hasText:seed.plane.name}).last().click();
 await expect(source().locator('.feature-pick-value')).toHaveText(seed.plane.name);await expect(dialog.locator('[data-pick-active]')).toHaveCount(0);await revealTree('');
 await dialog.getByRole('button',{name:'定位源基准',exact:true}).click();await expectViewport(viewportProbe(page,'viewport-selection')).toContainText(seed.plane.id);
 const distance=dialog.getByRole('textbox',{name:/平移距离/});await distance.fill('2 mm + 3 mm');await distance.blur();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await distance.evaluate(el=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));});
 await expect(dialog).toBeVisible();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await page.setViewportSize({width:1024,height:768});await page.evaluate(()=>document.documentElement.style.zoom='1.25');
 await expect.poll(async()=>{const r=await dialog.boundingBox();return !!r&&r.x>=0&&r.y>=0&&r.x+r.width<=1025&&r.y+r.height<=769;}).toBeTruthy();
 await page.screenshot({path:'../../../build/acceptance/command-form-125-percent.png'});
 await page.evaluate(()=>document.documentElement.style.zoom='1');await page.setViewportSize({width:1440,height:1000});await distance.focus();await distance.press('Enter');await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id),plane=committed.part.datumPlanes.at(-1);expect(plane.origin[2]).toBeCloseTo(8,6);expect(plane.definition.source.entityId).toBe(seed.plane.id);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.datumPlanes.some((p:any)=>p.id===plane.id))).toBeFalsy();
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.datumPlanes.find((p:any)=>p.id===plane.id)?.origin[2])).toBe(8);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await current(page,seed.id)).part.datumPlanes.find((p:any)=>p.id===plane.id)).toEqual(plane);expect(errors).toEqual([]);
});

test("reference picking, persistent names and compact expressions use the real command chain",async({page},testInfo)=>{
 test.setTimeout(240_000);page.setDefaultTimeout(20_000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','UI 参考与命名验收');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});const feature=v.part!.features.at(-1)!;
  v=await api.command(id,{type:'CREATE_PARAMETER',name:'len',value:20,unit:'mm'});const parameter=v.part!.parameters!.find(p=>p.key==='len')!.parameterId;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});return {id,feature,sketch2:v.part!.features.at(-1)!,parameter,version:v.document.versionId};
 });
 expect(seed.feature.name).toBe('Extrude.1');expect(seed.sketch2.name).toBe('Sketch.2');
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine,p=e.navigation.target.clone().set(0,0,0).project(e.camera),r=e.renderer.domElement.getBoundingClientRect();return e.solidBindings.size>0&&e.hitTest((p.x+1)*r.width/2,(1-p.y)*r.height/2)?.kind})).toBe('datum-point');const origin=await worldScreen(page,[0,0,0]);await page.mouse.move(origin.x,origin.y);await page.mouse.click(origin.x,origin.y);
 await expectViewport(viewportProbe(page,'viewport-selection')).toContainText('datum-point');await page.keyboard.press('Escape');await expectViewport(viewportProbe(page,'viewport-selection')).toContainText('none');
 // A plane's real preview and saved object use the same projected construction geometry.
 await openCommand(page,'参考面');let d=page.getByRole('dialog',{name:'创建参考面',exact:true});await d.getByRole('combobox',{name:quantityLabel('偏移','mm'),exact:true}).fill('5');await page.keyboard.press('Tab');await expect(d.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 const planeSpan=async(id?:string)=>page.evaluate(id=>{const e=(window as any).__cameraEngine;let mesh:any;if(id)e.scene.traverse((o:any)=>{if(o.isMesh&&o.userData.kind==='plane'&&o.userData.entityId===id)mesh=o});else e.datumPreviewGroup?.traverse((o:any)=>{if(o.isMesh&&o.geometry?.type==='PlaneGeometry')mesh=o});if(!mesh)return null;mesh.updateWorldMatrix(true,true);const a=mesh.geometry.attributes.position,r=e.renderer.domElement.getBoundingClientRect(),points=[];for(let i=0;i<a.count;i++){const p=e.navigation.target.clone().set(a.getX(i),a.getY(i),a.getZ(i)).applyMatrix4(mesh.matrixWorld).project(e.camera);points.push([p.x*r.width/2,p.y*r.height/2]);}return {width:Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0])),height:Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]))};},id);
 await expect.poll(()=>planeSpan()).not.toBeNull();const beforeSpan=await planeSpan();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 let v=await current(page,seed.id);const plane=v.part.datumPlanes.at(-1);expect(plane.name).toBe('Plane.1');await expect.poll(()=>planeSpan(plane.id)).not.toBeNull();const afterSpan=await planeSpan(plane.id);expect(afterSpan!.width).toBeCloseTo(beforeSpan!.width,1);expect(afterSpan!.height).toBeCloseTo(beforeSpan!.height,1);
 // Cancelling a new plane does not reserve a durable number.
 await openCommand(page,'参考面');d=page.getByRole('dialog',{name:'创建参考面',exact:true});await d.getByRole('button',{name:/取\s*消/}).click();await openCommand(page,'参考面');d=page.getByRole('dialog',{name:'创建参考面',exact:true});await expect(d.getByRole('button',{name:confirmCommandName})).toBeEnabled();await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).part.datumPlanes.at(-1).name).toBe('Plane.2');
 await openCommand(page,'参考线');d=page.getByRole('dialog',{name:'创建参考线',exact:true});await d.getByRole('combobox',{name:'构造方式',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('原点与方向',{exact:true}).click();await expect(d.getByRole('button',{name:confirmCommandName})).toBeEnabled();await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).part.datumAxes.at(-1).name).toBe('Axis.1');
 const revealTree=treeNavigator(page);await revealTree(seed.feature.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.feature.id}"]`).dblclick();d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);const head=(await current(page,seed.id)).document.versionId;
 for(const text of ['len/2','len / 2','(len+2mm)/2','-(-len)*5e-1']){await d.getByRole('combobox',{name:quantityLabel('长度','mm'),exact:true}).fill(text);await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(head);}
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);v=await current(page,seed.id);expect(v.part.features.find((f:any)=>f.id===seed.feature.id).length).toBeCloseTo(10,8);const parameter=v.part.parameters.find((p:any)=>p.ownerFeatureId===seed.feature.id&&p.propertySlot==='length');expect(parameter.source.expression.sourceText).toBe('-(-len)*5e-1');expect(parameter.source.expression.reads).toContain(`parameter:${seed.parameter}`);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.feature.id).length)).toBe(20);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.feature.id).length)).toBe(10);
 // Compact and spaced formulas both pass the actual edit/commit path unchanged.
 for(const expression of ['len/2','len / 2']){await revealTree(seed.feature.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.feature.id}"]`).dblclick();d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);await d.getByRole('combobox',{name:quantityLabel('长度','mm'),exact:true}).fill(expression);await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const saved=await current(page,seed.id);expect(saved.part.features.find((f:any)=>f.id===seed.feature.id).length).toBe(10);expect(saved.part.parameters.find((p:any)=>p.ownerFeatureId===seed.feature.id&&p.propertySlot==='length').source.expression.sourceText).toBe(expression);}
 // All menu depths share slots and keep within the actual window.
 await revealTree(seed.feature.name!);const sourceRow=page.locator(`[role=treeitem][data-tree-key$="pad:${seed.feature.id}"]`);await sourceRow.locator('.specification-tree-label').click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:/在此步骤后插入/}).hover();await expect(page.getByRole('menuitem',{name:'圆角',exact:true})).toBeVisible();for(const menu of await page.locator('.specification-tree-context-menu:visible > .ant-dropdown-menu,.cad-command-submenu:visible > .ant-dropdown-menu').all()){await expect(menu).toHaveCSS('width','256px');const r=await menu.boundingBox();expect(r!.x).toBeGreaterThanOrEqual(0);expect(r!.x+r!.width).toBeLessThanOrEqual(1440)}await page.screenshot({path:testInfo.outputPath('three-level-context-menu.png')});await page.keyboard.press('Escape');await sourceRow.focus();await sourceRow.press('Shift+F10');await expect(page.locator('.specification-tree-context-menu:visible')).toBeVisible();await page.keyboard.press('Escape');
 // Continuous real sketch creation, deleting the middle name, and creating again.
 await revealTree(seed.sketch2.name!);await page.getByRole('treeitem').filter({hasText:seed.sketch2.name!}).last().dblclick();await revealTree('');await page.getByRole('button',{name:'圆',exact:true}).dblclick();await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().activeToolMode})).toBe('continuous');
 for(const [index,[x,y]] of [[-4,-4],[0,4],[4,-4]].entries()){await clickWorld(page,[x,y,0]);await clickWorld(page,[x+1,y,0]);await expect.poll(async()=>((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.sketch2.id).sketch.entities.filter((e:any)=>e.kind==='CIRCLE').length)).toBe(index+1);await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return e.activeToolID==='sketch.circle'&&!e.sketchCommitPending&&!e.tools.active.creationPending})).toBeTruthy();}
 const circles=async()=>((await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.sketch2.id).sketch.entities.filter((e:any)=>e.kind==='CIRCLE'));
 await expect.poll(async()=>(await circles()).map((e:any)=>e.name)).toEqual(['Circle.1','Circle.2','Circle.3']);await page.keyboard.press('Escape');await revealTree('Circle.2');await page.getByRole('treeitem').filter({hasText:'Circle.2'}).last().click();await page.keyboard.press('Delete');await expect.poll(async()=>(await circles()).map((e:any)=>e.name)).toEqual(['Circle.1','Circle.3']);await revealTree('');await openCommand(page,'圆');await clickWorld(page,[-4,4,0]);await clickWorld(page,[-3,4,0]);await expect.poll(async()=>(await circles()).map((e:any)=>e.name)).toEqual(['Circle.1','Circle.3','Circle.4']);
 const accepted=await circles();await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await circles()).length).toBe(2);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(circles).toEqual(accepted);await openCommand(page,'退出草图');await page.reload();await expect(page.locator('canvas')).toBeVisible();expect(await circles()).toEqual(accepted);
 await revealTree('Circle.3');await expect(page.getByRole('treeitem').filter({hasText:'Circle.3'})).toBeVisible();await page.screenshot({path:testInfo.outputPath('stable-sketch-name.png')});expect(errors).toEqual([]);
});

test("document paging and insertion start in the owning Product folder",async({page},testInfo)=>{
 test.setTimeout(180_000);page.setDefaultTimeout(20_000);await login(page);
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');const stamp=Date.now(),a=await api.createFolder(`UI 宿主 ${stamp}`,''),b=await api.createFolder(`UI 目标 ${stamp}`,''),child=await api.createFolder('导航子目录','',b.id);const root=await api.createDocument('PRODUCT','UI 宿主装配','',a.id),target=await api.createDocument('PRODUCT','UI 目标装配','',b.id),docs=[];for(let start=0;start<51;start+=4)docs.push(...await Promise.all(Array.from({length:Math.min(4,51-start)},(_,j)=>api.createDocument('PART',`UI 分页零件 ${String(start+j+1).padStart(2,'0')}`,'',b.id))));const v=await api.command(root.document.id,{type:'INSERT_INSTANCE',referencedDocumentId:target.document.id});return {root:root.document.id,target:target.document.id,instance:v.product!.instances[0].id,folder:b,child,docs:docs.map(v=>v.document)};});
 await page.goto('/');await page.getByRole('button',{name:`打开文件夹 ${seed.folder.name}`,exact:true}).click();await page.locator('.ant-segmented-item').filter({hasText:'Part'}).click({timeout:20_000});await expect(page.locator('.document-card')).toHaveCount(24);
 const sizes=page.locator('.ant-pagination-options-size-changer');await sizes.click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:/^50/}).click();await expect(page.locator('.document-card')).toHaveCount(50);await page.locator('.ant-pagination-next button').click();await expect(page.locator('.document-card')).toHaveCount(1);
 await page.locator('.document-card .card-menu').click();await page.getByRole('menuitem',{name:/移入回收站/}).click();await page.getByRole('dialog').getByRole('button',{name:confirmCommandName}).click();await expect(page.locator('.document-card')).toHaveCount(50);await expect(page.locator('.ant-pagination-item-active')).toHaveText('1');await sizes.click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:/^24/}).click();await expect(page.locator('.document-card')).toHaveCount(24);
 await page.goto(`/documents/${seed.root}`);await expect(page.locator('canvas')).toBeVisible();await page.locator(`[role=treeitem][data-tree-key*="instance:${seed.instance}"]`).first().dblclick();await openCommand(page,'插入');let d=page.getByRole('dialog',{name:'插入组件',exact:true});await expect(d.getByRole('button',{name:seed.child.name,exact:true})).toBeVisible();await d.getByRole('button',{name:seed.child.name,exact:true}).click();await expect(d.locator('.ant-breadcrumb')).toContainText(seed.child.name);
 await page.evaluate(async()=>{const {queryClient}=await import('/src/app/providers.tsx');await queryClient.invalidateQueries({queryKey:['documents']});});await expect(d.locator('.ant-breadcrumb')).toContainText(seed.child.name);await d.getByRole('button',{name:/取\s*消/}).click();await openCommand(page,'插入');d=page.getByRole('dialog',{name:'插入组件',exact:true});await expect(d.getByRole('button',{name:seed.child.name,exact:true})).toBeVisible();
 const names=[];const first=d.locator('.insert-document-card').filter({hasNot:page.locator('[disabled]')}).first();names.push(await first.locator('strong').innerText());await first.click();await d.locator('.ant-pagination-next button').click();const second=d.locator('.insert-document-card').filter({hasNot:page.locator('[disabled]')}).first();names.push(await second.locator('strong').innerText());await second.click();await expect(d.getByRole('button',{name:'当前选择 (2)',exact:true})).toBeVisible();await page.screenshot({path:testInfo.outputPath('owning-folder-cross-page-selection.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const inserted=await current(page,seed.target);expect(inserted.product.instances.map((i:any)=>i.documentId).sort()).toEqual(names.map(n=>seed.docs.find(v=>v.name===n)!.id).sort());expect((await current(page,seed.root)).product.instances).toHaveLength(1);
 // The same draggable options container works in the home page and restores a saved position.
 await page.goto('/');await page.getByRole('button',{name:'选项',exact:true}).click();const options=page.getByRole('dialog',{name:'选项',exact:true});const header=await options.locator('header').boundingBox();if(!header)throw Error('Missing options header');await page.mouse.move(header.x+100,header.y+20);await page.mouse.down();await page.mouse.move(header.x+50,header.y+80,{steps:6});await page.mouse.up();const moved=await options.boundingBox();await options.getByRole('button',{name:'关闭',exact:true}).click();await page.getByRole('button',{name:'选项',exact:true}).click();expect((await options.boundingBox())!.x).toBeCloseTo(moved!.x,0);await options.getByRole('button',{name:'关闭',exact:true}).click();
});

test('unified patterns preserve mirrored cut tools and highlight each actual owner',async({page},testInfo)=>{
 test.setTimeout(180_000);page.setDefaultTimeout(20_000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','UI 镜像切削工具验收');const id=v.document.id;
 v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});let sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-30,y:-30},second:{x:30,y:30}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:5});
 v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:crypto.randomUUID(),kind:'CIRCLE',role:'PROFILE',center:{x:10,y:10},radius:2}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'REMOVE',length:5});const tool=v.part!.features.at(-1)!;const mirrors=[];
 for(const plane of ['datum-yz','datum-xz']){v=await api.command(id,{type:'CREATE_PATTERN',feature:{id:'',type:'SOLID_PATTERN',bodyId:tool.bodyId,operation:'ADD',pattern:{id:'',kind:'MIRROR',distribution:'FIXED_STEP',count:2,origin:[0,0,0],direction:[1,0,0],mirrorPlaneId:plane,sourceKind:'AUTO',source:{bodyId:tool.bodyId!,featureId:tool.id}}}});mirrors.push(v.part!.features.at(-1)!)}
 return {id,tool,mirrors,version:v.document.versionId};});
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,0,0]);const revealTree=treeNavigator(page);await openCommand(page,'镜像');const d=page.getByRole('dialog',{name:'创建镜像',exact:true});await expect(d.getByText('生成特征 / 切削工具',{exact:true})).toHaveCount(0);
 const pick=await page.evaluate(target=>{const e=(window as any).__cameraEngine,canvas=e.renderer.domElement,r=canvas.getBoundingClientRect();for(let y=35;y<r.height-30;y+=5)for(let x=35;x<r.width-30;x+=5){if(document.elementFromPoint(r.x+x,r.y+y)!==canvas)continue;const hit=e.hitTest(x,y);if(hit?.kind==='face'&&hit.associatedFeatureIds?.includes(target))return {x:r.x+x,y:r.y+y}}},seed.mirrors[1].id);expect(pick).toBeTruthy();await page.mouse.click(pick!.x,pick!.y);await expect(d.getByRole('group',{name:'种子',exact:true})).toContainText('Mirror.2');
 await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await d.getByRole('button',{name:'选择镜像平面',exact:true}).click();await revealTree('YZ');await page.getByRole('treeitem').filter({has:page.getByText('YZ Plane',{exact:true})}).last().click();await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const saved=await current(page,seed.id),last=saved.part.features.at(-1),body=saved.part.bodies.find((b:any)=>b.id===last.bodyId),volume=(await measuredArtifactVolume(page,saved.artifacts[body.geometryKey]));expect(last.operation).toBe('REMOVE');expect(last.pattern.sourceKind).toBe('GENERATOR_TOOL');expect(last.pattern.source.featureId).toBe(seed.mirrors[1].id);expect(volume).toBeCloseTo(18000-4*Math.PI*4*5,5);
 for(const f of [...seed.mirrors,last]){await revealTree(f.name);await page.locator(`[role=treeitem][data-tree-key$="feature:${f.id}"]`).click();await expect.poll(()=>page.evaluate(id=>{const e=(window as any).__cameraEngine;const binding=[...e.solidBindings.values()][0] as any;const entries=binding.artifact.visualization.featureAssociations.elements.filter((a:any)=>a.kind==='FACE'&&a.primary.includes(id));return {count:entries.length,owners:[...new Set(entries.flatMap((a:any)=>a.primary))],contours:e.selectedOverlays.filter((o:any)=>o.material?.isLineMaterial&&o.parent===binding.group).length,otherOverlays:e.selectedOverlays.filter((o:any)=>!o.material?.isLineMaterial).length}},f.id)).toMatchObject({owners:[f.id],contours:2,otherOverlays:0});}
 await page.screenshot({path:testInfo.outputPath('mirror-primary-contribution.png')});await revealTree('');await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.length).toBe(saved.part.features.length-1);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(last.id);
 await openCommand(page,'阵列');const array=page.getByRole('dialog',{name:'创建阵列',exact:true});await revealTree(seed.tool.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.tool.id}"]`).click();await expect(array.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await array.getByRole('button',{name:'选择方向',exact:true}).click();await revealTree('X Axis');await page.getByRole('treeitem').filter({has:page.getByText('X Axis',{exact:true})}).last().click();await ready(page,array);
 await array.getByLabel('阵列方式').getByText('圆周',{exact:true}).click();await expect(array.getByRole('button',{name:confirmCommandName})).toBeDisabled();await array.getByRole('button',{name:'选择轴',exact:true}).click();await revealTree('Z Axis');await page.getByRole('treeitem').filter({has:page.getByText('Z Axis',{exact:true})}).last().click();await ready(page,array);const head=(await current(page,seed.id)).document.versionId;await array.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();const reopened=await current(page,seed.id);expect(reopened.part.features.at(-1)).toEqual(last);expect((await measuredArtifactVolume(page,reopened.artifacts[reopened.part.bodies.find((b:any)=>b.id===last.bodyId).geometryKey]))).toBeCloseTo(volume,8);expect(errors).toEqual([]);
});

test('pattern seed collections use tree and viewport with named locatable references',async({page},testInfo)=>{
 page.setDefaultTimeout(20000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','多种子镜像交互');const id=v.document.id;
 v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});let sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-50,y:-50},second:{x:50,y:50}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:5});const stock=v.part!.features.at(-1)!;const cuts=[];
 for(const x of [-15,15]){v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:crypto.randomUUID(),kind:'CIRCLE',role:'PROFILE',center:{x,y:10},radius:2}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'REMOVE',length:5});cuts.push(v.part!.features.at(-1)!)}
 return {id,stock,cuts,version:v.document.versionId};});
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);const revealTree=treeNavigator(page);
 const treePick=async(f:{id:string;name?:string})=>{await revealTree(f.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${f.id}"]`).click()};
 await openCommand(page,'镜像');const d=page.getByRole('dialog',{name:'创建镜像',exact:true});await expect(d.getByRole('combobox',{name:'选择种子'})).toHaveCount(0);await treePick(seed.cuts[0]);
 const second=await page.evaluate(id=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();for(let y=35;y<r.height-30;y+=4)for(let x=35;x<r.width-30;x+=4){if(document.elementFromPoint(r.x+x,r.y+y)!==e.renderer.domElement)continue;const hit=e.hitTest(x,y);if(hit?.kind==='face'&&hit.associatedFeatureIds?.includes(id))return {x:r.x+x,y:r.y+y}}},seed.cuts[1].id);expect(second).toBeTruthy();await page.mouse.click(second!.x,second!.y);await expect(d.getByRole('button',{name:'定位种子 2',exact:true})).toBeEnabled();await d.getByRole('button',{name:'定位种子 2',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.filter((o:any)=>o.isMesh).length)).toBeGreaterThan(0);
 await d.getByRole('button',{name:'选择镜像平面',exact:true}).click();await revealTree('XZ');await page.locator('[role=treeitem]').filter({has:page.getByText('XZ Plane',{exact:true})}).last().click();await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await d.getByRole('button',{name:'选择种子 1',exact:true}).click();await d.getByRole('button',{name:'选择种子 1',exact:true}).click();await expect(d.getByRole('button',{name:'定位种子 2',exact:true})).toBeEnabled();
 await d.getByRole('button',{name:'移除种子 1',exact:true}).click();await expect(d.getByRole('button',{name:'定位种子 2',exact:true})).toHaveCount(0);await d.getByRole('button',{name:'选择种子',exact:true}).click();await treePick(seed.cuts[0]);await ready(page,d);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const saved=await current(page,seed.id),mirror=saved.part.features.at(-1),b=saved.part.bodies.find((b:any)=>b.id===mirror.bodyId);expect([mirror.pattern.source.featureId,...mirror.pattern.additionalSources.map((s:any)=>s.source.featureId)].sort()).toEqual(seed.cuts.map(f=>f.id).sort());expect((await measuredArtifactVolume(page,saved.artifacts[b.geometryKey]))).toBeCloseTo(50000-4*Math.PI*4*5,5);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(seed.cuts[1].id);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(mirror.id);await page.reload();await worldScreen(page,[0,0,0]);
 await openCommand(page,'阵列');const a=page.getByRole('dialog',{name:'创建阵列',exact:true});await treePick(seed.cuts[0]);const axis=a.locator('.feature-pick-field').filter({has:page.locator('label',{hasText:/^方向$/})});await expect(a.getByRole('button',{name:confirmCommandName})).toBeDisabled();await axis.getByRole('button',{name:'选择方向'}).click();await revealTree('X Axis');await page.getByRole('treeitem').filter({has:page.getByText('X Axis',{exact:true})}).last().click();await expect(axis).toContainText('X 轴');await expect(axis.getByRole('button',{name:'定位方向',exact:true})).toBeEnabled();await axis.getByRole('button',{name:'定位方向',exact:true}).click();await axis.getByRole('button',{name:'移除方向',exact:true}).click();await expect(a.getByRole('button',{name:confirmCommandName})).toBeDisabled();await a.getByLabel('阵列方式').getByText('圆周',{exact:true}).click();await expect(a.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 const pickReference=async(predicate:string)=>{const point=await page.evaluate(predicate=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();for(let y=20;y<r.height-20;y+=3)for(let x=20;x<r.width-20;x+=3){if(document.elementFromPoint(r.x+x,r.y+y)!==e.renderer.domElement)continue;const h=e.hitTest(x,y);if(predicate==='axis'?h?.kind==='axis'&&h.axis==='Z':h?.kind==='datum-point')return {x:r.x+x,y:r.y+y}}},predicate);expect(point).toBeTruthy();await page.mouse.click(point!.x,point!.y)};
 await a.getByRole('button',{name:'选择轴',exact:true}).click();await pickReference('axis');await expect(a).toContainText('Z 轴');await a.getByRole('button',{name:'定位轴',exact:true}).click();await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return e.selectionIndex.objectsFor(e.selected[0]).length})).toBeGreaterThan(0);
 await a.getByRole('button',{name:'选择中心点',exact:true}).click();await pickReference('point');const centre=a.locator('.feature-pick-field').filter({has:page.locator('label',{hasText:/^中心点$/})});await expect(centre).toContainText('原点');await expect(centre.getByRole('button',{name:'定位中心点',exact:true})).toBeEnabled();await centre.getByRole('button',{name:'定位中心点',exact:true}).click();await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return e.selectionIndex.objectsFor(e.selected[0]).length})).toBeGreaterThan(0);
 const labels=await a.locator('.command-field > label').allTextContents();expect(labels.at(-1)).toBe('反向');await expect(a.getByRole('radiogroup',{name:'材料',exact:true})).toContainText('切除');await page.screenshot({path:testInfo.outputPath('named-pattern-references.png')});const head=(await current(page,seed.id)).document.versionId;await a.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);expect(errors).toEqual([]);
});

test("Boolean result regions pick exact volumes, exclude, edit, cancel and reopen",async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Boolean region browser acceptance');const id=v.document.id;
  const rectangle=async(x:number,y:number,w:number,h:number,length:number)=>{
   v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x,y},second:{x:x+w,y:y+h}}]});
   v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'NEW_BODY',length});return v.part!.features.at(-1)!;
  };
  const base=await rectangle(0,0,30,10,10),tool=await rectangle(10,-5,10,20,20);
  v=await api.command(id,{type:'SET_ACTIVE_BODY',bodyId:base.bodyId});return {id,head:v.document.versionId,base:base.bodyId!,tool:tool.bodyId!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'布尔');let dialog=page.getByRole('dialog',{name:'布尔运算',exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","body");
 await expect.poll(async()=>{const point=await worldScreen(page,[15,5,20]);return page.evaluate(({x,y})=>{const e=(window as any).__cameraEngine,r=document.querySelector('canvas')!.getBoundingClientRect();return e.hitTest(x-r.x,y-r.y,true)?.bodyId},point)}).toBe(seed.tool);
 await clickWorld(page,[15,5,20]);await ready(page,dialog);
 let analysisCalls=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/boolean-regions'))analysisCalls++});
 await dialog.getByText('选择区域',{exact:true}).click();
 await expect(page.locator('[data-boolean-regions="2"]')).toBeVisible();
 const rows=()=>dialog.getByRole('list',{name:'结果区域列表'});
 await expect(rows().getByRole('switch',{checked:true})).toHaveCount(2);
 await dialog.getByRole('button',{name:/反\s*选/}).click();
 await expect(rows().getByRole('switch',{checked:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'全部保留',exact:true}).click();
 await expect(rows().getByRole('switch',{checked:true})).toHaveCount(2);
 await expect.poll(()=>page.evaluate(({target,tool})=>{const e=(window as any).__cameraEngine;return [target,tool].every(id=>e.solidBindings.get(`root/body:${id}`)?.group.visible===false)},{target:seed.base,tool:seed.tool})).toBe(true);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 // Surface picks toggle a complete volume, including its other faces.
 await clickWorld(page,[5,5,10]);await expect(rows().getByRole('switch',{checked:true})).toHaveCount(1);
 await clickWorld(page,[25,5,10]);await expect(rows().getByRole('switch',{checked:true})).toHaveCount(0);
 await expect(dialog.getByText('至少保留一个结果区域',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 // Excluded geometry remains pickable and can be selected back.
 await clickWorld(page,[5,5,10]);await expect(rows().getByRole('switch',{checked:true})).toHaveCount(1);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 const selectedRow=rows().getByRole('listitem').filter({has:page.getByRole('switch',{checked:true})});
 await selectedRow.getByRole('button',{name:/单独显示区域/}).click();
 await expect(selectedRow.getByRole('button',{name:/单独显示区域/})).toHaveAttribute('aria-pressed','true');
 await selectedRow.getByRole('button',{name:/单独显示区域/}).click();
 await page.screenshot({path:'../../../build/agent-check/boolean-regions/selected-region.png'});
 expect(analysisCalls).toBe(1);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const committed=await current(page,seed.id),feature=committed.part.features.at(-1),body=committed.part.bodies.find((b:{id:string})=>b.id===seed.base);
 expect(feature.booleanResult.mode).toBe('EXPLICIT');expect(feature.booleanResult.regions).toHaveLength(1);
 expect((await measuredArtifactVolume(page,committed.artifacts[body.geometryKey]))).toBeCloseTo(1000,5);
 await treeNavigator(page)(feature.name);
 await page.getByRole('treeitem').filter({hasText:feature.name}).first().dblclick();dialog=page.getByRole('dialog',{name:'编辑布尔',exact:true});
 await expect(page.locator('[data-boolean-regions="2"]')).toBeVisible();
 await expect(rows().getByRole('switch',{checked:true})).toHaveCount(1);
 await rows().getByRole('switch',{checked:false}).click();await expect(rows().getByRole('switch',{checked:true})).toHaveCount(2);
 await dialog.getByRole('button',{name:/取\s*消/}).click();await expect(dialog).toHaveCount(0);
 await expect(page.locator('[data-boolean-regions]')).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(committed.document.versionId);
 await treeNavigator(page)('');
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.features as {id:string}[]).some(f=>f.id===feature.id)).toBe(false);
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>((await current(page,seed.id)).part.features as {id:string}[]).some(f=>f.id===feature.id)).toBe(true);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();
 const reopened=await current(page,seed.id);expect(reopened.part.features.find((f:{id:string})=>f.id===feature.id).booleanResult).toEqual(feature.booleanResult);
 await page.screenshot({path:'../../../build/agent-check/boolean-regions/reopened.png'});expect(errors).toEqual([]);
});

test("Boolean lost region reselects in viewport and late analysis cannot reopen cancelled command",async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Boolean region repair acceptance');const id=v.document.id;
  const rectangle=async(x:number,y:number,w:number,h:number,length:number)=>{
   v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x,y},second:{x:x+w,y:y+h}}]});
   v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'NEW_BODY',length});return v.part!.features.at(-1)!;
  };
  const base=await rectangle(0,0,30,10,10),tool=await rectangle(10,-5,10,20,20);
  const cells=await api.analyzeBooleanRegions(id,{versionId:v.document.versionId,bodyId:base.bodyId!,tool:{bodyId:tool.bodyId!,featureId:tool.id},operation:'REMOVE'});
  v=await api.command(id,{type:'CREATE_BOOLEAN_FEATURE',bodyId:base.bodyId,operation:'REMOVE',tools:[{bodyId:tool.bodyId,featureId:tool.id}],booleanResult:{mode:'EXPLICIT',regions:cells.regions.filter(c=>c.eligible).map(c=>c.reference)}});
  const feature=v.part!.features.at(-1)!;
  let digest='';const visit=(n:any)=>{if(n.entityId===tool.id)digest=n.definitionDigest;(n.children??[]).forEach(visit)};visit(v.structureTree);
  v=await api.command(id,{type:'EDIT_FEATURE',targetId:tool.id,expectedFeatureDigest:digest,feature:{...tool,length:5}});
  return {id,head:v.document.versionId,base:base.bodyId!,feature};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await treeNavigator(page)(seed.feature.name!);
 await page.getByRole('treeitem').filter({hasText:seed.feature.name!}).first().dblclick();
 let dialog=page.getByRole('dialog',{name:'编辑布尔',exact:true});
 await expect(page.locator('[data-boolean-regions="1"]')).toBeVisible();
 const missing=dialog.getByRole('listitem').filter({hasText:'失效区域'});
 await expect(missing).toHaveCount(2);await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await dialog.getByRole('button',{name:'定位区域 1',exact:true}).click();
 await page.getByRole('button',{name:'适合窗口',exact:true}).click();
 await missing.first().getByRole('button',{name:/选择结果区域/}).click();
 await clickWorld(page,[5,5,10]);await expect(missing).toHaveCount(1);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await missing.getByRole('button',{name:/选择结果区域/}).click();
 await clickWorld(page,[5,5,10]);await expect(missing).toHaveCount(0);
 await expect(dialog.getByRole('list',{name:'结果区域列表'}).getByRole('switch',{checked:true})).toHaveCount(1);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.screenshot({path:'../../../build/agent-check/boolean-regions/repair-preview.png'});
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const repaired=await current(page,seed.id),feature=repaired.part.features.find((f:{id:string})=>f.id===seed.feature.id),body=repaired.part.bodies.find((b:{id:string})=>b.id===seed.base);
 expect(feature).toMatchObject({id:seed.feature.id,name:seed.feature.name,bodyId:seed.base});
 expect(feature.booleanResult.regions).toHaveLength(1);
 expect(feature.evaluationStatus??'').not.toMatch(/FAILED|BLOCKED/);
 expect((await measuredArtifactVolume(page,repaired.artifacts[body.geometryKey]))).toBeCloseTo(2500,5);
 // Delay the genuine response, then cancel before it is delivered.
 let release!:()=>void,received!:()=>void;
 const held=new Promise<void>(resolve=>{release=resolve}),arrived=new Promise<void>(resolve=>{received=resolve});
 await page.route('**/boolean-regions',async route=>{const response=await route.fetch();received();await held;try{await route.fulfill({response})}catch{/* browser cancelled the request */}});
 await page.getByRole('treeitem').filter({hasText:seed.feature.name!}).first().dblclick();dialog=page.getByRole('dialog',{name:'编辑布尔',exact:true});
 await arrived;await dialog.getByRole('button',{name:/取\s*消/}).click();release();
 await expect(dialog).toHaveCount(0);await expect(page.locator('[data-boolean-regions]')).toHaveCount(0);
 await page.waitForTimeout(350);await expect(page.locator('[data-feature-preview]')).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(repaired.document.versionId);expect(errors).toEqual([]);
});

test('sketch on a shelled outer cap keeps the actual support stage and draws in the viewport',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Shell outer face sketch');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'YZ'});const profile=v.part!.features.at(-1)!.id;
  const points=Array.from({length:6},(_,i)=>({x:30*Math.cos(i*Math.PI/3),y:30*Math.sin(i*Math.PI/3)})),ids=points.map(()=>crypto.randomUUID()),pointIds=points.map(()=>crypto.randomUUID());
  const entities=points.map((p,i)=>({type:'ADD_ENTITY',entity:{id:ids[i],kind:'LINE',role:'PROFILE',startPointId:pointIds[i],endPointId:pointIds[(i+1)%6],start:p,end:points[(i+1)%6]}}));
  const joins=points.map((_,i)=>({type:'ADD_CONSTRAINT',constraint:{id:crypto.randomUUID(),kind:'COINCIDENT',references:[{target:'ENTITY',entityId:ids[i],subElement:'END'},{target:'ENTITY',entityId:ids[(i+1)%6],subElement:'START'}]}}));
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:profile,operations:[...entities,...joins]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:profile,generator:'LINEAR_EXTRUDE',operation:'ADD',length:40});const base=v.part!.features.at(-1)!,a=v.artifacts![v.part!.bodies.find(b=>b.id===base.bodyId)!.geometryKey!];
  let opening;for(let n=1;n<=a.topology.faces;n++){const p=await api.getTopologyProperties(id,a.geometryKey,'FACE',n,v.document.versionId);if(p.persistentSelection!.creationEvidence.direction![2]<-.5){opening=p.persistentSelection;break}}
  if(!opening)throw Error('missing shell opening');
  v=await api.command(id,{type:'CREATE_MODIFY_FEATURE',feature:{type:'SHELL',bodyId:base.bodyId,length:1,selections:[{selection:opening,sourceVersionId:v.document.versionId}]}});
  return {id,base,shell:v.part!.features.at(-1)!,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);
 await expect.poll(async()=>{const p=await worldScreen(page,[40,4,4]);return page.evaluate(p=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect(),s=e.hitTest(p.x-r.x,p.y-r.y);return s?.kind},p)}).toBe('face');
 await clickWorld(page,[40,4,4]);await page.getByRole('button',{name:'草图',exact:true}).click();
 await expect(page.getByRole('button',{name:'退出草图',exact:true})).toBeVisible();
 await expect.poll(async()=>(await current(page,seed.id)).part.features.length).toBe(4);
 const sketch=(await current(page,seed.id)).part.features.at(-1);
 expect(sketch.sketch.support).toMatchObject({status:'CONNECTED',sourceFeatureId:seed.shell.id,persistentSelection:{anchor:{featureId:seed.base.id}},origin:[40,0,0]});
 await openCommand(page,'矩形');await clickWorld(page,[40,-3,-3]);await clickWorld(page,[40,3,3]);await page.keyboard.press('Escape');
 await expect.poll(async()=>(await current(page,seed.id)).part.features.find((f:any)=>f.id===sketch.id).sketch.entities.length).toBe(4);
 await openCommand(page,'退出草图');
 const revealTree=treeNavigator(page);await revealTree(sketch.name);await page.getByRole('treeitem').filter({hasText:sketch.name}).first().click();
 await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await ready(page,dialog);const head=(await current(page,seed.id)).document.versionId;
 await dialog.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);
 await openCommand(page,'拉伸');await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const result=await current(page,seed.id),child=result.part.features.at(-1);expect(child.evaluationStatus??'').not.toMatch(/FAILED|BLOCKED/);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(sketch.id);
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(child.id);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();const reopened=await current(page,seed.id);expect(reopened.part.features.find((f:any)=>f.id===sketch.id).sketch.support.status).toBe('CONNECTED');
 await page.screenshot({path:test.info().outputPath('shell-supported-sketch.png')});expect(errors).toEqual([]);
});


test("engineering Hole counterbore and countersink create, edit expressions and history",async({page},testInfo)=>{
 page.setDefaultTimeout(15_000);const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");let v=await api.createDocument("PART","Engineering Hole browser acceptance");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const profile=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:profile,operations:[{type:"ADD_RECTANGLE",first:{x:-20,y:-15},second:{x:20,y:15}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId:profile,generator:"LINEAR_EXTRUDE",operation:"ADD",length:20});const body=v.part!.activeBodyId;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:sketch,operations:[{type:"ADD_ENTITY",entity:{id:"p",kind:"POINT",role:"CONSTRUCTION",point:{x:-8,y:0}}},{type:"ADD_ENTITY",entity:{id:"q",kind:"POINT",role:"CONSTRUCTION",point:{x:8,y:0}}}]});return {id,body,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator("canvas")).toBeVisible();await page.getByRole("button",{name:"顶视图",exact:true}).click();const box=await page.locator("canvas").boundingBox();await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.wheel(0,700);
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]));
 const create=async(kind:string,x:number)=>{await openCommand(page,"孔");const d=page.getByRole("dialog",{name:"创建 孔",exact:true});await pickHolePoint(page,d,[x,0,20]);await d.getByText(kind,{exact:true}).click();await d.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill("2 mm * 2");await d.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill("8");await d.getByLabel(quantityLabel('沉孔直径','mm'),{exact:true}).fill("2 * 4 mm");return d;};
 let d=await create("圆柱沉孔",-8);await d.getByLabel(quantityLabel('沉孔深度','mm'),{exact:true}).fill("6 mm/2");await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath("counterbore-preview.png")});await d.getByRole("button",{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 d=await create("圆柱沉孔",-8);await d.getByLabel(quantityLabel('沉孔深度','mm'),{exact:true}).fill("6 mm/2");await ready(page,d);await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const bored=await current(page,seed.id),bore=bored.part.features.at(-1);expect(bore).toMatchObject({holeKind:"COUNTERBORE",diameter:4,recessDiameter:8,recessDepth:3});expect((await volume(bored))).toBeCloseTo(24000-68*Math.PI,5);
 d=await create("锥沉孔",8);await expect(d.getByLabel(quantityLabel('沉孔深度','mm'),{exact:true})).toHaveCount(0);await d.getByRole("combobox",{name:"锥面夹角（°）",exact:true}).fill("45 deg + 45 deg");await ready(page,d);await expect(d.locator(".command-field").filter({hasText:"锥段深度"})).toContainText("2 mm");await page.screenshot({path:testInfo.outputPath("countersink-preview.png")});await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const sunk=await current(page,seed.id),sink=sunk.part.features.at(-1);expect(sink).toMatchObject({holeKind:"COUNTERSINK",countersinkAngle:90});expect((await volume(sunk))).toBeCloseTo(24000-Math.PI*(68+32+32/3),5);
 const revealTree=treeNavigator(page);const edit=async(name:string)=>{await revealTree(name);await page.getByRole("treeitem").filter({hasText:name}).first().dblclick();const d=page.getByRole("dialog",{name:"编辑 孔",exact:true});await expect(d).toBeVisible();return d;};
 d=await edit(sink.name);await ready(page,d);await expect(d.getByRole("combobox",{name:"锥面夹角（°）",exact:true})).toHaveValue("45 deg + 45 deg");await d.getByLabel(quantityLabel('沉孔直径','mm'),{exact:true}).fill("3");await d.getByLabel(quantityLabel('沉孔直径','mm'),{exact:true}).press("Tab");await expect(d.getByRole("button",{name:confirmCommandName})).toBeDisabled();await expect(page.locator(".cad-operation-notification")).toContainText("大于");expect((await current(page,seed.id)).document.versionId).toBe(sunk.document.versionId);await d.getByRole("button",{name:/取\s*消/}).click();
 d=await edit(bore.name);await ready(page,d);await d.getByLabel(quantityLabel('沉孔深度','mm'),{exact:true}).fill("4 mm");await ready(page,d);await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const edited=await current(page,seed.id);expect(edited.part.features.find((f:any)=>f.id===bore.id)).toMatchObject({id:bore.id,recessDepth:4});
 await page.getByRole("button",{name:"撤销",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===bore.id).recessDepth).toBe(3)).toPass();await page.getByRole("button",{name:"重做",exact:true}).click();await expect(async()=>expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===bore.id).recessDepth).toBe(4)).toPass();await page.reload();await expect(page.locator("canvas")).toBeVisible();expect((await volume(await current(page,seed.id)))).toBeCloseTo((await volume(edited)),6);
 await revealTree("");await openCommand(page,"倒角");let chamferDialog=page.getByRole("dialog",{name:"创建 倒角",exact:true});
 const pickMouth=async()=>{
  await expect(chamferDialog.getByRole("group",{name:"边集",exact:true})).toBeVisible();
  const rim=[-8+4*Math.SQRT1_2,4*Math.SQRT1_2,20];
  await expect.poll(async()=>page.evaluate(({x,y})=>{
   const e=(window as any).__cameraEngine,canvas=e.renderer.domElement,box=canvas.getBoundingClientRect();
   return document.elementFromPoint(x,y)===canvas && e.hitTest(x-box.x,y-box.y)?.kind==='edge';
  },await worldScreen(page,rim))).toBe(true);
  await clickWorld(page,rim);
 };
 await pickMouth();await expect(chamferDialog.locator(".feature-pick-field").filter({hasText:"边集"}).getByText("1 项",{exact:true})).toBeVisible();await chamferDialog.getByRole("combobox").fill("0.2");await ready(page,chamferDialog);await chamferDialog.getByRole("button",{name:confirmCommandName}).click();await expect(chamferDialog).toHaveCount(0);
 const chamfer=(await current(page,seed.id)).part.features.at(-1);d=await edit(bore.name);await ready(page,d);await d.getByText("锥沉孔",{exact:true}).click();await d.getByRole("combobox",{name:"锥面夹角（°）",exact:true}).fill("90");await ready(page,d);await expect(d.getByRole("alert")).toContainText(`下游需要修复 · ${chamfer.name}`);await page.screenshot({path:testInfo.outputPath("hole-type-switch-repair-warning.png")});await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const failed=await current(page,seed.id);expect(failed.part.features.find((f:any)=>f.id===chamfer.id).evaluationStatus).toBe("FAILED");await revealTree(chamfer.name);await page.getByRole("treeitem").filter({hasText:chamfer.name}).first().dblclick();chamferDialog=page.getByRole("dialog",{name:"编辑 倒角",exact:true});await expect(page.locator(".cad-operation-notification")).toBeVisible();await chamferDialog.getByRole("button",{name:"选择边 1",exact:true}).click();await pickMouth();await ready(page,chamferDialog);await page.screenshot({path:testInfo.outputPath("countersink-mouth-chamfer-repair.png")});await chamferDialog.getByRole("button",{name:confirmCommandName}).click();await expect(chamferDialog).toHaveCount(0);
 expect((await current(page,seed.id)).part.features.find((f:any)=>f.id===chamfer.id).evaluationStatus).toBeFalsy();await page.reload();await expect(page.locator("canvas")).toBeVisible();expect(errors).toEqual([]);
});

for(const [holeKind,mode] of [['SIMPLE','CIRCULAR'],['COUNTERBORE','LINEAR'],['COUNTERSINK','MIRROR']] as const)test(`finite Hole ${holeKind} ${mode} tool picking and history`,async({page},testInfo)=>{
 page.setDefaultTimeout(20_000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async(kind)=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART',`Finite Hole ${kind} tool acceptance`);const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const base=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:base,operations:[{type:'ADD_RECTANGLE',first:{x:-40,y:-40},second:{x:40,y:40}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'p',kind:'POINT',role:'CONSTRUCTION',point:{x:-12,y:8}}},{type:'ADD_ENTITY',entity:{id:'q',kind:'POINT',role:'CONSTRUCTION',point:{x:-24,y:-15}}}]});const holes=[];
  for(const point of ['p','q']){v=await api.command(id,{type:'CREATE_SOLID_FEATURE',feature:{id:'',type:'HOLE',bodyId:v.part!.activeBodyId,operation:'REMOVE',extent:'BLIND',holeKind:kind,diameter:2,depth:5,recessDiameter:4,recessDepth:1.5,countersinkAngle:90,reversed:true,holePoint:{sketchId:sketch,reference:{target:'ENTITY',entityId:point,subElement:'POINT'}}}});holes.push(v.part!.features.at(-1)!)}
  return {id,holes,body:v.part!.activeBodyId,version:v.document.versionId};
 },holeKind);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await page.getByRole('button',{name:'顶视图',exact:true}).click();await worldScreen(page,[0,0,20]);
 const revealTree=treeNavigator(page),tree=(f:{id:string})=>page.locator(`[role=treeitem][data-tree-key$="feature:${f.id}"]`);
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey])) ?? NaN;
 const initial=await current(page,seed.id),unit=(128000-(await volume(initial)))/2;
 await openCommand(page,mode==='MIRROR'?'镜像':'阵列');let d=page.getByRole('dialog',{name:mode==='MIRROR'?'创建镜像':'创建阵列',exact:true});
 await revealTree(seed.holes[0].name!);await tree(seed.holes[0]).click();await expect(d.getByRole('group',{name:'种子',exact:true})).toContainText(seed.holes[0].name!);
 if(mode==='MIRROR'){
  // Small hole mouths may hit an edge within the screen-space pick tolerance; both identify the same authoritative tool.
  await ready(page,d);let hit:{x:number;y:number}|undefined;await expect.poll(async()=>{hit=await page.evaluate(id=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();for(let y=30;y<r.height-25;y+=3)for(let x=30;x<r.width-25;x+=3){if(document.elementFromPoint(r.x+x,r.y+y)!==e.renderer.domElement)continue;const h=e.hitTest(x,y);if((h?.kind==='face'||h?.kind==='edge')&&h.associatedFeatureIds?.includes(id))return {x:r.x+x,y:r.y+y}}},seed.holes[1].id);return !!hit}).toBeTruthy();await page.mouse.click(hit!.x,hit!.y);await expect(d.getByRole('group',{name:'种子',exact:true})).toContainText('2 项');
  await d.getByRole('button',{name:'选择镜像平面',exact:true}).click();await revealTree('YZ');await page.getByRole('treeitem').filter({has:page.getByText('YZ Plane',{exact:true})}).last().click();
 }else{
  await d.getByRole('combobox',{name:'数量',exact:true}).fill('3');
  if(mode==='LINEAR'){
   await d.getByRole('button',{name:'选择方向',exact:true}).click();
   await revealTree('X Axis');await page.getByRole('treeitem').filter({has:page.getByText('X Axis',{exact:true})}).last().click();
  }
  if(mode==='CIRCULAR')await d.getByLabel('阵列方式').getByText('圆周',{exact:true}).click();else await d.getByRole('combobox',{name:'间距 / 跨度 (mm)',exact:true}).fill('12');
 }
 await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await page.screenshot({path:testInfo.outputPath(`${holeKind}-${mode}-preview.png`)});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 let saved=await current(page,seed.id);const pattern=saved.part.features.at(-1);expect(pattern).toMatchObject({type:'SOLID_PATTERN',operation:'REMOVE',pattern:{sourceKind:'GENERATOR_TOOL',source:{featureId:seed.holes[0].id}}});expect((await volume(saved))).toBeCloseTo(128000-4*unit,5);
 if(mode==='LINEAR'){
  // A downstream mouth chamfer is actually picked, invalidated by count, and explicitly repaired.
  await revealTree('');await openCommand(page,'倒角');d=page.getByRole('dialog',{name:'创建 倒角',exact:true});await clickWorld(page,[12+2*Math.SQRT1_2,8+2*Math.SQRT1_2,20]);await expect(d.getByRole('group',{name:'边集',exact:true})).toContainText('1 项');await d.getByRole('combobox',{name:quantityLabel('距离','mm'),exact:true}).fill('0.1');await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const child=(await current(page,seed.id)).part.features.at(-1);
  const editPattern=async()=>{await revealTree(pattern.name);await tree(pattern).dblclick();const dialog=page.getByRole('dialog',{name:'编辑阵列',exact:true});await expect(dialog).toBeVisible();await dialog.getByRole('combobox',{name:'数量',exact:true}).fill('2');await ready(page,dialog);await expect(dialog.getByRole("alert")).toContainText(`下游需要修复 · ${child.name}`);await dialog.getByRole('combobox',{name:'数量',exact:true}).fill('0');await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();await dialog.getByRole('combobox',{name:'数量',exact:true}).fill('2');await ready(page,dialog);return dialog};
  const head=(await current(page,seed.id)).document.versionId;d=await editPattern();await d.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);
  d=await editPattern();await page.screenshot({path:testInfo.outputPath('pattern-count-downstream-repair.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);saved=await current(page,seed.id);expect(saved.part.features.find((f:any)=>f.id===child.id).evaluationStatus).toBe('FAILED');expect(saved.part.features.find((f:any)=>f.id===pattern.id).evaluationStatus).toBeFalsy();
  await revealTree(child.name);await tree(child).dblclick();d=page.getByRole('dialog',{name:'编辑 倒角',exact:true});await expect(page.locator(".cad-operation-notification")).toBeVisible();await d.getByRole('button',{name:'选择边 1',exact:true}).click();await clickWorld(page,[2*Math.SQRT1_2,8+2*Math.SQRT1_2,20]);await ready(page,d);await page.screenshot({path:testInfo.outputPath('pattern-member-explicit-mouth-repair.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);saved=await current(page,seed.id);expect(saved.part.features.find((f:any)=>f.id===child.id).evaluationStatus).toBeFalsy();expect(saved.part.features.find((f:any)=>f.id===child.id).selections[0].selection.anchor.outputSlot).toMatch(/^MEMBER\/1\//);
 }
 if(mode==='MIRROR'){
  // Copy only the first mirror's newly generated tools, preserving the subtractive sign.
  await revealTree('');await openCommand(page,'镜像');d=page.getByRole('dialog',{name:'创建镜像',exact:true});await revealTree(pattern.name);await tree(pattern).click();await d.getByRole('button',{name:'选择镜像平面',exact:true}).click();await revealTree('XZ');await page.getByRole('treeitem').filter({has:page.getByText('XZ Plane',{exact:true})}).last().click();await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);saved=await current(page,seed.id);expect((await volume(saved))).toBeCloseTo(128000-6*unit,5);
 }
 const final=await current(page,seed.id),last=final.part.features.at(-1);await revealTree('');await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).document.versionId).not.toBe(final.document.versionId);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await volume(await current(page,seed.id)))).toBeCloseTo((await volume(final)),6);await page.reload();await expect(page.locator('canvas')).toBeVisible();const reopened=await current(page,seed.id);expect(reopened.part.features.at(-1)).toEqual(last);expect((await volume(reopened))).toBeCloseTo((await volume(final)),6);expect(errors).toEqual([]);
});

async function enterLiveSketch(page:Page,seed:{id:string;sketch:string;sketchName?:string}){
 page.setDefaultTimeout(15000);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 const sketchName=seed.sketchName??"Sketch.1";
 await treeNavigator(page)(sketchName);await page.getByRole("treeitem").filter({hasText:sketchName}).first().dblclick();await treeNavigator(page)("");
 await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().activeSketchID})).toBe(seed.sketch);const observing=worldScreen(page,[0,0,0]);await page.getByRole('button',{name:'正对草图平面',exact:true}).click();await observing;
 // A route can expose the previous viewport probe until the new scene is installed.
 await expect.poll(()=>page.evaluate(id=>{const e=(window as any).__cameraEngine;return e?.renderer.domElement===document.querySelector('canvas')&&e.activeSketchID===id&&!e.pendingVisualSnapshot&&!e.sketchReceipt&&!e.sketchCommitPending},seed.sketch)).toBe(true);
 await page.getByRole('button',{name:'正对草图平面',exact:true}).click();await worldScreen(page,[0,0,0]);
}
async function settleLiveSketch(page:Page){
 await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return !!e&&e.renderer.domElement===document.querySelector('canvas')&&!e.pendingVisualSnapshot&&!e.sketchCommitPending&&!e.sketchReceipt})).toBe(true);
}
async function clickReadySketchWorld(page:Page,point:number[]){await settleLiveSketch(page);await clickWorld(page,point);}
async function openSketchCommand(page:Page,name:string){await settleLiveSketch(page);await openCommand(page,name);}
async function sketchView(page:Page,id:string){const v=await current(page,id);return {v,s:v.part.features.find((f:any)=>f.sketch).sketch};}

test('sketch drawing stays pointer based and categories separate solid generation',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Simple sketch workflow');const id=v.document.id;v=await api.command(id,{type:'CREATE_PARAMETER',name:'thickness',value:4,unit:'mm'});v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});return {id,sketch:v.part!.features.at(-1)!.id,head:v.document.versionId}});
 await enterLiveSketch(page,seed);
 for(const label of ['草图','参数与接口','视图'])await expect(page.getByRole('tab',{name:label,exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'测量',exact:true})).toHaveCount(0);
 const dimension=page.getByRole('button',{name:'智能尺寸',exact:true});
 for(let i=0;i<5&&!await dimension.isVisible();i++)await page.getByRole('button',{name:'下一页命令',exact:true}).click();
 await expect(dimension).toBeVisible();await expect(page.getByRole('tab',{name:'草图',exact:true})).toHaveAttribute('aria-selected','true');
 await page.getByRole('tab',{name:'参数与接口',exact:true}).click();await expect(page.getByRole('button',{name:'参数与公式',exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'草图',exact:true}).click();await expect(page.getByRole('button',{name:'拉伸',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'搜索工具',exact:true}).click();const search=page.getByRole('dialog',{name:'搜索工具',exact:true});await search.getByRole('textbox').fill('拉伸');await expect(search.locator('strong',{hasText:/^拉伸$/})).toHaveCount(0);await page.keyboard.press('Escape');
 await openSketchCommand(page,'矩形');await clickReadySketchWorld(page,[0,0,0]);const cursor=await worldScreen(page,[40,20,0]);await page.mouse.move(cursor.x,cursor.y);
 await expect(page.getByRole('combobox',{name:'宽度',exact:true})).toHaveCount(0);await expect(page.getByRole('combobox',{name:'高度',exact:true})).toHaveCount(0);await page.keyboard.type('999');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.mouse.click(cursor.x,cursor.y);
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);await settleLiveSketch(page);
 await openSketchCommand(page,'圆');await clickReadySketchWorld(page,[10,10,0]);const radius=await worldScreen(page,[12.5,10,0]);await page.mouse.move(radius.x,radius.y);await expect(page.getByRole('combobox',{name:'半径',exact:true})).toHaveCount(0);await page.mouse.click(radius.x,radius.y);
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(5);await settleLiveSketch(page);
 const saved=await sketchView(page,seed.id);expect(saved.s.constraints.filter((c:any)=>['LENGTH','ANGLE','HORIZONTAL_DISTANCE','VERTICAL_DISTANCE','RADIUS'].includes(c.kind))).toHaveLength(0);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'退出草图',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.activeSketchID)).toBeUndefined();
 for(const label of ['实体','测量','参数与接口','视图'])await expect(page.getByRole('tab',{name:label,exact:true})).toBeVisible();await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await ready(page,dialog);await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('2 deg');await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).press('Tab');await expect(dialog.getByRole('alert')).toContainText('长度仅支持');await expect(page.locator('.cad-operation-notification')).toHaveCount(0);await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('thickness');await ready(page,dialog);await expect(dialog.getByRole('alert')).toHaveCount(0);await expect(page.locator('.cad-operation-notification')).toHaveCount(0);await expect(dialog.getByRole('switch',{name:'显示尺寸手柄',exact:true})).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(saved.v.document.versionId);await page.screenshot({path:testInfo.outputPath('simple-sketch-extrusion.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const final=await current(page,seed.id);expect(final.part.features.at(-1).length).toBe(4);expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies[0].geometryKey]))).toBeGreaterThan(3000);expect(errors).toEqual([]);
});

test('linked sketch offset creates with an expression, edits and detaches through the actual tree',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Linked offset acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_PARAMETER',name:'wall',value:2,unit:'mm'});v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'outer',kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:10}}]});return {id,sketch,head:v.document.versionId}});
 await enterLiveSketch(page,seed);await clickReadySketchWorld(page,[10,0,0]);await openSketchCommand(page,'偏移');await expect(page.getByRole('dialog',{name:'搜索工具',exact:true})).toHaveCount(0);await expect(page.locator('canvas')).toBeFocused();await page.keyboard.press('Enter');
 const distance=page.getByRole('combobox',{name:'距离 (mm)',exact:true});await expect(distance).toBeVisible();await distance.fill('wall');
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.sketchCommandState?.preview)).toBe('authoritative');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.keyboard.press('Enter');
 await expect.poll(async()=>(await current(page,seed.id)).part.features[0].sketch.offsets?.length).toBe(1);await settleLiveSketch(page);
 const first=await current(page,seed.id),output=first.sketchDerivedEntities[seed.sketch][0];expect(output.radius).toBe(8);
 await treeNavigator(page)('关联偏移');await page.getByRole('treeitem').filter({hasText:'关联偏移'}).last().dblclick();
 const dialog=page.getByRole('dialog',{name:'编辑关联偏移',exact:true});await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.commandPreview?.children.length??0)).toBe(2);await expect(dialog.getByRole('combobox',{name:'偏移距离',exact:true})).toHaveValue('wall');const editDistance=dialog.getByRole('combobox',{name:'偏移距离',exact:true});await editDistance.fill('wall + 1 mm');await editDistance.blur();await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.commandPreview?.children.length??0)).toBe(2);await page.screenshot({path:testInfo.outputPath('linked-offset-edit.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const changed=await current(page,seed.id);expect(changed.sketchDerivedEntities[seed.sketch][0]).toMatchObject({id:output.id,radius:7});
 await settleLiveSketch(page);await treeNavigator(page)('关联偏移');await page.getByRole('treeitem').filter({hasText:'关联偏移'}).last().dblclick();await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'解除关联',exact:true}).click();await expect(dialog).toHaveCount(0);
 const detached=await current(page,seed.id);expect(detached.part.features[0].sketch.offsets??[]).toHaveLength(0);expect(detached.part.features[0].sketch.entities.find((e:any)=>e.id===output.id)).toMatchObject({radius:7});expect(errors).toEqual([]);
});

test('direction inference is visible and optional, and sketch diagnostics locate and suppress its formal relation',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch direction and diagnostics');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'profile',kind:'CIRCLE',role:'PROFILE',center:{x:25,y:20},radius:10}}]});return {id,sketch,head:v.document.versionId}});
 await enterLiveSketch(page,seed);await openSketchCommand(page,'直线');await clickReadySketchWorld(page,[-20,-10,0]);let end=await worldScreen(page,[0,-9.9,0]);await page.mouse.move(end.x,end.y);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.sketchCommandState?.role)).toContain('推断：水平');await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.sketchCommandState?.preview)).toBe('authoritative');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.keyboard.press('Enter');
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.some((c:any)=>c.kind==='HORIZONTAL')).toBe(true);await settleLiveSketch(page);
 const saved=await sketchView(page,seed.id),relation=saved.s.constraints.find((c:any)=>c.kind==='HORIZONTAL'),lineId=relation.references[0].entityId;
 expect(saved.s.constraints.some((c:any)=>c.kind==='POINT_ON_OBJECT'&&c.references[1].target==='SKETCH_Y_AXIS')).toBe(true);
 await openSketchCommand(page,'草图诊断');const panel=page.getByRole('dialog',{name:/^草图诊断 ·/});await expect(panel).toBeVisible();const index=saved.s.solve.components.findIndex((component:any)=>component.entityIds.includes(lineId));await panel.getByRole('tab',{name:'自由度',exact:true}).click();const component=panel.locator('.ant-table-row').filter({hasText:`分量 ${index+1}`});await component.click();expect((await current(page,seed.id)).document.versionId).toBe(saved.v.document.versionId);await component.getByRole('button',{name:'定位',exact:true}).click();
 await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selections.map((s:any)=>s.entityId)})).toContain(lineId);
 await panel.getByRole('tab',{name:'全部约束',exact:true}).click();let row=panel.locator(`.ant-table-row[data-row-key="${relation.id}"]`);await row.getByRole('button',{name:'停用',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id===relation.id).suppressed).toBe(true);await expect.poll(async()=>(await sketchView(page,seed.id)).s.solve.degreesOfFreedom).toBe(saved.s.solve.degreesOfFreedom+1);
 await row.getByRole('button',{name:'启用',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.solve.degreesOfFreedom).toBe(saved.s.solve.degreesOfFreedom);await page.screenshot({path:testInfo.outputPath('sketch-dof-and-relation.png')});await panel.getByRole('button',{name:'关闭',exact:true}).click();await settleLiveSketch(page);
 await openSketchCommand(page,'直线');await clickReadySketchWorld(page,[-20,-20,0]);end=await worldScreen(page,[0,-19.9,0]);await page.mouse.move(end.x,end.y);await page.getByRole('button',{name:'工具选项',exact:true}).click();const options=page.getByRole('dialog',{name:'工具选项',exact:true});await options.getByRole('combobox',{name:'方向约束推断',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('关闭',{exact:true}).click();await page.getByRole('button',{name:'工具选项',exact:true}).click();await page.getByRole('status',{name:'当前草图动作',exact:true}).getByRole('button',{name:/创\s*建/}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);const next=(await sketchView(page,seed.id)).s.constraints.filter((c:any)=>!saved.s.constraints.some((prior:any)=>prior.id===c.id));
 expect(next).toMatchObject([{kind:'POINT_ON_OBJECT',references:[{subElement:'END'},{target:'SKETCH_Y_AXIS'}]}]);expect(errors).toEqual([]);
});

test('associated next termination edits signed offsets, cancels and commits one Feature',async({page},testInfo)=>{
 page.setDefaultTimeout(15000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Next termination acceptance');const id=v.document.id;
  const rect=async(a:number[],b:number[])=>{v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:a[0],y:a[1]},second:{x:b[0],y:b[1]}}]});return sketch;};
  const stock=await rect([-10,-10],[10,10]);v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:stock,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});const profile=await rect([-1,-1],[1,1]);v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:profile,generator:'LINEAR_EXTRUDE',operation:'REMOVE',length:5});return {id,feature:v.part!.features.at(-1)!,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 const configure=async()=>{await treeNavigator(page)(seed.feature.name!);await page.getByRole('treeitem').filter({hasText:seed.feature.name!}).first().dblclick();const d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);await chooseExtent(d,'下一面');await expect(d.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveCount(0);await d.getByText('更多参数',{exact:true}).click();await d.getByLabel(quantityLabel('起始偏移','mm'),{exact:true}).fill('1 cm / 5');await d.getByLabel(quantityLabel('终止偏移','mm'),{exact:true}).fill('-3 mm');await ready(page,d);return d;};
 let d=await configure();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await d.getByRole('button',{name:/取\s*消/}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 d=await configure();await page.screenshot({path:testInfo.outputPath('next-termination-offsets.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 let final=await current(page,seed.id),feature=final.part.features.find((f:any)=>f.id===seed.feature.id);expect(feature).toMatchObject({extent:'TO_NEXT',startOffset:2,endOffset:-3});expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies[0].geometryKey]))).toBeCloseTo(7940,5);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.feature.id).extent??'FINITE').toBe('FINITE');await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.find((f:any)=>f.id===seed.feature.id).extent).toBe('TO_NEXT');
 await page.reload();await expect(page.locator('canvas')).toBeVisible();expect(errors).toEqual([]);
});

test('surface termination picks an upstream cylinder and edits its directed end offset',async({page},testInfo)=>{
 page.setDefaultTimeout(15000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Surface termination viewport');const id=v.document.id;
  const rect=async(a:number[],b:number[])=>{v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:a[0],y:a[1]},second:{x:b[0],y:b[1]}}]});return sketch;};
  const profile=await rect([0,0],[20,10]),axis=v.part!.features.at(-1)!.sketch!.entities.find((e:any)=>e.start?.y===0&&e.end?.y===0)!.id;v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:profile,generator:'REVOLVE',operation:'ADD',angle:360,axisEntityId:`SKETCH_LINE:${profile}:${axis}`});const source=v.part!.features.at(-1)!,key=v.part!.bodies[0].geometryKey!;let selection;
  for(let local=1;local<=v.artifacts[key].topology.faces;local++){const face=await api.getTopologyProperties(id,key,'FACE',local,v.document.versionId);if(face.geometryType==='CYLINDER'){selection=face.persistentSelection;break;}}if(!selection)throw Error('cylinder source not found');const target={selection,sourceVersionId:v.document.versionId,sourceFeatureId:source.id};
  v=await api.command(id,{type:'CREATE_BODY'});const sketch=await rect([2,-2],[4,2]);v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'Start',origin:[0,0,-20],normal:[0,0,1],uDirection:[1,0,0]});v=await api.command(id,{type:'REASSIGN_SKETCH_SUPPORT',sketchId:sketch,datumPlaneId:v.part!.datumPlanes.at(-1)!.id,versionId:v.document.versionId});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',extent:'TO_SURFACE',terminationSurface:target});return {id,source,feature:v.part!.features.at(-1)!,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,0,0]);await treeNavigator(page)(seed.feature.name!);await page.getByRole('treeitem').filter({hasText:seed.feature.name!}).first().dblclick();const d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);
 await chooseExtent(d,'长度');await ready(page,d);await chooseExtent(d,'曲面');await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await expect(async()=>{await clickWorld(page,[12,0,10]);await expect(d.getByText('已选择上游实体曲面',{exact:true})).toBeVisible({timeout:1000});}).toPass({timeout:20000});await expect(page.getByText(/几何显示加载失败/)).toHaveCount(0);await d.getByLabel(quantityLabel('终止偏移','mm'),{exact:true}).fill('2 mm');await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:testInfo.outputPath('cylindrical-termination-pick.png')});
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const final=await current(page,seed.id),feature=final.part.features.find((f:any)=>f.id===seed.feature.id),volume=176-2*(2*Math.sqrt(96)+100*Math.asin(.2));expect(feature).toMatchObject({extent:'TO_SURFACE',endOffset:2});expect(feature.terminationSurface.selection.anchor.featureId).toBe(seed.source.id);expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies.find((b:any)=>b.id===feature.bodyId).geometryKey]))).toBeCloseTo(volume,5);
 await treeNavigator(page)(feature.name);await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();await ready(page,d);
 await chooseExtent(d,"长度");await d.getByLabel(quantityLabel("长度","mm"),{exact:true}).fill("3");
 await d.getByRole("switch",{name:"反向",exact:true}).click();
 await d.getByRole("combobox",{name:"第二侧",exact:true}).click();
 await page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").getByText("曲面",{exact:true}).click();
 await expect(async()=>{await clickWorld(page,[12,0,10]);await expect(d.getByText("已选择上游实体曲面",{exact:true})).toBeVisible({timeout:900})}).toPass({timeout:15000});
 await d.getByLabel(quantityLabel("第二侧偏移","mm"),{exact:true}).fill("2");
 await ready(page,d);await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const reverse=await current(page,seed.id),updated=reverse.part.features.find((f:any)=>f.id===feature.id);
 expect(updated).toMatchObject({extent:"FINITE",length:3,oppositeExtent:"TO_SURFACE",oppositeOffset:2});
 expect(updated.oppositeSurface.selection.anchor.featureId).toBe(seed.source.id);
 expect(updated.terminationSurface).toBeUndefined();
 expect(await measuredArtifactVolume(page,reverse.artifacts[reverse.part.bodies.find((b:any)=>b.id===feature.bodyId).geometryKey])).toBeCloseTo(volume+24,5);
 expect(errors).toEqual([]);
});

test('thin extrusion selects an open chain in the viewport and preserves its quantity history',async({page},testInfo)=>{
 page.setDefaultTimeout(15000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Thin viewport chain');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'LINE',role:'PROFILE',start:{x:-10,y:-10},end:{x:10,y:-10}}},{type:'ADD_ENTITY',entity:{id:'b',kind:'LINE',role:'PROFILE',start:{x:10,y:-10},end:{x:10,y:10}}},{type:'ADD_CONSTRAINT',constraint:{id:'join',kind:'COINCIDENT',references:[{target:'ENTITY',entityId:'a',subElement:'END'},{target:'ENTITY',entityId:'b',subElement:'START'}]}}]});return {id,sketch,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,0,0]);await page.getByRole('button',{name:'顶视图',exact:true}).click();
 const configure=async()=>{
  await openCommand(page,'拉伸');const d=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await d.getByText('更多参数',{exact:true}).click();await d.getByRole('switch',{name:'启用薄壁',exact:true}).check();await d.getByText('选择线链',{exact:true}).click();await d.getByText('对称总厚度',{exact:true}).click();await d.getByLabel(quantityLabel('薄壁厚度','mm'),{exact:true}).fill('1 cm / 5');await d.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('5 mm');await d.getByRole('button',{name:'选择薄壁线链',exact:true}).click();
  await clickWorld(page,[0,-10,0]);await clickWorld(page,[10,0,0]);await expect(d.getByRole('group',{name:'薄壁线链',exact:true})).toContainText('2 项');await ready(page,d);return d;
 };
 let d=await configure();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await d.getByRole('button',{name:/取\s*消/}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 d=await configure();await page.screenshot({path:testInfo.outputPath('thin-open-chain-preview.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);let v=await current(page,seed.id);const feature=v.part.features.at(-1),body=feature.bodyId;expect(feature.thinWall).toMatchObject({input:'CHAINS',mode:'SYMMETRIC',thickness:2});expect(new Set(feature.thinWall.entityIds)).toEqual(new Set(['a','b']));const volume=async (view:any)=>(await measuredArtifactVolume(page,view.artifacts[view.part.bodies.find((b:any)=>b.id===body).geometryKey]));expect((await volume(v))).toBeCloseTo(400,5);
 await treeNavigator(page)(feature.name!);await page.getByRole('treeitem').filter({hasText:feature.name!}).first().dblclick();d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);await expect(d.getByLabel(quantityLabel('薄壁厚度','mm'),{exact:true})).toHaveValue('1 cm / 5');await d.getByLabel(quantityLabel('薄壁厚度','mm'),{exact:true}).fill('3 mm');await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);await expect.poll(async()=>(await volume(await current(page,seed.id)))).toBeCloseTo(600,5);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await volume(await current(page,seed.id)))).toBeCloseTo(400,5);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await volume(await current(page,seed.id)))).toBeCloseTo(600,5);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect(errors).toEqual([]);
});

test('an unfinished sketch exposes independent verified regions for viewport extrusion',async({page},testInfo)=>{
 await login(page);const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Partial profile viewport workflow');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'outer',kind:'CIRCLE',role:'PROFILE',center:{x:-15,y:15},radius:7}},{type:'ADD_ENTITY',entity:{id:'hole',kind:'CIRCLE',role:'PROFILE',center:{x:-15,y:15},radius:3}},{type:'ADD_ENTITY',entity:{id:'unfinished',kind:'LINE',role:'PROFILE',start:{x:10,y:5},end:{x:25,y:15}}}]});return {id,sketch,head:v.document.versionId}});
 const initial=await current(page,seed.id);expect(initial.sketchAnalyses[seed.sketch].status).toBe('OPEN');expect(initial.sketchAnalyses[seed.sketch].geometryVerified).toBe(true);
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await expect(dialog.getByRole('radio',{name:/选定区域/})).toBeChecked();
 await clickWorld(page,[-10,15,0]);
 await expect(dialog.locator('.feature-pick-field').filter({hasText:'轮廓'}).getByText('1 项',{exact:true})).toBeVisible();
 await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('5 mm');await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:testInfo.outputPath('unfinished-sketch-selected-region.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const final=await current(page,seed.id);expect(final.part.features.at(-1).profileSelection.regionIds).toHaveLength(1);expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies[0].geometryKey]))).toBeCloseTo(5*Math.PI*(49-9),5);
});

test('a solid draft creates and edits its input sketch then resumes against the latest revision',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');const v=await api.createDocument('PART','Nested sketch feature workflow');return {id:v.document.id,head:v.document.versionId}});
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'拉伸');let d=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await d.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('3 mm * 2');await d.getByRole('button',{name:'新建草图',exact:true}).click();
 let support=page.getByRole('dialog',{name:'创建草图',exact:true});await expect(support).toBeVisible();await support.getByRole('button',{name:/取\s*消/}).click();await expect(d).toBeVisible();await expect(d.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveValue('3 mm * 2');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await d.getByRole('button',{name:'新建草图',exact:true}).click();support=page.getByRole('dialog',{name:'创建草图',exact:true});await treeNavigator(page)('XY');await page.getByRole('treeitem').filter({has:page.getByText('XY Plane',{exact:true})}).last().click();await expect(support.getByRole('button',{name:confirmCommandName})).toBeEnabled();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await support.getByRole('button',{name:confirmCommandName}).click();await expect(support).toHaveCount(0);
 const created=await sketchView(page,seed.id),sketch=created.v.part.features.find((f:any)=>f.sketch).id;await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>((window as any).__cameraEngine)?.activeSketchID)).toBe(sketch);await treeNavigator(page)('');await page.getByRole('button',{name:'正对草图平面',exact:true}).click();await worldScreen(page,[0,0,0]);
 await openSketchCommand(page,'矩形');await clickReadySketchWorld(page,[0,0,0]);const corner=await worldScreen(page,[40,30,0]);await page.mouse.move(corner.x,corner.y);await page.mouse.click(corner.x,corner.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);await settleLiveSketch(page);
 await page.getByRole('button',{name:'退出草图',exact:true}).click();await expect(d).toBeVisible();await expect(d.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveValue('3 mm * 2');await ready(page,d);await page.screenshot({path:testInfo.outputPath('nested-input-resumed.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const accepted=await current(page,seed.id),feature=accepted.part.features.at(-1);const rectangleLines=accepted.part.features.find((f:any)=>f.sketch).sketch.entities;const xs=rectangleLines.flatMap((e:any)=>[e.start.x,e.end.x]),ys=rectangleLines.flatMap((e:any)=>[e.start.y,e.end.y]),area=(Math.max(...xs)-Math.min(...xs))*(Math.max(...ys)-Math.min(...ys));expect(area).toBeGreaterThan(1100);expect((await measuredArtifactVolume(page,accepted.artifacts[accepted.part.bodies[0].geometryKey]))).toBeCloseTo(6*area,5);
 await treeNavigator(page)(feature.name);await page.getByRole('treeitem').filter({hasText:feature.name}).first().dblclick();d=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,d);await d.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('10 mm');await d.getByRole('button',{name:'编辑草图',exact:true}).click();await expect(d).toHaveCount(0);await treeNavigator(page)('');await page.getByRole('button',{name:'正对草图平面',exact:true}).click();await worldScreen(page,[0,0,0]);
 await openSketchCommand(page,'圆');await clickReadySketchWorld(page,[15,15,0]);const radius=await worldScreen(page,[17,15,0]);await page.mouse.move(radius.x,radius.y);await page.mouse.click(radius.x,radius.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(5);await settleLiveSketch(page);const changed=(await current(page,seed.id)).document.versionId;
 await page.getByRole('button',{name:'退出草图',exact:true}).click();await expect(d).toBeVisible();await expect(d.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveValue('10 mm');await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(changed);await d.getByRole('button',{name:/取\s*消/}).click();const cancelled=await current(page,seed.id);expect(cancelled.part.features.at(-1).length).toBe(6);expect(cancelled.part.features.find((f:any)=>f.sketch).sketch.entities).toHaveLength(5);expect((await measuredArtifactVolume(page,cancelled.artifacts[cancelled.part.bodies[0].geometryKey]))).toBeCloseTo(6*(area-Math.PI*cancelled.part.features.find((f:any)=>f.sketch).sketch.entities.find((e:any)=>e.kind==='CIRCLE').radius**2),5);expect(errors).toEqual([]);
});

test('an existing first generator creates a replacement input before itself and resumes its draft',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Replace first generator input');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const original=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:original,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:original,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});return {id,original,feature:v.part!.features.at(-1)!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(seed.feature.name!);await page.getByRole('treeitem').filter({hasText:seed.feature.name!}).first().dblclick();
 const dialog=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,dialog);await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('15 mm * 2');await dialog.getByRole('button',{name:'新建草图',exact:true}).click();
 const support=page.getByRole('dialog',{name:'创建草图',exact:true});await expect(support).toBeVisible();await treeNavigator(page)('XY');await page.getByRole('treeitem').filter({has:page.getByText('XY Plane',{exact:true})}).last().click();await expect(support.getByRole('button',{name:confirmCommandName})).toBeEnabled();await support.getByRole('button',{name:confirmCommandName}).click();await expect(support).toHaveCount(0);
 const created=await current(page,seed.id),sketch=created.part.features.find((f:any)=>f.sketch&&f.id!==seed.original);expect(created.part.features.at(-1).id).toBe(seed.feature.id);
 await worldScreen(page,[0,0,0]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.activeSketchID)).toBe(sketch.id);await treeNavigator(page)('');await page.getByRole('button',{name:'正对草图平面',exact:true}).click();await worldScreen(page,[0,0,0]);await settleLiveSketch(page);
 await openSketchCommand(page,'圆');await clickReadySketchWorld(page,[0,0,0]);const edge=await worldScreen(page,[5,0,0]);await page.mouse.move(edge.x,edge.y);await page.mouse.click(edge.x,edge.y);await expect.poll(async()=>(await current(page,seed.id)).part.features.find((f:any)=>f.id===sketch.id).sketch.entities.length).toBe(1);await settleLiveSketch(page);
 await page.getByRole('button',{name:'退出草图',exact:true}).click();await expect(dialog).toBeVisible();await expect(dialog.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveValue('15 mm * 2');await ready(page,dialog);await page.screenshot({path:testInfo.outputPath('existing-generator-replacement-input.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const final=await current(page,seed.id),feature=final.part.features.find((f:any)=>f.id===seed.feature.id);expect(feature.profile).toBe(sketch.id);expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies[0].geometryKey]))).toBeCloseTo(30*Math.PI*final.part.features.find((f:any)=>f.id===sketch.id).sketch.entities[0].radius**2,5);
 const profile=async()=> (await pollPart(page,seed.id))?.features.find((f:any)=>f.id===seed.feature.id).profile;
 await page.getByRole('button',{name:'撤销',exact:true}).click();
 await expect.poll(profile).toBe(seed.original);
 await page.getByRole('button',{name:'重做',exact:true}).click();
 await expect.poll(profile).toBe(sketch.id);
 expect(errors).toEqual([]);
});

test('historical revolve uses the insertion prefix and preserves the downstream sketch',async({page},testInfo)=>{
 page.setDefaultTimeout(15000);await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Historical revolve workflow');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const original=v.part!.features[0].id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:original,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:original,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});const base=v.part!.features.at(-1)!;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'YZ'});const tail=v.part!.features.at(-1)!.id;const input=await api.getFeatureInput(id,{versionId:v.document.versionId,afterFeatureId:base.id,bodyId:base.bodyId});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XZ',afterFeatureId:base.id,bodyId:base.bodyId,versionId:v.document.versionId,geometryKey:input.artifact.geometryKey});const source=v.part!.features.find(f=>f.sketch&&f.id!==original&&f.id!==tail)!;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:source.id,operations:[{type:'ADD_RECTANGLE',first:{x:2,y:0},second:{x:4,y:10}},{type:'ADD_ENTITY',entity:{id:'revolve-axis',kind:'LINE',role:'CONSTRUCTION',start:{x:0,y:0},end:{x:0,y:30}}}]});return {id,base,source,tail};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,0,5]);await treeNavigator(page)(seed.source.name!);await page.getByRole('treeitem').filter({hasText:seed.source.name!}).first().click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:/^在此步骤后插入/}).hover();await page.getByRole('menuitem',{name:'旋转',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'创建 旋转',exact:true});await expect(dialog).toBeVisible();await dialog.getByText('切除',{exact:true}).click();await dialog.getByRole('button',{name:'选择旋转轴',exact:true}).click();
 // Pick the exposed segment above the stock. The buried segment projects
 // onto the front vertical solid edge in the default isometric view.
 await clickWorld(page,[0,0,26]);await ready(page,dialog);
 await expect.poll(()=>page.evaluate(tail=>!(window as any).__cameraEngine?.view?.part?.features.some((f:any)=>f.id===tail),seed.tail)).toBe(true);await page.screenshot({path:testInfo.outputPath('historical-revolve-prefix.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const final=await current(page,seed.id),inserted=final.part.features.find((f:any)=>f.type==='REVOLVE');expect(inserted.profile).toBe(seed.source.id);expect(inserted.axisEntityId).toBe(`SKETCH_LINE:${seed.source.id}:revolve-axis`);expect(final.part.features.at(-1).id).toBe(seed.tail);expect((await measuredArtifactVolume(page,final.artifacts[final.part.bodies[0].geometryKey]))).toBeCloseTo(8000-120*Math.PI,5);expect(errors).toEqual([]);
});

test('Part dependency graph locates a missing region and opens the same feature for explicit repair',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Dependency guided repair');const id=v.document.id;v=await api.command(id,{type:'CREATE_PARAMETER',name:'width',value:25,unit:'mm'});v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;const circle=(id:string,x:number,radius:number)=>({type:'ADD_ENTITY',entity:{id,kind:'CIRCLE',role:'PROFILE',center:{x,y:20},radius}});v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[circle('original',0,10)]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:5,parameterExpressions:{length:'width / 5'},profileSelection:{mode:'REGIONS',regionIds:v.sketchAnalyses![sketch].regionIds}});const feature=v.part!.features.at(-1)!;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[circle('replacement',25,4),{type:'DELETE_ENTITIES',entityIds:['original']}]});return {id,feature,sketch,head:v.document.versionId}});
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await worldScreen(page,[0,20,0]);const response=page.waitForResponse(r=>r.url().endsWith('/part-dependencies'));await openCommand(page,'零件依赖');const graph=await (await response).json();expect(graph.digest).toBeTruthy();const d=page.getByRole('dialog',{name:/零件依赖 ·/});await expect(d.getByLabel('零件依赖关系图')).toBeVisible();await expect(d.getByLabel('所选对象的输入关系')).toContainText('引用缺失');await d.getByRole('button',{name:'定位对象',exact:true}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:testInfo.outputPath('part-dependency-missing-region.png')});const comparisonResponse=page.waitForResponse(r=>r.url().endsWith('/feature-repair-context'));await d.getByRole('button',{name:'健康历史对照',exact:true}).click();await expect(d).toHaveCount(0);const comparison=await (await comparisonResponse).json(),history=page.getByRole('dialog',{name:`历史对照 · ${seed.feature.name}`,exact:true});await expect(history).toBeVisible();expect(comparison.snapshot.feature.profileSelection).toEqual(seed.feature.profileSelection);expect(comparison.snapshot.artifacts[0].naming.canBind).toBe(false);expect(Object.keys(comparison.snapshot.artifacts[0].representations)).toEqual(['VISUAL']);await worldScreen(page,[0,20,0]);await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.commandPreview)).toBe(true);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await history.getByRole('switch',{name:'显示历史几何',exact:true}).uncheck();await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.repairComparisonActive)).toBe(false);await history.getByRole('switch',{name:'显示历史几何',exact:true}).check();await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.commandPreview)).toBe(true);await page.screenshot({path:testInfo.outputPath('healthy-feature-comparison.png')});await history.getByRole('button',{name:'使用当前输入修复',exact:true}).click();await expect(history).toHaveCount(0);
 const edit=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await expect(page.locator(".cad-operation-notification")).toBeVisible();await edit.getByRole('button',{name:'选择区域 1',exact:true}).click();await openCommand(page,'适合窗口');await clickWorld(page,[25,20,0]);await ready(page,edit);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);const repaired=await current(page,seed.id);expect(repaired.part.features.at(-1).id).toBe(seed.feature.id);expect((await measuredArtifactVolume(page,repaired.artifacts[repaired.part.bodies[0].geometryKey]))).toBeCloseTo(80*Math.PI,5);
 await openCommand(page,'零件依赖');await expect(d.getByLabel('零件依赖关系图')).toBeVisible();await expect(d.getByLabel('所选对象的输入关系')).toContainText('可用');await d.getByRole('button',{name:'关闭',exact:true}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(repaired.document.versionId);expect(errors).toEqual([]);
});

test('dimension reference replacement keeps the parameter and expression through cancel and history',async({page},testInfo)=>{
 await login(page);const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Dimension reference workflow');const id=v.document.id;v=await api.command(id,{type:'CREATE_PARAMETER',name:'width',value:20,unit:'mm'});v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'LINE',role:'CONSTRUCTION',start:{x:0,y:0},end:{x:20,y:0}}},{type:'ADD_ENTITY',entity:{id:'b',kind:'LINE',role:'CONSTRUCTION',start:{x:0,y:40},end:{x:30,y:40}}},{type:'ADD_CONSTRAINT',constraint:{id:'span',name:'Span',kind:'LENGTH',value:20,unit:'mm',references:[{target:'ENTITY',entityId:'a',subElement:'WHOLE'}],labelPosition:{x:10,y:-12}},parameterSource:'width'}]});const c=v.part!.features.at(-1)!.sketch!.constraints.find(c=>c.id==='span')!;return {id,sketch,head:v.document.versionId,parameter:v.part!.parameters!.find(p=>p.parameterId===c.parameterId)}});
 await enterLiveSketch(page,seed);
 const open=async()=>{await treeNavigator(page)('Span');await page.getByRole('treeitem').filter({has:page.getByText('Span',{exact:true})}).last().dblclick();const d=page.getByRole('dialog',{name:'编辑长度尺寸',exact:true});await expect(d).toBeVisible();await expect(d.getByLabel('尺寸依赖')).toContainText('width');await d.getByRole('button',{name:'选择直线',exact:true}).click();await clickWorld(page,[15,40,0]);await expect(d.getByRole('button',{name:'选择直线',exact:true})).toHaveAttribute('aria-pressed','false');return d};
 let d=await open();await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.dimensionDefinitionPreview)).toBe(true);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:testInfo.outputPath('dimension-reference-replacement-preview.png')});await d.getByRole('button',{name:/取\s*消/}).click();expect((await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id==='span').references[0].entityId).toBe('a');
 d=await open();await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);await settleLiveSketch(page);const saved=await sketchView(page,seed.id),c=saved.s.constraints.find((c:any)=>c.id==='span');expect(c.references[0].entityId).toBe('b');expect(c.parameterId).toBe(seed.parameter!.parameterId);expect(saved.v.part.parameters.find((p:any)=>p.parameterId===c.parameterId).source).toEqual(seed.parameter!.source);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id==='span').references[0].entityId).toBe('a');await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id==='span').references[0].entityId).toBe('b');await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id==='span').parameterId).toBe(c.parameterId);
});

test('sketch interaction capture relations and point-first dimensions survive order and zoom',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 for(const reversed of [false,true]){
  const seed=await page.evaluate(async reversed=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch point-first acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;const entities:any[]=[{id:'line',kind:'LINE',role:'PROFILE',start:{x:10,y:20},end:{x:90,y:20}},{id:'marker',kind:'POINT',role:'CONSTRUCTION',point:{x:40,y:20}}];if(reversed)entities.reverse();v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:entities.map(entity=>({type:'ADD_ENTITY',entity}))});return {id,sketch,head:v.document.versionId}},reversed);
  await enterLiveSketch(page,seed);if(reversed){const p=await worldScreen(page,[50,20,0]);await page.mouse.move(p.x,p.y);await page.mouse.wheel(0,250);}
  await openSketchCommand(page,'点');await clickReadySketchWorld(page,[65,20,0]);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);
  const captured=await sketchView(page,seed.id),point=captured.s.entities.find((e:any)=>e.kind==='POINT'&&e.id!=='marker');expect(captured.s.constraints).toEqual(expect.arrayContaining([expect.objectContaining({kind:'POINT_ON_OBJECT',references:[expect.objectContaining({entityId:point.id,subElement:'POINT'}),expect.objectContaining({entityId:'line',subElement:'WHOLE'})]})]));
  await openSketchCommand(page,'智能尺寸');await clickReadySketchWorld(page,[90,20,0]);await clickReadySketchWorld(page,[65,20,0]);await expect(page.getByLabel('当前草图动作')).toContainText('放置尺寸');const label=await worldScreen(page,[75,35,0]);
  await page.mouse.move(label.x,label.y);
  if(reversed){
   await page.keyboard.press('Tab');
   await page.keyboard.press('Tab');
  }
  await page.mouse.click(label.x,label.y);
  const kind=reversed?'DISTANCE':'HORIZONTAL_DISTANCE';
  const annotation=page.getByRole('dialog',{name:reversed?'编辑距离尺寸':'编辑水平距离尺寸',exact:true});await expect(annotation).toBeVisible();await annotation.getByLabel('尺寸值或表达式',{exact:true}).fill('20 mm + 5 mm');await annotation.getByRole('button',{name:confirmCommandName}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.filter((c:any)=>c.kind===kind).length).toBe(1);
  const saved=await sketchView(page,seed.id),distance=saved.s.constraints.find((c:any)=>c.kind===kind);expect(distance.references).toEqual([expect.objectContaining({entityId:'line',subElement:'END'}),expect.objectContaining({entityId:point.id,subElement:'POINT'})]);expect(distance.value).toBeCloseTo(25,6);await page.screenshot({path:testInfo.outputPath(`point-on-line-dimension-${reversed}.png`)});
  await openSketchCommand(page,'直线');await clickReadySketchWorld(page,[10,20,0]);await page.keyboard.press('Escape');expect((await current(page,seed.id)).document.versionId).toBe(saved.v.document.versionId);
  await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.some((c:any)=>c.id===distance.id)).toBe(false);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.some((c:any)=>c.id===distance.id)).toBe(true);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.constraints.find((c:any)=>c.id===distance.id)).toEqual(distance);
 }
 expect(errors).toEqual([]);
});

test('sketch interaction exact arc crossing split, interval deletion and intersection point',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));let analyses=0;page.on('request',r=>{if(r.url().endsWith('/sketch-intersections'))analyses++});
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch exact arc crossing acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'ARC',role:'PROFILE',center:{x:30,y:30},radius:20,startAngle:0,endAngle:Math.PI}},{type:'ADD_ENTITY',entity:{id:'b',kind:'ARC',role:'PROFILE',center:{x:50,y:30},radius:20,startAngle:Math.PI/2,endAngle:3*Math.PI/2}}]});return {id,sketch,head:v.document.versionId}});
 await enterLiveSketch(page,seed);const crossing=[40,30+Math.sqrt(300),0];
 const choose=async(name:string)=>{await openSketchCommand(page,name);await clickReadySketchWorld(page,[30,50,0]);await clickReadySketchWorld(page,[30,30,0]);const p=await worldScreen(page,crossing);await page.mouse.move(p.x,p.y);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.sketchIntersections.entries.size)).toBeGreaterThan(0);await expect.poll(()=>page.evaluate(()=>[...(window as any).__cameraEngine.sketchIntersections.entries.values()].some((e:any)=>e.value?.intersections.length>0))).toBe(true);return p};
 let p=await choose('交点分割');const before=analyses;for(let i=0;i<8;i++){await page.mouse.move(p.x+i%2,p.y);};expect(analyses).toBe(before);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);const layers=await page.evaluate(()=>{const e=(window as any).__cameraEngine;let point=0,curve=0,selected=0;e.preview?.traverse((o:any)=>{if(o.isPoints)point=Math.max(point,o.renderOrder)});e.referenceHover?.traverse((o:any)=>{if(o.isLine2){curve=Math.max(curve,o.renderOrder);selected++}});return {point,curve,selected}});expect(layers.selected).toBeGreaterThanOrEqual(2);expect(layers.point).toBeGreaterThan(layers.curve);await page.screenshot({path:testInfo.outputPath('exact-crossing-candidate.png')});await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);
 const split=await sketchView(page,seed.id),removed=split.s.entities.find((e:any)=>e.sourceEntityId==='a'&&e.id!=='a');expect(removed).toBeTruthy();await clickReadySketchWorld(page,[20,30+Math.sqrt(300),0]);await page.keyboard.press('Delete');await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);expect((await sketchView(page,seed.id)).s.entities.some((e:any)=>e.id===removed.id)).toBe(false);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);
 p=await choose('交点');const head=(await current(page,seed.id)).document.versionId;await page.keyboard.press('Escape');expect((await current(page,seed.id)).document.versionId).toBe(head);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preview?.children.length??0)).toBe(0);
 p=await choose('交点');await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);let saved=await sketchView(page,seed.id);expect(saved.s.constraints.filter((c:any)=>c.kind==='POINT_ON_OBJECT')).toHaveLength(2);await page.screenshot({path:testInfo.outputPath('exact-intersection-point.png')});
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);await openSketchCommand(page,'点');p=await worldScreen(page,crossing);await page.mouse.move(p.x,p.y);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.lastSketchSnap?.kind)).toBe('INTERSECTION');await page.screenshot({path:testInfo.outputPath('public-intersection-capture.png')});await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);saved=await sketchView(page,seed.id);expect(saved.s.constraints.filter((c:any)=>c.kind==='POINT_ON_OBJECT')).toHaveLength(2);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s).toEqual(saved.s);expect(errors).toEqual([]);
});

test('sketch interaction angular sectors, reflex, reversed endpoints and text-only drag',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch angle region acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'LINE',role:'PROFILE',start:{x:20,y:20},end:{x:70,y:20}}},{type:'ADD_ENTITY',entity:{id:'b',kind:'LINE',role:'PROFILE',start:{x:20+50*Math.cos(Math.PI/6),y:45},end:{x:20,y:20}}}]});return {id,sketch,head:v.document.versionId}});
 await enterLiveSketch(page,seed);
 const choose=async(swap=false)=>{await openSketchCommand(page,'角度');const a=[60,20,0],b=[20+40*Math.cos(Math.PI/6),40,0];await clickReadySketchWorld(page,swap?b:a);await clickReadySketchWorld(page,swap?a:b)};
 await choose();await clickReadySketchWorld(page,[10,40,0]);let d=page.getByRole('dialog',{name:'编辑角度尺寸',exact:true});await expect(d.getByLabel('尺寸值或表达式')).toHaveValue('150');await d.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await choose(true);await page.getByRole('button',{name:'工具选项',exact:true}).click();const options=page.getByRole('dialog',{name:'工具选项',exact:true});await options.getByRole('combobox',{name:'角度区域',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('反角',{exact:true}).click();await page.getByRole('button',{name:'工具选项',exact:true}).click();await clickReadySketchWorld(page,[10,40,0]);d=page.getByRole('dialog',{name:'编辑角度尺寸',exact:true});await expect(d.getByLabel('尺寸值或表达式')).toHaveValue('210');await d.getByLabel('尺寸值或表达式').fill('105 deg * 2');await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const saved=await sketchView(page,seed.id),c=saved.s.constraints.find((c:any)=>c.kind==='ANGLE');expect(c.value).toBeCloseTo(210,6);expect(c.angleSector).toBeTruthy();await page.screenshot({path:testInfo.outputPath('reflex-angle-210.png')});
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.sketchModal.visible)).toBe(false);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.pendingVisualSnapshot)).toBe(false);await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.sketchCommitPending||!!(window as any).__cameraEngine.sketchReceipt)).toBe(false);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.tools.activeToolID)).toBe('select');await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.sketchView()?.document.versionId)).toBe(saved.v.document.versionId);
 const to=await worldScreen(page,[70,10,0]);
 const from=await page.evaluate(id=>{
   const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();
   let center;
   e.helpers.traverseVisible((o:any)=>{
     if(!o.userData.sketchDimensionLabel||o.userData.constraintId!==id)return;
     const p=o.getWorldPosition(e.camera.position.clone()).project(e.camera);
     const x=(1+p.x)*r.width/2,y=(1-p.y)*r.height/2;
     if(e.hitTest(x,y)?.constraintId===id)center={x:r.x+x,y:r.y+y};
   });
   return center as {x:number;y:number}|undefined;
 },c.id);
 expect(from,'rendered angle label must be pickable').toBeTruthy();await page.mouse.move(from!.x,from!.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:8});await page.mouse.up();const labelPosition=()=>page.evaluate(async ids=>{const {useUIPreferences,sketchLabelPositionKey}=await import('/src/state/ui-preferences.ts');return useUIPreferences.getState().sketchLabelPositions[sketchLabelPositionKey(...ids)]},[seed.id,seed.sketch,c.id]);await expect.poll(labelPosition).toBeTruthy();expect((await current(page,seed.id)).document.versionId).toBe(saved.v.document.versionId);const dragged=await sketchView(page,seed.id),after=dragged.s.constraints.find((v:any)=>v.id===c.id);expect(after.angleSector).toEqual(c.angleSector);expect(after.value).toBeCloseTo(210,6);expect(dragged.s.entities).toEqual(saved.s.entities);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.some((v:any)=>v.id===c.id)).toBe(false);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.constraints.some((v:any)=>v.id===c.id)).toBe(true);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.constraints.find((v:any)=>v.id===c.id)).toEqual(after);expect(errors).toEqual([]);
});

test('sketch performance line commit to toolbar ready and visual classification',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch performance and display acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});return {id,sketch:v.part!.features.at(-1)!.id}});
 await enterLiveSketch(page,seed);
 await page.evaluate(()=>{const e=(window as any).__cameraEngine,w=window as any;w.__sketchPerf={samples:[],phases:[]};for(const [target,name] of [[e.callbacks,'sketchOperations'],[e.visuals,'hydrate'],[e,'renderReady']] as const){const original=target[name];target[name]=function(...args:any[]){const entry={name,start:performance.now(),end:0};w.__sketchPerf.phases.push(entry);const result=original.apply(this,args);if(result?.then)return result.finally(()=>entry.end=performance.now());entry.end=performance.now();return result}}e.renderer.domElement.addEventListener('pointerdown',()=>{w.__sketchPerf.lastDown=performance.now()},true)});
 const requests:any[]=[];page.on('requestfinished',r=>{if(r.url().includes('/api/'))requests.push({path:new URL(r.url()).pathname,method:r.method(),timing:r.timing()})});
 for(let i=0;i<5;i++){
  await openSketchCommand(page,'直线');await clickReadySketchWorld(page,[10,10+i*10,0]);
  const before=await page.evaluate(()=>(window as any).__sketchPerf.phases.length);await clickReadySketchWorld(page,[80,10+i*10,0]);
  await page.waitForFunction(before=>{const w=window as any,e=w.__cameraEngine,phases=w.__sketchPerf.phases.slice(before);return phases.some((p:any)=>p.name==='sketchOperations'&&p.end>0)&&phases.some((p:any)=>p.name==='hydrate'&&p.end>0)&&!e.sketchCommitPending&&!e.sketchReceipt&&!e.pendingVisualSnapshot},before);
  await expect(page.getByRole('button',{name:'直线',exact:true})).toBeEnabled();
  await page.evaluate(({before,i})=>{const p=(window as any).__sketchPerf;p.samples.push({i,totalMs:performance.now()-p.lastDown,phases:p.phases.slice(before).map((v:any)=>({...v,durationMs:v.end-v.start}))})},{before,i});
 }
 expect(requests.filter(r=>r.path==='/api/documents'),'modeling must not fetch the naming catalog').toHaveLength(0);await expect.poll(()=>requests.filter(r=>r.path.startsWith(`/api/documents/${seed.id}/representations/`)).length,'one new verified visual artifact per commit').toBe(5);const samples=await page.evaluate(()=>(window as any).__sketchPerf.samples);console.log('SKETCH_PERFORMANCE',JSON.stringify({label:process.env.SKETCH_PERF_LABEL??'current',samples,requests}));await testInfo.attach('sketch-performance.json',{body:JSON.stringify({samples,requests},null,2),contentType:'application/json'});await page.screenshot({path:testInfo.outputPath('sketch-lines.png')});
 const saved=await sketchView(page,seed.id);expect(saved.s.entities.filter((e:any)=>e.kind==='LINE')).toHaveLength(5);await settleLiveSketch(page);await page.getByRole('button',{name:'直线',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.tools.activeToolID)).toBe('sketch.line');await clickReadySketchWorld(page,[10,80,0]);await page.keyboard.press('Escape');expect((await current(page,seed.id)).document.versionId).toBe(saved.v.document.versionId);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(5);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.entities).toEqual(saved.s.entities);
});

test('sketch display points, construction, dimensions and theme remain readable and selectable',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/WebGLProgram|COMPILE_STATUS|VALIDATE_STATUS/.test(m.text()))errors.push(m.text())});
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sketch display classification acceptance');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const backingSketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:backingSketch,operations:[{type:'ADD_RECTANGLE',first:{x:5,y:4},second:{x:87,y:94}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:backingSketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:4,reversed:true});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const {id:sketch,name:sketchName}=v.part!.features.at(-1)!;
  const ref=(entityId:string,subElement='WHOLE')=>({target:'ENTITY',entityId,subElement});
  const entities:any[]=[{id:'line',kind:'LINE',role:'PROFILE',start:{x:10,y:10},end:{x:70,y:10}},{id:'construction',kind:'LINE',role:'CONSTRUCTION',start:{x:10,y:75},end:{x:65,y:75}},{id:'a',kind:'ARC',role:'PROFILE',center:{x:30,y:40},radius:20,startAngle:0,endAngle:Math.PI},{id:'b',kind:'ARC',role:'PROFILE',center:{x:50,y:40},radius:20,startAngle:Math.PI/2,endAngle:3*Math.PI/2},{id:'circle',kind:'CIRCLE',role:'PROFILE',center:{x:100,y:25},radius:10},{id:'ellipse',kind:'ELLIPSE',role:'CONSTRUCTION',center:{x:105,y:65},majorRadius:15,minorRadius:7,rotation:.2},{id:'spline',kind:'SPLINE',role:'PROFILE',mode:'FIT',degree:2,controlPointIds:['fit-a','fit-b','fit-c'],controlPoints:[{x:15,y:95},{x:35,y:105},{x:60,y:95}]}];
  const constraints:any[]=[{id:'length',kind:'LENGTH',references:[ref('line')],value:60,unit:'mm',labelPosition:{x:40,y:19}},{id:'radius',kind:'RADIUS',references:[ref('circle')],value:10,unit:'mm',labelPosition:{x:125,y:25}},{id:'center',kind:'FIXED_POINT',references:[ref('circle','CENTER')],fixedPoint:{x:100,y:25}},{id:'reference',kind:'LENGTH',references:[ref('construction')],reference:true,unit:'mm',labelPosition:{x:40,y:85}},
   {id:'horizontal',kind:'HORIZONTAL',references:[ref('line')]},{id:'parallel',kind:'PARALLEL',references:[ref('line'),ref('construction')]}];
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[...entities.map(entity=>({type:'ADD_ENTITY',entity})),...constraints.map(constraint=>({type:'ADD_CONSTRAINT',constraint}))]});
  const hit=(await api.sketchIntersections(id,{versionId:v.document.versionId,sketchId:sketch,entityIds:['a','b']})).intersections[0];v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'CREATE_INTERSECTION',operationId:'display-crossing',entityIds:['a','b'],parameters:hit.parameters}]});return {id,sketch,sketchName,head:v.document.versionId,point:v.part!.features.find(f=>f.id===sketch)!.sketch!.entities.find(e=>e.kind==='POINT')!.id,crossing:[...hit.point,0]};
 });
 await enterLiveSketch(page,seed);await page.getByRole('button',{name:'适合窗口',exact:true}).click();await worldScreen(page,[0,0,0]);
 const inspect=()=>page.evaluate(ids=>{
  const e=(window as any).__cameraEngine,rect=e.renderer.domElement.getBoundingClientRect();
  const points:any[]=[],labels:any[]=[],leaders:number[]=[],badges:any[]=[],profileMarkers:any[]=[];
  e.helpers.traverse((o:any)=>{
   if(o.userData.featureId!==ids.sketch)return;
   const uniforms=o.material?.uniforms;
   if(o.userData.entityId===ids.point&&o.isPoints)points.push({order:o.renderOrder,shape:uniforms.uMarkerShape.value,center:uniforms.uCenterColor.value.getHex()});
   if(o.userData.sketchDimensionLabel){
    o.geometry.computeBoundingBox();
    labels.push({id:o.userData.constraintId,anchor:o.position.toArray(),center:o.geometry.boundingBox.getCenter(o.position.clone()).length(),
      ink:uniforms.uInk.value.getHex(),visible:o.parent.visible,framed:!!o.material.defines.SKETCH_BADGE});
   }
   if(o.material?.userData.sketchDimensionLeader)leaders.push(o.renderOrder);
   if(o.userData.sketchProfileMarker)profileMarkers.push({kind:o.userData.sketchProfileMarker,visible:o.visible,shape:uniforms.uMarkerShape.value});
   if(o.isPoints&&uniforms?.uMask){
    const p=e.camera.position.clone().fromBufferAttribute(o.geometry.getAttribute('position'),0).applyMatrix4(o.matrixWorld).project(e.camera);
    const mask=uniforms.uMask.value?.image as HTMLCanvasElement|undefined;
    const alpha=mask?.getContext('2d')?.getImageData(0,0,mask.width,mask.height).data.some((value,index)=>index%4===3&&value>0);
    badges.push({id:o.userData.constraintId,visible:o.parent.visible,alpha,x:rect.left+(p.x+1)*rect.width/2,y:rect.top+(1-p.y)*rect.height/2});
   }
  });
  const surface=[...e.solidBindings.values()][0]?.mesh.material;
  const face=Array.isArray(surface)?surface[0]:surface;
  return {points,labels,leaders,badges,profileMarkers,grid:e.sketchGrid.object.visible,snap:e.captureSettings.sketch,face:face&&{display:face.color.getHex(),base:face.userData.baseColor}};
 },seed);
 const theme=async(name:string)=>{
  await page.getByRole('button',{name:'选项',exact:true}).click();const d=page.getByRole('dialog',{name:'选项',exact:true});
  await d.getByRole('tab',{name:'背景',exact:true}).click();await d.getByRole('button',{name,exact:true}).click();
  await d.getByRole('button',{name:'关闭',exact:true}).click();await expect(d).toHaveCount(0);
 };
 const selected=()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selection;});
 await theme('深色工程');
 const initial=await inspect();
 expect(initial.points[0]).toMatchObject({order:50,shape:1});expect(initial.labels.length).toBeGreaterThanOrEqual(3);
 for(const label of initial.labels)expect(label).toMatchObject({center:0,visible:true,framed:false});
 expect(initial.grid).toBe(false);expect(initial.snap).not.toContain('GRID');expect(initial.snap).toContain('ENDPOINT');
 expect(initial.leaders.every(v=>v<20)).toBe(true);expect(initial.face?.display).not.toBe(initial.face?.base);
 expect(initial.profileMarkers).toContainEqual({kind:'open',visible:true,shape:4});
 expect(initial.badges.find(b=>b.id==='horizontal')).toMatchObject({visible:true,alpha:true});
 expect(initial.badges.every(b=>b.visible)).toBe(true);
 const toggle=page.getByRole('button',{name:'显示全部几何约束'});
 await expect(toggle).toHaveAttribute('aria-pressed','true');await toggle.click();
 await expect.poll(async()=>(await inspect()).badges.find(b=>b.id==='horizontal').visible).toBe(false);
 const line=await worldScreen(page,[40,10,0]);await page.mouse.move(line.x,line.y);
 await expect.poll(async()=>(await inspect()).badges.find(b=>b.id==='horizontal').visible).toBe(true);
 await clickReadySketchWorld(page,[40,10,0]);
 const related=(await inspect()).badges.filter(b=>b.visible);
 const horizontal=related.find(b=>b.id==='horizontal'),parallel=related.find(b=>b.id==='parallel');
 expect(Math.max(Math.abs(horizontal.x-parallel.x),Math.abs(horizontal.y-parallel.y))).toBeGreaterThan(22);
 await page.mouse.click(horizontal.x,horizontal.y);await expect.poll(async()=>{const s=await selected();return s?.kind==='sketch-constraint'&&s.constraintId;}).toBe('horizontal');
 await page.keyboard.press('Escape');
 await toggle.click();await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect.poll(async()=>(await inspect()).badges.find(b=>b.id==='center').visible).toBe(true);
 await page.mouse.move(1115,900);await page.screenshot({path:testInfo.outputPath('sketch-dark-annotations.png')});
 await theme('中性工程');
 await expect.poll(async()=>(await inspect()).labels[0].ink).not.toBe(initial.labels[0].ink);
 await expect.poll(async()=>(await inspect()).face?.display).not.toBe(initial.face?.display);
 await page.mouse.move(1115,900);await page.screenshot({path:testInfo.outputPath('sketch-light-annotations.png')});
 let from=await worldScreen(page,[40,19,0]);
 for(const x of [90,-10]){
  const outside=await worldScreen(page,[x,19,0]);
  await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(outside.x,outside.y,{steps:6});await page.mouse.up();
  await expect.poll(async()=>Math.abs((await inspect()).labels.find(a=>a.id==='length').anchor[0]-x)).toBeLessThan(.2);
  await page.screenshot({path:testInfo.outputPath(x>0?'leader-right.png':'leader-left.png')});
  from=outside;
 }
 const near=await worldScreen(page,[40,11.5,0]);
 await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(near.x,near.y,{steps:6});await page.mouse.up();
 await page.mouse.move(1115,900);
 await expect.poll(async()=>Math.abs((await inspect()).labels.find(a=>a.id==='length').anchor[1]-11.5)).toBeLessThan(.2);
 const close=await inspect();
 for(const badge of close.badges)expect(Math.abs(near.y-badge.y)).toBeGreaterThan(11);
 await page.screenshot({path:testInfo.outputPath('sketch-close-annotations.png')});
 await page.mouse.click(near.x,near.y);
 await expect.poll(async()=>(await selected())?.constraintId).toBe('length');
 await page.keyboard.press('Escape');
 const p=await worldScreen(page,seed.crossing);await page.mouse.move(p.x,p.y);await page.mouse.wheel(0,-180);
 await clickReadySketchWorld(page,seed.crossing);await expect.poll(async()=>(await selected())?.entityId).toBe(seed.point);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'退出草图',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.activeSketchID)).toBeUndefined();
 await expect.poll(async()=>{const {face}=await inspect();return face?.display===face?.base;}).toBe(true);
 await expect.poll(async()=>{const {badges,labels}=await inspect();return [...badges,...labels].some(a=>a.visible)}).toBe(false);
 await expect(toggle).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await enterLiveSketch(page,seed);await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect.poll(async()=>{const {badges,labels}=await inspect();return [...badges,...labels].filter(a=>a.visible).length}).toBe(initial.badges.length+initial.labels.length);
 await page.getByRole('button',{name:'选项',exact:true}).click();
 const settings=page.getByRole('dialog',{name:'选项',exact:true});
 await settings.getByRole('menuitem',{name:'显示',exact:true}).click();
 await settings.getByRole('checkbox',{name:'显示草图网格'}).check();
 await expect.poll(async()=>(await inspect()).grid).toBe(true);expect((await inspect()).snap).not.toContain('GRID');
 await settings.getByRole('menuitem',{name:'导航与捕获'}).click();
 await settings.getByRole('checkbox',{name:'网格点'}).check();
 await expect.poll(async()=>(await inspect()).snap).toContain('GRID');
 await settings.getByRole('button',{name:'恢复当前页默认设置'}).click();
 await expect.poll(async()=>(await inspect()).snap).not.toContain('GRID');
 await settings.getByRole('menuitem',{name:'显示',exact:true}).click();
 await settings.getByRole('button',{name:'恢复当前页默认设置'}).click();
 await settings.getByRole('button',{name:'关闭',exact:true}).click();
 await expect.poll(async()=>(await inspect()).grid).toBe(false);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);expect(errors).toEqual([]);
});

test('drawn crossing close to a distinct endpoint snaps to both lines',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const doc=await api.createDocument('PART','Drawn crossing');
  const id=doc.document.id,v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  return {id,sketch:v.part!.features.at(-1)!.id};
 });
 await enterLiveSketch(page,seed);
 const draw=async(a:number[],b:number[],count:number)=>{
  await openSketchCommand(page,'直线');
  await clickReadySketchWorld(page,[...a,0]);await clickReadySketchWorld(page,[...b,0]);
  await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(count);
  await settleLiveSketch(page);
 };
 await draw([15,30],[105,30],1);
 await draw([42,26],[42,75],2);
 const [horizontal,vertical]=(await sketchView(page,seed.id)).s.entities;
 await openSketchCommand(page,'点');
 const hint=page.locator('.sketch-snap-hint');
 const endpoint=await worldScreen(page,[vertical.start.x,vertical.start.y,0]);
 const hit=await worldScreen(page,[vertical.start.x,horizontal.start.y,0]);
 expect(Math.abs(hit.y-endpoint.y)).toBeLessThan(13);
 expect(Math.abs(hit.y-endpoint.y)).toBeGreaterThan(8);
 await page.mouse.move(endpoint.x,endpoint.y);
 await expect(hint).toHaveAttribute('data-snap-kind','ENDPOINT');
 await page.mouse.move(hit.x,hit.y);
 await expect(hint).toHaveAttribute('data-snap-kind','INTERSECTION',{timeout:3000});
 await page.screenshot({path:testInfo.outputPath('drawn-crossing.png')});
 await page.mouse.click(hit.x,hit.y);
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);
 const saved=(await sketchView(page,seed.id)).s;
 expect(saved.constraints.filter((c:any)=>c.kind==='POINT_ON_OBJECT').map((c:any)=>c.references[1].entityId).sort()).toEqual([horizontal.id,vertical.id].sort());
});

test('badge owns clicks over a line and double click reveals its constraint in the tree',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const doc=await api.createDocument('PART','Badge picking');
  const id=doc.document.id;let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[
   {type:'ADD_ENTITY',entity:{id:'across',kind:'LINE',role:'PROFILE',start:{x:20,y:30},end:{x:100,y:30}}},
   {type:'ADD_ENTITY',entity:{id:'behind',kind:'LINE',role:'PROFILE',start:{x:35,y:5},end:{x:100,y:70}}},
   {type:'ADD_CONSTRAINT',constraint:{id:'level',kind:'HORIZONTAL',references:[{target:'ENTITY',entityId:'across',subElement:'WHOLE'}]}}
  ]});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 const group=page.getByRole('treeitem').filter({hasText:'Geometric Constraints'});
 if(await group.getAttribute('aria-expanded')==='true')await group.getByRole('button',{name:'折叠'}).click();
 const row=page.getByRole('treeitem').filter({hasText:'Horizontal.1'});
 await expect(row).toHaveCount(0);
 const p=await page.evaluate(()=>{
  const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();
  let answer:any;
  e.helpers.traverseVisible((o:any)=>{
   if(o.userData.constraintId!=='level'||!o.isPoints)return;
   const pt=e.camera.position.clone().fromBufferAttribute(o.geometry.getAttribute('position'),0).applyMatrix4(o.matrixWorld).project(e.camera);
   const x=(pt.x+1)*r.width/2,y=(1-pt.y)*r.height/2;
   answer={x:x+r.x,y:y+r.y,behind:e.sketchEntitySelectionAt(x,y)?.entityId,hover:e.hitTest(x,y)?.constraintId};
  });
  return answer;
 });
 expect(p).toMatchObject({behind:'behind',hover:'level'});
 await page.mouse.move(p.x,p.y);await page.mouse.click(p.x,p.y);
 const selected=()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selection});
 await expect.poll(selected,{timeout:3000}).toMatchObject({kind:'sketch-constraint',constraintId:'level'});
 await expect(row).toHaveCount(0);
 await page.getByRole('button',{name:'收起模型结构',exact:true}).click();
 await expect(page.getByRole('button',{name:'展开模型结构',exact:true})).toBeVisible();
 await page.mouse.dblclick(p.x,p.y);
 await expect(row).toHaveAttribute('aria-selected','true',{timeout:3000});
 await expect(row).toBeInViewport();
 await page.screenshot({path:testInfo.outputPath('constraint-revealed.png')});
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
});

test('sketch snap feedback distinguishes crossings, endpoints and axes and commits their supports',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Sketch snap feedback');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[
   {type:'ADD_ENTITY',entity:{id:'across',kind:'LINE',role:'PROFILE',start:{x:15,y:30},end:{x:95,y:30}}},
   {type:'ADD_ENTITY',entity:{id:'up',kind:'LINE',role:'PROFILE',start:{x:55,y:10},end:{x:55,y:60}}}
  ]});
  return {id,sketch};
 });
 await enterLiveSketch(page,seed);
 const hover=async(x:number,y:number,kind:string,text:string)=>{
  const p=await worldScreen(page,[x,y,0]);
  await page.mouse.move(p.x,p.y);
  const hint=page.locator('.sketch-snap-hint span');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText(text);
  await expect(page.locator('.sketch-snap-hint')).toHaveAttribute('data-snap-kind',kind);
  return p;
 };
 const saved=async(n:number)=>{
  await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(n);
  await settleLiveSketch(page);
  return (await sketchView(page,seed.id)).s.constraints;
 };
 await openSketchCommand(page,'点');
 await hover(35,30,'CURVE','直线上');
 const hit=await hover(55,30,'INTERSECTION','交点');
 await expect(page.locator('.sketch-snap-hint small')).toContainText('X 55 mm');
 await page.screenshot({path:testInfo.outputPath('intersection.png')});
 await page.mouse.click(hit.x,hit.y);
 const crossing=await saved(3);
 expect(crossing.filter((c:any)=>c.kind==='POINT_ON_OBJECT').map((c:any)=>c.references[1].entityId).sort()).toEqual(['across','up']);
 await openSketchCommand(page,'点');
 const x=await hover(45,0.5,'AXIS','X 轴');
 await page.mouse.click(x.x,x.y);
 expect((await saved(4)).some((c:any)=>c.kind==='POINT_ON_OBJECT'&&c.references[1].target==='SKETCH_X_AXIS')).toBe(true);
 await openSketchCommand(page,'直线');
 const y=await hover(0.5,60,'AXIS','Y 轴');
 await page.mouse.click(y.x,y.y);
 const end=await hover(95,30,'ENDPOINT','端点');
 await page.screenshot({path:testInfo.outputPath('endpoint.png')});
 await page.mouse.click(end.x,end.y);
 const line=await saved(5);
 expect(line.some((c:any)=>c.kind==='POINT_ON_OBJECT'&&c.references[1].target==='SKETCH_Y_AXIS')).toBe(true);
 expect(line.some((c:any)=>c.kind==='COINCIDENT'&&c.references[1].entityId==='across'&&c.references[1].subElement==='END')).toBe(true);
 await page.keyboard.press('Escape');
 await expect(page.locator('.sketch-snap-hint')).toHaveCount(0);
});

test('sketch followup shared linear editor and attached manual label follow point dragging',async({page},testInfo)=>{
 await login(page);const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Attached dimension acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'line',kind:'LINE',role:'PROFILE',start:{x:20,y:20},end:{x:80,y:20}}}]});return {id,sketch,head:v.document.versionId}});
 await enterLiveSketch(page,seed);
 const create=async()=>{await openSketchCommand(page,'智能尺寸');await clickReadySketchWorld(page,[50,20,0]);await clickReadySketchWorld(page,[50,5,0]);const d=page.getByRole('dialog',{name:'编辑长度尺寸',exact:true});await expect(d).toBeVisible();return d};
 let d=await create();await d.getByLabel('尺寸值或表达式',{exact:true}).fill('30 mm * 2');await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.dimensionDefinitionPreview)).toBe(true);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await d.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 d=await create();await d.getByLabel('尺寸值或表达式',{exact:true}).fill('30 mm * 2');await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);await settleLiveSketch(page);const accepted=await sketchView(page,seed.id),c=accepted.s.constraints.find((c:any)=>c.kind==='LENGTH');expect(c.value).toBeCloseTo(60,7);
 const label=()=>page.evaluate(id=>{const e=(window as any).__cameraEngine;let result:any;e.helpers.traverse((o:any)=>{if(o.userData.constraintId===id&&o.userData.sketchDimensionLabel){o.geometry.computeBoundingBox();const center=o.geometry.boundingBox.getCenter(e.navigation.target.clone());o.localToWorld(center);center.project(e.camera);const box=e.renderer.domElement.getBoundingClientRect();result={x:box.x+(center.x+1)*box.width/2,y:box.y+(1-center.y)*box.height/2,anchor:[o.position.x,o.position.y]}}});return result},c.id);
 const from=await label(),to=await worldScreen(page,[45,0,0]);await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:8});await page.mouse.up();await expect.poll(()=>page.evaluate(async ids=>{const {useUIPreferences,sketchLabelPositionKey}=await import('/src/state/ui-preferences.ts');return !!useUIPreferences.getState().sketchLabelPositions[sketchLabelPositionKey(...ids)]?.anchor},[seed.id,seed.sketch,c.id])).toBe(true);expect((await current(page,seed.id)).document.versionId).toBe(accepted.v.document.versionId);const before=(await label()).anchor;
 const end=await worldScreen(page,[80,20,0]),target=await worldScreen(page,[95,35,0]);await page.mouse.move(end.x,end.y);await page.mouse.down();await page.mouse.move(target.x,target.y,{steps:10});
 await expect.poll(()=>page.evaluate(()=>!!(window as any).__cameraEngine.dimensionDefinitionPreview)).toBe(true);
 expect((await current(page,seed.id)).document.versionId).toBe(accepted.v.document.versionId);
 await page.screenshot({path:testInfo.outputPath('attached-label-drag-preview.png')});
 await page.mouse.up();await expect.poll(async()=>(await current(page,seed.id)).document.versionId).not.toBe(accepted.v.document.versionId);await settleLiveSketch(page);const moved=await sketchView(page,seed.id),changed=moved.s.constraints.find((v:any)=>v.id===c.id),after=(await label()).anchor;expect(changed.parameterId).toBe(c.parameterId);expect(after[0]-before[0]).toBeCloseTo(changed.labelPosition.x-c.labelPosition.x,5);expect(after[1]-before[1]).toBeCloseTo(changed.labelPosition.y-c.labelPosition.y,5);expect(Math.hypot(after[0]-before[0],after[1]-before[1])).toBeGreaterThan(1);await page.screenshot({path:testInfo.outputPath('attached-label-after-point-drag.png')});
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities).toEqual(accepted.s.entities);await settleLiveSketch(page);expect((await label()).anchor).toEqual(before);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities).toEqual(moved.s.entities);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.constraints.find((v:any)=>v.id===c.id).parameterId).toBe(c.parameterId);
});

test('sketch followup projection deletion from viewport and tree restores references and parameters',async({page},testInfo)=>{
 await login(page);const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Projection deletion acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_DATUM_AXIS',origin:[0,40,0],direction:[1,0,0]});const axis=v.part!.datumAxes.at(-1)!.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_EXTERNAL_GEOMETRY',externalId:'projected-axis',datumReference:{kind:'AXIS',entityId:axis},sourceVersionId:v.document.versionId}]});v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'point',kind:'POINT',role:'PROFILE',point:{x:30,y:45}}},{type:'ADD_CONSTRAINT',constraint:{id:'distance',kind:'DISTANCE',unit:'mm',value:5,references:[{target:'ENTITY',entityId:'point',subElement:'POINT'},{target:'EXTERNAL',entityId:'projected-axis',subElement:'WHOLE'}]}}]});const walk=(n:any):any=>n.kind==='SKETCH_EXTERNAL_GEOMETRY'?n:n.children?.map(walk).find(Boolean);return {id,sketch,head:v.document.versionId,name:walk(v.structureTree).name,parameter:v.part!.features.find(f=>f.id===sketch)!.sketch!.constraints[0].parameterId}});
 await enterLiveSketch(page,seed);await clickReadySketchWorld(page,[50,40,0]);await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selection?.entityId})).toBe('projected-axis');await page.keyboard.press('Delete');await expect.poll(async()=>(await sketchView(page,seed.id)).s.externalGeometry?.length??0).toBe(0);let removed=await sketchView(page,seed.id);expect(removed.s.entities).toHaveLength(1);expect(removed.s.constraints).toHaveLength(0);expect((removed.v.part.parameters??[]).some((p:any)=>p.parameterId===seed.parameter)).toBe(false);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.externalGeometry?.length).toBe(1);await settleLiveSketch(page);expect((await sketchView(page,seed.id)).s.constraints[0].parameterId).toBe(seed.parameter);
 const revealTree=treeNavigator(page);await revealTree(seed.name);const row=page.getByRole('treeitem').filter({has:page.getByText(seed.name,{exact:true})}).last();await row.click({button:'right'});await page.getByRole('menuitem',{name:/删除/}).last().click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.externalGeometry?.length??0).toBe(0);await page.screenshot({path:testInfo.outputPath('projection-deleted-through-tree.png')});await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.externalGeometry?.length).toBe(1);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.externalGeometry?.length??0).toBe(0);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.entities).toHaveLength(1);
});

test('sketch followup polygon cursor count changes sides before one atomic creation',async({page},testInfo)=>{
 await login(page);const seed=await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Polygon cursor count acceptance');const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});return {id,sketch:v.part!.features.at(-1)!.id,head:v.document.versionId}});
 await enterLiveSketch(page,seed);
 const choose=async()=>{await openSketchCommand(page,'内接多边形');await clickReadySketchWorld(page,[40,40,0]);await clickReadySketchWorld(page,[60,40,0]);return worldScreen(page,[60,40,0])};
 let edge=await choose();const widget=page.getByRole('group',{name:'边数控制',exact:true});await expect(widget).toBeVisible();await page.mouse.move(edge.x+28,edge.y);await expect(page.getByRole('button',{name:'编辑边数',exact:true})).toHaveText('8');await page.mouse.move(edge.x+14,edge.y);await expect(page.getByRole('button',{name:'编辑边数',exact:true})).toHaveText('7');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:testInfo.outputPath('polygon-mouse-count.png')});await page.keyboard.press('Escape');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 edge=await choose();await page.getByRole('button',{name:'增加边数',exact:true}).click();await page.getByRole('button',{name:'编辑边数',exact:true}).click();const input=page.getByRole('textbox',{name:'边数',exact:true});await input.fill('2');await input.press('Enter');await expect(page.getByRole('alert')).toContainText('3–50');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await input.fill('7');await input.press('Enter');await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBeGreaterThan(0);const accepted=await sketchView(page,seed.id);expect(accepted.s.entities.filter((e:any)=>e.kind==='LINE')).toHaveLength(7);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(0);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities).toEqual(accepted.s.entities);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s.entities).toEqual(accepted.s.entities);
});

test('sketch unequal circles expose both crossings for capture, creation and closed-curve split',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Unequal circle intersection acceptance');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'large',kind:'CIRCLE',role:'PROFILE',center:{x:138.48063015748073,y:16.076162767772786},radius:191.33172199358864}},{type:'ADD_ENTITY',entity:{id:'small',kind:'CIRCLE',role:'PROFILE',center:{x:-5.922796809179472,y:62.04834752473689},radius:50.219388220237825}}]});
  const hits=await api.sketchIntersections(id,{versionId:v.document.versionId,sketchId:sketch,entityIds:['large','small']});return {id,sketch,head:v.document.versionId,hits:hits.intersections};
 });
 expect(seed.hits).toHaveLength(2);await enterLiveSketch(page,seed);await page.getByRole('button',{name:'适合窗口',exact:true}).click();await worldScreen(page,[0,0,0]);
 const original=(await sketchView(page,seed.id)).s;
 // Use visible, separated curve portions; the large circle extends beyond the initial sketch view.
 const choose=async(name:string,reverse=false)=>{await openSketchCommand(page,name);const a=[-52.85109183610791,16.076162767772786,0],b=[44.29659141105835,62.04834752473689,0];await clickReadySketchWorld(page,reverse?b:a);await clickReadySketchWorld(page,reverse?a:b);await expect(page.getByLabel('当前草图动作')).toContainText('选择交点');};
 const hover=async(index:number)=>{const hit=seed.hits[index];const p=await worldScreen(page,[...hit.point,0]);await page.mouse.move(p.x,p.y);await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;let n=0;e.preview?.traverse((o:any)=>{if(o.isPoints)n++});return n})).toBeGreaterThan(0);await expect(page.locator('.sketch-snap-hint span')).toContainText('交点');return p};
 await choose('交点');let p=await hover(0);await page.screenshot({path:testInfo.outputPath('unequal-circles-first-crossing.png')});await page.keyboard.press('Escape');expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await choose('交点',true);p=await hover(0);await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);let saved=(await sketchView(page,seed.id)).s;expect(saved.constraints.filter((c:any)=>c.kind==='POINT_ON_OBJECT')).toHaveLength(2);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);
 await openSketchCommand(page,'点');p=await worldScreen(page,[...seed.hits[1].point,0]);await page.mouse.move(p.x,p.y);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.lastSketchSnap?.kind)).toBe('INTERSECTION');await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);saved=(await sketchView(page,seed.id)).s;expect(saved.constraints.filter((c:any)=>c.kind==='POINT_ON_OBJECT')).toHaveLength(2);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);
 await choose('交点分割');p=await hover(0);const head=(await current(page,seed.id)).document.versionId;await page.mouse.click(p.x,p.y);await expect(page.getByLabel('当前草图动作')).toContainText('选择第二个交点');expect((await current(page,seed.id)).document.versionId).toBe(head);p=await hover(1);await page.screenshot({path:testInfo.outputPath('unequal-circles-second-split-point.png')});await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);saved=(await sketchView(page,seed.id)).s;expect(saved.entities.every((e:any)=>e.kind==='ARC')).toBe(true);expect(new Set(saved.entities.map((e:any)=>e.id)).size).toBe(4);assertSketchJunctions(saved,seed.hits,4);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(original);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(saved);await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await sketchView(page,seed.id)).s).toEqual(saved);
 await enterLiveSketch(page,seed);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(2);
 await choose('交点分割');await page.getByRole('button',{name:'工具选项',exact:true}).click();const options=page.getByRole('dialog',{name:'工具选项',exact:true});await options.getByRole('combobox',{name:'分割对象',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('第一条曲线',{exact:true}).click();await page.getByRole('button',{name:'工具选项',exact:true}).click();
 p=await hover(0);await page.mouse.click(p.x,p.y);p=await hover(1);await page.mouse.click(p.x,p.y);await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);const first=(await sketchView(page,seed.id)).s;expect(first.entities.filter((e:any)=>e.kind==='CIRCLE')).toHaveLength(1);assertSketchJunctions(first,seed.hits,2,'small');await page.screenshot({path:testInfo.outputPath('first-curve-cut-with-point-on-object.png')});
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(original);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(first);await page.reload();await expect(page.locator('canvas')).toBeVisible();assertSketchJunctions((await sketchView(page,seed.id)).s,seed.hits,2,'small');expect(errors).toEqual([]);
});

function assertSketchJunctions(sketch:any,hits:any[],count:number,support?:string){
 expect(['UNDER_CONSTRAINED','FULLY_CONSTRAINED']).toContain(sketch.solve.status);
 const key=(r:any)=>`${r.entityId}/${r.subElement}`;
 for(const hit of hits){
  const refs=sketch.entities.filter((e:any)=>e.kind==='ARC').flatMap((e:any)=>['START','END'].flatMap(sub=>{const angle=sub==='START'?e.startAngle:e.endAngle,p=[e.center.x+e.radius*Math.cos(angle),e.center.y+e.radius*Math.sin(angle)];return Math.hypot(p[0]-hit.point[0],p[1]-hit.point[1])<1e-6?[{entityId:e.id,subElement:sub}]:[]}));
  expect(refs).toHaveLength(count);const seen=new Set([key(refs[0])]);
  for(let changed=true;changed;){changed=false;for(const c of sketch.constraints){if(c.suppressed||c.kind!=='COINCIDENT')continue;const [a,b]=c.references.map(key);if(seen.has(a)!==seen.has(b)){seen.add(a);seen.add(b);changed=true}}}
  expect(refs.every((r:any)=>seen.has(key(r)))).toBe(true);
  expect(sketch.constraints.filter((c:any)=>!c.suppressed&&c.kind==='COINCIDENT'&&c.references.every((r:any)=>seen.has(key(r))))).toHaveLength(count-1);
  if(support)expect(sketch.constraints.filter((c:any)=>!c.suppressed&&c.kind==='POINT_ON_OBJECT'&&seen.has(key(c.references[0]))&&c.references[1].entityId===support)).toHaveLength(1);
 }
}

test('split circles retain a closed profile after viewport and tree segment deletion',async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Split deletion closed profile acceptance');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'small',name:'Circle.2',kind:'CIRCLE',role:'PROFILE',center:{x:-1.974265603059874,y:58.381854261911535},radius:42.94484989839571}},{type:'ADD_ENTITY',entity:{id:'large',name:'Circle.1',kind:'CIRCLE',role:'PROFILE',center:{x:114.22536703417461,y:-25.665452839777465},radius:175.63152894299873}}]});
  const hits=await api.sketchIntersections(id,{versionId:v.document.versionId,sketchId:sketch,entityIds:['small','large']});
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'SPLIT_INTERSECTION',operationId:'split-delete-browser',entityIds:['small','large'],parameters:hits.intersections.flatMap(h=>h.parameters),mode:'BOTH'}]});
  const s=v.part!.features.find(f=>f.id===sketch)!.sketch!,arc=s.entities.find(e=>e.sourceEntityId==='small'&&e.id!=='small')!;
  const angle=(arc.startAngle!+arc.endAngle!)/2;
  return {id,sketch,arcId:arc.id,arcName:arc.name,arcMidpoint:[arc.center!.x+arc.radius!*Math.cos(angle),arc.center!.y+arc.radius!*Math.sin(angle),0],hits:hits.intersections,original:s};
 });
 await enterLiveSketch(page,seed);await clickReadySketchWorld(page,seed.arcMidpoint);await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selection?.entityId})).toBe(seed.arcId);await page.keyboard.press('Delete');await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);
 const revealTree=treeNavigator(page);await revealTree('Circle.1');const row=page.getByRole('treeitem').filter({has:page.getByText('Circle.1',{exact:true})}).last();await row.click({button:'right'});await page.getByRole('menuitem',{name:/删除/}).last().click();await revealTree('');await expect.poll(async()=>(await current(page,seed.id)).sketchAnalyses[seed.sketch].status).toBe('CLOSED');
 const closed=(await sketchView(page,seed.id)).s;expect(closed.entities).toHaveLength(2);expect(closed.entities.some((e:any)=>e.id===seed.arcId||e.id==='large')).toBe(false);expect(closed.constraints).toHaveLength(2);assertSketchJunctions(closed,seed.hits,2);await page.screenshot({path:testInfo.outputPath('surviving-arcs-have-explicit-closed-junctions.png')});
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(seed.original);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(3);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await sketchView(page,seed.id)).s).toEqual(closed);
 await page.getByRole('button',{name:'退出草图',exact:true}).click();await revealTree('Sketch.1');await page.getByRole('treeitem').filter({has:page.getByText('Sketch.1',{exact:true})}).last().click();await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('2 mm');await ready(page,dialog);const head=(await current(page,seed.id)).document.versionId;await page.screenshot({path:testInfo.outputPath('closed-profile-extrusion-preview.png')});await dialog.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);
 await openCommand(page,'拉伸');await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('2 mm');await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const final=await current(page,seed.id);const feature=final.part.features.at(-1);expect(feature.evaluationStatus??'').not.toMatch(/FAILED|BLOCKED/);expect(Object.values(final.artifacts).some((a:any)=>a.topology.solids>0&&a.validationPolicy==='occccad.geometry.brep-valid.v1')).toBe(true);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();const reopened=await current(page,seed.id);expect(reopened.part.features.at(-1).id).toBe(feature.id);expect(reopened.sketchAnalyses[seed.sketch].status).toBe('CLOSED');expect((await sketchView(page,seed.id)).s).toEqual(closed);expect(errors).toEqual([]);
});

for(const mode of ['LINEAR','CIRCULAR','MIRROR'] as const)test(`draft additive range ${mode} picks angle face, previews, cancels and restores history`,async({page},testInfo)=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Draft range UI baseline');const id=v.document.id;
  for(const [x,y,X,Y,h] of [[-23,-16,20,18,4],[7,-2,11,2,14]]){
   v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x,y},second:{x:X,y:Y}}]});
   v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:h});
  }
  const boss=v.part!.features.at(-1)!,body=boss.bodyId!,key=v.part!.bodies.find(b=>b.id===body)!.geometryKey!;let selection;
  for(let local=1;local<=Number(v.artifacts[key].topology.faces);local++){
   const p=await api.getTopologyProperties(id,key,'FACE',local,v.document.versionId);
   if(p.persistentSelection?.anchor.featureId===boss.id&&(p.properties.snapCenter as number[])?.[0]>10.9){selection=p.persistentSelection;break;}
  }
  if(!selection)throw Error('boss side missing');
  v=await api.command(id,{type:'CREATE_MODIFY_FEATURE',feature:{type:'DRAFT',bodyId:body,angle:3,neutralPlaneId:'datum-xy',selections:[{selection,sourceVersionId:v.document.versionId,sourceFeatureId:boss.id}]}});
  const draft=v.part!.features.at(-1)!,result=v.part!.bodies.find(b=>b.id===body)!.geometryKey!;let anglePoint:number[]|undefined;
  for(let local=1;local<=Number(v.artifacts[result].topology.faces);local++){const p=await api.getTopologyProperties(id,result,'FACE',local,v.document.versionId);if(p.persistentSelection?.anchor.featureId===draft.id&&p.persistentSelection.anchor.outputSlot.startsWith('DRAFTED_FROM/')){anglePoint=p.properties.snapCenter as number[];break;}}
  if(!anglePoint)throw Error('draft angle face missing');
  return {id,boss,draft,anglePoint,body,version:v.document.versionId,volume:Number((await api.getTopologyProperties(v.document.id,(v.artifacts[v.part!.bodies.find(b=>b.id===body)!.geometryKey!]).geometryKey!,"BODY",0,v.document.versionId)).properties.volume)};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 const angle=seed.anglePoint;
 await expect.poll(async()=>{const screen=await worldScreen(page,angle);return page.evaluate(({x,y})=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect();return e.hitTest(x-r.x,y-r.y)?.associatedFeatureIds??[]},screen)}).toContain(seed.draft.id);
 await clickWorld(page,angle);await page.screenshot({path:testInfo.outputPath('draft-angle-face-selection.png')});
 const revealTree=treeNavigator(page),tree=(id:string)=>page.locator(`[role=treeitem][data-tree-key$="feature:${id}"]`);
 const configure=async()=>{
  await openCommand(page,mode==='MIRROR'?'镜像':'阵列');const d=page.getByRole('dialog',{name:mode==='MIRROR'?'创建镜像':'创建阵列',exact:true});
  if(!(await d.getByRole('group',{name:'种子',exact:true}).textContent())?.includes(seed.draft.name!)){await revealTree(seed.draft.name!);await tree(seed.draft.id).click();}
  await expect(d.getByRole('group',{name:'种子',exact:true})).toContainText(seed.draft.name!);
  if(mode==='MIRROR'){await d.getByRole('button',{name:'选择镜像平面',exact:true}).click();await revealTree('YZ');await page.getByRole('treeitem').filter({has:page.getByText('YZ Plane',{exact:true})}).last().click();}
  else {if(mode==='CIRCULAR')await d.getByLabel('阵列方式').getByText('圆周',{exact:true}).click();await d.getByRole('combobox',{name:'数量',exact:true}).fill('2');if(mode==='LINEAR'){await d.getByRole('combobox',{name:'间距 / 跨度 (mm)',exact:true}).fill('18');await d.getByRole('switch',{name:'反向',exact:true}).click();}}
  await ready(page,d);return d;
 };
 let d=await configure();expect((await current(page,seed.id)).document.versionId).toBe(seed.version);await d.getByRole('button',{name:/取\s*消/}).click();await expect(d).toHaveCount(0);expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await revealTree('');d=await configure();await page.screenshot({path:testInfo.outputPath(`${mode}-draft-range-preview.png`)});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 let saved=await current(page,seed.id);const pattern=saved.part.features.at(-1);expect(pattern.pattern).toMatchObject({sourceKind:'FEATURE_DELTA',startFeatureId:seed.boss.id,source:{featureId:seed.draft.id}});
 const volume=async (v:any)=>(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey]));
 expect((await volume(saved))).toBeCloseTo(2*seed.volume-43*34*4,5);
 // Real input-stage responses intentionally arrive after the fast no-op preview.
 await page.route('**/api/documents/**/feature-input',async route=>{await new Promise(resolve=>setTimeout(resolve,800));await route.continue();});
 await revealTree(pattern.name);await tree(pattern.id).dblclick();d=page.getByRole('dialog',{name:mode==='MIRROR'?'编辑镜像':'编辑阵列',exact:true});await ready(page,d);await expect(d.getByRole('group',{name:'种子',exact:true})).toContainText(seed.draft.name!);await d.getByRole('button',{name:/取\s*消/}).click();await expect(d).toHaveCount(0);await page.unrouteAll({behavior:'wait'});
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await volume(await current(page,seed.id)))).toBeCloseTo(seed.volume,5);
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(pattern.id);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();saved=await current(page,seed.id);expect(saved.part.features.at(-1).pattern).toEqual(pattern.pattern);expect(errors).toEqual([]);
});

for(const [target,shaft] of [[16,false],[24,false],[36,true],[44,true]] as const)test(`Resize ${shaft?"shaft":"bore"} reads diameter and derives direction for ${target} mm`,async({page})=>{
 await login(page);
 const title=shaft?'修改轴径':'修改孔径',point:[number,number,number]=shaft?[14,-14,8]:[0,0,15];
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Bore direction');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[20,10].map(radius=>({type:'ADD_ENTITY',entity:{id:'c'+radius,kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius}}))});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:15});
  return {id,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,title);
 const d=page.getByRole('dialog',{name:title,exact:true});
 await expect(d).toBeVisible();await clickWorld(page,point);
 await expect(d).toContainText(shaft?'⌀40 mm':'⌀20 mm');
 await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 const input=d.getByRole('combobox');
 await input.fill(String(target));await input.blur();
 await expect(d).toContainText(shaft?target===36?'缩小轴径':'扩大轴径':target===16?'缩小孔径':'扩大孔径');await ready(page,d);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f).toMatchObject({type:shaft?'RESIZE_SHAFT':'RESIZE_BORE',operation:target===16||target===44?'ADD':'REMOVE'});
 const a=v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey];
 expect(await measuredArtifactVolume(page,a)).toBeCloseTo((shaft?(target/2)**2-100:400-(target/2)**2)*Math.PI*15,4);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,title);await expect(d).toBeVisible();await clickWorld(page,point);
 await expect(d).toContainText(`⌀${target} mm`);
 await input.fill(shaft?'40':'20');await input.blur();await ready(page,d);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const restored=await current(page,seed.id),last=restored.part.features.at(-1);
 expect(last.geometry.inputs[0].selection.sourceFeatureId).toBe(f.id);
 const result=restored.artifacts[restored.part.bodies.find((b:any)=>b.id===last.bodyId).geometryKey];
 expect(await measuredArtifactVolume(page,result)).toBeCloseTo(300*Math.PI*15,4);
});

test('Sweep aligns a displaced profile and fixes its attitude along an arc',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Fixed sweep');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'Offset',origin:[0,0,12],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  const profile=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:profile,operations:[{type:'ADD_ENTITY',entity:{id:'disc',kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:2}}]});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const path=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:path,operations:[{type:'ADD_ENTITY',entity:{id:'arc',kind:'ARC',role:'PROFILE',center:{x:0,y:20},radius:20,startAngle:-Math.PI/2,endAngle:-Math.PI/6}}]});
  return{id,profile,path,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'扫掠');
 const d=page.getByRole('dialog',{name:'创建 扫掠',exact:true});
 await d.getByText('对齐路径起点',{exact:true}).click();
 await d.getByText('固定姿态',{exact:true}).click();
 await clickWorld(page,[0,0,12]);
 // The only region completes the section. One click selects the curve and its source sketch.
 const mid:[number,number,number]=[10,20-10*Math.sqrt(3),0];
 await expect(d.getByRole('button',{name:'选择路径曲线',exact:true})).toHaveAttribute('aria-pressed','true');
 await clickWorld(page,mid);await ready(page,d);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f.sweep).toMatchObject({alignProfile:true,frameMode:'FIXED',path:{sketchId:seed.path,entityIds:['arc']}});
 const a=v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey];
 expect(await measuredArtifactVolume(page,a)).toBeCloseTo(4*Math.PI*20*Math.sin(Math.PI/3),4);
});

test('Sweep creates from profile and viewport path, cancels and restores history',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Sweep interaction');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'YZ'});const profile=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:profile,operations:[{type:'ADD_ENTITY',entity:{id:'section',kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:2}}]});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const path=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:path,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'LINE',role:'PROFILE',start:{x:0,y:0},end:{x:20,y:0}}},{type:'ADD_ENTITY',entity:{id:'b',kind:'LINE',role:'PROFILE',start:{x:20,y:0},end:{x:20,y:20}}},{type:'ADD_CONSTRAINT',constraint:{id:'join',kind:'COINCIDENT',references:[{target:'ENTITY',entityId:'a',subElement:'END'},{target:'ENTITY',entityId:'b',subElement:'START'}]}}]});
  return{id,profile,path,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'扫掠');
 const d=page.getByRole('dialog',{name:'创建 扫掠',exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","profile-region");
 await clickWorld(page,[0,0,0]);
 await d.getByRole('button',{name:'选择路径草图',exact:true}).click();await clickWorld(page,[10,0,0]);await expect(d.getByRole('button',{name:'选择路径曲线',exact:true})).toHaveAttribute('aria-pressed','true');await clickWorld(page,[10,0,0]);await clickWorld(page,[20,10,0]);
 await ready(page,d);await expect(d.getByRole('combobox',{name:/路径草图|路径曲线/})).toHaveCount(0);await expect(d.getByRole('group',{name:'路径曲线',exact:true})).toContainText('2 项');await expect(d.getByLabel(quantityLabel('长度','mm'),{exact:true})).toHaveCount(0);
 await d.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await openCommand(page,'扫掠');
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","profile-region");
 await clickWorld(page,[0,0,0]);await d.getByRole('button',{name:'选择路径草图',exact:true}).click();await clickWorld(page,[10,0,0]);await expect(d.getByRole('button',{name:'选择路径曲线',exact:true})).toHaveAttribute('aria-pressed','true');await clickWorld(page,[10,0,0]);await d.getByText('连续链',{exact:true}).click();await ready(page,d);
 await expect(d.getByText(/已连接 2 条曲线/)).toBeVisible();
 await page.screenshot({path:info.outputPath('sweep-miter-preview.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const committed=await current(page,seed.id),feature=committed.part.features.at(-1);expect(feature.type).toBe('SWEEP');expect(feature.sweep.path).toMatchObject({entityIds:['a'],follow:'CONTINUOUS'});expect(feature.sweep.path.direction.entityId).toBe('a');
 expect((await measuredArtifactVolume(page,committed.artifacts[committed.part.bodies.find((b:any)=>b.id===feature.bodyId).geometryKey]))).toBeCloseTo(160*Math.PI,5);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.some((f:any)=>f.id===feature.id)).toBe(false);
 await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).id).toBe(feature.id);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(feature.name);await page.getByRole('treeitem').filter({hasText:feature.name}).first().dblclick();const edit=page.getByRole('dialog',{name:'编辑 扫掠',exact:true});await ready(page,edit);await edit.getByRole('button',{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test('engineering hole group picks two points and preserves drill and annotation quantities',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Engineering hole group UI');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const base=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:base,operations:[{type:'ADD_RECTANGLE',first:{x:-30,y:-20},second:{x:30,y:20}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const s=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:s,operations:[{type:'ADD_ENTITY',entity:{id:'a',kind:'POINT',role:'CONSTRUCTION',point:{x:-10,y:0}}},{type:'ADD_ENTITY',entity:{id:'b',kind:'POINT',role:'CONSTRUCTION',point:{x:10,y:0}}}]});return{id,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'孔');const d=page.getByRole('dialog',{name:'创建 孔',exact:true});
 await d.getByRole('switch',{name:'多点孔组',exact:true}).check();await d.getByRole('switch',{name:'反向',exact:true}).check();await d.getByLabel(quantityLabel('直径','mm'),{exact:true}).fill('4 mm / 2');await d.getByLabel(quantityLabel('深度','mm'),{exact:true}).fill('5');
 await d.getByRole('switch',{name:'锥形钻尖',exact:true}).check();await d.getByRole('combobox',{name:'钻尖夹角（°）',exact:true}).fill('120');await d.getByRole('switch',{name:'螺纹工程标注',exact:true}).check();
 await d.getByRole('textbox',{name:'螺纹规格标记',exact:true}).fill('M3x0.5');await d.getByRole('combobox',{name:quantityLabel('公称螺纹直径','mm'),exact:true}).fill('3');await d.getByRole('combobox',{name:quantityLabel('螺距','mm'),exact:true}).fill('0.5');await d.getByRole('combobox',{name:quantityLabel('螺纹标注深度','mm'),exact:true}).fill('4');
 const pick=d.getByRole('button',{name:'选择定位点',exact:true});if(await pick.getAttribute('aria-pressed')!=='true')await pick.click();await clickWorld(page,[-10,0,20]);await clickWorld(page,[10,0,20]);await ready(page,d);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await expect(d.getByRole('switch',{name:'螺纹工程标注',exact:true})).toBeChecked();await expect(d.getByText(/仅保存工程标注/)).toHaveCount(0);await page.screenshot({path:info.outputPath('engineering-hole-group-preview.png')});
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const v=await current(page,seed.id),f=v.part.features.at(-1);expect(f.holePoints).toHaveLength(2);expect(f.drillTipAngle).toBeCloseTo(120,10);expect(f.thread).toMatchObject({mode:'ANNOTATION',designation:'M3x0.5',pitch:0.5,depth:4});expect((await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey]))).toBeCloseTo(48000-2*(5*Math.PI+Math.PI/Math.tan(Math.PI/3)/3),5);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(f.name);await page.getByRole('treeitem').filter({hasText:f.name}).first().dblclick();const edit=page.getByRole('dialog',{name:'编辑 孔',exact:true});await ready(page,edit);await expect(edit.getByRole('switch',{name:'多点孔组',exact:true})).toBeChecked();await expect(edit.getByRole('combobox',{name:quantityLabel('螺距','mm'),exact:true})).toHaveValue('0.5');await edit.getByRole('button',{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test('Loft G2 picks stable cylindrical supports and edits influence without committing',async({page},info)=>{
 page.setDefaultTimeout(15_000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Loft G2 interaction');const id=v.document.id;
  const sketch=async(z:number,r:number)=>{v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,z],normal:[0,0,1],uDirection:[1,0,0]});v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const s=v.part!.features.at(-1)!;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:s.id,operations:[{type:'ADD_ENTITY',entity:{id:'circle',kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:r}}]});return s;};
  const base=await sketch(0,10);v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base.id,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});const lower=await sketch(10,10),upper=await sketch(30,5);v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:upper.id,generator:'LINEAR_EXTRUDE',operation:'NEW_BODY',length:10});return{id,lower,upper,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'放样');const d=page.getByRole('dialog',{name:'创建 放样',exact:true});
 await d.getByText('新实体',{exact:true}).click();
 for(const s of [seed.lower,seed.upper]){await treeNavigator(page)(s.name!);await page.getByRole('treeitem').filter({hasText:s.name!}).first().click();}
 const setCondition=async(label:string,point:number[])=>{await d.getByRole('combobox',{name:`${label}条件`,exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('匹配曲率 G2',{exact:true}).click();await clickWorld(page,point);};
 await setCondition('起端',[10,0,5]);await setCondition('末端',[5,0,35]);await ready(page,d);
 for(const name of ['匹配切向 G1','匹配曲率 G2']){
  await d.getByRole('combobox',{name:'起端条件',exact:true}).click();
  await page.locator('.ant-select-dropdown:visible').getByText(name,{exact:true}).click();
  await expect(d.locator('[data-state="RESOLVED"]')).toHaveCount(2);
 }
 await ready(page,d);await page.screenshot({path:info.outputPath('loft-g2-preview.png')});expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const v=await current(page,seed.id),f=v.part.features.at(-1);expect(f.loftStart).toMatchObject({condition:'G2',magnitude:1});expect(f.loftStart.supports).toHaveLength(1);expect(f.loftEnd.supports).toHaveLength(1);expect((await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey]))).toBeCloseTo(20*Math.PI*(50+25*181/462),5);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(f.name);await page.getByRole('treeitem').filter({hasText:f.name}).first().dblclick();const edit=page.getByRole('dialog',{name:'编辑 放样',exact:true});await ready(page,edit);await expect(edit.locator('[data-state="RESOLVED"]')).toHaveCount(2);await edit.getByRole('combobox',{name:'起端影响系数',exact:true}).fill('0.8');await ready(page,edit);await edit.getByRole('button',{name:/取\s*消/}).click();expect((await current(page,seed.id)).document.versionId).toBe(v.document.versionId);expect(errors).toEqual([]);
});

test('pattern member reexecution chooses recipe and repairs a failed slot',async({page},info)=>{
 page.setDefaultTimeout(15_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Pattern recipe interaction');const id=v.document.id;v=await api.command(id,{type:'CREATE_PARAMETER',name:'pitch',value:10,unit:'mm'});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const base=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:base,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:30,y:10}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,2],normal:[-1/3,0,1],uDirection:[0,1,0]});const end=v.part!.datumPlanes.at(-1)!.id;v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});const profile=v.part!.features.at(-1)!.id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:profile,operations:[{type:'ADD_ENTITY',entity:{id:'circle',kind:'CIRCLE',role:'PROFILE',center:{x:5,y:5},radius:1}}]});v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:profile,generator:'LINEAR_EXTRUDE',operation:'REMOVE',extent:'TO_PLANE',terminationPlaneId:end,reversed:true});return{id,source:v.part!.features.at(-1)!,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'阵列');const d=page.getByRole('dialog',{name:'创建阵列',exact:true});await treeNavigator(page)(seed.source.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.source.id}"]`).click();
 await d.getByRole('button',{name:'选择方向',exact:true}).click();
 await treeNavigator(page)('X Axis');await page.getByRole('treeitem').filter({has:page.getByText('X Axis',{exact:true})}).last().click();
 await d.getByLabel('数量',{exact:true}).fill('3');const spacing=d.getByRole('combobox',{name:'间距 / 跨度 (mm)',exact:true});await spacing.fill('pi');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(spacing).toHaveValue('pitch');await d.getByRole('button',{name:'设置种子 1',exact:true}).click();await d.getByRole('combobox',{name:'种子 1 求值方式',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('成员位置重执行',{exact:true}).click();await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);await page.screenshot({path:info.outputPath('pattern-reexecution-preview.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);expect(f.pattern.sourceKind).toBe('FEATURE_REEXECUTION');expect(v.part.parameters.find((p:any)=>p.ownerFeatureId===f.id&&p.propertySlot==='pattern:spacing').source.expression.sourceText).toBe('pitch');expect((await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey]))).toBeCloseTo(6000-39*Math.PI,5);
 await page.evaluate(async({id,fid})=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');await api.command(id,{type:'SET_PARAMETER_VALUE',parameterId:`parameter:${fid}:pattern:spacing`,value:20,unit:'mm'});
 },{id:seed.id,fid:f.id});await page.reload();await expect(page.locator('canvas')).toBeVisible();await page.getByRole('button',{name:'修复阵列成员',exact:true}).click();const edit=page.getByRole('dialog',{name:'编辑阵列',exact:true});await edit.getByLabel('跳过槽位（从 0 开始）',{exact:true}).fill('2');await ready(page,edit);await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);const repaired=await current(page,seed.id);expect(repaired.part.features.at(-1).pattern.skippedSlots).toEqual([2]);expect((await measuredArtifactVolume(page,repaired.artifacts[repaired.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey]))).toBeCloseTo(6000-26*Math.PI,5);expect(errors).toEqual([]);
});

test('confirmation joins a pending candidate without a second preview or Revision',async({page})=>{
 await login(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production API
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Immediate confirmation acceptance'),id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:20,y:10}}]});
  return {id,sketchId,sketchName:v.part!.features.at(-1)!.name!,revision:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 const priorHistory=(await (await page.request.get(`/api/documents/${seed.id}/history`)).json()).history.length;
 // Hold an actual completed backend response at the client boundary. Geometry,
 // candidate qualification and final command still use the production service.
 await page.evaluate(async()=>{
  // @ts-ignore production client
  const {api}=await import('/src/api/client.ts');const original=api.previewCommand;
  (window as any).__pendingCandidateCalls=0;
  api.previewCommand=async(...args:Parameters<typeof original>)=>{
   const command=args[1] as any,match=command.length===17||command.feature?.length===17;
   if(match)(window as any).__pendingCandidateCalls++;
   const result=await original(...args);
   if(match){(window as any).__heldCandidate=result;await new Promise<void>(resolve=>{(window as any).__releaseCandidate=resolve});}
   return result;
  };
 });
 await openCommand(page,'拉伸');const d=page.getByRole('dialog',{name:'创建 拉伸',exact:true});
 await treeNavigator(page)(seed.sketchName,`sketch:${seed.sketchId}`);await page.locator(`[role=treeitem][data-tree-key$="sketch:${seed.sketchId}"]`).click();
 await d.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('17 mm');await d.getByLabel(quantityLabel('长度','mm'),{exact:true}).press('Tab');
 await expect.poll(()=>page.evaluate(()=>!!(window as any).__heldCandidate)).toBeTruthy();
 const confirm=d.getByRole('button',{name:confirmCommandName});await expect(confirm).toBeEnabled();await confirm.click();await expect(d.locator("button.ant-btn-loading")).toHaveCount(1);
 await page.evaluate(()=>(window as any).__releaseCandidate());await expect(d).toHaveCount(0);
 const result=await current(page,seed.id);expect(result.part.features.filter((f:any)=>f.type==='LINEAR_EXTRUDE')).toHaveLength(1);expect(result.part.features.at(-1).length).toBe(17);
 expect(await page.evaluate(()=>(window as any).__pendingCandidateCalls)).toBe(1);expect(result.document.versionId).not.toBe(seed.revision);
 const history=await page.request.get(`/api/documents/${seed.id}/history`);const entries=(await history.json()).history;expect(entries).toHaveLength(priorHistory+1);expect(entries.filter((entry:any)=>entry.versionId===result.document.versionId)).toHaveLength(1);
 expect(await measuredArtifactVolume(page,result.artifacts[result.part.bodies[0].geometryKey])).toBeCloseTo(3400,6);expect(errors).toEqual([]);
});

test('flange asymmetric chamfer preserves the reference side through preview and commit',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Asymmetric flange chamfer');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  return {id,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);
 await expect(page.locator('canvas')).toBeVisible();
 await expect(async()=>{await clickWorld(page,[10,0,10]);await expectViewport(viewportProbe(page,'viewport-selection')).toContainText('"edge"');}).toPass({timeout:30_000});
 await openCommand(page,'倒角');
 const dialog=page.getByRole('dialog',{name:'创建 倒角',exact:true});
 await dialog.getByText('双距离',{exact:true}).click();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await clickWorld(page,[3,2,10]);
 await dialog.getByLabel(quantityLabel('第二距离','mm'),{exact:true}).fill('2');
 await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole('button',{name:confirmCommandName}).click();
 await expect(dialog).toHaveCount(0);
 const view=await current(page,seed.id),feature=view.part.features.at(-1);
 expect(feature.chamferMode).toBe('TWO_DISTANCES');
 expect(feature.selections.map((s:any)=>s.selection.expectedType).sort()).toEqual(['EDGE','FACE']);
 expect(await measuredArtifactVolume(page,view.artifacts[view.part.bodies.find((b:any)=>b.id===feature.bodyId).geometryKey])).toBeCloseTo(3980,5);
});

test('rib workbench picks a centerline and reopens its thickness',async({page})=>{
 await login(page);
 const id=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Rib on flange');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-20,y:-20},second:{x:20,y:20}}]});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,16],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  await api.command(id,{type:'EDIT_SKETCH',sketchId:v.part!.features.at(-1)!.id,operations:[{type:'ADD_ENTITY',entity:{id:'rib-line',kind:'LINE',role:'PROFILE',start:{x:-10,y:0},end:{x:10,y:0}}}]});
  return id;
 });
 await page.goto(`/documents/${id}`);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'加强筋');const d=page.getByRole('dialog',{name:'创建 加强筋',exact:true});
 await expect(d.getByRole('group',{name:'筋中心线',exact:true})).toBeVisible();
 await expect.poll(async()=>{const p=await worldScreen(page,[4,0,16]);return page.evaluate(({x,y})=>{const r=document.querySelector('canvas')!.getBoundingClientRect();const hit=(window as any).__cameraEngine.hitTest(x-r.x,y-r.y,true);return hit?.kind+':'+hit?.entityId},{x:p.x,y:p.y})}).toBe('visual:rib-line');
 await clickWorld(page,[4,0,16]);await expect(d.getByRole('group',{name:'筋中心线',exact:true})).toContainText('1 项');await ready(page,d);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,id),f=v.part.features.at(-1);
 expect(f.thinWall).toMatchObject({rib:true,thickness:2,entityIds:['rib-line']});
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey])).toBeCloseTo(16240,5);
 await treeNavigator(page)(f.name);await page.getByRole('treeitem').filter({hasText:f.name}).first().dblclick();
 const edit=page.getByRole('dialog',{name:'编辑 加强筋',exact:true});
 await edit.getByLabel(quantityLabel('筋厚','mm'),{exact:true}).fill('3');
 await edit.getByText('指定向量',{exact:true}).click();
 await edit.getByRole('textbox',{name:'方向分量',exact:true}).fill('0, 3, 4');
 await edit.getByLabel(quantityLabel('筋顶偏移','mm'),{exact:true}).fill('2.5');
 await ready(page,edit);
 await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const updated=await current(page,id);expect(await measuredArtifactVolume(page,updated.artifacts[updated.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey])).toBeCloseTo(16240,5);
 expect(updated.part.features.at(-1).extrusionVector).toEqual([0,3,4]);
 expect(updated.part.features.at(-1).startOffset).toBe(2.5);
});

test('split a flange face and drill standard holes at an endpoint and a circle center',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Flange machining slots');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-20,y:-20},second:{x:20,y:20}}]});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'加工分界',origin:[0,0,0],normal:[1,0,0],uDirection:[0,1,0]});
  return {id,plane:v.part!.datumPlanes.at(-1)!.name};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'分割面');
 const split=page.getByRole('dialog',{name:'创建 分割面',exact:true});
 await expect(split).toBeVisible();await clickWorld(page,[6,5,10]);
 await expect(split.getByRole('group',{name:'面集',exact:true})).toContainText('1 项');
 await split.getByRole('button',{name:'选择分割平面',exact:true}).click();
 await treeNavigator(page)(seed.plane);await page.getByRole('treeitem').filter({hasText:seed.plane}).first().click();
 await ready(page,split);await split.getByRole('button',{name:confirmCommandName}).click();await expect(split).toHaveCount(0);
 await page.evaluate(async id=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,10],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  await api.command(id,{type:'EDIT_SKETCH',sketchId:v.part!.features.at(-1)!.id,operations:[
   {type:'ADD_ENTITY',entity:{id:'hole-line',kind:'LINE',role:'CONSTRUCTION',start:{x:-10,y:0},end:{x:-5,y:0}}},
   {type:'ADD_ENTITY',entity:{id:'hole-circle',kind:'CIRCLE',role:'CONSTRUCTION',center:{x:8,y:5},radius:3}}
  ]});
 },seed.id);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'孔');
 const hole=page.getByRole('dialog',{name:'创建 孔',exact:true});
 await hole.getByRole('switch',{name:'多点孔组',exact:true}).check();
 await hole.getByRole('combobox',{name:'孔径规格',exact:true}).click();
 await page.locator('.ant-select-dropdown:visible').getByText(/M4 ·/).click();
 await hole.getByText('下一面',{exact:true}).click();
 const pick=hole.getByRole('button',{name:'选择定位点',exact:true});
 if(await pick.getAttribute('aria-pressed')!=='true') await pick.click();
 for(const [i,point] of [[-10,0,10],[8,5,10]].entries()) {
  await expect.poll(async()=>{const p=await worldScreen(page,point);return page.evaluate(({x,y})=>{const r=document.querySelector('canvas')!.getBoundingClientRect();return (window as any).__cameraEngine.hitTest(x-r.x,y-r.y,true)?.sketchReference?.subElement??''},p)}).toBe(i===0?'START':'CENTER');
  await clickWorld(page,point);
 }
 await expect(hole.getByRole('group',{name:'定位点',exact:true})).toContainText('2 项');
 await ready(page,hole);await hole.getByRole('button',{name:confirmCommandName}).click();await expect(hole).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f.holePoints.map((p:any)=>p.reference.subElement)).toEqual(['START','CENTER']);
 const line=v.part.features.find((s:any)=>s.id===f.holePoints[0].sketchId).sketch.entities.find((e:any)=>e.id==='hole-line');
 expect(line.startPointId).toBeTruthy();
 expect(f.holePoints[0].reference.pointId).toBe(line.startPointId);
 expect(f.holeStandard).toBe('ISO273_MEDIUM_M4');expect(f.extent).toBe('TO_NEXT');
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey])).toBeCloseTo(16000-20*Math.PI*2.25**2,5);
});

test('gearbox split previews both Bodies and preserves their IDs on a side change',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Gearbox parting plane');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:80,y:60}}]});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:30});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'箱体分型面',origin:[25,0,0],normal:[1,0,0],uDirection:[0,1,0]});
  return {id,body:v.part!.activeBodyId,head:v.document.versionId,plane:v.part!.datumPlanes.at(-1)!.name};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'分割实体');const create=page.getByRole('dialog',{name:'创建 分割实体',exact:true});
 await treeNavigator(page)(seed.plane);await page.getByRole('treeitem').filter({hasText:seed.plane}).first().click();
 await ready(page,create);await worldScreen(page,[25,30,15]);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine?.commandPreview?.children.length)).toBe(2);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await create.getByRole('button',{name:confirmCommandName}).click();await expect(create).toHaveCount(0);
 let v=await current(page,seed.id);
 const owner=v.part.features.find((f:any)=>f.type==='SPLIT_BODY'),other=owner.splitBodyId;
 const volume=(view:any,id:string)=>measuredArtifactVolume(page,view.artifacts[view.part.bodies.find((b:any)=>b.id===id).geometryKey]);
 expect(owner.bodyId).toBe(seed.body);expect(await volume(v,other)).toBeCloseTo(25*60*30,5);
 await page.reload();await treeNavigator(page)(owner.name);
 await page.getByRole('treeitem').filter({hasText:owner.name}).first().dblclick();
 const edit=page.getByRole('dialog',{name:'编辑 分割实体',exact:true});
 await edit.getByText('负侧',{exact:true}).click();
 await edit.getByLabel(quantityLabel('分割偏移','mm'),{exact:true}).fill('2 mm + 3 mm');
 await ready(page,edit);
 await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 v=await current(page,seed.id);expect(v.part.bodies).toHaveLength(2);
 expect(await volume(v,seed.body)).toBeCloseTo(30*60*30,5);expect(await volume(v,other)).toBeCloseTo(50*60*30,5);
});

test('incomplete features stay idle and a whole-face chamfer removes the perimeter',async({page})=>{
 let previews=0;
 page.on('websocket',socket=>socket.on('framesent',({payload})=>{
  if(String(payload).includes('workspace.preview.request.v1'))previews++;
 }));
 await login(page);
 const id=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let view=await api.createDocument('PART','端盖整面倒角');
  const id=view.document.id;
  view=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=view.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  return id;
 });
 await page.goto('/documents/'+id);await expect(page.locator('canvas')).toBeVisible();
 for(const tool of ['阵列','镜像','孔','放样','倒角']){
  const before=previews;
  if(tool==='倒角'){
   const toolbar=page.getByRole('toolbar',{name:'工作台命令'});
   await expect(toolbar.getByRole('button',{name:'圆角',exact:true})).toBeVisible();
   await toolbar.getByRole('button',{name:'圆角与倒角方式'}).click();
   await page.getByRole('menuitem',{name:/倒角/}).click();
  }else await openCommand(page,tool);
  const dialog=page.getByRole('dialog').last();
  await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
  // Wait beyond the command preview debounce to catch a scheduled request.
  await page.waitForTimeout(500);
  expect(previews,tool).toBe(before);
  if(tool==='阵列'){await dialog.getByText('圆周',{exact:true}).click();await page.waitForTimeout(500);expect(previews).toBe(before);}
  await expect(page.locator('.cad-operation-notification')).toHaveCount(0);
  if(tool!=='倒角'){await dialog.getByRole('button',{name:/取\s*消/}).click();continue;}
  await dialog.getByText('整面',{exact:true}).click();
  await clickWorld(page,[2,3,10]);await ready(page,dialog);
  expect(previews).toBeGreaterThan(before);
  await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 }
 const v=await current(page,id),f=v.part.features.at(-1);
 expect(f.selections.map((p:any)=>p.selection.expectedType)).toEqual(['FACE']);
 const d=f.length;
 // Integrate the square frustum over the top chamfer height.
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies[0].geometryKey])).toBeCloseTo(4000-40*d*d+4*d*d*d/3,5);
});

test('a sketch drives a wire point shared by a drilled base and a loft endpoint',async({page})=>{
 await login(page);
 const result=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','共用定位点');
  const id=v.document.id;
  const command=async(input:any)=>{v=await api.command(id,input);return v.part!.features.at(-1)!};
  const profile=await command({type:'CREATE_SKETCH',plane:'XY'});
  await command({type:'EDIT_SKETCH',sketchId:profile.id,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  const pad=await command({type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId:profile.id,operation:'ADD',length:10});
  const pointSketch=await command({type:'CREATE_SKETCH',plane:'XY'});
  const pointId=crypto.randomUUID();
  await command({type:'EDIT_SKETCH',sketchId:pointSketch.id,operations:[{type:'ADD_ENTITY',entity:{id:pointId,kind:'POINT',role:'CONSTRUCTION',point:{x:0,y:0}}}]});
  await command({type:'CREATE_REFERENCE_POINT',name:'轴向端点',referenceConstruction:{mode:'POINT_COORDINATES',coordinates:[0,0,20]}});
  const datum=v.part!.datumPoints!.at(-1)!;
  const parameters={direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:.5,end:1,tension:1};
  const makeGeometry=(name:string,g:any)=>command({type:'CREATE_GEOMETRY_FEATURE',feature:{type:'GEOMETRY',name,geometry:{parameters,...g}}});
  const line=await makeGeometry('混合来源中心线',{kind:'LINE',curve:{points:[
    {id:'a',reference:{kind:'POINT',point:{sketchId:pointSketch.id,reference:{target:'ENTITY',entityId:pointId,subElement:'POINT'}}}},
    {id:'b',reference:{kind:'DATUM',datum:{kind:'POINT',entityId:datum.id}}}]}});
  const ref=(f:any)=>({kind:'RESULT',featureId:f.id,resultId:f.result.id});
  const point=await makeGeometry('中点',{kind:'POINT_ON_CURVE',inputs:[ref(line)]});
  const location={geometry:ref(point)};
  const hole=await command({type:'CREATE_SOLID_FEATURE',feature:{type:'HOLE',bodyId:pad.bodyId,operation:'REMOVE',holePoint:location,holeDirection:{kind:'PLANE',planeId:'datum-xy'},diameter:4,extent:'BLIND',depth:4,reversed:true}});
  const drilled=v.artifacts[v.part!.bodies.find(b=>b.id===pad.bodyId)!.geometryKey!];
  const loft=await command({type:'CREATE_SOLID_FEATURE',feature:{type:'LOFT',operation:'NEW_BODY',sections:[{sketchId:profile.id},{sketchId:'',point:location}]}});
  const loftArtifact=v.artifacts[v.part!.bodies.find(b=>b.id===loft.bodyId)!.geometryKey!];
  const ringProfile=await command({type:'CREATE_SKETCH',plane:'XZ'});
  await command({type:'EDIT_SKETCH',sketchId:ringProfile.id,operations:[{type:'ADD_RECTANGLE',first:{x:3,y:1},second:{x:5,y:4}}]});
  const revolve=await command({type:'CREATE_SOLID_FEATURE',generator:'REVOLVE',operation:'NEW_BODY',angle:360,sketchId:ringProfile.id,axisReference:ref(line)});
  const turned=v.artifacts[v.part!.bodies.find(b=>b.id===revolve.bodyId)!.geometryKey!];
  await command({type:'CREATE_REFERENCE_POINT',name:'螺栓圆首孔',referenceConstruction:{mode:'POINT_COORDINATES',coordinates:[6,0,10]}});
  const offset=await command({type:'CREATE_SOLID_FEATURE',feature:{type:'HOLE',bodyId:pad.bodyId,operation:'REMOVE',holePoint:{geometry:{kind:'DATUM',datum:{kind:'POINT',entityId:v.part!.datumPoints!.at(-1)!.id}}},holeDirection:ref(line),diameter:2,extent:'BLIND',depth:4,reversed:true}});
  await command({type:'CREATE_PATTERN',feature:{type:'SOLID_PATTERN',bodyId:pad.bodyId,operation:'REMOVE',pattern:{kind:'CIRCULAR',count:3,distribution:'FULL_CIRCLE',origin:[0,0,0],direction:[0,0,1],axisReference:ref(line),centerGeometry:ref(point),source:{bodyId:pad.bodyId,featureId:offset.id},sourceKind:'GENERATOR_TOOL'}}});
  const circle=v.artifacts[v.part!.bodies.find(b=>b.id===pad.bodyId)!.geometryKey!];
  return {id,drilled,turned,circle,loftArtifact,pointId:point.id,hole:hole.holePoint,endpoint:loft.sections!.at(-1)!.point};
 });
 await page.goto('/documents/'+result.id);
 expect(result.hole?.geometry?.featureId).toBe(result.pointId);
 expect(result.endpoint?.geometry?.featureId).toBe(result.pointId);
 expect(await measuredArtifactVolume(page,result.turned)).toBeCloseTo(48*Math.PI,5);
 expect(await measuredArtifactVolume(page,result.circle)).toBeCloseTo(4000-28*Math.PI,5);
 expect(await measuredArtifactVolume(page,result.drilled)).toBeCloseTo(4000-16*Math.PI,5);
 expect(await measuredArtifactVolume(page,result.loftArtifact)).toBeCloseTo(4000/3,5);
});

test('grid locators preview all output bodies and preserve skipped slot identity',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Grid locator fixture');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:2,y:2}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:3});
  return {id,source:v.part!.features.at(-1)!,head:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 const reveal=treeNavigator(page);
 await openCommand(page,'阵列');
 const d=page.getByRole('dialog',{name:'创建阵列',exact:true});
 await d.getByLabel('阵列方式').getByText('二维',{exact:true}).click();
 await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await d.getByRole('button',{name:'选择种子',exact:true}).click();await reveal(seed.source.name!);
 await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.source.id}"]`).click();
 for(const [field,axis] of [['方向','X Axis'],['第二方向','Y Axis']]){
  await d.getByRole('button',{name:'选择'+field,exact:true}).click();await reveal(axis);
  await page.getByRole('treeitem').filter({has:page.getByText(axis,{exact:true})}).last().click();
 }
 await d.getByLabel('数量',{exact:true}).fill('2');
 await d.getByLabel('材料').getByText('独立实体',{exact:true}).click();
 await d.getByLabel('跳过槽位（从 0 开始）',{exact:true}).fill('256');
 await ready(page,d);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id);const children=v.part.features.filter((f:any)=>f.type==='PATTERN_RESULT');
 expect(children.map((f:any)=>f.patternMemberSlot)).toEqual([1,257]);expect(v.part.bodies).toHaveLength(3);
 for(const body of v.part.bodies)expect(await measuredArtifactVolume(page,v.artifacts[body.geometryKey])).toBeCloseTo(12,5);
 await reveal(seed.source.name!);
 const source=page.locator(`[role=treeitem][data-tree-key$="pad:${seed.source.id}"]`);
 await source.click({button:'right'});
 await page.getByRole('menuitem',{name:'对象',exact:true}).hover();
 await page.getByRole('menuitem',{name:/^在此步骤后插入/}).hover();
 await page.getByRole('menuitem',{name:'镜像',exact:true}).click();
 const mirror=page.getByRole('dialog',{name:'创建镜像',exact:true});
 await expect(mirror).toBeVisible();
 const seedRow=mirror.getByRole('listitem').filter({hasText:seed.source.name});
 if(!await seedRow.isVisible())await source.click();
 await expect(seedRow).toBeVisible();await mirror.getByRole('button',{name:'选择镜像平面',exact:true}).click();
 await reveal('YZ');await page.getByRole('treeitem').filter({has:page.getByText('YZ Plane',{exact:true})}).last().click();
 await ready(page,mirror);expect((await current(page,seed.id)).document.versionId).toBe(v.document.versionId);
 await mirror.getByRole('button',{name:confirmCommandName}).click();await expect(mirror).toHaveCount(0);
 const inserted=await current(page,seed.id);
 const anchor=inserted.part.features.findIndex((f:any)=>f.id===seed.source.id);
 expect(inserted.part.features[anchor+1].pattern.kind).toBe('MIRROR');
 expect(inserted.part.features[anchor+2].pattern.kind).toBe('GRID');
 expect(inserted.part.features.filter((f:any)=>f.type==='PATTERN_RESULT').map((f:any)=>f.bodyId)).toEqual(children.map((f:any)=>f.bodyId));

});

test('bearing seat rounds a whole mounting face and reopens the face definition',async({page})=>{
 await login(page);
 const id=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','轴承座孔口圆角');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[10,4].map(radius=>({type:'ADD_ENTITY',entity:{id:crypto.randomUUID(),kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius}}))});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:12});
  return id;
 });
 await page.goto('/documents/'+id);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'圆角');
 const dialog=page.getByRole('dialog').last();await dialog.getByText('整面',{exact:true}).click();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await clickWorld(page,[7,1,12]);await ready(page,dialog);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 await page.reload();const view=await current(page,id),f=view.part.features.at(-1);
 expect(f.type).toBe('FILLET');expect(f.selections.map((p:any)=>p.selection.expectedType)).toEqual(['FACE']);
 expect(await measuredArtifactVolume(page,view.artifacts[view.part.bodies[0].geometryKey])).toBeCloseTo(Math.PI*84*12-28*Math.PI*(1-Math.PI/4),4);
 await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(f.name);
 await page.getByRole('treeitem').filter({hasText:f.name}).first().dblclick();
 const edit=page.getByRole('dialog',{name:'编辑 圆角',exact:true});await ready(page,edit);
 await expect(edit.getByText('圆角面',{exact:true})).toBeVisible();
 await edit.getByRole('button',{name:/取\s*消/}).click();
 expect((await current(page,id)).document.versionId).toBe(view.document.versionId);
});

test('editor and tree apply suppression directly and recover through history',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','圆角抑制修复');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:20,y:30}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:50});
  const pad=v.part!.features.at(-1)!,body=v.part!.bodies.find(b=>b.id===pad.bodyId)!;
  const edge=await api.getTopologyProperties(id,body.geometryKey!,'EDGE',1,v.document.versionId);
  v=await api.command(id,{type:'CREATE_MODIFY_FEATURE',feature:{type:'FILLET',bodyId:body.id,length:1,selections:[{selection:edge.persistentSelection,sourceVersionId:v.document.versionId}]}});
  return {id,pad:pad.name,fillet:v.part!.features.at(-1)!.name,head:v.document.versionId};
 });
 await page.goto('/documents/'+seed.id);
 const tree=page.getByRole('treeitem').filter({hasText:seed.pad}).first();
 const toggle=async(name:string)=>{
  await treeNavigator(page)(seed.pad);await tree.click({button:'right'});
  await page.getByRole('menuitem',{name:'对象',exact:true}).hover();
  await page.getByRole('menuitem',{name,exact:true}).click();
 };
 const failed=async()=> (await current(page,seed.id)).part?.features.find((f:any)=>f.name===seed.fillet)?.evaluationStatus==='FAILED';
 await treeNavigator(page)(seed.pad);await tree.dblclick();
 await page.getByRole('switch',{name:'抑制'}).click();
 await expect.poll(failed).toBe(true);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.locator('.cad-failed-body-notice')).toHaveCount(0);
 await treeNavigator(page)(seed.fillet);
 await expect(page.getByRole('treeitem').filter({hasText:seed.fillet}).first().getByLabel('状态 计算失败')).toBeVisible();
 await toggle('解除抑制');await expect.poll(failed).toBe(false);
 await toggle('抑制');await expect.poll(failed).toBe(true);
 for(const [type,expected] of [['UNDO',false],['REDO',true]] as const){
  await page.evaluate(async({id,type})=>{
   // @ts-ignore production Vite module
   const {restApi:api}=await import('/src/api.ts');await api.command(id,{type});
  },{id:seed.id,type});
  await page.reload();await expect.poll(failed).toBe(expected);
 }

});

test('multi-component split requires a face and only partitions its selected stock',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','并排毛坯按分量分割');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_RECTANGLE',first:{x:-20,y:-5},second:{x:-10,y:5}},
   {type:'ADD_RECTANGLE',first:{x:10,y:-5},second:{x:30,y:5}}
  ]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:40});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',name:'毛坯中面',origin:[0,0,0],normal:[0,1,0],uDirection:[1,0,0]});
  return {id,owner:v.part!.activeBodyId,head:v.document.versionId};
 });
 await page.goto('/documents/'+seed.id);await openCommand(page,'分割实体');
 const dialog=page.getByRole('dialog',{name:'创建 分割实体',exact:true});
 await treeNavigator(page)('毛坯中面');await page.getByRole('treeitem').filter({hasText:'毛坯中面'}).first().click();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await dialog.getByRole('button',{name:'选择分割分量'}).click();await clickWorld(page,[-15,2,40]);
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),split=v.part.features.find((f:any)=>f.type==='SPLIT_BODY');
 expect(split.selections[0].selection.expectedType).toBe('FACE');
 const volume=async(id:string)=>measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===id).geometryKey]);
 expect(await volume(seed.owner)).toBeCloseTo(10000,5);expect(await volume(split.splitBodyId)).toBeCloseTo(2000,5);
});

test('Pad creation reuses the last committed length after closing the editor',async({page})=>{
 await login(page);
 const part=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','拉伸默认值');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',operation:'ADD',sketchId,length:10});
  return {id,pad:v.part!.features.at(-1)!};
 });
 await page.goto('/documents/'+part.id);await treeNavigator(page)(part.pad.name!);
 await page.locator(`[role=treeitem][data-tree-key$="pad:${part.pad.id}"]`).dblclick();
 const editor=page.getByRole('dialog',{name:'编辑 拉伸',exact:true}),label=quantityLabel('长度','mm');
 await editor.getByLabel(label,{exact:true}).fill('37');await editor.getByLabel(label,{exact:true}).blur();
 await ready(page,editor);await editor.getByRole('button',{name:confirmCommandName}).click();await expect(editor).toHaveCount(0);
 await openCommand(page,'拉伸');const create=page.getByRole('dialog',{name:'创建 拉伸',exact:true});
 await expect(create.getByLabel(label,{exact:true})).toHaveValue('37');
 await create.getByLabel(label,{exact:true}).fill('41');await create.getByRole('button',{name:/取\s*消/}).click();
 await page.evaluate(async id=>{
  const {useUIPreferences}=await import('/src/state/ui-preferences.ts');useUIPreferences.getState().setDocumentLengthUnit(id,'cm');
 },part.id);
 await openCommand(page,'拉伸');await expect(create.getByLabel(quantityLabel('长度','cm'),{exact:true})).toHaveValue('3.7');
});

test('sketch move keeps one selected line through drag on light and dark backgrounds',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','草图移动');
  const id=v.document.id;v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'moving-line',kind:'LINE',role:'PROFILE',start:{x:2,y:4},end:{x:18,y:4}}}]});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);await clickReadySketchWorld(page,[10,4,0]);await openCommand(page,'移动','sketch.edit.move');
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.sketchManipulator?.isAttached())).toBe(true);
 for(const style of ['NEUTRAL','DARK'] as const){
  const hex=await page.evaluate(async style=>{
   const {engineeringScenePreset}=await import('/src/cad/rendering/scene-settings.ts');
   const e=(window as any).__cameraEngine;e.setSceneSettings({...e.sceneSettings,...engineeringScenePreset(style)});
   const arrow=e.sketchManipulator.handles.find((h:any)=>h.operation==='translate'&&h.axis==='X');
   return arrow.materials[0].uniforms.uColor.value.getHex();
  },style);
  expect(hex).toBe(style==='NEUTRAL'?0x192736:0xf4f6f7);
  await page.screenshot({path:info.outputPath('sketch-move-'+style+'.png')});
 }
 await expect(page.getByText('选择包含当前草图以外或不可编辑的对象，请修正选择')).toHaveCount(0);
 const start=await page.evaluate(()=>{
  const e=(window as any).__cameraEngine,m=e.sketchManipulator;
  m.root.updateMatrixWorld(true);const h=m.handles.find((h:any)=>h.operation==='translate'&&h.axis==='X');
  const p=h.pick.getWorldPosition(h.pick.position.clone()).project(e.camera),r=e.renderer.domElement.getBoundingClientRect();
  return {x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2};
 });
 await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(start.x+22,start.y,{steps:5});await page.mouse.up();
 await expect.poll(async()=>(await current(page,seed.id)).document.versionId).not.toBe(seed.head);
 const entity=(await sketchView(page,seed.id)).s.entities.find((e:any)=>e.id==='moving-line');
 expect(entity.start.x).toBeGreaterThan(2);expect(entity.end.x-entity.start.x).toBeCloseTo(16);
});

test('direct sketch dragging moves the picked curve and retains a multiselection',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','直接拖动草图');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[4,12,20].map((y,i)=>({type:'ADD_ENTITY',entity:{id:'line-'+i,kind:'LINE',role:'PROFILE',start:{x:2,y},end:{x:18,y}}}))});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 const drag=async(start:number[],end:number[])=>{
  const a=await worldScreen(page,start),b=await worldScreen(page,end);
  await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:5});await page.mouse.up();
 };
 const lines=async()=>(await sketchView(page,seed.id)).s.entities;
 await drag([10,4,0],[12,6,0]);
 await expect.poll(async()=>(await lines())[0].start.y).toBeCloseTo(6,0);
 const before=await lines();
 await clickReadySketchWorld(page,[12,before[0].start.y,0]);
 await page.keyboard.down('Control');try{await clickReadySketchWorld(page,[10,12,0]);}finally{await page.keyboard.up('Control');}
 await expect.poll(()=>page.evaluate(async()=>{const {useWorkbenchStore}=await import('/src/state/workbench-store.ts');return useWorkbenchStore.getState().selections.map(s=>s.entityId).sort()})).toEqual(['line-0','line-1']);
 await drag([10,12,0],[10,15,0]);
 await expect.poll(async()=>(await lines())[1].start.y).toBeCloseTo(15,0);
 const after=await lines();
 expect(after[0].start.y-before[0].start.y).toBeCloseTo(after[1].start.y-before[1].start.y,3);
 expect(after[2]).toEqual(before[2]);
 await page.getByRole('button',{name:'撤销',exact:true}).click();
 await expect.poll(lines).toEqual(before);
});

test('pure sketch drag updates only moved curves and clears feedback after release',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','局部拖动');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:Array.from({length:41},(_,i)=>{
   const y=i===0?6:-2*i;
   return {type:'ADD_ENTITY',entity:{id:'curve-'+i,kind:'LINE',role:'PROFILE',start:{x:2,y},end:{x:18,y}}};
  })});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 const a=await worldScreen(page,[10,6,0]),b=await worldScreen(page,[10,10,0]);
 await page.evaluate(()=>{
  const w=window as any,e=w.__cameraEngine;
  const stats=w.dragStats={requests:[] as number[],frames:[] as any[],start:0};
  e.helpers.traverse((o:any)=>{if(o.isLine2&&o.userData.entityId==='curve-1')w.stationaryCurve=o});
  const preview=e.callbacks.sketchPreview;
  e.callbacks.sketchPreview=async(...args:any[])=>{
   const start=performance.now();
   try{return await preview(...args)}finally{stats.requests.push(performance.now()-start)}
  };
  const attach=e.attachSketchPreview.bind(e);
  e.attachSketchPreview=(group:any)=>{
   stats.frames.push({at:performance.now()-stats.start,count:group.children.length});attach(group);
  };
 });
 await page.mouse.move(a.x,a.y);await page.mouse.down();
 await page.evaluate(()=>{(window as any).dragStats.start=performance.now()});
 await page.mouse.move(b.x,b.y,{steps:6});
 await expect.poll(()=>page.evaluate(()=>(window as any).dragStats.frames.length)).toBeGreaterThan(0);
 const inspect=()=>page.evaluate(()=>{
  const e=(window as any).__cameraEngine;
  const lines:any[]=[];
  e.helpers.traverse((o:any)=>{
   if(o.isLine2&&['curve-0','curve-1'].includes(o.userData.entityId))
    lines.push({id:o.userData.entityId,visible:o.visible,width:o.material.linewidth,retained:o===(window as any).stationaryCurve});
  });
  return {lines,overlays:e.selectedOverlays.length+e.preselectedOverlays.length,preview:e.dimensionDefinitionPreview?.children.length??0,
    transient:e.sketchPreviewLayer?.children.length??0,requests:(window as any).dragStats.requests.length};
 });
 const during=await inspect();
 expect(during).toMatchObject({requests:0,preview:1,overlays:0});
 expect(during.lines).toMatchObject([{id:'curve-0',visible:false},{id:'curve-1',visible:true,retained:true}]);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.mouse.up();
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities[0].start.y).toBeCloseTo(10,0);
 await settleLiveSketch(page);
 const after=await inspect();
 expect(after).toMatchObject({requests:1,preview:0,transient:0,overlays:0});
 const width=during.lines[1].width;
 expect(after.lines).toMatchObject([{id:'curve-0',visible:true,width},{id:'curve-1',visible:true,width}]);
 const report={during,after,...await page.evaluate(()=>(window as any).dragStats)};
 expect(report.frames.every((frame:any)=>frame.count===1)).toBe(true);
 await (await import('node:fs/promises')).writeFile(testInfo.outputPath('drag.json'),JSON.stringify(report,null,2));
 // Re-select the accepted curve. Esc must restore exactly one original stroke.
 await page.mouse.move(b.x+2,b.y);await page.mouse.down();
 const picked=await inspect();
 expect(picked.overlays).toBe(0);expect(picked.lines[0].width).toBe(width);
 await page.mouse.move(a.x,a.y,{steps:4});await page.keyboard.press('Escape');await page.mouse.up();
 const cancelled=await inspect();
 expect(cancelled).toMatchObject({requests:1,preview:0,transient:0,overlays:0});
 expect(cancelled.lines).toMatchObject([{id:'curve-0',visible:true,width},{id:'curve-1',visible:true,width}]);
 expect((await sketchView(page,seed.id)).s.entities[0].start.y).toBeCloseTo(10,0);
});

test('constrained sketch drag follows the joint without repainting an isolated line',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','拖动共享端点');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[
   {type:'ADD_ENTITY',entity:{id:'source',kind:'LINE',role:'PROFILE',start:{x:2,y:6},end:{x:18,y:6}}},
   {type:'ADD_ENTITY',entity:{id:'linked',kind:'LINE',role:'PROFILE',start:{x:18,y:6},end:{x:18,y:24}}},
   {type:'ADD_ENTITY',entity:{id:'isolated',kind:'LINE',role:'PROFILE',start:{x:2,y:-6},end:{x:18,y:-6}}},
   {type:'ADD_ENTITY',entity:{id:'coupled',kind:'LINE',role:'PROFILE',start:{x:2,y:6},end:{x:2,y:24}}},
   {type:'ADD_CONSTRAINT',constraint:{id:'coupled-joint',kind:'COINCIDENT',references:[
    {target:'ENTITY',entityId:'source',subElement:'START'},{target:'ENTITY',entityId:'coupled',subElement:'START'}]}},
   {type:'ADD_CONSTRAINT',constraint:{id:'vertical',kind:'VERTICAL',references:[{target:'ENTITY',entityId:'coupled',subElement:'WHOLE'}]}},
   {type:'ADD_CONSTRAINT',constraint:{id:'joint',kind:'COINCIDENT',references:[
    {target:'ENTITY',entityId:'source',subElement:'END'},{target:'ENTITY',entityId:'linked',subElement:'START'}]}},
   {type:'ADD_CONSTRAINT',constraint:{id:'other',kind:'HORIZONTAL',references:[{target:'ENTITY',entityId:'isolated',subElement:'WHOLE'}]}}
  ]});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 const a=await worldScreen(page,[10,6,0]),b=await worldScreen(page,[11,10,0]);
 await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:6});
 const display=()=>page.evaluate(()=>{
  const e=(window as any).__cameraEngine,root=e.helpers.children.find((o:any)=>o.userData.sketchEditOverlay);
  const visible=Object.fromEntries(root.children.filter((o:any)=>o.isLine2||o.userData.sketchAnnotation)
    .map((o:any)=>[o.userData.constraintId??o.userData.entityId,o.visible]));
  const lines=e.dimensionDefinitionPreview?.children.filter((o:any)=>o.isLine2)??[];
  const coords=lines.map((line:any)=>{
   const {instanceStart:a,instanceEnd:b}=line.geometry.attributes;
   return {x:a.getX(0),y:a.getY(0),endX:b.getX(0),endY:b.getY(0)};
  });
  const source=coords.find((p:any)=>p.endX-p.x>10);
  return {visible,lines:lines.length,joined:!!source&&coords.some((p:any)=>Math.hypot(p.x-source.endX,p.y-source.endY)<1e-5),
    coupledY:coords.find((p:any)=>p.x<10&&p.endY>20)?.y};
 });
 const connected={visible:{source:false,linked:false,coupled:false,isolated:true,joint:false,vertical:false,other:true},lines:3,joined:true};

 await expect.poll(display).toMatchObject({...connected,coupledY:expect.closeTo(10,1)});
 const solved=await display();
 // Hold the next solve so multiple pointer frames land between two accepted
 // results. The joint and the attached edge must never reappear at rest.
 await page.evaluate(()=>{
  const w=window as any,e=w.__cameraEngine,preview=e.callbacks.sketchPreview;
  const gate=new Promise<void>(resolve=>w.resumeDrag=resolve);
  e.callbacks.sketchPreview=async(...args:any[])=>{
   w.waitingForDrag=true;
   await gate;
   return preview(...args);
  };
 });
 const next=await worldScreen(page,[13,14,0]);
 const samples=[];
 for(let i=1;i<=4;i++){
  await page.mouse.move(b.x+(next.x-b.x)*i/4,b.y+(next.y-b.y)*i/4);
  samples.push(await display());
 }
 await expect.poll(()=>page.evaluate(()=>!!(window as any).waitingForDrag)).toBe(true);

 await page.evaluate(()=>(window as any).resumeDrag());
 for(const sample of samples)expect(sample).toMatchObject({...connected,coupledY:solved.coupledY});
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.mouse.up();
 await expect.poll(async()=>(await current(page,seed.id)).document.versionId).not.toBe(seed.head);
 await settleLiveSketch(page);
 const [source,linked,isolated]=(await sketchView(page,seed.id)).s.entities;
 expect(source.start.y).toBeCloseTo(14,0);
 expect(linked.start.x).toBeCloseTo(source.end.x,6);expect(linked.start.y).toBeCloseTo(source.end.y,6);
 expect(isolated.start).toEqual({x:2,y:-6});
});

test('SK workflow slot width, rectangle locks and repair preview through the viewport',async({page})=>{
 await login(page);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Sketch repair and slots')).document.id;
  const v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  return {id,sketch:v.part!.features[0].id};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'长圆孔');
 await clickReadySketchWorld(page,[-20,10,0]);await clickReadySketchWorld(page,[10,10,0]);
 await page.keyboard.press('8');await page.keyboard.press('Enter');
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(4);
 const saved=await sketchView(page,seed.id);
 expect(saved.s.constraints.find((c:any)=>c.kind==='DIAMETER')?.value).toBe(8);
 expect(saved.v.sketchAnalyses[seed.sketch].regionCount).toBe(1);
 await openSketchCommand(page,'矩形');await clickReadySketchWorld(page,[-15,-18,0]);
 const corner=await worldScreen(page,[8,-9,0]);await page.mouse.move(corner.x,corner.y);
 await page.keyboard.press('Tab');
 await page.getByRole('combobox',{name:'锁定宽度'}).fill('20');await page.keyboard.press('Tab');
 await page.getByRole('combobox',{name:'锁定高度'}).fill('8');await page.keyboard.press('Enter');
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(8);
 const rectangle=await sketchView(page,seed.id);
 expect(rectangle.s.constraints.filter((c:any)=>c.kind==='LENGTH').map((c:any)=>c.value).sort((a:number,b:number)=>a-b)).toEqual([8,20]);
 await openSketchCommand(page,'直线');await clickReadySketchWorld(page,[-17,-5,0]);await clickReadySketchWorld(page,[16,4,0]);
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.length).toBe(9);
 const before=await sketchView(page,seed.id);
 await openSketchCommand(page,'草图诊断');
 const panel=page.getByRole('dialog',{name:/草图诊断/});
 await panel.getByRole('button',{name:/预览.*转构造/}).first().click();
 await expect(panel.getByRole('img',{name:'修复几何预览'})).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(before.v.document.versionId);
 await panel.getByRole('button',{name:/应用.*转构造/}).click();
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.entities.filter((e:any)=>e.role==='CONSTRUCTION').length).toBe(1);
 expect(errors).toEqual([]);
});

test('SK workflow composite commands stay editable after a parameter change',async({page})=>{
 await login(page);
 for(const kind of ['inclined','arc','tangent','through']){
  const result=await page.evaluate(async kind=>{
   const {restApi:api}=await import('/src/api.ts');
   const {slotDefinition,commonTangent}=await import('/src/cad/sketch/sketch-composite.ts');
   const id=(await api.createDocument('PART','Composite '+kind)).document.id;
   let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
   const sketchId=v.part!.features[0].id;
   const circles=[{x:0,y:0},{x:30,y:3}].map((center,i)=>({id:'circle-'+i,kind:'CIRCLE' as const,role:'PROFILE' as const,radius:6+i,center}));
   const ops=kind==='tangent'?[...circles.map(entity=>({type:'ADD_ENTITY',entity})),...commonTangent(circles,[10,8],'PROFILE')!.operations]:
    kind==='through'?[{type:'ADD_ENTITY',entity:circles[0]},{type:'ADD_ENTITY',entity:{id:'line',kind:'LINE',role:'CONSTRUCTION',start:{x:6,y:0},end:{x:20,y:0}}},
      {type:'ADD_CONSTRAINT',constraint:{id:'on',kind:'POINT_ON_OBJECT',references:[{target:'ENTITY',entityId:'line',subElement:'START'},{target:'ENTITY',entityId:circles[0].id,subElement:'WHOLE'}]}}]:
    slotDefinition(kind==='arc'?[[0,0],[24,0],[0,24]]:[[1,4],[26,21]],kind==='arc','PROFILE',[],6)!.operations;
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:ops});
   const first=v.part!.features[0].sketch!;
   const dim=first.constraints.find((c:any)=>c.kind==='DIAMETER');
   const operations=dim?[{type:'UPDATE_CONSTRAINT_VALUE',constraintId:dim.id,value:8}]:
    kind==='through'?[{type:'UPDATE_ENTITY_POINT',entityId:'line',subElement:'START',point:{x:9,y:1}}]:
    [{type:'ADD_CONSTRAINT',constraint:{id:'radius',kind:'RADIUS',value:8,unit:'mm',references:[{target:'ENTITY',entityId:circles[0].id,subElement:'WHOLE'}]}}];
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations});
   const sketch=v.part!.features[0].sketch!;
   return {kind,solve:sketch.solve,entities:sketch.entities,analysis:v.sketchAnalyses?.[sketchId]};
  },kind);
  expect(result.solve.conflictingConstraintIds??[]).toEqual([]);
  if(kind==='arc'||kind==='inclined'){
   expect(result.analysis?.regionCount).toBe(1);expect(result.entities[1].radius).toBeCloseTo(4,5);
  }else{
   const line=result.entities.find((e:any)=>e.kind==='LINE'&&e.role===(kind==='through'?'CONSTRUCTION':'PROFILE'))!;
   for(const [i,pt] of (kind==='through'?[line.start]:[line.start,line.end]).entries()){
    const circle=result.entities[i];expect(Math.hypot(pt!.x-circle.center!.x,pt!.y-circle.center!.y)).toBeCloseTo(circle.radius!,5);
   }
  }
 }
});

test('SK workflow crossing circle lens is individually pickable without editing either source',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Lens region picking')).document.id;
  let view=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=view.part!.features[0].id;
  view=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[-3,3].map((x,i)=>({type:'ADD_ENTITY',entity:{id:'ring-'+i,kind:'CIRCLE',role:'PROFILE',center:{x,y:0},radius:5}}))});
  return {id,sketchId,head:view.document.versionId};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});
 await expect(dialog.getByRole('radio',{name:/选定区域/})).toBeChecked();
 await clickWorld(page,[0,0,0]);
 await expect(dialog.locator('.feature-pick-field').filter({hasText:'轮廓'}).getByText('1 项',{exact:true})).toBeVisible();
 await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('5');
 await ready(page,dialog);expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(v.part.features[0].sketch.entities.map((e:any)=>e.kind)).toEqual(['CIRCLE','CIRCLE']);
 expect(f.profileSelection.regionIds.length).toBe(1);
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey])).toBeCloseTo(5*(50*Math.acos(.6)-24),4);
});

test('SK workflow tiny gap repair is previewed and undone as one operation',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Close 3 micron gap')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketch=v.part!.features[0].id;
  const pts=[{x:0,y:0},{x:20,y:0},{x:10,y:10},{x:0.003,y:0}];
  const lines=['a','b','c'].map((id,i)=>({type:'ADD_ENTITY',entity:{id,kind:'LINE',role:'PROFILE',start:pts[i],end:pts[i+1]}}));
  const joins=[['a','b'],['b','c']].map(([a,b])=>({type:'ADD_CONSTRAINT',constraint:{id:'join-'+a,kind:'COINCIDENT',references:[{target:'ENTITY',entityId:a,subElement:'END'},{target:'ENTITY',entityId:b,subElement:'START'}]}}));
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[...lines,...joins]});
  return {id,sketch,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);await openSketchCommand(page,'草图诊断');
 const panel=page.getByRole('dialog',{name:/草图诊断/});
 await panel.getByRole('combobox',{name:'目标端点'}).click();
 await page.locator('.ant-select-item-option').filter({hasText:/0\.003 mm/}).first().click();
 await panel.getByRole('button',{name:'预览端点重合'}).click();
 await expect(panel.getByText(/可用区域 1 · 轮廓问题 0/)).toBeHidden();
 await panel.getByRole('button',{name:'更新前',exact:true}).click();
 await panel.getByRole('button',{name:'更新后',exact:true}).click();
 await panel.getByRole('button',{name:'整合对比',exact:true}).click();
 await panel.getByText('修复影响').click();
 await expect(panel.getByText(/可用区域 1 · 轮廓问题 0/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await panel.getByRole('button',{name:'应用端点重合'}).click();
 const status=async()=>(await current(page,seed.id)).sketchAnalyses[seed.sketch].status;
 await expect.poll(status).toBe('CLOSED');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'撤销',exact:true}).click();
 await expect.poll(status).toBe('OPEN');
 await page.getByRole('button',{name:'重做',exact:true}).click();
 await expect.poll(status).toBe('CLOSED');
});

for (const inline of [false, true]) {
 test('SK workflow dimensioned rectangle via ' + (inline ? 'inline locks' : 'separate dimensions'), async ({page}, testInfo) => {
  await login(page);
  const seed = await page.evaluate(async () => {
   const {restApi: api} = await import('/src/api.ts');
   const id = (await api.createDocument('PART','Rectangle input comparison')).document.id;
   const v = await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
   return {id,sketch:v.part!.features[0].id};
  });
  await enterLiveSketch(page,seed);
  const start = Date.now();
  await openSketchCommand(page,'矩形');
  await clickReadySketchWorld(page,[10,10,0]);
  const corner = await worldScreen(page,[48,28,0]);
  await page.mouse.move(corner.x,corner.y);
  if (inline) {
   await page.keyboard.press('Tab');
   await page.getByRole('combobox',{name:'锁定宽度'}).fill('40');
   await page.keyboard.press('Tab');
   await page.getByRole('combobox',{name:'锁定高度'}).fill('20');
   await page.keyboard.press('Enter');
  } else {
   await page.mouse.click(corner.x,corner.y);
   await expect.poll(async () => (await sketchView(page,seed.id)).s.entities.length).toBe(4);
   for (const width of [true,false]) {
    await openSketchCommand(page,'智能尺寸');
    const {s} = await sketchView(page,seed.id);
    const edge = s.entities.find((e:any) => width ? Math.abs(e.start.y-e.end.y)<1e-6 : Math.abs(e.start.x-e.end.x)<1e-6);
    const x = (edge.start.x+edge.end.x)/2, y = (edge.start.y+edge.end.y)/2;
    await clickReadySketchWorld(page,[x,y,0]);
    await clickReadySketchWorld(page,width ? [x,-16,0] : [65,y,0]);
    const d = page.getByRole('dialog',{name:'编辑长度尺寸',exact:true});
    await d.getByLabel('尺寸值或表达式',{exact:true}).fill(width ? '40' : '20');
    await d.getByRole('button',{name:confirmCommandName}).click();
    await expect(d).toHaveCount(0);
   }
  }
  const dimensions = async () => (await sketchView(page,seed.id)).s.constraints.filter((c:any)=>c.kind==='LENGTH');
  await expect.poll(async () => (await dimensions()).length).toBe(2);
  await settleLiveSketch(page);
  const elapsedMs = Date.now()-start;
  const lengths = await dimensions();
  expect(lengths.map((c:any)=>c.value).sort()).toEqual([20,40]);
  await testInfo.attach('draw-time',{body:JSON.stringify({inline,elapsedMs}),contentType:'application/json'});
  console.log('Rectangle input sample', {inline,elapsedMs});
  const changed = await page.evaluate(async ({id,sketch,constraintId}) => {
   const {restApi:api} = await import('/src/api.ts');
   return api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'UPDATE_CONSTRAINT_VALUE',constraintId,value:50}]});
  },{...seed,constraintId:lengths.find((c:any)=>c.value===40).id});
  expect(changed.sketchAnalyses![seed.sketch].regionCount).toBe(1);
  const edges = changed.part!.features[0].sketch!.entities;
  for (const e of edges) {
   const dx = Math.abs(e.end!.x-e.start!.x), dy = Math.abs(e.end!.y-e.start!.y);
   expect(Math.min(dx,dy)).toBeCloseTo(0,6);
   expect(Math.max(dx,dy)).toBeCloseTo(dx>dy?50:20,6);
  }
 });
}

test('SK review batch constraints preview and atomic undo',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Auto constrain corner')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_ENTITY',entity:{id:'rail',kind:'LINE',role:'PROFILE',start:{x:-35,y:10},end:{x:-10,y:10.01}}},
   {type:'ADD_ENTITY',entity:{id:'upright',kind:'LINE',role:'PROFILE',start:{x:-10,y:10.02},end:{x:-10,y:25}}}
  ]});
  return {id,sketch:sketchId,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'自动约束');
 const panel=page.getByRole('dialog',{name:/自动约束/});
 await expect(panel.getByText('已选 3 项')).toBeVisible();
 await panel.getByRole('button',{name:'预览约束'}).click();
 await expect(panel.getByText(/剩余自由度 8 → 4/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.screenshot({path:testInfo.outputPath('batch-preview.png')});
 await panel.getByRole('button',{name:'取消预览'}).click();
 await panel.getByText('识别容差').click();
 await panel.getByRole('spinbutton',{name:'距离容差'}).fill('0.001');
 await expect(panel.getByText('已选 2 项')).toBeVisible();
 await panel.getByRole('spinbutton',{name:'距离容差'}).fill('0.05');
 await panel.getByRole('button',{name:'预览约束'}).click();
 await panel.getByRole('button',{name:'应用 3 项约束'}).click();
 const count=async()=>(await sketchView(page,seed.id)).s.constraints.length;
 await expect.poll(count).toBe(3);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'撤销',exact:true}).click();
 await expect.poll(count).toBe(0);
 await page.getByRole('button',{name:'重做',exact:true}).click();
 await expect.poll(count).toBe(3);
});

test('SK review regions link to the viewport, tree and features and isolate a broken hole',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Linked inspection')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_RECTANGLE',first:{x:-22,y:-20},second:{x:18,y:20}},
   {type:'ADD_RECTANGLE',first:{x:-7,y:-5},second:{x:3,y:5}}
  ]});
  const regionIds=v.sketchAnalyses![sketchId].regionViews!.filter(r=>r.holes?.length).map(r=>r.id),edge=v.part!.features[0].sketch!.entities[4];
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId,generator:'LINEAR_EXTRUDE',operation:'ADD',length:5,profileSelection:{mode:'REGIONS',regionIds}});
  const name=v.part!.features.at(-1)!.name!;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'DELETE_ENTITIES',entityIds:[edge.id]},
   {type:'ADD_ENTITY',entity:{id:'spare',kind:'CIRCLE',center:{x:-40,y:10},radius:6,role:'PROFILE'}}
  ]});
  return {id,sketch:sketchId,name,head:v.document.versionId,source:v.part!.features[0].sketch!.entities.find(e=>e.id==='spare')!.name!};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'草图诊断');
 const panel=page.getByRole('dialog',{name:/草图诊断/});
 await expect(panel.getByText('等待修复内孔')).toBeVisible();
 // Reverse selection follows the current occurrence without a second camera move.
 await clickReadySketchWorld(page,[-40,16,0]);
 await expect(panel.getByRole('button',{name:/区域 1/})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('treeitem').filter({has:page.getByText('Line.8',{exact:true})}).last().click();
 await expect(panel.getByRole('button',{name:/内孔断开/})).toHaveAttribute('aria-pressed','true');
 await panel.getByRole('button',{name:'查看孔边开口'}).click();
 await expect(panel.getByRole('combobox',{name:'目标端点'})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('hole-inspection.png')});
 await panel.getByRole('button',{name:/区域 1/}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.sketchInspection?.children.some((o:any)=>o.isMesh))).toBe(true);
 await expect(panel.getByText('此区域尚未被使用')).toBeVisible();
 await expect(page.getByRole('treeitem').filter({hasText:seed.source}).last()).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('region-inspection.png')});
 await panel.getByRole('button',{name:/内孔断开/}).click();
 await panel.getByRole('button',{name:seed.name,exact:true}).click();
 await expect(page.getByRole('treeitem').filter({hasText:seed.name}).last()).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await panel.getByRole('button',{name:'查看孔边开口'}).click();
 await panel.getByRole('button',{name:'在图中选另一端'}).click();
 const first=await panel.locator('button.sk-entry[aria-pressed=true]').textContent();
 const other=first?.includes('Line.8')?'Line.6':'Line.8';
 await page.getByRole('treeitem').filter({has:page.getByText(other,{exact:true})}).last().click();
 await expect(panel.getByText(/10 mm/).first()).toBeVisible();
 await panel.getByRole('button',{name:'预览补线'}).click();
 await panel.getByText('修复影响').click();
 await expect(panel.getByText(/可用区域 3 · 轮廓问题 0/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await panel.getByRole('button',{name:'应用补线'}).click();
 await expect.poll(async()=>(await current(page,seed.id)).sketchAnalyses[seed.sketch].regionCount).toBe(3);
 const restored=await current(page,seed.id);
 expect(restored.part.features.at(-1).evaluationStatus??'').toBe('');
 expect(await measuredArtifactVolume(page,restored.artifacts[restored.part.bodies[0].geometryKey])).toBeCloseTo(7500,5);

});

test('SK review conflicting auto constraint cannot change a fixed line',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Auto constraint conflict')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_ENTITY',entity:{id:'rail',kind:'LINE',role:'PROFILE',start:{x:-35,y:10},end:{x:-10,y:10.15}}},
   {type:'ADD_CONSTRAINT',constraint:{id:'lock',kind:'FIXED',references:[{target:'ENTITY',entityId:'rail',subElement:'WHOLE'}]}}
  ]});
  return {id,sketch:sketchId,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'自动约束');
 const panel=page.getByRole('dialog',{name:/自动约束/});
 await panel.getByRole('button',{name:'预览约束'}).click();
 await expect(panel.getByText(/约束冲突|存在冗余/).first()).toBeVisible();
 await expect(panel.getByRole('button',{name:'应用 1 项约束'})).toBeDisabled();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
});

test('SK design solve circle dimensions and probe mobility without committing previews',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Sketch recommendations')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_ENTITY',entity:{id:'rim',kind:'CIRCLE',role:'PROFILE',center:{x:-20,y:12},radius:8}}
  ]});
  return {id,sketch:sketchId,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'草图诊断');
 let panel=page.getByRole('dialog',{name:/草图诊断/});
 await panel.getByRole('tab',{name:'自由度'}).click();
 await panel.getByRole('button',{name:'→ X'}).click();
 await expect(panel.getByText(/实际位移/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.keyboard.press('Escape');
 await openSketchCommand(page,'自动约束');
 panel=page.getByRole('dialog',{name:/自动约束/});
 await panel.getByRole('combobox',{name:'自动约束目标'}).click();
 await page.getByText('尝试完全约束',{exact:true}).last().click();
 await panel.getByRole('button',{name:'推荐组合'}).click();
 await expect(panel.getByText(/剩余自由度 3 → 0/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.screenshot({path:testInfo.outputPath('complete-circle.png')});
 await panel.getByRole('button',{name:'应用 3 项约束'}).click();
 await expect.poll(async()=>(await sketchView(page,seed.id)).s.solve.degreesOfFreedom).toBe(0);
});

test('SK design smart dimension from two circle outlines creates a measured clearance',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Smart clearance')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[-20,20].map((x,i)=>({type:'ADD_ENTITY',entity:{id:'rim'+i,kind:'CIRCLE',role:'PROFILE',center:{x,y:12},radius:8}}))});
  return {id,sketch:sketchId,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'智能尺寸');
 await clickReadySketchWorld(page,[-20,20,0]);
 await clickReadySketchWorld(page,[20,20,0]);
 await page.keyboard.press('Tab');
 await clickReadySketchWorld(page,[5,30,0]);
 const d=page.getByRole('dialog',{name:/最小间隙/});
 await expect(d.getByText(/草稿测量/)).toContainText('24');
 await d.getByRole('button',{name:confirmCommandName}).click();
 await expect(d).toHaveCount(0);
 const s=(await sketchView(page,seed.id)).s;
 expect(s.constraints[0]).toMatchObject({kind:'MIN_CLEARANCE',reference:true,value:24});
});

test('SK design open cutter yields two pickable cells and a unified extrusion',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const id=(await api.createDocument('PART','Oblique cut')).document.id;
  let v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[
   {type:'ADD_RECTANGLE',first:{x:-35,y:-25},second:{x:35,y:25}},
   {type:'ADD_ENTITY',entity:{id:'cut',kind:'LINE',role:'PROFILE',start:{x:-50,y:-10},end:{x:50,y:10}}}
  ]});
  return {id,sketchId,head:v.document.versionId};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 await openCommand(page,'拉伸');const dialog=page.getByRole('dialog',{name:'创建 拉伸',exact:true});
 await expect(dialog.getByRole('radio',{name:/选定区域/})).toBeChecked();
 await clickWorld(page,[-8,15,0]);
 await expect(dialog.locator('.feature-pick-field').filter({hasText:'轮廓'}).getByText('1 项',{exact:true})).toBeVisible();
 await clickWorld(page,[8,-15,0]);
 await expect(dialog.locator('.feature-pick-field').filter({hasText:'轮廓'}).getByText('2 项',{exact:true})).toBeVisible();
 await dialog.getByLabel(quantityLabel('长度','mm'),{exact:true}).fill('5');
 await ready(page,dialog);
 await page.screenshot({path:testInfo.outputPath('joined-regions.png')});
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f.profileSelection.regionIds).toHaveLength(2);
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===f.bodyId).geometryKey])).toBeCloseTo(17500,4);
});

test('SK design manual face projection confirms the chosen mode and undoes the section together',async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Manual section from a solid face');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const base=v.part!.features[0].id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:base,operations:[{type:'ADD_RECTANGLE',first:{x:-40,y:-25},second:{x:40,y:25}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,5],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  const sketch=v.part!.features.at(-1)!;
  return {id,sketch:sketch.id,sketchName:sketch.name,head:v.document.versionId};
 });
 await enterLiveSketch(page,seed);
 await openSketchCommand(page,'投影');
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.activeToolID)).toBe('sketch.project');
 await expect.poll(()=>page.evaluate(()=>{
  const e=(window as any).__cameraEngine;
  return !e.pendingVisualSnapshot&&e.sketchView()?.part?.bodies.some((b:any)=>b.geometryKey);
 })).toBe(true);
 await clickReadySketchWorld(page,[20,15,10]);
 await expect(page.getByText(/所选面边界/).first()).toBeVisible();
 await page.keyboard.press('Tab');
 await expect(page.getByText(/多面体截面/).first()).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.keyboard.press('Enter');
 const sections=async()=>{
  const part=await pollPart(page,seed.id);
  if(!part)return undefined;
  const sketch=part.features.find((f:any)=>f.id===seed.sketch).sketch;
  return (sketch.externalGeometry??[]).map((e:any)=>[e.projectionKind,e.status]);
 };
 await expect.poll(sections).toEqual(Array(4).fill(['SECTION','CONNECTED']));
 await settleLiveSketch(page);
 await page.screenshot({path:testInfo.outputPath('manual-section.png')});
 await page.getByRole('button',{name:'撤销',exact:true}).click();
 await expect.poll(sections).toEqual([]);
});

test("extrusion direction, independent opposite limit and signed draft use precise previews",async({page})=>{
 page.setDefaultTimeout(12000);
 const errors:string[]=[];page.on("pageerror",err=>errors.push(err.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Extrusion limits");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"上限",origin:[0,0,12],normal:[0,0,1],uDirection:[1,0,0]});
  const plane=v.part!.datumPlanes.at(-1)!;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId:v.part!.features.at(-1)!.id,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  return {id,version:v.document.versionId,plane};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await openCommand(page,"拉伸");
 const dialog=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","profile-region");
 await clickWorld(page,[-7,6,0]);
 await dialog.getByLabel(quantityLabel("长度","mm")).fill("10");
 await dialog.getByText("更多参数",{exact:true}).click();
 await dialog.getByText("指定向量",{exact:true}).click();
 await dialog.getByRole("textbox",{name:"方向分量",exact:true}).fill("3,0,4");
 await ready(page,dialog);
 await dialog.getByText("草图法向",{exact:true}).click();
 await dialog.getByRole("switch",{name:"拉伸拔模"}).click();
 await dialog.getByLabel(quantityLabel("拔模角","deg")).fill("-4");
 await ready(page,dialog);
 await dialog.getByRole("switch",{name:"拉伸拔模"}).click();
 await chooseExtent(dialog,"平面");
 await treeNavigator(page)(seed.plane.name,`plane:${seed.plane.id}`);
 await page.locator(`[role=treeitem][data-tree-key$="plane:${seed.plane.id}"]`).click();
 await dialog.getByRole("combobox",{name:"第二侧",exact:true}).click();
 await page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").getByText("长度",{exact:true}).click();
 await dialog.getByLabel(quantityLabel("反向长度","mm")).fill("4");
 await ready(page,dialog);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id),result=v.part.features.at(-1);
 expect(result).toMatchObject({extent:"TO_PLANE",terminationPlaneId:seed.plane.id,oppositeExtent:"FINITE",length2:4});
 expect(result.extrusionVector).toBeUndefined();expect(result.extrusionDraft).toBeUndefined();
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===result.bodyId).geometryKey])).toBeCloseTo(6400,5);
 await page.reload();await treeNavigator(page)(result.name);
 await page.getByRole("treeitem").filter({hasText:result.name}).first().dblclick();
 const editor=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});
 await ready(page,editor);await expect(editor.getByLabel(quantityLabel("反向长度","mm"))).toHaveValue(/^4(?: mm)?$/);
 await editor.getByRole("button",{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test("numeric extrusion preview leaves history unchanged and sketch points drive a dynamic hole group",async({page})=>{
 page.setDefaultTimeout(12000);
 const errors:string[]=[];
 page.on("pageerror",e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Solid limits and dynamic points");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});
  const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-20,y:-15},second:{x:20,y:15}}]});
  return {id,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);
 await openCommand(page,"拉伸");
 let dialog=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","profile-region");
 await clickWorld(page,[-14,9,0]);
 const field=dialog.getByLabel(quantityLabel("长度","mm"),{exact:true});
 await field.fill("20");await field.blur();await ready(page,dialog);
 await expect(page.locator(".solid-limit")).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 const depth=Number(await field.inputValue());
 await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).part.features.at(-1).length).toBeCloseTo(depth,5);
 const groupId=await page.evaluate(async({id,depth})=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"Group plane",origin:[0,0,depth],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:"CREATE_SKETCH",datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:["a","b","c"].map((id,i)=>({type:"ADD_ENTITY",entity:{id,kind:"POINT",role:i===2?"CONSTRUCTION":"PROFILE",point:{x:10*i-10,y:0}}}))});
  return sketchId;
 },{id:seed.id,depth});
 await page.reload();await worldScreen(page,[0,0,0]);
 await openCommand(page,"孔");
 dialog=page.getByRole("dialog",{name:"创建 孔",exact:true});
 await dialog.getByText("全部定位点",{exact:true}).click();
 await expect(dialog.getByText(/2 个孔位/)).toBeVisible();
 await ready(page,dialog);await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await current(page,seed.id);
 expect(v.part.features.at(-1).holeGroup).toEqual({sketchId:groupId,kind:"POINT"});
 expect(v.sketchAnalyses[groupId].memberships[0].ids).toEqual(["a","b"]);
 expect(errors).toEqual([]);
});

test("grouped fillet keeps two radius roles on selected edges",async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Grouped fillet");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length:10});
  return {id,body:v.part!.activeBodyId,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);
 await openCommand(page,"圆角");
 const d=page.getByRole("dialog",{name:"创建 圆角",exact:true});
 await d.getByText("分组",{exact:true}).click();
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","edge");
 await clickWorld(page,[10,0,10]);
 await expect(d.getByRole("button",{name:"切换边 1 的半径组"})).toHaveText("A");
 await clickWorld(page,[-10,0,10]);
 await expect(d.getByRole("button",{name:"切换边 2 的半径组"})).toHaveText("B");
 await d.getByLabel(quantityLabel("B 组半径","mm"),{exact:true}).fill("3");
 await ready(page,d);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f).toMatchObject({type:"FILLET",filletMode:"TWO_RADII",filletRadius2:3});
 expect(f.selections.filter((p:any)=>p.secondaryFillet)).toHaveLength(1);
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===seed.body).geometryKey])).toBeCloseTo(4000-200*(1-Math.PI/4),5);
});

test("merge faces previews the selected pair and the entire Body without changing the split",async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Merge split cap");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-20,y:-20},second:{x:20,y:20}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length:10});
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",origin:[0,0,0],normal:[1,0,0],uDirection:[0,1,0]});
  const body=v.part!.bodies.find(b=>b.id===v.part!.activeBodyId)!;
  let top;
  for(let i=1;i<=6;i++){
   const face=await api.getTopologyProperties(id,body.geometryKey!,"FACE",i,v.document.versionId);
   if(face.persistentSelection?.anchor.outputSlot.startsWith("END_CAP/")){top=face.persistentSelection;break}
  }
  if(!top)throw Error("missing top face");
  v=await api.command(id,{type:"CREATE_MODIFY_FEATURE",feature:{type:"SPLIT_FACE",bodyId:body.id,neutralPlaneId:v.part!.datumPlanes.at(-1)!.id,selections:[{selection:top,sourceVersionId:v.document.versionId}]}});
  return {id,head:v.document.versionId};
 });
 await page.goto("/documents/"+seed.id);await worldScreen(page,[0,0,0]);
 const dialog=page.getByRole("dialog",{name:"创建 合并面",exact:true});
 await openCommand(page,"合并面");
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","face");
 await clickWorld(page,[-10,5,10]);
 await expect(dialog.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await clickWorld(page,[10,5,10]);await ready(page,dialog);
 await dialog.getByRole("button",{name:/取\s*消/}).click();
 await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await openCommand(page,"合并面");
 await dialog.getByText("整个实体",{exact:true}).click();await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const result=await current(page,seed.id),feature=result.part.features.at(-1);
 expect(feature).toMatchObject({type:"MERGE_FACES",mergeScope:"BODY"});
 expect(result.artifacts[result.part.bodies[0].geometryKey].topology.faces).toBe(6);
 await treeNavigator(page)(feature.name);
 await page.getByRole("treeitem").filter({hasText:feature.name}).first().dblclick();
 await ready(page,page.getByRole("dialog",{name:"编辑 合并面",exact:true}));
});

test("extrusion reference roles combine coplanar sketches and retain separate limits",async({page})=>{
 page.setDefaultTimeout(12000);await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Two profile inputs");const id=v.document.id;
  const datum=async(z:number)=>{
   v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:z>0?"上限":"下限",origin:[0,0,z],normal:[0,0,1],uDirection:[1,0,0]});
   return v.part!.datumPlanes.at(-1)!;
  };
  const top=await datum(12),bottom=await datum(-4);
  const rectangle=async(x:number)=>{
   v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});
   const s=v.part!.features.at(-1)!;
   v=await api.command(id,{type:"EDIT_SKETCH",sketchId:s.id,operations:[{type:"ADD_RECTANGLE",first:{x,y:-5},second:{x:x+10,y:5}}]});
   return s;
  };
  return {id,top,bottom,first:await rectangle(-14),second:await rectangle(4)};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await openCommand(page,"拉伸");
 const d=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 const pick=async(s:any,kind="plane")=>{
  const key=kind+":"+s.id;await treeNavigator(page)(s.name,key);
  await page.locator(`[role=treeitem][data-tree-key$="${key}"]`).click();
 };
 await pick(seed.first,"sketch");
 await d.getByText("添加草图或区域",{exact:true}).click();
 await pick(seed.second,"sketch");
 await ready(page,d);
 await d.getByText("更多参数",{exact:true}).click();
 await d.getByText("参考几何",{exact:true}).click();await pick(seed.top);
 await ready(page,d);
 await chooseExtent(d,"平面");await pick(seed.top);
 await d.getByRole("combobox",{name:"第二侧",exact:true}).click();
 await page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").getByText("平面",{exact:true}).click();
 await pick(seed.bottom);await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),result=v.part.features.at(-1);
 expect(result).toMatchObject({profile:seed.first.id,additionalProfiles:[{sketchId:seed.second.id}],terminationPlaneId:seed.top.id,oppositePlaneId:seed.bottom.id,extrusionDirection:{kind:"PLANE",planeId:seed.top.id}});
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===result.bodyId).geometryKey])).toBeCloseTo(3200,5);
 await page.reload();await treeNavigator(page)(result.name);
 await page.getByRole("treeitem").filter({hasText:result.name}).first().dblclick();
 const editor=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});
 await ready(page,editor);await expect(editor.getByText("下限",{exact:true})).toBeVisible();
});

test("extrusion reference face uses its inner boundary and reopens the input stage",async({page})=>{
 page.setDefaultTimeout(12000);await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Face with bore");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});
  const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-12,y:-12},second:{x:12,y:12}},{type:"ADD_ENTITY",entity:{id:"bore",kind:"CIRCLE",role:"PROFILE",center:{x:0,y:0},radius:3}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",length:10,operation:"ADD"});
  return {id,tip:v.part!.features.at(-1)!.id};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);await openCommand(page,"拉伸");
 const d=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 await d.getByText("实体面",{exact:true}).click();
 await expect(async()=>{await clickWorld(page,[-6,6,10]);await expect(d.getByText("已选平面 · 保留内孔")).toBeVisible({timeout:900})}).toPass({timeout:15000});
 await d.getByLabel(quantityLabel("长度","mm"),{exact:true}).fill("3");await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),result=v.part.features.at(-1);
 expect(result.profileFace.sourceFeatureId).toBe(seed.tip);
 expect(v.part.features.filter((f:any)=>f.sketch)).toHaveLength(1);
 expect(await measuredArtifactVolume(page,v.artifacts[v.part.bodies.find((b:any)=>b.id===result.bodyId).geometryKey])).toBeCloseTo((576-9*Math.PI)*13,5);
 await page.reload();await treeNavigator(page)(result.name);
 await page.getByRole("treeitem").filter({hasText:result.name}).first().dblclick();
 const editor=page.getByRole("dialog",{name:"编辑 拉伸",exact:true});
 await ready(page,editor);await expect(editor.getByText("已选平面 · 保留内孔")).toBeVisible();
});

async function openQuickInputBlock(page:Page){
 page.setDefaultTimeout(14000);
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Solid quick inputs");const id=v.document.id;
  v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:"ADD",length:10});
  return {id,body:v.part!.activeBodyId,version:v.document.versionId};
 });
 await page.goto(`/documents/${seed.id}`);await worldScreen(page,[0,0,0]);
 return seed;
}

test("keyboard command discovery keeps modeling dialogs inside the viewport",async({page})=>{
 await page.setViewportSize({width:1366,height:768});
 const seed=await openQuickInputBlock(page);
 for(const name of ["拉伸","孔","扫掠"]){
  await page.getByRole("button",{name:"搜索工具",exact:true}).click();
  const box=page.getByRole("textbox",{name:"搜索工具名称或用途"});
  const selected=page.getByRole("option",{selected:true}).locator("strong");
  await box.press("Enter");
  await expect(box).toBeVisible();
  await box.press("ArrowDown");
  await expect(selected).toHaveCount(1);
  await box.fill(name);
  await expect(selected).toHaveText(name);
  await box.press("ArrowDown");
  await box.press("ArrowUp");
  await expect(selected).toHaveText(name);
  await box.press("Enter");
  const dialog=page.getByRole("dialog",{name:"创建 "+name,exact:true});
  await expect(dialog).toBeVisible();
  await expect(page.locator(".workbench-current-tool")).toHaveText(name);
  await expect(dialog.locator(".cad-command-dialog-footer")).toContainText("连续创建");
  await expect.poll(()=>dialog.evaluate(element=>{
   const panel=element.getBoundingClientRect(),viewport=document.querySelector(".viewport-frame")!.getBoundingClientRect();
   const body=element.querySelector(".cad-command-dialog-body")!;
   return panel.top>=viewport.top&&panel.bottom<=viewport.bottom&&body.scrollHeight<=body.clientHeight+1&&body.scrollWidth<=body.clientWidth+1;
  })).toBe(true);
  await dialog.getByRole("button",{name:/取\s*消/}).click();
  await expect(dialog).toHaveCount(0);
 }
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
});

test("shell creation keeps the toolbar command without a repeat shortcut",async({page})=>{
 const seed=await openQuickInputBlock(page);
 await openCommand(page,"抽壳");
 const dialog=page.getByRole("dialog",{name:"创建 抽壳",exact:true});
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","face");
 await clickWorld(page,[2,2,10]);
 await ready(page,dialog);
 await dialog.getByRole("button",{name:confirmCommandName}).click();
 await expect(dialog).toHaveCount(0);
 expect((await current(page,seed.id)).part.features.at(-1).type).toBe("SHELL");
 await page.keyboard.press("Escape");
 await expect(page.getByRole("button",{name:"重复抽壳",exact:true})).toHaveCount(0);
 await expect(page.getByRole("button",{name:"抽壳",exact:true})).toBeEnabled();
});

test("solid edge scopes bind an outer wire, allow exclusions and repeat with fresh inputs",async({page})=>{
 const seed=await openQuickInputBlock(page);
 await openCommand(page,"圆角");
 const d=page.getByRole("dialog",{name:"创建 圆角",exact:true});
 await d.getByText("整面",{exact:true}).click();
 await expectViewport(viewportProbe(page,"viewport-feature-selection")).toHaveAttribute("data-role","face");
 await clickWorld(page,[2,2,10]);
 await d.getByRole("button",{name:/选择范围/}).click();
 await page.getByText("面外边界",{exact:true}).click();
 await expect(d.getByText(/已选 4 条边/)).toBeVisible();
 await d.getByRole("button",{name:"移除边 2",exact:true}).click();
 await expect(d.getByText(/已选 3 条边/)).toBeVisible();
 await d.getByText("连续创建",{exact:true}).click();
 await ready(page,d);
 await expect(page.locator("[data-feature-preview]")).toHaveAttribute("data-preview-faces",/^[1-9]/);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
 await d.getByRole("button",{name:confirmCommandName}).click();
 await expect(d.getByText(/已沿用尺寸/)).toBeVisible();
 await expect(d.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 const saved=(await current(page,seed.id)).part.features.at(-1);
 expect(saved.type).toBe("FILLET");expect(saved.edgeScope).toBe("OUTER");
 expect(saved.selections).toHaveLength(2);
 expect(saved.selections.filter((s:any)=>s.edgeExcluded)).toHaveLength(1);
 await d.getByRole("button",{name:/^取\s*消$/}).click();
 await page.getByRole("button",{name:"重复圆角"}).click();
 await expect(d.getByRole("button",{name:confirmCommandName})).toBeDisabled();
 await page.reload();await treeNavigator(page)(saved.name);
 await page.getByRole("treeitem").filter({hasText:saved.name}).first().dblclick();
 const edit=page.getByRole("dialog",{name:"编辑 圆角",exact:true});
 await expect(edit.getByText(/已选 3 条边 · 排除 1 条/)).toBeVisible();
 await edit.getByRole("button",{name:/^恢\s*复$/}).click();
 await expect(edit.getByText(/已选 4 条边 · 排除 0 条/)).toBeVisible();
 await ready(page,edit);
 await edit.getByRole("button",{name:"转为逐边"}).click();
 await ready(page,edit);
 await edit.getByRole("button",{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const frozen=(await current(page,seed.id)).part.features.at(-1);
 expect(frozen.edgeScope).toBeFalsy();expect(frozen.selections).toHaveLength(4);
});

test("solid edge scopes suggest parallel lines from a preselected edge",async({page})=>{
 const seed=await openQuickInputBlock(page);
 await clickWorld(page,[10,0,10]);
 await page.getByRole("group",{name:"实体快捷操作"}).getByText("圆角").click();
 const d=page.getByRole("dialog",{name:"创建 圆角",exact:true});
 await d.getByRole("button",{name:/选择范围/}).click();
 await page.getByText("平行直边或等半径圆弧",{exact:true}).click();
 await expect(d.getByText(/已选 4 条边/)).toBeVisible();
 await ready(page,d);
 expect((await current(page,seed.id)).document.versionId).toBe(seed.version);
});

test("solid quick inputs reuse a parameter and commit a linked dimension",async({page})=>{
 const seed=await openQuickInputBlock(page);
 const before=await current(page,seed.id);
 const source=before.part.features.at(-1);
 const dimension=before.part.parameters.find((p:any)=>p.ownerFeatureId===source.id&&p.propertySlot==="length");
 await clickWorld(page,[2,2,10]);
 await page.getByRole("group",{name:"实体快捷操作"}).getByText("拉伸").click();
 const d=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 await expect(d.getByText("已选平面 · 保留内孔")).toBeVisible();
 await d.getByRole("button",{name:"引用上游尺寸"}).first().click();
 await page.getByRole("menuitem").filter({hasText:source.name}).first().click();
 await expect(d.getByLabel(quantityLabel("长度","mm"),{exact:true})).toHaveValue(dimension.key);
 await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const saved=await current(page,seed.id);
 const pad=saved.part.features.at(-1);
 expect(pad.id).not.toBe(source.id);expect(pad.length).toBe(10);
 const linked=saved.part.parameters.find((p:any)=>p.ownerFeatureId===pad.id&&p.propertySlot==="length");
 expect(linked.source.expression.sourceText).toContain(dimension.key);
});

test("material scope previews multiple targets and batch replacement preserves unchecked inputs",async({page},testInfo)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore Vite module
  const {restApi:api}=await import("/src/api.ts");
  let v=await api.createDocument("PART","Multiple stock scope");const id=v.document.id;
  const rectangle=async(x:number,width:number,y:number)=>{
   v=await api.command(id,{type:"CREATE_SKETCH",plane:"XY"});
   const sketchId=v.part!.features.at(-1)!.id;
   v=await api.command(id,{type:"EDIT_SKETCH",sketchId,operations:[{type:"ADD_RECTANGLE",first:{x,y:-y},second:{x:x+width,y}}]});
   return sketchId;
  };
  for(const x of [-10,10]){
   const sketchId=await rectangle(x,8,5);
   v=await api.command(id,{type:"CREATE_SOLID_FEATURE",sketchId,generator:"LINEAR_EXTRUDE",operation:x<0?"ADD":"NEW_BODY",length:20});
  }
  v=await api.command(id,{type:"CREATE_DATUM_PLANE",name:"Offset4",origin:[0,0,4],normal:[0,0,1],uDirection:[1,0,0]});
  const plane=v.part!.datumPlanes.at(-1)!;
  const tool=await rectangle(-12,32,1);
  return {id,tool,plane,head:v.document.versionId};
 });
 await page.goto("/documents/"+seed.id);
 await expect(page.locator("canvas")).toBeVisible();
 await treeNavigator(page)("Sketch.3");
 await page.locator(".specification-tree-label").filter({hasText:/^Sketch\.3$/}).click();
 await openCommand(page,"切除");
 const cut=page.getByRole("dialog",{name:"创建 拉伸",exact:true});
 const option=async(label:string,value:string)=>{
  await page.getByRole("combobox",{name:label,exact:true}).click();
  await page.locator(".ant-select-item-option-content:visible").filter({hasText:value}).first().click();
 };
 await option("加工范围","所有相交实体");
 await cut.getByLabel(quantityLabel("长度","mm"),{exact:true}).fill("5");
 const reversed=cut.getByRole("switch",{name:"反向",exact:true});if(await reversed.isChecked())await reversed.click();
 await expect(cut.getByText(/加工 2 个实体/)).toBeVisible();
 expect((await current(page,seed.id)).document.versionId).toBe(seed.head);
 await page.screenshot({path:testInfo.outputPath("material-scope.png")});
 await cut.getByRole("button",{name:confirmCommandName}).click();
 await expect(cut).toHaveCount(0);
 const result=await current(page,seed.id);
 for(const b of result.part.bodies)expect(await measuredArtifactVolume(page,result.artifacts[b.geometryKey])).toBeCloseTo(1520,5);
 await openCommand(page,"零件依赖");
 await page.getByRole("button",{name:"批量替换基准面"}).click();
 const batch=page.getByRole("dialog",{name:"批量替换基准面"});
 await option("原基准面","XY Plane");
 await option("替换为",seed.plane.name);
 await batch.getByRole("checkbox",{name:/Sketch.1/}).check();
 await batch.getByRole("checkbox",{name:/Sketch.2/}).check();
 await expect(batch.getByText(/已验证 2 个使用者/)).toBeVisible();
 await batch.getByRole("button",{name:confirmCommandName}).click();
 await expect(batch).toHaveCount(0);
 const updated=await current(page,seed.id);
 const ids=updated.part.features.filter((f:any)=>f.sketch?.support.datumPlaneId===seed.plane.id).map((f:any)=>f.id);
 expect(ids).toHaveLength(2);expect(ids).not.toContain(seed.tool);
 await page.getByRole("button",{name:"撤销",exact:true}).click();
 await expect.poll(async()=>(await current(page,seed.id)).part.features.filter((f:any)=>f.sketch?.support.datumPlaneId===seed.plane.id).length).toBe(0);
});

test("local chamfer distance stays attached to its edge through edit and reload",async({page})=>{
 await login(page);
 const seed=await seedInsertionStage(page);
 await page.goto(`/documents/${seed.id}`);
 const open=async()=>{
   await expect(page.locator("canvas")).toBeVisible();
   await treeNavigator(page)(seed.chamfer.name!);
   await page.getByRole("treeitem").filter({hasText:seed.chamfer.name!}).first().dblclick();
   const d=page.getByRole("dialog",{name:"编辑 倒角",exact:true});
   await ready(page,d);
   return d;
 };
 let d=await open();
 await d.getByRole("button",{name:"局部距离 1",exact:true}).click();
 const field=d.getByRole("spinbutton",{name:"距离 1",exact:true});
 await field.fill("2");
 await field.blur();
 await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();
 await expect(d).toHaveCount(0);
 const feature=(await current(page,seed.id)).part.features.at(-1);
 expect(feature.selections[0].localValue).toBe(2);
 expect(feature.selections[0].selection).toEqual(seed.chamfer.selections![0].selection);
 await page.reload();
 d=await open();
 await expect(d.getByRole("spinbutton",{name:"距离 1",exact:true})).toHaveValue("2");
 await d.getByRole("button",{name:"恢复默认",exact:true}).click();
 await ready(page,d);
 await d.getByRole("button",{name:confirmCommandName}).click();
 await expect(d).toHaveCount(0);
 expect((await current(page,seed.id)).part.features.at(-1).selections[0].localValue).toBeUndefined();
});

test('Sweep creates a linked section on a path and resumes the editor',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Linked section');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const path=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:path,operations:[{type:'ADD_ENTITY',entity:{id:'line',kind:'LINE',role:'PROFILE',start:{x:0,y:0},end:{x:40,y:0}}}]});
  return {id,path};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'扫掠');
 const d=page.getByRole('dialog',{name:'创建 扫掠',exact:true});
 await d.getByRole('button',{name:'选择路径草图',exact:true}).click();await clickWorld(page,[20,0,0]);
 await expect(d.getByRole('button',{name:'选择路径曲线',exact:true})).toHaveAttribute('aria-pressed','true');
 await clickWorld(page,[20,0,0]);await d.getByText('在路径起点新建截面').click();
 await expect(page.getByRole('button',{name:'退出草图',exact:true})).toBeVisible();
 await settleLiveSketch(page);await page.getByRole('button',{name:'正对草图平面',exact:true}).click();
 await openSketchCommand(page,'圆');await clickReadySketchWorld(page,[0,0,0]);const edge=await worldScreen(page,[0,15,0]);await page.mouse.move(edge.x,edge.y);await page.mouse.click(edge.x,edge.y);
 await expect.poll(async()=>(await current(page,seed.id)).part.features.at(-1).sketch.entities.length).toBe(1);await settleLiveSketch(page);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'退出草图',exact:true}).click();
 await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),f=v.part.features.at(-1);
 expect(f.type).toBe('SWEEP');expect(v.part.features.find((q:any)=>q.id===f.profile).sketch.support).toMatchObject({type:'PATH_NORMAL',sweepPath:{sketchId:seed.path}});
});

test('Guided loft binds two arc rails from the viewport',async({page})=>{
 await login(page);
 const id=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Guided loft');const id=v.document.id;
  for(const y of [30,50,-5,5]){
   const station=y>10;
   v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:station?[0,0,y]:[0,y,0],normal:station?[0,0,1]:[0,-1,0],uDirection:[1,0,0]});
   v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
   v=await api.command(id,{type:'EDIT_SKETCH',sketchId:v.part!.features.at(-1)!.id,operations:[station?{type:'ADD_RECTANGLE',first:{x:-5,y:-5},second:{x:5,y:5}}:{type:'ADD_ENTITY',entity:{id:'rail',kind:'ARC',role:'PROFILE',center:{x:-5,y:40},radius:Math.sqrt(200),startAngle:-Math.PI/4,endAngle:Math.PI/4}}]});
  }
  return id;
 });
 await page.goto(`/documents/${id}`);await expect(page.locator('canvas')).toBeVisible();await openCommand(page,'放样');
 const d=page.getByRole('dialog',{name:'创建 放样',exact:true});
 for(const n of [1,2]){
  const name='Sketch.'+n;await treeNavigator(page)(name);
  await page.getByRole('treeitem').filter({has:page.getByText(name,{exact:true})}).last().click();
  await expect(d.getByRole('group',{name:'截面',exact:true}).getByText(n+' 项',{exact:true})).toBeVisible();
 }
 await d.getByRole('button',{name:'选择导向线',exact:true}).click();
 for(const [i,y] of [-5,5].entries()){
  await clickWorld(page,[Math.sqrt(200)-5,y,40]);
  await expect(d.getByRole('button',{name:new RegExp('移除导向线 '+(i+1))})).toBeVisible();
 }
 await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const f=(await current(page,id)).part.features.at(-1);
 expect(f.loftGuides).toHaveLength(2);expect(f.loftGuides[0].anchors).toHaveLength(2);
});

test('Surface splitter keeps two editable sides after reload',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore production Vite module
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Surface split');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const base=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:base,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:base,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});
  v=await api.command(id,{type:'CREATE_DATUM_PLANE',origin:[0,0,-5],normal:[0,0,1],uDirection:[1,0,0]});
  v=await api.command(id,{type:'CREATE_SKETCH',datumPlaneId:v.part!.datumPlanes.at(-1)!.id});
  const sketch=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_ENTITY',entity:{id:'rail',kind:'ARC',role:'PROFILE',center:{x:0,y:-18},radius:20,startAngle:Math.PI/4,endAngle:3*Math.PI/4}}]});
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Curved cutter',geometry:{kind:'SURFACE_EXTRUDE',inputs:[{kind:'SKETCH',featureId:sketch,entityIds:['rail']}],parameters:{direction:[0,0,1],distance:30}}}});
  return {id,cutter:v.part!.features.at(-1)!.name};
 });
 await page.goto('/documents/'+seed.id);await openCommand(page,'分割实体');
 const d=page.getByRole('dialog',{name:'创建 分割实体',exact:true});
 await d.getByText('曲面',{exact:true}).click();
 await treeNavigator(page)(seed.cutter);await page.getByRole('treeitem').filter({hasText:seed.cutter}).first().click();
 await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await current(page,seed.id),owner=v.part.features.find((f:any)=>f.type==='SPLIT_BODY');
 const volume=(view:any)=>measuredArtifactVolume(page,view.artifacts[view.part.bodies.find((b:any)=>b.id===owner.bodyId).geometryKey]);
 const first=await volume(v);expect(v.part.bodies).toHaveLength(2);
 await page.reload();await treeNavigator(page)(owner.name);await page.getByRole('treeitem').filter({hasText:owner.name}).first().dblclick();
 const edit=page.getByRole('dialog',{name:'编辑 分割实体',exact:true});await edit.getByText('负侧',{exact:true}).click();
 await ready(page,edit);await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const second=await volume(await current(page,seed.id));expect(first+second).toBeCloseTo(8000,3);expect(Math.abs(first-second)).toBeGreaterThan(50);
});

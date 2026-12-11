import {measuredArtifactVolume} from "./measurement-oracle";
import {searchTool as command} from './command-helpers';
import {confirmCommandName} from "./command-labels";
import {expect,test,type Page} from '@playwright/test';
import fs from 'node:fs';
import {worldScreen,observeViewport} from './camera-helpers';
import {treeNavigator} from './tree-helpers';

test.beforeEach(({page})=>{page.setDefaultTimeout(15_000)});

async function login(page:Page){
 if(!process.env.OCCCCAD_ADMIN_PASSWORD)throw new Error('Requires configured running application');
 const response=await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}});expect(response.ok()).toBeTruthy();await page.goto('/');
}
async function document(page:Page,id:string){return (await page.request.get(`/api/documents/${id}`)).json()}
async function ready(page:Page,dialog:ReturnType<Page['getByRole']>){await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect(page.locator('[data-feature-preview]')).toHaveCount(1)}
async function clickWorld(page:Page,point:number[]){const p=await worldScreen(page,point);await page.mouse.click(p.x,p.y)}

async function selectTree(page:Page,id:string,name:string,kind='feature'){
 await treeNavigator(page)(name,`/${kind}:${id}`);
 await page.locator(`[role=treeitem][data-tree-key$="/${kind}:${id}"]`).getByText(name,{exact:true}).click();
}
async function captureFeatureNotices(page:Page){
 await page.evaluate(()=>{const w=window as any;w.__featureNotices=[];w.__featureNoticeObserver=new MutationObserver(()=>{for(const n of document.querySelectorAll('.ant-notification-notice'))if(n.textContent&&!w.__featureNotices.includes(n.textContent))w.__featureNotices.push(n.textContent)});w.__featureNoticeObserver.observe(document.body,{subtree:true,childList:true,characterData:true})});
 return ()=>page.evaluate(()=>{const w=window as any;w.__featureNoticeObserver.disconnect();return w.__featureNotices as string[]});
}

test('Extracted faces sew and close from viewport as a whole skin while source faces stay visible',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Viewport whole sewn skin');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-6},second:{x:10,y:6}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId,operation:'ADD',length:8});
  const body=v.part!.bodies![0],sourceVersionId=v.document.versionId,stage=v.part!.features.at(-1)!.id,faceCount=v.artifacts![body.geometryKey!]!.topology.faces;
  const extracted=[];
  for(let localId=1;localId<=faceCount;localId++){
   const selection=await api.bindTopologySelection(id,{sourceVersionId,geometryKey:body.geometryKey!,kind:'FACE',localId});
   v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:`Extracted face ${localId}`,geometry:{kind:'EXTRACT',inputs:[{kind:'TOPOLOGY',selection:{selection,sourceVersionId,sourceFeatureId:stage}}]}}});extracted.push(v.part!.features.at(-1)!);
  }
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Sewn closed skin',geometry:{kind:'SURFACE_SEW',surface:{tolerance:.01},inputs:extracted.map(f=>({kind:'RESULT',featureId:f.id,resultId:f.result!.id}))}}});
  return {id,shell:v.part!.features.at(-1)!.id,sourceBody:body.id,extracted:extracted.map(f=>f.id)};
 });
 await page.goto(`/documents/${seed.id}`);await observeViewport(page);await geometryTab(page);
 await command(page,'封闭');let d=page.getByRole('dialog',{name:'封闭',exact:true});await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 const p=await worldScreen(page,[0,0,8]);
 await expect.poll(()=>page.evaluate(({x,y})=>{const e=(window as any).__cameraEngine,r=e.renderer.domElement.getBoundingClientRect(),hit=e.hitTest(x-r.x,y-r.y);return {kind:hit?.kind,feature:hit?.result?.featureId}},p)).toEqual({kind:'feature',feature:seed.shell});
 const visible=await page.evaluate(()=>[...(window as any).__cameraEngine.solidBindings.values()].filter((b:any)=>b.group.visible).length);expect(visible).toBeGreaterThanOrEqual(8);
 await page.mouse.move(p.x,p.y);await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return {kind:e.preselected?.kind,feature:e.preselected?.result?.featureId,overlays:e.preselectedOverlays.length}})).toEqual({kind:'feature',feature:seed.shell,overlays:2});
 await page.screenshot({path:info.outputPath('whole-skin-viewport-hover.png')});await page.mouse.click(p.x,p.y);
 await ready(page,d);await expect(d).toContainText('Sewn closed skin');const notices=await captureFeatureNotices(page);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);expect(await notices()).toEqual([]);
 let v=await document(page,seed.id);const closed=v.part.features.at(-1);expect(closed.type).toBe('CLOSE_SURFACE');expect(closed.geometry.inputs).toEqual([{kind:'RESULT',featureId:seed.shell,resultId:'result'}]);
 const created=v.part.bodies.find((b:any)=>b.createdByFeatureId===closed.id);expect(await measuredArtifactVolume(page,v.artifacts[created.geometryKey])).toBeCloseTo(1920,5);
 // Leaving whole-result selection restores normal sub-element commands.
 await command(page,'提取');d=page.getByRole('dialog',{name:'提取',exact:true});await clickWorld(page,[0,0,8]);await ready(page,d);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);v=await document(page,seed.id);const extracted=v.part.features.at(-1);expect(extracted.geometry.inputs[0].kind).toBe('TOPOLOGY');expect(extracted.geometry.inputs[0].selection.selection.expectedType).toBe('FACE');expect(v.artifacts[extracted.result.geometryKey].topology.faces).toBe(1);
});

test('Curve preview remains visible inside a solid and surface confirmation has no transient failure',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Curve preview and commit lifecycle');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-15,y:-15},second:{x:15,y:15}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId,operation:'ADD',length:20});
  const points=[];for(const [i,coordinates] of [[0,[3,0,10]],[1,[12,0,10]]] as const){v=await api.command(id,{type:'CREATE_REFERENCE_POINT',name:`Preview point ${i}`,referenceConstruction:{mode:'POINT_COORDINATES',coordinates}});points.push(v.part!.datumPoints!.at(-1)!)}
  return {id,points};
 });
 await page.goto(`/documents/${seed.id}`);await observeViewport(page);await geometryTab(page);
 await command(page,'直线');let d=page.getByRole('dialog',{name:'直线',exact:true});
 for(const p of seed.points)await selectTree(page,p.id,p.name,'point');
 await ready(page,d);await observeViewport(page);
 const preview=await page.evaluate(()=>{const e=(window as any).__cameraEngine,items:any[]=[];e.commandPreview.traverse((o:any)=>{if(o.material)items.push({name:o.name,depthTest:o.material.depthTest,width:o.material.linewidth,depthWrite:o.material.depthWrite})});return items});
 expect(preview.some(p=>p.name==='feature-preview-curve'&&p.width>=2&&!p.depthTest&&!p.depthWrite)).toBe(true);
 const shown=await page.locator('canvas').screenshot();await page.screenshot({path:info.outputPath('curve-preview-through-solid.png')});
 await page.evaluate(()=>{const e=(window as any).__cameraEngine;e.commandPreview.visible=false;e.invalidate()});
 const hidden=await page.locator('canvas').screenshot();
 const pixels=await page.evaluate(async({a,b})=>{
  const read=async(s:string)=>{const img=new Image();img.src='data:image/png;base64,'+s;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);return ctx.getImageData(0,0,c.width,c.height).data};
  const x=await read(a),y=await read(b);let changed=0;for(let i=0;i<x.length;i+=4)if(Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>40)changed++;return changed;
 },{a:shown.toString('base64'),b:hidden.toString('base64')});expect(pixels).toBeGreaterThan(30);
 await page.evaluate(()=>{const e=(window as any).__cameraEngine;e.commandPreview.visible=true;e.invalidate()});
 const notices=await captureFeatureNotices(page);
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const v=await document(page,seed.id),line=v.part.features.at(-1);await selectTree(page,line.id,line.name);
 await command(page,'旋转','geometry.surface-revolve');d=page.getByRole('dialog',{name:'旋转',exact:true});
 await treeNavigator(page)('Y Axis','/origin/axis:axis-system-default/y');
 await page.locator('[role=treeitem][data-tree-key$="/origin/axis:axis-system-default/y"]').click();
 await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 expect((await document(page,seed.id)).part.features.at(-1).result.domain).toBe('SHEET_SET');
 expect(await notices()).toEqual([]);expect(errors).toEqual([]);
});
async function geometryTab(page:Page){await page.getByRole('tab',{name:'线框与曲面',exact:true}).click()}
async function seedPoints(page:Page){return page.evaluate(async()=>{
 const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Geometry references acceptance');const id=v.document.id,points:Record<string,string>={};
 for(const [name,coordinates] of [['Start',[2,3,0]],['End',[32,3,0]],['Direction start',[2,3,5]],['Direction end',[2,3,15]],['Third',[12,13,8]],['Inserted',[22,8,4]]] as Array<[string,number[]]>){
  v=await api.command(id,{type:'CREATE_REFERENCE_POINT',name,referenceConstruction:{mode:'POINT_COORDINATES',coordinates}});points[name]=v.part!.datumPoints!.at(-1)!.id;
 }
 v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Direction line',geometry:{kind:'LINE',curve:{points:[{id:'start',position:[0,0,0],reference:{kind:'DATUM',datum:{kind:'POINT',entityId:points['Direction start']}}},{id:'end',position:[0,0,0],reference:{kind:'DATUM',datum:{kind:'POINT',entityId:points['Direction end']}}}]},parameters:{direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:0,tension:1}}}});
 return {id,points,direction:v.part!.features.at(-1)!.id};
})}

test('Geometry tabs: explicit picks, associative direction, history and reopen',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await login(page);const seed=await seedPoints(page),id=seed.id;
 try{
 await page.goto(`/documents/${id}`);await expect(page.locator('canvas')).toBeVisible();const initial=await document(page,id);
 await expect(page.getByRole('tab',{name:'实体',exact:true})).toBeVisible();await geometryTab(page);expect((await document(page,id)).document.versionId).toBe(initial.document.versionId);
 // A compatible preselection seeds the first role; no sample geometry is invented.
 await selectTree(page,seed.points.Start,'Start','point');await command(page,'直线');const line=page.getByRole('dialog',{name:'直线',exact:true});await expect(line.getByRole('button',{name:confirmCommandName})).toBeDisabled();await expect(line.getByText('未选择',{exact:true})).toHaveCount(1);await expect(line).toContainText('Start');
 await clickWorld(page,[32,3,0]);await ready(page,line);await expect(line).not.toContainText('更多');await page.screenshot({path:info.outputPath('line-references.png')});
 await line.getByRole('button',{name:confirmCommandName}).click();await expect(line).toHaveCount(0);const curve=(await document(page,id)).part.features.at(-1);expect(curve.geometry.curve.points.every((p:any)=>p.reference)).toBeTruthy();
 await command(page,'拉伸','geometry.surface-extrude');const sheet=page.getByRole('dialog',{name:'拉伸',exact:true});await clickWorld(page,[17,3,0]);await expect(sheet.getByRole('button',{name:confirmCommandName})).toBeDisabled();await selectTree(page,seed.direction,'Direction line');await ready(page,sheet);await expect(sheet.getByRole('combobox',{name:'X',exact:true})).toHaveCount(0);await page.screenshot({path:info.outputPath('sheet-direction-reference.png')});
 await sheet.getByRole('button',{name:confirmCommandName}).click();await expect(sheet).toHaveCount(0);const surface=(await document(page,id)).part.features.at(-1);expect(surface.geometry.direction).toEqual({kind:'RESULT',featureId:seed.direction,resultId:'result'});
 await treeNavigator(page)(surface.name,`/feature:${surface.id}`);await expect(page.locator(`[role=treeitem][data-tree-key$="/feature:${surface.id}"] .tree-type-icon [data-icon="surface-extrude"]`)).toBeVisible();
 await command(page,'加厚');const thick=page.getByRole('dialog',{name:'加厚',exact:true});await clickWorld(page,[17,3,10]);await ready(page,thick);await thick.getByRole('button',{name:confirmCommandName}).click();await expect(thick).toHaveCount(0);
 const volume=async(v:any)=>(await Promise.all(Object.values(v.artifacts).filter((a:any)=>a.geometryDomain==='SOLID_SET').map((a:any)=>measuredArtifactVolume(page,a)))).reduce((n,a)=>n+a,0);expect(await volume(await document(page,id))).toBeCloseTo(1200,5);
 await selectTree(page,seed.points['Direction end'],'Direction end','point');await page.locator(`[role=treeitem][data-tree-key$="/point:${seed.points['Direction end']}"]`).getByText('Direction end',{exact:true}).dblclick();
 const edit=page.getByRole('dialog',{name:'编辑参考点',exact:true});await edit.getByRole('combobox',{name:'Y',exact:true}).fill('13');await edit.getByRole('combobox',{name:'Y',exact:true}).blur();await edit.getByRole('combobox',{name:'Z',exact:true}).fill('5');await edit.getByRole('combobox',{name:'Z',exact:true}).blur();await expect(edit.getByRole('button',{name:confirmCommandName})).toBeEnabled();await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);
 const bounds=async()=>{const v=await document(page,id),f=v.part.features.find((f:any)=>f.id===surface.id);return v.artifacts[f.result.geometryKey].bbox};
 await expect.poll(async()=>(await bounds()).max[1]).toBeCloseTo(23,4);expect(await volume(await document(page,id))).toBeCloseTo(1200,5);
 const edited=(await document(page,id)).part.features.find((f:any)=>f.id===surface.id);expect(edited.geometry).toEqual(surface.geometry);
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await bounds()).max[2]).toBeCloseTo(20,4);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await bounds()).max[1]).toBeCloseTo(23,4);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await expect.poll(async()=>(await bounds()).max[1]).toBeCloseTo(23,4);await page.screenshot({path:info.outputPath('geometry-reopened.png')});expect(errors).toEqual([]);
 }finally{
  const csrf=(await page.context().cookies()).find(cookie=>cookie.name==='occccad_csrf')!.value;
  expect((await page.request.delete('/api/documents/'+id,{headers:{'X-CSRF-Token':csrf}})).ok()).toBe(true);
  expect((await page.request.get('/api/documents/'+id)).status()).toBe(404);
 }
});

test('Spline starts empty and supports ordered point picks, insertion, replacement and cancel',async({page},info)=>{
 await login(page);const seed=await seedPoints(page);await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);
 await selectTree(page,seed.points.Start,'Start','point');const before=await document(page,seed.id);await command(page,'样条');const spline=page.getByRole('dialog',{name:'样条',exact:true});const rows=spline.getByRole('list',{name:'点列列表'}).getByRole('listitem');
 await expect(rows).toHaveCount(1);await expect(page.locator('[data-feature-preview]')).toHaveCount(0);await expect(spline.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await expect(rows).toHaveCount(1);await clickWorld(page,[32,3,0]);await selectTree(page,seed.points.Third,'Third','point');await expect(rows).toHaveCount(3);await ready(page,spline);
 await spline.getByRole('button',{name:'在点 2 前插入',exact:true}).click();await selectTree(page,seed.points.Inserted,'Inserted','point');await expect(rows).toHaveCount(4);await expect(rows.nth(1)).toContainText('Inserted');await ready(page,spline);
 await spline.getByRole('button',{name:'移除点 2',exact:true}).click();await expect(rows).toHaveCount(3);await spline.getByRole('button',{name:'选择点 3',exact:true}).click();await selectTree(page,seed.points.Inserted,'Inserted','point');await expect(rows.nth(2)).toContainText('Inserted');await ready(page,spline);
 await spline.getByText('控制点',{exact:true}).click();await ready(page,spline);await page.screenshot({path:info.outputPath('spline-point-list.png')});await spline.getByRole('button',{name:/取\s*消/}).click();await expect(spline).toHaveCount(0);expect((await document(page,seed.id)).document.versionId).toBe(before.document.versionId);
 // A geometrically invalid direction is reported through the application outlet.
 await command(page,'拉伸','geometry.surface-extrude');const surface=page.getByRole('dialog',{name:'拉伸',exact:true});await selectTree(page,seed.direction,'Direction line');await selectTree(page,seed.direction,'Direction line');await expect(surface.getByRole('button',{name:confirmCommandName})).toBeDisabled();await expect(page.locator('.ant-notification')).toBeVisible();await page.screenshot({path:info.outputPath('geometry-global-error.png')});await surface.getByRole('button',{name:/取\s*消/}).click();expect((await document(page,seed.id)).document.versionId).toBe(before.document.versionId);
});

test('Solid sweep selects an exact spatial curve in the viewport',async({page},info)=>{
 await login(page);const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Spatial curve sweep acceptance');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features.at(-1)!;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch.id,operations:[{type:'ADD_ENTITY',entity:{id:'disk',kind:'CIRCLE',role:'PROFILE',center:{x:0,y:0},radius:1}}]});
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Spatial rail',geometry:{kind:'SPLINE',curve:{points:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,10]},{id:'c',position:[10,10,20]},{id:'d',position:[10,20,30]}],degree:3,knots:[0,1],multiplicities:[4,4],weights:[1,1,1,1],normal:[0,0,1],xDirection:[1,0,0]},parameters:{direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:0,tension:1}}}});
  return {id,sketch:sketch.id,sketchName:sketch.name};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(seed.sketchName??'Sketch',`/sketch:${seed.sketch}`);await page.locator(`[role=treeitem][data-tree-key$="/sketch:${seed.sketch}"]`).click();
 await command(page,'扫掠');const dialog=page.getByRole('dialog',{name:/创建.*扫掠/});await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();await expect(dialog.getByRole('button',{name:'移除轮廓',exact:true})).toHaveCount(1);await page.locator(`[role=treeitem][data-tree-key$="/sketch:${seed.sketch}"]`).click();await dialog.getByRole('button',{name:'选择路径曲线',exact:true}).click();
 await clickWorld(page,[5,6.25,15]);await ready(page,dialog);await expect(dialog).toContainText('Spatial rail');await page.screenshot({path:info.outputPath('spatial-curve-sweep-preview.png')});
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const v=await document(page,seed.id),sweep=v.part.features.at(-1);expect(sweep.type).toBe('SWEEP');expect(sweep.sweep.path.geometry.kind).toBe('TOPOLOGY');expect(sweep.sweep.path.geometry.selection.selection.sourceResult).toBeTruthy();expect((await Promise.all(Object.values(v.artifacts).filter((a:any)=>a.geometryDomain==='SOLID_SET').map((a:any)=>measuredArtifactVolume(page,a)))).some(volume=>volume>30*Math.PI)).toBeTruthy();
});

test('Associative curve tools preserve input roles and display point results',async({page},info)=>{
 await login(page);const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let view=await api.createDocument('PART','Associative curve acceptance');const id=view.document.id;
  view=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Base rail',geometry:{kind:'LINE',curve:{points:[{id:'a',position:[0,0,0]},{id:'b',position:[30,0,0]}],normal:[0,0,1],xDirection:[1,0,0]},parameters:{direction:[0,0,1],origin:[0,0,0],distance:20,angle:0,start:.5,end:.8,tension:1}}}});
  return {id,curve:view.part!.features.at(-1)!.id};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);
 const pickTree=async(id:string,name:string)=>{await treeNavigator(page)(name,`/feature:${id}`);await page.locator(`[role=treeitem][data-tree-key$="/feature:${id}"]`).getByText(name,{exact:true}).click()};
 await command(page,'曲线上点');let dialog=page.getByRole('dialog',{name:'曲线上点',exact:true});await expect(dialog).toBeVisible();await observeViewport(page);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.featureSelection?.role)).toBe('edge');await clickWorld(page,[12,0,0]);await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 expect((await document(page,seed.id)).part.features.at(-1).result.domain).toBe('POINT_SET');await observeViewport(page);await expect.poll(()=>page.evaluate(()=>[...(window as any).__cameraEngine.solidBindings.values()].filter((b:any)=>b.artifact.geometryDomain==='POINT_SET').length)).toBe(1);
 await pickTree(seed.curve,'Base rail');await command(page,'分割');dialog=page.getByRole('dialog',{name:'分割',exact:true});await pickTree(seed.curve,'Base rail');await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const split=(await document(page,seed.id)).part.features.at(-1);
 await pickTree(split.id,split.name);await command(page,'复合');dialog=page.getByRole('dialog',{name:'复合',exact:true});await pickTree(split.id,split.name);await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);expect((await document(page,seed.id)).part.features.at(-1).geometry.kind).toBe('COMPOSITE');
 await pickTree(seed.curve,'Base rail');await command(page,'偏移','geometry.offset');dialog=page.getByRole('dialog',{name:'偏移',exact:true});await pickTree(seed.curve,'Base rail');await selectTree(page,'datum-xy','XY Plane','plane');await ready(page,dialog);
 await dialog.getByRole('button',{name:'移除曲线',exact:true}).click();await expect(dialog).toContainText('XY Plane');await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();await dialog.getByRole('button',{name:'选择曲线',exact:true}).click();await pickTree(seed.curve,'Base rail');await ready(page,dialog);await page.screenshot({path:info.outputPath('curve-input-roles.png')});await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const offset=(await document(page,seed.id)).part.features.at(-1);expect(offset.geometry.inputs[0].kind).toBe('RESULT');expect(offset.geometry.inputs[1].kind).toBe('PLANE');expect(offset.result.domain).toBe('WIRE_SET');
});

test('Engineering surfaces: empty dialogs, viewport picks, ordered loft, sewing and close',async({page},info)=>{
 test.setTimeout(300_000);const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS|THREE.WebGLProgram/.test(m.text()))errors.push(m.text())});
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Engineering surfaces C acceptance');const id=v.document.id;
  const p={direction:[0,0,1],origin:[0,0,0],distance:20,angle:0,start:.5,end:1,tension:1};
  const create=async(name:string,geometry:any)=>{v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name,geometry:{parameters:{...p},...geometry}}});return v.part!.features.at(-1)!};
  const profile=await create('C Profile',{kind:'LINE',curve:{points:[{id:'a',position:[0,0,0]},{id:'b',position:[30,0,0]}]}});
  const rail=await create('C Rail',{kind:'LINE',curve:{points:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,20]}]}});
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY',sketchOwnerKind:'GEOMETRICAL_SET'});const sketch=v.part!.features.at(-1)!;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch.id,operations:[{type:'ADD_RECTANGLE',first:{x:40,y:0},second:{x:50,y:10}}]});
  const ids=v.part!.features.find(f=>f.id===sketch.id)!.sketch!.entities.map(e=>e.id);
  const bottom=await create('C Bottom',{kind:'EXTRACT',inputs:[{kind:'SKETCH',featureId:sketch.id,entityIds:ids}]});
  const top=await create('C Top',{kind:'TRANSLATE',inputs:[{kind:'RESULT',featureId:bottom.id,resultId:'result'}],direction:{kind:'RESULT',featureId:rail.id,resultId:'result'},parameters:{...p,distance:20}});
  const cutLine=await create('C Cut line',{kind:'LINE',curve:{points:[{id:'a',position:[15,-10,0]},{id:'b',position:[15,10,0]}]}});
  const cutter=await create('C Cutter',{kind:'SURFACE_EXTRUDE',inputs:[{kind:'RESULT',featureId:cutLine.id,resultId:'result'}],direction:{kind:'RESULT',featureId:rail.id,resultId:'result'}});
  v=await api.command(id,{type:'CREATE_REFERENCE_POINT',name:'C Keep point',referenceConstruction:{mode:'POINT_COORDINATES',coordinates:[5,0,5]}});const keep=v.part!.datumPoints!.at(-1)!;
  const point=await create('C Curve point',{kind:'POINT_ON_CURVE',inputs:[{kind:'RESULT',featureId:profile.id,resultId:'result'}]});
  return {id,profile,rail,bottom,top,cutter,keep,point};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);
 const notices=await captureFeatureNotices(page),pick=async(f:any)=>selectTree(page,f.id,f.name);
 const open=async(name:string,commandId?:string)=>{const before=(await document(page,seed.id)).document.versionId;await command(page,name,commandId);const d=page.getByRole('dialog',{name,exact:true});await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await expect(d).not.toContainText('更多');expect((await document(page,seed.id)).document.versionId).toBe(before);return d};
 const confirm=async(d:ReturnType<Page['getByRole']>)=>{await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const v=await document(page,seed.id),f=v.part.features.at(-1);expect(f.evaluationStatus).toBeFalsy();return f};
 let d=await open('扫掠');await clickWorld(page,[10,0,0]);await pick(seed.rail);const sweep=await confirm(d);
 d=await open('放样','geometry.surface-loft');await pick(seed.bottom);await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await pick(seed.top);await ready(page,d);
 await d.getByRole('button',{name:'上移截面 2',exact:true}).click();await ready(page,d);await d.getByRole('button',{name:'下移截面 1',exact:true}).click();await ready(page,d);await page.screenshot({path:info.outputPath('engineering-loft-list.png')});const walls=await confirm(d);
 const caps=[];for(const source of [seed.bottom,seed.top]){d=await open('填充');await pick(source);caps.push(await confirm(d))}
 d=await open('连接','geometry.surface-join');for(const f of [walls,...caps])await pick(f);const join=await confirm(d);expect(join.geometry.inputs).toHaveLength(3);
 d=await open('缝合');for(const f of [walls,...caps])await pick(f);const shell=await confirm(d);
 d=await open('封闭');await pick(shell);const closed=await confirm(d);expect(closed.type).toBe('CLOSE_SURFACE');
 let current=await document(page,seed.id);expect((await Promise.all(Object.values(current.artifacts).filter((a:any)=>a.geometryDomain==='SOLID_SET').map((a:any)=>measuredArtifactVolume(page,a)))).some(volume=>Math.abs(volume-2000)<1e-4)).toBe(true);
 d=await open('延长');await pick(sweep);await clickWorld(page,[10,0,20]);await page.screenshot({path:info.outputPath('engineering-extension-boundary.png')});const extended=await confirm(d);expect(extended.geometry.inputs[1].kind).toBe('TOPOLOGY');
 d=await open('偏移','geometry.surface-offset');await pick(sweep);const offset=await confirm(d);expect(offset.geometry.parameters.distance).toBe(2);
 d=await open('裁剪','geometry.surface-trim');await pick(sweep);await pick(seed.cutter);await selectTree(page,seed.keep.id,seed.keep.name,'point');await ready(page,d);await page.screenshot({path:info.outputPath('engineering-trim-keep-point.png')});const trim=await confirm(d);expect(trim.geometry.keepPoint.kind).toBe('DATUM');
 // Both standalone points and datum points have an outlined cross; body corners
 // retain round markers, and engineering wires remain visible with edges off.
 await observeViewport(page);const display=await page.evaluate(()=>{
  const e=(window as any).__cameraEngine;e.selectMany([],true);e.preselect(null,true);const data:any[]=[];
  for(const b of e.solidBindings.values()){const points=b.group.children.filter((o:any)=>o.isPoints);data.push({domain:b.artifact.geometryDomain,pointShapes:points.map((o:any)=>o.material.uniforms.uMarkerShape.value),color:b.mesh.material.color?.getHexString(),cast:b.mesh.castShadow,receive:b.mesh.receiveShadow,side:b.mesh.material.side,wire:b.group.children.find((o:any)=>o.userData.cadWideEdges)?.material.linewidth})}
  const reference:any[]=[];e.scene.traverse((o:any)=>{if(o.userData.kind==='reference-point')reference.push(o.material.uniforms.uMarkerShape.value)});return {data,reference};
 });
 expect(display.reference.every(v=>v===3)).toBe(true);expect(display.data.filter(v=>v.domain==='POINT_SET').every(v=>v.pointShapes.includes(3))).toBe(true);
 expect(display.data.filter(v=>v.domain==='SHEET_SET').every(v=>v.cast&&v.receive&&v.side===2)).toBe(true);expect(display.data.filter(v=>v.domain==='WIRE_SET').every(v=>v.wire>=2)).toBe(true);
 await page.screenshot({path:info.outputPath('engineering-surfaces-display.png')});
 expect(await notices()).toEqual([]);
 const before=(await document(page,seed.id)).document.versionId;d=await open('封闭');await pick(sweep);await expect(page.locator('.ant-notification')).toBeVisible();await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await d.getByRole('button',{name:/取\s*消/}).click();expect((await document(page,seed.id)).document.versionId).toBe(before);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();current=await document(page,seed.id);expect(current.part.features.find((f:any)=>f.id===trim.id).result).toBeTruthy();expect(errors).toEqual([]);
});

test('Engineering surface display: curved sheets, point glyphs, dark theme and real thumbnails',async({browser},info)=>{
 const context=await browser.newContext({baseURL:'http://127.0.0.1:5175',viewport:{width:1440,height:1000},deviceScaleFactor:2});
 try{
  const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS|THREE.WebGLProgram/.test(m.text()))errors.push(m.text())});await login(page);
  const seed=await page.evaluate(async()=>{
   const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Engineering curved sheet and points');const id=v.document.id;
   const parameters={direction:[0,0,1],origin:[0,0,0],distance:10,angle:0,start:.5,end:1,tension:1};
   const create=async(name:string,geometry:any)=>{v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name,geometry:{parameters:{...parameters},...geometry}}});const f=v.part!.features.at(-1)!;if(!f.result)throw new Error(f.diagnostic??'Missing geometry');return f};
   const circles=[];for(const [z,radius] of [[0,5],[10,10],[20,5]])circles.push(await create('Section '+z,{kind:'CIRCLE',curve:{points:[{id:'center',position:[0,0,z]}],normal:[0,0,1],xDirection:[1,0,0],radius}}));
   const sheet=await create('Curved surface',{kind:'SURFACE_LOFT',inputs:circles.map(f=>({kind:'RESULT',featureId:f.id,resultId:'result'})),surface:{ruled:false,tolerance:.000001}});
   for(const f of circles)v=await api.command(id,{type:'SET_DEFINITION_VISIBILITY',targetKind:'FEATURE',targetId:f.id,visible:false});
   const curve=await create('Engineering curve',{kind:'LINE',curve:{points:[{id:'a',position:[18,-8,10]},{id:'b',position:[18,8,10]}]}});
   const point=await create('Independent point',{kind:'POINT_ON_CURVE',inputs:[{kind:'RESULT',featureId:curve.id,resultId:'result'}]});
   v=await api.command(id,{type:'CREATE_REFERENCE_POINT',name:'Reference cross',referenceConstruction:{mode:'POINT_COORDINATES',coordinates:[-18,0,10]}});
   return {id,sheet:sheet.id,curve:curve.id,point:point.id,revision:v.document.versionId};
  });
  await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);await observeViewport(page);
  await expect.poll(()=>page.evaluate(()=>[...(window as any).__cameraEngine.solidBindings.values()].some((b:any)=>b.artifact.geometryDomain==='SHEET_SET'))).toBe(true);
  await treeNavigator(page)('Curved surface',`/feature:${seed.sheet}`);
  const sheetRow=page.locator(`[role=treeitem][data-tree-key$="/feature:${seed.sheet}"]`);
  await sheetRow.hover();
  await expect.poll(()=>page.evaluate(id=>{const e=(window as any).__cameraEngine,b=[...e.solidBindings.values()].find((v:any)=>v.context.result?.featureId===id);return e.preselectedOverlays.length>0&&e.preselectedOverlays.every((o:any)=>o.parent===b.group)},seed.sheet)).toBe(true);
  await sheetRow.getByText('Curved surface',{exact:true}).click();await page.mouse.move(1100,250);
  await expect.poll(()=>page.evaluate(id=>{const e=(window as any).__cameraEngine,b=[...e.solidBindings.values()].find((v:any)=>v.context.result?.featureId===id);return e.selectedOverlays.length>0&&e.selectedOverlays.every((o:any)=>o.parent===b.group)},seed.sheet)).toBe(true);
  // The inspector starts collapsed; open it through the normal UI before
  // checking the selected result's type, then restore the display viewport.
  await page.getByRole('button',{name:'展开属性面板',exact:true}).click();
  await expect(page.locator('.property-list')).toContainText('放样');await expect(page.locator('.property-list')).toContainText('曲面集');
  await page.screenshot({path:info.outputPath('engineering-surface-tree-selection.png')});
  await page.getByRole('button',{name:'收起属性面板',exact:true}).click();
  await selectTree(page,seed.curve,'Engineering curve');
  const row=page.locator(`[role=treeitem][data-tree-key$="/feature:${seed.curve}"]`);
  await row.click({button:'right'});await page.getByRole('menuitem',{name:'隐藏',exact:true}).click();
  await expect.poll(()=>page.evaluate(id=>[...(window as any).__cameraEngine.solidBindings.values()].find((b:any)=>b.context.result?.featureId===id)?.group.visible,seed.curve)).toBe(false);
  await row.click({button:'right'});await page.getByRole('menuitem',{name:'显示',exact:true}).click();
  await expect.poll(()=>page.evaluate(id=>[...(window as any).__cameraEngine.solidBindings.values()].find((b:any)=>b.context.result?.featureId===id)?.group.visible,seed.curve)).toBe(true);
  const stableRevision=(await document(page,seed.id)).document.versionId;await page.mouse.click(1100,250);
  const normal=await page.evaluate(()=>{const e=(window as any).__cameraEngine;e.setDisplaySettings(e.referenceVisibility,{...e.solidDisplay,vertices:false,edges:false});const sheet=[...e.solidBindings.values()].find((b:any)=>b.artifact.geometryDomain==='SHEET_SET'),wire=[...e.solidBindings.values()].find((b:any)=>b.artifact.geometryDomain==='WIRE_SET'),point=[...e.solidBindings.values()].find((b:any)=>b.artifact.geometryDomain==='POINT_SET');return {shadows:e.renderer.shadowMap.enabled,bounds:!e.groundBounds.isEmpty(),roughness:sheet.mesh.material.roughness,metalness:sheet.mesh.material.metalness,wireVisible:wire.group.children.find((o:any)=>o.userData.cadWideEdges).visible,wireColor:wire.group.children.find((o:any)=>o.userData.cadWideEdges).material.color.getHexString(),pointShape:point.group.children.find((o:any)=>o.isPoints).material.uniforms.uMarkerShape.value,pointColor:point.group.children.find((o:any)=>o.isPoints).material.uniforms.uColor.value.getHexString()}});
  expect(normal).toMatchObject({shadows:true,bounds:true,roughness:.38,metalness:0,wireVisible:true,wireColor:'6745a3',pointShape:3,pointColor:'ffffff'});
  await page.mouse.move(1430,990);await page.screenshot({path:info.outputPath('engineering-curved-light-dpr2.png')});
  await clickWorld(page,[18,0,10]);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selected[0]?.kind)).toBe('vertex');await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.at(-1)?.material.uniforms.uMarkerShape.value)).toBe(3);
  await page.getByRole('button',{name:'选项',exact:true}).click();const options=page.getByRole('dialog',{name:'选项',exact:true});await options.getByRole('menuitem',{name:'场景',exact:true}).click();await options.getByRole('button',{name:'深色工程',exact:true}).click();await options.getByRole('button',{name:'关闭',exact:true}).click();
  await expect(page.locator('.workbench-content')).not.toHaveClass(/light-scene/);
  await page.evaluate(()=>{const e=(window as any).__cameraEngine;e.selectMany([],true);e.preselect(null,true);e.setSceneSettings({...e.sceneSettings,projection:'ORTHOGRAPHIC'});e.camera.position.sub(e.navigation.target).applyAxisAngle(e.camera.up,Math.PI).add(e.navigation.target);e.camera.lookAt(e.navigation.target);e.navigation.syncCamera(false);e.invalidate()});
  await page.mouse.move(1430,990);await page.screenshot({path:info.outputPath('engineering-curved-dark-dpr2.png')});
  const dark=await page.evaluate(()=>{const e=(window as any).__cameraEngine;return {dpr:e.renderer.getPixelRatio(),wire:[...e.solidBindings.values()].find((b:any)=>b.artifact.geometryDomain==='WIRE_SET').group.children.find((o:any)=>o.userData.cadWideEdges).material.color.getHexString()}});expect(dark).toEqual({dpr:2,wire:'a99bff'});
  await expect.poll(async()=>{const r=await page.request.get(`/api/documents/${seed.id}/preview`);expect(r.ok()).toBe(true);return r.headers()['x-occccad-thumbnail-state']},{timeout:30_000}).toBe('ready');
  const thumbnail=await page.request.get(`/api/documents/${seed.id}/preview`);fs.writeFileSync(info.outputPath('engineering-curved-thumbnail.png'),await thumbnail.body());
  expect((await document(page,seed.id)).document.versionId).toBe(stableRevision);expect(errors).toEqual([]);
 }finally{await context.close()}
});

test('Shape control D: empty Blend, supported G2, exact curvature and disposable graphics',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS|THREE.WebGLProgram/.test(m.text()))errors.push(m.text())});await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Shape control D acceptance');const id=v.document.id,p={direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:1,tension:1};
  const create=async(name:string,kind:string,curve:any)=>{v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name,geometry:{kind,curve,parameters:p}}});return v.part!.features.at(-1)!};
  const a=await create('D Boundary A','LINE',{points:[{id:'a',position:[0,0,0]},{id:'b',position:[30,0,0]}]});
  const b=await create('D Boundary B','LINE',{points:[{id:'a',position:[0,20,8]},{id:'b',position:[30,20,8]}]});
  const circle=await create('D Circle','CIRCLE',{points:[{id:'center',position:[-25,0,0]}],normal:[0,0,1],xDirection:[1,0,0],radius:10});return {id,a,b,circle};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);await selectTree(page,seed.a.id,seed.a.name!);await command(page,'桥接');let d=page.getByRole('dialog',{name:'桥接',exact:true});
 await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await expect(d.getByText('未选择',{exact:true})).toHaveCount(1);await expect(d).toContainText(seed.a.name!);await selectTree(page,seed.b.id,seed.b.name!);await ready(page,d);
 await d.getByRole('button',{name:'设置第一边界过渡'}).click();const boundary=d.locator('.surface-transition-local');await boundary.getByText('曲率',{exact:true}).click();await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await boundary.getByRole('button',{name:'选择支撑',exact:true}).click();await selectTree(page,'datum-xy','XY Plane','plane');await ready(page,d);await expect(d).not.toContainText('更多');await page.screenshot({path:info.outputPath('shape-control-blend.png')});
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const v=await document(page,seed.id),blend=v.part.features.at(-1);expect(blend.geometry.kind).toBe('SURFACE_BLEND');expect(blend.geometry.surface.boundaries[0].support.kind).toBe('PLANE');const revision=v.document.versionId;
 await command(page,'曲率分析');d=page.getByRole('dialog',{name:'曲率分析',exact:true});await expect(d.getByRole('button',{name:'选择对象'})).toHaveAttribute('aria-pressed','true');await selectTree(page,blend.id,blend.name);await expect(d.getByRole('region',{name:'曲率分析结果'})).toBeVisible();await expect(d).toContainText('256 个有效采样');await observeViewport(page);
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.curvatureOverlay.root.children.length)).toBe(1);await d.getByText('密',{exact:true}).click();await expect(d).toContainText('1024 个有效采样');await page.screenshot({path:info.outputPath('surface-curvature-samples.png')});await d.getByText('高斯',{exact:true}).click();await expect(d).toContainText('1/mm²');await d.getByRole('button',{name:/完\s*成/}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.curvatureOverlay.root.children.length)).toBe(0);expect((await document(page,seed.id)).document.versionId).toBe(revision);
 await command(page,'曲率分析');d=page.getByRole('dialog',{name:'曲率分析',exact:true});await selectTree(page,seed.circle.id,seed.circle.name!);await expect(d.getByRole('region',{name:'曲率分析结果'})).toBeVisible();await expect(d).toContainText('0.1 1/mm');await page.screenshot({path:info.outputPath('curve-curvature-comb.png')});
 await d.getByRole('button',{name:/完\s*成/}).click();await page.reload();await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);expect((await document(page,seed.id)).document.versionId).toBe(revision);expect(errors).toEqual([]);
});

test('Shape control D: associative spine, orientation guide and manual point correspondence',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Spine and correspondence D acceptance');const id=v.document.id,p={direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:1,tension:1};
  const line=async(name:string,a:number[],b:number[])=>{v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name,geometry:{kind:'LINE',curve:{points:[{id:'a',position:a},{id:'b',position:b}]},parameters:p}}});return v.part!.features.at(-1)!};
  const a=await line('D Section A',[0,0,0],[30,0,0]),b=await line('D Section B',[0,0,30],[40,0,30]),spine=await line('D Spine',[0,0,0],[0,0,30]),guide=await line('D Orientation guide',[30,0,0],[40,0,30]);
  const points=[];for(const [name,coordinates] of [['D Station A',[0,0,0]],['D Station B',[0,0,30]],['D Coupling A',[12,0,0]],['D Coupling B',[25,0,30]]] as Array<[string,number[]]>){v=await api.command(id,{type:'CREATE_REFERENCE_POINT',name,referenceConstruction:{mode:'POINT_COORDINATES',coordinates}});points.push(v.part!.datumPoints!.at(-1)!)}return {id,a,b,spine,guide,points};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);await command(page,'放样','geometry.surface-loft');const d=page.getByRole('dialog',{name:'放样',exact:true});await selectTree(page,seed.a.id,seed.a.name!);await selectTree(page,seed.b.id,seed.b.name!);await ready(page,d);
 await d.getByRole('button',{name:'选择脊线',exact:true}).click();await selectTree(page,seed.spine.id,seed.spine.name!);await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();for(const point of seed.points.slice(0,2))await selectTree(page,point.id,point.name!,'point');await ready(page,d);
 await d.getByRole('button',{name:'选择导向曲线',exact:true}).click();await selectTree(page,seed.guide.id,seed.guide.name!);await ready(page,d);await d.getByRole('button',{name:'添加对应点',exact:true}).click();await expect(d.getByRole('button',{name:confirmCommandName})).toBeDisabled();await d.getByRole('listbox',{name:'截面设置',exact:true}).getByRole('option').filter({hasText:'D Section A'}).click();await d.getByRole('button',{name:'选择对应点 1',exact:true}).click();for(const point of seed.points.slice(2))await selectTree(page,point.id,point.name!,'point');await ready(page,d);await page.screenshot({path:info.outputPath('spine-manual-correspondence.png')});
 await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);const v=await document(page,seed.id),feature=v.part.features.at(-1),controls=feature.geometry.surface.sections;expect(feature.geometry.surface.spine.featureId).toBe(seed.spine.id);expect(feature.geometry.surface.guide.featureId).toBe(seed.guide.id);expect(controls[0].couplings[0].id).toBe(controls[1].couplings[0].id);expect(controls.every((c:any)=>c.stationPoint?.datum&&c.couplings[0].point?.datum)).toBeTruthy();
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await document(page,seed.id)).part.features.some((f:any)=>f.id===feature.id)).toBeFalsy();await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await document(page,seed.id)).part.features.some((f:any)=>f.id===feature.id)).toBeTruthy();await page.reload();await expect(page.locator('canvas')).toBeVisible();expect((await document(page,seed.id)).part.features.at(-1).geometry.surface.sections).toEqual(controls);expect(errors).toEqual([]);
});

test('Shape control D: exact border guide follows an upstream rail',async({page},info)=>{
 await login(page);const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Border guide D acceptance');const id=v.document.id,p={direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:1,tension:1};
  const create=async(name:string,kind:string,curve:any)=>{v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name,geometry:{kind,curve,parameters:p}}});return v.part!.features.at(-1)!};
  const profile=await create('D Linear profile','LINE',{points:[{id:'a',position:[0,0,0]},{id:'b',position:[10,0,0]}]}),spine=await create('D Straight spine','LINE',{points:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,20]}]});
  const guide=await create('D Border rail','SPLINE',{points:[{id:'a',position:[10,0,0]},{id:'b',position:[15,4,5]},{id:'c',position:[8,4,15]},{id:'d',position:[20,0,20]}],degree:3,knots:[0,1],multiplicities:[4,4],weights:[1,1,1,1]});return {id,profile,spine,guide};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);await command(page,'扫掠');const d=page.getByRole('dialog',{name:'扫掠',exact:true});await selectTree(page,seed.profile.id,seed.profile.name!);await selectTree(page,seed.spine.id,seed.spine.name!);await ready(page,d);
 await d.getByRole('button',{name:'选择导向曲线',exact:true}).click();await selectTree(page,seed.guide.id,seed.guide.name!);await ready(page,d);await d.getByText('贴合边界',{exact:true}).click();await ready(page,d);await page.screenshot({path:info.outputPath('exact-border-guide.png')});await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 const before=await document(page,seed.id),feature=before.part.features.at(-1);expect(feature.geometry.surface.frameMode).toBe('GUIDE_BORDER');expect(feature.geometry.surface.guide.featureId).toBe(seed.guide.id);
 await page.evaluate(async({id,guide})=>{const {restApi:api}=await import('/src/api.ts');const view=await api.getDocument(id),f=view.part!.features.find(f=>f.id===guide)!,find=(n:any):any=>n.entityId===guide?n:(n.children??[]).map(find).find(Boolean);const node=find(view.structureTree);f.geometry!.curve!.points[1].position[0]=18;await api.command(id,{type:'EDIT_FEATURE',targetId:guide,expectedFeatureDigest:node.definitionDigest,feature:f})},{id:seed.id,guide:seed.guide.id});
 await expect.poll(async()=>(await document(page,seed.id)).part.features.at(-1).result.geometryKey).not.toBe(feature.result.geometryKey);await page.reload();await expect(page.locator('canvas')).toBeVisible();const after=await document(page,seed.id);expect(after.part.features.at(-1).evaluationStatus).toBeFalsy();expect(after.part.features.at(-1).geometry.surface.guide.featureId).toBe(seed.guide.id);
});

test('Shape control D: cancelling a pending topology pick drops its late result',async({page})=>{
 await login(page);const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Curvature pick cancellation acceptance');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Cancellation circle',geometry:{kind:'CIRCLE',curve:{points:[{id:'center',position:[0,0,0]}],normal:[0,0,1],xDirection:[1,0,0],radius:10},parameters:{direction:[0,0,0],origin:[0,0,0],distance:0,angle:0,start:0,end:1,tension:1}}}});return {id,circle:v.part!.features.at(-1)!};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();await geometryTab(page);await command(page,'曲率分析');const d=page.getByRole('dialog',{name:'曲率分析',exact:true});await d.getByText('曲线',{exact:true}).click();
 let release!:()=>void,entered=false;const gate=new Promise<void>(resolve=>release=resolve),kinds:string[]=[];
 page.on('request',request=>{if(request.url().endsWith('/shape-quality'))kinds.push(request.postDataJSON().input.kind)});
 await page.route('**/persistent-selections/bind',async route=>{entered=true;await gate;await route.continue().catch(()=>{})});
 try{
  await clickWorld(page,[10,0,0]);await expect.poll(()=>entered).toBeTruthy();await expect(d.getByRole('status')).toBeVisible();await page.keyboard.press('Escape');await expect(d).toBeVisible();await expect(d.getByRole('status')).toHaveCount(0);
  await d.getByRole('button',{name:'选择对象',exact:true}).click();await selectTree(page,seed.circle.id,seed.circle.name!);await expect(d.getByRole('region',{name:'曲率分析结果'})).toBeVisible();await expect(d.getByRole('status')).toHaveCount(0);expect(kinds).toEqual(['RESULT']);
  const response=page.waitForResponse(r=>r.url().endsWith('/persistent-selections/bind'));release();expect((await response).ok()).toBeTruthy();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));expect(kinds).toEqual(['RESULT']);
  await d.getByRole('button',{name:/完\s*成/}).click();
 }finally{release();await page.unroute('**/persistent-selections/bind')}
});

function sceneCurveIcons(page:Page){
 return page.evaluate(()=>{
  const points=(window as any).__cameraEngine.curveMarkers?.children[0];
  return points?{name:points.name,count:points.geometry.getAttribute('position').count}:null;
 });
}

test('Fill reports free ends in the viewport and feature quantity previews wait for blur',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Fill boundary and preview timing');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=v.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-6},second:{x:10,y:6}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId,operation:'ADD',length:8});
  return {id,pad:v.part!.features.at(-1)!};
 });
 await page.goto(`/documents/${seed.id}`);await observeViewport(page);await geometryTab(page);
 await command(page,'填充');const fill=page.getByRole('dialog',{name:'填充',exact:true});
 await expect(fill).toBeVisible();
 await expect(page.locator('.cad-curve-feedback,.workbench-view-dock')).toHaveCount(0);
 await expect.poll(()=>sceneCurveIcons(page)).toBeNull();
 // Hold the first persistent bind to distinguish immediate display diagnostics
 // from a Worker response. Only the bound reference may enter a preview.
 let release!:()=>void;
 const bound=new Promise<void>(resolve=>{release=resolve});
 await page.route('**/persistent-selections/bind',async route=>{await bound;await route.continue()},{times:1});
 for(const [point,free] of [[[0,-6,8],2],[[0,6,8],4],[[10,0,8],2],[[-10,0,8],0]] as const){
  const hit=await worldScreen(page,[...point]),box=await fill.boundingBox();
  if(box && hit.x>=box.x && hit.x<=box.x+box.width && hit.y>=box.y && hit.y<=box.y+box.height){
   const header=(await fill.locator('header').boundingBox())!;
   await page.mouse.move(header.x+50,header.y+12);await page.mouse.down();
   await page.mouse.move(hit.x>720?70:1400,header.y+12,{steps:6});await page.mouse.up();
  }
  await page.mouse.click(hit.x,hit.y);
  const name=free===0?'curve-closed':free===4?'curve-warning':'curve-endpoint';
  await expect.poll(()=>sceneCurveIcons(page)).toEqual({name,count:free||1});
  release();
  const notice=page.locator('.cad-operation-notification');
  if(free){
   await fill.getByRole('button',{name:confirmCommandName}).click();
   // Each failed boundary is a new attempt, even when its diagnostic is unchanged.
   await expect(notice.filter({hasText:'填充未完成'}).last()).toBeVisible();
   await expect.poll(()=>notice.evaluateAll(ns=>ns.filter(n=>!(n as HTMLElement).dataset.previousBoundary).length)).toBe(1);
   await notice.evaluateAll(ns=>ns.forEach(n=>(n as HTMLElement).dataset.previousBoundary='true'));
  }else await expect(notice).toHaveCount(0);
  if(point[1]===-6 || !free){
   await page.screenshot({path:info.outputPath(free?'fill-open.png':'fill-closed.png')});
  }
 }
 await ready(page,fill);
 await fill.getByText('相切',{exact:true}).first().click();
 const choices=fill.getByRole('combobox',{name:'相邻面'});
 await expect(choices).toBeVisible();await choices.click();
 const faces=page.locator('.ant-select-dropdown:visible .ant-select-item-option');
 await expect(faces).toHaveCount(2);await faces.first().click();
 await fill.getByText('位置',{exact:true}).first().click();await ready(page,fill);
 await fill.getByRole('button',{name:/取\s*消/}).click();await expect.poll(()=>sceneCurveIcons(page)).toBeNull();
 await treeNavigator(page)(seed.pad.name!);await page.locator(`[role=treeitem][data-tree-key$="pad:${seed.pad.id}"]`).dblclick();
 const edit=page.getByRole('dialog',{name:'编辑 拉伸',exact:true});await ready(page,edit);
 await page.evaluate(async()=>{
  const {api}=await import('/src/api/client.ts');const send=api.previewCommand;
  (window as any).__previewLengths=[];
  api.previewCommand=(id,input,signal)=>{(window as any).__previewLengths.push((input.feature as {length?:number}|undefined)?.length??input.length);return send(id,input,signal)};
 });
 const lengths=()=>page.evaluate(()=>(window as any).__previewLengths);
 const field=edit.getByRole('combobox',{name:/^长度.*mm/});
 for(const draft of ['0','0.0','0.1','0.01']){
  await field.fill(draft);await page.waitForTimeout(400);expect(await lengths()).toEqual([]);
 }
 await field.blur();await expect.poll(lengths).toEqual([0.01]);await ready(page,edit);
 await field.fill('0.02');
 await edit.getByRole('button',{name:/取\s*消/}).click();
 await page.waitForTimeout(400);expect(await lengths()).toEqual([0.01]);
 expect((await document(page,seed.id)).part.features.at(-1).length).toBe(8);
});

test('Boundary and composite show selection diagnostics with system-managed accuracy',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Four boundary curves and tolerance');
  const corners=[[0,0,0],[12,0,0],[12,8,0],[0,8,0]] as const,lines=[];
  for(let i=0;i<corners.length;i++){
   v=await api.command(v.document.id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Side '+(i+1),geometry:{kind:'LINE',curve:{points:[{id:'start',position:corners[i]},{id:'end',position:corners[(i+1)%4]}]}}}});
   const f=v.part!.features.at(-1)!;lines.push({id:f.id,name:f.name!});
  }
  return {id:v.document.id,lines};
 });
 await page.goto(`/documents/${seed.id}`);await observeViewport(page);await geometryTab(page);
 const pick=async(i:number)=>selectTree(page,seed.lines[i].id,seed.lines[i].name);
 const icons=()=>sceneCurveIcons(page);
 await command(page,'复合','geometry.composite');
 await pick(0);await expect.poll(icons).toEqual({name:'curve-endpoint',count:2});await pick(2);await expect.poll(icons).toEqual({name:'curve-warning',count:4});
 await page.getByRole('dialog').getByRole('button',{name:/取\s*消/}).click();
 await expect.poll(()=>sceneCurveIcons(page)).toBeNull();
 await page.getByRole('button',{name:'选项',exact:true}).click();
 const options=page.getByRole('dialog',{name:'选项',exact:true});
 await options.getByRole('menuitem',{name:'场景',exact:true}).click();
 await options.getByRole('button',{name:'深色工程',exact:true}).click();
 await options.getByRole('button',{name:'关闭',exact:true}).click();
 await command(page,'边界','geometry.surface-boundary');
 const d=page.getByRole('dialog');
 await expect(d.getByRole('radio',{name:'自动',exact:true})).toHaveCount(0);
 await expect(d).not.toContainText('0.00001 mm');
 await pick(0);await pick(2);
 await expect.poll(icons).toEqual({name:'curve-warning',count:2});
 await expect(page.locator('.cad-curve-feedback,.workbench-view-dock')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('boundary-gap.png')});
 await d.getByRole('button',{name:/取\s*消/}).click();await expect.poll(()=>sceneCurveIcons(page)).toBeNull();
 await command(page,'边界','geometry.surface-boundary');
 for(let i=0;i<4;i++){await pick(i);await expect(d).toContainText(seed.lines[i].name)}
 await expect.poll(icons).toEqual({name:'curve-closed',count:1});
 await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
 let v=await document(page,seed.id);
 const boundary=v.part.features.at(-1);expect(boundary.geometry.surface.tolerance).toBeUndefined();
 const reopen=async()=>{
  await treeNavigator(page)(boundary.name,`/feature:${boundary.id}`);
  await page.locator(`[role=treeitem][data-tree-key$="/feature:${boundary.id}"]`).getByText(boundary.name,{exact:true}).dblclick();
  await expect.poll(icons).toEqual({name:'curve-closed',count:1});
 };
 await reopen();
 await expect(d.getByRole('combobox',{name:/^容差/})).toHaveCount(0);
 expect(v.part.parameters.filter((p:{propertySlot:string})=>p.propertySlot==='geometry:tolerance')).toHaveLength(0);
 await d.getByRole('button',{name:/取\s*消/}).click();
});

for (const [filename, count] of [['issue-4-fill.step',4], ['fill-four-splines.step',6]] as const) {
 test(`STEP fill with managed accuracy: ${filename}`, async ({page})=>{
  await login(page);
  const content=fs.readFileSync(`../../../tests/test.data/${filename}`,'utf8');
  const job=await page.evaluate(async ({filename,content})=>{
   const {restApi}=await import('/src/api.ts');
   return restApi.importDocument(new File([content],filename));
  },{filename,content});
  const imported=()=>page.evaluate(async id=>(await import('/src/api.ts')).restApi.getJob(id),job.id);
  await expect.poll(async()=>(await imported()).state,{timeout:60_000}).toBe('SUCCEEDED');
  const id=(await imported()).documentId!;
  try {
   const v=await document(page,id);
   const curves=v.part.features.filter((f:any)=>f.result?.domain==='WIRE_SET');
   expect(curves).toHaveLength(count);
   await page.goto(`/documents/${id}`);await geometryTab(page);await command(page,'填充');
   const d=page.getByRole('dialog',{name:'填充',exact:true});
   for(const curve of curves.slice(-4)) await selectTree(page,curve.id,curve.name);
   await expect(d).not.toContainText('容差模式');
   await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();
   await expect(d).toHaveCount(0);
   const committed=await document(page,id), feature=committed.part.features.at(-1);
   expect(committed.artifacts[feature.result.geometryKey].topology).toMatchObject({faces:1,edges:4});
  } finally {
   await page.evaluate(async id=>(await import('/src/api.ts')).restApi.deleteDocument(id),id);
  }
 });
}

test('Fill a native interpolated spline and side edge, then reopen the committed sheet',async({page})=>{
 await login(page);
 const v=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let doc=await api.createDocument('PART','Stiffener boundary');
  const id=doc.document.id;
  const create=async(name:string,geometry:Record<string,unknown>)=>{
   doc=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{type:'GEOMETRY',name,geometry}});
   return doc.part!.features.at(-1)!;
  };
  const a=[0,0,0],m=[0,100,0],b=[0,70,100],c=[20,0,0];
  const control=(points:number[][])=>({points:points.map((position,i)=>({id:String(i+1),position}))});
  const rail=await create('Interpolated rail',{kind:'SPLINE',curve:control([a,m,b])});
  const sheet=await create('Rail extrusion',{kind:'SURFACE_EXTRUDE',inputs:[{kind:'RESULT',featureId:rail.id,resultId:rail.result!.id}],parameters:{direction:[1,0,0],distance:20}});
  const diagonal=await create('Diagonal',{kind:'LINE',curve:control([b,c])});
  const edges=[diagonal],sourceVersionId=doc.document.versionId;
  for(let localId=1;localId<=4;localId++){
   const selection=await api.bindTopologySelection(id,{sourceVersionId,geometryKey:sheet.result!.geometryKey,kind:'EDGE',localId});
   const e=selection.creationEvidence;
   if((e.geometryType==='BSPLINE' && selection.anchor.outputSlot.startsWith('extrude/start/')) ||
      (e.geometryType==='LINE' && e.origin?.every(x=>x===0))) {
    edges.push(await create('Boundary '+e.geometryType,{kind:'EXTRACT',inputs:[{kind:'TOPOLOGY',selection:{selection,sourceVersionId,sourceFeatureId:sheet.id}}]}));
   }
  }
  return {id,edges:edges.map(({id,name})=>({id,name}))};
 });
 try{
  expect(v.edges).toHaveLength(3);
  await page.goto('/documents/'+v.id);await observeViewport(page);await geometryTab(page);await command(page,'填充');
  const dialog=page.getByRole('dialog',{name:'填充',exact:true});
  for(const edge of v.edges)await selectTree(page,edge.id,edge.name);
  await ready(page,dialog);
  await expect(dialog.getByText('张力',{exact:true})).toHaveCount(0);
  await dialog.getByText('过渡建议',{exact:true}).click();
  await expect(dialog.getByText('保留位置连续',{exact:true})).toBeVisible();
  await expect(page.locator('.cad-operation-notification')).toHaveCount(0);
  await dialog.getByText('过渡建议',{exact:true}).click();
  await dialog.getByText('相切',{exact:true}).click();
  await expect(page.locator('.cad-operation-notification').filter({hasText:'角点'}).last()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>{
   const marker=(window as any).__cameraEngine.curveMarkers?.getObjectByName('curve-warning');
   if(!marker)return false;
   const [x,y,z]=marker.geometry.attributes.position.array;
   return Math.min(Math.hypot(x-20,y,z),Math.hypot(x,y-70,z-100))<1e-4;
  })).toBe(true);
  await dialog.getByText('位置',{exact:true}).first().click();
  await ready(page,dialog);await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
  await page.reload();
  const model=await document(page,v.id), fill=model.part.features.at(-1);
  expect(fill.geometry.kind).toBe('SURFACE_FILL');
  expect(model.artifacts[fill.result.geometryKey].topology).toMatchObject({faces:1,edges:3,vertices:3});
 }finally{await page.evaluate(async id=>(await import('/src/api.ts')).restApi.deleteDocument(id),v.id);}
});

test('Fill adopts a verified tangent support and saves a local curvature override',async({page})=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let doc=await api.createDocument('PART','Triangular flange cap');
  const id=doc.document.id;
  const create=async(name:string,geometry:Record<string,unknown>)=>{
   doc=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{type:'GEOMETRY',name,geometry}});
   return doc.part!.features.at(-1)!;
  };
  const line=(name:string,a:number[],b:number[])=>create(name,{kind:'LINE',curve:{points:[{id:'a',position:a},{id:'b',position:b}]}});
  const a=[0,0,0],b=[12,0,0],c=[4,9,0];
  const base=await line('Flange generator',a,b);
  const sheet=await create('Flange support',{kind:'SURFACE_EXTRUDE',inputs:[{kind:'RESULT',featureId:base.id,resultId:'result'}],parameters:{direction:[0,-1,0],distance:5}});
  const version=doc.document.versionId;
  let rim;
  for(let localId=1;localId<=4;localId++){
   const selection=await api.bindTopologySelection(id,{sourceVersionId:version,geometryKey:sheet.result!.geometryKey,kind:'EDGE',localId});
   if(selection.anchor.outputSlot.startsWith('extrude/start/')){
    rim=await create('Flange rim',{kind:'EXTRACT',inputs:[{kind:'TOPOLOGY',selection:{selection,sourceFeatureId:sheet.id,sourceVersionId:version}}]});
    break;
   }
  }
  if(!rim)throw Error('Missing start edge');
  const perimeter=await create('Support perimeter',{kind:'BOUNDARY',inputs:[{kind:'RESULT',featureId:sheet.id,resultId:'result'}]});
  return {id,sheet:sheet.id,perimeter:{id:perimeter.id,name:perimeter.name!},edges:[rim,await line('Slope',b,c),await line('Return',c,a)].map(f=>({id:f.id,name:f.name!}))};
 });
 try {
  await page.goto('/documents/'+seed.id);await geometryTab(page);await command(page,'填充');
  const d=page.getByRole('dialog',{name:'填充',exact:true});
  for(const edge of seed.edges.slice(0,-1))await selectTree(page,edge.id,edge.name);
  const last=seed.edges.at(-1)!;
  const start=Date.now();
  await selectTree(page,last.id,last.name);await ready(page,d);
  const previewMs=Date.now()-start;
  const request=Date.now();
  await d.getByText('过渡建议',{exact:true}).click();
  const proposal=d.getByRole('region',{name:'过渡建议'});
  await expect(proposal).toContainText('沿唯一支撑面相切');
  await expect(proposal).toBeVisible();
  console.log('flange_browser last_pick_to_ready_ms='+previewMs+' expand_to_verified_ms='+(Date.now()-request));
  await proposal.getByRole('button',{name:'应用'}).click();
  await d.getByRole('button',{name:/^高亮.* 1$/}).first().click();
  await d.getByText('曲率',{exact:true}).last().click();
  await ready(page,d);await d.getByRole('button',{name:confirmCommandName}).click();await expect(d).toHaveCount(0);
  await page.reload();
  const model=await document(page,seed.id),f=model.part.features.at(-1);
  expect(f.geometry.surface.boundaries.map((c:any)=>c.continuity)).toEqual(['G2','G0','G0']);
  expect(f.geometry.surface.boundaries[0].support.selection.selection).toMatchObject({expectedType:'FACE',sourceResult:{featureId:seed.sheet}});
  await treeNavigator(page)(f.name,`/feature:${f.id}`);
  await page.locator(`[role=treeitem][data-tree-key$="/feature:${f.id}"]`).getByText(f.name,{exact:true}).dblclick();
  const edit=page.getByRole('dialog',{name:'编辑填充',exact:true});
  await expect(edit).toBeVisible();await ready(page,edit);
  await edit.getByRole('button',{name:/取\s*消/}).click();
  await geometryTab(page);await command(page,'填充');
  const cap=page.getByRole('dialog',{name:'填充',exact:true});
  await expect(cap).toBeVisible();await selectTree(page,seed.perimeter.id,seed.perimeter.name);await ready(page,cap);
  await cap.getByText('过渡建议',{exact:true}).click();
  await expect(cap.getByRole('region',{name:'过渡建议'})).toContainText('沿支撑面曲率连续');await cap.getByRole('button',{name:'应用',exact:true}).click();await ready(page,cap);
  await cap.getByRole('button',{name:/取\s*消/}).click();
  expect((await document(page,seed.id)).document.versionId).toBe(model.document.versionId);
 } finally {await page.evaluate(async id=>(await import('/src/api.ts')).restApi.deleteDocument(id),seed.id)}
});

for(const kind of ['SURFACE_BOUNDARY','SURFACE_BLEND'] as const){
 test(kind+' verifies a transition proposal before applying it',async({page},info)=>{
  await login(page);
  const seed=await page.evaluate(async(kind)=>{
   const {restApi:api}=await import('/src/api.ts');
   let v=await api.createDocument('PART',kind+' flange');
   const id=v.document.id;
   const create=async(name:string,geometry:Record<string,unknown>)=>{
    v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{type:'GEOMETRY',name,geometry}});
    return v.part!.features.at(-1)!;
   };
   const line=(name:string,a:number[],b:number[])=>create(name,{kind:'LINE',curve:{points:[{id:'a',position:a},{id:'b',position:b}]}});
   const flangeRim=async(name:string,y:number,z:number)=>{
    const base=await line(name+' generator',[0,y,z],[12,y,z]);
    const sheet=await create(name,{kind:'SURFACE_EXTRUDE',inputs:[{kind:'RESULT',featureId:base.id,resultId:'result'}],parameters:{direction:[0,-1,0],distance:4}});
    const sourceVersionId=v.document.versionId;
    for(let localId=1;localId<=4;localId++){
     const selection=await api.bindTopologySelection(id,{sourceVersionId,geometryKey:sheet.result!.geometryKey,kind:'EDGE',localId});
     if(selection.anchor.outputSlot.startsWith('extrude/start/')){
      const rim=await create(name+' rim',{kind:'EXTRACT',inputs:[{kind:'TOPOLOGY',selection:{selection,sourceFeatureId:sheet.id,sourceVersionId}}]});
      return {id:sheet.id,rim};
     }
    }
    throw Error('Missing flange rim');
   };
   const flange=await flangeRim('Flange',0,0),upper=kind==='SURFACE_BLEND'?await flangeRim('Raised flange',8,3):undefined;
   const edges=upper?[flange.rim,upper.rim]:
    [flange.rim,await line('Right',[12,0,0],[12,8,0]),await line('Upper',[12,8,0],[0,8,0]),await line('Left',[0,8,0],[0,0,0])];
   return {id,flange:flange.id,upper:upper?.id,revision:v.document.versionId,edges:edges.map(f=>({id:f.id,name:f.name!}))};
  },kind);
  try {
   const blend=kind==='SURFACE_BLEND';
   await page.goto('/documents/'+seed.id);await geometryTab(page);
   await command(page,blend?'桥接':'边界',blend?'geometry.surface-blend':'geometry.surface-boundary');
   const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
   await selectTree(page,seed.edges[0].id,seed.edges[0].name);
   // The flange rims follow the oriented face wire. The bridge uses both in that sense.
   if(!blend)await dialog.getByRole('button',{name:'反向',exact:true}).first().click();
   for(const edge of seed.edges.slice(1))await selectTree(page,edge.id,edge.name);
   await ready(page,dialog);
   if(blend){
    await dialog.getByRole('button',{name:'设置第二边界过渡'}).click();
    await dialog.locator('.surface-transition-local').getByText('曲率',{exact:true}).click();
    await ready(page,dialog);
    await dialog.getByRole('button',{name:'收起边界过渡'}).click();
   }
   await dialog.getByRole('button',{name:'过渡建议'}).click();
   const panel=dialog.getByRole('region',{name:'过渡建议'});
   await expect(panel).toContainText('沿唯一支撑面相切');await expect(panel.getByRole('listitem')).toHaveCount(1);
   await panel.getByRole('button',{name:'Flange',exact:true}).click();
   expect((await document(page,seed.id)).document.versionId).toBe(seed.revision);
   await dialog.screenshot({path:info.outputPath('transition-proposal.png')});
   await panel.getByRole('button',{name:'应用'}).click();await ready(page,dialog);
   await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
   await page.reload();const v=await document(page,seed.id),f=v.part.features.at(-1);
   expect(f.geometry.kind).toBe(kind);expect(f.geometry.surface.boundaries[0].continuity).toBe('G1');
   expect(f.geometry.surface.boundaries[0].support.selection.selection.sourceResult.featureId).toBe(seed.flange);
   if(blend){
    expect(f.geometry.surface.boundaries[1].continuity).toBe('G2');
    expect(f.geometry.surface.boundaries[1].support.selection.selection.sourceResult.featureId).toBe(seed.upper);
   }
   expect(v.artifacts[f.result.geometryKey].topology).toMatchObject({faces:1,edges:4});
  }finally{await page.evaluate(async id=>(await import('/src/api.ts')).restApi.deleteDocument(id),seed.id)}
 });
}

test('Fill locates a measured deviation and accepts a corrected five-edge loop at automatic tolerance',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  const {document:{id}}=await api.createDocument('PART','Nonplanar fill');
  const edges=[];
  for(const [name,positions] of [
   ['Lower rail',[[0,0,0],[8,0,0]]],['Upper rail',[[0,.6,0],[8,.6,0]]],
   ['End',[[0,.6,0],[-.2,-.03,.04]]],['Bend',[[0,0,0],[-.1,0,.03],[-.2,-.03,.04]]],
   ['Bowed end',[[8,0,0],[8,.3,.08],[8,.6,0]]],['Straight end',[[8,0,0],[8,.6,0]]],
  ] as const){
   const spline=positions.length===3;
   const curve={points:positions.map((position,i)=>({id:`p${i}`,position})),
    ...(spline?{degree:2,knots:[0,1],multiplicities:[3,3],weights:[1,1,1]}:{})};
   const v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{
    id:'',name,type:'GEOMETRY',geometry:{kind:spline?'SPLINE':'LINE',curve},
   }});
   edges.push({id:v.part!.features.at(-1)!.id,name});
  }
  return {id,edges};
 });
 await page.goto(`/documents/${seed.id}`);await observeViewport(page);await geometryTab(page);
 await command(page,'填充');
 const dialog=page.getByRole('dialog',{name:'填充',exact:true});
 for(const edge of seed.edges.slice(0,5)) await selectTree(page,edge.id,edge.name);
 const markers=()=>page.evaluate(()=>(window as any).__cameraEngine.curveMarkers?.children.map((p:any)=>p.name)??[]);
 await expect.poll(markers).toEqual(['curve-closed','curve-warning']);
 await expect(page.getByText(/最佳候选面的误差为/).first()).toBeVisible();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await page.screenshot({path:info.outputPath('fill-deviation.png')});
 const expand=dialog.getByRole('button',{name:'展开边界',exact:true});
 if(await expand.isVisible()) await expand.click();
 await dialog.getByRole('button',{name:'移除边界 5',exact:true}).click();
 await expect.poll(markers).toEqual(['curve-endpoint']);
 const pick=dialog.getByRole('button',{name:'选择边界',exact:true});
 if(await pick.getAttribute('aria-pressed')!=='true')await pick.click();
 await selectTree(page,seed.edges[5].id,seed.edges[5].name);
 await ready(page,dialog);await expect.poll(markers).toEqual(['curve-closed']);
 await page.screenshot({path:info.outputPath('fill-corrected.png')});
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const v=await document(page,seed.id),f=v.part.features.at(-1);
 expect(f.geometry.toleranceMode).toBeUndefined();expect(f.geometry.surface.tolerance).toBeUndefined();
 expect(v.artifacts[f.result.geometryKey].topology).toMatchObject({faces:1,edges:5,vertices:5});
 await expect.poll(markers).toEqual([]);
});

test('A measured free boundary opens Fill with bound edges and exact preview',async({page})=>{
 await login(page);
 const sheet=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Repair from inspected boundary');
  const id=v.document.id;
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Bottom edge',geometry:{kind:'LINE',curve:{points:[{id:'a',position:[0,0,0]},{id:'b',position:[10,0,0]}]}}}});
  const line=v.part!.features.at(-1)!;
  v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{id:'',type:'GEOMETRY',name:'Trimmed sheet',geometry:{kind:'SURFACE_EXTRUDE',inputs:[{kind:'RESULT',featureId:line.id,resultId:line.result!.id}],parameters:{direction:[0,1,0],distance:5}}}});
  return {id,feature:v.part!.features.at(-1)!};
 });
 await page.goto(`/documents/${sheet.id}`);await geometryTab(page);await command(page,'曲率分析');
 const quality=page.getByRole('dialog',{name:'曲率分析',exact:true});
 await selectTree(page,sheet.feature.id,sheet.feature.name!);await quality.getByText('自由边',{exact:true}).click();
 await expect(quality).toContainText('定位边界环 1（4 条边）');await quality.getByRole('button',{name:'填充此环'}).click();
 const fill=page.getByRole('dialog',{name:'填充',exact:true});await ready(page,fill);
 await fill.getByRole('button',{name:confirmCommandName}).click();await expect(fill).toHaveCount(0);
 const v=await document(page,sheet.id);const f=v.part.features.at(-1);
 expect(f.geometry.kind).toBe('SURFACE_FILL');expect(f.geometry.inputs).toHaveLength(4);
 for(const input of f.geometry.inputs)expect(input.selection.sourceFeatureId).toBe(sheet.feature.id);
});

test('Move planar face picks the owning Body and previews committed numeric input',async({page})=>{
 let previews=0;
 page.on('websocket', ws=>ws.on('framesent',({payload})=>{if(String(payload).includes('workspace.preview.request.v1'))previews++}));
 await login(page);
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');
  let view=await api.createDocument('PART','Planar edit');const id=view.document.id;
  view=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketchId=view.part!.features.at(-1)!.id;
  await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-8},second:{x:10,y:8}}]});
  await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId,operation:'ADD',length:8});
  return id;
 });
 await page.goto('/documents/'+seed);await observeViewport(page);await geometryTab(page);
 await command(page,'移动平面');
 const dialog=page.getByRole('dialog',{name:'移动平面',exact:true});
 await expect(dialog).toBeVisible();
 const point=await worldScreen(page,[0,0,8]);
 await expect.poll(()=>page.evaluate(({x,y})=>{const engine=(window as any).__cameraEngine,rect=engine.renderer.domElement.getBoundingClientRect(),hit=engine.hitTest(x-rect.x,y-rect.y);return {kind:hit?.kind,body:hit?.bodyId,stage:hit?.displayStageFeatureId,result:hit?.result}},point)).toMatchObject({kind:'face',body:expect.any(String)});
 await page.mouse.click(point.x,point.y);await ready(page,dialog);
 const distance=dialog.getByRole('combobox',{name:/移动距离/});
 const initial=previews;await distance.fill('0');await distance.fill('0.0');await distance.fill('0.01');
 await expect(distance).toBeFocused();expect(previews).toBe(initial);
 await distance.blur();await expect.poll(()=>previews).toBeGreaterThan(initial);await ready(page,dialog);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const updated=await document(page,seed);
 expect(updated.part.features.at(-1)).toMatchObject({type:'MOVE_PLANAR_FACE',bodyId:updated.part.activeBodyId,geometry:{parameters:{distance:.01}}});
 await page.request.delete('/api/documents/'+seed);
});

test('helical shaft path and variable section solid use exact workbench previews', async ({page}) => {
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore Vite module in the running workbench
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Reducer and helical path');
  const id=v.document.id;
  const circle=async(z:number,r:number)=>{
   v=await api.command(id,{type:'CREATE_GEOMETRY_FEATURE',feature:{type:'GEOMETRY',geometry:{kind:'CIRCLE',curve:{points:[{id:'center',position:[0,0,z]}],radius:r,normal:[0,0,1],xDirection:[1,0,0]}}}});
   return v.part!.features.at(-1)!;
  };
  const a=await circle(0,5),b=await circle(30,10),innerA=await circle(0,2),innerB=await circle(30,4);
  return {id,a,b,innerA,innerB};
 });
 await page.goto(`/documents/${seed.id}`);await expect(page.locator('canvas')).toBeVisible();
 await command(page,'螺旋线','geometry.helix');
 const spiral=page.getByRole('dialog',{name:'螺旋线',exact:true});
 await expect(spiral.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await selectTree(page,seed.a.id,seed.a.name!);
 await ready(page,spiral);await spiral.getByRole('button',{name:confirmCommandName}).click();await expect(spiral).toHaveCount(0);
 const helix=(await document(page,seed.id)).part.features.at(-1);
 expect(helix.geometry.kind).toBe('HELIX');expect(helix.geometry.inputs[0].featureId).toBe(seed.a.id);
 await command(page,'多截面实体','geometry.section-solid');
 const dialog=page.getByRole('dialog',{name:'多截面实体',exact:true});
 await selectTree(page,seed.a.id,seed.a.name!);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await selectTree(page,seed.b.id,seed.b.name!);await ready(page,dialog);
 const sections=dialog.getByRole('listbox',{name:'截面设置'});
 await sections.getByRole('option').first().click();
 await dialog.getByRole('button',{name:'选择内轮廓',exact:true}).click();await selectTree(page,seed.innerA.id,seed.innerA.name!);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await expect(sections.getByRole('option').nth(1)).toHaveAttribute('aria-selected','true');
 await expect(dialog.getByRole('button',{name:'选择内轮廓',exact:true})).toHaveAttribute('aria-pressed','true');
 await selectTree(page,seed.innerB.id,seed.innerB.name!);
 await ready(page,dialog);
 const head=(await document(page,seed.id)).document.versionId;
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const model=await document(page,seed.id),feature=model.part.features.at(-1);
 expect(model.document.versionId).not.toBe(head);
 expect(feature.type).toBe('SECTION_SOLID');
 const body=model.part.bodies.find((b:any)=>b.id===feature.bodyId);
 expect(await measuredArtifactVolume(page,model.artifacts[body.geometryKey])).toBeCloseTo(1470*Math.PI,3);
});

test('profile template exports a pad and places an editable copy in another Part',async({page},info)=>{
 await login(page);
 const seed=await page.evaluate(async()=>{
  // @ts-ignore Vite module in the running workbench
  const {restApi:api}=await import('/src/api.ts');
  let v=await api.createDocument('PART','Spacer source');const id=v.document.id;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});
  const sketchId=v.part!.features.at(-1)!.id;
  v=await api.command(id,{type:'EDIT_SKETCH',sketchId,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:8,y:5}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',sketchId,operation:'ADD',length:4});
  const target=await api.createDocument('PART','Spacer fixture');
  return {id,sourceName:v.part!.features.at(-1)!.name!,target:target.document.id};
 });
 const open=async(id:string)=>{
   await page.goto('/documents/'+id);await expect(page.locator('canvas')).toBeVisible();
   await command(page,'特征模板','part.feature-template');
   return page.getByRole('dialog',{name:'特征模板',exact:true});
 };
 let dialog=await open(seed.id);
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeDisabled();
 await treeNavigator(page)(seed.sourceName);
 await page.getByRole('treeitem').filter({hasText:seed.sourceName}).first().click();
 const downloading=page.waitForEvent('download');
 await dialog.getByRole('button',{name:'导出模板'}).click();
 const path=info.outputPath('spacer.occcad-feature.json');
 await (await downloading).saveAs(path);
 dialog=await open(seed.target);
 const head=(await document(page,seed.target)).document.versionId;
 await dialog.locator('input[type=file]').setInputFiles(path);
 await dialog.getByRole('spinbutton',{name:'平移 U'}).fill('12');
 await dialog.getByRole('spinbutton',{name:'拉伸长度'}).fill('6');
 await dialog.getByRole('spinbutton',{name:'拉伸长度'}).blur();
 await ready(page,dialog);
 expect((await document(page,seed.target)).document.versionId).toBe(head);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const placed=await document(page,seed.target),[sketch,pad]=placed.part.features.slice(-2);
 expect(pad.profile).toBe(sketch.id);expect(pad.length).toBe(6);
 const body=placed.part.bodies.find((b:any)=>b.id===pad.bodyId);
 expect(await measuredArtifactVolume(page,placed.artifacts[body.geometryKey])).toBeCloseTo(240,4);
});

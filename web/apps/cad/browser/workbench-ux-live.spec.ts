import {writeFile} from 'node:fs/promises';
import {searchTool as tool} from './command-helpers';
import {confirmCommandName,quantityLabel} from "./command-labels";
import {expect,test,type Page} from '@playwright/test';
import {treeNavigator} from './tree-helpers';
import {observeViewport,worldScreen} from './camera-helpers';

async function current(page:Page,id:string){return (await page.request.get(`/api/documents/${id}`)).json()}

test('simplified workbench tree, shared quantity input and context replacement',async({page},info)=>{
 test.setTimeout(240_000);page.setDefaultTimeout(20_000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const login=await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}});expect(login.ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  // @ts-ignore real Vite application module
  const {restApi:api}=await import('/src/api.ts');const tag=Date.now();
  const cube=async(name:string,length:number)=>{let v=await api.createDocument('PART',name+' '+tag);v=await api.command(v.document.id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;v=await api.command(v.document.id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:10,y:10}}]});v=await api.command(v.document.id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length});return v};
  const part=await cube('UX original',10),replacement=await cube('UX chosen replacement',20);
  let root=await api.createDocument('PRODUCT','UX assembly '+tag);const id=root.document.id;
  for(let i=0;i<2;i++)root=await api.command(id,{type:'INSERT_INSTANCE',referencedDocumentId:part.document.id});
  const ids=root.product!.instances.map(i=>i.id);
  root=await api.command(id,{type:'MOVE_INSTANCE',instanceId:ids[1],translation:[40,0,0],rotation:[0,0,0,1]});
  root=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'DISTANCE',firstAssemblyRef:{instanceId:ids[0],kind:'PLANE',geometryId:'datum-xy'},secondAssemblyRef:{instanceId:ids[1],kind:'PLANE',geometryId:'datum-xy'},distanceRelation:'SELECTED_PLANE_NORMAL_V1',value:10});
  const constraint=root.product!.constraints![0];
  root=await api.command(id,{type:'CREATE_PARAMETER',name:'Allowance',value:3,unit:'mm'});
  const supports=ids.map(instanceId=>({kind:'BODY' as const,bodyId:part.part!.bodies.find(b=>b.geometryKey)!.id,mode:'GEOMETRY' as const,instancePath:{rootDocumentId:id,canonical:instanceId,display:instanceId,segments:[{ownerDocumentId:id,ownerVersionId:root.document.versionId,instanceId,instanceName:root.product!.instances.find(i=>i.id===instanceId)!.name,referencedDocumentId:part.document.id,resolvedVersionId:part.document.versionId}]}}));
  root=await api.command(id,{type:'SAVE_MEASUREMENT',versionId:root.document.versionId,measurement:{id:'',name:'UX clearance',kind:'BETWEEN',supports,visible:true,showComponents:false}});
  return {id,pid:part.document.id,bodyId:part.part!.bodies.find(b=>b.geometryKey)!.id,first:ids[0],second:ids[1],firstName:root.product!.instances[0].name,measurement:root.product!.measurements![0].id,constraint:constraint.id,constraintName:constraint.name,replacement:replacement.document.id,replacementName:replacement.document.name};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 await expect(page.getByRole('textbox',{name:/筛选模型结构/})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'产品版本',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'替换组件',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'机构分析',exact:true})).toHaveCount(0);
 const view=await current(page,seed.id),rootChildren=view.structureTree.children;
 expect(rootChildren.at(-1).kind).toBe('PARAMETER_SET');expect(rootChildren.at(-1).name).toBe('参数');expect(rootChildren.findIndex((n:any)=>n.kind==='APPLICATIONS')).toBeLessThan(rootChildren.length-1);
 await expect(page.locator('.measurement-retained')).toHaveCount(1);
 await treeNavigator(page)('测量');const group=page.locator('[role=treeitem][data-tree-key$="/measurements"]');
 await group.click({button:'right'});await page.getByRole('menuitem',{name:'隐藏',exact:true}).click();await expect(page.locator('.measurement-retained')).toHaveCount(0);
 await group.click({button:'right'});await page.getByRole('menuitem',{name:'显示',exact:true}).click();await expect(page.locator('.measurement-retained')).toHaveCount(1);
 const first=page.locator(`[role=treeitem][data-tree-key$="/instance:${seed.first}"]`);
 await first.click({button:'right'});await page.getByRole('menuitem',{name:'属性…',exact:true}).click();const properties=page.getByRole('dialog',{name:/^属性 ·/});await properties.getByRole('tab',{name:'信息',exact:true}).click();await expect(properties.getByRole('button',{name:'加载最新属性（保留修改）',exact:true})).toBeVisible();await properties.getByRole('button',{name:'关闭',exact:true}).click();
 if(await first.getAttribute('aria-expanded')==='true')await first.locator('.specification-tree-junction.branch').click();
 await tool(page,'参数与公式');const parameters=page.getByRole('dialog',{name:'参数与公式',exact:true});await parameters.getByRole('combobox',{name:'参数所属文档',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText(seed.firstName,{exact:false}).first().click();await expect(first).toHaveAttribute('aria-expanded','true');await parameters.getByRole('button',{name:'关闭',exact:true}).click();
 await page.locator(`[role=treeitem][data-tree-key="document:${seed.id}"]`).dblclick();
 await treeNavigator(page)(seed.constraintName);await page.locator(`[role=treeitem][data-tree-key$="/constraint:${seed.constraint}"]`).dblclick();const constraint=page.getByRole('dialog',{name:'约束定义',exact:true});
 await expect(constraint.getByRole('textbox',{name:'数值或公式',exact:true})).toHaveCount(1);await expect(constraint.getByRole('textbox',{name:'数值或公式',exact:true})).toHaveValue('10');await expect(constraint.getByRole('textbox',{name:'长度表达式（空白使用数值）'})).toHaveCount(0);
 await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 await observeViewport(page);
 await page.evaluate(()=>{const e=(window as any).__cameraEngine;(window as any).__acceptedQuantityPoses=[...e.instanceGroups].map(([id,g]:any)=>[id,g.position.toArray(),g.quaternion.toArray()]);});
 await page.evaluate(async()=>{const {restApi:api}=await import('/src/api.ts');const original=api.previewCommand;(window as any).__quantityPreviews=[];api.previewCommand=(...args)=>{(window as any).__quantityPreviews.push(args[1]);return original(...args)}});
 await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).fill('');await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).pressSequentially('120',{delay:180});await page.waitForTimeout(250);expect(await page.evaluate(()=>(window as any).__quantityPreviews.length)).toBe(0);await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeDisabled();await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).blur();await expect.poll(()=>page.evaluate(()=>(window as any).__quantityPreviews.length)).toBe(1);await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 await page.evaluate(()=>{const e=(window as any).__cameraEngine,original=e.transforms.applyBatch;(window as any).__quantityTransitions=[];e.transforms.applyBatch=function(targets:any[],mode:string){(window as any).__quantityTransitions.push(mode);return original.call(this,targets,mode)}});
 await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).fill('80');const canvas=await page.locator('canvas').boundingBox();await page.mouse.click(canvas!.x+canvas!.width-25,canvas!.y+canvas!.height-25);await expect.poll(()=>page.evaluate(()=>(window as any).__quantityPreviews.length)).toBe(2);await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeEnabled();expect(await page.evaluate(()=>(window as any).__quantityTransitions)).toEqual(['settle']);
 await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).fill('12');await constraint.getByRole('button',{name:/取\s*消/}).click();await expect(constraint).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>{const e=(window as any).__cameraEngine;return (window as any).__acceptedQuantityPoses.every(([id,p,q]:any)=>{const g=e.instanceGroups.get(id);return g&&g.position.toArray().every((v:number,i:number)=>Math.abs(v-p[i])<1e-6)&&Math.abs(g.quaternion.toArray().reduce((n:number,v:number,i:number)=>n+v*q[i],0))>1-1e-8})})).toBe(true);await page.locator(`[role=treeitem][data-tree-key$="/constraint:${seed.constraint}"]`).dblclick();await expect(constraint.getByRole('textbox',{name:'数值或公式',exact:true})).toHaveValue('10');await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 await expect(constraint.getByText('参数选项',{exact:true})).toHaveCount(0);await expect(constraint.getByText('求解详情',{exact:true})).toHaveCount(0);await expect(constraint.getByRole('textbox',{name:/参数名称/})).toHaveCount(0);
 await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).fill('10 mm + 5 mm');await constraint.getByRole('textbox',{name:'数值或公式',exact:true}).blur();await constraint.getByRole('combobox',{name:/^模式\s*:/}).click();await page.locator('.ant-select-dropdown:visible').getByText('参考测量',{exact:true}).click();await expect(constraint.getByRole('button',{name:confirmCommandName})).toBeEnabled();await page.screenshot({path:info.outputPath('compact-constraint.png')});await constraint.getByRole('button',{name:confirmCommandName}).click();await expect(constraint).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).product.constraints.find((c:any)=>c.id===seed.constraint).quantityParameter.source.expression.sourceText).toBe('(10 mm + 5 mm)');
 expect((await current(page,seed.id)).product.constraints.find((c:any)=>c.id===seed.constraint).measuredValue).toBeDefined();
 await first.click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:'替换组件',exact:true}).click();const replacement=page.getByRole('dialog',{name:/^替换组件 ·/});await expect(replacement.getByRole('combobox',{name:'新组件'})).toHaveCount(0);await replacement.getByRole('button',{name:'全部文档',exact:true}).click();await replacement.getByRole('textbox',{name:'检索插入文档',exact:true}).fill(seed.replacementName);await replacement.getByRole('button',{name:'选择 '+seed.replacementName,exact:true}).click();await replacement.getByRole('button',{name:/^替\s*换$/}).click();await expect(replacement).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).product.instances.find((i:any)=>i.id===seed.first).documentId).toBe(seed.replacement);
 const replaced=await current(page,seed.id);expect(replaced.product.constraints.find((c:any)=>c.id===seed.constraint).evaluationStatus).toBe('BROKEN');expect(replaced.product.constraints.find((c:any)=>c.id===seed.constraint).measuredValue).toBeUndefined();expect(replaced.product.instances.find((i:any)=>i.id===seed.second).documentId).toBe(seed.pid);
 await treeNavigator(page)(seed.constraintName);await expect(page.locator(`[role=treeitem][data-tree-key$="/constraint:${seed.constraint}"] .tree-status-badge`)).toBeVisible();await page.screenshot({path:info.outputPath('replacement-broken-relations.png')});
 await tool(page,'约束分析');const analysis=page.getByRole('dialog',{name:/约束分析 ·/});await analysis.getByRole('tab',{name:'全部约束',exact:true}).click();const row=analysis.locator('tbody tr').filter({hasText:seed.constraintName});await expect(row.getByRole('button',{name:/编\s*辑/})).toBeVisible();await expect(row.getByRole('button',{name:/停\s*用/})).toBeVisible();await expect(analysis.getByRole('button',{name:'更多操作'})).toHaveCount(0);await row.getByRole('button',{name:/编\s*辑/}).click();await expect(analysis).toHaveCount(0);await expect(constraint).toBeVisible();await constraint.getByRole('button',{name:/取\s*消/}).click();
 await tool(page,'约束分析');await analysis.getByRole('tab',{name:'自由度',exact:true}).click();await expect(analysis).not.toContainText('显示当前构型的运动可能性');const calculated=page.waitForResponse(r=>r.url().includes('/assembly-engineering-evidence/refresh')&&r.request().method()==='POST');await analysis.getByRole('button',{name:'刷新剩余运动',exact:true}).click();expect((await calculated).ok()).toBeTruthy();await expect(analysis).not.toContainText('分析完成');await page.screenshot({path:info.outputPath('compact-assembly-analysis.png')});await analysis.getByRole('button',{name:'关闭',exact:true}).click();expect(errors).toEqual([]);
});

test('replacement context bindings remain readable after source or receiver changes',async({page})=>{
 const login=await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}});expect(login.ok()).toBeTruthy();await page.goto('/');
 const outcomes=await page.evaluate(async()=>{
  // @ts-ignore real Vite application module
  const {restApi:api}=await import('/src/api.ts');const outcomes=[];
  for(const role of ['source','receiver']){
   let source=await api.createDocument('PART','Binding source '+role),receiver=await api.createDocument('PART','Binding receiver '+role);const replacement=await api.createDocument('PART','Explicit replacement '+role);
   source=await api.command(source.document.id,{type:'CREATE_PARAMETER',name:'SourceValue',value:10,unit:'mm'});
   source=await api.command(source.document.id,{type:'CREATE_PUBLICATION',name:'Source value',publicationType:'PARAMETER',targetKind:'PARAMETER',targetId:source.part!.parameters![0].parameterId});
   receiver=await api.command(receiver.document.id,{type:'CREATE_PARAMETER',name:'ReceiverValue',value:3,unit:'mm'});
   let root=await api.createDocument('PRODUCT','Broken input '+role);const id=root.document.id;
   for(const child of [source,receiver])root=await api.command(id,{type:'INSERT_INSTANCE',referencedDocumentId:child.document.id});
   const path=(index:number)=>{const i=root.product!.instances[index];return {rootDocumentId:id,canonical:i.id,display:i.name,segments:[{ownerDocumentId:id,ownerVersionId:root.document.versionId,instanceId:i.id,instanceName:i.name,referencedDocumentId:i.documentId,resolvedVersionId:i.versionId}]}};
   root=await api.command(id,{type:'CREATE_PRODUCT_CONTEXT_BINDING',expectedRootRevisionId:root.document.versionId,owningInstancePath:path(1),sourceInstancePath:path(0),publicationId:source.part!.publications![0].id,publicationType:'PARAMETER',targetKind:'PARAMETER',targetId:receiver.part!.parameters![0].parameterId,referenceMode:'FOLLOW_WORKSPACE_WITH_ACCEPT'});
   const binding=root.product!.contextBindings![0],before=JSON.stringify([binding.sourceInstancePath,binding.owningInstancePath,binding.accepted.sourceRevisionId]);
   root=await api.command(id,{type:'REPLACE_INSTANCE',versionId:root.document.versionId,instanceId:root.product!.instances[role==='source'?0:1].id,referencedDocumentId:replacement.document.id,replacementVersionId:replacement.document.versionId});
   const reopened=await api.getDocument(id),after=reopened.product!.contextBindings![0],plan=await api.getProductUpdatePlan(id);
   root=await api.command(id,{type:'UNDO'});const restored=root.product!.contextBindings![0];
   root=await api.command(id,{type:'REDO'});
   outcomes.push({role,status:after.accepted.status,canAccept:plan.canAccept,currency:plan.entries.find(e=>e.bindingId===binding.id)?.currency,keptIdentity:before===JSON.stringify([after.sourceInstancePath,after.owningInstancePath,after.accepted.sourceRevisionId]),restored:restored.accepted.status,redone:root.product!.contextBindings![0].accepted.status});
  }
  return outcomes;
 });
 expect(outcomes).toEqual(['source','receiver'].map(role=>({role,status:'BROKEN',canAccept:false,currency:'UPDATE_BLOCKED',keptIdentity:true,restored:'CONNECTED',redone:'BROKEN'})));
});

test('reference face picking, compact expression coordinates and stable publication editing',async({page},info)=>{
 test.setTimeout(240_000);page.setDefaultTimeout(20_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const login=await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}});expect(login.ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let p=await api.createDocument('PART','Publication reference UX '+Date.now());const id=p.document.id;
  p=await api.command(id,{type:'CREATE_PARAMETER',name:'height',value:10,unit:'mm'});p=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=p.part!.features[0].id;
  p=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:10,y:10}}]});p=await api.command(id,{type:'CREATE_SOLID_FEATURE',generator:'LINEAR_EXTRUDE',operation:'ADD',sketchId:sketch,length:10});
  return {id,body:p.part!.bodies.find(b=>b.geometryKey)!.id};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 await tool(page,'参考点');const point=page.getByRole('dialog',{name:'创建参考点',exact:true});await expect(point.getByRole('combobox',{name:'插入参数引用'})).toHaveCount(0);
 const coordinates=point.locator('.command-vector').filter({hasText:'坐标'});await expect(coordinates.locator('input')).toHaveCount(3);const boxes=await coordinates.locator('input').evaluateAll(fields=>fields.map(f=>{const r=f.getBoundingClientRect();return {top:r.top,width:r.width}}));expect(new Set(boxes.map(b=>Math.round(b.top))).size).toBe(1);
 await coordinates.locator('input').nth(0).fill('height / 2');await coordinates.locator('input').nth(1).fill('2 mm + 3 mm');await coordinates.locator('input').nth(2).fill('4');await coordinates.locator('input').nth(2).blur();await expect(point.getByRole('button',{name:confirmCommandName})).toBeEnabled();await page.screenshot({path:info.outputPath('compact-reference-point.png')});await point.getByRole('button',{name:confirmCommandName}).click();await expect(point).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).part.datumPoints.at(-1).position).toEqual([5,5,4]);
 const {worldScreen}=await import('./camera-helpers');
 await tool(page,'参考面');const plane=page.getByRole('dialog',{name:'创建参考面',exact:true});await plane.getByRole('button',{name:'选择平面 1',exact:true}).click();
 const hit=await worldScreen(page,[5,5,10]);const box=await plane.boundingBox();if(box&&hit.x>box.x&&hit.x<box.x+box.width&&hit.y>box.y&&hit.y<box.y+box.height){const header=await plane.locator('.cad-command-dialog-header').boundingBox();await page.mouse.move(header!.x+80,header!.y+10);await page.mouse.down();await page.mouse.move(1000,220,{steps:5});await page.mouse.up();}
 await page.mouse.click(hit.x,hit.y);await expect(plane.getByRole('button',{name:'选择平面 1',exact:true})).toHaveAttribute('aria-pressed','false');
 await plane.locator('input[data-quantity-input]').fill('height / 2');await plane.locator('input[data-quantity-input]').blur();await expect(plane.getByRole('button',{name:confirmCommandName})).toBeEnabled();await page.screenshot({path:info.outputPath('extruded-face-reference.png')});await plane.getByRole('button',{name:confirmCommandName}).click();await expect(plane).toHaveCount(0);
 const p=await current(page,seed.id),reference=p.part.datumPlanes.at(-1);expect(reference.construction.inputs[0].kind).toBe('TOPOLOGY');expect(reference.origin[2]).toBe(15);
 await tool(page,'发布接口');const publications=page.getByRole('dialog',{name:'发布接口',exact:true});await treeNavigator(page)('XZ Plane');await page.locator('[role=treeitem][data-tree-key$="plane:datum-xz"]').click();await expect(publications.getByRole('textbox',{name:'名称',exact:true})).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).part.publications?.length).toBe(1);const published=(await current(page,seed.id)).part.publications[0];
 await publications.locator('tbody tr').filter({hasText:published.name}).getByRole('button',{name:/编\s*辑/}).click();await publications.getByRole('textbox',{name:'名称',exact:true}).fill('Installation plane');await publications.getByRole('button',{name:'选择发布元素',exact:true}).click();await treeNavigator(page)('XY Plane');await page.locator('[role=treeitem][data-tree-key$="plane:datum-xy"]').click();await publications.getByRole('button',{name:'应用修改',exact:true}).click();
 await expect.poll(async()=>(await current(page,seed.id)).part.publications[0].name).toBe('Installation plane');let edited=(await current(page,seed.id)).part.publications[0];expect(edited.id).toBe(published.id);expect(edited.target.datumId).toBe('datum-xy');
 await publications.getByRole('button',{name:'关闭',exact:true}).click();await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications[0].name).toBe(published.name);expect((await current(page,seed.id)).part.publications[0].target.datumId).toBe('datum-xz');await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications[0].name).toBe('Installation plane');
 await tool(page,'发布接口');await expect(publications).toBeVisible();await publications.locator('tbody tr').filter({hasText:'Installation plane'}).getByRole('button',{name:/编\s*辑/}).click();await publications.getByRole('button',{name:'选择发布元素',exact:true}).click();await treeNavigator(page)('YZ Plane');await page.locator('[role=treeitem][data-tree-key$="plane:datum-yz"]').click();const head=(await current(page,seed.id)).document.versionId;await publications.getByRole('button',{name:'关闭',exact:true}).click();expect((await current(page,seed.id)).document.versionId).toBe(head);
 const free=await page.evaluate(async s=>{const {restApi:api}=await import('/src/api.ts');const v=await api.command(s.id,{type:'CREATE_DATUM_PLANE',name:'Free reference plane',origin:[0,0,-10],normal:[0,0,1],uDirection:[1,0,0],datumDefinition:{source:{kind:'PLANE',entityId:'datum-xy'},angle:0,distance:-10}});return v.part!.datumPlanes.at(-1)!.id},seed);
 await treeNavigator(page)('Free reference plane');await page.locator(`[role=treeitem][data-tree-key$="plane:${free}"]`).dblclick();const freeEditor=page.getByRole('dialog',{name:'编辑基准面',exact:true});await expect(freeEditor).toBeVisible();await freeEditor.getByText('自由坐标',{exact:true}).click();const origin=freeEditor.locator('.command-vector').filter({hasText:'原点'});await origin.locator('input').nth(0).fill('height / 2');await origin.locator('input').nth(0).blur();await expect(freeEditor.getByRole('button',{name:confirmCommandName})).toBeEnabled();await freeEditor.getByRole('button',{name:confirmCommandName}).click();await expect(freeEditor).toHaveCount(0);await expect.poll(async()=>(await current(page,seed.id)).part.datumPlanes.find((p:any)=>p.id===free).origin).toEqual([5,0,-10]);await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.datumPlanes.find((p:any)=>p.id===free).origin).toEqual([0,0,-10]);
 expect(errors).toEqual([]);
});

test('Product publication browsing repairs a replaced component without changing public identity',async({page},info)=>{
 test.setTimeout(180_000);page.setDefaultTimeout(20_000);
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');const parts=[];for(const name of ['Original port','Replacement port']){let p=await api.createDocument('PART',name);p=await api.command(p.document.id,{type:'CREATE_PUBLICATION',name:parts.length?'Alternate plane':'Mounting plane',publicationType:'PLANE',targetKind:'PLANE',targetId:'datum-xy'});parts.push(p)}
  let v=await api.createDocument('PRODUCT','Public interface browsing '+Date.now());const id=v.document.id;
  for(const p of parts)v=await api.command(id,{type:'INSERT_INSTANCE',referencedDocumentId:p.document.id});v=await api.command(id,{type:'CREATE_PARAMETER',name:'span',value:20,unit:'mm'});
  return {id,parts:parts.map(p=>({id:p.document.id,version:p.document.versionId,port:p.part!.publications![0].id})),instances:v.product!.instances};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await tool(page,'发布接口');const panel=page.getByRole('dialog',{name:'发布接口',exact:true});
 const choose=async(index:number,alias=index===0?'Mounting plane':'Alternate plane')=>{await panel.getByRole('combobox',{name:'组件发布',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText(seed.instances[index].name+' : '+alias,{exact:true}).click();};
 await choose(0);await expect.poll(async()=>(await current(page,seed.id)).product.publications?.length).toBe(1);const initial=(await current(page,seed.id)).product.publications[0],stable=initial.id;
 await panel.getByRole('combobox',{name:'发布参数',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('span',{exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications.length).toBe(2);
 await panel.locator('tbody tr').filter({hasText:initial.name}).getByRole('button',{name:/编\s*辑/}).click();await choose(1);await panel.getByRole('textbox',{name:'名称',exact:true}).fill('Assembly mounting');await panel.getByRole('button',{name:'应用修改',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable).target.publicationId).toBe(seed.parts[1].port);
 await panel.getByRole('button',{name:'关闭',exact:true}).click();await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable).target.publicationId).toBe(seed.parts[0].port);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable).target.publicationId).toBe(seed.parts[1].port);
 await page.evaluate(async s=>{const {restApi:api}=await import('/src/api.ts');const v=await api.getDocument(s.id);await api.command(s.id,{type:'REPLACE_INSTANCE',versionId:v.document.versionId,instanceId:s.instances[1].id,referencedDocumentId:s.parts[0].id,replacementVersionId:s.parts[0].version})},seed);
 await expect.poll(async()=>(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable).resolution.status).toBe('BROKEN_PUBLICATION');
 await tool(page,'发布接口');await panel.locator('tbody tr').filter({hasText:'Assembly mounting'}).getByRole('button',{name:/编\s*辑/}).click();await choose(1,'Mounting plane');await panel.getByRole('button',{name:'应用修改',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable).resolution.status).toBe('CONNECTED');const repaired=(await current(page,seed.id)).product.publications.find((p:any)=>p.id===stable);expect(repaired.target.publicationId).toBe(seed.parts[0].port);expect(repaired.target.instancePath.segments[0].instanceId).toBe(seed.instances[1].id);await page.screenshot({path:info.outputPath('repaired-product-publication.png')});
});

test('publication picks append immediately, removal keeps geometry and parameter editors stay compact',async({page},info)=>{
 test.setTimeout(120_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let v=await api.createDocument('PART','Pick publications '+Date.now());const id=v.document.id;
  v=await api.command(id,{type:'CREATE_PARAMETER',name:'height',value:10,unit:'mm'});const parameter=v.part!.parameters![0].parameterId;
  v=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=v.part!.features[0].id;v=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:0,y:0},second:{x:10,y:10}}]});
  v=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});return {id,parameter,features:v.part!.features};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await tool(page,'发布接口');const panel=page.getByRole('dialog',{name:'发布接口',exact:true});await expect(panel.getByRole('textbox',{name:'名称',exact:true})).toHaveCount(0);await expect(panel.getByRole('button',{name:/^发\s*布$/})).toHaveCount(0);
 const hit=await worldScreen(page,[5,5,10]);const rect=await panel.boundingBox();if(rect&&hit.x>rect.x&&hit.x<rect.x+rect.width&&hit.y>rect.y&&hit.y<rect.y+rect.height){const header=await panel.locator('.cad-command-dialog-header').boundingBox();await page.mouse.move(header!.x+80,header!.y+10);await page.mouse.down();await page.mouse.move(1050,850,{steps:5});await page.mouse.up();}
 await page.mouse.click(hit.x,hit.y);await expect.poll(async()=>(await current(page,seed.id)).part.publications?.length).toBe(1);const face=(await current(page,seed.id)).part.publications[0];expect(face.type).toBe('SURFACE');expect(face.target.kind).toBe('TOPOLOGY');await expect(panel.getByRole('button',{name:'选择元素',exact:true})).toHaveAttribute('aria-pressed','true');
 await treeNavigator(page)('XZ Plane');await page.locator('[role=treeitem][data-tree-key$="plane:datum-xz"]').click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(2);
 await panel.getByRole('combobox',{name:'发布参数',exact:true}).click();await page.locator('.ant-select-dropdown:visible').getByText('height',{exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(3);await expect(panel.getByRole('textbox',{name:'名称',exact:true})).toHaveCount(0);
 const row=panel.locator('tbody tr').filter({hasText:face.name});await row.getByRole('button',{name:/编\s*辑/}).click();await row.getByRole('button',{name:/移\s*除/}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(2);await expect(panel.getByRole('textbox',{name:'名称',exact:true})).toHaveCount(0);
 await treeNavigator(page)('YZ Plane');await page.locator('[role=treeitem][data-tree-key$="plane:datum-yz"]').click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(3);expect((await current(page,seed.id)).part.features).toEqual(seed.features);await page.screenshot({path:info.outputPath('pick-and-publish-list.png')});await panel.getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(2);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications.length).toBe(3);
 await tool(page,'参数与公式');const parameters=page.getByRole('dialog',{name:'参数与公式',exact:true});await parameters.locator('.parameter-manager-row').filter({hasText:'height'}).getByRole('button',{name:/编\s*辑/}).click();const editor=page.getByRole('dialog',{name:'编辑参数',exact:true});await expect(editor).toBeVisible();const input=editor.locator('input[data-quantity-input]');await input.fill('2 mm + 3 mm');await input.blur();await expect(editor.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect(editor).not.toContainText('计算值：');await expect(editor).not.toContainText('长度增量');await expect(editor).not.toContainText('重命名不影响');await input.fill('2 mm + 3 deg');await input.blur();await expect(page.locator('.cad-operation-notification')).toBeVisible();await expect(editor.getByRole('alert')).toHaveCount(0);await expect(editor.getByRole('button',{name:confirmCommandName})).toBeDisabled();await editor.getByRole('button',{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test('Product publishes private geometry and publication highlights and broken links follow exact elements',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let p=await api.createDocument('PART','Published geometry '+Date.now());const id=p.document.id;
  p=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=p.part!.features[0].id;
  p=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});p=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:20});const base=p.part!.features.at(-1)!;
  let key=p.part!.bodies.find(b=>b.id===base.bodyId)!.geometryKey!,selection;
  for(let i=1;i<=Number(p.artifacts[key].topology.edges);i++){const props=await api.getTopologyProperties(id,key,'EDGE',i,p.document.versionId);if(props.persistentSelection?.anchor.outputSlot.startsWith('VERTICAL_FROM_PROFILE_ENDPOINTS/')&&JSON.stringify(props.properties.centroid)==='[10,10,10]'){selection=props.persistentSelection;break}}
  if(!selection)throw Error('Fillet input unavailable');p=await api.command(id,{type:'CREATE_MODIFY_FEATURE',feature:{type:'FILLET',bodyId:base.bodyId,length:1,selections:[{selection,sourceVersionId:p.document.versionId}]}});const fillet=p.part!.features.at(-1)!;key=p.part!.bodies.find(b=>b.id===base.bodyId)!.geometryKey!;
  let face=0;for(let i=1;i<=Number(p.artifacts[key].topology.faces);i++){const props=await api.getTopologyProperties(id,key,'FACE',i,p.document.versionId);if(props.persistentSelection?.anchor.featureId===fillet.id){face=i;break}}
  if(!face)throw Error('Generated fillet face unavailable');p=await api.command(id,{type:'CREATE_PUBLICATION',name:'Rounded mounting face',publicationType:'SURFACE',targetKind:'FACE',geometryKey:key,topologyId:face});const partPort=p.part!.publications![0];
  let v=await api.createDocument('PRODUCT','Direct geometric publication '+Date.now());for(let i=0;i<2;i++)v=await api.command(v.document.id,{type:'INSERT_INSTANCE',referencedDocumentId:id});v=await api.command(v.document.id,{type:'MOVE_INSTANCE',instanceId:v.product!.instances[1].id,translation:[35,0,0],rotation:[0,0,0,1]});
  return {id,root:v.document.id,instances:v.product!.instances,fillet:fillet.id,filletName:fillet.name,baseName:base.name,partPort:partPort.id,partVersion:p.document.versionId};
 });
 await page.goto('/documents/'+seed.root);await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);await tool(page,'发布接口');const panel=page.getByRole('dialog',{name:'发布接口',exact:true});
 const hit=await worldScreen(page,[0,0,20]);const rect=await panel.boundingBox();if(rect&&hit.x>rect.x&&hit.x<rect.x+rect.width&&hit.y>rect.y&&hit.y<rect.y+rect.height){const h=await panel.locator('.cad-command-dialog-header').boundingBox();await page.mouse.move(h!.x+70,h!.y+10);await page.mouse.down();await page.mouse.move(1050,850,{steps:5});await page.mouse.up();}
 await expect.poll(()=>page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[role=dialog]')===null,hit)).toBeTruthy();
 await page.mouse.click(hit.x,hit.y);await expect.poll(async()=>(await current(page,seed.root)).product.publications?.length).toBe(1);const published=(await current(page,seed.root)).product.publications[0];expect(published.target.element.kind).toBe('TOPOLOGY');expect(published.target.publicationId).toBe('');expect(published.target.instancePath.canonical).toBe(seed.instances[0].id);expect((await current(page,seed.id)).part.publications).toHaveLength(1);
 const row=panel.locator('tbody tr').filter({hasText:published.name});await expect(row).toContainText(seed.baseName);await row.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);expect(await page.evaluate(()=>(window as any).__cameraEngine.preselected.highlightTarget.occurrencePath)).toBe(seed.instances[0].id);await row.click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBeGreaterThan(0);await expect(row).toHaveClass(/ant-table-row-selected/);await panel.getByRole('button',{name:'关闭',exact:true}).click();
 await treeNavigator(page)(published.name,`publication:${published.id}`);const treePort=page.locator(`[role=treeitem][data-tree-key$="publication:${published.id}"]`);await treePort.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);await treePort.click();await expect(treePort).toHaveClass(/selected/);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBeGreaterThan(0);await page.screenshot({path:info.outputPath('product-direct-publication.png')});
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);await tool(page,'发布接口');const partRow=panel.locator('tbody tr').filter({hasText:'Rounded mounting face'});await expect(partRow).toContainText(seed.filletName);await partRow.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);await partRow.click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBeGreaterThan(0);await panel.getByRole('button',{name:'关闭',exact:true}).click();
 await treeNavigator(page)(seed.filletName,`feature:${seed.fillet}`);await page.locator(`[role=treeitem][data-tree-key$="feature:${seed.fillet}"]`).click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:'抑制',exact:true}).click();
 await expect.poll(async()=>(await current(page,seed.id)).part.publications[0].resolution.status).toBe('BROKEN_PUBLICATION');await treeNavigator(page)('Rounded mounting face',`publication:${seed.partPort}`);const brokenNode=page.locator(`[role=treeitem][data-tree-key$="publication:${seed.partPort}"]`);await expect(brokenNode.locator('.tree-status-badge')).toHaveAttribute('aria-label','状态 引用已失效');await brokenNode.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBe(0);
 await brokenNode.click();await tool(page,'发布接口');await expect(partRow).toContainText('链接失效');await partRow.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBe(0);await partRow.click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBe(0);await page.screenshot({path:info.outputPath('broken-fillet-publication.png')});await panel.getByRole('button',{name:'关闭',exact:true}).click();await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).part.publications[0].resolution.status).toBe('CONNECTED');await brokenNode.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);expect(errors).toEqual([]);
});

test('Product face publishing forwards the Part interface and replacement reconnects it',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');const parts=[];
  for(const [index,height] of [10,20].entries()){
   let p=await api.createDocument('PART',(index?'Replacement mount ':'Original mount ')+Date.now());const id=p.document.id;
   p=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=p.part!.features[0].id;
   p=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});p=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:height});
   const key=p.part!.bodies.find(b=>b.geometryKey)!.geometryKey!;let face=0;
   for(let i=1;i<=Number(p.artifacts[key].topology.faces);i++){const props=await api.getTopologyProperties(id,key,'FACE',i,p.document.versionId);if(props.persistentSelection?.anchor.outputSlot.startsWith('END_CAP/')){face=i;break}}
   if(!face)throw Error('Mounting face unavailable');p=await api.command(id,{type:'CREATE_PUBLICATION',name:'Mounting',publicationType:'SURFACE',targetKind:'FACE',geometryKey:key,topologyId:face});parts.push(p);
  }
  let root=await api.createDocument('PRODUCT','Replace published interface '+Date.now());root=await api.command(root.document.id,{type:'INSERT_INSTANCE',referencedDocumentId:parts[0].document.id});
  return {id:root.document.id,instance:root.product!.instances[0],parts:parts.map(p=>({id:p.document.id,name:p.document.name,version:p.document.versionId,port:p.part!.publications![0].id,body:p.part!.bodies.find(b=>b.geometryKey)!.id}))};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);await tool(page,'发布接口');const panel=page.getByRole('dialog',{name:'发布接口',exact:true});
 const hit=await worldScreen(page,[0,0,10]);const rect=await panel.boundingBox();if(rect&&hit.x>rect.x&&hit.x<rect.x+rect.width&&hit.y>rect.y&&hit.y<rect.y+rect.height){const h=await panel.locator('.cad-command-dialog-header').boundingBox();await page.mouse.move(h!.x+70,h!.y+10);await page.mouse.down();await page.mouse.move(1070,850,{steps:5});await page.mouse.up();}
 await page.mouse.click(hit.x,hit.y);await expect.poll(async()=>(await current(page,seed.id)).product.publications?.length).toBe(1);
 const p=(await current(page,seed.id)).product.publications[0];expect(p.target.publicationId).toBe(seed.parts[0].port);expect(p.target.element).toBeUndefined();expect(p.name).toBe('Mounting');
 await expect(panel.locator('tbody tr.ant-table-row')).toContainText(seed.instance.name+' : Mounting');await panel.locator('tbody tr.ant-table-row').hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);
 await panel.getByRole('button',{name:'关闭',exact:true}).click();await treeNavigator(page)(seed.instance.name,`instance:${seed.instance.id}`);const instanceNode=page.locator(`[role=treeitem][data-tree-key$="instance:${seed.instance.id}"]`);
 await instanceNode.click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:'替换组件',exact:true}).click();const replace=page.getByRole('dialog',{name:/^替换组件 ·/});await replace.getByRole('button',{name:'全部文档',exact:true}).click();await replace.getByRole('textbox',{name:'检索插入文档',exact:true}).fill(seed.parts[1].name);await replace.getByRole('button',{name:'选择 '+seed.parts[1].name,exact:true}).click();await replace.getByRole('button',{name:/^替\s*换$/}).click();await expect(replace).toHaveCount(0);
 await expect.poll(async()=>(await current(page,seed.id)).product.publications[0].target.publicationId).toBe(seed.parts[1].port);expect((await current(page,seed.id)).product.publications[0].id).toBe(p.id);expect((await current(page,seed.id)).product.publications[0].resolution.status).toBe('CONNECTED');
 await treeNavigator(page)('Mounting',`publication:${p.id}`);const portNode=page.locator(`[role=treeitem][data-tree-key$="publication:${p.id}"]`);await portNode.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);expect(await page.evaluate(()=>(window as any).__cameraEngine.preselected.highlightTarget.bodyId)).toBe(seed.parts[1].body);await portNode.click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBeGreaterThan(0);
 await tool(page,'发布接口');await expect(panel.locator('tbody tr.ant-table-row')).toContainText(seed.instance.name+' : Mounting');await page.screenshot({path:info.outputPath('forwarded-and-reconnected-publication.png')});await panel.getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('button',{name:'撤销',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications[0].target.publicationId).toBe(seed.parts[0].port);await page.getByRole('button',{name:'重做',exact:true}).click();await expect.poll(async()=>(await current(page,seed.id)).product.publications[0].target.publicationId).toBe(seed.parts[1].port);expect(errors).toEqual([]);
});

test('published faces create and edit assembly constraints without unchecked support warnings',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let part=await api.createDocument('PART','Constraint published face '+Date.now());const id=part.document.id;
  part=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sketch=part.part!.features[0].id;
  part=await api.command(id,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});part=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  const key=part.part!.bodies.find(b=>b.geometryKey)!.geometryKey!;let face=0;
  for(let i=1;i<=Number(part.artifacts[key].topology.faces);i++){const p=await api.getTopologyProperties(id,key,'FACE',i,part.document.versionId);if(p.persistentSelection?.anchor.outputSlot.startsWith('END_CAP/')){face=i;break}}
  if(!face)throw Error('Published face unavailable');part=await api.command(id,{type:'CREATE_PUBLICATION',name:'Mounting',publicationType:'SURFACE',targetKind:'FACE',geometryKey:key,topologyId:face});
  let root=await api.createDocument('PRODUCT','Published constraint UX '+Date.now());for(let i=0;i<2;i++)root=await api.command(root.document.id,{type:'INSERT_INSTANCE',referencedDocumentId:id});root=await api.command(root.document.id,{type:'MOVE_INSTANCE',instanceId:root.product!.instances[1].id,translation:[40,0,0],rotation:[0,0,0,1]});
  const keys:string[]=[];const visit=(n:any)=>{if(n.kind==='PUBLICATION'&&n.entityId===part.part!.publications![0].id)keys.push(n.id);n.children?.forEach(visit)};visit(root.structureTree);
  return {id:root.document.id,keys,port:part.part!.publications![0].id};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 for(const key of seed.keys)await treeNavigator(page)('Mounting',key);
 for(const [index,key] of seed.keys.entries())await page.locator(`[role=treeitem][data-tree-key="${key}"]`).click({modifiers:index?['Control']:[]});
 await tool(page,'偏移');const dialog=page.getByRole('dialog',{name:'约束定义',exact:true});
 await expect(dialog).toBeVisible();await dialog.getByRole('textbox',{name:'数值或公式',exact:true}).fill('5');await dialog.getByRole('textbox',{name:'数值或公式',exact:true}).blur();
 await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect(dialog).not.toContainText('当前支撑尚未完成检查');await expect(dialog).not.toContainText('需要重新选择');await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);
 const saved=(await current(page,seed.id)).product.constraints[0];expect(saved.evaluationStatus).toBe('VERIFIED');for(const r of [saved.first,saved.second]){expect(r.publicationRef.publicationId).toBe(seed.port);expect(r.publicationResolution.status).toBe('CONNECTED');expect(r.resolution).toBeUndefined();}
 await treeNavigator(page)(saved.name,`constraint:${saved.id}`);await page.locator(`[role=treeitem][data-tree-key$="constraint:${saved.id}"]`).dblclick();const edit=page.getByRole('dialog',{name:'约束定义',exact:true});await expect(edit.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect(edit).not.toContainText('当前支撑尚未完成检查');await edit.getByRole('textbox',{name:'数值或公式',exact:true}).fill('7');await edit.getByRole('textbox',{name:'数值或公式',exact:true}).blur();await expect(edit.getByRole('button',{name:confirmCommandName})).toBeEnabled();await expect(edit).not.toContainText('当前支撑尚未完成检查');await page.screenshot({path:info.outputPath('published-constraint-checked-supports.png')});await edit.getByRole('button',{name:confirmCommandName}).click();await expect(edit).toHaveCount(0);expect((await current(page,seed.id)).product.constraints[0].value).toBe(7);expect(errors).toEqual([]);
});

test('Product publication remains the constraint address and primary tree selection',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let p=await api.createDocument('PART','Public port source '+Date.now());const id=p.document.id;
  p=await api.command(id,{type:'CREATE_SKETCH',plane:'XY'});const sid=p.part!.features[0].id;p=await api.command(id,{type:'EDIT_SKETCH',sketchId:sid,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});p=await api.command(id,{type:'CREATE_SOLID_FEATURE',sketchId:sid,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  const key=p.part!.bodies.find(b=>b.geometryKey)!.geometryKey!;let face=0;for(let i=1;i<=Number(p.artifacts[key].topology.faces);i++){const props=await api.getTopologyProperties(id,key,'FACE',i,p.document.versionId);if(props.persistentSelection?.anchor.outputSlot.startsWith('END_CAP/')){face=i;break}}
  if(!face)throw Error('Top face missing');p=await api.command(id,{type:'CREATE_PUBLICATION',name:'Part mounting',publicationType:'SURFACE',targetKind:'FACE',geometryKey:key,topologyId:face});
  let v=await api.createDocument('PRODUCT','Interface owner '+Date.now());for(let i=0;i<2;i++)v=await api.command(v.document.id,{type:'INSERT_INSTANCE',referencedDocumentId:id});v=await api.command(v.document.id,{type:'MOVE_INSTANCE',instanceId:v.product!.instances[1].id,translation:[40,0,0],rotation:[0,0,0,1]});
  for(const [index,name] of [[0,'Assembly face A'],[0,'Alternative face A'],[1,'Assembly face B']] as const)v=await api.command(v.document.id,{type:'CREATE_PRODUCT_PUBLICATION',instanceId:v.product!.instances[index].id,publicationId:p.part!.publications![0].id,name});
  const own:any[]=[];const visit=(n:any)=>{if(n.kind==='PRODUCT_PUBLICATION'&&n.documentId===v.document.id)own.push({id:n.entityId,key:n.id,name:n.name});n.children?.forEach(visit)};visit(v.structureTree);
  return {id:v.document.id,name:v.document.name,ports:own,part:p.document.id,face,key,instances:v.product!.instances};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);
 const a=seed.ports.find(p=>p.name==='Assembly face A'),b=seed.ports.find(p=>p.name==='Assembly face B');
 for(const p of [a,b])await treeNavigator(page)(p.name,p.key);
 const row=(key:string)=>page.locator(`[role=treeitem][data-tree-key="${key}"]`);
 await row(a.key).click();await row(b.key).click({modifiers:['Control']});await expect(row(a.key)).toHaveClass(/selected/);await expect(row(b.key)).toHaveClass(/selected/);
 await tool(page,'偏移');const dialog=page.getByRole('dialog',{name:'约束定义',exact:true});await expect(dialog).toBeVisible();await expect(dialog).toContainText(seed.name+' : Assembly face A');await expect(dialog).toContainText(seed.name+' : Assembly face B');
 await dialog.getByRole('textbox',{name:'数值或公式',exact:true}).fill('5');await dialog.getByRole('textbox',{name:'数值或公式',exact:true}).blur();await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();
 await expect(dialog.locator('.assembly-publication-label strong').first()).toHaveText(a.name);expect(await dialog.locator('.assembly-publication-label strong').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);await expect(dialog).not.toContainText('待精确解析');
 await dialog.getByRole('button',{name:'高亮支撑 1',exact:true}).click();await expect(row(a.key)).toHaveClass(/selected/);await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBeGreaterThan(0);expect(await page.evaluate(()=>(window as any).__cameraEngine.selected[0].id)).toBe(a.id);
 expect(await page.locator('[role=treeitem].selected').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-tree-key')))).toEqual([a.key]);
 await dialog.getByRole('button',{name:confirmCommandName}).click();await expect(dialog).toHaveCount(0);const saved=(await current(page,seed.id)).product.constraints[0];expect(saved.first.publicationRef.scope).toBe('LOCAL');expect(saved.first.publicationRef.publicationId).toBe(a.id);expect(saved.second.publicationRef.publicationId).toBe(b.id);expect(saved.evaluationStatus).toBe('VERIFIED');
 await treeNavigator(page)(saved.name,`constraint:${saved.id}`);await page.locator(`[role=treeitem][data-tree-key$="constraint:${saved.id}"]`).dblclick();await expect(dialog.getByRole('button',{name:confirmCommandName})).toBeEnabled();await dialog.getByRole('button',{name:'高亮支撑 1',exact:true}).hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBeGreaterThan(0);expect(await page.evaluate(()=>(window as any).__cameraEngine.preselected.id)).toBe(a.id);await dialog.getByRole('button',{name:'定位支撑 1',exact:true}).click();await expect(row(a.key)).toHaveClass(/selected/);await page.screenshot({path:info.outputPath('product-interface-constraint-selection.png')});await dialog.getByRole('button',{name:/取\s*消/}).click();
 // Picking ambiguous geometry asks for a concrete interface and retains the
 // command's first/second support sequence, instead of falling back to Part.
 await page.keyboard.press('Escape');const canvas=page.locator('canvas'),box=await canvas.boundingBox();if(!box)throw Error('canvas missing');await page.mouse.click(box.x+box.width-12,box.y+box.height-12);await tool(page,'偏移');
 const point=await page.evaluate(({box,seed})=>{const e=(window as any).__cameraEngine;for(let y=20;y<box.height-20;y+=5)for(let x=20;x<box.width-20;x+=5){if(document.elementFromPoint(box.x+x,box.y+y)!==document.querySelector('canvas'))continue;const hit=e.hitTest(x,y);if(hit?.kind==='face'&&hit.instanceId===seed.instances[0].id&&hit.geometryKey===seed.key&&hit.topologyId===seed.face)return {x:box.x+x,y:box.y+y}}},{box,seed});if(!point)throw Error('No visible published face');await page.mouse.click(point.x,point.y);
 const choices=page.getByRole('dialog',{name:'选择发布接口',exact:true});await expect(choices).toBeVisible();await expect(choices.getByRole('button',{name:seed.name+' : Assembly face A',exact:true})).toBeVisible();await expect(choices.getByRole('button',{name:seed.name+' : Alternative face A',exact:true})).toBeVisible();await choices.getByRole('button',{name:seed.name+' : Assembly face A',exact:true}).click();await expect(choices).toHaveCount(0);await treeNavigator(page)(b.name,b.key);await row(b.key).click();await expect(dialog).toBeVisible();await expect(dialog).toContainText(seed.name+' : Assembly face A');await dialog.getByRole('button',{name:/取\s*消/}).click();expect(errors).toEqual([]);
});

test('constraint refresh and update are direct actions and tree states fit their content',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const requests=new Map<string,string>(),receipts=new Map<string,string>();
 page.on('websocket',socket=>{
  socket.on('framesent',frame=>{try{const m=JSON.parse(String(frame.payload));if(m.type==='workspace.command.execute.v1')requests.set(m.id,m.payload.command.type)}catch{}});
  socket.on('framereceived',frame=>{try{const m=JSON.parse(String(frame.payload)),type=requests.get(m.correlationId);if(type&&(m.kind==='response'||m.kind==='error'))receipts.set(type,m.kind)}catch{}});
 });
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let part=await api.createDocument('PART','Mount document '+Date.now());const pid=part.document.id;
  part=await api.command(pid,{type:'CREATE_SKETCH',plane:'XY'});const sketch=part.part!.features[0].id;
  part=await api.command(pid,{type:'EDIT_SKETCH',sketchId:sketch,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  part=await api.command(pid,{type:'CREATE_SOLID_FEATURE',sketchId:sketch,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  part=await api.command(pid,{type:'CREATE_PUBLICATION',name:'Base',publicationType:'PLANE',targetKind:'PLANE',targetId:'datum-xy'});
  part=await api.command(pid,{type:'CREATE_DATUM_PLANE',origin:[0,0,20],normal:[0,0,1],uDirection:[1,0,0]});
  part=await api.command(pid,{type:'CREATE_PUBLICATION',name:'Raised',publicationType:'PLANE',targetKind:'PLANE',targetId:part.part!.datumPlanes.at(-1)!.id});
  let root=await api.createDocument('PRODUCT','Constraint actions '+Date.now());const id=root.document.id;
  for(let i=0;i<2;i++)root=await api.command(id,{type:'INSERT_INSTANCE',referencedDocumentId:pid});const ids=root.product!.instances.map(i=>i.id);
  root=await api.command(id,{type:'RENAME_INSTANCE',instanceId:ids[0],name:'Mount occurrence'});
  root=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'FIX',firstAssemblyRef:{instanceId:ids[0],kind:'BODY'}});
  root=await api.command(id,{type:'CREATE_PRODUCT_PUBLICATION',instanceId:ids[0],publicationId:part.part!.publications![0].id,name:'Mounting'});const port=root.product!.publications![0].id;
  root=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'DISTANCE',value:5,distanceRelation:'SELECTED_PLANE_NORMAL_V1',firstAssemblyRef:{instanceId:ids[0],kind:'PLANE',publicationRef:{scope:'LOCAL',publicationId:port,expectedType:'PLANE',compatibilityVersion:'1.0.0'}},secondAssemblyRef:{instanceId:ids[1],kind:'PLANE',geometryId:'datum-xy'}});
  const c=root.product!.constraints![1],session=await api.getProductDesignSession(id,ids[0]);
  root=await api.command(id,{type:'EDIT_PRODUCT_PUBLICATION',publicationId:port,name:'Mounting',instancePath:session.activeInstancePath,targetId:part.part!.publications![1].id});
  return {id,pid,docName:part.document.name,first:ids[0],constraint:c.id,constraintName:c.name,poses:root.product!.instances.map(i=>[i.translation,i.rotation])};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();
 const row=page.locator(`[role=treeitem][data-tree-key$="/constraint:${seed.constraint}"]`);
 await treeNavigator(page)(seed.constraintName,`/constraint:${seed.constraint}`);await row.hover();
 const fits=async(locator:typeof row)=>locator.evaluate(el=>{const r=el.getBoundingClientRect(),label=el.querySelector('.specification-tree-label')!.getBoundingClientRect();return {end:r.right-label.right,width:r.width,parent:el.parentElement!.getBoundingClientRect().width}});
 let size=await fits(row);expect(size.end).toBeLessThan(9);expect(size.width).toBeLessThan(size.parent-15);
 await row.click();await expect(row).toHaveAttribute('aria-selected','true');size=await fits(row);expect(size.end).toBeLessThan(9);
 const actions=async()=>{await row.click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover()};
 await actions();await expect(page.getByRole('menuitem',{name:'刷新约束',exact:true})).toBeEnabled();await expect(page.getByRole('menuitem',{name:'更新',exact:true})).toBeEnabled();
 await page.screenshot({path:info.outputPath('constraint-refresh-update-menu.png')});
 await page.getByRole('menuitem',{name:'刷新约束',exact:true}).click();await expect.poll(()=>receipts.get('REFRESH_ASSEMBLY_CONSTRAINTS')).toBe('response');await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.locator('.ant-message-notice')).toHaveCount(0);
 let value=await current(page,seed.id);expect(value.product.constraints.find((c:any)=>c.id===seed.constraint).evaluationStatus).toBe('NOT_UPDATED');expect(value.product.instances.map((i:any)=>[i.translation,i.rotation])).toEqual(seed.poses);
 await actions();await page.getByRole('menuitem',{name:'更新',exact:true}).click();await expect.poll(()=>receipts.get('UPDATE_ASSEMBLY_CONSTRAINTS')).toBe('response');
 await expect.poll(async()=>(await current(page,seed.id)).product.constraints.find((c:any)=>c.id===seed.constraint).evaluationStatus).toBe('VERIFIED');await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.locator('.ant-message-notice')).toHaveCount(0);
 value=await current(page,seed.id);expect(value.product.instances[1].translation[2]).toBeCloseTo(seed.poses[1][0][2]+20,6);
 await actions();await expect(page.getByRole('menuitem',{name:'更新',exact:true})).toHaveAttribute('aria-disabled','true');await page.keyboard.press('Escape');await page.keyboard.press('Escape');
 const conflict=await page.evaluate(async(id)=>{const {restApi:api}=await import('/src/api.ts');const v=await api.getDocument(id),c=v.product!.constraints!.find(c=>c.kind==='DISTANCE')!;
  const updated=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'DISTANCE',name:'Conflicting offset',firstAssemblyRef:c.first,secondAssemblyRef:c.second,distanceRelation:c.distanceRelation,value:c.value!+1});
  const pending=updated.product!.constraints!.at(-1)!;return {id:pending.id,name:pending.name};},seed.id);
 await page.reload();await expect(page.locator('canvas')).toBeVisible();await treeNavigator(page)(conflict.name,`/constraint:${conflict.id}`);
 const conflictRow=page.locator(`[role=treeitem][data-tree-key$="/constraint:${conflict.id}"]`);await conflictRow.click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:'更新',exact:true}).click();
 await expect(page.locator('.cad-operation-notification')).toContainText('更新约束未完成');await expect(page.getByRole('dialog')).toHaveCount(0);
 expect((await current(page,seed.id)).product.constraints.find((c:any)=>c.id===conflict.id).evaluationStatus).toBe('NOT_UPDATED');await page.screenshot({path:info.outputPath('retained-update-failure-feedback.png')});
 await treeNavigator(page)('Mount occurrence',`/instance:${seed.first}`);const instance=page.locator(`[role=treeitem][data-tree-key$="/instance:${seed.first}"]`);await instance.dblclick();
 const reference=page.locator(`[role=treeitem][data-tree-key$="/instance:${seed.first}/reference"]`);await expect(reference).toContainText(seed.docName);await expect(reference).not.toContainText('Mount occurrence');await expect(reference).toHaveClass(/active-document/);
 await reference.click();await reference.focus();expect((await fits(reference)).end).toBeLessThan(9);await page.screenshot({path:info.outputPath('compact-tree-and-constraint-actions.png')});expect(errors).toEqual([]);
});

test('updating a published face refreshes its glyph, anchors and face highlights',async({page},info)=>{
 test.setTimeout(180_000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 expect((await page.request.post('/api/auth/login',{data:{email:process.env.OCCCCAD_ADMIN_EMAIL??'admin@occccad.local',password:process.env.OCCCCAD_ADMIN_PASSWORD}})).ok()).toBeTruthy();await page.goto('/');
 const seed=await page.evaluate(async()=>{
  const {restApi:api}=await import('/src/api.ts');let part=await api.createDocument('PART','Face binding source '+Date.now());const pid=part.document.id;
  part=await api.command(pid,{type:'CREATE_SKETCH',plane:'XY'});const sid=part.part!.features[0].id;
  part=await api.command(pid,{type:'EDIT_SKETCH',sketchId:sid,operations:[{type:'ADD_RECTANGLE',first:{x:-10,y:-10},second:{x:10,y:10}}]});
  part=await api.command(pid,{type:'CREATE_SOLID_FEATURE',sketchId:sid,generator:'LINEAR_EXTRUDE',operation:'ADD',length:10});
  const key=part.part!.bodies.find(b=>b.geometryKey)!.geometryKey!;let top=0,bottom=0;
  for(let i=1;i<=Number(part.artifacts[key].topology.faces);i++){const p=await api.getTopologyProperties(pid,key,'FACE',i,part.document.versionId),slot=p.persistentSelection?.anchor.outputSlot??'';if(slot.startsWith('END_CAP/'))top=i;if(slot.startsWith('START_CAP/'))bottom=i}
  if(!top||!bottom)throw Error('Cap faces missing');
  for(const [face,name] of [[top,'Top'],[bottom,'Bottom']] as const)part=await api.command(pid,{type:'CREATE_PUBLICATION',name,publicationType:'SURFACE',targetKind:'FACE',geometryKey:key,topologyId:face});
  let root=await api.createDocument('PRODUCT','Face binding update '+Date.now());const id=root.document.id;
  for(let i=0;i<2;i++)root=await api.command(id,{type:'INSERT_INSTANCE',referencedDocumentId:pid});const ids=root.product!.instances.map(i=>i.id);
  root=await api.command(id,{type:'MOVE_INSTANCE',instanceId:ids[1],translation:[40,0,0],rotation:[0,0,0,1]});
  root=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'FIX',firstAssemblyRef:{instanceId:ids[1],kind:'BODY'}});
  root=await api.command(id,{type:'CREATE_PRODUCT_PUBLICATION',instanceId:ids[0],publicationId:part.part!.publications![0].id,name:'Mount'});const port=root.product!.publications![0].id;
  const session=await api.getProductDesignSession(id,ids[1]);
  root=await api.command(id,{type:'ADD_ASSEMBLY_CONSTRAINT',constraintKind:'DISTANCE',value:5,distanceRelation:'SELECTED_PLANE_NORMAL_V1',firstAssemblyRef:{instanceId:ids[0],kind:'FACE',publicationRef:{scope:'LOCAL',publicationId:port,expectedType:'SURFACE',compatibilityVersion:'1.0.0'}},secondAssemblyRef:{instanceId:ids[1],kind:'FACE',publicationRef:{scope:'OCCURRENCE',ownerPath:session.activeInstancePath,publicationId:part.part!.publications![0].id,expectedType:'SURFACE',compatibilityVersion:'1.0.0'}}});
  const constraint=root.product!.constraints![1];const owner=await api.getProductDesignSession(id,ids[0]);
  root=await api.command(id,{type:'EDIT_PRODUCT_PUBLICATION',publicationId:port,name:'Mount',instancePath:owner.activeInstancePath,targetId:part.part!.publications![1].id});
  return {id,target:constraint.id,name:constraint.name,port,bottom,top,moving:ids[0]};
 });
 await page.goto('/documents/'+seed.id);await expect(page.locator('canvas')).toBeVisible();await observeViewport(page);
 await treeNavigator(page)(seed.name,`/constraint:${seed.target}`);const row=page.locator(`[role=treeitem][data-tree-key$="/constraint:${seed.target}"]`);
 await expect.poll(()=>page.evaluate(id=>{const e=(window as any).__cameraEngine;return [...e.assemblyConstraintMarkers.values()].find((m:any)=>m.selection.id===id)?.group.children[0].material.uniforms.uGlyph.value},seed.target)).toBe(18);
 await page.evaluate(seed=>{
  const e=(window as any).__cameraEngine;
  const sample=()=>{
   const entry=[...e.assemblyConstraintMarkers.entries()].find(([,m]:any)=>m.selection.id===seed.target) as any;
   if(!entry)return;const [key,m]=entry,refs=e.assemblyConstraintReferences.get(key),raw=refs?.map((s:any)=>s.highlightTarget??s)??[];
   const anchors=raw.map((s:any)=>{const b=[...e.solidBindings.values()].find((b:any)=>b.context.occurrencePath===s.occurrencePath&&b.context.bodyId===s.bodyId&&b.artifact.geometryKey===s.geometryKey) as any;if(!b)return;
    const center=b.group.position.clone().set(0,0,0);let count=0;for(let i=0;i<b.artifact.mesh.triangles.length;i++)if(b.artifact.mesh.faceIds[i]===s.topologyId)for(const v of b.artifact.mesh.triangles[i]){center.add(b.mesh.localToWorld(center.clone().fromArray(b.artifact.mesh.vertices[v])));count++}return count?center.multiplyScalar(1/count):undefined});
   if(anchors.length!==2||anchors.some((a:any)=>!a))return;
   const expected=anchors[0].clone().add(anchors[1]).multiplyScalar(.5);expected.z+=Math.max(4,anchors[0].distanceTo(anchors[1])*.08);
   return {error:expected.distanceTo(m.group.position),glyph:m.group.children[0].material.uniforms.uGlyph.value,faces:raw.map((r:any)=>({instance:r.instanceId??r.instancePath?.segments[0]?.instanceId,face:r.topologyId})),logical:refs[0].publicationId};
  };
  (window as any).__constraintDisplaySample=sample;(window as any).__constraintDisplayFrames=[];
  const original=e.refreshAssemblyConstraintDisplay;e.refreshAssemblyConstraintDisplay=function(){const changed=this.assemblyConstraintDisplayDirty;original.call(this);if(changed){const s=sample();if(s)(window as any).__constraintDisplayFrames.push(s)}};
 },seed);
 await row.click({button:'right'});await page.getByRole('menuitem',{name:'对象',exact:true}).hover();await page.getByRole('menuitem',{name:'更新',exact:true}).click();
 await expect.poll(async()=>(await current(page,seed.id)).product.constraints.find((c:any)=>c.id===seed.target).evaluationStatus).toBe('VERIFIED');
 await expect.poll(()=>page.evaluate(()=>{const s=(window as any).__constraintDisplaySample();return s?.glyph===8&&s.error<1e-7})).toBe(true);
 // Exercise the shared display transition clock without another domain write.
 // The normal Product projection may adopt its final pose immediately.
 const transition=await page.evaluate(id=>{const e=(window as any).__cameraEngine,object=e.instanceGroups.get(id),pose={position:object.position.clone(),rotation:object.quaternion.clone(),scale:object.scale.clone()};
  (window as any).__constraintRestorePose={object,target:pose};const target={...pose,position:pose.position.clone()};target.position.x+=6;e.transforms.applyBatch([{object,target}],'settle');return {x:target.position.x,revision:e.view.document.versionId};},seed.moving);
 await expect.poll(()=>page.evaluate(id=>(window as any).__cameraEngine.instanceGroups.get(id).position.x,seed.moving)).toBeCloseTo(transition.x,7);
 await expect.poll(()=>page.evaluate(()=>(window as any).__constraintDisplayFrames.length)).toBeGreaterThan(0);
 expect(await page.evaluate(()=>(window as any).__constraintDisplayFrames.every((s:any)=>s.error<1e-7))).toBe(true);
 const originalX=await page.evaluate(()=>{const p=(window as any).__constraintRestorePose;(window as any).__cameraEngine.transforms.applyBatch([p],'rollback');return p.target.position.x});
 await expect.poll(()=>page.evaluate(id=>(window as any).__cameraEngine.instanceGroups.get(id).position.x,seed.moving)).toBeCloseTo(originalX,7);
 expect((await current(page,seed.id)).document.versionId).toBe(transition.revision);
 expect((await page.evaluate(()=>(window as any).__constraintDisplaySample())).logical).toBe(seed.port);
 expect((await page.evaluate(()=>(window as any).__constraintDisplaySample())).faces[0].face).toBe(seed.bottom);
 await row.hover();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.preselectedOverlays.length)).toBe(2);
 await row.click();await expect.poll(()=>page.evaluate(()=>(window as any).__cameraEngine.selectedOverlays.length)).toBe(2);
 expect(await page.evaluate(()=>{const e=(window as any).__cameraEngine,entry=[...e.assemblyConstraintMarkers.entries()].find(([,m]:any)=>m.selection.id===e.selected[0].id) as any;if(!entry)return false;return e.assemblyConstraintReferences.get(entry[0]).every((s:any)=>e.selectionIndex.objectsFor(s.highlightTarget??s).includes(entry[1].group))})).toBe(true);
 await expect(page.locator('.ant-message-notice')).toHaveCount(0);await page.screenshot({path:info.outputPath('updated-constraint-face-bindings.png')});expect(errors).toEqual([]);
});


test("Product 分屏复用实例、独立相机、选中与编辑目标", async ({ page }, info) => {
  test.setTimeout(240000);
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const login = await page.request.post("/api/auth/login", {
    data: {
      email: process.env.OCCCCAD_ADMIN_EMAIL ?? "admin@occccad.local",
      password: process.env.OCCCCAD_ADMIN_PASSWORD,
    },
  });
  expect(login.ok()).toBeTruthy();
  await page.goto("/");
  const seed = await page.evaluate(async () => {
    // @ts-ignore real Vite application module
    const { restApi: api } = await import("/src/api.ts");
    const tag = Date.now();
    const cube = async (name: string, length: number) => {
      let v = await api.createDocument("PART", name + " " + tag);
      v = await api.command(v.document.id, { type: "CREATE_SKETCH", plane: "XY" });
      const sketch = v.part!.features[0].id;
      v = await api.command(v.document.id, {
        type: "EDIT_SKETCH",
        sketchId: sketch,
        operations: [{ type: "ADD_RECTANGLE", first: { x: 0, y: 0 }, second: { x: 10, y: 10 } }],
      });
      v = await api.command(v.document.id, {
        type: "CREATE_SOLID_FEATURE",
        sketchId: sketch,
        generator: "LINEAR_EXTRUDE",
        operation: "ADD",
        length,
      });
      return v;
    };

    const part = await cube("Pane part", 10);
    let sub = await api.createDocument("PRODUCT", "Pane sub " + tag);
    sub = await api.command(sub.document.id, { type: "INSERT_INSTANCE", referencedDocumentId: part.document.id });
    let root = await api.createDocument("PRODUCT", "Pane assembly " + tag);
    const id = root.document.id;
    for (const referencedDocumentId of [part.document.id, part.document.id, sub.document.id])
      root = await api.command(id, { type: "INSERT_INSTANCE", referencedDocumentId });
    const [first, second, child] = root.product!.instances.map((i) => i.id);
    root = await api.command(id, {
      type: "MOVE_INSTANCE",
      instanceId: second,
      translation: [40, 0, 0],
      rotation: [0, 0, 0, 1],
    });
    root = await api.command(id, {
      type: "MOVE_INSTANCE",
      instanceId: child,
      translation: [0, 35, 0],
      rotation: [0, 0, 0, 1],
    });
    return {
      id,
      first,
      second,
      child,
      version: root.document.versionId,
      part: part.document.id,
      secondName: root.product!.instances[1].name,
      feature: part.part!.features[1].id,
    };
  });
  await page.goto("/documents/" + seed.id);
  const canvas = page.locator(".cad-viewport-canvas canvas");
  await expect(canvas).toBeVisible();
  await observeViewport(page);
  const stats = () => page.evaluate(() => (window as any).__cameraEngine.viewportStatistics());
  await expect.poll(async () => (await stats()).surfaces).toBe(3);
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return cdp.send("Runtime.getHeapUsage");
  };
  const initialHeap = await heap();
  const before = await stats();
  // Check the actual scene pass. A correctly filtered mesh list can still
  // display a stale floor shadow from the other camera.
  await page.evaluate(() => {
    const engine = (window as any).__cameraEngine;
    const scene = engine.scene;
    const previous = scene.onBeforeRender;
    const counts: number[] = [];
    (window as any).__shadowCounts = counts;
    scene.onBeforeRender = function (...args: unknown[]) {
      if (engine.otherPane) {
        counts.push(engine.scenePresentation.casters.size);
        if (counts.length === 2) scene.onBeforeRender = previous;
      }
      return previous.apply(this, args);
    };
  });
  const open = async (id: string) => {
    const node = page.locator(`[role=treeitem][data-tree-key$="/instance:${id}"]`).first();
    await node.click({ button: "right" });
    await page.getByRole("menuitem", { name: "在分屏中查看", exact: true }).click();
    await expect(page.getByRole("separator", { name: "调整分屏" })).toBeVisible();
    await expect.poll(async () => (await stats()).panes).toBe(2);
  };
  const close = async () => {
    await page.getByRole("button", { name: "关闭分屏" }).click();
    await expect.poll(async () => (await stats()).panes).toBe(1);
  };
  await open(seed.second);
  await expect(canvas).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).__shadowCounts)).toEqual([1, 3]);
  const splitHeap = await heap();
  const shared = await stats();
  expect(shared.decodes).toBe(before.decodes);
  expect(shared.bufferBytes).toBe(before.bufferBytes);
  expect(shared.bvh).toBe(before.bvh);
  expect(shared.leases).toBe(2);
  const r = (await canvas.boundingBox())!,
    x = r.x + r.width * 0.75,
    y = r.y + r.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -135);
  await expect.poll(async () => (await stats()).other).not.toEqual(shared.other);
  const zoomed = await stats();
  expect(zoomed.current.position).toEqual(before.current.position);
  expect(zoomed.active).toBe("main");
  await page.mouse.click(x, y);
  await expect.poll(async () => (await stats()).active).toBe("detail");
  await expect
    .poll(() => page.evaluate(() => (window as any).__cameraEngine.selected?.map((s: any) => s.occurrencePath)))
    .toContain(seed.second);
  await page.screenshot({ path: info.outputPath("split.png") });
  await page.getByRole("button", { name: "上下分屏" }).click();
  await page.getByRole("button", { name: "最大化分屏" }).click();
  await page.getByRole("button", { name: "还原分屏" }).click();
  await close();
  expect((await stats()).leases).toBe(1);
  await open(seed.child);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).__cameraEngine
          .detailRoots()
          .map((o: any) => o.userData.occurrencePath)
          .join(","),
      ),
    )
    .toContain(seed.child + "/");
  await close();
  expect((await current(page, seed.id)).document.versionId).toBe(seed.version);
  const cycles = [];
  for (let i = 0; i < 20; i++) {
    await open(seed.second);
    await close();
    const now = await stats();
    expect(now.decodes).toBe(before.decodes);
    expect(now.bufferBytes).toBe(before.bufferBytes);
    cycles.push(now);
  }
  const closedHeap = await heap();
  await cdp.detach();
  const metrics = info.outputPath("viewport-resources.json");
  await writeFile(
    metrics,
    JSON.stringify({ initialHeap, splitHeap, closedHeap, before, shared, zoomed, cycles }, null, 2),
  );
  await info.attach("resources", { path: metrics, contentType: "application/json" });
  await open(seed.second);
  await page.getByRole("button", { name: "激活编辑目标", exact: true }).click();
  await expect(page.getByRole("button", { name: "当前编辑目标", exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as any).__cameraEngine.editContext?.occurrencePath))
    .toBe(seed.second);
  await treeNavigator(page)(seed.secondName);
  await page
    .locator(`[role=treeitem][data-tree-key*="instance:${seed.second}"][data-tree-key$="pad:${seed.feature}"]`)
    .dblclick();
  const edit = page.getByRole("dialog", { name: "编辑 拉伸", exact: true });
  await edit.getByRole("combobox", { name: quantityLabel("长度", "mm"), exact: true }).fill("14");
  const ok = edit.getByRole("button", { name: confirmCommandName });
  await expect(ok).toBeEnabled();
  await ok.click();
  await expect(edit).toHaveCount(0);
  const length = async () =>
    (await current(page, seed.part)).part.features.find((f: any) => f.id === seed.feature).length;
  await expect.poll(length).toBe(14);
  const displayed = () =>
    page.evaluate(() => (window as any).__cameraEngine.editContext?.view.part.features.at(-1).length);
  await expect.poll(displayed).toBe(14);
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect.poll(length).toBe(10);
  await expect.poll(displayed).toBe(10);
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await expect.poll(displayed).toBe(14);
  expect((await stats()).panes).toBe(2);
  await close();
  expect(page.url()).toContain(seed.id);
  expect(errors).toEqual([]);
});

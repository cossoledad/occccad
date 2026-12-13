import assert from "node:assert/strict";
import { createServer } from "vite";
const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
try {
  const {booleanInputStages, booleanDefinitionReady, solidParameterEdit, solidGeneratorParameters,pickLoftSection} = await server.ssrLoadModule("/src/features/workbench/solid-feature-model.ts");
  const {solidSuggestions,creationInputs,creationCommand,booleanSuggestion,reuseDimensions}=await server.ssrLoadModule("/src/features/workbench/solid-creation.ts");
  const profile={kind:"sketch",id:"a"}, plane={kind:"plane",id:"datum"};
  const drawing={part:{features:[{id:"a",type:"SKETCH",sketch:{support:{datumPlaneId:"datum"}}},
    {id:"b",type:"SKETCH",sketch:{support:{datumPlaneId:"other"}}},{id:"first",bodyId:"t",type:"PAD"},
    {id:"second",bodyId:"s",type:"PAD"},{id:"cut",bodyId:"s",type:"FILLET"}],
    datumPlanes:[{id:"datum",normal:[0,0,1],origin:[0,0,0]},{id:"other",normal:[0,0,1],origin:[0,0,10]}]}};
  assert.deepEqual(solidSuggestions([{kind:"axis"},profile],drawing),["part.revolve"]);
  assert.deepEqual(solidSuggestions([profile,{...profile,id:"b"}],drawing),["part.loft"]);
  assert.deepEqual(solidSuggestions([profile,profile],drawing),[]);
  const side={kind:"face",bodyId:"s"};
  assert.deepEqual(solidSuggestions([side,plane],drawing),["part.draft"]);
  assert.deepEqual(creationInputs({type:"DRAFT"},[side,plane],drawing),{type:"DRAFT",bodyId:"s",neutralPlaneId:"datum"});
  assert.deepEqual(solidSuggestions([side,{...side,bodyId:"t"}],drawing),[]);
  assert.deepEqual(booleanSuggestion([{kind:"body",bodyId:"s"},{kind:"body",bodyId:"t"}],drawing,"t"),
    {target:"t",tool:{bodyId:"s",featureId:"cut"}});
  const point={kind:"visual",visualType:"POINT"};
  assert.deepEqual(creationInputs({type:"HOLE"},[point,point],drawing).holePoints,[]);
  const hole={id:"old",type:"HOLE",bodyId:"s",diameter:5,depth:10,holeGroup:{sketchId:"a",kind:"POINT"},thread:{designation:"M6",pitch:1}};
  const next=reuseDimensions({id:"",type:"HOLE",bodyId:"t"},hole);
  assert.deepEqual(next,{id:"",type:"HOLE",bodyId:"t",diameter:5,depth:10,thread:{designation:"M6",pitch:1}});
  assert.notEqual(next.thread,hole.thread);
  assert.equal(creationCommand({type:"LINEAR_EXTRUDE",operation:"REMOVE"}),"part.pocket");
  assert.deepEqual(reuseDimensions({type:"FILLET",id:""},hole),{type:"FILLET",id:""});
  assert.deepEqual(reuseDimensions({type:"FILLET",id:""},{type:"FILLET",id:"a",length:4,selections:[{selection:{}}]}),{type:"FILLET",id:"",length:4});
  assert.equal(solidParameterEdit("angle2","0.5rad","","in").value,90/Math.PI);
  const {changeAdditionalProfile}=await server.ssrLoadModule("/src/features/workbench/profile-region-selection.ts");
  const many={profile:"a",additionalProfiles:[{sketchId:"b",profileSelection:{mode:"REGIONS",regionIds:["outer","lost"]}},{sketchId:"c"}]};
  assert.equal(changeAdditionalProfile(many,{},"a"),undefined);
  assert.equal(changeAdditionalProfile(many,{},"b"),undefined);
  const repair={sketchId:"b",regionId:"lost"};
  assert.equal(changeAdditionalProfile(many,repair,"c","new"),undefined);
  assert.equal(changeAdditionalProfile(many,repair,"b","outer"),undefined);
  const fixed=changeAdditionalProfile(many,repair,"b","new");
  assert.deepEqual(fixed[0].profileSelection.regionIds,["outer","new"]);
  assert.equal(fixed[1],many.additionalProfiles[1]);
  assert.equal(changeAdditionalProfile(many,{},"d")[2].profileSelection.mode,"WHOLE_SKETCH");
  const {resumeSolidSketchDraft}=await server.ssrLoadModule("/src/features/workbench/solid-sketch-workflow.ts");
  const resume=(feature,inputRole)=>resumeSolidSketchDraft({created:true,sketchId:"new",draft:{feature,inputRole,quantities:{angle2:"alpha"}}},{part:{features:[{id:"new",sketch:{}}]}}).feature;
  assert.deepEqual(resume({type:"HOLE",holePoint:{sketchId:"old"}},"HOLE_GROUP").holeGroup,{kind:"POINT",sketchId:"new"});
  assert.deepEqual(resume({type:"LOFT",sections:[{sketchId:"one"}]},"LOFT_SECTION").sections,[{sketchId:"one"},{sketchId:"new"}]);
  assert.deepEqual(resume({type:"REVOLVE",thinWall:{input:"CHAINS",entityIds:["seed"],follow:"TANGENT"}}).thinWall.entityIds,[]);
  const pattern={id:"frames",type:"SKETCH_PATTERN",pattern:{count:6,skippedSlots:[1,4]}};
  let sections=pickLoftSection([],pattern);
  sections=pickLoftSection(sections,pattern);
  assert.deepEqual(sections,[{sketchId:"frames",memberSlot:0},{sketchId:"frames",memberSlot:2}]);
  sections=pickLoftSection(sections,pattern);
  assert.equal(sections[2].memberSlot,3);
  assert.deepEqual(pickLoftSection(sections,{...pattern,pattern:{count:2,skippedSlots:[1]}}),sections,"shrinking must not silently rebind a missing existing section");
  const pointSection={sketchId:"same",point:{sketchId:"same",reference:{target:"ENTITY",entityId:"p",subElement:"POINT"}}};
  assert.deepEqual(pickLoftSection([pointSection],{id:"same",type:"SKETCH"}),[pointSection,{sketchId:"same"}]);
  assert.deepEqual(pickLoftSection([pointSection,{sketchId:"same"}],{id:"same",type:"SKETCH"}),[pointSection],"profile toggle must retain the separately referenced point");
  const {featureSelectionHit}=await server.ssrLoadModule("/src/cad/interaction/feature-selection.ts");
  const session={role:"point",documentId:"part",versionId:"v",sketchIds:["same"]};
  const pick={kind:"visual",visualType:"POINT",id:"p",documentId:"part",versionId:"v",featureId:"same",entityId:"p",sketchReference:pointSection.point.reference};
  assert.deepEqual(featureSelectionHit(pick,session),pick,"point picking must retain the entity reference rather than project to its entire sketch");
  assert.equal(featureSelectionHit({...pick,versionId:"old"},session),null);
  assert.equal(featureSelectionHit({...pick,visualType:"CURVE"},session),null);
  const features = [
    {id:"base",bodyId:"target",type:"LINEAR_EXTRUDE"},
    {id:"loft",bodyId:"tool",type:"LOFT"},
    {id:"fillet",bodyId:"tool",type:"FILLET"},
    {id:"cut",bodyId:"target",type:"BOOLEAN"},
    {id:"future",bodyId:"future-body",type:"CHAMFER"},
  ];
  const stages=booleanInputStages(features,"cut");
  assert.deepEqual(stages.map(f=>f.id),["base","loft","fillet"]);
  const tools=[{bodyId:"tool",featureId:"fillet"}];
  assert.equal(booleanDefinitionReady("target","REMOVE",tools,stages),true);
  assert.equal(booleanDefinitionReady("tool","REMOVE",tools,stages),false);
  assert.equal(booleanDefinitionReady("target","REMOVE",[...tools,{bodyId:"tool",featureId:"loft"}],stages),false);
  assert.equal(booleanDefinitionReady("target","REMOVE",[{bodyId:"future-body",featureId:"future"}],stages),false);
  assert.equal(booleanDefinitionReady("target","INTERSECT",tools,stages),true);
  assert.deepEqual(booleanInputStages(features,"missing"),[]);
  for (const evaluationStatus of ["FAILED","BLOCKED","SUPPRESSED"]) {
    const failed={id:"unavailable",type:"SECTION_SOLID",bodyId:"tool",evaluationStatus};
    assert.deepEqual(booleanInputStages([failed]),[],"an unavailable material stage cannot drive an exact Boolean preview");
  }
  assert.deepEqual(solidParameterEdit("length","12.3456789","12.3456789","mm"),{},"untouched UI must not rewrite exact Quantity");
  assert.deepEqual(solidParameterEdit("length","Width / 2","Width / 2","mm"),{},"untouched expression remains a source");
  assert.equal(solidParameterEdit("length2","2 cm","1","mm").value,20);
  assert.equal(solidParameterEdit("length","Width / 3","1","mm").expression,"Width / 3");
  assert.equal(solidParameterEdit("angle",`${Math.PI} rad`,"90","mm").value,180);
  assert.equal(solidParameterEdit("angle","Alpha / 2","90","mm").expression,"Alpha / 2");
  assert.deepEqual(solidGeneratorParameters({generator:"REVOLVE",angle:"Alpha / 2"},"mm"),{angle:360,parameterExpressions:{angle:"Alpha / 2"}});
  assert.deepEqual(solidGeneratorParameters({generator:"LINEAR_EXTRUDE",extent:"TWO_SIDED",angle:360,length2:"2 cm"},"mm"),{length2:20,parameterExpressions:{}});
  assert.equal(solidParameterEdit("recessDepth","0.3 cm","1","mm").value,3);
  assert.equal(solidParameterEdit("startOffset","-0.3 cm","0","mm").value,-3);
  const {extrusionVector}=await server.ssrLoadModule("/src/features/workbench/solid-feature-model.ts");
  assert.deepEqual(extrusionVector("3, 0，-4"),[3,0,-4]);
  for(const invalid of ["1,0,","1, ,1","0 0 0","0 x 2"])assert.throws(()=>extrusionVector(invalid));
  assert.ok(Math.abs(solidParameterEdit("extrusionDraft","-0.1 rad","0","mm").value+18/Math.PI)<1e-12);
  assert.throws(()=>solidParameterEdit("extrusionDraft","90 deg","0","mm"));
  assert.equal(solidParameterEdit("oppositeOffset","-1 cm","0","mm").value,-10);
  assert.equal(solidParameterEdit("endOffset","0 mm","-1","mm").value,0);
  assert.equal(solidParameterEdit("endOffset","-Wall / 2","0","mm").expression,"-Wall / 2");
  assert.throws(()=>solidParameterEdit("startOffset","20 deg","0","mm"),/有限长度/);
  assert.equal(solidParameterEdit("countersinkAngle",`${Math.PI / 2} rad`,"60","mm").value,90);
  assert.equal(solidParameterEdit("countersinkAngle","Angle/2","60","mm").expression,"Angle/2");
  assert.throws(()=>solidParameterEdit("countersinkAngle","2 mm","90","mm"));
  assert.throws(()=>solidParameterEdit("angle","2 cm","90","mm"));
  assert.throws(()=>solidParameterEdit("length","-1","2","mm"));
} finally { await server.close(); }

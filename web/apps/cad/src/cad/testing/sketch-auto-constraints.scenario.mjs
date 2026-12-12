import assert from 'node:assert/strict';
import {createServer} from 'vite';
const server=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent'});
try {
 const {inferSketchRelations,checkRelationSolve}=await server.ssrLoadModule('/src/cad/sketch/sketch-auto-constraints.ts');
 const line=(id,x,y,u,v)=>({id,kind:'LINE',role:'PROFILE',start:{x,y},end:{x:u,y:v}});
 const a=line('a',0,0,10,.01),b=line('b',10,.02,10,10),c=line('c',40,40,41,41);
 const sketch={entities:[b,a,c,{...a,id:'hidden',visible:false},{...a,id:'off',suppressed:true}],constraints:[]};
 const infer=(entities=sketch.entities, constraints=[],tol=.05)=>inferSketchRelations({...sketch,entities,constraints},[],tol,1).items;
 const rows=infer();
 assert.equal(rows.filter(r=>r.kind==='COINCIDENT').length,1);
 assert.equal(rows.filter(r=>r.kind==='HORIZONTAL').length,1);
 assert.equal(rows.filter(r=>r.kind==='VERTICAL').length,1);
 assert.equal(rows.filter(r=>r.kind==='PERPENDICULAR').length,0);
 assert.deepEqual(rows,infer([...sketch.entities].reverse()));
 assert(!infer(undefined,[],.001).some(r=>r.kind==='COINCIDENT'));
 assert(!inferSketchRelations(sketch,['a'],.05,1).items.some(r=>r.kind==='VERTICAL'));
 assert(!infer(undefined,rows.map(r=>({...r,references:[...r.references].reverse()}))).length);
 assert(!infer([{...a,endPointId:'joint'},{...b,startPointId:'joint'}]).some(r=>r.kind==='COINCIDENT'));
 const circles=[1,2].map(i=>({kind:'CIRCLE',id:'c'+i,center:{x:i*.01,y:0},radius:20*i}));
 assert.deepEqual(infer(circles).map(r=>r.kind),['CONCENTRIC']);
 assert(infer([c,line('d',0,10,1,11)]).some(r=>r.kind==='PARALLEL'));
 assert(infer([c,line('d',0,10,-1,11)]).some(r=>r.kind==='PERPENDICULAR'));
 assert(inferSketchRelations({...sketch,entities:Array.from({length:280},(_,i)=>({...a,id:String(i)}))},[],.05,1).limited);
 assert(checkRelationSolve({status:'CONFLICTING',degreesOfFreedom:0},[]).blocked);
 assert(checkRelationSolve({status:'REDUNDANT',redundantConstraintIds:['r']},[]).blocked);
 assert(!checkRelationSolve({status:'UNDER_CONSTRAINED',degreesOfFreedom:2},[]).blocked);
} finally {await server.close()}

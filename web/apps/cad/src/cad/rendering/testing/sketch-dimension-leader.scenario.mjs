import assert from "node:assert/strict";
import {createServer} from "vite";

const server = await createServer({appType:"custom", logLevel:"silent", server:{middlewareMode:true}});
try {
  const {buildSketchConstraintLayout} = await server.ssrLoadModule("/src/cad/sketch/sketch-constraint-layout.ts");
  const {makeSketchConstraintRenderable} = await server.ssrLoadModule("/src/cad/rendering/sketch-constraint-renderer.ts");
  const {updateScreenLines} = await server.ssrLoadModule("/src/cad/rendering/screen-space-lines.ts");
  const T = await server.ssrLoadModule("three");
  globalThis.document = {createElement:()=>({getContext:()=>({measureText:t=>({width:t.length*16}),fillText(){}})})};
  const entities = [
    {id:"x",kind:"LINE",start:{x:0,y:0},end:{x:80,y:0}},
    {id:"y",kind:"LINE",start:{x:0,y:0},end:{x:0,y:50}},
    {id:"circle",kind:"CIRCLE",center:{x:0,y:0},radius:40},
    {id:"oval",kind:"ELLIPSE",center:{x:0,y:0},rotation:.4,majorRadius:40,minorRadius:30},
  ];
  const ref = (entityId,subElement="WHOLE")=>({target:"ENTITY",entityId,subElement});
  const refs = {
    LENGTH:[ref("x")], DISTANCE:[ref("x","END"),ref("y","END")],
    HORIZONTAL_DISTANCE:[ref("y","END"),ref("x","END")],
    VERTICAL_DISTANCE:[ref("x","END"),ref("y","END")],
    MAJOR_RADIUS:[ref("oval")], MINOR_RADIUS:[ref("oval")],
    RADIUS:[ref("circle")], DIAMETER:[ref("circle")], ANGLE:[ref("x"),ref("y")],
  };
  const definition = (kind,point)=>({id:kind,kind,references:refs[kind],value:42,unit:kind==="ANGLE"?"deg":"mm",
    labelPosition:point && {x:point[0],y:point[1]}});
  const layout = (kind,point)=>buildSketchConstraintLayout(definition(kind,point),entities);
  for (const offset of [0, .001, -.001, -300]) {
    const dimension = layout("LENGTH",[35,offset]);
    assert.deepEqual(dimension.label.position,[35,offset]);
    assert.deepEqual(dimension.segments[2],[[0,offset],[80,offset]]);
  }
  for (const [x,tip] of [[-10,0],[100,80]]) {
    const {segments,label}=layout("LENGTH",[x,2]);
    assert.deepEqual(label.position,[x,2]);
    assert.deepEqual(segments[2],[[0,2],[80,2]]);
    assert.deepEqual(segments.at(-1),[[tip,2],[x,2]]);
    assert.deepEqual(segments.filter(s=>s.screenAnchor).map(s=>s[0][0]),[0,0,80,80]);
  }
  for (const kind of Object.keys(refs)) {
    if (kind==="ANGLE") continue;
    for (const point of [undefined,[20,.1],[-400,200]]) {
      const {segments,label} = layout(kind,point);
      const [x,y] = label.position;
      assert(segments.some(([[ax,ay],[bx,by]])=>{
        const dx=bx-ax,dy=by-ay;
        return Math.abs(dx*(y-ay)-dy*(x-ax))<1e-8 && (x-ax)*(x-bx)+(y-ay)*(y-by)<1e-8
          && Math.abs(dx*label.direction[1]-dy*label.direction[0])<1e-8;
      }),kind+" text center and baseline follow a leader");
    }
  }
  for (const point of [[0,0],[.001,.001],[10,-5],[-2,20]]) {
    const {label,segments}=layout("ANGLE",point);
    const [x,y]=label.position;
    assert(x>=-1e-10 && y>=-1e-10);
    assert(Math.abs(Math.hypot(x,y)-Math.hypot(...point))<1e-10);
    assert(Math.abs(Math.hypot(...segments[0][1])-Math.hypot(...point))<1e-10);
    assert(Math.abs(x*label.direction[0]+y*label.direction[1])<1e-10);
  }
  const camera=new T.OrthographicCamera(-80,80,60,-60,.1,1000);
  camera.position.z=100;
  for (const [kind,point] of [["LENGTH",[30,.5]],["ANGLE",[20,20]],["DIAMETER",[10,0]],["RADIUS",[20,0]]]) {
    const group=makeSketchConstraintRenderable(definition(kind,point),entities,([x,y])=>new T.Vector3(x,y,0),{width:800,height:600});
    const label=group.children.find(o=>o.userData.sketchDimensionLabel);
    const line=group.children.find(o=>o.material.userData.sketchDimensionLeader);
    const g=line.geometry;
    for (const zoom of [1,3,.75]) {
      camera.zoom=zoom;camera.updateProjectionMatrix();
      updateScreenLines(group,camera,800,600);
      const edges=[];
      for (let i=0;i<g.instanceCount;i++) {
        const [a,b]=["instanceStart","instanceEnd"].map(attr=>label.worldToLocal(new T.Vector3().fromBufferAttribute(g.getAttribute(attr),i)));
        for (const p of [a,b]) if (Math.abs(p.y)<.5 && Math.abs(Math.abs(p.x)-.5)<1e-4) edges.push(Math.sign(p.x));
        for (const t of [0,.25,.5,.75,1]) {
          const p=a.clone().lerp(b,t);
          assert(Math.max(Math.abs(p.x),Math.abs(p.y))>.4999,kind+" never crosses its text");
        }
      }
      assert.deepEqual(edges.sort(),[-1,1],kind+" has a break exactly as wide as the text plus padding");
    }
  }
} finally { await server.close(); }

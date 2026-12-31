import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import * as geom from "../js/geometry.js";
import { jointContext, wallOutline, wallClearLength } from "../js/geometry.js";
import { createWallBuildKeys } from "../js/core/wall_build_key.js";
import { wallInkAll, wallInk } from "../js/wall_ink.js";
import { bevelEnd, branchEnd } from "../js/wall_junctions.js";
import { wallCoresAt, ownedCoreSolids } from "../js/wall_cores.js";
import { classifyOpeningCut, topFaceTriangles } from "../js/wall_cut.js";
import { ensureWallTypes, normalizeWall, wallMainLayer, wallLayerBands } from "../js/wall_types.js";
import { jointCuts } from "../js/wall_dependencies.js";
import { polygonDifferenceArea as area } from "../js/polygon_area.js";
import { roomClearArea } from "../js/room_area.js";
import { roomMeasurements, measureRoom } from "../js/room_summary.js";
import { liveClearances } from "../js/measure_cache.js";
import { measureSides } from "../js/measure.js";
import { roomBevels } from "../js/room_clear_shape.js";
import { snapshotNodes } from "../js/constraint_engine.js";
import { planIndex } from "../js/spatial_index.js";
import { sheetSnapshot } from "../js/drawing_snapshot.js";
import { dimensionGeometry } from "../js/drawing_sheet.js";
import * as THREE from "../vendor/three/three.core.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function harness(file,names,args,body) {
  const src=moduleSource(file);
  return Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+"\n"+body)(...Object.values(args));
}
const shared={...geom,S,bevelEnd,branchEnd};
const records=harness("js/interaction.js",["wallBoxOf","includeWallTips","planIndexRecords"],
  {...shared,fin:Number.isFinite,layerOpen:()=>true},"return planIndexRecords");
const noop=()=>{};
function builder(layers) {
  const args={...shared,THREE,classifyOpeningCut,clamp:THREE.MathUtils.clamp,
    frameSpec:()=>({jamb:0,head:0,depth:0}),localBox:noop,wallCoresAt,ownedCoreSolids,wallMainLayer,topFaceTriangles,
    CAP_COLORS:{white:0xffffff},normalizeWall:noop,wallThickness:w=>w.thickness,paintRoughness:()=>.9,
    wallLayerBands:layers || (w=>[{start:-w.thickness/2,end:w.thickness/2,material:"brick"}]),
    mepXray:()=>false,MAT_PROPS:{},wallBandFinish:()=>new THREE.MeshBasicMaterial(),
    addAutoSkirting:noop,addWallFraming:noop,scene:{doors:[]},phaseWalls:()=>S.walls,
    wallBuildArgs:{},wholeWallTexture:noop,stubRoot:new THREE.Group(),seeStubs:new WeakMap(),STUB_HEIGHT:40};
  return harness("js/view3d.js",["buildStraightWall","straightWallCuts","straightOpeningFrames",
    "clippedBandShape","uprightUvs","relMatrix","addWallCaps","addWallCores","stubFor"],args,`
    let structureRoot=new THREE.Group(), CUT_CAP_PLACE, height=0;
    function set_structureRoot(v){structureRoot=v}
    function set_stubBuildH(v){height=v}
    function cutH(){return height || Infinity}
    function clipBelow(){}
    const buildWall=buildStraightWall;
    return {stubFor,build(w,ctx){
      buildStraightWall(w,0xffffff,null,ctx);
      return structureRoot.children.at(-1);
    }};`);
}
function mesh(group) {
  group.updateMatrixWorld(true);
  const tops=[],caps=[],cores=[];
  group.traverse(m=>{
    if (!m.geometry) return;
    const pos=m.geometry.attributes.position;
    for (let i=0;i<pos.count;i+=3) {
      const tri=[i,i+1,i+2].map(j=>new THREE.Vector3().fromBufferAttribute(pos,j).applyMatrix4(m.matrixWorld));
      if (tri.every(v=>v.y>0 && Math.abs(v.y-tri[0].y)<.001)) {
        const points=tri.map(({x,z})=>({x,z}));
        (m.userData.wallCap ? caps:tops).push(points);
        if (m.userData.wallLayer?.core) cores.push(points);
      }
    }
  });
  return {tops,caps,cores};
}
function build(api,previous=new Map()) {
  const key=createWallBuildKeys(S), ctx=jointContext(), groups=new Map();
  for (const w of S.walls) {
    const k=key(w,{}), old=previous.get(w);
    groups.set(w,old?.k===k ? old : {k,group:api.build(w,ctx)});
  }
  return groups;
}
function same(a,b) {
  for (const d of [area(a,b),area(b,a)]) assert.ok(d!=null && d<.001,"difference in cm² "+d);
}
function plan(xs,turn=false) {
  S.nodes=[[0,100],...[0,...xs].map(x=>[x,0]),...(turn?[[xs.at(-1),-120]]:[])].map(([x,z])=>({x,z}));
  S.walls=S.nodes.slice(1).map((_,i)=>({id:i+1,a:i,b:i+1,height:270,thickness:20,dimSide:1,
    layers:[{material:"brick",thickness:20}]}));
  Object.assign(S,{openings:[],items:[],roomMeta:{},slabOpenings:[],interiorDims:true});
}
test("a displaced seam cannot put brick into a passage on the next piece",()=>{
  plan([1,2,3,4,5,6,7,8,9,10,150]);
  const host=S.walls.at(-1);
  S.openings=[{wall:host.id,type:"passage",s:41,width:80,height:270,sill:0}];
  const tops=[...build(builder()).values()].flatMap(({group})=>mesh(group).tops);
  const hole=[[11,-10],[91,-10],[91,10],[11,10]].map(([x,z])=>({x,z}));
  assert.ok(!tops.some(p=>geom.pointInPoly(11.25,6,p)));
  assert.ok(Math.abs(area([hole],tops)-1600)<.001);
  const historic={...jointContext(),historic:true};
  for (const w of S.walls) assert.deepEqual(wallOutline(w),wallOutline(w,undefined,historic));
});

test("moving the far cut of a short arm invalidates its neighbour's Three.js patch",()=>{
  plan([]);
  S.nodes=[[0,0],[0,-100],[30,0],[30,-100],[-100,-100],[100,100]].map(([x,z])=>({x,z}));
  S.walls=[[0,1,30],[0,2,30],[2,3,30],[0,4,20],[0,5,20]].map(([a,b,thickness],i)=>
    ({id:i+1,a,b,thickness,height:270,layers:[{material:"brick",thickness}]}));
  for (const w of S.walls) normalizeWall(w,S);
  const api=builder(), prev=build(api);
  S.nodes[3].z=25;
  const incremental=build(api,prev), fresh=build(api);
  const tops=groups=>[...groups.values()].flatMap(({group})=>mesh(group).tops);
  same(tops(incremental),tops(fresh));
  assert.ok(tops(incremental).some(p=>geom.pointInPoly(25.25,2,p)));
  assert.notEqual(prev.get(S.walls[0]).k,incremental.get(S.walls[0]).k);
});

test("a high window reached by either end of a seam or bevel refuses the joint as a whole",()=>{
  for (const bridge of [false,true]) for (const reverse of [false,true]) {
    plan(bridge ? [4,150] : [2,4,6,8,10,150]);
    if (bridge) {
      S.nodes[2].z=-4;
      S.nodes[3].z=-4;
    }
    const w=S.walls.at(-1);
    if (reverse) [w.a,w.b]=[w.b,w.a];
    const historic={...jointContext(),historic:true};
    const before=S.walls.map(w=>wallOutline(w,undefined,historic));
    assert.notDeepEqual(S.walls.map(w=>wallOutline(w)),before);
    const hole={wall:w.id,type:"window",s:reverse ? geom.wallGeom(w).L-21:21,width:40,height:20,sill:200};
    S.openings.push(hole);
    assert.deepEqual(S.walls.map(w=>wallOutline(w)),before);
    hole.s=75;
    assert.notDeepEqual(S.walls.map(w=>wallOutline(w)),before);
  }
});

test("seeded runs and bevels add no material inside the full width of an opening",t=>{
  let seed=53119;
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const count=Number(process.env.WALL_SEARCH_COUNT || 60);
  let collisions=0, accepted=0;
  for (let i=0;i<count;i++) {
    const bevel=i%2, dir=rand()<.5 ? 1:-1, len=1+rand()*13;
    const splits=bevel ? 1:1+i%10;
    plan([...Array.from({length:splits},(_,j)=>len*(j+1)/splits),160]);
    S.nodes[0].x=rand()*150-75;
    if (bevel) S.nodes[2].z=S.nodes[3].z=-dir*(1+rand()*12);
    const width=12+rand()*23;
    for (const w of S.walls) {
      w.thickness=w.layers[0].thickness=bevel && i%3 ? 8+rand()*23:width;
      if (rand()<.5) [w.a,w.b]=[w.b,w.a];
    }
    const host=i%3===0 ? S.walls[0]:i%3===1 ? S.walls.at(-1):S.walls[1+Math.floor(rand()*splits)];
    const g=geom.wallGeom(host), atStart=host===S.walls[0] ? host.a===1:host.a<host.b;
    const size=Math.min(g.L*.48,20+rand()*55), near=rand()*Math.min(g.L-size,25);
    const s=atStart ? near+size/2:g.L-near-size/2;
    S.openings=[{wall:host.id,s,width:size,type:i%4?"window":"passage",height:i%4?30:270,sill:i%4?95:0}];
    const h=host.thickness/2;
    const hole=[[-1,-h],[1,-h],[1,h],[-1,h]].map(([sign,d])=>{
      const x=s+sign*size/2;
      return {x:g.a.x+x*g.ux-d*g.uz,z:g.a.z+x*g.uz+d*g.ux};
    });
    // The builder clips the host. Compare the union of all other
    // bodies, so a gain cannot be cancelled by a loss elsewhere.
    const other=ctx=>S.walls.filter(w=>w!==host).map(w=>wallOutline(w,undefined,ctx));
    const old=other({...jointContext(),historic:true}), next=other(jointContext());
    if (JSON.stringify(old)!==JSON.stringify(next)) accepted++;
    const delta=area([hole],old)-area([hole],old.concat(next));
    if (delta>1e-6) {
      if (!collisions) t.diagnostic(JSON.stringify({i,delta,nodes:S.nodes,walls:S.walls,hole:S.openings}));
      collisions++;
    }
  }
  t.diagnostic(JSON.stringify({count,accepted,collisions}));
  assert.ok(accepted>0);
  assert.equal(collisions,0);
});

test("ink follows a moved arc centre even when its node id is unchanged",()=>{
  plan([]);
  S.nodes=[{x:0,z:0},{x:100,z:0},{x:50,z:50}];
  const w=S.walls[0];
  w.geometry={type:"arc",center:2};
  wallInkAll(S.walls);
  S.nodes[2].z=100;
  assert.deepEqual(wallInkAll(S.walls).get(w),wallInk(w));
});

test("ink follows an arc's radius, however the arc is written",()=>{
  plan([]);
  S.nodes=[{x:0,z:0},{x:100,z:0}];
  const w=S.walls[0];
  Object.assign(w,{geometryType:"arc",radius:100});
  const before=wallInkAll(S.walls).get(w);
  w.radius=60;
  const after=wallInkAll(S.walls).get(w);
  assert.deepEqual(after,wallInk(w));
  assert.notDeepEqual(after,before);
});

test("a branch at a T cannot put brick into a passage of the wall it meets",()=>{
  plan([]);
  S.nodes=[[-200,0],[0,0],[3,0],[5,-8],[200,-8],[0,-200]].map(([x,z])=>({x,z}));
  S.walls=[[0,1,20],[1,2,10],[2,3,10],[3,4,10],[1,5,20]].map(([a,b,thickness],i)=>
    ({id:i+1,a,b,thickness,height:270,layers:[{material:"brick",thickness}]}));
  for (const w of S.walls) normalizeWall(w,S);
  const historic={...jointContext(),historic:true};
  const before=S.walls.map(w=>wallOutline(w,undefined,historic));
  assert.notDeepEqual(S.walls.map(w=>wallOutline(w)),before,"without an opening the branch follows the bevel");
  S.openings=[{wall:1,type:"passage",s:156,width:80,height:270,sill:0}];
  assert.deepEqual(S.walls.map(w=>wallOutline(w)),before);
  S.openings[0].s=60;
  assert.notDeepEqual(S.walls.map(w=>wallOutline(w)),before,"an opening further along changes nothing");
});

test("the sheet measures the original face meetings independent of the physical join",()=>{
  plan([5,105]);
  S.nodes=[[-100,0],[0,0],[5,5],[105,5]].map(([x,z])=>({x,z}));
  S.walls.forEach((w,i)=>w.thickness=w.layers[0].thickness=[30,10,20][i]);
  const lengths=S.walls.map(w=>wallClearLength(w));
  for (const join of [undefined,{a:"through"}]) {
    S.walls[1].join=join;
    const {texts}=dimensionGeometry(sheetSnapshot().wallPolys,{off1:60,off2:110,gap:8,over:8,tick:6,textOff:8});
    const top=texts.filter(t=>t.along==="x" && t.dir===-1);
    assert.deepEqual(top.slice(0,-1).map(t=>+t.len.toFixed(2)),[92.07,6.61,3.39,102.93]);
    assert.deepEqual(S.walls.map(w=>wallClearLength(w)),lengths);
  }
});

test("seeded three to five arm joints keep every wall and node read by the mesh in its key",t=>{
  let seed=5302;
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const count=Number(process.env.WALL_SEARCH_COUNT || 36), api=builder(wallLayerBands);
  let missing=0, patches=0;
  for (let i=0;i<count;i++) {
    plan([]);
    S.nodes=[{x:0,z:0}];
    S.walls=[];
    const arms=3+i%3, rotation=rand()*Math.PI;
    for (let j=0;j<arms;j++) {
      let a=0, angle=rotation+(j+rand()*.45)*2*Math.PI/arms;
      for (let k=0;k<(j===0 ? 1:2+i%3);k++) {
        const p=S.nodes[a], b=S.nodes.length, len=(j ? 12:180)+rand()*110;
        S.nodes.push({x:p.x+len*Math.cos(angle),z:p.z+len*Math.sin(angle)});
        const thickness=7+Math.floor(rand()*27);
        const w={id:b,a,b,thickness,height:270,dimSide:1,layers:[{thickness,material:"brick"}]};
        if (!j && i%2) w.layers=[{thickness:2,material:"plaster"},{thickness:thickness-2,material:"brick"}];
        if (rand()<.5) [w.a,w.b]=[w.b,w.a];
        S.walls.push(w);
        a=b;
        angle+=(rand()-.5)*Math.PI;
      }
    }
    const walls=new Set(), nodes=new Set();
    const watch=(value,log,id)=>new Proxy(value,{get(o,k){log.add(id);return o[k];}});
    S.nodes=S.nodes.map((p,n)=>watch(p,nodes,n));
    S.walls=S.walls.map(w=>watch(w,walls,w.id));
    ensureWallTypes(S);
    const w=S.walls[0], context=jointContext();
    // Index the component once, as a pass does. Do not warm the builder
    // or its guard decisions with a previous build of the target.
    jointCuts(context,undefined,w.a);
    const sharedContext=jointContext();
    const entries=JSON.parse(createWallBuildKeys(S,sharedContext)(w,{}))[0].map(v=>JSON.parse(v));
    const key=entries.map(([a])=>a);
    const ids=new Set(key.map(a=>a.id)), ends=new Set(key.flatMap(a=>[a.a,a.b]));
    walls.clear(); nodes.clear();
    const group=api.build(w,context);
    const outside=[...[...walls].filter(id=>!ids.has(id)),...[...nodes].filter(n=>!ends.has(n))];
    // In the shared pass even the coordinates must be present for each
    // node the builder reads. An empty patch is already known there.
    const coordinates=new Set(entries.filter(e=>e.length>=3).flatMap(([a])=>[a.a,a.b]));
    walls.clear(); nodes.clear();
    api.build(w,sharedContext);
    outside.push(...[...nodes].filter(n=>!coordinates.has(n)),...[...walls].filter(id=>!ids.has(id)));
    if (outside.length) {
      if (!missing) t.diagnostic(JSON.stringify({i,outside,key:[...ids],reads:[...walls]}));
      missing++;
    }
    assert.ok(group.children.some(m=>m.userData.wallCap));
    if (group.children.some(m=>m.userData.wallLayer?.core)) patches++;
  }
  t.diagnostic(JSON.stringify({count,missing,patches}));
  assert.equal(missing,0);
});

test("M111: reusing straight Three.js walls after moving the distant corner leaves no 46 cm² hole",()=>{
  plan([2,4,6,8,10,30]);
  const api=builder(), old=build(api);
  S.nodes[0].x=-100;
  const tops=groups=>[...groups.values()].flatMap(({group})=>mesh(group).tops);
  same(tops(build(api,old)),tops(build(api)));
});
test("M111: ink on every split follows a remote endpoint edit",()=>{
  plan([2,4,6,8,10,30]);
  wallInkAll(S.walls);
  S.nodes[0].x=-100;
  const ink=wallInkAll(S.walls);
  for (const w of S.walls) assert.deepEqual(ink.get(w),wallInk(w));
});

test("seeded runs through eight splits agree with a cold build from either corner",()=>{
  let seed=111;
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const api=builder(), query=()=>planIndex.queryBox(-500,-500,500,500,["wall"]);
  planIndex.setSource(records);
  for (let i=0;i<24;i++) {
    let x=0;
    const splits=Array.from({length:1+i%8},()=>x+=1+rand()*2);
    if (i%2) splits.reverse().forEach((p,j)=>{splits[j]=50-p;});
    plan([...splits,50],true);
    const first=S.walls[0],last=S.walls.at(-1);
    const remote=S.nodes[i%2 ? last.b:first.a];
    // Add a three-arm joint to the far end to exercise nonempty 3D
    // core patches as well as the ordinary two-wall mitres.
    const far=i%2 ? first.a:last.b;
    const sign=i%2 ? 1:-1;
    for (const [deg,width] of [[40,20],[138,7]]) {
      const r=deg*Math.PI/180, b=S.nodes.length;
      S.nodes.push({x:S.nodes[far].x+100*Math.cos(r),z:S.nodes[far].z+sign*100*Math.sin(r)});
      S.walls.push({...first,id:b,a:far,b,thickness:width,layers:[{material:"brick",thickness:width}]});
    }
    for (const w of S.walls) if (rand()<.5) [w.a,w.b]=[w.b,w.a];
    // A real room exercises the full-project solid index. Keep its ring
    // disconnected so a local edit must still allow reuse of its walls.
    const n=S.nodes.length;
    S.nodes.push(...[[-300,-300],[300,-300],[300,300],[-300,300]].map(([x,z])=>({x,z})));
    for (let j=0;j<4;j++) S.walls.push({...first,id:100+j,a:n+j,b:n+(j+1)%4});
    const room=geom.detectRooms()[0];
    const probe={id:"probe",type:"box",x:25,z:60,w:10,d:10,h:30,rot:0};
    S.items=[probe];
    S.measureTarget=null;
    S.measureWalls=[];
    liveClearances(probe);
    roomMeasurements(S,room);
    roomClearArea(S,room);
    planIndex.invalidate(); query(); wallInkAll(S.walls); snapshotNodes();
    const prev=build(api);
    for (const w of S.walls) if (w.id<100) api.stubFor(prev.get(w).group,{});
    remote.x+=(i%2 ? 1:-1)*(50+80*rand());
    planIndex.invalidate();
    const incremental=build(api,prev), fresh=build(api);
    const ink=wallInkAll(S.walls), lengths=snapshotNodes().clear;
    const boxes=query(), cold=records("structure").filter(r=>r.kind==="wall");
    assert.deepEqual(boxes.sort((a,b)=>a.ord-b.ord),cold);
    const shapes=roomBevels(S,S.walls);
    assert.deepEqual(roomMeasurements(S,room),measureRoom(S,room));
    assert.deepEqual(liveClearances(probe).hits,measureSides(probe,{target:"nearest",wallIds:[]}));
    assert.deepEqual(roomClearArea(S,room),roomClearArea({...S},room));
    let cores=0;
    for (const w of S.walls) {
      assert.deepEqual(ink.get(w),wallInk(w));
      assert.equal(lengths[w.id],wallClearLength(w));
      const shape=shapes.get(w);
      if (shape) for (const end of ["a","b"]) {
        const cut=shape[end];
        if (cut?.run) for (const side of [-1,1])
          assert.ok(wallOutline(w).some(p=>Math.hypot(p.x-cut[side].x,p.z-cut[side].z)<1e-6));
      }
      const a=incremental.get(w), b=fresh.get(w);
      if (w.id>=100) assert.equal(a,prev.get(w));
      else assert.notEqual(a.k,prev.get(w).k);
      const actual=mesh(a.group), expected=mesh(b.group);
      assert.ok(actual.caps.length);
      cores+=actual.cores.length;
      assert.deepEqual(actual,expected);
      assert.deepEqual(mesh(api.stubFor(a.group,{})),mesh(api.stubFor(b.group,{})));
    }
    assert.ok(cores>0);
  }
});

test("normalised caches follow edits through short splits on both sides of a T",()=>{
  let seed=110111;
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const api=builder();
  planIndex.setSource(records);
  for (let count=2;count<=8;count++) {
    const width=12/count;
    const xs=Array.from({length:count},(_,j)=>(j+1)*width+(j<count-1 ? (rand()-.5)*.3:0));
    plan(xs,true);
    const n=1+Math.floor(count/2), first=S.walls[0], last=S.walls.at(-1);
    S.nodes.push({x:S.nodes[n].x,z:90});
    S.walls.push({...first,id:80,a:n,b:S.nodes.length-1,thickness:7,layers:[{material:"brick",thickness:7}]});
    for (const w of S.walls) {
      if (rand()<.5) [w.a,w.b]=[w.b,w.a];
      normalizeWall(w,S);
    }
    const start=S.nodes.length;
    S.nodes.push(...[[-200,-200],[200,-200],[200,200],[-200,200]].map(([x,z])=>({x,z})));
    for (let i=0;i<4;i++) S.walls.push({...first,id:100+i,a:start+i,b:start+(i+1)%4});
    const room=geom.detectRooms()[0];
    const probe={id:"probe",type:"box",x:25,z:60,w:10,d:10,h:30,rot:0};
    S.items=[probe];
    assert.ok(bevelEnd(first,1,undefined,jointContext())?.run);
    let prev=build(api);
    const query=()=>planIndex.queryBox(-500,-500,500,500,["wall"]).sort((a,b)=>a.ord-b.ord);
    liveClearances(probe);
    roomMeasurements(S,room);
    roomClearArea(S,room);
    planIndex.invalidate(); query(); wallInkAll(S.walls); snapshotNodes();
    const side=count%2 ? first:last, outer=count%2 ? 0:count+2;
    const away=side.a===outer;
    const hole={wall:side.id,type:"passage",width:15,overlapL:15,height:270,s:away ? geom.wallGeom(side).L-7.5:7.5};
    for (const edit of [
      ()=>S.openings.push(hole),
      ()=>hole.s=50,
      ()=>S.openings.length=0,
      ()=>side.height=170,
      ()=>side.height=270,
      ()=>side.phase="existing",
      ()=>side.phase="new",
      ()=>S.nodes[outer].x+=count%2 ? -75:75,
    ]) {
      edit();
      planIndex.invalidate();
      const inc=build(api,prev), cold=build(api);
      const ink=wallInkAll(S.walls), lengths=snapshotNodes().clear;
      assert.deepEqual(query(),records("structure").filter(r=>r.kind==="wall"));
      assert.deepEqual(roomMeasurements(S,room),measureRoom(S,room));
      assert.deepEqual(roomClearArea(S,room),roomClearArea({...S},room));
      assert.deepEqual(liveClearances(probe).hits,measureSides(probe,{target:"nearest",wallIds:[]}));
      const shapes=roomBevels(S,S.walls);
      for (const w of S.walls) {
        const a=inc.get(w), b=cold.get(w);
        if (w.id>=100) assert.equal(a,prev.get(w));
        assert.deepEqual(mesh(a.group),mesh(b.group));
        assert.deepEqual(mesh(api.stubFor(a.group,{})),mesh(api.stubFor(b.group,{})));
        assert.deepEqual(ink.get(w),wallInk(w));
        assert.equal(lengths[w.id],wallClearLength(w));
        const ctx=jointContext();
        for (const end of ["a","b"]) {
          const cut=bevelEnd(w,w[end],undefined,ctx) || branchEnd(w,w[end],undefined,ctx);
          assert.deepEqual(shapes.get(w)?.[end] ?? null,cut);
        }
      }
      prev=inc;
    }
  }
});

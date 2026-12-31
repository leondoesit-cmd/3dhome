import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import * as geom from "../js/geometry.js";
import { wallOutline, wallBandOutline, jointContext, wallClearLength } from "../js/geometry.js";
import { ownedCores, wallCoresAt } from "../js/wall_cores.js";
import { bevelEnd, branchEnd } from "../js/wall_junctions.js";
import { roomClearArea } from "../js/room_area.js";
import { activeFloorArea } from "../js/area_snapshot.js";
import * as THREE from "../vendor/three/three.core.js";
import { wallInk } from "../js/wall_ink.js";
import { polygonDifferenceArea as area } from "../js/polygon_area.js";
import { drawingSnapshot, sheetSnapshot } from "../js/drawing_snapshot.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

// A 3:4 turn cuts 2 cm off one face of an 8 cm wall. The cross wall
// reaches the opposite tip exactly. The two run pieces tile one trapezoid.
function plan(length, mirror=1, angle=0, reverse=0) {
  const c=Math.cos(angle), s=Math.sin(angle);
  const p=([x,z])=>({x:c*x-s*z*mirror,z:s*x+c*z*mirror});
  S.nodes=[[-80,0],[0,0],[length,0],[length+48,64],[0,-80]].map(p);
  S.walls=[[0,1,8],[1,2,8],[2,3,8],[1,4,2*(length+2)]].map(([a,b,thickness],i)=>{
    if (reverse & (1<<i)) [a,b]=[b,a];
    return {id:i+1,a,b,thickness,height:270};
  });
  Object.assign(S,{interiorDims:true,openings:[],items:[],roomMeta:{},slabOpenings:[]});
  const x=length+2;
  const run=[[-80,4],[length-2,4],[x,-4],[-80,-4]].map(p);
  const turn=[[length-2,4],[length+44.8,66.4],[length+51.2,61.6],[x,-4]].map(p);
  const branch=[[x,-4],[x,-80],[-x,-80],[-x,-4]].map(p);
  return {walls:S.walls,run,turn,target:[run,turn,branch]};
}
function sameSolid(polys,target,tol=1e-6) {
  const gap=area(target,polys), excess=area(polys,target);
  const overlap=polys.reduce((sum,p)=>sum+area([p]),0)-area(polys);
  assert.ok(gap<tol && excess<tol && Math.abs(overlap)<tol,JSON.stringify({gap,excess,overlap}));
}
function bodies(walls,atHeight) {
  const context=jointContext();
  return walls.flatMap(w=>[wallOutline(w,atHeight,context),...ownedCores(w,atHeight,context).map(c=>c.points)]);
}
test("a short split run and the turning wall share the whole mitre in either direction",()=>{
  for (const length of [1.2,.5,.95,1,2,2.1,3,6]) for (const mirror of [1,-1]) for (let r=0;r<16;r++) {
    const {walls,run,turn,target}=plan(length,mirror,r*.37,r);
    const before=JSON.stringify([S.nodes,walls]);
    sameSolid(bodies(walls.slice(0,2)),[run]);
    sameSolid([wallOutline(walls[2])],[turn]);
    sameSolid(bodies(walls),target);
    assert.equal(JSON.stringify([S.nodes,walls]),before);
  }
});

test("ink, both sheets, layer bands and picking agree at the borrowed cut",()=>{
  const {walls,target}=plan(1), [back,piece,turn]=walls;
  sameSolid(walls.map(w=>wallInk(w).outline),target);
  sameSolid(drawingSnapshot().walls,target);
  sameSolid(sheetSnapshot().walls.flatMap(w=>w.bands.map(b=>b.poly)),target);
  sameSolid(walls.flatMap(w=>[[-1,.25],[.25,1]].map(([a,b])=>{
    const q=wallBandOutline(w,a*w.thickness/2,b*w.thickness/2);
    return q.points || [q.a0,q.b0,q.b1,q.a1];
  })),target);
  const args={...geom,S,layerRank:()=>1,hiddenSets:()=>({walls:{}}),tolCm:()=>.01,
    nearRecs:()=>walls.map(ref=>({ref}))};
  const hit=Function(...Object.keys(args),sourceFunctionText(moduleSource("js/interaction.js"),"hitWall")+
    "\nreturn hitWall")(...Object.values(args));
  assert.equal(hit(2.7,-3.8),piece);
  assert.equal(hit(-.5,3.8),turn);
  assert.equal(hit(-3,3.8),back);
  assert.equal(wallClearLength({...turn,dimSide:1}),78);
  assert.equal(wallClearLength({...turn,dimSide:-1}),82);
  assert.equal(wallClearLength({...turn,dimSide:0}),80);
});

test("only an uninterrupted matching assembly can supply material past the split",()=>{
  for (const change of [
    ([w])=>w.height=190,
    ([w])=>w.thickness=10,
    ([w])=>w.layers=[{thickness:8,material:"glass"}],
    ([w])=>Object.assign(w,{loc:"face",dimSide:1}),
    ()=>S.nodes[0].z=.01,
    ([w])=>w.join={b:"butt"},
  ]) {
    const {walls}=plan(1);
    change(walls);
    assert.equal(bevelEnd(walls[1],2,undefined,jointContext()),null);
    assert.equal(wallOutline(walls[1])[1].x,1-.8);
  }
  // A full-height void takes the backing arm out of the joint, leaving
  // the two turns of an ordinary bevel.
  plan(1);
  S.openings.push({wall:1,s:75,width:10,height:270});
  assert.equal(bevelEnd(S.walls[1],2,undefined,jointContext()).bridge,true);
  const {walls:[back,piece,turn]}=plan(1);
  Object.assign(turn,{height:120,join:{a:"mitre"}});
  assert.deepEqual(wallOutline(piece,0).slice(1,3),[{x:-1,z:4},{x:3,z:-4}]);
  assert.deepEqual(wallOutline(piece,121).map(p=>p.x),[0,1,1,0]);
  assert.deepEqual(wallOutline(back,121).map(p=>p.x),[-80,0,0,-80]);
});

test("a room containing the split run subtracts the same solid as the plan",()=>{
  const {walls,target}=plan(.75);
  S.nodes.push(...[[-150,-150],[150,-150],[150,150],[-150,150]].map(([x,z])=>({x,z})));
  for (let i=0;i<4;i++) walls.push({id:5+i,a:5+i,b:5+(i+1)%4,thickness:10,height:270});
  const room=geom.detectRooms()[0], expected=(290*290-area(target))/10000;
  for (const value of [roomClearArea(S,room).area,activeFloorArea().entries[0].area])
    assert.ok(Math.abs(value-expected)<1e-8, `${value} vs ${expected}`);
});

test("straight and sampled 3D layers tile a run even below the usual 1 cm cutoff",()=>{
  const root=new THREE.Group(), noop=()=>{}, layers=[{start:-4,end:1},{start:1,end:4}];
  const args={...geom,THREE,S,bevelEnd,branchEnd,wallCoresAt,structureRoot:root,
    normalizeWall:noop,wallThickness:w=>w.thickness,cutH:()=>Infinity,paintRoughness:()=>.9,
    mepXray:()=>false,MAT_PROPS:{},wallLayerBands:()=>layers,wallBandFinish:()=>new THREE.MeshBasicMaterial(),
    addWallCores:noop,addAutoSkirting:noop,addWallFraming:noop,addWallCaps:noop};
  const src=moduleSource("js/view3d.js");
  const names=["buildStraightWall","straightWallCuts","straightOpeningFrames","clippedBandShape","uprightUvs",
    "sampledPrismGeometry","sampledEndCorners"];
  const api=Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+
    "\nreturn {buildStraightWall,sampledPrismGeometry}")(...Object.values(args));
  function top(geo,y,group) {
    const p=geo.attributes.position, tris=[];
    for (let i=0;i<p.count;i+=3) {
      const tri=[i,i+1,i+2].map(j=>new THREE.Vector3().fromBufferAttribute(p,j));
      if (tri.every(v=>Math.abs(v.y-y)<.001))
        tris.push(tri.map(v=>group ? v.applyMatrix4(group.matrix) : v));
    }
    return tris;
  }
  for (const length of [.5,1.5]) for (const reverse of [0,7]) {
    const {walls,run}=plan(length,1,0,reverse), context=jointContext(), sampled=[], straight=[];
    for (const w of walls.slice(0,2)) {
      api.buildStraightWall(w,0xffffff,null,context);
      const group=root.children.at(-1);
      assert.equal(group.userData.wall,w);
      group.updateMatrix();
      for (const m of group.children) straight.push(...top(m.geometry,270,group));
      const L=geom.wallGeom(w).L;
      for (const {start,end} of layers) for (const [a,b] of [[0,L/2],[L/2,L]]) {
        const geo=api.sampledPrismGeometry(w,a,b,start,end,0,0,110,110,context);
        if (geo) sampled.push(...top(geo,110));
      }
    }
    sameSolid(straight,[run],.001);
    sameSolid(sampled,[run],.001);
  }
});

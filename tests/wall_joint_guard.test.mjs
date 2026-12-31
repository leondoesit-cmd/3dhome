import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import * as geom from "../js/geometry.js";
import { jointContext, wallOutline, wallBandOutline, pointInPoly } from "../js/geometry.js";
import { bevelEnd, branchEnd, junctionRole } from "../js/wall_junctions.js";
import { ownedCores } from "../js/wall_cores.js";
import { createSpatialIndex } from "../js/spatial_index.js";
import { polygonDifferenceArea as area } from "../js/polygon_area.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function plan(nodes,widths,mask=0) {
  S.nodes=nodes.map(([x,z])=>({x,z}));
  S.openings=[];
  return S.walls=widths.map((t,i)=>{
    let [a,b,thickness]=Array.isArray(t)?t:[i,i+1,t];
    if (mask & (1<<i)) [a,b]=[b,a];
    return {a,b,thickness,height:270,id:i+1};
  });
}
function solid(ctx=jointContext()) {
  return S.walls.flatMap(w=>[wallOutline(w,undefined,ctx),...ownedCores(w,undefined,ctx).map(c=>c.points)]);
}
function overlap(polys) {
  return polys.reduce((sum,p)=>sum+area([p]),0)-area(polys);
}
function same(actual,expected) {
  for (const diff of [area(actual,expected),area(expected,actual)])
    assert.ok(diff<1e-6,`footprint difference ${diff}`);
}
function bands(w,cuts,ctx) {
  return cuts.slice(1).map((hi,i)=>{
    const b=wallBandOutline(w,cuts[i],hi,undefined,false,ctx);
    return b.points || [b.a0,b.b0,b.b1,b.a1];
  });
}

test("M108: remote bevel and both stations of the local step survive the same end cut",()=>{
  for (const [a,b] of [[10,20],[20,10]]) for (let mask=0;mask<32;mask++) {
    const w=plan([[-100,0],[0,0],[5,0],[55,50],[55,200],[0,-100]],[a,b,b,b,[1,5,30]],mask)[4];
    const ctx=jointContext(), poly=wallOutline(w,undefined,ctx);
    assert.ok(pointInPoly(a<b ? -3 : 3,-7,poly));
    for(const z of [-5,-10]) assert.ok(poly.some(p=>p.x===0 && p.z===z));
    assert.ok(poly.some(p=>p.x>5 && p.x<15 && p.z===-b/2));
    assert.ok(overlap(solid(ctx))<1e-6);
    // The only addition is between the branch's right face, the
    // horizontal face and the 45 degree face, in either step direction.
    const x=5+(Math.SQRT2-1)*b/2;
    const triangle=[{x,z:-b/2},{x:15,z:-b/2},{x:15,z:15-x-b/2}];
    same(solid(ctx),[...solid({...jointContext(),historic:true}),triangle]);
    for(const cuts of [[-15,0,15],[-15,-2,3,15],[-15,15]]) {
      const parts=bands(w,cuts,ctx);
      same(parts,[poly]);
      assert.ok(overlap(parts)<1e-6);
    }
  }
});

test("M109: both corners survive a shared split, independent of storage and endpoint order",()=>{
  const pt=([x,z])=>({x,z});
  const target=[[10,100],[10,10],[22,10],[22,-100],[2,-100],[2,-10],[-10,-10],[-10,100]].map(pt);
  for (let mask=0;mask<16;mask++) {
    plan([[0,100],[0,0],[6,0],[12,0],[12,-100]],[20,20,20,20],mask);
    const a=solid();
    S.walls.reverse();
    const b=solid();
    same(a,b);
    same(a,[target]);
    assert.ok(overlap(a)<1e-6);
    assert.ok(a.some(p=>pointInPoly(-8,-9,p)));
    // Each end now reaches past two splits. The intermediate seam must
    // move with both end cuts, whichever piece is queried first.
    plan([[0,100],[0,0],[4,0],[8,0],[12,0],[12,-100]],[20,20,20,20,20],mask);
    const c=solid();
    S.walls.reverse();
    same(c,solid());
    same(c,[target]);
    assert.ok(overlap(c)<1e-6);
  }
});

test("C82: the spatial records admit a high-zoom pick on the shared continuation tip",()=>{
  const src=moduleSource("js/interaction.js");
  const args={...geom,S,fin:Number.isFinite,layerOpen:()=>true,bevelEnd,branchEnd,createSpatialIndex,KIND_CACHE:{},
    layerRank:()=>1,hiddenSets:()=>({walls:{}}),tolCm:()=>.01};
  const names=["wallBoxOf","includeWallTips","planIndexRecords","kindList","nearRecs","hitWall"];
  const build=Function(...Object.keys(args),names.map(n=>sourceFunctionText(src,n)).join("\n")+
    `\nconst records=planIndexRecords("structure");
    const planIndex=createSpatialIndex(()=>records);
    return {records,hitWall};`);
  for(const mask of [0,7]){
    const [,piece,turn]=plan([[-200,0],[0,0],[5,0],[-168.2051,100]],[20,20,20],mask);
    const {records,hitWall}=build(...Object.values(args));
    assert.equal(hitWall(35,-8),turn);
    for (const w of [piece,turn]) assert.ok(records.find(r=>r.ref===w).maxx>42.32);
  }
});

// Independent face-line construction: every bounded cell of a three-wall
// arrangement lies in a triangle of three lines or between two face pairs.
function boundedFaces(arms) {
  const faces=arms.map(w=>{
    const {a,ux,uz}=geom.wallGeom(w);
    return [-1,1].map(s=>({x:-uz,z:ux,c:ux*a.z-uz*a.x+s*w.thickness/2}));
  });
  function meet(a,b) {
    const d=a.x*b.z-b.x*a.z;
    return Math.abs(d)<1e-9 ? null : {x:(a.c*b.z-b.c*a.z)/d,z:(b.c*a.x-a.c*b.x)/d};
  }
  const cells=[];
  for (const a of faces[0]) for (const b of faces[1]) for (const c of faces[2])
    cells.push([meet(a,b),meet(b,c),meet(c,a)]);
  for (const [i,j] of [[0,1],[1,2],[2,0]]) {
    const [p,q]=faces[i], [r,s]=faces[j];
    cells.push([meet(p,r),meet(q,r),meet(q,s),meet(p,s)]);
  }
  return cells.filter(cell=>cell.every(Boolean));
}

// The baseline uses the original faceShiftAt / tJoinStep path with no
// proposed ends. Compare polygon differences, including the core patches.
function checkJoint(ctx) {
  const old={...jointContext(),historic:true};
  const before=solid(old), after=solid(ctx);
  const changed=JSON.stringify(before)!==JSON.stringify(after);
  if (!changed) {
    assert.deepEqual(after,before);
    return false;
  }
  const tips=[], allowed=[], runs=new Set();
  for (const w of S.walls) {
    const p=wallOutline(w,undefined,ctx), q=wallOutline(w,undefined,old);
    const signed=p.reduce((s,v,i)=>s+v.x*p[(i+1)%p.length].z-v.z*p[(i+1)%p.length].x,0)/2;
    assert.ok(signed<0 && Math.abs(signed+area([p]))<1e-6);
    const h=w.thickness/2;
    const layers=bands(w,[-h,-h*.32,0,h*.6,h],ctx);
    same(layers,[p]);
    assert.ok(overlap(layers)<1e-6);
    assert.equal(geom.wallClearLength(w,ctx),geom.wallClearLength(w,old));
    // Only edges along an actual bevel can trim an old projecting tip.
    for (const n of [w.a,w.b]) {
      const end=bevelEnd(w,n,undefined,ctx);
      if (end?.run) runs.add(end.path);
      const branch=branchEnd(w,n,undefined,ctx);
      if (branch) for (let i=0;i<branch.walls.length;i+=3) {
        const [host,k,far]=branch.walls.slice(i,i+3);
        allowed.push(...boundedFaces([w,host,k]),...boundedFaces([w,k,far]));
      }
      if (!end?.bridge) continue;
      if (n===w.a) allowed.push(...boundedFaces(end.walls));
      const other=end.walls.find(v=>v!==w && (v.a===n || v.b===n));
      const arm=wallOutline(other,undefined,old);
      const cap=other.a===n ? [arm.at(-1),arm[0]] : [arm[1],arm[2]];
      if (junctionRole(other,n,undefined,ctx)==="owner" || area([arm],after)>1e-7)
        tips.push([...cap,end[-1],end[1]]);
      const i=n===w.a ? 0:2;
      tips.push([p[i],p[i+1],q[i+1],q[i]]);
    }
  }
  assert.ok(area(before,[...after,...tips])<1e-6);
  if (runs.size) {
    const saved=S.walls;
    try {
      for (const path of runs) {
        const pieces=new Set(path.map(e=>e.w));
        const whole={...path[0].w,a:path[0].from,b:path.at(-1).to};
        S.walls=[...S.walls.filter(a=>!pieces.has(a)),whole];
      }
      same(after,solid({...jointContext(),historic:true}));
    } finally { S.walls=saved; }
  } else assert.ok(area(after,[...before,...allowed])<1e-6);
  assert.ok(overlap(after)<=overlap(before)+1e-6);
  return true;
}

test("seeded joints keep the historic solid, or reject all proposed cuts together",{timeout:5000},()=>{
  let seed=0x10810982, accepted=0, rejected=0;
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
  const width=()=>7+Math.floor(24*rand()), short=()=>.5+11.5*rand();
  for(let i=0;i<192;i++){
    const count=2+i%4, t=width(), nodes=[[0,0]], widths=[];
    let angle=rand()*6;
    for (let j=0;j<count;j++){
      const l=j===0 || j===count-1 ? 90+80*rand() : short();
      const [x,z]=nodes.at(-1);
      nodes.push([x+l*Math.cos(angle),z+l*Math.sin(angle)]);
      widths.push(i%3 ? width() : t);
      angle+=(rand()-.5)*4.8;
    }
    if (count>=3 && i%5===1) {
      nodes[0]=[-120,0]; nodes[1]=[0,0]; nodes[2]=[short(),0];
      widths.fill(t);
    }
    if (count===5 && i%3) {
      nodes.splice(0,6,[-130,0],[0,0],[short(),0],[65,40+rand()*60],[65,220],[0,-120]);
      widths.splice(0,5,width(),t,t,t,[1,5,width()]);
    }
    const walls=plan(nodes,widths);
    for(const w of walls){
      if(i%3 && rand()<.4) w.height=80+Math.floor(rand()*160);
      if(rand()<.5){
        const a=w.thickness*.34;
        w.layers=[{material:"plaster",thickness:a},{material:"brick",thickness:w.thickness-a}];
      }
    }
    const ctx=jointContext();
    const changed=checkJoint(ctx);
    if(changed) accepted++;
    else if(ctx.decisions?.get(undefined)?.size) rejected++;
    const expected=walls.map(w=>wallOutline(w,undefined,ctx));
    if (changed) for (const [j,w] of walls.entries()) same([wallOutline(w)],[expected[j]]);
    for(const mirror of [1,-1]){
      S.nodes=nodes.map(([x,z])=>({x:x*mirror,z}));
      S.walls=walls.map(w=>rand()<.5 ? {...w,a:w.b,b:w.a,layersReversed:true}:w);
      for(let j=count-1;j>0;j--){
        const k=Math.floor(rand()*(j+1));
        [S.walls[j],S.walls[k]]=[S.walls[k],S.walls[j]];
      }
      const shuffled=jointContext();
      for(const w of S.walls){
        const poly=wallOutline(w,undefined,shuffled);
        same([poly],[expected[w.id-1].map(({x,z})=>({x:x*mirror,z}))]);
      }
    }
  }
  assert.ok(accepted>8 && rejected>2,JSON.stringify({accepted,rejected}));
});

test("M110: seeded splits reproduce both sides of the unsplit historic joint",()=>{
  let seed=110;
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
  for (let i=0;i<80;i++) {
    const width=10+rand()*20;
    const left=[-rand()*40,120], right=[80+rand()*40,-120];
    const nodes=[left,[0,0]], count=1+i%8;
    let x=0;
    for (let j=0;j<count;j++) nodes.push([x+=1+rand(),0]);
    nodes.push([80,0],right);
    const mask=Math.floor(rand()*4096);
    plan([left,[0,0],[80,0],right],[width,width,width]);
    const target=solid({...jointContext(),historic:true});
    const walls=plan(nodes,Array(nodes.length-1).fill(width),mask);
    same(solid(),target);
    const prior=solid({...jointContext(),historic:true});
    assert.ok(area(target,prior)>1e-6);
    // A different authored height can have the very same solid top.
    // It still cannot be erased by coalescing the two pieces.
    for (const w of walls) Object.assign(w,{kind:"half",halfHeight:90});
    walls[1].height=200;
    assert.deepEqual(solid(),solid({...jointContext(),historic:true}));
    for (const w of walls) {
      w.height=270;
      w.layers=[{material:"brick",thickness:width,role:"core"}];
    }
    walls[1].layers[0].role="finish";
    assert.deepEqual(solid(),solid({...jointContext(),historic:true}));
  }
});

test("M110: material at a parallel jog stays between its bridge faces",()=>{
  for (const deg of [23,27,32]) {
    const a=deg*Math.PI/180, x=200*Math.cos(a),z=200*Math.sin(a);
    plan([[-x,z],[0,0],[1,0],[1+x,-z]],[22,9,30]);
    const before=solid({...jointContext(),historic:true}), after=solid();
    const strip=[[-100,4.5],[100,4.5],[100,-4.5],[-100,-4.5]].map(([x,z])=>({x,z}));
    assert.ok(area(after,[...before,strip])<1e-6);
    assert.ok(overlap(after)<1e-6);
  }
});

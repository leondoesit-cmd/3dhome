import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { createWallBuildKeys } from "../js/core/wall_build_key.js";
import { phaseWalls } from "../js/phase_view.js";
import { normalizeWall } from "../js/wall_types.js";
import { jointContext, wallOutline } from "../js/geometry.js";
import { wallInk, wallInkAll } from "../js/wall_ink.js";
import { detectRooms } from "../js/geometry.js";
import { floorAreaForRooms } from "../js/area_snapshot.js";

function squares(mixed) {
  Object.assign(S,{nodes:[],walls:[],openings:[],slabOpenings:[],roomMeta:{}});
  for (let i=0;i<75;i++) {
    const n=S.nodes.length;
    for (const [j,[x,z]] of [[0,0],[400,0],[400,400],[0,400]].entries()) {
      S.nodes.push({x:x+i%10*600,z:z+Math.floor(i/10)*600});
      S.walls.push({id:S.walls.length+1,a:n+j,b:n+(j+1)%4,height:mixed?215+i:270,
        thickness:20,layers:[{material:"brick",thickness:20}]});
    }
  }
}

test("default floor area shares the normalized pool across all 300 walls",()=>{
  squares(false);
  const rooms=detectRooms(), walls=S.walls, expected=floorAreaForRooms(rooms,walls);
  assert.equal(rooms.length,75);
  let scans=0;
  S.walls=new Proxy(walls,{get(a,k){if (k==="forEach") scans++;return a[k];}});
  try {
    assert.deepEqual(floorAreaForRooms(rooms),expected);
    assert.ok(scans<=1,"live wall scans "+scans);
  } finally { S.walls=walls; }
});

test("75 different room heights never cause a solve in another component",()=>{
  squares(true);
  let reads=0;
  for (const w of S.walls) {
    const {height}=w;
    Object.defineProperty(w,"height",{get(){reads++;return height;}});
  }
  const key=createWallBuildKeys(S);
  assert.ok(key(S.walls[0],{}));
  assert.ok(reads<300,"first room height reads "+reads);
  for (const w of S.walls.slice(1)) assert.ok(key(w,{}));
  assert.ok(reads<300*50,"all height reads "+reads);
});

function grid() {
  const xs=[0,80,240,540,940], zs=[0,220,350,600,880];
  S.nodes=zs.flatMap(z=>xs.map(x=>({x,z})));
  S.walls=[];
  S.openings=[];
  function add(a,b) {
    S.walls.push({id:S.walls.length+1,a,b,height:270,thickness:15});
  }
  for (let i=0;i<25;i++) {
    if (i%5) add(i-1,i);
    if (i>=5) add(i-5,i);
  }
}

function snapshot() {
  const key=createWallBuildKeys(S);
  return [new Map(S.walls.map(w=>[w,key(w,{})])),wallInkAll(S.walls)];
}

function changed(before) {
  return snapshot().map((pass,i)=>S.walls.filter(w=>before[i].get(w)!==pass.get(w)));
}

test("moving an inner node keeps the original 3D and ink reach on a connected 40-wall grid",()=>{
  grid();
  const before=snapshot();
  S.nodes[6].x+=3;
  const counts=changed(before).map(list=>list.length);
  assert.deepEqual(counts,[14,24]);
});

test("a thickness edit stays within one hop for reuse and two for ink",()=>{
  grid();
  const before=snapshot(), remote=S.walls.at(-1);
  remote.thickness+=2;
  const near=new Set([remote]);
  for (const misses of changed(before)) {
    const nodes=new Set([...near].flatMap(w=>[w.a,w.b]));
    for (const w of S.walls) if (nodes.has(w.a) || nodes.has(w.b)) near.add(w);
    assert.deepEqual(misses.map(w=>w.id),S.walls.filter(w=>near.has(w)).map(w=>w.id));
  }
});

test("a fitting piece stops a run, and crossing its cut limit extends the keys and the actual seam together",()=>{
  S.nodes=[[0,100],[0,0],[2,0],[4,0],[6,0],[8,0],[20,0],[22,0],[24,0],[26,0],[100,0],[200,0]]
    .map(([x,z])=>({x,z}));
  S.walls=S.nodes.slice(1).map((_,i)=>({id:i+1,a:i,b:i+1,height:270,thickness:20}));
  S.openings=[];
  const remote=S.walls[9];
  const before=snapshot();
  S.nodes[0].x=-30;
  const after=snapshot();
  for (const i of [0,1]) assert.equal(before[i].get(remote),after[i].get(remote));
  const shape=wallOutline(remote);
  S.nodes[0].x=125;
  const extended=snapshot();
  for (const i of [0,1]) assert.notEqual(after[i].get(remote),extended[i].get(remote));
  assert.notDeepEqual(wallOutline(remote),shape);
  assert.deepEqual(extended[1].get(remote),wallInk(remote));
  S.nodes[0].x=-30;
  assert.equal(snapshot()[0].get(remote),after[0].get(remote));
  assert.deepEqual(wallOutline(remote),shape);
});

test("dragging an inner wall in a connected 300-wall plan keeps the original rebuild counts",t=>{
  S.nodes=Array.from({length:169},(_,i)=>({x:i%13*165,z:Math.floor(i/13)*210}));
  S.walls=[];
  S.openings=[];
  function add(a,b) {
    const w={id:S.walls.length+1,a,b,height:270,thickness:15};
    normalizeWall(w,S);
    S.walls.push(w);
  }
  for (let i=13;i<169;i++) {
    if (i%13) add(i-1,i);
    add(i-13,i);
  }
  assert.equal(S.walls.length,300);
  const keys=new Map(), outlines=new Map();
  let ink=new Map();
  function drag(i) {
    S.nodes[84].z=S.nodes[85].z=1260+i%15;
    const joints=jointContext(), key=createWallBuildKeys(S,joints);
    let built=0;
    for (const w of S.walls) {
      const k=key(w,{});
      if (keys.get(w)===k) continue;
      keys.set(w,k);
      outlines.set(w,wallOutline(w,undefined,joints));
      built++;
    }
    const next=wallInkAll(S.walls,{joints});
    const painted=S.walls.filter(w=>ink.get(w)!==next.get(w)).length;
    ink=next;
    return [built,painted];
  }
  drag(0);
  const times=[];
  for (let i=1;i<=(process.env.WALL_DRAG_BENCH ? 145:2);i++) {
    const start=performance.now(), misses=drag(i);
    if (i>25) times.push(performance.now()-start);
    assert.deepEqual(misses,[23,47]);
  }
  if (times.length) {
    times.sort((a,b)=>a-b);
    t.diagnostic("Median drag in ms "+(times[59]+times[60])/2);
  }
  const cold=jointContext();
  for (const w of S.walls) assert.deepEqual(outlines.get(w),wallOutline(w,undefined,cold));
});

test("a run can appear only above a low wall or only in a renovation view",()=>{
  S.nodes=[[0,100],[0,0],[2,0],[4,0],[6,0],[8,0],[40,0],[-100,0]].map(([x,z])=>({x,z}));
  S.walls=S.nodes.slice(2).map((_,i)=>({id:i+1,a:i,b:i+1,height:270,thickness:20,phase:"existing"}));
  const remote=S.walls.at(-1);
  const extra={id:7,a:1,b:7,height:270,thickness:20,phase:"demolition"};
  S.walls.push(extra);
  S.phaseView="all";
  S.openings=[];
  function read(height) {
    const ctx=jointContext(null,phaseWalls());
    const key=createWallBuildKeys(S,ctx)(remote,{});
    assert.equal(key,createWallBuildKeys(S)(remote,{}));
    return {key,shape:wallOutline(remote,height,ctx)};
  }
  const full=read(150);
  S.nodes[0].x=-20;
  assert.deepEqual(read(150),full);
  extra.height=100;
  const high=read(150);
  assert.notEqual(high.key,full.key);
  assert.notDeepEqual(high.shape,full.shape);
  assert.deepEqual(read(50).shape,full.shape);
  extra.height=270;
  S.phaseView="new";
  const shown=read(50);
  assert.notEqual(shown.key,full.key);
  assert.deepEqual(shown.shape,high.shape);
  S.nodes[0].x=-80;
  const moved=read(50);
  assert.notEqual(moved.key,shown.key);
  assert.notDeepEqual(moved.shape,shown.shape);
  S.phaseView="all";
  assert.deepEqual(read(50),full);
});

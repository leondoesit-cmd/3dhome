import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp(), {S,load} = app;
after(()=>app.close());
const {prepareRoomCreate,applyRoomCreate} = await load("commands/room_create");
const {roomSplitCommand} = await load("commands/room_split");
const {splitWallAtNode} = await load("room_graph");
const {wallVerticalAt} = await load("wall_vertical");
const {prepareScanWallSplits} = await load("survey_wall_split");
const {roomCyclesOf,wallAxisNodes} = app.geometry;
const {roomClearArea} = await load("room_area");
const {withWallDocument} = await load("wall_context");
const {roomMinDim,roomIssues,roomConError,solveRoomCons,addRoomRect,rememberRoomSolve} = await load("room_cons");
const fresh = ()=>({nodes:[],walls:[],openings:[],roomMeta:{},roomCons:[],wallCons:[],items:[],idc:100,slabOpenings:[],mep:{nodes:[]}});
const face = {loc:"face",dimSide:1,datum:"interior",thickness:10};
const rect = (x,z,w,d,name)=>({...face,from:{x,z},to:{x:x+w,z:z+d},inside:{width:Math.abs(w),depth:Math.abs(d)},name});
const loops = state=>roomCyclesOf(state.walls,state.nodes,state);
const named = (state,name)=>loops(state).find(r=>state.roomMeta[r.key]?.name===name);
const near = (a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+" vs "+b);
function create(state,params,reason) {
  const env = state===S ? app.tools.roomCreateEnvironment() : {state};
  const snapshot = ()=>JSON.stringify([state.nodes,state.walls,state.roomMeta,state.roomCons,state.openings,state.items,state.mep,state.idc]);
  const before = snapshot();
  const trial = prepareRoomCreate(params,env);
  assert.equal(snapshot(),before);
  if (reason) {
    assert.equal(trial.reason,reason);
    return trial;
  }
  assert.ok(trial.ok,trial.reason);
  const result = applyRoomCreate(JSON.parse(JSON.stringify(trial.plan)),env);
  assert.ok(result.ok,result.reason);
  return result.bounds;
}

function tee(thickness=10) {
  const state = fresh();
  state.nodes = [[0,0],[800,0],[800,600],[0,600],[400,0],[400,300]].map(([x,z])=>({x,z}));
  state.walls = [0,1,2,3].map(a=>({id:a+1,a,b:(a+1)%4,thickness:10,height:270}));
  state.walls.push({id:5,a:4,b:5,thickness,height:270});
  return state;
}
const partition = thickness=>({from:{x:400,z:0},to:{x:0,z:300},thickness});
function verifySlope(state) {
  const pieces = state.walls.filter(w=>state.nodes[w.a].z===0 && state.nodes[w.b].z===0);
  assert.equal(pieces.length,2);
  for (const wall of pieces) {
    const x = state.nodes[wall.a].x;
    for (const s of [0,200,400]) near(wallVerticalAt(wall,s,400).top,200+(x+s)*.15);
    const zone = wall.finishZones[0];
    assert.deepEqual([zone.s0+x,zone.s1+x],x ? [400,550] : [350,400]);
  }
  const tail = pieces.find(w=>state.nodes[w.a].x===400);
  assert.deepEqual([state.openings[0].wall,state.openings[0].s,state.openings[0].width],[tail.id,200,90]);
  assert.deepEqual([state.mep.nodes[0].wall,state.mep.nodes[0].s],[tail.id,320]);
}
test("M68. Both command adapters cut the actual slope, trim finishes and retain stations through reopen",async()=>{
  for (const planner of [false,true]) {
    const st = tee();
    st.walls[0].profile = {top:[{s:0,height:200},{s:800,height:320}]};
    st.walls[0].finishZones = [{id:12,kind:"rect",side:1,s0:350,s1:550,y0:0,y1:100}];
    st.openings.push({id:10,wall:1,type:"door",width:90,height:205,s:600});
    st.mep.nodes.push({id:11,sys:"power",k:"outlet",layer:"wall",wall:1,s:720,x:720,z:0});
    if (planner) { seed(S); Object.assign(S,st); }
    const state = planner ? S : st;
    create(state,partition(10));
    verifySlope(state);
    if (planner) { await app.ui.applyData(app.ui.serialize()); verifySlope(S); }
  }
});

test("M68. Repeated graph and survey splits preserve top and base breakpoints and implicit endpoints",()=>{
  for (const profile of [
    {profile:{topA:180,topB:330,baseA:10,baseB:60}},
    {heightProfile:[{t:.3,h:211},{s:510,height:300}],baseProfile:[[110,20],[530,70]]},
    {profile:{top:[[0,250],[360,275],[800,230]],base:[[0,5],[400,70],[800,20]]}},
  ]) for (const survey of [true,false]) {
    const st = fresh(), original = {id:1,a:0,b:1,thickness:10,height:270,lock:false,...profile};
    st.nodes = [{x:0,z:0},{x:800,z:0}];
    st.walls = [structuredClone(original)];
    const nodes = [{x:130,z:0},{x:510,z:0}];
    let result = st;
    if (survey) {
      const patch = prepareScanWallSplits({nodes,walls:[{id:10,a:0,b:1}]},st,1);
      assert.deepEqual(patch.conflicts,[]);
      result = patch.state;
    } else {
      st.nodes.push(...nodes);
      for (const i of [3,2]) assert.ok(splitWallAtNode(st,st.walls[0],i));
    }
    assert.equal(result.walls.length,3);
    for (const w of result.walls) {
      const lo = result.nodes[w.a].x, len = result.nodes[w.b].x-lo;
      for (let s=0;s<=len;s+=5) for (const field of ["top","bottom"])
        near(wallVerticalAt(w,s,len)[field],wallVerticalAt(original,lo+s,800)[field]);
    }
  }
});

test("M68. Even an unlocked opening cannot be clipped or shifted by a cut",()=>{
  const st = tee();
  st.openings.push({id:11,wall:1,s:389,width:90});
  const before = structuredClone(st);
  assert.equal(splitWallAtNode(st,st.walls[0],4),null);
  assert.deepEqual(st,before);
});

test("M69. The branch band determines the landing including datum and reversed direction",()=>{
  for (const preset of [10,30]) for (const reverse of [true,false]) {
    for (const [thickness,s,side,blocked] of [[30,349,0,true],[10,345,0,false],[30,349,1,false],[30,349,-1,true]]) {
      const st = tee(thickness), w = st.walls[4];
      if (reverse) [w.a,w.b] = [w.b,w.a];
      if (side) Object.assign(w,{loc:"face",dimSide:reverse?-side:side});
      st.openings.push({id:11,wall:1,s,width:90,height:205,type:"door"});
      create(st,partition(preset),blocked?"OPENING_BLOCKED":null);
    }
  }
});

test("M70. Centre entry starts at the clicked fragment, while outside still measures the envelope",()=>{
  for (const x of [0,400]) {
    const st = fresh();
    st.nodes = [0,200,400].map(x=>({x,z:0}));
    st.walls = [10,30].map((thickness,a)=>({...face,id:a+1,a,b:a+1,thickness,height:270}));
    const p = rect(x,0,x?-400:400,150);
    p.inside.basis = "center";
    p.from.host = x ? 2 : 1;
    const bounds = create(st,p);
    const axis = w=>wallAxisNodes(w,st.nodes,st)[w.a].z;
    const far = st.walls.find(w=>st.nodes[w.a].z>0 && st.nodes[w.b].z>0);
    near(axis(far)-axis(st.walls[x?1:0]),150);
    near(bounds.outsideDepth,bounds.depth+40);
  }
});

test("M71. Replacing either demolition boundary keeps the same rectangular rule",()=>{
  for (const i of [0,2]) {
    const st = fresh();
    create(st,rect(0,0,400,300,"Living"));
    withWallDocument(st,()=>addRoomRect(named(st,"Living").key));
    st.walls[i].phase = "demolition";
    create(st,rect(0,0,200,150),"ROOM_RECT_HELD");
    st.roomCons[0].off=true;
    create(st,rect(0,0,200,150));
    assert.equal(named(st,"Living").key,st.roomCons[0].room);
  }
});

test("M78. The floor of a saved ring is 70 cm wide, and a new hole would violate a live rectangle",()=>{
  const st = fresh();
  create(st,rect(0,0,800,600,"Hall"));
  const key = named(st,"Hall").key;
  st.roomCons.push({type:"roomMinDim",value:100,id:1,room:key},{type:"roomRect",room:key,id:2});
  const studio = rect(80,80,640,440,"Studio");
  create(st,studio,"ROOM_RECT_HELD");
  st.roomCons[1].off=true;
  create(st,studio);
  delete st.roomCons[1].off;
  const before = structuredClone(st);
  withWallDocument(st,()=>{
    near(roomMinDim(key),70);
    near(roomConError(st.roomCons[0]),30);
    assert.ok(roomConError(st.roomCons[1])>0);
    assert.equal(roomIssues().length,2);
    assert.equal(solveRoomCons().moved,0);
  });
  assert.deepEqual(st,before);
});

function nested() {
  const st = fresh();
  create(st,rect(0,0,800,600,"Hall"));
  create(st,rect(200,150,400,300,"Studio"));
  return st;
}
test("M80. Only the two rooms sharing the divider inherit the split, even with inner contents",()=>{
  const st = nested(), env = {state:st,services:{detectRooms:()=>loops(st)}};
  const studio = named(st,"Studio"), hall = named(st,"Hall");
  const meta = structuredClone(st.roomMeta[studio.key]);
  st.items.push({x:400,z:300,id:80});
  const split = offset=>roomSplitCommand.prepare({roomKey:hall.key,axis:"x",offset},env);
  assert.equal(split(400).reason,"SPLIT_TOPOLOGY");
  assert.equal(split(188).reason,"SPLIT_TOPOLOGY");
  const trial = split(100);
  assert.ok(trial.ok,trial.reason);
  const result = roomSplitCommand.apply(trial.plan,env);
  assert.ok(result.ok,result.reason);
  assert.equal(result.changed.length,2);
  assert.equal(loops(st).length,3);
  assert.deepEqual(named(st,"Studio"),studio);
  assert.deepEqual(st.roomMeta[studio.key],meta);
  assert.equal(named(st,"Hall").holes.length,1);
});

test("M81. Only the immediate owner loses floor, including inside a locked or fixed Hall",()=>{
  for (const field of ["locked","fixedSize"]) {
    const st = nested(), hall = named(st,"Hall"), studio = named(st,"Studio");
    st.roomMeta[hall.key][field]=true;
    const closet = rect(300,200,200,200,"Closet");
    st.roomMeta[studio.key][field]=true;
    create(st,closet,"ROOM_LOCKED");
    delete st.roomMeta[studio.key][field];
    create(st,closet);
    near(roomClearArea(st,named(st,"Hall")).area,34.56);
    assert.equal(named(st,"Studio").holes.length,1);
    create(st,rect(0,0,100,100),"ROOM_LOCKED");
  }
});

test("M83. A bad origin takes priority over an opposing size offer in both directions",()=>{
  const st = fresh();
  create(st,rect(0,0,400,300));
  for (const sign of [1,-1]) {
    const refusal = create(st,rect(sign>0?15:385,0,sign*380,300),"ROOM_GAP_TOO_SMALL");
    assert.equal(refusal.moveStart,true);
    assert.equal(refusal.available,undefined);
  }
});

test("C52. Drive the effective rectangle and keep the two shared nodes at stations 70 and 210",()=>{
  const st = fresh();
  create(st,rect(0,0,400,300,"Living"));
  withWallDocument(st,()=>addRoomRect(named(st,"Living").key));
  create(st,rect(400,70,150,140));
  const junctions = st.nodes.filter(p=>p.x===400 && [70,210].includes(p.z));
  assert.equal(junctions.length,2);
  const start = st.nodes[1];
  st.nodes[0].x+=12;
  withWallDocument(st,()=>{
    const c = st.roomCons[0];
    assert.ok(roomConError(c)>2);
    const before = structuredClone(st.nodes);
    rememberRoomSolve();
    assert.equal(solveRoomCons().moved,0);
    assert.deepEqual(st.nodes,before);
    const result = solveRoomCons(c.id);
    assert.ok(result.moved>0);
    assert.equal(result.unresolved,0);
    for (const p of junctions) near(Math.hypot(p.x-start.x,p.z-start.z),before[st.nodes.indexOf(p)].z);
    assert.equal(loops(st).length,2);
  });
});

test("M92. A partition checks the whole opening, including its rotated corners and both faces",()=>{
  const st = nested(), env = {state:st,services:{detectRooms:()=>loops(st)}};
  const params = {roomKey:named(st,"Hall").key,axis:"x",offset:100};
  const split = ()=>roomSplitCommand.prepare(params,env);
  const opening = {id:90,x:210,z:300,w:300,d:100};
  st.slabOpenings.push(opening);
  for (const shape of [{}, {w:60,d:300,rot:45}, {w:212,d:50,rot:0}]) {
    Object.assign(opening,shape);
    const before = structuredClone(st);
    assert.equal(split().reason,"SPLIT_SLAB_OPENING");
    assert.deepEqual(st,before);
  }
  Object.assign(opening,{w:100,d:60,rot:30});
  st.slabOpenings.push({id:91,x:100,z:750,w:80,d:80});
  const trial = split();
  assert.ok(trial.ok,trial.reason);
  assert.ok(roomSplitCommand.apply(trial.plan,env).ok);
  assert.equal(loops(st).length,3);
});

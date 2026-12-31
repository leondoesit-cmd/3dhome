import test from "node:test";
import assert from "node:assert/strict";
import { readPlan, diffStates, diffPlans, rows } from "../js/plan_sync/changes.js";
import { applyBatch } from "../js/plan_sync/batches.js";
import { writePlan } from "../js/plan_sync/scene.js";
import { createHost, createGuest, createSteps } from "../js/plan_sync/replica.js";
import { reservePlanIds, usePlanIds, uid, S } from "../js/state.js";
import { syncStructureIfChanged } from "../js/plan_sync.js";

const floor = "g";
function home() {
  return {idc:42,workspace:{activeFloor:floor,documentKey:"doc",floors:[{id:floor},{id:"u",scene:{items:[],slabOpenings:[]}}]},
    nodes:[{vid:"a",x:0,z:0},{vid:"b",x:300,z:0}],walls:[{id:1,a:0,b:1}],
    items:[2,3].map(id=>({id,type:"table",x:50,z:25,w:100,d:60,h:75})),
    openings:[{id:4,wall:1,s:60,width:80}],roomMeta:{},
    mep:{nodes:[{id:5,x:50,z:0,wall:1,s:50},{id:6,x:300,z:0,wall:1,s:300}],
      runs:[{id:7,a:5,b:6,pts:[{x:50,z:0},{x:300,z:0}]}]}};
}
function edit(s,fn) {
  const after = structuredClone(s);
  fn(after);
  return diffStates(s,after);
}
function submit(host, author, sequence, changes) {
  const result = host.accept({changes,sequence},author);
  assert.ok(!result.reason,result.reason);
  return result;
}

test("1. Returning to a document never restarts the consumed interval", t=>{
  const state=home(), old=S.idc;
  t.after(()=>{usePlanIds();S.idc=old;});
  const first=reservePlanIds(state);
  usePlanIds(first,"host");
  assert.equal(uid(),first);
  usePlanIds();
  usePlanIds(first,"host");
  assert.equal(uid(),first+1);
  state.idc=42;
  assert.ok(reservePlanIds(state)>first+1);
});

test("4. Independent deletes and late edits cannot create partial records",()=>{
  const state=home(), host=createHost(readPlan(state));
  const guest=createGuest(host.plan,0,"a");
  const batch={sequence:1,changes:edit(state,s=>s.items.shift())};
  guest.submit(batch);
  guest.receive(submit(host,"b",1,edit(state,s=>s.items.pop())));
  guest.receive(submit(host,"a",1,batch.changes));
  assert.equal(rows(guest.live,floor,"item").size,0);
  assert.equal(host.accept({sequence:2,changes:edit(state,s=>s.items[0].x=99)},"a").reason,"deleted");
  const late=host.accept({sequence:3,changes:[{floor,kind:"item",id:42,now:{id:42,on:2}}]},"a");
  assert.equal(late.reason,"item");
});

test("5. Concurrent wall additions reference their own corners after reindexing",()=>{
  const s=home(), host=createHost(readPlan(s));
  for (const id of [20,30]) submit(host,"p"+id,1,edit(s,p=>{
    p.nodes.push({vid:"v"+id,x:id,z:100});
    p.walls.push({id,a:1,b:2,lockL:123,curve:{bulge:0.2}});
  }));
  const result=diffPlans(readPlan(s),host.plan);
  writePlan(s,host.plan,result);
  assert.deepEqual(s.walls.map(w=>s.nodes[w.b].vid),["b","v20","v30"]);
  assert.equal(s.walls[1].lockL,123);
  assert.equal(s.walls[2].curve.bulge,0.2);
});

function outlet(p, index, x) {
  const device=p.mep.nodes[index];
  device.x=device.s=x;
  p.mep.runs[0].pts[index].x=x;
}
test("6. Acknowledging one endpoint leaves the other connected",()=>{
  const s=home(), host=createHost(readPlan(s)), guest=createGuest(host.plan,0,"a");
  const batch={sequence:1,changes:edit(s,p=>outlet(p,0,120))};
  guest.submit(batch);
  guest.receive(submit(host,"b",1,edit(s,p=>outlet(p,1,350))));
  guest.receive(submit(host,"a",1,batch.changes));
  const wire=rows(guest.live,floor,"run").get(7);
  assert.deepEqual([wire.first.x,wire.last.x],[120,350]);
});

test("7. Undo an outlet after a structural resize preserves the far end and bends",()=>{
  const s=home(), host=createHost(readPlan(s)), steps=createSteps();
  steps.add(1,submit(host,"a",1,edit(s,p=>outlet(p,0,120))));
  submit(host,"b",1,edit(s,p=>{
    outlet(p,1,350);
    p.nodes[1].x=350;
    p.mep.runs[0].pts.splice(1,0,{x:200,z:40});
  }));
  submit(host,"a",2,steps.reverse(1));
  const wire=rows(host.plan,floor,"run").get(7);
  assert.deepEqual([wire.first.x,wire.last.x,wire.bends[0].z],[50,350,40]);
});

test("8. Removing and restoring a staircase includes the stored slab and rider link",()=>{
  const s=home(), steps=createSteps();
  s.items[0].type="stairs";
  s.items[1].on=2;
  s.workspace.floors[1].scene.slabOpenings.push({id:9,x:50,z:25,w:100,d:60,stairsId:2,stairsFloorId:"g"});
  const host=createHost(readPlan(s));
  const cut=edit(s,p=>{p.items.shift();delete p.items[0].on;p.workspace.floors[1].scene.slabOpenings=[];});
  steps.add(1,submit(host,"a",1,cut));
  assert.equal(rows(host.plan,"u","slab").size,0);
  submit(host,"a",2,steps.reverse(1));
  assert.deepEqual(diffPlans(readPlan(s),host.plan),[]);
});

test("13. In-place fields are visible without a revision change, visual paints skip the scan",()=>{
  const s=home(), before=readPlan(s);
  s.walls[0].thickness=11;
  outlet(s,0,120);
  const changes=diffPlans(before,readPlan(s,before));
  assert.deepEqual(changes.map(c=>c.field),["thickness","x","s","first"]);
  assert.equal(syncStructureIfChanged(true),false);
});

test("14. A 20,000-piece deletion uses a single indexed pass",t=>{
  const state=home();
  state.items=Array.from({length:20000},(_,i)=>({...state.items[0],id:i+1}));
  const host=createHost(readPlan(state));
  const times=[];
  let visits=0;
  for (let i=0;i<8;i++){
    state.items.splice(1,1);
    const items=state.items;
    visits=0;
    state.items=new Proxy(items,{get(target,key){
      if (typeof key==="string" && /^\d+$/.test(key)) visits++;
      return target[key];
    }});
    const start=performance.now();
    const changes=diffPlans(host.plan,readPlan(state,host.plan));
    state.items=items;
    assert.ok(visits<=items.length*4,"unexpected repeated scans of the piece list: "+visits);
    submit(host,"a",i,changes);
    times.push(performance.now()-start);
    assert.equal(changes.length,1);
  }
  times.sort((a,b)=>a-b);
  t.diagnostic("Median ms "+times[4].toFixed(2));
  assert.equal(rows(host.plan,state.workspace.activeFloor,"item").size,19992);
});

test("Wall defaults compare equal; a floor elevation or a lock put on purpose is an edit",()=>{
  const state=home();
  const changes=edit(state,p=>{
    Object.assign(p.walls[0],{thickness:10,height:270,datum:"center",kind:"normal"});
    p.items[0].elev=0;
  });
  assert.equal(changes.length,1);
  assert.equal(changes[0].now,0);
  assert.equal(changes[0].field,"elev");
  assert.deepEqual(edit(home(),p=>{ p.walls[0].lock = true; }).map(c=>[c.field,c.now]),[["lock",true]]);
});

test("Rejection is atomic, including dangling references, prototype keys and incomplete records",()=>{
  const plan=readPlan(home());
  for (const bad of [
    {kind:"wall",id:1,field:"a",now:"missing"},
    {kind:"constraint",id:9,now:{id:9,type:"fixed",a:{k:"node",id:"missing"}}},
    {kind:"item",id:2,field:"w"},
    {kind:"item",id:2,field:"__proto__",now:{bad:true}},
    {kind:"item",id:2,field:"keep",now:[JSON.parse('{"__proto__":{}}')]},
    {kind:"opening",id:4,field:"wall",now:99},
    {kind:"device",id:5,field:"x",now:120},
    {kind:"node",id:"b"}
  ]) {
    const result=applyBatch(plan,[{floor,kind:"item",id:2,field:"z",now:123},{floor,...bad}]);
    assert.ok(result.reason,bad.kind);
    assert.equal(rows(plan,floor,"item").get(2).z,25);
  }
});

test("Rooms, guide, survey, redesign and baseline arrive detached",()=>{
  const s=home();
  const changes=edit(s,p=>{
    p.roomMeta.r={floorTex:"data:1",roomType:"bedroom"};
    p.workspace.guidance={rooms:[{name:"Guest"}]};
    p.workspace.survey={photos:[{attachmentId:"photo"}]};
    p.workspace.baselines=[{id:"b",floorId:"g",scene:{nodes:[],walls:[],openings:[],items:[]}}];
    p.workspace.redesign={};
    p.workspace.redesign.g={baselineId:"b",allowedWallIds:["1"]};
  });
  const result=applyBatch(readPlan(s),changes);
  assert.ok(!result.reason,result.reason);
  writePlan(s,result.plan,result.changes);
  changes.find(c=>c.field==="guidance").now[0].name="changed";
  assert.equal(s.workspace.guidance.rooms[0].name,"Guest");
  assert.equal(s.roomMeta.r.floorTex,"data:1");
  assert.equal(s.workspace.redesign.g.baselineId,"b");
});

test("concurrent opening edits reject new intersections but preserve existing ones", () => {
  const s = home();
  s.nodes[1].x = 400;
  s.openings[0].s = 100;
  const move = edit(s, p => p.openings[0].s = 300);
  const insert = edit(s, p => p.openings.push({id:9, wall:1, width:80, s:300}));
  const first = applyBatch(readPlan(s), move).plan;
  assert.equal(applyBatch(first, insert).reason, "opening");
  assert.equal(rows(first,floor,"opening").size, 1);
  s.openings.push({id:9,wall:1,width:80,s:100});
  assert.ok(applyBatch(readPlan(s), edit(s, p => p.items[0].x++)).plan);
  s.openings[1].sill = 205;
  assert.ok(applyBatch(readPlan(s), edit(s, p => p.walls[0].height = 280)).plan);
  s.openings[0].locked = true;
  assert.equal(applyBatch(readPlan(s), edit(s, p => p.openings[0].s = 160)).reason, "opening");
  assert.equal(applyBatch(readPlan(s), edit(s, p => p.openings.shift())).reason, "opening");
});

test("explicit curve edits and shared history can restore a line", () => {
  const s = home();
  const host = createHost(readPlan(s));
  const curve = submit(host,"a",1,edit(s,p => p.walls[0].bulge = 0.2)).token;
  submit(host,"a",2,[{undo:curve}]);
  submit(host,"a",3,[{undo:curve,redo:true}]);
  s.walls[0].bulge = 0.2;
  const line = submit(host,"a",4,edit(s,p => delete p.walls[0].bulge)).token;
  submit(host,"a",5,[{undo:line},{undo:curve}]);
  assert.equal(rows(host.plan,floor,"wall").get(1).bulge,undefined);
  submit(host,"a",6,[{undo:curve,redo:true},{undo:line,redo:true}]);
});

test("redoing a door on a rotated wall checks the host's current structure lock", () => {
  const s = home();
  s.nodes[1].x = 400;
  s.layers = {structure:{locked:false}};
  const door = s.openings.pop();
  door.s = 100;
  const host = createHost(readPlan(s));
  const {token} = submit(host,"a",1,edit(s,p => p.openings.push(door)));
  submit(host,"a",2,[{undo:token}]);
  submit(host,"b",1,edit(s,p => {
    Object.assign(p.nodes[0],{x:200,z:-200});
    Object.assign(p.nodes[1],{x:200,z:200});
  }));
  s.layers.structure.locked = true;
  const redo = [{undo:token,redo:true}];
  assert.equal(host.accept({sequence:3,changes:redo},"a").reason,"opening");
  assert.equal(rows(host.plan,floor,"opening").size,0);
  s.layers.structure.autoLock = true;
  submit(host,"a",4,redo);
});

test("a locked destination blocks restoring a door and adding to a saved option", () => {
  const s = home();
  s.openings[0].ulayer = "doors";
  s.workspace.userLayers = [{id:"doors",locked:false}];
  s.workspace.designOption = {active:"A"};
  s.workspace.designOptions = [{id:"B",floors:[{id:floor,scene:{openings:[]}}]}];
  const host = createHost(readPlan(s));
  const {token} = submit(host,"a",1,edit(s,p => p.openings.pop()));
  submit(host,"b",1,edit(s,p => p.workspace.userLayers[0].locked = true));
  assert.equal(host.accept({sequence:2,changes:[{undo:token}]},"a").reason,"opening");
  const add = edit(s,p => p.workspace.designOptions[0].floors[0].scene.openings.push(p.openings[0]));
  assert.equal(host.accept({sequence:3,changes:add},"a").reason,"opening");
});

test("a destination wall pin also blocks a restored opening", () => {
  const s = home();
  const host = createHost(readPlan(s));
  const remove = submit(host,"a",1,edit(s,p => p.openings.pop())).token;
  submit(host,"b",1,edit(s,p => p.walls[0].locked = true));
  assert.equal(host.accept({sequence:2,changes:[{undo:remove}]},"a").reason,"opening");
});

test("an atomic jump cannot restore an item into a later furniture lock", () => {
  const s = home();
  s.layers = {furniture:{locked:false}};
  const host = createHost(readPlan(s));
  const remove = submit(host,"a",1,edit(s,p => p.items.pop())).token;
  const move = submit(host,"a",2,edit(s,p => p.nodes[1].x++)).token;
  const back = [{undo:move},{undo:remove}];
  s.layers.furniture.locked = true;
  assert.ok(host.accept({sequence:3,changes:back},"a").reason);
  assert.equal(rows(host.plan,floor,"node").get("b").x,301);
  assert.equal(rows(host.plan,floor,"item").size,1);
  s.layers.furniture.autoLock = true;
  submit(host,"a",4,back);
  assert.equal(rows(host.plan,floor,"item").size,2);
});

test("a saved option can undo its own pinned addition but not a later pin", () => {
  for (const later of [true,false]) {
    const s = home();
    s.workspace.designOptions = [{id:"B",floors:[{id:floor,scene:{openings:[]}}]}];
    const host = createHost(readPlan(s));
    const add = p => p.workspace.designOptions[0].floors[0].scene.openings.push({
      ...p.openings[0],locked:!later,
    });
    const {token} = submit(host,"a",1,edit(s,add));
    add(s);
    if (later) {
      submit(host,"b",1,edit(s,p => p.workspace.designOptions[0].floors[0].scene.openings[0].locked = true));
    }
    const result = host.accept({sequence:2,changes:[{undo:token}]},"a");
    if (later) assert.ok(result.reason);
    else assert.equal(result.reason,undefined);
  }
});

test("a stale endpoint-only edit cannot flatten a shared arc", () => {
  const s = home();
  s.nodes[1].x = 200;
  s.nodes[1].z = 200;
  s.walls[0].geometry = {type:"arc",center:{x:0,z:200},radius:200,clockwise:false};
  const host = createHost(readPlan(s));
  const change = edit(s,p => p.nodes[1].x += 10);
  const repaired = submit(host,"a",1,change);
  assert.equal(rows(host.plan,floor,"node").get("b").x,210);
  assert.ok(repaired.corrections.some(c=>c.kind==="wall"));
  submit(host,"a",2,[{undo:repaired.token}]);
  const translate = edit(s,p => {
    p.nodes.forEach(n => n.x += 10);
    p.walls[0].geometry.center.x += 10;
  });
  const {token} = submit(host,"b",1,translate);
  submit(host,"b",2,[{undo:token}]);
  submit(host,"b",3,[{undo:token,redo:true}]);
  assert.equal(rows(host.plan,floor,"wall").get(1).geometry.center.x,10);
});

test("a stale rotation respects the host's current opening and user layer locks", () => {
  for (const layer of ["user", "structure", "autoLock"]) {
    const state = home();
    state.nodes[1].x = 400;
    state.openings[0].s = 100;
    state.openings[0].ulayer = "doors";
    state.workspace.userLayers = [{id:"doors", locked:false}];
    state.layers = {structure:{locked:false}};
    const rotation = edit(state, p => {
      Object.assign(p.nodes[0], {x:200, z:-200});
      Object.assign(p.nodes[1], {x:200, z:200});
    });
    const host = createHost(readPlan(state));
    if (layer === "user") {
      submit(host,"a",1,edit(state,p => p.workspace.userLayers[0].locked = true));
    } else {
      state.layers.structure.locked = true;
      state.layers.structure.autoLock = layer === "autoLock";
    }
    assert.equal(host.accept({sequence:1,changes:rotation},"b").reason,
      layer === "autoLock" ? undefined : "opening",layer);
  }
});

test("undoing a pinned door addition respects a later layer lock", () => {
  for (const layer of ["user","structure"]) {
    const s = home();
    const door = {...s.openings.pop(),locked:true,ulayer:"doors"};
    s.workspace.userLayers = [{id:"doors",locked:false}];
    s.layers = {structure:{locked:false}};
    const host = createHost(readPlan(s));
    const {token} = submit(host,"a",1,edit(s,p => p.openings.push(door)));
    if (layer === "user") submit(host,"b",1,edit(s,p => p.workspace.userLayers[0].locked = true));
    else s.layers.structure.locked = true;
    assert.equal(host.accept({sequence:2,changes:[{undo:token}]},"a").reason,"opening",layer);
    assert.equal(rows(host.plan,floor,"opening").get(door.id).locked,true);
  }
});

test("a host padlock protects direct edits, history and saved options", () => {
  const s = home();
  s.layers = {structure:{locked:false}};
  s.workspace.designOption = {active:"A"};
  s.workspace.designOptions = [{id:"B",floors:[{id:floor,scene:{
    nodes:structuredClone(s.nodes),walls:structuredClone(s.walls),openings:structuredClone(s.openings),
  }}]}];
  const host = createHost(readPlan(s));
  const {token} = submit(host,"a",1,edit(s,p => p.openings[0].s = 120));
  submit(host,"a",2,[{undo:token}]);
  s.layers.structure.locked = true;
  const changes = [
    [{undo:token,redo:true}],
    edit(s,p => p.openings[0].width = 90),
    edit(s,p => p.workspace.designOptions[0].floors[0].scene.openings[0].s = 130),
  ];
  for (const [i,delta] of changes.entries()) {
    assert.equal(host.accept({sequence:3+i,changes:delta},"a").reason,"opening");
  }
  assert.equal(rows(host.plan,floor,"opening").get(4).s,60);
  s.layers.structure.autoLock = true;
  submit(host,"a",6,[{undo:token,redo:true}]);
  assert.equal(rows(host.plan,floor,"opening").get(4).s,120);
});

test("history jumps follow opening locks in both directions and remain atomic", () => {
  for (const action of ["unlock", "add", "lock"]) {
    const s = home();
    const door = s.openings[0];
    door.locked = action === "unlock";
    if (action === "add") s.openings.pop();
    const host = createHost(readPlan(s));
    let seq = 0;
    const send = changes => host.accept({sequence:++seq,changes},"a");
    const change = fn => {
      const changes = edit(s,fn);
      fn(s);
      return send(changes);
    };
    const move = p => p.openings[0].s = 160;
    const lock = p => p.openings[0].locked = true;
    const unlock = p => p.openings[0].locked = false;
    const steps = action === "add" ? [p => p.openings.push({...door,locked:true}),unlock,move,lock]
      : action === "unlock" ? [unlock,move] : [move,lock];
    const tokens = steps.map(fn => change(fn).token);
    if (action !== "unlock") assert.equal(send(edit(s,p => p.openings[0].s = 200)).reason,"opening");
    const back = tokens.slice().reverse().map(undo => ({undo}));
    const forward = tokens.map(undo => ({undo,redo:true}));
    for (const ops of [back,forward]) {
      for (const op of ops) assert.equal(send([op]).reason,undefined);
    }
    assert.equal(send(back).reason,undefined,action);
    assert.equal(rows(host.plan,floor,"opening").get(4)?.s,action === "add" ? undefined : 60);
    assert.equal(send(forward).reason,undefined,action);
    assert.equal(rows(host.plan,floor,"opening").get(4).s,160);
    if (action === "lock") {
      assert.equal(send(back.slice().reverse()).reason,"opening");
      assert.equal(rows(host.plan,floor,"opening").get(4).locked,true);
    }
  }
});

test("personal reference controls stay local through shared settings changes", () => {
  const s = home();
  s.blueprintTrace = {dataUrl:"sheet", visible:false, opacity:0.25};
  assert.deepEqual(edit(s,p => {
    p.blueprintTrace.opacity = 0.7;
    p.blueprintTrace.visible = true;
  }), []);
  const changes = edit(s, p => p.blueprintTrace.name = "Plan");
  const local = structuredClone(s);
  local.blueprintTrace.opacity = 0.9;
  const result = applyBatch(readPlan(local),changes);
  writePlan(local,result.plan,result.changes);
  assert.equal(local.blueprintTrace.name, "Plan");
  assert.equal(local.blueprintTrace.opacity, 0.9);
  assert.equal(local.blueprintTrace.visible, false);
});

test("a protected face wall can gain a neighbour but cannot accept an authored length",()=>{
  const state = home();
  Object.assign(state.walls[0],{locked:true,loc:"face",dimSide:-1,clearL:300,lockClearL:300,thickness:10});
  const host = createHost(readPlan(state));
  submit(host,"a",1,edit(state,s=>{
    s.nodes.push({vid:"c",x:300,z:100});
    s.walls.push({id:9,a:1,b:2,thickness:10});
    Object.assign(s.walls[0],{clearL:305,lockClearL:305});
  }));
  const typed = [{floor,kind:"wall",id:1,field:"clearL",was:305,now:350}];
  assert.equal(host.accept({sequence:2,changes:typed},"a").reason,"locked");
});

test("deleting a piece retains every untouched record without cloning it",t=>{
  const state = home();
  state.items = Array.from({length:20000},(_,i)=>({...state.items[0],id:i+1}));
  const before = readPlan(state);
  state.items.splice(1,1);
  const clone = globalThis.structuredClone;
  let copies = 0;
  t.mock.method(globalThis,"structuredClone",value=>{
    if (value?.type === "table") copies++;
    return clone(value);
  });
  const after = readPlan(state,before);
  assert.equal(copies,0);
  const original = rows(before,floor,"item");
  for (const [id,item] of rows(after,floor,"item")) assert.equal(item,original.get(id));
  assert.equal(diffPlans(before,after).length,1);
});

import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {tabs} from "./helpers/shared_plan_app.mjs";
import {readFileSync} from "node:fs";
import {sourceFunctionText} from "./helpers/source_function.mjs";

const item = {id:1,type:"chair",x:0,z:0,w:40,d:40,h:80};
const room = "apt:host";
async function prepare(t, beforeJoin, codes = ["a","b"]) {
  t.mock.method(globalThis,"setInterval",()=>0);
  const world = await tabs(t,["host",...codes]);
  const {host} = world.apps;
  for (const app of Object.values(world.apps)) {
    app.S.workspace = {...app.S.workspace,id:"p",documentKey:"d",role:"editor",activeFloor:"g",
      floors:[{id:"g",name:"Ground",elevation:0}]};
    app.S.items = [{...item}];
    app.S.idc=100;
    await app.ui.applyData(JSON.parse(app.ui.serialize()));
    app.sync.planDocumentChanged();
    app.history.resetSharedDocumentHistory();
  }
  host.deliver({t:"admitted",room});
  await beforeJoin?.(host);
  for (const code of codes) {
    await world.apps[code].visit.startVisit({code:"host",name:"Host"});
    world.admit(code);
  }
  await world.pump();
  for (const app of Object.values(world.apps)) assert.ok(app.canEditPlan(),app.S.notices.join(","));
  return world;
}
test("A shared wall edit publishes absolute geometry once and uses the guest ID range", async t => {
  const world = await prepare(t, async host => {
    host.S.nodes = [{x:0,z:0},{x:400,z:0}];
    host.S.walls = [{id:3,a:0,b:1,thickness:10,height:270,lock:false}];
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.sync.planDocumentChanged();
    host.history.resetSharedDocumentHistory();
  });
  const {host,a,b} = world.apps;
  const {planWallEdit,commitWallEdit} = await a.load("wall_solve_plan");
  const {uid} = await a.load("state");
  const revision = host.sync.currentPlanRev();
  const edit = {split:{wall:3,at:200,part:"b",dx:20,dz:0}};
  const plan = planWallEdit(a.S, edit);
  assert.ok(plan.ok,plan.reason);
  const id = plan.splitJoints[0].newWall;
  assert.ok(id >= 100, JSON.stringify([id,a.S.idc,host.S.idc]));
  assert.equal(planWallEdit(a.S,edit).splitJoints[0].newWall,id);
  a.history.pushHistory();
  assert.ok(commitWallEdit(plan));
  await world.pump();
  assert.equal(host.sync.currentPlanRev(),revision+1);
  assert.deepEqual(b.S.nodes,a.S.nodes);
  const {diffPlans,readPlan} = await a.load("plan_sync/changes");
  assert.deepEqual(diffPlans(readPlan(host.S),readPlan(a.S)),[]);
  assert.ok(uid() > id);
  assert.ok(a.history.undo());
  await world.pump();
  assert.equal(host.S.walls.length,1);
  assert.ok(a.history.redo());
  await world.pump();
  assert.deepEqual(b.S.nodes,a.S.nodes);
  host.net.changeGuestRight("a","view");
  await world.pump();
  assert.equal(planWallEdit(a.S,edit).reason,"readOnly");
});

test("A shared wall card accepts and cancels on the original history edge", withOwnerHome, async t => {
  const world = await prepare(t, async host => {
    const trace = ownerHome("BE_real");
    Object.assign(host.S,trace,{idc:800,items:[],roomMeta:{}});
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.sync.planDocumentChanged();
    host.history.resetSharedDocumentHistory();
  });
  const {host,a,b} = world.apps;
  const {settleWallGesture,offerWallEdit} = await a.load("wall_edit_proposal");
  const {planWallEdit} = await a.load("wall_solve_plan");
  const positions = app => app.S.nodes.map(({x,z})=>[x,z]);
  const original = positions(a);
  for (const action of ["cancel","accept"]) {
    const saved = a.history.captureHistorySession();
    a.history.pushHistory();
    a.S.action = "wall";
    for (const i of [10,23]) a.S.nodes[i].z += 10;
    const local = settleWallGesture(a.S, JSON.parse(saved.model).spatial, {
      cancel: () => a.history.restoreHistorySession(saved)
    });
    assert.equal(local.ok,false);
    const edit = {move:[10,23].map(node=>({node,x:a.S.nodes[node].x,z:a.S.nodes[node].z+10}))};
    const plan = planWallEdit(a.S,edit,{releases:local.broken});
    assert.ok(plan.ok,plan.reason);
    offerWallEdit(a.S,plan,{beforeCommit:()=>a.history.pushHistory()});
    a.S.action = null;
    a.sync.syncStructureIfChanged();
    await world.pump();
    assert.deepEqual(positions(host),positions(a));
    const proposal = a.S.wallEditProposal;
    assert.ok(proposal);
    assert.ok(proposal[action]());
    await world.pump();
    assert.deepEqual(positions(b),positions(a));
    if (action === "accept") {
      assert.ok(a.history.undo());
      await world.pump();
    }
    assert.deepEqual(positions(host),original);
    assert.deepEqual(positions(a),original);
    assert.equal(a.S.wallEditProposal,null);
  }
});

function move(app,x,tag) {
  app.history.pushHistory("Move",tag);
  app.S.items[0].x=x;
  app.sync.syncStructureIfChanged();
}

async function resize(app, index, width) {
  const {S,history} = app;
  const it = S.items[index];
  const {FURN} = await app.load("furniture_models");
  const {requestItemDimension,applyItemDimension} = await app.load("core/project");
  const {requestCabinetDimension,applyCabinetDimension} = await app.load("parametric_cabinet");
  history.beginHistory();
  const result = it.cab ? requestCabinetDimension(it,"width",width,280)
    : requestItemDimension(S,it,"width",width,FURN[it.type]);
  assert.ok(it.cab ? applyCabinetDimension(S,it,result,"keep-layout")
    : applyItemDimension(S,it,result,null,FURN[it.type]));
  history.commitPending();
  app.sync.syncStructureIfChanged();
}

// Invoke the inspector's own length callbacks with the tab's model and
// geometry functions. Only input registration and painting need a DOM.
async function editLength(app,id,value) {
  const {S,history} = app;
  const {wallThicknessLimits} = await app.load("wall_limits");
  const {planWallEdit,commitWallEdit} = await app.load("wall_solve_plan");
  const {normalizeWall,wallLayers} = await app.load("wall_types");
  const {setWallThicknessPreservingClear} = await app.load("constraint_engine");
  const {wallDimSide,nodeDegree} = await app.load("geometry");
  const {setInspectorWallHeight} = await app.load("wall_curves");
  const ui = readFileSync("js/ui.js","utf8");
  const inputs = readFileSync("js/ui/wall_inputs.js","utf8");
  const noop = ()=>{};
  let edit;
  const bindings = {
    S,wallThicknessLimits,setInspectorWallHeight,applyWallPlan(edit) {
      const plan = planWallEdit(S,edit);
      if (plan.ok) assert.ok(commitWallEdit(plan));
      return plan;
    },normalizeWall,wallLayers,setWallThicknessPreservingClear,wallDimSide,nodeDegree,
    document:{getElementById:key=>key==="strengthSlider"?null:{addEventListener:noop}},
    window:{addEventListener:noop},
    bindNum:noop,bindInspectorRotation:noop,wireOpeningGaps:noop,fillProps:noop,renderWarnPanel:noop,
    bindLength(key,fn) { if (key===id) edit=fn; }
  };
  const wire = id==="o_w" ? "wireItemAndRoomInputs" : "wireWalkTogglesAndWallInputs";
  new Function(...Object.keys(bindings),[
    sourceFunctionText(ui,"pinDimSide"),sourceFunctionText(ui,"editEnd"),
    sourceFunctionText(inputs,wire),wire+"();"
  ].join("\n"))(...Object.values(bindings));
  const opening = id==="o_w";
  S.sel={kind:opening?"opening":"wall",ref:opening?S.openings[0]:S.walls[0]};
  history.beginHistory();
  history.commitPending();
  assert.equal(edit(value),value);
  app.sync.syncStructureIfChanged();
}

for (const returning of [false,true]) {
  test("Details dimensions and undo " + (returning ? "after rejoining" : "in the original session"),async t=>{
    const world = await prepare(t,async host=>{
      const {makeSpec} = await host.load("cabinet");
      const {syncCabinetDefinition} = await host.load("parametric_cabinet");
      const {cabinetWidthBinding} = await host.load("core/cabinet_width_binding");
      host.S.nodes=[{x:0,z:200},{x:500,z:200}];
      host.S.walls=[{id:3,a:0,b:1,thickness:10,height:260,lock:true,dimSide:1}];
      host.S.openings=[{id:4,wall:3,type:"door",s:200,width:100,height:210,sill:0,isDouble:true,leafA:60,leafB:40}];
      const cab = {...item,id:2,type:"cabsys",w:120,h:220,d:60,cab:makeSpec("w_classic",120,220,60)};
      cab.cab.auto=false;
      cab.cabinetWidthBinding=cabinetWidthBinding("Wall",{kind:"wall",id:3},380);
      host.S.items.push(cab);
      syncCabinetDefinition(host.S,cab);
      await host.ui.applyData(JSON.parse(host.ui.serialize()));
      host.sync.planDocumentChanged();
      host.history.resetSharedDocumentHistory();
    });
    const {host,a,b} = world.apps;
    if (returning) {
      const model = JSON.parse(host.ui.serialize());
      model.workspace.documentKey="friend";
      await host.visit.startVisit({code:"friend",name:"Friend",model});
      await world.pump();
      await host.visit.goHome();
      host.deliver({t:"admitted",room});
      for (const code of ["a","b"]) {
        await world.apps[code].visit.startVisit({code:"host",name:"Host"});
        world.admit(code);
      }
      await world.pump();
    }
    const {readPlan,diffPlans} = await host.load("plan_sync/changes");
    const snapshot = ({S})=>JSON.parse(JSON.stringify({
      items:S.items.map(({w,h,d,parameterOverrides,configuration,cab,cabinetWidthBinding,locked})=>
        ({w,h,d,parameterOverrides,configuration,cab,cabinetWidthBinding,locked})),
      walls:S.walls,openings:S.openings
    }));
    function check(expected) {
      for (const app of [host,a,b]) {
        assert.deepEqual(snapshot(app),expected);
        const expectedPlan = readPlan(host.S);
        assert.deepEqual(diffPlans(expectedPlan,readPlan(app.S,expectedPlan)),[]);
      }
    }
    for (const [id,first,second] of [[0,44,48],[1,122,124],["w_th",14,18],["w_h",270,280],["o_w",110,120]]) {
      const edit = typeof id==="number" ? resize : editLength;
      const before = snapshot(host);
      await edit(host,id,first);
      await world.pump();
      const middle = snapshot(host);
      if (edit===resize) assert.equal(middle.items[id].w,first);
      check(middle);
      await edit(a,id,second);
      await world.pump();
      if (edit===resize) assert.equal(a.S.items[id].w,second);
      check(snapshot(a));
      assert.ok(a.history.undo());
      await world.pump();
      check(middle);
      assert.ok(host.history.undo());
      await world.pump();
      check(before);
    }
    await resize(host,0,44);
    await world.pump();
    const previous = snapshot(host);
    a.history.pushHistory("Direct width");
    a.S.items[0].w=48;
    a.sync.syncStructureIfChanged();
    await world.pump();
    check(snapshot(host));
    assert.equal(a.S.items[0].parameterOverrides.width,48);
    assert.ok(a.history.undo());
    await world.pump();
    check(previous);
  });
}

test("S1 LAN HTTP boots and exchanges verified blobs without secure APIs", async t=>{
  const original = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis,"crypto");
  t.after(()=>Object.defineProperty(globalThis,"crypto",descriptor));
  Object.defineProperty(globalThis,"crypto",{value:{getRandomValues:original.getRandomValues.bind(original)},configurable:true});
  const {createBlobChannel} = await import("../js/plan_sync/blobs.js");
  const text = "chair".repeat(5000);
  const packet = await createBlobChannel().encode({text});
  assert.equal((await createBlobChannel().decode(packet)).text,text);
  const id = Object.keys(packet.blobs)[0];
  packet.blobs[id] += "!";
  await assert.rejects(createBlobChannel().decode(packet),/Invalid plan content/);
  const world = await prepare(t);
  assert.ok(world.apps.host.sync.hasSharedPlan());
});

test("pump drains a chunked transfer and a following wallRoute edit",async t=>{
  const world = await prepare(t);
  const {host,a,b} = world.apps;
  a.S.blueprintTrace = {dataUrl:"data:image/png;base64,"+"a".repeat(300000)};
  a.sync.syncStructureIfChanged();
  a.S.mep.wallRoute = !a.S.mep.wallRoute;
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of [host,b]) {
    assert.equal(app.S.blueprintTrace?.dataUrl,a.S.blueprintTrace.dataUrl);
    assert.equal(app.S.mep.wallRoute,a.S.mep.wallRoute);
  }
});

for (const border of ["last guest leaves","host disconnects"]) {
  test("S3 undo after "+border,async t=>{
    const world = await prepare(t);
    const {host,a} = world.apps;
    move(host,30);
    a.history.pushHistory("Peer");
    a.S.items[0].z=72;
    await world.pump();
    if (border==="host disconnects") host.socket.close();
    else for (const code of ["a","b"]) host.deliver({t:"left",code,room});
    move(host,50);
    move(host,60);
    for (const x of [50,30,0]) {
      assert.equal(host.history.undo(),true);
      assert.equal(host.S.items[0].x,x);
      assert.equal(host.S.items[0].z,72);
    }
    assert.equal(host.history.undo(),false);
    assert.equal(host.history.redo(),true);
    assert.equal(host.S.items[0].x,30);
  });
}

test("S4 first join preserves earlier undo and redo without reverting a peer",async t=>{
  const world = await prepare(t,host=>{move(host,10);move(host,20);});
  const {host,a,b} = world.apps;
  a.history.pushHistory("Peer");
  a.S.items[0].z=78;
  await world.pump();
  for (const [action,x] of [["undo",10],["undo",0],["redo",10],["redo",20]]) {
    assert.equal(host.history[action](),true);
    await world.pump();
    for (const app of [host,a,b]) assert.deepEqual([app.S.items[0].x,app.S.items[0].z],[x,78]);
  }
});

test("S4 a redo branch already open at first join stays reversible",async t=>{
  const world = await prepare(t,host=>{
    move(host,10);
    move(host,20);
    host.history.undo();
  });
  const {host,a} = world.apps;
  assert.equal(host.history.redo(),true);
  await world.pump();
  assert.equal(a.S.items[0].x,20);
  assert.equal(host.history.undo(),true);
  assert.equal(host.S.items[0].x,10);
});

test("S4 an empty step never reports a successful shared undo",async t=>{
  const world = await prepare(t);
  const {host} = world.apps;
  host.history.pushHistory("Empty");
  assert.equal(host.history.undo(),false);
  assert.equal(host.history.redo(),false);
});

test("S4 a step that changed nothing does not stand in the way of older ones",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  const was = host.S.items[0].x;
  move(host,25);
  await world.pump();
  host.history.pushHistory("Empty");
  for (let i=0;i<3 && host.S.items[0].x===25;i++) host.history.undo();
  await world.pump();
  assert.equal(host.S.items[0].x,was);
  assert.equal(a.S.items[0].x,was);
});

test("S5 home retains peer edits after a visit and a later solo undo",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  move(host,30);
  a.history.pushHistory("Peer");
  a.S.items[0].z=72;
  await world.pump();
  const model = JSON.parse(host.ui.serialize());
  model.workspace.documentKey="friend";
  await host.visit.startVisit({code:"friend",name:"Friend",model});
  move(host,90);
  assert.equal(host.history.undo(),true);
  assert.equal(host.history.undo(),false);
  await host.visit.goHome();
  move(host,50);
  assert.equal(host.history.undo(),true);
  assert.equal(host.S.items[0].x,30);
  assert.equal(host.history.undo(),true);
  assert.deepEqual([host.S.items[0].x,host.S.items[0].z],[0,72]);
});

test("S5 a returning guest sees the owner's redo and can keep editing",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  move(host,30);
  a.history.pushHistory("Peer depth");
  a.S.items[0].z=72;
  await world.pump();
  const model = JSON.parse(host.ui.serialize());
  model.workspace.documentKey="friend";
  await host.visit.startVisit({code:"friend",name:"Friend",model});
  await world.pump();
  assert.equal(a.visit.isVisiting(),false);
  await host.visit.goHome();
  host.deliver({t:"admitted",room});
  assert.ok(host.history.undo());
  assert.deepEqual([host.S.items[0].x,host.S.items[0].z],[0,72]);
  assert.ok(host.history.redo());
  assert.deepEqual([host.S.items[0].x,host.S.items[0].z],[30,72]);

  await a.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await world.pump();
  const {readPlan} = await host.load("plan_sync/changes");
  assert.deepEqual(readPlan(a.S),readPlan(host.S));
  a.history.pushHistory("Peer rotation");
  a.S.items[0].rot=90;
  await world.pump();
  assert.deepEqual(readPlan(a.S),readPlan(host.S));
  const {x,z,rot} = host.S.items[0];
  assert.deepEqual([x,z,rot],[30,72,90]);
});

test("S5 visiting isolates history and Go Home restores the personal branch",async t=>{
  const world = await prepare(t,host=>move(host,80));
  const {a} = world.apps;
  await a.visit.goHome();
  a.S.workspace.documentKey="personal";
  a.sync.planDocumentChanged();
  a.history.resetSharedDocumentHistory();
  move(a,5);
  move(a,15);
  a.history.undo();
  await a.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await world.pump();
  assert.equal(a.history.undo(),false);
  move(a,90);
  move(a,110);
  await world.pump();
  await a.visit.goHome();
  assert.equal(a.S.items[0].x,5);
  assert.equal(a.history.redo(),true);
  assert.equal(a.S.items[0].x,15);
  assert.equal(a.history.undo(),true);
  assert.equal(a.history.undo(),true);
  assert.equal(a.history.undo(),false);
  assert.equal(a.S.workspace.documentKey,"personal");
  assert.equal(a.S.items[0].x,0);
});

test("J1 reload with the same friend code gets fresh decisions, tokens and allocations",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  move(a,10);
  move(a,20);
  await world.pump();
  const oldId = (await a.load("state")).uid();
  host.deliver({t:"left",code:"a",room});
  await world.open("a","fresh-guest");
  const fresh = world.apps.a;
  await world.turn();
  await fresh.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await world.pump();
  assert.notEqual((await fresh.load("state")).uid(),oldId);
  for (const x of [60,70,80]) {
    move(fresh,x);
    await world.pump();
    assert.equal(host.S.items[0].x,x);
  }
  for (const x of [70,60,20]) {
    assert.equal(fresh.history.undo(),true);
    await world.pump();
    assert.equal(host.S.items[0].x,x);
  }
  assert.equal(fresh.history.undo(),false);
});

async function drain(world) {
  await world.turn();
  await Promise.all(Object.values(world.apps).flatMap(app=>app.sync.pendingWork()));
  await world.turn();
  return world.take();
}

// H: owner handles hello, S: guest receives snapshot, E: owner edits,
// L: release the original chair request. Only the original is held.
const recoveryOrders = ["EHSL","EHLS","ELHS","HESL","HELS","HSEL","HSLE","HLSE","HLES","LEHS","LHES","LHSE"];
for (const order of ["EL",...recoveryOrders]) {
  const timeout = order !== "EL";
  test("Held chair request, "+(timeout ? "timeout "+order : "ordinary acknowledgement"),async t=>{
    const upper = order.indexOf("L") < order.indexOf("S");
    const world = await prepare(t,host=>{
      host.S.items = [{...item,id:101,type:"table",x:220},{...item,id:102,x:500}];
      host.S.idc = 103;
    },upper ? ["a","b"] : ["a"]);
    const {host,a} = world.apps;
    const peers = Object.values(world.apps);
    if (upper) {
      const floor = host.floors.addFloor("Upper",300,true);
      await host.floors.switchFloorAndWait(floor.id);
      host.sync.syncStructureIfChanged();
      await world.pump();
      await a.floors.switchFloorAndWait(floor.id);
    }
    const revision = host.sync.currentPlanRev();
    const floorId = a.S.workspace.activeFloor;
    const poses = app => {
      const items = app.S.workspace.activeFloor === floorId ? app.S.items :
        app.S.workspace.floors.find(f=>f.id===floorId).scene.spatial.instances;
      return items.map(it=>it.x);
    };
    const edit = (app,index,x)=>{
      app.history.pushHistory();
      app.S.items[index].x=x;
      assert.ok(app.sync.syncStructureIfChanged());
    };
    a.history.resetSharedDocumentHistory();
    if (timeout) t.mock.timers.enable({apis:["setTimeout"]});
    edit(a,1,600);
    edit(a,0,250);
    const [late,table] = await drain(world);
    assert.deepEqual([late.data.sequence,table.data.sequence],[1,2]);
    world.deliver(table);
    for (const msg of await drain(world)) if (!timeout || msg.to !== "a") world.deliver(msg);
    if (timeout) {
      // A missing acknowledgement forces a real resync on the same session.
      t.mock.timers.tick(15000);
      assert.equal(a.S.items[1].x,600);
    }
    const [hello] = await drain(world);
    if (timeout) assert.equal(hello.data.k,"plan_hello");
    else assert.equal(hello,undefined);
    let snapshot, behindSnapshot = [];
    const flush = async ()=>{
      for (let messages = await drain(world); messages.length; messages = await drain(world)) {
        for (const msg of messages) {
          if (msg.data.k==="plan_sync") snapshot=msg;
          else if (snapshot && msg.to==="a") behindSnapshot.push(msg);
          else world.deliver(msg);
        }
      }
    };
    let last;
    for (const event of order) {
      if (event==="H") world.deliver(hello);
      if (event==="S") {
        assert.equal(snapshot.data.k,"plan_sync");
        world.deliver(snapshot);
        snapshot = undefined;
        for (const msg of behindSnapshot) world.deliver(msg);
        behindSnapshot = [];
      }
      if (event==="E") {
        // A retry that already reached the owner counts as the first delivery.
        last = host.S.items[1].x === 600 ? 550 : 600;
        edit(host,1,550);
      }
      if (event==="L") world.deliver(late);
      await flush();
      if (event==="E" && !timeout) {
        assert.equal(a.sync.planSyncState.pending,1);
        assert.equal(a.sync.currentPlanRev(),revision+2);
        assert.equal(a.S.items[1].x,600);
      }
      if (event==="S" && order.indexOf("S")<order.indexOf("L"))
        assert.equal(a.S.items[1].x,600);
    }
    await world.pump();
    for (const app of peers) {
      assert.deepEqual(poses(app),[250,last]);
      assert.equal(app.sync.currentPlanRev(),revision+3);
    }
    assert.equal(a.sync.planSyncState.pending,0);
    assert.ok(a.history.undo());
    await world.pump();
    for (const app of peers) assert.deepEqual(poses(app),[220,last]);
    assert.ok(a.history.undo());
    await world.pump();
    for (const app of peers) assert.deepEqual(poses(app),[220,550]);
  });
}

test("Lost refusal stays visible until the timeout snapshot reports it once",async t=>{
  const world = await prepare(t,host=>host.S.items.push({...item,id:2}));
  const {host,a,b} = world.apps;
  a.history.resetSharedDocumentHistory();
  t.mock.timers.enable({apis:["setTimeout"]});
  move(a,600);
  a.history.pushHistory("Move");
  a.S.items[1].x=250;
  a.sync.syncStructureIfChanged();
  const [first,second] = await drain(world);
  world.deliver({...first,data:{...first.data,rightVersion:0}});
  world.deliver(second);
  const replies = await drain(world);
  const refusal = replies.find(msg=>msg.data.k==="plan_failed");
  assert.equal(refusal.data.reason,"access");
  for (const msg of replies) if (msg!==refusal) world.deliver(msg);
  await world.pump();
  assert.equal(a.sync.planSyncState.pending,1);
  assert.equal(a.S.items[0].x,600);
  assert.equal(host.S.items[0].x,0);
  t.mock.timers.tick(15000);
  await world.pump();
  const {t:translate} = await a.load("i18n");
  const notices = ()=>a.S.notices.filter(message=>message===translate("fl_plan_refused")).length;
  assert.equal(notices(),1);
  assert.equal(a.sync.planSyncState.pending,0);
  world.deliver(refusal);
  await world.pump();
  assert.equal(notices(),1);
  assert.equal(a.S.items[1].x,250);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of [host,a,b]) assert.deepEqual(app.S.items.map(it=>it.x),[0,0]);
});

test("J1 reconnect keeps outstanding requests and the allocation cursor",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  const {uid} = await a.load("state");
  const first = uid();
  move(a,19);
  await world.turn();
  world.take();
  a.socket.close();
  host.deliver({t:"left",code:"a",room});
  a.reconnect();
  world.admit("a");
  await world.pump();
  assert.equal(uid(),first+1);
  assert.equal(host.S.items[0].x,19);
  assert.equal(a.history.undo(),true);
  await world.pump();
  assert.equal(host.S.items[0].x,0);
});

test("J2 refusal of a later coalesced edit leaves the acknowledged step undoable",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  move(a,10,"drag");
  await world.pump();
  move(a,20,"drag");
  await world.turn();
  const requests = world.take();
  host.net.changeGuestRight("a","view");
  host.net.changeGuestRight("a","edit");
  for (const request of requests) world.deliver(request);
  await world.pump();
  assert.equal(a.S.items[0].x,10);
  assert.equal(a.history.undo(),true);
  await world.pump();
  assert.equal(host.S.items[0].x,0);
});

test("J2 a delayed edit in B is refused after switching to A",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  const options = await host.load("design_options");
  host.history.pushHistory("Copy");
  const copy = options.createOption("New Kitchen");
  move(host,10);
  await world.pump();
  assert.equal(a.S.workspace.designOption.active,copy);
  host.history.pushHistory("Switch");
  await options.switchOption("option-1");
  host.sync.syncStructureIfChanged();
  const count = a.S.notices.length;
  move(a,90);
  await world.pump();
  for (const app of [host,a]) {
    assert.equal(app.S.items[0].x,0);
    assert.equal(app.S.workspace.designOptions[0].floors[0].scene.spatial.instances[0].x,10);
  }
  assert.ok(a.S.notices.length>count);
  assert.equal(a.history.undo(),false);
});

test("J2 deleting and recreating an option cannot redirect its delayed edit",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  const options = await host.load("design_options");
  const old = options.createOption("First copy");
  host.sync.syncStructureIfChanged();
  await world.pump();
  await options.switchOption("option-1");
  options.deleteOption(old);
  const fresh = options.createOption("Second copy");
  host.sync.syncStructureIfChanged();
  move(a,99);
  await world.pump();
  assert.notEqual(fresh,old);
  assert.equal(host.S.items[0].x,0);
  assert.equal(a.S.items[0].x,0);
});

test("J4 deleting the owner's active floor advances the saved revision",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  const floor = a.floors.addFloor("Upper",300,true);
  await a.floors.switchFloorAndWait(floor.id);
  a.sync.syncStructureIfChanged();
  await world.pump();
  const persist = await host.load("persist");
  persist.markSaved();
  const revision = persist.getDirtyRevision();
  a.floors.removeFloor("g");
  a.sync.syncStructureIfChanged();
  await world.pump();
  assert.equal(host.S.workspace.activeFloor,floor.id);
  assert.ok(persist.getDirtyRevision()>revision);
  assert.equal(persist.isDirty(),true);
});

test("J7 releasing a 3D survey vertex flushes both directions without another action",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  host.S.action="surveyVertex";
  move(a,40);
  await world.turn();
  for (const message of world.take()) world.deliver(message);
  await world.turn();
  host.history.pushHistory("Vertex");
  host.S.surveyFeatures=[{id:7,points:[{x:1,z:2}]}];
  const source = readFileSync("js/planner_3d.js","utf8");
  const cancel = new Function("S","requestRender","schedulePlanCommit",
    "let vertexDrag = {}; "+sourceFunctionText(source,"cancelVertex")+"; cancelVertex();");
  cancel(host.S,()=>{},host.sync.schedulePlanCommit);
  await world.turn();
  assert.equal(host.S.items[0].x,40);
  await world.pump();
  assert.equal(a.S.surveyFeatures[0].points[0].x,1);
});

test("J7 ending a gesture without a render releases waiting changes",async t=>{
  const world = await prepare(t);
  const {host,a} = world.apps;
  host.S.action="pan";
  move(a,41);
  await world.turn();
  for (const message of world.take()) world.deliver(message);
  await world.turn();
  host.S.action=null;
  await new Promise(resolve=>setTimeout(resolve,60));
  assert.equal(host.S.items[0].x,41);
});
test("Production sessions, history, admission and transport",async t=>{
  const world = await prepare(t);
  const {host,a,b}=world.apps;
  move(b,10);
  move(a,20);
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,0);
  await world.pump();
  for (const app of [host,a,b]) assert.equal(app.S.items[0].x,10);
  move(a,44);
  await world.turn();
  world.take();
  a.deliver({t:"pending",room});
  assert.equal(a.canEditPlan(),false);
  assert.equal(a.S.items[0].x,44);
  a.S.items[0].x=45;
  a.sync.syncStructureIfChanged();
  assert.equal(a.S.items[0].x,44);
  world.admit("a");
  await world.pump();
  assert.equal(a.canEditPlan(),true);
  for (const app of [host,a,b]) assert.equal(app.S.items[0].x,44);
  move(a,55);
  await world.turn();
  const requests=world.take();
  host.net.changeGuestRight("a","view");
  host.net.changeGuestRight("a","edit");
  for (const msg of requests) world.deliver(msg);
  await world.pump();
  for (const app of [host,a,b]) assert.equal(app.S.items[0].x,44);
  // A retransmission after a different author writes the same field must
  // return the original outcome without publishing another revision.
  move(a,51);
  await world.turn();
  const retry=world.take();
  for (const msg of retry) world.deliver(msg);
  await world.pump();
  move(b,44);
  await world.pump();
  const rev=host.sync.currentPlanRev();
  for (const msg of retry) world.deliver(msg);
  await world.pump();
  assert.equal(host.sync.currentPlanRev(),rev);
  for (const app of [host,a,b]) assert.equal(app.S.items[0].x,44);
  await simulate(world);
  await designTrials(world);
  await floors(world);
  await reload(world);
});
// The oracle keeps one ordered list per saved property. Its input is the
// user's intent, before the production diff or any network response.
const fields = [
  ["x",s=>s.items[0],s=>s.spatial.instances[0],"x"],
  ["z",s=>s.items[0],s=>s.spatial.instances[0],"z"],
  ["wallColor",s=>s,s=>s,"wallColor"],
  ["hour",s=>s,s=>s,"hour"],
  ["north",s=>s,s=>s,"northAngle"],
  ["estimate",s=>s.workspace.estimate,s=>s.workspace.estimate,"labor"],
  ["roof",s=>s.roof,s=>s.roof,"pitch"],
  ["annotation",s=>s.annotations[0],s=>s.spatial.annotations[0],"x"],
  ["circuit",s=>s.mep.circuits[0],s=>s.mep.circuits[0],"number"],
  ["observation",s=>s.workspace.survey.observations[0],s=>s.workspace.survey.observations[0],"value"],
  ["marker",s=>s.markers[0],s=>s.spatial.markers[0],"x"],
  ["preset",s=>s.spatial.cabinetPresets[0],s=>s.spatial.cabinetPresets[0],"w"],
  ["view",s=>s.workspace.cameraViews[0],s=>s.workspace.cameraViews[0],"hour"],
  ["site",s=>s.site,s=>s.site,"groundRot"]
];

function checkSaved(saved,expected) {
  for(const [name,,read,key] of fields)
    assert.equal(read(saved)[key],expected.get(name),name);
}

async function simulate(world) {
  const {host,a,b}=world.apps;
  const apps=[host,a,b];
  const s=host.S;
  s.workspace.estimate={labor:25};
  s.roof={pitch:12};
  s.annotations=[{id:21,kind:"note",x:1,z:10,text:"Study"}];
  s.mep.circuits=[{id:25,number:1}];
  s.workspace.survey.observations=[{id:"survey",value:25}];
  s.markers=[{id:22,x:1,z:10}];
  s.spatial.cabinetPresets=[{id:"cab",name:"Study",w:40}];
  s.workspace.cameraViews=[{id:"camera",hour:12}];
  host.sync.syncStructureIfChanged();
  await world.pump();
  const expected=new Map(fields.map(([name,read,,key])=>[name,read(s)[key]]));
  const started=performance.now();
  for (let seed=1;seed<=300;seed++) {
    const writes = new Map([...expected].map(([name,value])=>[name,[{value,active:true}]]));
    let value=seed;
    const random=n=>Math.floor((value=(Math.imul(value,1664525)+1013904223)>>>0)/4294967296*n);
    const stack = new Map(apps.map(app=>[app,[]]));
    const redo = new Map(apps.map(app=>[app,[]]));
    for(const app of apps) app.history.resetSharedDocumentHistory();
    for(let i=0;i<12;i++) {
      const app=apps[random(3)], steps=stack.get(app), undone=redo.get(app);
      const action=random(6);
      if(action===0 && steps.length || action===1 && undone.length) {
        const back=action===0;
        const batch=(back ? steps : undone).pop();
        assert.ok(back ? app.history.undo() : app.history.redo());
        for(const write of batch) write.active=!back;
        (back ? undone : steps).push(batch);
      } else {
        const [name,read,,key]=fields[random(fields.length)];
        const value=seed*100+i+1;
        const coalesce=steps.length && !undone.length && action===2;
        const tag=coalesce ? steps.at(-1).tag : "move-"+i;
        app.history.pushHistory(name,tag);
        read(app.S)[key]=value;
        app.sync.syncStructureIfChanged();
        const write={value,active:true};
        if(!coalesce) steps.push(Object.assign([],{tag}));
        steps.at(-1).push(write);
        writes.get(name).push(write);
        undone.length=0;
      }
      await world.pump();
      for(const [name,list] of writes) expected.set(name,list.findLast(w=>w.active).value);
      for(const peer of apps) checkSaved(JSON.parse(peer.ui.serialize()),expected);
    }
  }
  for (const [name,,read,key] of fields) {
    const corrupted=JSON.parse(host.ui.serialize());
    read(corrupted)[key]=-1;
    assert.throws(()=>checkSaved(corrupted,expected),assert.AssertionError,name);
  }
  console.log("300 production seeds in "+Math.round(performance.now()-started)+" ms");
}

// Each intent names the serializer field to inspect. Neither this model nor
// the checks use readPlan, diffPlans, the host's accepted changes or its journal.
const edits = [
  ["wallColor",s=>s,"wallColor"], ["hour",s=>s,"hour"], ["northAngle",s=>s,"northAngle"],
  ["floorTex",s=>s,"floorTex"], ["roof",s=>s,"roof"], ["ignoredWarnings",s=>s,"ignoredWarnings"],
  ["site",s=>s,"site"], ["blueprintTrace",s=>s,"blueprintTrace"], ["wallDrawDefaults",s=>s,"wallDrawDefaults"],
  ...["constraints","comments","drawings","cameraViews","designOptions","userLayers","guidance","survey",
    "navigationProfile","estimate","codeProfile","draftingStandard","sheetInfo","sun","name"].map(key=>[key,s=>s.workspace,key]),
  ...["circuits","branches","profile","routePolicy","snapAngle","wallRoute"].map(key=>[key,s=>s.mep,key]),
  ...["markers","annotations","cabinetPresets","planVars","surveyFeatures","wallCons","roomCons"].map(key=>[key,s=>s.spatial,key]),
  ["bindings",s=>s.smarthome,"bindings"], ["scenes",s=>s.smarthome,"scenes"], ["automations",s=>s.smarthome,"automations"],
  ["definition",s=>s.parametric,"definitions"]
];

async function designTrials(world) {
  const {host,a,b}=world.apps;
  const apps=[host,a,b];
  const order=edits.slice();
  let seed=98;
  for(let i=order.length-1;i>0;i--) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const j=seed%(i+1);
    [order[i],order[j]]=[order[j],order[i]];
  }
  const expected = new Map();
  for (const [index,[name,group,key]] of order.entries()) {
    const app=apps[index%3], source=group(app.S);
    const old=source[key];
    const id="test-"+index;
    app.history.pushHistory(name);
    let next;
    if (name==="definition") {
      const {commitDefinition}=await import("../js/core/project.js");
      const def=structuredClone(old["builtin:chair"]);
      def.parts=[{id:"part",kind:"box",color:"#cc3344"}];
      commitDefinition(app.S,def);
      next=source[key];
    } else if (name==="survey") next={...old,observations:[{id,value:17}]};
    else if (name==="guidance") next={...old,rooms:[{id,name:"Study"}]};
    else if (name==="surveyFeatures") next=[{id,kind:"point",label:"Survey",category:"site",locked:false,points:[{x:1,y:0,z:2}]}];
    else if (name==="wallCons") next=[{id,type:"horizontal"}];
    else if (name==="site") next={...old,lat:21};
    else if (name==="blueprintTrace") next={dataUrl:"data:image/png;base64,"+"a".repeat(300000)};
    else if (name==="profile") next={id};
    else if (name==="scenes") next=[...old,{id,builtin:false,name:"Evening"}];
    else if (name==="automations") next=[...old,{id,name:"Automatic"}];
    else if (Array.isArray(old) || ["constraints","comments","drawings","cameraViews","designOptions","userLayers"].includes(name))
      next=[{id,kind:"note",name:"New",x:10,z:0}];
    else if (typeof old==="boolean") next=!old;
    else if (typeof old==="string") next="test";
    else if (typeof old==="number") next=29;
    else next={...old,sharedValue:index};
    source[key]=next;
    app.sync.syncStructureIfChanged();
    await world.pump(name==="blueprintTrace" ? ()=>apps.every(p=>p.S.blueprintTrace?.dataUrl===next.dataUrl) : undefined);
    const value=JSON.parse(JSON.stringify(next));
    expected.set(name,{group,key,value});
    for (const peer of apps) {
      const saved=JSON.parse(peer.ui.serialize());
      if (name==="definition") {
        assert.equal(group(saved)[key]["builtin:chair"].revision,value["builtin:chair"].revision);
        assert.equal(group(saved)[key]["builtin:chair"].parts[0].color,"#cc3344");
      } else assert.deepEqual(group(saved)[key],value,name+" "+peer.net.NET.code);
    }
    if (index%5===0) {
      assert.ok(app.history.undo());
      await world.pump();
      assert.ok(app.history.redo());
      await world.pump();
    }
  }
  for (const peer of apps) {
    const saved=JSON.parse(peer.ui.serialize());
    for (const [name,{group,key,value}] of expected) {
      if (name==="definition") assert.equal(group(saved)[key]["builtin:chair"].parts[0].color,"#cc3344");
      else assert.deepEqual(group(saved)[key],value,name);
    }
  }
  // A lost edit on all replicas must fail even though the replicas agree.
  const identical = JSON.parse(host.ui.serialize());
  for (const [name,{group,key,value}] of expected) {
    const corrupted=structuredClone(identical);
    delete group(corrupted)[key];
    assert.throws(()=>assert.deepEqual(group(corrupted)[key],value,name),assert.AssertionError);
  }
  // Restore the original design before exercising the real floor codec.
  for (const [name,group,key] of order) {
    if (name==="blueprintTrace" || name==="wallCons" || name==="roomCons" ||
        name==="designOptions" || name==="userLayers" || name==="drawings") {
      const value=name==="blueprintTrace" ? null : [];
      group(host.S)[key]=value;
    }
  }
  host.sync.syncStructureIfChanged();
  await world.pump(()=>apps.every(p=>!p.S.blueprintTrace));
}

async function floors(world) {
  const {host,a,b}=world.apps;
  a.history.pushHistory("Design");
  a.S.annotations=[{id:81,kind:"note",x:10,z:10,text:"Note"}];
  a.S.roof={pitch:12};
  a.S.workspace.survey={observations:[{id:"a",value:20}]};
  b.history.pushHistory("Survey");
  b.S.workspace.survey={observations:[{id:"b",value:15}]};
  a.sync.syncStructureIfChanged();
  b.sync.syncStructureIfChanged();
  await world.pump();
  for(const app of [host,a,b]) {
    assert.equal(app.S.workspace.survey.observations.length,2);
    assert.equal(app.S.annotations[0].text,"Note");
  }
  a.history.pushHistory("Duplicate");
  const floor=a.floors.addFloor("Copy",300,true);
  await a.floors.switchFloorAndWait(floor.id);
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of [host,a,b]) {
    const copy=app.ui.sceneObject(true).workspace.floors.find(f=>f.id===floor.id);
    assert.equal(copy.scene.spatial.annotations[0].text,"Note");
    assert.equal(copy.scene.roof.pitch,12);
  }
  a.history.pushHistory("Remove");
  a.floors.removeFloor("g");
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of [host,a,b]) {
    assert.equal(app.S.workspace.activeFloor,floor.id);
    assert.equal(app.S.items.length,1);
  }
  move(b,321);
  await world.pump();
  assert.equal(host.S.items[0].x,321);
}

async function reload(world) {
  const {host,a,b}=world.apps;
  move(a,432);
  await world.turn();
  world.take();
  for (const guest of [a,b]) guest.deliver({t:"pending",room});
  assert.equal(a.canEditPlan(),false);
  assert.equal(a.S.items[0].x,432);
  const previous=host.ui.sceneObject(true);
  const savedX=previous.spatial.instances[0].x;
  const fresh=await world.replaceHost(previous);
  for (const code of ["a","b"]) world.admit(code);
  await world.pump();
  for (const app of [fresh,a,b]) {
    assert.ok(app.canEditPlan());
    assert.equal(app.S.items[0].x,savedX);
  }
}

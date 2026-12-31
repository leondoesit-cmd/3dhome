import test from "node:test";
import assert from "node:assert/strict";
import {tabs} from "./helpers/shared_plan_app.mjs";
import {readFileSync} from "node:fs";
import {sourceFunctionText,parseSource} from "./helpers/source_function.mjs";

const item = {id:1,type:"chair",x:0,z:0,w:40,d:40,h:80};
const room = "apt:host";
async function openHouse(t, names=["host","a","b"]) {
  t.mock.method(globalThis,"setInterval",()=>0);
  const world = await tabs(t,names);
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
  return world;
}
async function prepare(t, beforeJoin, beforeVisit, names) {
  const world=await openHouse(t,names);
  const {host,a}=world.apps;
  await beforeJoin?.(host);
  await beforeVisit?.(a);
  for (const code of Object.keys(world.apps).filter(code=>code!=="host")) {
    await world.apps[code].visit.startVisit({code:"host",name:"Host"});
    world.admit(code);
  }
  await world.pump();
  for (const app of Object.values(world.apps)) assert.ok(app.canEditPlan(),app.S.notices.join(","));
  return world;
}
function move(app,x,tag) {
  app.history.pushHistory("Move",tag);
  app.S.items[0].x=x;
  app.sync.syncStructureIfChanged();
}

async function optionWorld(t) {
  const world=await prepare(t);
  const {host}=world.apps;
  const options=await host.load("design_options");
  host.history.pushHistory("Copy");
  const copy=options.createOption("Kitchen");
  move(host,10);
  await world.pump();
  assert.equal(world.apps.a.S.workspace.designOption.active,copy);
  return world;
}
async function switchBack(app) {
  app.history.pushHistory("Switch");
  assert.ok(await (await app.load("design_options")).switchOption("option-1"));
  app.sync.syncStructureIfChanged();
}


import {isProjectFile} from "../js/core/project_store.js";

async function cabinets(t) {
  return prepare(t,async host=>{
    const lib=await host.load("cabinet");
    const cab=lib.makeSpec("k_upper",180,72,35);
    host.S.items=[{...item,type:"cabsys",w:180,h:72,d:35,cab}];
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.history.resetSharedDocumentHistory();
  });
}
async function changeColumn(app,col,action="splitColumn") {
  const lib=await app.load("cabinet");
  const sp=()=>app.S.items[0].cab;
  const {moveColumn}=await app.load("cabinet_layout_ops");
  const scope={sp,E:{sel:{col}},T:()=>"",isCorner:lib.isCorner,isFloat:lib.isFloat,moveColumn,
    api:{act:()=>app.history.pushHistory("Columns","designer"),touch(){},changed(){
      lib.normalizeSpec(sp(),180,72,35);
      app.sync.syncStructureIfChanged();
    }}};
  const fn=sourceFunctionText(readFileSync("js/ui_cabinet_inspect.js","utf8"),action);
  Function(...Object.keys(scope),"return ("+fn+")")(...Object.values(scope))(col===1?-1:1);
}
const cols=app=>app.S.items[0].cab.cols;
const all=world=>Object.values(world.apps);
const order=app=>cols(app).map(c=>c.id);
async function flush(world) {
  await world.turn();
  await Promise.all(all(world).flatMap(app=>app.sync.pendingWork()));
  await world.turn();
}
for (const duplicate of [false,true]) test("C complete inactive scene "+duplicate,async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  a.history.pushHistory("Floor");
  await a.floors.addFloor("Upper",300,duplicate);
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of all(world)) {
    const saved=JSON.parse(app.ui.serialize());
    assert.equal(saved.workspace.floors.length,2);
    assert.ok(isProjectFile(saved),app.net.NET.code);
    const upper=saved.workspace.floors[1].scene.spatial;
    assert.equal(upper.instances.length,duplicate?1:0);
    for (const key of ["nodes","walls","openings","markers","slabOpenings","annotations","wallCons","roomCons","planVars"])
      assert.ok(Array.isArray(upper[key]),key);
  }
});

test("A guest can undo and redo a dock on a locked textured wall in both planners",async t=>{
  const world = await prepare(t,async host=>{
    const {S} = host;
    S.nodes = [[0,0],[400,0],[400,300],[0,300],[0,-400],[400,-400],[400,-100],[0,-100]]
      .map(([x,z],i)=>({x,z,vid:"v"+i}));
    S.walls = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4]]
      .map(([a,b],i)=>({id:i+1,a,b,thickness:10,height:270}));
    const oak = {tex:"mat:oak_natural",texScale:83,texBump:0.3,sheen:"satin"};
    Object.assign(S.walls[0],{...oak,locked:true,texSide:1,
      finishZones:[{id:"paint:paper:relief",kind:"full",side:-1,tex:oak.tex,scale:oak.texScale}]});
    Object.assign(S.walls[6],oak);
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.sync.planDocumentChanged();
  },undefined,["host","a"]);
  const {a} = world.apps;
  const wall = app => app.S.walls.find(w=>w.id===1);
  const before = structuredClone(wall(a));
  a.history.pushHistory("Dock");
  for (const node of a.S.nodes.slice(4)) node.z += 100;
  a.S.walls[5].b = 1;
  a.S.walls[7].a = 0;
  a.S.walls.splice(6,1);
  a.S.nodes.splice(6,2);
  delete wall(a).texSide;
  delete wall(a).finishZones;
  a.sync.syncStructureIfChanged();
  await world.pump();
  const docked = structuredClone(wall(a));
  assert.equal(docked.texSide,undefined,a.S.notices.join(" "));
  for (const app of all(world)) assert.deepEqual(wall(app),docked);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.deepEqual(wall(app),before);
  assert.ok(a.history.redo());
  await world.pump();
  for (const app of all(world)) assert.deepEqual(wall(app),docked);
});

test("E switch undo preserves both alternatives",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps;
  await switchBack(host);
  await world.pump();
  move(a,45);
  await world.pump();
  const pos=host.history.currentHistoryId(), n=host.S.notices.length;
  assert.equal(host.history.undo(),false);
  assert.equal(host.history.currentHistoryId(),pos);
  assert.ok(host.S.notices.length>n);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(app.S.items[0].x,45);
    assert.equal(app.S.workspace.designOptions[0].floors[0].scene.spatial.instances[0].x,10);
  }
  assert.ok(a.history.undo());
  await world.pump();
  assert.ok(host.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,10);
});

test("E undo after round trip actually changes the active copy",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps, copy=host.S.workspace.designOption.active;
  move(a,50);
  await world.pump();
  await switchBack(host);
  await world.pump();
  host.history.pushHistory("Return");
  await (await host.load("design_options")).switchOption(copy);
  host.sync.syncStructureIfChanged();
  await world.pump();
  const pos=a.history.currentHistoryId();
  const ok=a.history.undo();
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,ok?10:50);
  if (!ok) assert.equal(a.history.currentHistoryId(),pos);
});

test("F restarted owner drops unconfirmed moves",async t=>{
  const world=await prepare(t);
  const {host,a,b}=world.apps;
  move(a,12);
  await flush(world);
  for (const msg of world.take()) world.deliver(msg);
  await flush(world);
  assert.equal(host.S.items[0].x,12);
  world.take();
  move(host,99);
  await flush(world);
  world.take();
  for (const app of [a,b]) app.deliver({t:"pending",room});
  const n=a.S.notices.length;
  await world.replaceHost(host.ui.sceneObject(true));
  for (const code of ["a","b"]) world.admit(code);
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,99);
  assert.equal(world.apps.host.sync.currentPlanRev(),0);
  assert.ok(a.S.notices.length>n);
});

test("G designer discards only its own split",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps, session=await a.load("cabinet_session");
  const base=JSON.parse(JSON.stringify(session.captureCabinetSession(a.S,a.S.items[0])));
  await changeColumn(a,0);
  await changeColumn(b,2);
  await world.pump();
  const right=order(b).at(-1);
  session.restoreCabinetSession(a.S,a.S.items[0],base);
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of all(world)) {
    assert.equal(cols(app).length,4);
    assert.equal(order(app).at(-1),right);
  }
});

test("K concurrent split of the same column fits once",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await changeColumn(b,0);
  await world.pump();
  for (const app of all(world)) {
    assert.deepEqual(cols(app).map(c=>c.w),[27.9,27.9,57.6,57.6]);
    assert.equal(app.sync.currentPlanRev(),1);
  }
  assert.ok(b.S.notices.length);
});

test("L nested door conflict keeps the history branch",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await world.pump();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await world.pump();
  const tree=a.history.historyTree(),pos=a.history.currentHistoryId(),n=a.S.notices.length;
  assert.equal(a.history.undo(),false);
  assert.deepEqual(a.history.historyTree(),tree);
  assert.equal(a.history.currentHistoryId(),pos);
  assert.ok(a.S.notices.length>n);
  for (const app of all(world)) assert.equal(cols(app)[1].door.hinge,"right");
});

test("N burst of 85 coalesced moves stays within the decision window",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  for (let i=1;i<=85;i++) move(a,i,"drag");
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,85);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("O repeated column moves compact and undo in place",async t=>{
  const world=await cabinets(t);
  const {host,a}=world.apps, initial=order(a);
  for (let i=0;i<501;i++) await changeColumn(a,i%2?1:0,"moveColumnBy");
  await world.pump();
  const final=order(a);
  assert.notDeepEqual(initial,final);
  const journal=host.sync.journalForTest();
  assert.ok(journal.flatMap(r=>r.writes).length<10);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.deepEqual(order(app),initial);
  assert.ok(a.history.redo());
  await world.pump();
  for (const app of all(world)) assert.deepEqual(order(app),final);
});

for (const sender of ["a","host"]) test("M missing reference from "+sender,async t=>{
  const world=await prepare(t);
  const {host,a,b}=world.apps, source=world.apps[sender];
  function add(id,text) {
    source.history.pushHistory("Comment");
    source.S.workspace.comments.push({id,text});
    source.sync.syncStructureIfChanged();
  }
  for (let i=0;i<10;i++) add(i,String(i).repeat(210000));
  await world.pump();
  add(10,"x".repeat(17000));
  add(11,"x".repeat(17000));
  await flush(world);
  const packets=world.take();
  const held=packets.filter(m=>m.to===(sender==="a"?"host":"a"));
  assert.equal(held.length,2);
  assert.ok(Object.keys(held[0].data.blobs).length);
  assert.equal(Object.keys(held[1].data.blobs).length,0);
  for (const msg of packets) if (!held.includes(msg)) world.deliver(msg);
  world.deliver(held[1]);
  await flush(world);
  world.deliver(held[0]);
  await world.pump();
  for (const app of [a,b]) {
    assert.equal(app.sync.currentPlanRev(),host.sync.currentPlanRev());
    assert.deepEqual(app.S.workspace.comments,host.S.workspace.comments);
  }
  move(b,33);
  await world.pump();
  for (const app of [a,b]) {
    assert.equal(app.sync.currentPlanRev(),host.sync.currentPlanRev());
    assert.deepEqual(app.S.workspace.comments,host.S.workspace.comments);
    assert.equal(app.S.items[0].x,33);
  }
});

test("G conflicting edits to the same part leave the session intact", async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps, session=await a.load("cabinet_session");
  const base=JSON.parse(JSON.stringify(session.captureCabinetSession(a.S,a.S.items[0])));
  await changeColumn(a,0);
  await world.pump();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await world.pump();
  const pos=a.history.currentHistoryId(), n=a.S.notices.length;
  assert.equal(session.restoreCabinetSession(a.S,a.S.items[0],base),false);
  assert.ok(a.S.notices.length>n);
  assert.equal(a.history.currentHistoryId(),pos);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(cols(app).length,4);
    assert.equal(cols(app)[1].door.hinge,"right");
  }
});

test("K host rejects an oversized cabinet even with fresh column ids",async t=>{
  const world=await cabinets(t);
  const {host}=world.apps;
  const before=structuredClone(cols(host));
  host.history.pushHistory("Width");
  cols(host)[0].w+=30;
  assert.equal(host.sync.syncStructureIfChanged(),false);
  await world.pump();
  for (const app of all(world)) assert.deepEqual(cols(app),before);
});

test("E a clean option switch remains reversible",async t=>{
  const world=await optionWorld(t);
  const {host}=world.apps;
  const copy=host.S.workspace.designOption.active;
  await switchBack(host);
  await world.pump();
  assert.equal(host.history.undo(),true);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(app.S.workspace.designOption.active,copy);
    assert.equal(app.S.items[0].x,10);
  }
  assert.equal(host.history.redo(),true);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(app.S.workspace.designOption.active,"option-1",app.net.NET.code+" "+app.S.notices.join(","));
    assert.equal(app.S.items[0].x,0);
  }
});

test("L a delayed refusal restores the planner cursor",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await world.pump();
  const pos=a.history.currentHistoryId(), tree=a.history.historyTree();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await flush(world);
  const hinge=world.take();
  a.history.undo();
  await flush(world);
  const undo=world.take();
  for (const msg of [...hinge,...undo]) world.deliver(msg);
  await world.pump();
  assert.equal(a.history.currentHistoryId(),pos);
  assert.deepEqual(a.history.historyTree(),tree);
  for (const app of all(world)) assert.equal(cols(app)[1].door.hinge,"right");
});

for (const scenario of ["one move","several moves","two undos","first of two undos","disconnect"]) {
  test("C2 refused split undo after "+scenario,async t=>{
    const world=await cabinets(t);
    const {a,b}=world.apps;
    if (scenario==="first of two undos") {
      move(a,20);
      await world.pump();
    }
    await changeColumn(a,0);
    await world.pump();
    const split=a.history.currentHistoryId();
    if (scenario==="two undos") {
      move(a,20);
      await world.pump();
    }
    b.history.pushHistory("Hinge");
    cols(b)[1].door.hinge="right";
    b.sync.syncStructureIfChanged();
    await flush(world);
    const hinge=world.take();
    if (scenario==="two undos") assert.ok(a.history.undo());
    assert.ok(a.history.undo());
    assert.equal(cols(a).length,3);
    if (scenario==="first of two undos") assert.ok(a.history.undo());
    await flush(world);
    const requests=world.take();
    const moves=scenario==="several moves" ? [50,60,70] : [50];
    for (const x of moves) move(a,x);
    if (scenario==="disconnect") {
      await flush(world);
      requests.push(...world.take());
      a.socket.close();
    }
    for (const msg of [...hinge,...requests]) world.deliver(msg);
    await world.pump();
    if (scenario==="disconnect") {
      a.reconnect();
      world.admit("a");
      await world.pump();
    }
    for (const app of all(world)) {
      assert.equal(cols(app).length,4);
      assert.equal(cols(app)[1].door.hinge,"right");
      assert.equal(app.S.items[0].x,moves.at(-1));
    }
    assert.ok(b.history.undo());
    await world.pump();
    for (const x of moves.slice(0,-1).reverse().concat(0)) {
      assert.ok(a.history.undo());
      await world.pump();
      for (const app of all(world)) assert.equal(app.S.items[0].x,x);
    }
    assert.equal(a.history.currentHistoryId(),split);
    assert.ok(a.history.undo());
    await world.pump();
    for (const app of all(world)) assert.equal(cols(app).length,3);
  });
}

test("C2 refused redo keeps the newer move on the original branch",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  const parent=a.history.currentHistoryId();
  await changeColumn(b,0);
  await flush(world);
  const split=world.take();
  assert.ok(a.history.redo());
  await flush(world);
  const redo=world.take();
  move(a,50);
  for (const msg of [...split,...redo]) world.deliver(msg);
  await world.pump();
  assert.equal(a.history.historyTree().at(-1).parent,parent);
  for (const app of all(world)) assert.equal(app.S.items[0].x,50);
  assert.ok(b.history.undo());
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  assert.equal(a.history.currentHistoryId(),parent);
  for (const app of all(world)) assert.equal(cols(app).length,3);
  assert.ok(a.history.redo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,50);
});

for (const branch of [false,true]) {
  test("17 Viewer refusal drops queued Redo before "+(branch?"B changes Z":"A presses Undo"),async t=>{
    const world=await prepare(t);
    const {host,a,b}=world.apps;
    for (const x of [10,20]) {
      move(a,x);
      await world.pump();
    }
    if (branch) {
      assert.ok(a.history.undo());
      await world.pump();
    }
    const before=a.history.currentHistoryId();
    assert.ok(host.net.changeGuestRight("a","view"));
    assert.ok(a.history.undo());
    assert.ok(a.history.redo());
    await world.pump();
    assert.equal(a.canEditPlan(),false);
    assert.equal(a.history.currentHistoryId(),before);
    assert.ok(host.net.changeGuestRight("a","edit"));
    await world.pump();
    if (branch) {
      b.history.pushHistory("Move Z");
      b.S.items[0].z=30;
      b.sync.syncStructureIfChanged();
    } else assert.ok(a.history.undo());
    await world.pump();
    for (const app of all(world)) {
      assert.equal(app.S.items[0].x,10);
      assert.equal(app.S.items[0].z,branch?30:0);
    }
    assert.equal(a.sync.planSyncState.pending,0);
    assert.equal(a.S.notices.filter(n=>/queued.*cancel/i.test(n)).length,1);
  });
}

test("17 queued Redo cannot pick the old move after a refused split Undo",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await world.pump();
  const split=a.history.currentHistoryId();
  move(a,50);
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await flush(world);
  const hinge=world.take();
  assert.ok(a.history.undo());
  assert.ok(a.history.redo());
  await flush(world);
  for (const msg of [...hinge,...world.take()]) world.deliver(msg);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(cols(app).length,4);
    assert.equal(app.S.items[0].x,0);
  }
  assert.equal(a.history.currentHistoryId(),split);
  assert.ok(a.history.canRedo());
  assert.equal(a.sync.planSyncState.refused,true);
  assert.equal(world.apps.host.sync.planSyncState.refused,false);
  assert.equal(a.S.notices.filter(n=>/queued.*cancel/i.test(n)).length,1);
});

test("17 two participants cancel Undo behind a refused Redo",async t=>{
  const world=await prepare(t,null,null,["host","a"]);
  const {host,a}=world.apps;
  for (const x of [10,20]) {
    move(a,x);
    await world.pump();
  }
  assert.ok(a.history.undo());
  await world.pump();
  assert.ok(host.net.changeGuestRight("a","view"));
  assert.ok(a.history.redo());
  assert.ok(a.history.undo());
  await world.pump();
  assert.ok(host.net.changeGuestRight("a","edit"));
  await world.pump();
  move(host,30);
  await world.pump();
  assert.equal(a.S.items[0].x,30);
  assert.equal(a.sync.planSyncState.pending,0);
  assert.equal(a.S.notices.filter(n=>/queued.*cancel/i.test(n)).length,1);
});

test("17 queued navigation counts until the owner decides",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  move(a,10);
  await world.pump();
  const state=a.sync.planSyncState, counts=[];
  state.addEventListener("change",()=>counts.push(state.pending));
  assert.ok(a.history.undo());
  assert.ok(a.history.redo());
  assert.equal(state.pending,2);
  await world.pump();
  assert.equal(state.pending,0);
  assert.equal(counts.filter(n=>n===0).length,1);
});

for (const action of ["reconnect","replace","reset","reused node IDs"]) {
  test("17 queued reversal is cancelled on "+action,async t=>{
    const world=await prepare(t);
    const {host,a}=world.apps;
    move(a,10);
    await world.pump();
    assert.ok(a.history.undo());
    assert.ok(a.history.redo());
    await flush(world);
    const pending=world.take();
    if (action==="reconnect") {
      a.socket.close();
      a.reconnect();
      world.admit("a");
    } else if (action==="replace") {
      const replacement=JSON.parse(host.ui.serialize());
      replacement.workspace.documentKey="new-home";
      replacement.spatial.instances[0].x=45;
      assert.ok(await (await host.load("ui/project_import")).importProject(replacement));
    } else if (action==="reset") a.history.resetSharedDocumentHistory();
    else a.history.restoreHistorySession(a.history.captureHistorySession(),true);
    for (const msg of pending) world.deliver(msg);
    await world.pump();
    assert.equal(a.sync.planSyncState.pending,0);
    assert.equal(a.S.notices.filter(n=>/queued.*cancel/i.test(n)).length,1);
    if (action==="replace") {
      assert.ok(a.net.isHome());
      await a.visit.startVisit({code:"host",name:"Host",model:host.ui.serialize()});
      world.admit("a");
      await world.pump();
      assert.equal(a.S.items[0].x,45);
      assert.equal(a.sync.planSyncState.pending,0);
    } else for (const app of all(world)) assert.equal(app.S.items[0].x,0);
  });
}

test("C5 Redo behind a refused split Undo cannot undo the split",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  await changeColumn(a,0);
  await world.pump();
  const split=a.history.currentHistoryId();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await flush(world);
  const hinge=world.take();
  assert.ok(a.history.undo());
  a.history.redo();
  await flush(world);
  for (const msg of [...hinge,...world.take()]) world.deliver(msg);
  await world.pump();
  assert.ok(b.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(cols(app).length,4);
  assert.equal(a.history.currentHistoryId(),split);
  assert.ok(a.history.canUndo());
  assert.equal(a.history.canRedo(),false);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(cols(app).length,3);
});

test("C5 queued reversals run in order after an accepted Undo",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  move(a,10);
  await world.pump();
  assert.ok(a.history.undo());
  assert.ok(a.history.redo());
  assert.ok(a.history.undo());
  assert.equal(a.sync.planSyncState.pending,3);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(app.S.items[0].x,0);
    assert.equal(app.sync.currentPlanRev(),4);
  }
  assert.ok(a.history.redo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,10);
});

test("C6 two busy Undos preserve the coalesced move through reconciliation",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  for (let i=1;i<=85;i++) move(a,i,"drag");
  assert.equal(a.sync.planSyncState.pending,80);
  const position=a.history.currentHistoryId();
  for (let i=0;i<2;i++) {
    assert.equal(a.history.undo(),false);
    assert.equal(a.history.currentHistoryId(),position);
    assert.ok(a.history.canUndo());
  }
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,85);
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("C6 offline and resyncing Undos leave the accepted move intact",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  move(a,10);
  await world.pump();
  a.socket.close();
  for (const status of ["offline","resyncing"]) {
    assert.equal(a.sync.planSyncState.status,status);
    assert.equal(a.history.undo(),false);
    assert.equal(a.history.undo(),false);
    assert.equal(a.history.currentHistoryId(),1);
    if (status==="offline") {
      a.reconnect();
      world.admit("a");
    }
  }
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("C7 passing a switch keeps the earlier Kitchen move available",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps;
  const copy=host.S.workspace.designOption.active;
  await switchBack(host);
  await world.pump();
  move(a,45);
  await world.pump();
  assert.equal(host.history.undo(),false);
  assert.equal(host.history.currentHistoryId(),3);
  for (let i=0;i<3;i++) {
    assert.equal(host.history.undo(),false);
    assert.equal(host.history.currentHistoryId(),2);
    assert.ok(host.history.canUndo());
    for (const app of all(world)) assert.equal(app.S.items[0].x,45);
  }
  assert.ok(host.S.notices.at(-1).includes("Kitchen"));
  assert.equal(host.S.notices.filter(msg=>msg.includes("Skipped")).length,1);
  a.history.pushHistory("Return");
  assert.ok(await (await a.load("design_options")).switchOption(copy));
  a.sync.syncStructureIfChanged();
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,10);
  assert.ok(host.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("C7 a switch in flight names the option needed for a refused guest Undo",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps;
  move(a,25);
  await world.pump();
  await switchBack(host);
  assert.ok(a.history.undo());
  await world.pump();
  assert.equal(a.history.currentHistoryId(),1);
  assert.ok(a.S.notices.at(-1).includes("Kitchen"));
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("C9 a timed out initial snapshot emits the final alone state",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const world=await openHouse(t);
  const {a,b}=world.apps;
  await b.visit.startVisit({code:"host",name:"Host"});
  world.admit("b");
  await world.pump();
  const state=a.sync.planSyncState, statuses=[];
  state.addEventListener("change",()=>statuses.push(state.status));
  await a.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await flush(world);
  for (const msg of world.take()) world.deliver(msg);
  await flush(world);
  assert.ok(world.take().some(msg=>msg.data.k==="plan_sync" && msg.to==="a"));
  assert.equal(state.status,"resyncing");
  t.mock.timers.tick(30000);
  assert.ok(a.canEditPlan());
  assert.equal(state.status,"alone");
  assert.equal(statuses.at(-1),"alone");
});

test("C3 repeated option conflict skips the switch and reaches older work",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps;
  await switchBack(host);
  await world.pump();
  move(a,45);
  await world.pump();
  assert.equal(host.history.undo(),false);
  host.history.undo();
  await world.pump();
  assert.ok(host.S.notices.some(msg=>msg.includes("Skipped") && msg.includes("Switch")));
  for (const app of all(world)) {
    assert.equal(app.S.workspace.designOption.active,"option-1");
    assert.equal(app.S.items[0].x,45);
  }
  assert.ok(host.history.currentHistoryId()<3);
});

test("C3 repeated cabinet conflict skips only the split",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  move(a,10);
  await world.pump();
  await changeColumn(a,0);
  await world.pump();
  b.history.pushHistory("Hinge");
  cols(b)[1].door.hinge="right";
  b.sync.syncStructureIfChanged();
  await world.pump();
  assert.equal(a.history.undo(),false);
  assert.ok(a.history.undo());
  await world.pump();
  assert.ok(a.S.notices.some(msg=>msg.includes("Skipped") && msg.includes("Columns")));
  for (const app of all(world)) {
    assert.equal(cols(app).length,4);
    assert.equal(cols(app)[1].door.hinge,"right");
    assert.equal(app.S.items[0].x,0);
  }
});

test("C4 observable plan state counts pending edits and follows reconnect",async t=>{
  const world=await prepare(t);
  const {a,host}=world.apps;
  const states=[];
  const state=a.sync.planSyncState;
  state.addEventListener("change",()=>states.push([state.status,state.pending]));
  assert.equal(host.sync.planSyncState.status,"synced");
  assert.equal(a.sync.planSyncState.status,"synced");
  move(a,10);
  move(a,20);
  assert.equal(a.sync.planSyncState.status,"pending");
  assert.equal(a.sync.planSyncState.pending,2);
  await world.pump();
  assert.equal(a.sync.planSyncState.pending,0);
  a.socket.close();
  assert.equal(a.sync.planSyncState.status,"offline");
  a.reconnect();
  world.admit("a");
  await world.pump();
  assert.equal(a.sync.planSyncState.status,"synced");
  assert.ok(states.some(([status])=>status==="resyncing"));
  assert.deepEqual(states.slice(0,2),[["pending",1],["pending",2]]);
  host.sync.closeSharedHome();
  assert.equal(host.sync.planSyncState.status,"alone");
});

test("N backpressure refuses unrelated work while a merge is waiting",async t=>{
  const world=await prepare(t);
  const {a}=world.apps;
  for (let i=1;i<=80;i++) move(a,i,"drag");
  const n=a.S.notices.length;
  a.history.pushHistory("Rotate");
  a.S.items[0].rot=1;
  assert.equal(a.sync.syncStructureIfChanged(),false);
  assert.ok(a.S.notices.length>n);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(app.S.items[0].x,80);
    assert.equal(app.S.items[0].rot || 0,0);
  }
});

test("K a change to the source door also invalidates a stale split",async t=>{
  const world=await cabinets(t);
  const {a,b}=world.apps;
  const hinge=cols(b)[0].door.hinge==="right" ? "left" : "right";
  b.history.pushHistory("Hinge");
  cols(b)[0].door.hinge=hinge;
  b.sync.syncStructureIfChanged();
  await changeColumn(a,0);
  await world.pump();
  for (const app of all(world)) {
    assert.equal(cols(app).length,3);
    assert.equal(cols(app)[0].door.hinge,hinge);
  }
  assert.ok(a.S.notices.length);
});

test("13.1 opening New Plan keeps sharing and accepted guest work",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  move(host,12);
  await world.pump();
  a.history.pushHistory("Depth");
  a.S.items[0].z=54;
  a.sync.syncStructureIfChanged();
  await world.pump();
  const open=sourceFunctionText(readFileSync("js/planner_chrome.js","utf8"),"openStartScreen");
  const el={hidden:true};
  await Function("$","startScreenOpened","syncEmptyPlan","prepareReplacement","hasSharedPlan","closeSharedHome",
    "return ("+open+")()")(()=>el,()=>{},()=>{},()=>true,host.sync.hasSharedPlan,host.sync.closeSharedHome);
  assert.equal(el.hidden,false);
  assert.ok(host.sync.hasSharedPlan());
  assert.ok(host.history.undo());
  await world.pump();
  for (const app of all(world)) assert.deepEqual([app.S.items[0].x,app.S.items[0].z],[0,54]);
  host.sync.closeSharedHome();
  assert.equal(host.history.redo(),false);
  assert.equal(host.S.items[0].z,54);
});

test("13.8 returning to the original option restores Undo",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps, copy=host.S.workspace.designOption.active;
  move(a,50);
  await world.pump();
  await switchBack(host);
  await world.pump();
  host.history.pushHistory("Return");
  await (await host.load("design_options")).switchOption(copy);
  host.sync.syncStructureIfChanged();
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items[0].x,10);
});


test("13.8 a removed option is skipped by name and older work stays reachable",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps, copy=host.S.workspace.designOption.active;
  await switchBack(host);
  await world.pump();
  move(a,8);
  await world.pump();
  const options=await host.load("design_options");
  host.history.pushHistory("Return");
  await options.switchOption(copy);
  host.sync.syncStructureIfChanged();
  await world.pump();
  a.history.pushHistory("Kitchen chair");
  a.S.items[0].x=60;
  a.sync.syncStructureIfChanged();
  await world.pump();
  await switchBack(host);
  await world.pump();
  host.history.pushHistory("Delete");
  options.deleteOption(copy);
  host.sync.syncStructureIfChanged();
  await world.pump();
  assert.ok(a.history.undo());
  await world.pump();
  assert.ok(a.S.notices.some(msg=>msg.includes("Kitchen chair")));
  for (const app of all(world)) assert.equal(app.S.items[0].x,0);
});

test("13.9 cabinet checkpoints survive coalesced splits",async t=>{
  const world=await cabinets(t);
  const {host}=world.apps, session=await host.load("cabinet_session");
  const save=()=>JSON.parse(JSON.stringify(session.captureCabinetSession(host.S,host.S.items[0])));
  const base=save();
  await changeColumn(host,0);
  const middle=save();
  await changeColumn(host,2);
  for (const [saved,count] of [[middle,4],[base,3],[middle,4]]) {
    assert.ok(session.restoreCabinetSession(host.S,host.S.items[0],saved));
    await world.pump();
    for (const app of all(world)) assert.equal(cols(app).length,count);
  }
});

test("13.9 a guest restore waits for confirmation",async t=>{
  const world=await cabinets(t);
  const {a}=world.apps, session=await a.load("cabinet_session");
  const base=session.captureCabinetSession(a.S,a.S.items[0]);
  await changeColumn(a,0);
  await world.pump();
  const decisions=[];
  session.restoreCabinetSession(a.S,a.S.items[0],base,ok=>decisions.push(ok));
  assert.deepEqual(decisions,[]);
  await world.pump();
  assert.deepEqual(decisions,[true]);
  for (const app of all(world)) assert.equal(cols(app).length,3);
});

test("13.9 Designer moves its cursor only after the guest restore is confirmed",async t=>{
  const world=await cabinets(t);
  const {a}=world.apps, session=await a.load("cabinet_session");
  const source=readFileSync("js/ui_cabinet.js","utf8");
  const functions=["stateOf","stateKey","restoreDesign","commit"].map(name=>sourceFunctionText(source,name));
  const node=parseSource(source).body.find(n=>n.declarations?.[0].id.name==="H");
  const E={it:a.S.items[0]};
  const noop=()=>{};
  const scope={E,S:a.S, ...session,createHistory: (await a.load("edit_history")).createHistory,
    scanSpec:()=>[],syncUndoButtons:noop,syncDimInputs:noop,syncOpenUI:noop,markDirty:noop,T:key=>key};
  const H=Function(...Object.keys(scope),functions.join("\n")+"\n"+source.slice(node.start,node.end)+
    "\nfunction changed(){commit()} return H.seed()")(...Object.values(scope));
  await changeColumn(a,0);
  await world.pump();
  H.observe("Split");
  const position=H.position();
  H.undo();
  assert.equal(H.position(),position);
  await world.pump();
  assert.notEqual(H.position(),position);
  assert.equal(cols(a).length,3);
  H.redo();
  await world.pump();
  assert.equal(H.position(),position);
  assert.equal(cols(a).length,4);
});

test("13.10 draft placement can be reverted",async t=>{
  const world=await cabinets(t);
  const {host}=world.apps, session=await host.load("cabinet_session");
  const draft=structuredClone(host.S.items[0]);
  delete draft.definitionId;
  const base=session.captureCabinetSession({items:[]},draft);
  draft.id=host.S.idc++;
  draft.cab.cols[0].door.hinge="right";
  host.history.pushHistory("Place");
  host.S.items.push(draft);
  host.sync.syncStructureIfChanged();
  await world.pump();
  const placed=session.captureCabinetSession(host.S,draft);
  assert.ok(session.restoreCabinetSession(host.S,draft,base));
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items.length,1);
  assert.ok(session.restoreCabinetSession({items:[]},draft,placed));
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items.length,2);
  assert.ok(session.restoreCabinetSession(host.S,host.S.items[1],base));
  await world.pump();
  for (const app of all(world)) assert.equal(app.S.items.length,1);
});

test("13.11 missing acknowledgements force reconciliation",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  t.mock.timers.enable({apis:["setTimeout"]});
  for (let i=1;i<=85;i++) move(a,i,"drag");
  await flush(world);
  for (const msg of world.take()) world.deliver(msg);
  await flush(world);
  for (const msg of world.take()) if (msg.to!=="a") world.deliver(msg);
  await flush(world);
  assert.equal(host.S.items[0].x,79);
  assert.equal(a.sync.planSyncState.status,"pending");
  assert.equal(a.sync.planSyncState.pending,80);
  t.mock.timers.tick(15000);
  assert.equal(a.sync.planSyncState.status,"resyncing");
  assert.equal(a.canEditPlan(),false);
  assert.ok(a.S.notices.length);
  const requests=world.take();
  assert.equal(requests.filter(m=>m.data.k==="plan_hello").length,1);
  move(a,90,"drag");
  assert.equal(a.S.items[0].x,85);
  await flush(world);
  assert.equal(world.take().length,0);
  for (const msg of requests) world.deliver(msg);
  await world.pump();
  assert.ok(a.canEditPlan());
  for (const app of all(world)) assert.equal(app.S.items[0].x,85);
  assert.equal(host.sync.currentPlanRev(),80);
  assert.equal(a.sync.planSyncState.status,"synced");
  assert.equal(a.sync.planSyncState.pending,0);
});

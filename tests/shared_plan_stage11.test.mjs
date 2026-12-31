import test from "node:test";
import assert from "node:assert/strict";
import {tabs} from "./helpers/shared_plan_app.mjs";
import {memoryIDB} from "./helpers/indexed_db.mjs";
import {readFileSync} from "node:fs";
import {sourceFunctionText} from "./helpers/source_function.mjs";

const item = {id:1,type:"chair",x:0,z:0,w:40,d:40,h:80};
const room = "apt:host";
async function prepare(t, beforeJoin, beforeVisit) {
  t.mock.method(globalThis,"setInterval",()=>0);
  const world = await tabs(t,["host","a","b"]);
  const {host,a,b} = world.apps;
  for (const app of [host,a,b]) {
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
  await beforeVisit?.(a);
  for (const code of ["a","b"]) {
    await world.apps[code].visit.startVisit({code:"host",name:"Host"});
    world.admit(code);
  }
  await world.pump();
  for (const app of [host,a,b]) assert.ok(app.canEditPlan(),app.S.notices.join(","));
  return world;
}
function move(app,x,tag) {
  app.history.pushHistory("Move",tag);
  app.S.items[0].x=x;
  app.sync.syncStructureIfChanged();
}

test("1 Viewer to editor opens one boundary at the latest revision", async t=>{
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host}}=await tabs(t,["host"]);
  host.S.workspace={...host.S.workspace,id:"p",documentKey:"d",role:"editor",activeFloor:"g",floors:[{id:"g"}]};
  host.S.items=[{...item}];
  await host.ui.applyData(JSON.parse(host.ui.serialize()));
  host.history.resetSharedDocumentHistory();
  move(host,5);
  move(host,15);
  host.S.workspace.role="viewer";
  const data=JSON.parse(host.ui.serialize());
  data.workspace.role="editor";
  data.site.name="Loaded site";
  host.S.site.name="Unsaved site";
  data.spatial.instances[0].x=77;
  await (await host.load("ui/project_import")).importProject(data);
  assert.ok(host.history.undo());
  assert.equal(host.S.items[0].x,15);
  assert.equal(host.S.site.name,"Unsaved site");
  assert.equal(host.S.workspace.role,"viewer");
  assert.equal(host.history.undo(),false);
  host.S.sharedViewOnly=true;
  assert.equal(host.history.redo(),false);
  host.S.sharedViewOnly=false;
  assert.ok(host.history.redo());
  assert.equal(host.S.items[0].x,77);
  assert.equal(host.S.site.name,"Loaded site");
  assert.equal(host.S.workspace.role,"editor");
});

test("2 legacy corners permit joining and earlier undo", async t=>{
  const world=await prepare(t,async host=>{
    host.S.nodes=[{x:0,z:0},{x:400,z:0}];
    host.S.walls=[{id:2,a:0,b:1}];
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.history.resetSharedDocumentHistory();
    move(host,5);
    move(host,15);
  });
  const {host,a}=world.apps;
  assert.ok(host.history.undo());
  await world.pump();
  assert.equal(a.S.items[0].x,5);
  assert.equal(a.S.nodes[1].x,400);
});


import {readPlan, diffPlans, rows} from "../js/plan_sync/changes.js";
import {createHost} from "../js/plan_sync/replica.js";

function planWith(cab) {
  return readPlan({workspace:{activeFloor:"g"},items:[{...item,cab}]});
}
test("7 split undo and redo preserve column and section order",()=>{
  const cols=["p1","p3","p5"].map(id=>({id,secs:[{id:id+"s"}]}));
  const before=planWith({cols});
  const split=structuredClone(cols);
  split.splice(1,0,{id:"p7",secs:[]});
  split[0].secs.unshift({id:"p8"});
  const host=createHost(before);
  const first=host.accept({sequence:1,changes:diffPlans(before,planWith({cols:split}))},"a");
  assert.equal(first.reason,undefined);
  const undo={undo:first.token};
  assert.equal(host.accept({sequence:2,changes:[undo]},"a").reason,undefined);
  assert.deepEqual(rows(host.plan,"g","item").get(1).cab.cols,cols);
  assert.equal(host.accept({sequence:3,changes:[{...undo,redo:true}]},"a").reason,undefined);
  assert.deepEqual(rows(host.plan,"g","item").get(1).cab.cols,split);
});

test("6 independent splits allocate distinct hardware ids",async t=>{
  const {apps:{a,b}}=await prepare(t);
  const left=await a.load("cabinet"), right=await b.load("cabinet");
  const original=left.makeSpec("k_upper",180,72,35);
  const split=(lib,index)=>{
    const spec=structuredClone(original);
    const copy=structuredClone(spec.cols[index]);
    delete copy.hid;
    for (const s of copy.secs) delete s.hid;
    spec.cols.splice(index+1,0,copy);
    lib.normalizeSpec(spec,180,72,35);
    return copy;
  };
  const one=split(left,0), two=split(right,2);
  assert.notEqual(one.id,two.id);
  assert.notEqual(one.secs[0].id,two.secs[0].id);
});


test("5 editor opening a saved copy leaves before applying",async t=>{
  const world=await prepare(t,undefined,a=>{
    a.S.workspace.documentKey="personal";
    a.sync.planDocumentChanged();
    move(a,12);
    move(a,19);
  });
  const {host,a,b}=world.apps;
  const old=a.ui.serialize();
  move(host,30);
  await world.pump();
  await (await a.load("ui/project_import")).importProject(old);
  await world.pump();
  assert.deepEqual([host,a,b].map(p=>p.S.items[0].x),[30,0,30]);
  assert.equal(a.visit.isVisiting(),false);
  assert.ok(a.net.isHome());
  assert.ok(a.history.undo());
  assert.equal(a.S.workspace.documentKey,"personal");
  assert.equal(a.S.items[0].x,19);
  assert.ok(a.history.redo());
  assert.equal(a.S.items[0].x,0);
  assert.ok(a.history.undo());
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,12);
});

test("1 and 5 downgraded guest opens a private home",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  move(a,5);
  await world.pump();
  assert.ok(host.net.changeGuestRight("a","view"));
  await world.pump();
  assert.equal(a.canEditPlan(),false);
  const data=JSON.parse(a.ui.serialize());
  data.workspace.documentKey="q";
  data.spatial.instances[0].x=77;
  await (await a.load("ui/project_import")).importProject(data);
  await world.pump();
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,0);
  assert.ok(a.history.redo());
  assert.equal(a.visit.isVisiting(),false);
  assert.ok(a.net.isHome());
  assert.equal(a.S.items[0].x,77);
  assert.equal(host.S.items[0].x,5);
});

test("5 owner reopening a shared copy starts a new document",async t=>{
  projectDatabase(t);
  const world=await prepare(t);
  const {host,a}=world.apps;
  const saved=host.ui.serialize();
  move(host,30);
  await world.pump();
  move(a,45);
  await world.pump();
  await (await host.load("ui/project_import")).importProject(saved);
  await world.pump();
  assert.notEqual(host.S.workspace.documentKey,"d");
  assert.equal(a.S.workspace.documentKey,host.S.workspace.documentKey);
  assert.equal(a.S.items[0].x,0);
  assert.equal(host.history.undo(),false);
  const previous=await keptVersion(host);
  assert.equal(previous.spatial.instances[0].x,45);
  assert.equal(previous.workspace.documentKey,"d");
  assert.ok(await (await host.load("ui/project_import")).importProject(previous));
  await world.pump();
  assert.equal(host.S.items[0].x,45);
  assert.equal(a.S.items[0].x,45);
});

// Exercise the workspace's real project and version store with an in-memory IDB.
function projectDatabase(t, onSave) {
  memoryIDB(t, { beforeCommit(name, stores) {
    if (name === "home3d_named_projects" && stores.size === 1) return onSave?.();
  } });
}

async function keptVersion(app) {
  const store=await app.load("project_store");
  const [project]=await store.listProjects();
  assert.ok(project,"previous home must appear in saved projects");
  return JSON.parse(await store.restoreVersion(project.id,project.versions.at(-1).id));
}

test("Viewer file blocks Undo but the recovery copy reopens the latest home",async t=>{
  projectDatabase(t);
  const world=await prepare(t);
  const {a}=world.apps;
  await a.visit.goHome();
  move(a,8);
  move(a,22);
  const file=JSON.parse(a.ui.serialize());
  file.workspace.role="viewer";
  file.spatial.instances[0].x=70;
  const {importProject}=await a.load("ui/project_import");
  await importProject(file);
  assert.equal(a.history.undo(),false);
  assert.equal(a.history.canUndo(),false);
  assert.equal(a.S.items[0].x,70);
  const {canChooseRole}=await a.load("collaboration");
  assert.ok(canChooseRole());
  const openProjectData=Function("importProject","markSaved",
    "return "+sourceFunctionText(readFileSync("js/workspace.js","utf8"),"openProjectData"))
    (importProject,(await a.load("persist")).markSaved);
  const snapshots = indexedDB.databases.get("home3d_recovery").stores.get("snapshots").records;
  const previous = [...snapshots.values()].find(s => s.kept && JSON.parse(s.json).spatial.instances[0].x === 22);
  assert.ok(previous);
  await openProjectData(JSON.parse(previous.json));
  assert.equal(a.S.items[0].x,22);
  assert.equal(a.S.workspace.role,"editor");
});

test("An unavailable version store stops a hosting import before replacing either home",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  move(a,68);
  await world.pump();
  const file=JSON.parse(host.ui.serialize());
  file.spatial.instances[0].x=99;
  globalThis.indexedDB={open(){throw new Error("storage unavailable");}};
  t.after(()=>delete globalThis.indexedDB);
  assert.equal(await (await host.load("ui/project_import")).importProject(file),false);
  assert.equal(host.S.items[0].x,68);
  assert.equal(a.S.items[0].x,68);
  assert.ok(host.sync.hasSharedPlan());
  assert.ok(host.S.notices.at(-1).includes("saved"));
});

test("A guest edit during the version write is included before replacing the shared home",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  const file=host.ui.serialize();
  move(host,15);
  await world.pump();
  let changed=false;
  projectDatabase(t,async ()=>{
    if (changed) return;
    changed=true;
    move(a,42);
    await world.pump();
  });
  await (await host.load("ui/project_import")).importProject(file);
  await world.pump();
  assert.equal((await keptVersion(host)).spatial.instances[0].x,42);
  assert.equal(a.S.items[0].x,0);
});

test("Invalid file and failed return keep the visit and parked home",async t=>{
  const {apps:{a}}=await prepare(t,host=>move(host,40));
  const {importProject}=await a.load("ui/project_import");
  assert.throws(()=>importProject("{}"));
  assert.ok(a.visit.isVisiting());
  const snapshot=a.visit.VISIT.homeSnapshot;
  a.visit.VISIT.homeSnapshot="{";
  t.mock.method(console,"error",()=>{});
  const notices=a.S.notices.length;
  assert.equal(await importProject(a.ui.serialize()),false);
  assert.ok(a.S.notices.length>notices);
  assert.ok(a.visit.isVisiting());
  assert.equal(a.S.items[0].x,40);
  a.visit.VISIT.homeSnapshot=snapshot;
  assert.ok(await a.visit.goHome());
  assert.equal(a.S.items[0].x,0);
});

test("A second file wins while a visiting import waits for the custom builder",async t=>{
  const {apps:{a}}=await prepare(t,host=>move(host,40));
  const {importProject}=await a.load("ui/project_import");
  const builder=Promise.withResolvers();
  a.ui.delayBuilder(builder.promise);
  const file=JSON.parse(a.ui.serialize());
  file.customModels=[{key:"slow"}];
  const slow=importProject(file);
  assert.ok(a.visit.isVisiting());
  const next=JSON.parse(a.ui.serialize());
  next.spatial.instances[0].x=88;
  assert.ok(await importProject(next));
  builder.resolve({registerCustomModel:()=>true});
  assert.equal(await slow,false);
  assert.equal(a.S.items[0].x,88);
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,0);
});

test("A new visit supersedes the return requested by a file",async t=>{
  const {apps:{a}}=await prepare(t,host=>move(host,40));
  const {importProject}=await a.load("ui/project_import");
  const file=JSON.parse(a.ui.serialize());
  file.spatial.instances[0].x=99;
  const notices=a.S.notices.length;
  const opening=importProject(file);
  const visiting=a.visit.startVisit({code:"other",name:"Other",model:a.ui.serialize()});
  assert.ok(await visiting);
  assert.equal(await opening,false);
  assert.ok(a.S.notices.slice(notices).some(message=>message.includes("file")));
  assert.equal(a.visit.VISIT.friend.code,"other");
  assert.ok(await a.visit.goHome());
  assert.equal(a.S.items[0].x,0);
});

test("A second open during Go Home keeps one boundary on the parked history",async t=>{
  const {apps:{a}}=await prepare(t,host=>move(host,40),a=>move(a,11));
  const {importProject}=await a.load("ui/project_import");
  const file=JSON.parse(a.ui.serialize());
  file.spatial.instances[0].x=90;
  const opening=importProject(file);
  file.spatial.instances[0].x=91;
  const second=importProject(file);
  assert.equal(await opening,false);
  assert.ok(await second);
  assert.equal(a.S.items[0].x,91);
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,11);
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,0);
});

test("Returning from a visit preserves the last accepted guest change",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  move(host,12);
  await world.pump();
  move(a,24);
  await world.pump();
  const file=JSON.parse(host.ui.serialize());
  file.spatial.instances[0].x=78;
  const model=structuredClone(file);
  model.spatial.instances[0].x=55;
  await host.visit.startVisit({code:"other",name:"Other",model});
  assert.ok(await (await host.load("ui/project_import")).importProject(file));
  assert.equal(host.S.items[0].x,78);
  assert.ok(host.history.undo());
  assert.equal(host.S.items[0].x,24);
  assert.equal(host.history.undo(),false);
  assert.equal(host.S.items[0].x,24);
});

test("Go Home during a slow custom-model open cancels the file",async t=>{
  const {apps:{a}}=await prepare(t,host=>move(host,40),a=>move(a,11));
  const {importProject}=await a.load("ui/project_import");
  const builder=Promise.withResolvers();
  a.ui.delayBuilder(builder.promise);
  const file=JSON.parse(a.ui.serialize());
  file.customModels=[{key:"slow"}];
  const opening=importProject(file);
  assert.ok(await a.visit.goHome());
  builder.resolve({registerCustomModel:()=>true});
  assert.equal(await opening,false);
  assert.equal(a.S.items[0].x,11);
  assert.ok(a.history.undo());
  assert.equal(a.S.items[0].x,0);
});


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

test("3 undo in another option is refused",async t=>{
  const world=await optionWorld(t);
  const {host,a}=world.apps;
  move(a,0);
  await world.pump();
  await switchBack(host);
  await world.pump();
  const count=a.S.notices.length;
  const position=a.history.currentHistoryId();
  assert.equal(a.history.undo(),false);
  assert.equal(a.history.currentHistoryId(),position);
  await world.pump();
  assert.ok(a.S.notices.length>count);
  assert.equal(host.S.items[0].x,0);
  assert.equal(host.S.workspace.designOptions[0].floors[0].scene.spatial.instances[0].x,0);
});

test("4 stale switch cannot overwrite acknowledged contents",async t=>{
  const world=await optionWorld(t);
  const {host,a,b}=world.apps;
  move(host,90);
  await switchBack(a);
  await world.pump();
  for (const app of [host,a,b]) {
    assert.notEqual(app.S.workspace.designOption.active,"option-1");
    assert.equal(app.S.items[0].x,90);
  }
});


test("8 presets keep newest first and reject the 31st",async t=>{
  const world=await prepare(t);
  const {host,a}=world.apps;
  const presets=await host.load("cabinet_presets");
  for (let i=1;i<=30;i++) {
    host.history.pushHistory("Save");
    presets.saveCabinetPreset({name:String(i)});
    host.sync.syncStructureIfChanged();
  }
  await world.pump();
  const names=app=>app.S.spatial.cabinetPresets.map(p=>p.name);
  assert.deepEqual(names(a),names(host));
  assert.equal(names(a)[0],"30");
  const before=names(a);
  assert.equal((await a.load("cabinet_presets")).saveCabinetPreset({name:"31"}),null);
  assert.deepEqual(names(a),before);
  a.history.pushHistory("Save");
  a.S.spatial.cabinetPresets.unshift({id:"extra",name:"31"});
  const count=a.S.notices.length;
  a.sync.syncStructureIfChanged();
  await world.pump();
  assert.ok(a.S.notices.length>count);
  assert.deepEqual(names(host),before);
  assert.deepEqual(names(a),before);
});

test("8 open preset panel deletes by id after a remote insert",async t=>{
  const {apps:{host}}=await prepare(t);
  const api=await host.load("cabinet_presets");
  api.saveCabinetPreset({name:"One"});
  let remove;
  const el=()=>({setAttribute(){},appendChild(){},addEventListener(){}});
  const scope={E:{host:{querySelector:el}},el,matches:()=>true,document:{createElement:el},
    btn:(_,fn)=>{remove=fn;return el()},T:()=>"",fillMine(){},...api};
  const source=sourceFunctionText(readFileSync("js/ui_cabinet_inspect.js","utf8"),"fillMine");
  Function(...Object.keys(scope),"return ("+source+")")(...Object.values(scope))();
  api.saveCabinetPreset({name:"Two"});
  remove({stopPropagation(){}});
  assert.deepEqual(api.cabinetPresets().map(p=>p.name),["Two"]);
});

test("9 legacy ids are stable across computers and alternatives",async t=>{
  const {apps:{host,a}}=await prepare(t);
  const legacy={cabinetPresets:[{id:"keep"},{id:"keep"},{}],
    instances:[{cab:{cols:[{hid:"p1",secs:[{}]},{secs:[{}]}]}}]};
  const data={spatial:legacy,workspace:{designOptions:[{floors:[{scene:{spatial:legacy}}]}]}};
  const copies=await Promise.all([host,a].map(async app=>{
    const copy=structuredClone(data);
    (await app.load("core/spatial_project")).repairProjectPresets(copy);
    return copy;
  }));
  assert.deepEqual(copies[0],copies[1]);
  const stored=copies[0].workspace.designOptions[0].floors[0].scene.spatial;
  assert.equal(new Set(stored.cabinetPresets.map(p=>p.id)).size,3);
  assert.equal(stored.cabinetPresets[0].id,"keep");
  assert.equal(stored.instances[0].cab.cols[0].hid,"p1");
  assert.ok(stored.instances[0].cab.cols[1].secs[0].hid);
});

test("10 concurrent 100th views refuse overflow visibly",async t=>{
  const world=await prepare(t, async host=>{
    const views=await host.load("camera_views");
    for (let i=0;i<99;i++) views.addView(host.S.workspace,{name:String(i),nav:{}});
  });
  const {host,a,b}=world.apps;
  const count=b.S.notices.length;
  for (const app of [a,b]) {
    app.history.pushHistory("View");
    (await app.load("camera_views")).addView(app.S.workspace,{name:app.net.NET.code,nav:{}});
    app.sync.syncStructureIfChanged();
  }
  await world.pump();
  assert.ok(b.S.notices.length>count);
  for (const app of [host,a,b]) {
    assert.equal(app.S.workspace.cameraViews.length,100);
    assert.equal(app.S.workspace.cameraViews.at(-1).name,"a");
  }
});


test("11 repeated view additions and removals compact behind earlier undo",()=>{
  const host=createHost(readPlan({workspace:{cameraViews:[]}}));
  const view=id=>({id,nav:{}});
  const write=(author,sequence,changes)=>host.accept({sequence,changes},author);
  const initial=write("owner",1,[{floor:null,kind:"workspace",id:"workspace",field:"cameraViews",
    path:[{id:"first"}],now:view("first")}]);
  for (let i=1;i<=500;i++) {
    const id="view"+i;
    const change={floor:null,kind:"workspace",id:"workspace",field:"cameraViews",path:[{id}]};
    assert.equal(write("b",i*2-1,[{...change,now:view(id)}]).reason,undefined);
    assert.equal(write("b",i*2,[change]).reason,undefined);
  }
  assert.ok(host.snapshot()[0].writes.length<=82,host.snapshot()[0].writes.length);
  assert.equal(write("owner",2,[{undo:initial.token}]).reason,undefined);
  assert.deepEqual(rows(host.plan,null,"workspace").get("workspace").cameraViews,[]);
});

test("11 group compaction preserves undo and redo after snapshot",async()=>{
  const {createSteps,createGuest}=await import("../js/plan_sync/replica.js");
  const host=createHost(planWith({cols:[]}));
  const steps=createSteps();
  for (let i=1;i<=1000;i++) {
    const packet=host.accept({sequence:i,group:"drag",changes:[{floor:"g",kind:"item",id:1,field:"x",now:i}]},"a");
    steps.add(1,packet);
  }
  const saved=host.snapshot();
  assert.ok(saved[0].writes.length<=2,saved[0].writes.length);
  const guest=createGuest(host.plan,host.rev,"a",undefined,saved);
  for (const [sequence,x] of [[1001,0],[1002,1000]]) {
    const batch={sequence,changes:steps.reverse(1)};
    assert.equal(batch.changes.length,1);
    assert.equal(guest.submit(batch).reason,undefined);
    const packet=host.accept(batch,"a");
    assert.equal(packet.reason,undefined);
    guest.receive(packet);
    assert.equal(rows(guest.live,"g","item").get(1).x,x);
  }
});

test("11 old decisions expire without replaying old edits",()=>{
  const host=createHost(planWith({cols:[]}));
  const edit=sequence=>host.accept({sequence,changes:[{floor:"g",kind:"item",id:1,field:"x",now:sequence}]},"a");
  for (let i=1;i<=500;i++) edit(i);
  assert.equal(host.decision("a",1)?.packet.reason,"history");
  edit(1);
  assert.equal(host.rev,500);
  assert.equal(rows(host.plan,"g","item").get(1).x,500);
});

test("11 blob cache rotates and repeats decode after eviction",async()=>{
  const {createBlobChannel}=await import("../js/plan_sync/blobs.js");
  const send=createBlobChannel(), receive=createBlobChannel();
  const first="a".repeat(16384);
  for (let i=0;i<150;i++) {
    const text=first+i;
    assert.equal((await receive.decode(await send.encode({text}))).text,text);
  }
  const packet=await send.encode({text:first+0});
  assert.equal(Object.keys(packet.blobs).length,1);
  assert.equal((await receive.decode(packet)).text,first+0);
});


test("Three participants save, reopen, undo and redo independent edits",async t=>{
  const world=await prepare(t);
  const {host,a,b}=world.apps;
  const participants=[host,a,b];
  for (const [index,app] of participants.entries()) {
    app.history.pushHistory("Edit");
    app.S.items[0][["x","z","rot"][index]]=[25,35,45][index];
    app.sync.syncStructureIfChanged();
  }
  await world.pump();
  const pose=app=>["x","z","rot"].map(key=>app.S.items[0][key] || 0);
  const saved=host.ui.serialize();
  for (const app of participants) assert.deepEqual(pose(app),[25,35,45]);
  await world.open("fresh");
  const fresh=world.apps.fresh;
  await (await fresh.load("ui/project_import")).importProject(saved);
  assert.deepEqual(pose(fresh),[25,35,45]);
  for (const [index,app] of participants.entries()) {
    assert.ok(app.history.undo());
    await world.pump();
    const expected=[25,35,45];
    expected[index]=0;
    for (const peer of participants) assert.deepEqual(pose(peer),expected);
    assert.ok(app.history.redo());
    await world.pump();
    for (const peer of participants) assert.deepEqual(pose(peer),[25,35,45]);
  }
  for (const [index,field] of ["x","z","rot"].entries()) {
    fresh.history.pushHistory("Move");
    fresh.S.items[0][field]=0;
    assert.ok(fresh.history.undo());
    assert.equal(pose(fresh)[index],[25,35,45][index]);
    assert.ok(fresh.history.redo());
    assert.equal(pose(fresh)[index],0);
  }
});


test("2 failed seed leaves no host and a clean retry can join",async t=>{
  t.mock.method(globalThis,"setInterval",()=>0);
  const world=await tabs(t,["host","a"]);
  const {host,a}=world.apps;
  host.S.workspace={...host.S.workspace,id:"p",documentKey:"d",role:"editor",activeFloor:"g",floors:[{id:"g"}]};
  host.S.items=[{...item}];
  host.history.resetSharedDocumentHistory();
  host.history.pushHistory("Broken");
  host.S.items.push({...item});
  host.history.pushHistory("Repair");
  host.S.items.pop();
  host.deliver({t:"admitted",room});
  await a.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await world.pump();
  assert.equal(host.sync.hasSharedPlan(),false);
  assert.equal(a.sync.hasSharedPlan(),false);
  host.history.resetSharedDocumentHistory();
  await a.visit.startVisit({code:"host",name:"Host"});
  world.admit("a");
  await world.pump();
  assert.ok(a.sync.hasSharedPlan());
  assert.ok(host.sync.hasSharedPlan());
});

test("11 coalescing nested column and view updates stays bounded",()=>{
  const host=createHost(planWith({cols:[{id:"p1",width:20}]}));
  let first;
  for (let i=1;i<=500;i++) {
    const packet=host.accept({sequence:2*i-1,group:"drag",changes:[
      {floor:"g",kind:"item",id:1,field:"cab",path:["cols",{id:"p1"},"width"],now:i},
      {floor:null,kind:"workspace",id:"workspace",field:"cameraViews",path:[{id:"v"+i}],now:{id:"v"+i}}
    ]},"a");
    first ??= packet.token;
    assert.equal(packet.reason,undefined);
    const deletion=host.accept({sequence:2*i,group:"drag",changes:[
      {floor:null,kind:"workspace",id:"workspace",field:"cameraViews",path:[{id:"v"+i}]}
    ]},"a");
    assert.equal(deletion.reason,undefined);
  }
  assert.ok(host.snapshot().flatMap(r=>r.writes).length<=4);
  assert.equal(host.accept({sequence:1001,changes:[{undo:first}]},"a").reason,undefined);
  assert.equal(rows(host.plan,"g","item").get(1).cab.cols[0].width,20);
});


test("6 and 7 concurrent cabinet splits survive save and reopen in place",async t=>{
  const world=await prepare(t,async host=>{
    const lib=await host.load("cabinet");
    const cab=lib.makeSpec("k_upper",180,72,35);
    host.S.items=[{...item,type:"cabsys",w:180,h:72,d:35,cab}];
    await host.ui.applyData(JSON.parse(host.ui.serialize()));
    host.history.resetSharedDocumentHistory();
  });
  const {host,a,b}=world.apps;
  const original=host.S.items[0].cab.cols.map(c=>c.hid);
  const split=sourceFunctionText(readFileSync("js/ui_cabinet_inspect.js","utf8"),"splitColumn");
  for (const [app,col] of [[a,0],[b,2]]) {
    const lib=await app.load("cabinet");
    const sp=()=>app.S.items[0].cab;
    const scope={sp,E:{sel:{col}},T:()=>"",isCorner:lib.isCorner,isFloat:lib.isFloat,
      api:{act:()=>app.history.pushHistory("Split"),touch(){},changed(){
        lib.normalizeSpec(sp(),180,72,35);
        app.sync.syncStructureIfChanged();
      }}};
    Function(...Object.keys(scope),"return ("+split+")")(...Object.values(scope))();
  }
  await world.pump();
  const columns=app=>app.S.items[0].cab.cols.map(c=>[c.hid,c.w,c.secs.map(s=>s.hid)]);
  const expected=columns(host);
  assert.equal(expected.length,5);
  assert.deepEqual([expected[0][0],expected[2][0],expected[3][0]],original);
  assert.deepEqual(columns(a),expected);
  assert.deepEqual(columns(b),expected);
  await world.open("fresh");
  const fresh=world.apps.fresh;
  await (await fresh.load("ui/project_import")).importProject(host.ui.serialize());
  assert.deepEqual(columns(fresh),expected);
  for (const app of [a,b]) {
    assert.ok(app.history.undo());
    await world.pump();
    assert.equal(columns(host).length,4);
    assert.ok(app.history.redo());
    await world.pump();
    assert.deepEqual(columns(host),expected);
  }
});


test("8 simultaneous saves at 29 presets retain the accepted 30th",async t=>{
  const world=await prepare(t,host=>{
    host.S.spatial.cabinetPresets=Array.from({length:29},(_,i)=>({id:"p"+i,name:String(i)}));
  });
  const {host,a,b}=world.apps;
  const count=b.S.notices.length;
  for (const app of [a,b]) {
    app.history.pushHistory("Save");
    (await app.load("cabinet_presets")).saveCabinetPreset({name:app.net.NET.code});
    app.sync.syncStructureIfChanged();
  }
  await world.pump();
  assert.ok(b.S.notices.length>count);
  for (const app of [host,a,b]) {
    assert.equal(app.S.spatial.cabinetPresets.length,30);
    assert.equal(app.S.spatial.cabinetPresets[0].name,"a");
  }
});

test("Undo restores a removed reference after an editor uses the toolbar", async t => {
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host}} = await tabs(t,["host"]);
  const {installPlannerHistory} = await host.load("state");
  const {syncBlueprintTraceControls} = await host.load("blueprint_trace");
  const ref = {dataUrl:"data:image/png;base64,AA==",width:10,height:10,cmPerPx:1};
  host.S.blueprintTrace = ref;
  host.S.workspace.role = "editor";
  host.history.resetSharedDocumentHistory();
  installPlannerHistory(host.history.pushHistory);
  const button = {style:{},setAttribute(){},querySelector:()=>({}),addEventListener(){}};
  const bar = {
    closest:()=>null, querySelector:()=>button,
    addEventListener(type,fn) { this[type] = fn; },
  };
  const hostElement = {appendChild(){}};
  const old = document.getElementById;
  document.getElementById = id => {
    if (id === "bp-trace-controls") return bar;
    if (id === "view-2d") return hostElement;
    return old(id);
  };
  syncBlueprintTraceControls();
  const target = {closest:()=>({getAttribute:()=>"remove"})};
  try {
    bar.click({target});
  } finally {
    document.getElementById = old;
  }
  assert.equal(host.S.blueprintTrace,null);
  assert.ok(host.history.undo());
  assert.equal(host.S.blueprintTrace.dataUrl,ref.dataUrl);
  assert.ok(host.history.redo());
  assert.equal(host.S.blueprintTrace,null);
});

test("import preserves signed arcs, aliases, variable identities and repaired room requirements", async t => {
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host}} = await tabs(t,["host"]);
  const {importProject} = await host.load("ui/project_import");
  const {wallCurveGeom} = await host.load("wall_curves");
  const {detectRooms,reconcileRoomMeta} = await host.load("geometry");
  const {addPlanVar,resolvePlanParams} = await host.load("plan_params");
  const {roomConSatisfied} = await host.load("room_cons");
  const nodes = [{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}];
  const walls = nodes.map((_,a) => ({id:a+1,a,b:(a+1)%4,thickness:10}));
  await t.test("signed arcs", async () => {
    for (const arc of [
      {geometry:{type:"arc"},radius:300},
      {geometry:{type:"arc",radius:300},clockwise:true},
      {geometry:{type:"arc"},center:{x:200,z:Math.sqrt(50000)},clockwise:true},
    ]) {
      const w = {...walls[0],...arc};
      const expected = wallCurveGeom(w,nodes);
      assert.equal(expected.kind,"arc");
      await importProject({nodes,walls:[w]});
      const actual = wallCurveGeom(host.S.walls[0],host.S.nodes);
      assert.ok(Math.abs(actual.L-expected.L)<1e-6);
      assert.ok(Math.abs(actual.sweep-expected.sweep)<1e-6);
    }
  });
  await t.test("a saved chord angle opens without changing the named room or measured lengths", async () => {
    const {conError} = await host.load("wall_constraints");
    const {wallClearLength} = await host.load("geometry");
    const curved = walls.map(w => ({...w,lock:false}));
    curved[1].bulge = -0.2;
    const wallCons = [{id:7,type:"angle",joint:{k:"wall",id:2,end:"a"},w1:2,w2:1,value:90}];
    const rooms = {"1,2,3,4":{name:"Study"}};
    const scene = {nodes,walls:curved,wallCons,rooms};
    assert.ok(await importProject(scene));
    const lengths = host.S.walls.map(wallClearLength);
    assert.ok(await importProject(JSON.parse(host.ui.serialize())));
    assert.deepEqual(host.S.nodes.map(({x,z}) => ({x,z})),nodes);
    assert.deepEqual(host.S.walls.map(wallClearLength),lengths);
    assert.equal(detectRooms().length,1);
    assert.equal(host.S.roomMeta[detectRooms()[0].key].name,"Study");
    assert.equal(host.S.wallCons[0].value,90);
    assert.ok(Math.abs(conError(host.S.wallCons[0])-22.619864948)<1e-7);
  });
  await t.test("scene aliases", async () => {
    const rooms = {"1,2,3,4":{noRoom:true,name:"Study"}};
    for (const file of [
      {spatial:{nodes,walls,items:[item],roomMeta:rooms}},
      {nodes,walls,instances:[item],rooms},
    ]) {
      const original = structuredClone(file);
      await importProject(file);
      const saved = JSON.parse(host.ui.serialize()).spatial;
      assert.equal(saved.instances.length,1);
      assert.equal(saved.rooms["1,2,3,4"].name,"Study");
      assert.equal(detectRooms().length,0);
      assert.deepEqual(file,original);
    }
  });
  await t.test("plan variable allocation", async () => {
    const planVars = [{id:"pv100",name:"old",expr:"20"}];
    await importProject({idc:100,nodes,walls,planVars});
    addPlanVar("newVar","33");
    assert.equal(resolvePlanParams().named[1].value,33);
  });
  await t.test("duplicate variable repair", async () => {
    const planVars = [{id:"pv100",name:"old",expr:"20"}];
    await importProject({idc:100,nodes,walls,planVars:[...planVars,{...planVars[0],name:"other",expr:"44"}]});
    assert.equal(resolvePlanParams().named[1].value,44);
  });
  await t.test("room requirements", async () => {
    const key = "1,1,3,4";
    await importProject({nodes,walls:walls.map(w=>w.id===2 ? {...w,id:1} : w),
      roomMeta:{[key]:{name:"Study",cx:200,cz:150}},
      roomCons:[{id:8,type:"roomArea",room:key,value:8,mode:"min"}]});
    reconcileRoomMeta();
    const room = detectRooms()[0];
    assert.equal(host.S.roomMeta[room.key].name,"Study");
    assert.equal(host.S.roomCons[0].room,room.key);
    assert.ok(roomConSatisfied(host.S.roomCons[0]));
  });
  await t.test("a duplicate boundary shared by two rooms is flagged for review", async () => {
      const key = "1,2,3,4";
      const other = nodes.map(n => ({x:n.x+600,z:n.z}));
      await importProject({
        nodes:[...nodes,...other],
        walls:[...walls,...walls.map(w=>({...w,a:w.a+4,b:w.b+4}))],
        roomMeta:{[key]:{name:"Study"}},
        roomCons:[{id:8,type:"roomArea",room:key,value:8,mode:"min"}],
      });
      assert.equal(host.S.roomCons[0].roomReview,true);
      assert.equal(host.S.roomMeta[key].roomReview,true);
      assert.equal(roomConSatisfied(host.S.roomCons[0]),false);
      assert.ok(host.S.notices.some(message=>message.includes("wall numbers")));
  });
});

test("20.1 shared changes to an imported upper floor survive activation, options and reopening", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const {apps:{host}} = await tabs(t, ["host"]);
  const {readPlan, diffStates} = await host.load("plan_sync/changes");
  const {applyBatch} = await host.load("plan_sync/batches");
  const {writePlan} = await host.load("plan_sync/scene");
  const {switchFloorAndWait} = await host.load("floors");
  const {createOption, switchOption} = await host.load("design_options");
  const {importProject} = await host.load("ui/project_import");
  const {S} = host;
  const data = JSON.parse(host.ui.serialize());
  const upper = {
    nodes: [{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}].map((n,i)=>({...n,vid:"v"+i})),
    walls: [1,2,3,4].map((id,i) => ({id,a:i,b:(i+1)%4,thickness:10})),
    items: [{...item,id:9,x:3}],
    roomMeta: {"1,2,3,4":{name:"Office"}},
  };
  data.workspace.floors = [{id:"g", elevation:0}, {id:"upper", elevation:300, scene:upper}];
  data.workspace.activeFloor = "g";
  assert.ok(await importProject(data));
  const peer = structuredClone(S.workspace);
  peer.floors[1].scene = structuredClone(upper);
  const before = {workspace:peer,spatial:S.spatial};
  const after = structuredClone(before);
  after.workspace.floors[1].scene.items[0].x = 99;
  after.workspace.floors[1].scene.roomMeta["1,2,3,4"].name = "Bedroom";
  const result = applyBatch(readPlan(S), diffStates(before,after));
  assert.equal(result.reason, undefined);
  writePlan(S, result.plan, result.changes);
  const check = () => assert.deepEqual([S.items[0].x, S.roomMeta["1,2,3,4"].name], [99,"Bedroom"]);
  assert.ok(await switchFloorAndWait("upper"));
  check();
  const copy = createOption("Copy");
  assert.ok(copy);
  const stored = {floor:null,kind:"workspace",id:"workspace",field:"designOptions"};
  const path = [{id:"option-1"},"floors",{id:"upper"},"scene"];
  const changed = applyBatch(readPlan(S), [
    {...stored,path:[...path,"items",{id:9},"x"],was:99,now:123},
    {...stored,path:[...path,"roomMeta","1,2,3,4","name"],was:"Bedroom",now:"Study"},
  ]);
  assert.equal(changed.reason,undefined);
  writePlan(S,changed.plan,changed.changes);
  check();
  const checkStored = () => assert.deepEqual([S.items[0].x,S.roomMeta["1,2,3,4"].name],[123,"Study"]);
  assert.ok(await switchOption("option-1"));
  checkStored();
  assert.ok(await importProject(JSON.parse(host.ui.serialize())));
  checkStored();
  assert.ok(await switchOption(copy));
  check();
});

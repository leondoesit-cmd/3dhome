import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import { fakeDialog, fakeElement } from "./helpers/fake_dialog.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {memoryIDB} from "./helpers/indexed_db.mjs";
import {tabs} from "./helpers/shared_plan_app.mjs";
import {sourceFunctionText} from "./helpers/source_function.mjs";
import {setCabinetPresets, deleteCabinetPreset} from "../js/cabinet_presets.js";
import {createParameter} from "../js/core/schema.js";
import {rebuildDefinition} from "../js/core/rebuild.js";
import {recoveryContent} from "../js/recovery.js";

async function homes(t, names = ["host"]) {
  t.mock.method(globalThis, "BroadcastChannel", function () { throw Error("offline"); });
  const timers = [];
  t.mock.method(globalThis, "setTimeout", (fn, delay, ...args) => {
    if (delay !== 1500) return originalTimeout(fn, delay, ...args);
    if (fn.name === "autosaveDue") timers.push(fn);
    return 0;
  });
  t.mock.method(globalThis, "setInterval", () => 0);
  const storage = new Map();
  globalThis.localStorage = {
    get length() { return storage.size; },
    key: i => [...storage.keys()][i],
    setItem: (key, value) => storage.set(key, value),
    getItem: key => storage.get(key) ?? null,
    removeItem: key => storage.delete(key)
  };
  t.after(() => delete globalThis.localStorage);
  const world = await tabs(t, names);
  world.pendingAutosave = () => timers.at(-1);
  for (const [name, app] of Object.entries(world.apps)) {
    app.S.workspace = {...app.S.workspace, id:"project-default", documentKey:name, role:"editor", activeFloor:"g", floors:[{id:"g"}]};
    app.S.items = [{id:1, type:"chair", x:0, z:0, w:40, d:40, h:80}];
    await app.ui.applyData(app.ui.serialize());
    app.history.resetSharedDocumentHistory();
    app.persist = await app.load("persist");
    app.persist.markSaved();
    app.open = (await app.load("ui/project_import")).importProject;
  }
  world.apps.host.deliver({t:"admitted",room:"apt:host"});
  world.copies = () => [...storage].filter(([key]) => key.startsWith("home3d_auto:"))
    .map(([,value]) => JSON.parse(JSON.parse(value).json));
  return world;
}
const originalTimeout = setTimeout;

function limitStorage(limit) {
  const put = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    let size = key.length + value.length;
    for (let i = 0; i < localStorage.length; i++) {
      const existing = localStorage.key(i);
      if (existing !== key) size += existing.length + localStorage.getItem(existing).length;
    }
    if (size > limit) throw new DOMException("full", "QuotaExceededError");
    put(key, value);
  };
}

function blueprint(file, size) {
  file.blueprintTrace = {width:800, height:600, cmPerPx:1, dataUrl:"data:image/png;base64,"+"A".repeat(size)};
  return file;
}

for (const leave of [false,true]) {
  test("17 P=15 survives Q=77 autosave and "+(leave?"departure":"Restore"), async t => {
    if (!leave) memoryIDB(t,{beforeCommit(name){ if (name==="home3d_recovery") throw Error("quota"); }});
    const world = await homes(t);
    const {host} = world.apps;
    limitStorage(5 * 1024 * 1024);
    host.persist.initPersistence(host.ui);
    const p = blueprint(JSON.parse(host.ui.serialize()),400000);
    await host.open(p);
    move(host,15);
    await world.pendingAutosave()();
    const q = blueprint(other(host),4900000);
    assert.ok(await host.open(q));
    assert.deepEqual(world.copies().map(d=>d.spatial.instances[0].x),[15]);
    await world.pendingAutosave()();
    if (leave) {
      assert.ok(await host.open(p));
      assert.deepEqual(world.copies().map(d=>d.spatial.instances[0].x),[15]);
      return;
    }
    localStorage.removeItem("home3d_live");
    const reload = await host.load("persist","-stale");
    document.createElement = fakeElement;
    const dialog = fakeDialog();
    reload.initPersistence({...host.ui,openModal:()=>dialog});
    await world.turn();
    dialog.buttons.at(-1).dispatchEvent(new Event("click"));
    await world.turn();
    assert.equal(host.S.items[0].x,15);
  });
}

test("17 local Save commits a 2877988-character project with its own fallback present", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  limitStorage(5 * 1024 * 1024);
  host.persist.initPersistence(host.ui);
  const {saveLocalProject,loadLocalProject} = await host.load("core/project_store");
  const file = blueprint(other(host),1);
  await host.open(file);
  await saveLocalProject(host.ui.serialize());
  move(host,99);
  host.S.blueprintTrace.dataUrl += "A".repeat(2877988-host.ui.serialize().length);
  const raw = host.ui.serialize();
  assert.equal(raw.length,2877988);
  await world.pendingAutosave()();
  assert.equal(world.copies()[0].spatial.instances[0].x,99);
  const put = localStorage.setItem;
  localStorage.setItem = (key,value)=>{
    if (key==="home3d" && value!==raw) throw new DOMException("blocked","SecurityError");
    put(key,value);
  };
  await assert.rejects(saveLocalProject(raw));
  assert.equal(JSON.parse(await loadLocalProject()).spatial.instances[0].x,77);
  assert.equal(world.copies()[0].spatial.instances[0].x,99);
  localStorage.setItem = put;
  await saveLocalProject(raw);
  assert.equal(await loadLocalProject(),raw);
  const reload = await host.load("persist","-reloaded");
  assert.equal(reload.readLocalProject(),raw);
  const source = readFileSync("js/modeler_launch.js","utf8");
  const needsBuilder = Function("PROJECT_KEYS","LS_MODELS","S","readLocalProject","projectNeedsBuilder",
    "return ("+sourceFunctionText(source,"libraryLooksNonEmpty")+")()")(
    ["home3d","home3d_auto"],"home3d_models",{items:[]},reload.readLocalProject,project=>project.spatial.instances[0].x===99);
  assert.equal(needsBuilder,true);
  move(host,100);
  await world.pendingAutosave()();
  assert.equal(await loadLocalProject(),raw);
  const second = host.ui.serialize();
  await saveLocalProject(second);
  assert.equal(await loadLocalProject(),second);
  move(host,101);
  await assert.rejects(saveLocalProject(host.ui.serialize()+" ".repeat(3000000)));
  assert.equal(await loadLocalProject(),second);
});

for (const size of [5527986,4927982]) test("18.17 immediate Undo of a "+size+"-character untouched import", async t => {
  memoryIDB(t);
  const {apps:{host}} = await homes(t);
  if (size < 5000000) {
    limitStorage(5*1024*1024);
    localStorage.setItem("unrelated","A".repeat(500000));
  }
  host.persist.initPersistence(host.ui);
  await host.open(blueprint(JSON.parse(host.ui.serialize()),1));
  const file = other(host);
  file.workspace.documentKey = "next";
  file.spatial.instances[0].x = 0;
  file.blueprintTrace.dataUrl += "A".repeat(size-host.ui.serialize().length);
  await host.open(file);
  assert.equal(host.ui.serialize().length,size);
  assert.ok(host.history.undo());
  assert.equal(host.S.workspace.documentKey,"host");
  assert.equal(host.S.items[0].x,0);
  assert.equal(host.S.blueprintTrace.dataUrl.length, "data:image/png;base64,A".length);
});

test("17 competing writer during oversized replacement preserves 12, 82 and 83", async t => {
  const world = await homes(t,["host","b"]);
  const {host,b} = world.apps;
  limitStorage(900000);
  localStorage.setItem("unrelated","x".repeat(50000));
  for (const [app,x,size] of [[b,12,100000],[host,82,310000],[host,83,310000]]) {
    await app.open(blueprint(other(app),size));
    move(app,x);
    await app.persist.keepHome(app.ui.serialize);
  }
  await b.open(blueprint(other(b),250000));
  move(b,14);
  await host.open(blueprint(other(host),880000));
  move(host,99);
  const remove = localStorage.removeItem;
  let interleaved = false;
  localStorage.removeItem = key => {
    remove(key);
    if (!interleaved && key.startsWith("home3d_auto:")) {
      interleaved = true;
      assert.ok(b.persist.keepBeforeNavigation(b.ui.serialize));
    }
  };
  assert.equal(await host.persist.keepHome(host.ui.serialize),false);
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x).sort(),[12,82,83]);
  assert.equal(interleaved,false);
});

test("17 Seat clearance overrides named regeneratedAt remain distinct", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const file = other(host);
  const definition = file.parametric.definitions[file.spatial.instances[0].definitionId];
  definition.parameters.regeneratedAt = createParameter("regeneratedAt",20,{label:"Seat clearance"});
  for (const value of [25,45]) {
    await host.open(file);
    host.history.pushHistory("Seat clearance");
    host.S.items[0].parameterOverrides = {regeneratedAt:value};
    const run = rebuildDefinition(definition,host.S.items[0].parameterOverrides);
    assert.ok(run.ok);
    assert.equal(run.parameters.regeneratedAt,value);
    assert.ok(await host.persist.keepHome(host.ui.serialize));
  }
  assert.deepEqual(world.copies().map(d=>d.spatial.instances[0].parameterOverrides.regeneratedAt),[25,45]);
});

test("17 recovery equality only excludes generated metadata on project scenes and definitions",()=>{
  const scene = {spatial:{schemaVersion:1,revision:1},parametric:{definitions:{d:{
    lastRebuild:{rebuiltAt:1,buildMs:{total:1},ok:true},features:[{regeneratedAt:1}]
  }}}};
  const project = {...scene,workspace:{floors:[{scene}],custom:{regeneratedAt:1,lastRebuild:{buildMs:1},
    spatial:{schemaVersion:1,revision:1}}}};
  const original = recoveryContent(JSON.stringify(project));
  scene.spatial.revision++;
  const d = scene.parametric.definitions.d;
  d.lastRebuild.rebuiltAt++;
  d.lastRebuild.buildMs.total++;
  d.features[0].regeneratedAt++;
  assert.equal(recoveryContent(JSON.stringify(project)),original);
  for (const change of [o=>o.regeneratedAt++,o=>o.lastRebuild.buildMs++,o=>o.spatial.revision++]) {
    const copy=structuredClone(project);
    change(copy.workspace.custom);
    assert.notEqual(recoveryContent(JSON.stringify(copy)),original);
  }
});

test("17 Save P=16 settles while Q=81 recovery open is stalled", async t => {
  const db = memoryIDB(t);
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  await host.open(other(host));
  host.persist.markSaved();
  move(host,81);
  assert.ok(host.history.undo());
  await world.pendingAutosave()();
  assert.ok(host.history.redo());
  const open = db.open, release = Promise.withResolvers();
  db.open = (name,...args) => {
    if (name !== "home3d_recovery") return open(name,...args);
    db.open = open;
    const req = {};
    release.promise.then(()=>{
      const actual = open(name,...args);
      actual.onsuccess = ()=>{req.result = actual.result; req.onsuccess();};
    });
    return req;
  };
  const writing = world.pendingAutosave()();
  assert.ok(host.history.undo());
  assert.equal(host.S.items[0].x,77);
  assert.ok(host.history.undo());
  assert.equal(host.S.workspace.documentKey,"host");
  move(host,16);
  const {saveLocalProject,loadLocalProject} = await host.load("core/project_store");
  let done = false;
  const revision = host.persist.getDirtyRevision();
  const save = saveLocalProject(host.ui.serialize()).then(()=>{
    host.persist.markSaved(revision);
    done=true;
  });
  await world.turn();
  assert.equal(JSON.parse(await loadLocalProject()).spatial.instances[0].x,16);
  const settled = done;
  const clean = !host.persist.isDirty();
  move(host,17);
  release.resolve();
  await Promise.all([save,writing]);
  await world.pendingAutosave()();
  const records = db.databases.get("home3d_recovery").stores.get("snapshots").records;
  const local = Array.from({length:localStorage.length},(_,i)=>localStorage.key(i))
    .filter(key=>key.startsWith("home3d_auto:")).map(key=>JSON.parse(localStorage.getItem(key))).filter(s=>s.json);
  assert.deepEqual([...records.values(),...local].map(s=>JSON.parse(s.json).spatial.instances[0].x).sort(),[17,77],JSON.stringify([...records.values(),...local].map(s=>[s.id,s.sequence])));
  assert.equal(host.persist.isDirty(),true);
  assert.equal(settled,true);
  assert.equal(clean,true);
});

test("17 Save settles even if its own recovery open never completes", async t => {
  const db = memoryIDB(t);
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  const open = db.open;
  db.open = (name,...args)=>name==="home3d_recovery" ? {} : open(name,...args);
  move(host,16);
  world.pendingAutosave()();
  const {saveLocalProject} = await host.load("core/project_store");
  const result = await Promise.race([saveLocalProject(host.ui.serialize()).then(()=>true),
    new Promise(resolve=>originalTimeout(()=>resolve(false),1500))]);
  assert.equal(result,true);
  db.open = open;
  move(host,17);
  assert.ok(await world.pendingAutosave()());
});

test("17 unique eviction requires a choice before any removal", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  limitStorage(900000);
  let choice;
  document.createElement = ()=>new EventTarget();
  host.persist.initPersistence({...host.ui,openModal(){
    return {body:{appendChild(){}},actions:{appendChild:el=>choice=el},close(){}};
  }});
  const file = blueprint(other(host),408000);
  for (const x of [81,82,83]) {
    await host.open(file);
    move(host,x);
    await world.pendingAutosave()();
  }
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[81,82]);
  assert.ok(choice);
  choice.dispatchEvent(new Event("click"));
  await world.turn();
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[82,83]);
});

test("A5 16 opens of a 408 KB blueprint protect chair 99 and allow open 14", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  limitStorage(5 * 1024 * 1024);
  host.persist.initPersistence(host.ui);
  const file = other(host);
  file.blueprintTrace = {width:800, height:600, cmPerPx:1, dataUrl:"data:image/png;base64,"+"A".repeat(408000)};
  for (let i = 1; i <= 16; i++) {
    assert.ok(await host.open(file));
    if (i === 13) move(host,99);
    await world.pendingAutosave()();
  }
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[99]);
  await (await host.load("core/project_store")).saveLocalProject(host.ui.serialize());
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[99]);
});

test("A5 nine unchanged opens and Save leave no recovery copies", async t=>{
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  limitStorage(5 * 1024 * 1024);
  const file = blueprint(other(host),408000);
  for (let i=0;i<9;i++) {
    assert.ok(await host.open(file));
    await world.pendingAutosave()();
  }
  await (await host.load("core/project_store")).saveLocalProject(host.ui.serialize());
  assert.equal(world.copies().length,0);
});

test("A5 equivalent edits across lines count once and saving retires them despite rebuild times", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const file = other(host);
  for (let i = 0; i < 3; i++) {
    await host.open(file);
    move(host,99);
    await host.persist.keepHome(host.ui.serialize);
  }
  assert.equal(world.copies().length,1);
  await host.open(file);
  move(host,99);
  await (await host.load("core/project_store")).saveLocalProject(host.ui.serialize());
  assert.equal(world.copies().length,0);
});

test("A5 leaving an unchanged import removes its autosave, even with IndexedDB", async t => {
  const db = memoryIDB(t);
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  const file = other(host);
  for (let i = 0; i < 3; i++) {
    assert.ok(await host.open(file));
    await world.pendingAutosave()();
  }
  const store = db.databases.get("home3d_recovery").stores.get("snapshots");
  assert.equal(store.records.size,1);
  assert.ok(await host.open(file));
  assert.equal(store.records.size,0);
});

test("A5 Undo of an untouched import leaves no retained recovery copy", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  assert.ok(await host.open(other(host)));
  await world.pendingAutosave()();
  assert.ok(host.history.undo());
  await world.turn();
  assert.equal(world.copies().length,0);
});

test("A5 a replacement too large to fit even alone preserves older unique copies", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  limitStorage(900000);
  const file = other(host);
  await host.open(file);
  move(host,81);
  await world.pendingAutosave()();
  await host.open(file);
  host.S.blueprintTrace = {width:800, height:600, cmPerPx:1, dataUrl:"data:image/png;base64,"+"A".repeat(910000)};
  move(host,99);
  await world.pendingAutosave()();
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[81]);
  assert.equal(await host.open(file),false);
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[81]);
});

test("A5 quota gives up a reopened copy first, then keeps unique work without consent", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  const file = other(host);
  file.blueprintTrace = {width:800, height:600, cmPerPx:1, dataUrl:"data:image/png;base64,"+"A".repeat(408000)};
  limitStorage(900000);
  for (const x of [81,82]) {
    await host.open(file);
    move(host,x);
    await world.pendingAutosave()();
  }
  const reopened = structuredClone(file);
  reopened.spatial.instances[0].x = 82;
  assert.ok(await host.open(reopened));
  move(host,83);
  await world.pendingAutosave()();
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[81,83]);
  assert.equal(host.S.notices.length,0);
  assert.ok(await host.open(file));
  move(host,84);
  await world.pendingAutosave()();
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[81,83]);
  assert.equal(await host.persist.keepHome(host.ui.serialize),false);
});

test("A6 blocked reads and writes allow confirmation for the failed revision", async t => {
  const {apps:{host}} = await homes(t);
  let button;
  document.createElement = ()=>new EventTarget();
  host.persist.initPersistence({...host.ui,openModal(){
    return {actions:{appendChild:el=>button=el},close(){}};
  }});
  move(host,15);
  localStorage.getItem = localStorage.setItem = ()=>{throw new DOMException("blocked","SecurityError")};
  assert.equal(await host.open(other(host)),false);
  host.persist.confirmFileBackup(host.persist.getDirtyRevision());
  assert.ok(button);
  button.dispatchEvent(new Event("click"));
  assert.ok(await host.open(other(host)));
  assert.equal(host.S.items[0].x,77);
});

for (const abort of [true,false]) {
  test("A7 reusing wall 77 beats the pending wall 81 "+(abort?"abort":"commit"), async t => {
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    let hold = false;
    const db = memoryIDB(t,{async beforeCommit(){
      if (hold) {
        started.resolve();
        await release.promise;
      }
      if (!hold || abort) throw Error("quota");
    }});
    const world = await homes(t);
    const {host} = world.apps;
    host.persist.initPersistence(host.ui);
    const file = other(host);
    Object.assign(file.spatial,{instances:[],nodes:[{x:0,z:0},{x:77,z:0}],walls:[{id:2,a:0,b:1}]});
    await host.open(file);
    host.history.pushHistory("Move wall");
    host.S.nodes[1].x = 81;
    assert.ok(host.history.undo());
    await world.pendingAutosave()();
    assert.equal(world.copies()[0].spatial.nodes[1].x,77);
    hold = true;
    assert.ok(host.history.redo());
    const pending = world.pendingAutosave()();
    await started.promise;
    assert.ok(host.history.undo());
    assert.ok(host.history.undo());
    release.resolve();
    await pending;
    await db.databases.get("home3d_recovery").tail;
    assert.equal(db.databases.get("home3d_recovery").stores.get("snapshots").records.size,0);
    assert.equal(world.copies()[0].spatial.nodes[1].x,77);
  });
}

for (const operation of ["undo","redo"]) {
  test("A8/A9 verified "+operation+" emits its event and retraces an import without an early error", async t => {
    memoryIDB(t);
    const world = await homes(t);
    const {host} = world.apps;
    host.persist.initPersistence(host.ui);
    const file = other(host);
    if (operation==="redo") host.S.workspace.role = "viewer";
    await host.open(file);
    if (operation==="redo") {
      assert.ok(host.history.undo());
      assert.equal(host.S.workspace.role,"viewer");
      assert.ok(host.history.canRedo());
    }
    await world.pendingAutosave()();
    localStorage.setItem = ()=>{throw Error("quota")};
    const events = [];
    window.addEventListener("plan-"+operation,()=>events.push(host.S.workspace.documentKey));
    const notices = host.S.notices.length;
    host.history[operation]();
    assert.equal(host.S.notices.length,notices);
    await world.turn();
    assert.deepEqual(events,[operation==="undo"?"host":"other"]);
    assert.equal(host.S.notices.length,notices);
  });
}

for (const change of [false,true]) {
  test("A8 deferred Undo "+(change?"stops after a history change":"reports failed verification once"), async t => {
    memoryIDB(t);
    const world = await homes(t);
    const {host} = world.apps;
    host.persist.initPersistence(host.ui);
    await host.open(other(host));
    host.persist.markDirty();
    host.S.items[0].x = 78;
    if (change) await world.pendingAutosave()();
    localStorage.setItem = ()=>{throw Error("quota")};
    const notices = host.S.notices.length;
    host.history.undo();
    assert.equal(host.S.notices.length,notices);
    if (change) move(host,81);
    await world.turn();
    assert.equal(host.S.workspace.documentKey,"other");
    assert.equal(host.S.notices.length,notices+(change?0:1));
    if (!change) assert.match(host.S.notices.at(-1),/save.*file/i);
  });
}

for (const late of [false,true]) {
  test("B5 rollback resynchronizes roof controls after "+(late?"render":"topology")+" failure", async t => {
    const {apps:{host}} = await homes(t);
    move(host,15);
    const box = {checked:false};
    document.getElementById = id=>id==="cb_invisible_roof"?box:null;
    let roof;
    window.addEventListener("planner-navigation-restored",()=>roof=host.S.invisibleRoof);
    const file = other(host);
    file.invisibleRoof = true;
    let smartHome;
    if (late) window.__renderSmartHome = ()=>{
      smartHome = host.S.workspace.documentKey;
      if (smartHome==="other") throw Error("render");
    };
    else file.mep = {
      nodes:[{id:1,sys:"power",k:"panel",x:0,z:0},{id:2,sys:"power",k:"outlet",x:100,z:0}],
      runs:[{id:3,sys:"power",k:"circuit",pts:[{x:0,z:0},{x:100,z:0}]}],circuits:[null]
    };
    await assert.rejects(async()=>host.open(file),late?/render/:/reading 'id'/);
    assert.deepEqual([host.S.items[0].x,host.S.invisibleRoof,box.checked,roof],[15,false,false,false]);
    if (late) assert.equal(smartHome,"host");
  });
}
for (const useDB of [false,true]) {
  test("A1 independent P=15 survives P=22 Save and stays listed ("+(useDB?"IDB":"local")+")", async t => {
    const db = useDB && memoryIDB(t);
    const world = await homes(t,["host","b"]);
    const {host,b} = world.apps;
    await b.open(host.ui.serialize());
    host.persist.initPersistence(host.ui);
    move(host,15);
    await world.pendingAutosave()();
    await host.open(other(host));
    move(b,22);
    await (await b.load("core/project_store")).saveLocalProject(b.ui.serialize());
    const records = useDB ? [...db.databases.get("home3d_recovery").stores.get("snapshots").records.values()] : [];
    assert.deepEqual((useDB ? records.map(r=>JSON.parse(r.json)) : world.copies()).map(p=>p.spatial.instances[0].x),[15]);
    assert.ok(await b.persist.keepHome(b.ui.serialize));
    host.persist.markSaved();
    window.dispatchEvent(new Event("pagehide"));
    const reload = await host.load("persist","-reload");
    document.createElement = fakeElement;
    const dialog = fakeDialog();
    reload.initPersistence({...host.ui,openModal:()=>dialog});
    await world.turn();
    assert.equal(dialog.rows().length,2);
  });
}

test("A1 reopening older P=0 and saving keeps P=15",async t=>{
  const world = await homes(t);
  const {host} = world.apps;
  const old = host.ui.serialize();
  move(host,15);
  await host.open(other(host));
  host.persist.markSaved();
  await host.open(old);
  await (await host.load("core/project_store")).saveLocalProject(host.ui.serialize());
  assert.deepEqual(world.copies().map(p=>p.spatial.instances[0].x),[15]);
});

test("A1 deleted local recovery cannot authorize navigation with writes refused",async t=>{
  const world = await homes(t);
  const {host} = world.apps;
  move(host,15);
  assert.ok(await host.persist.keepHome(host.ui.serialize));
  const key = Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k=>k.startsWith("home3d_auto:"));
  assert.ok(key);
  localStorage.removeItem(key);
  assert.equal(world.copies().length,0);
  localStorage.setItem = ()=>{throw Error("quota")};
  assert.equal(await host.open(other(host)),false);
  assert.equal(host.S.items[0].x,15);
});

test("A1 missing IndexedDB recovery blocks opening Q with both writes refused",async t=>{
  let denied = false;
  const db = memoryIDB(t,{beforeCommit(){ if (denied) throw Error("quota"); }});
  const {apps:{host}} = await homes(t);
  move(host,15);
  assert.ok(await host.persist.keepHome(host.ui.serialize));
  const records = db.databases.get("home3d_recovery").stores.get("snapshots").records;
  assert.equal(records.size,1);
  records.clear();
  denied = true;
  localStorage.setItem = ()=>{throw Error("quota")};
  assert.equal(await host.open(other(host)),false);
  assert.equal(host.S.items[0].x,15);
});

for (const abort of [true,false]) {
  test("A2 "+(abort?"aborting":"committing")+" the pending Q=81 autosave leaves boundary Undo Q=77 kept",async t=>{
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const db = memoryIDB(t,{async beforeCommit(name){
      if (name==="home3d_recovery") {
        started.resolve();
        await release.promise;
        if (abort) throw Error("quota");
      }
    }});
    const world = await homes(t);
    const {host} = world.apps;
    host.persist.initPersistence(host.ui);
    await host.open(other(host));
    move(host,81);
    const pending = world.pendingAutosave()();
    await started.promise;
    assert.ok(host.history.undo());
    assert.ok(host.history.undo());
    assert.equal(world.copies()[0].spatial.instances[0].x,77);
    release.resolve();
    await pending;
    await db.databases.get("home3d_recovery").tail;
    assert.equal(db.databases.get("home3d_recovery").stores.get("snapshots").records.size,0);
    assert.equal(world.copies()[0].spatial.instances[0].x,77);
    assert.equal(JSON.parse(localStorage.getItem(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(k=>k.startsWith("home3d_auto:")))).kept,true);
  });
}

for (const active of [true,false]) {
  test("A3 stored B with"+(active?"":"out")+" activeFloor opens chair 98",async t=>{
    const {apps:{host}} = await homes(t);
    const file = other(host);
    const option = {id:"B",floors:[{id:"g",scene:{items:[{id:1,type:"chair",x:98,z:0,w:40,d:40,h:80}]}}]};
    if (active) option.activeFloor="g";
    file.workspace.designOption = {active:"A",main:"A",order:[{id:"A"},{id:"B"}]};
    file.workspace.designOptions = [option];
    const {isProjectFile} = await host.load("core/project_store");
    assert.ok(isProjectFile(structuredClone(file)));
    assert.ok(await host.open(file));
    assert.ok(await (await host.load("design_options")).switchOption("B"));
    assert.equal(host.S.items[0].x,98);
    option.designOptions = [{...structuredClone(option),id:"C",activeFloor:"g"}];
    const legacy = {nodes:[],walls:[],items:[],workspace:file.workspace};
    assert.ok(await host.open(legacy));
    assert.deepEqual(host.S.workspace.designOptions[0].designOptions[0].floors[0].scene.nodes,[]);
    legacy.workspace.floors[0].scene = {items:[]};
    assert.equal(isProjectFile(legacy),false);
  });
}

test("A4 refused storage allows only the confirmed export revision",async t=>{
  const {apps:{host}} = await homes(t);
  let button, prompts = 0, used = false;
  document.createElement = ()=>new EventTarget();
  host.persist.initPersistence({...host.ui,openModal(){
    prompts++;
    return {actions:{appendChild:el=>button=el},close(){}};
  }});
  const file = other(host);
  move(host,15);
  localStorage.setItem = ()=>{throw Error("quota")};
  assert.equal(await host.open(file),false);
  assert.equal(await host.open(file),false);
  assert.ok(host.persist.isDirty());
  const action = sourceFunctionText(readFileSync("js/ui/file_actions.js","utf8"),"runFileAction");
  const {settleBeforeRead} = await host.load("wall_protection");
  const run = Function("S","settleBeforeRead","serialize","deliverExport","getDirtyRevision","confirmFileBackup","flash","t","return "+action)(
    host.S,settleBeforeRead,host.ui.serialize,async()=>({ready:true,closed:Promise.resolve(used)}),host.persist.getDirtyRevision,host.persist.confirmFileBackup,()=>{},key=>key);
  await run("exportjson");
  await new Promise(resolve=>setTimeout(resolve));
  assert.equal(prompts,0,"no question when the download link was not used");
  used = true;
  await run("exportjson");
  await new Promise(resolve=>setTimeout(resolve));
  assert.equal(prompts,1);
  assert.equal(button.textContent,"The file is saved");
  button.dispatchEvent(new Event("click"));
  assert.ok(await host.open(file));
  assert.ok(host.persist.isDirty());
  move(host,81);
  assert.equal(host.history.undo(),true);
  assert.equal(host.history.undo(),false);
});

function damagedBlueprint(host) {
  const file = other(host);
  file.blueprintTrace = {dataUrl:"data:image/png;base64,AAAA",width:10,height:10,cmPerPx:1};
  file.workspace.floors[0].scene = {nodes:[],walls:[],blueprintTrace:"invalid"};
  return file;
}

for (const shared of [false,true]) {
  test("B1/C1 damaged active floor leaves "+(shared?"owner and two guests":"P=15")+" and Undo intact",async t=>{
    const world = await homes(t,shared?["host","a","b"]:["host"]);
    const {host,a,b} = world.apps;
    move(host,15);
    if (shared) {
      await join(world,"a");
      await join(world,"b");
      host.history.pushHistory("Move");
      host.S.items[0].x=0;
      host.sync.syncStructureIfChanged();
      await world.pump();
    }
    const before = host.ui.serialize(), cursor = host.history.currentHistoryId();
    const admissions = {...host.net.NET.admissions};
    await assert.rejects(async()=>host.open(damagedBlueprint(host)));
    await world.pump();
    assert.equal(host.S.items[0].x,shared?0:15);
    assert.equal(host.ui.serialize(),before);
    assert.equal(host.history.currentHistoryId(),cursor);
    if (shared) {
      assert.ok(host.sync.hasSharedPlan());
      assert.deepEqual({...host.net.NET.admissions},admissions);
      for (const guest of [a,b]) assert.ok(guest.visit.isVisiting());
    }
    assert.ok(host.history.undo());
    await world.pump();
    assert.equal(host.S.items[0].x,shared?15:0);
  });
}

test("B1/C1 late installation failure restores scene and catalogues before closing sharing",async t=>{
  const world = await homes(t,["host","a","b"]);
  const {host,a,b} = world.apps;
  await join(world,"a");
  await join(world,"b");
  move(host,15);
  host.sync.syncStructureIfChanged();
  await world.pump();
  const before=host.ui.serialize(), cursor=host.history.currentHistoryId();
  const file=other(host);
  file.cabinetBoards=[{id:"cb_test",name:"Oak"}];
  window.__renderSmartHome=()=>{throw Error("installation failed")};
  await assert.rejects(async()=>host.open(file),/installation failed/);
  delete window.__renderSmartHome;
  await world.pump();
  assert.equal(host.ui.serialize(),before);
  assert.equal(host.history.currentHistoryId(),cursor);
  assert.ok(host.sync.hasSharedPlan());
  assert.ok(a.visit.isVisiting() && b.visit.isVisiting());
  assert.equal((await host.load("cabinet/custom_boards")).customBoard("cb_test"),null);
  assert.ok(host.history.undo());
});

test("B4 roof checkbox and navigation listener follow Undo and Redo",async t=>{
  const {apps:{host}} = await homes(t);
  const box = {};
  document.getElementById = id=>id==="cb_invisible_roof"?box:null;
  let roof;
  window.addEventListener("planner-navigation-restored",()=>roof=host.S.invisibleRoof);
  const file = other(host);
  file.invisibleRoof=true;
  await host.open(file);
  assert.equal(roof,true);
  assert.ok(host.history.undo());
  assert.deepEqual([host.S.invisibleRoof,box.checked,roof],[false,false,false]);
  assert.ok(host.history.redo());
  assert.deepEqual([host.S.invisibleRoof,box.checked,roof],[true,true,true]);
});
test("13.2 a new session keeps independent copies of the same home", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  move(host,15);
  await host.open(other(host));
  move(host,80);
  await host.persist.keepHome(host.ui.serialize);
  host.S.workspace.documentKey = "host";
  move(host,22);
  const next = await host.load("persist","-next");
  next.markDirty();
  assert.ok(await next.keepHome(host.ui.serialize));
  assert.deepEqual(world.copies().map(d=>d.spatial.instances[0].x).sort(),[15,22,80]);
});
test("13.3 a successful local Save retires the older kept revision", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  move(host,15);
  await host.open(other(host));
  host.persist.markSaved();
  assert.ok(host.history.undo());
  move(host,22);
  await (await host.load("core/project_store")).saveLocalProject(host.ui.serialize());
  await world.turn();
  assert.equal(world.copies().length,0);
});
test("13.3 failed Save keeps recovery and a successful Save retires only its own home", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const {saveLocalProject} = await host.load("core/project_store");
  move(host,15);
  await host.open(other(host));
  move(host,80);
  await host.persist.keepHome(host.ui.serialize);
  const save = localStorage.setItem;
  localStorage.setItem = () => { throw Error("quota"); };
  await assert.rejects(saveLocalProject(host.ui.serialize()));
  assert.equal(world.copies().length,2);
  localStorage.setItem = save;
  await saveLocalProject(host.ui.serialize());
  assert.deepEqual(world.copies().map(d=>d.workspace.documentKey),["host"]);
});
test("13.3 recovery identifies the home and closing defers deletion", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.S.workspace.name = "Garden";
  move(host,15);
  await host.open(other(host));
  const next = await host.load("persist","-next");
  document.createElement = fakeElement;
  const dialog = fakeDialog();
  next.initPersistence({...host.ui,openModal:()=>dialog});
  await world.turn();
  const note = dialog.texts.join(" ");
  assert.match(note,/Garden/);
  assert.match(note,/\d/);
  dialog.closed();
  assert.match(host.S.notices.at(-1),/later/i);
  assert.equal(world.copies().length,1);
});
test("13.4 committed IndexedDB autosave protects Undo with full local storage", async t => {
  memoryIDB(t);
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  await host.open(other(host));
  host.persist.markSaved();
  move(host,80);
  assert.ok(host.history.undo());
  await world.pendingAutosave()();
  localStorage.setItem = () => { throw Error("quota"); };
  host.history.undo();
  await world.turn();
  assert.equal(host.S.workspace.documentKey,"host");
});
test("13.4 only an exact local autosave permits navigation with full storage", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  await host.open(other(host));
  host.persist.markSaved();
  move(host,80);
  assert.ok(host.history.undo());
  await world.pendingAutosave()();
  localStorage.setItem = () => { throw Error("quota"); };
  host.S.items[0].x = 81;
  assert.equal(host.history.undo(),false);
  assert.match(host.S.notices.at(-1),/save.*file/i);
  host.S.items[0].x = 77;
  assert.ok(host.history.undo());
});
test("13.5 viewer opens with only the local recovery copy", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  move(host,15);
  const file = other(host);
  file.workspace.role = "viewer";
  assert.ok(await host.open(file));
  assert.equal(host.S.items[0].x,77);
  assert.equal(world.copies()[0].spatial.instances[0].x,15);
});
test("13.6 bad smart records leave the original serializable and navigable", async t => {
  const {apps:{host}} = await homes(t);
  const file = other(host);
  const before = host.ui.serialize();
  const cursor = host.history.currentHistoryId();
  for (const smarthome of [{scenes:[null]}, {automations:[null]}, {bindings:{chair:null}},
    {scenes:[{id:"night",rules:[null]}]}]) {
    file.smarthome = smarthome;
    await assert.rejects(async()=>host.open(file));
  }
  assert.equal(host.ui.serialize(),before);
  assert.equal(host.history.currentHistoryId(),cursor);
  assert.ok(await host.open(other(host)));
  assert.ok(host.history.undo());
});
test("13.7 old wall catalogues and partial inactive scenes migrate on detached input", async t => {
  const {apps:{host}} = await homes(t);
  for (const wallTypes of [{},null]) {
    const file = other(host);
    file.spatial.wallTypes = wallTypes;
    const scene = {items:[]};
    file.workspace.designOptions = [{id:"a",floors:[{id:"g",scene}]}];
    assert.ok(await host.open(file));
    assert.deepEqual(scene,{items:[]});
    assert.ok(Array.isArray(host.S.wallTypes));
    assert.deepEqual(host.S.workspace.designOptions[0].floors[0].scene.nodes,[]);
  }
});
test("13.12 Undo and Redo synchronize Dimensions", async t => {
  const {apps:{host}} = await homes(t);
  const box = {};
  document.getElementById = id => id === "cb_dims" ? box : null;
  const file = other(host);
  file.showDims = !host.S.showDims;
  await host.open(file);
  assert.equal(box.checked,file.showDims);
  assert.ok(host.history.undo());
  assert.equal(box.checked,host.S.showDims);
  assert.ok(host.history.redo());
  assert.equal(box.checked,host.S.showDims);
});
function move(app, x) {
  app.history.pushHistory("Move");
  app.S.items[0].x = x;
}
function other(app) {
  const file = JSON.parse(app.ui.serialize());
  file.workspace.documentKey = "other";
  file.spatial.instances[0].x = 77;
  return file;
}
async function join(world, name, right) {
  await world.apps[name].visit.startVisit({code:"host",name:"Host"});
  world.admit(name, right);
  await world.pump();
}
test("A editable replacement keeps one current copy per dirty home across autosaves", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  move(host,15);
  const pending = world.pendingAutosave();
  assert.ok(await host.open(other(host)));
  host.persist.markSaved();
  await pending();
  move(host,80);
  await world.pendingAutosave()();
  await world.turn();
  assert.deepEqual(world.copies().map(d => [d.workspace.documentKey,d.spatial.instances[0].x]).sort(), [["host",15],["other",80]]);
});
test("A backgrounding a visit keeps the personal home and a failed write stops replacement", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  move(host,15);
  await host.visit.startVisit({name:"Friend",code:"friend",model:other(host)});
  document.visibilityState = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  await world.turn();
  assert.deepEqual(world.copies().map(d => d.spatial.instances[0].x), [15]);
  await host.visit.goHome();
  move(host,19);
  localStorage.setItem = () => { throw Error("quota"); };
  assert.equal(await host.open(other(host)),false);
  assert.equal(host.S.items[0].x,19);
  assert.ok(host.S.notices.length);
});
test("A failed recovery blocks new, sample and start-page replacements before resetting history", async t => {
  const {apps:{host}} = await homes(t);
  const chrome = readFileSync("js/planner_chrome.js","utf8");
  const {freshWorkspace, prepareReplacement} = await host.load("ui/project_import");
  const start = Function("S","pushHistory","freshWorkspace","prepareReplacement","planDocumentChanged",
    "return "+sourceFunctionText(chrome,"startFreshDocument"))(host.S,host.history.pushHistory,
      freshWorkspace,prepareReplacement,host.sync.planDocumentChanged);
  move(host,15);
  localStorage.setItem = () => { throw Error("quota"); };
  const cursor = host.history.currentHistoryId();
  for (const intention of ["design",null,"recreate"]) {
    assert.equal(await start(intention),false);
    assert.equal(host.S.workspace.documentKey,"host");
    assert.equal(host.history.currentHistoryId(),cursor);
  }
});
test("A a clean home and a clean visit create no recovery copy", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  await host.visit.startVisit({name:"Friend",code:"friend",model:other(host)});
  move(host,99);
  await host.visit.goHome();
  assert.equal(host.persist.isDirty(),false);
  await host.open(other(host));
  await world.turn();
  assert.equal(world.copies().length,0);
});
test("A clean exit after opening another home still offers the kept document on reload", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.persist.initPersistence(host.ui);
  move(host,15);
  await host.open(other(host));
  host.persist.markSaved();
  window.dispatchEvent(new Event("pagehide"));
  const restored = await host.load("persist","-reload");
  let modal;
  document.createElement = fakeElement;
  restored.initPersistence({...host.ui, importProject:host.open, openModal:()=>modal=fakeDialog()});
  await world.turn();
  assert.ok(modal);
  modal.buttons[1].dispatchEvent(new Event("click"));
  await world.turn();
  assert.equal(host.S.items[0].x,15);
});
test("B a personal boundary survives the first shared journal and refused Undo leaves the cursor", async t => {
  const world = await homes(t,["host","a","b"]);
  const {host,a,b} = world.apps;
  move(host,15);
  await host.open(other(host));
  await join(world,"a");
  await join(world,"b");
  await a.visit.goHome();
  await b.visit.goHome();
  await world.pump();
  const position = host.history.currentHistoryId();
  assert.equal(host.history.undo(),false);
  assert.equal(host.history.currentHistoryId(),position);
  assert.equal(world.copies()[0].spatial.instances[0].x,15);
});
test("D a different key closes sharing for both roles and restores personal work", async t => {
  memoryIDB(t);
  const world = await homes(t,["host","a","b"]);
  const {host,a,b} = world.apps;
  move(a,11);
  move(b,12);
  await join(world,"a","view");
  await join(world,"b","edit");
  assert.ok(await host.open(other(host)));
  await world.pump();
  for (const [guest,x] of [[a,11],[b,12]]) {
    assert.ok(guest.net.isHome());
    assert.equal(guest.S.items[0].x,x);
    assert.ok(guest.S.notices.some(message => message.includes("closed")));
    assert.ok(guest.persist.isDirty());
  }
  assert.equal(host.sync.hasSharedPlan(),false);
});
test("I numeric and string preset IDs are distinct from positions", () => {
  const state = {};
  setCabinetPresets([{id:1},{id:"1"},{id:2},{id:0}],state);
  assert.deepEqual(deleteCabinetPreset(1,state).map(p=>p.id),["1",2,0]);
  assert.deepEqual(deleteCabinetPreset("1",state).map(p=>p.id),[2,0]);
  assert.deepEqual(deleteCabinetPreset(0,state).map(p=>p.id),[2]);
});
test("J invalid options and nested floors leave the live home and history untouched", async t => {
  const {apps:{host}} = await homes(t);
  const before = host.ui.serialize();
  const cursor = host.history.currentHistoryId();
  for (const designOptions of [{},[{id:"a",floors:[{scene:{nodes:[],walls:[{a:0,b:1}]}}]}],
    [{id:"a",floors:[{scene:{nodes:[],walls:[],items:[{cab:{cols:[null]}}]}}]}]]) {
    const file = other(host);
    file.workspace.designOptions = designOptions;
    await assert.rejects(async () => host.open(file));
    assert.equal(host.ui.serialize(),before);
    assert.equal(host.history.currentHistoryId(),cursor);
    assert.equal(host.persist.isDirty(),false);
  }
});
test("J a malformed item override fails before applying the workspace or pushing history", async t => {
  const {apps:{host}} = await homes(t);
  const original = host.S.workspace;
  const cursor = host.history.currentHistoryId();
  const file = other(host);
  file.spatial.instances[0].parameterOverrides = [1];
  file.parametric.definitions = {broken:null};
  await assert.rejects(async () => host.open(file));
  assert.equal(host.S.workspace,original);
  assert.equal(host.history.currentHistoryId(),cursor);
  assert.equal(host.S.items[0].x,0);
  assert.equal(host.persist.isDirty(),false);
});
test("A a dirty document is protected when Undo crosses a personal open", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  await host.open(other(host));
  host.persist.markSaved();
  host.S.showDims = !host.S.showDims;
  host.persist.markDirty();
  assert.ok(host.history.undo());
  assert.equal(world.copies()[0].workspace.documentKey,"other");
});
test("P replacing a modal runs its close handlers once, including a stale close call", () => {
  const overlays = new Set();
  const document = Object.assign(new EventTarget(), {
    createElement: () => Object.assign(new EventTarget(), {style:{},setAttribute(){},appendChild(){}}),
    querySelectorAll: () => [...overlays],
    body: {
      appendChild(node) { node.parentNode = this; overlays.add(node); },
      removeChild(node) { node.parentNode = null; overlays.delete(node); }
    }
  });
  const ui = readFileSync("js/ui.js","utf8");
  let removed;
  class Observer {
    constructor(fn) { removed = fn; }
    observe() {}
    disconnect() {}
  }
  const openModal = Function("document","t","MutationObserver",
    sourceFunctionText(ui,"closePlannerOverlays")+"\nreturn "+sourceFunctionText(ui,"openModal"))(document,key=>key,Observer);
  const first = openModal("First");
  let calls = 0;
  first.onClose(()=>calls++);
  const next = openModal("Next");
  assert.equal(calls,1);
  first.close();
  assert.equal(calls,1);
  next.onClose(()=>calls++);
  document.body.removeChild(next.overlay);
  removed();
  next.close();
  assert.equal(calls,2);
});
test("R cross-document Undo and Redo restore display and MEP settings", async t => {
  const {apps:{host}} = await homes(t);
  const file = other(host);
  const settings = () => {
    const {showCeiling,showDims,invisibleRoof,interiorDims,mep,hour,northAngle,planRot,viewAxis,wallColor,site} = JSON.parse(host.ui.serialize());
    return {showCeiling,showDims,invisibleRoof,interiorDims,mep,hour,northAngle,planRot,viewAxis,wallColor,site};
  };
  const before = settings();
  for (const key of ["showCeiling","showDims","invisibleRoof","interiorDims"]) file[key] = !file[key];
  file.mep.snapAngle = !file.mep.snapAngle;
  file.mep.show = !file.mep.show;
  file.mep.wallRoute = !file.mep.wallRoute;
  file.mep.show3D = !file.mep.show3D;
  file.mep.animate = !file.mep.animate;
  file.mep.xray.walls = !file.mep.xray.walls;
  file.mep.layer = "floor";
  file.mep.layerVis.ceiling = false;
  Object.assign(file,{hour:18,northAngle:45,planRot:1,viewAxis:"front",wallColor:12345});
  file.site.name = "Other site";
  await host.open(file);
  const after = settings();
  assert.ok(host.history.undo());
  assert.deepEqual(settings(),before);
  assert.ok(host.history.redo());
  assert.deepEqual(settings(),after);
});

test("18.5 import preserves curved walls and protections in legacy and spatial homes", async t => {
  const {apps:{host}} = await homes(t);
  const {wallGeom} = await host.load("geometry");
  const nodes = [{x:0,z:0,vid:"v10",locked:true},{x:150,z:0,pinned:true,fixed:true}];
  for (const curve of [{bulge:0.2},{curve:{bulge:0.2}},{geometry:{type:"arc",bulge:0.2}}]) {
    const wall = {id:12,a:0,b:1,thickness:10,height:270,locked:true,lock:true,ulayer:"trace",...curve};
    const file = {nodes,walls:[wall],items:[],openings:[],idc:100};
    assert.ok(await host.open(file));
    for (let i=0;i<2;i++) {
      assert.ok(Math.abs(wallGeom(host.S.walls[0]).L-153.968)<0.01);
      assert.equal(host.S.walls[0].locked,true);
      assert.equal(host.S.walls[0].lock,true);
      assert.equal(host.S.walls[0].ulayer,"trace");
      assert.equal(host.S.nodes[0].locked,true);
      assert.equal(host.S.nodes[1].pinned,true);
      assert.equal(host.S.nodes[1].fixed,true);
      assert.ok(await host.open(host.ui.serialize()));
    }
  }
});

test("18.6 import reserves explicit and allocated ids before the next edit", async t => {
  const {apps:{host}} = await homes(t);
  const {uid} = await host.load("state");
  const file = {nodes:[{x:0,z:0},{x:150,z:0}],walls:[{a:0,b:1}],idc:100};
  assert.ok(await host.open(file));
  assert.equal(host.S.walls[0].id,100);
  assert.ok(uid()>100);
  file.walls.push({id:110,a:1,b:0});
  assert.ok(await host.open(file));
  assert.ok(host.S.walls[0].id>110);
  assert.ok(uid()>host.S.walls[0].id);
  file.walls[0].id = 110;
  // An older loader could write one number twice: the home still opens, and
  // whatever names the wall keeps meaning the first one.
  file.openings = [{id:7,type:"door",wall:110,s:75,width:80}];
  file.items = [{id:9,type:"table",x:50,z:50,w:80,d:80,h:75,functionalZone:"dining"},
    {id:12,type:"pendant",x:50,z:50,w:30,d:30,h:30,supportId:9}];
  assert.ok(await host.open(file));
  assert.equal(host.S.walls[0].id,110);
  assert.ok(host.S.walls[1].id>110);
  assert.equal(host.S.openings[0].wall,110);
  assert.ok(uid()>host.S.walls[1].id);
  assert.equal(host.S.items[0].functionalZone,"dining");
  assert.equal(host.S.items[1].supportId,9);
});

test("18.9 a refused inspector length leaves the chair move as the next Undo", async t => {
  const {apps:{host}} = await homes(t);
  const {S,history,persist} = host;
  const {planWallEdit,commitWallEdit} = await host.load("wall_solve_plan");
  S.nodes = [{x:0,z:0},{x:150,z:0}];
  S.walls = [{id:2,a:0,b:1,thickness:10,height:270}];
  S.openings = [{id:3,wall:2,type:"door",s:75,width:80}];
  history.resetSharedDocumentHistory();
  move(host,20);
  persist.markSaved();
  const field = new EventTarget();
  field.value = "50";
  const source = readFileSync("js/ui.js","utf8");
  const bind = sourceFunctionText(source,"bindLength");
  const inspector = sourceFunctionText(source,"bindInspectorEdit");
  const {guardWallEdit} = await host.load("wall_protection");
  const bindLength = Function("document","canEditPlan","parseFieldLength","commitPending","cancelPending",
    "fin","S","render2D","guardedWallTool",inspector+"\nreturn "+bind)({getElementById:()=>field},()=>true,Number,
    history.commitPending,history.cancelPending,Number.isFinite,S,()=>{},edit=>guardWallEdit(S,edit));
  bindLength("w_len",length => {
    const plan = planWallEdit(S,{input:{id:2,end:"b",length}});
    if (commitWallEdit(plan)) return length;
  },null,"change",true);
  history.beginHistory();
  field.dispatchEvent(new Event("change"));
  assert.equal(persist.isDirty(),false);
  assert.ok(history.undo());
  assert.equal(S.items[0].x,0);
});

test("18.8 a kept gesture stays settled after Undo, Redo and reopening", withOwnerHome, async t => {
  const {apps:{host}} = await homes(t);
  const {S,history} = host;
  const {solveWallCons} = await host.load("wall_constraints");
  const {settleWallGesture} = await host.load("wall_edit_proposal");
  const file = ownerHome("BE_real");
  assert.ok(await host.open(file));
  const original = structuredClone(S.spatial);
  history.pushHistory("Move");
  S.nodes[10].z += 10;
  S.nodes[23].z += 10;
  const local = settleWallGesture(S,original);
  const {planWallEdit, commitWallEdit} = await host.load("wall_solve_plan");
  const edit = {move:[10,23].map(node=>({node,x:S.nodes[node].x,z:S.nodes[node].z+10}))};
  assert.equal(local.ok,false);
  assert.ok(commitWallEdit(planWallEdit(S,edit,{releases:local.broken})));
  const saved = host.ui.serialize();
  const check = expected => {
    assert.equal(solveWallCons().moved,0);
    assert.deepEqual(S.nodes,expected);
  };
  assert.ok(history.undo());
  check(original.nodes);
  assert.ok(history.redo());
  check(JSON.parse(saved).spatial.nodes);
  assert.ok(await host.open(saved));
  check(JSON.parse(saved).spatial.nodes);
});

test("a recovery copy says what it holds, over all floors", async () => {
  const { homeSummary } = await import("../js/recovery.js");
  const scene = (walls, openings) => ({ spatial: { walls: Array(walls).fill({}), openings: Array(openings).fill({}), instances: [{}] } });
  const home = { ...scene(4, 1), workspace: { name: "Flat", activeFloor: "a", floors: [{ id: "a", scene: scene(9, 9) }, { id: "b", scene: scene(2, 0) }] } };
  assert.deepEqual(homeSummary(JSON.stringify(home)), { name: "Flat", walls: 6, openings: 1, items: 2 });
  assert.deepEqual(homeSummary("{}"), { name: "", walls: 0, openings: 0, items: 0 });
  assert.equal(homeSummary("damaged"), null);
});

test("a restart shows the saved plan beside an older unsaved copy of the same name", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  host.S.workspace.name = "Flat";
  move(host,15);
  await host.open(other(host));
  host.persist.markSaved();
  window.dispatchEvent(new Event("pagehide"));
  const raw = JSON.stringify({ workspace: { name: "Flat" }, spatial: { walls: [{},{}], openings: [{}] } });
  for (const [at, first] of [[Date.now() + 60000, "Open the saved plan"], [null, "rec_restore"]]) {
    const next = await host.load("persist","-saved" + !at);
    document.createElement = fakeElement;
    const dialog = fakeDialog();
    let opened = 0;
    next.initPersistence({...host.ui, openModal:()=>dialog, savedHome:async()=>({raw,at}), openSaved(shown){assert.equal(shown,raw);opened++}});
    await world.turn();
    assert.equal(dialog.rows().length,2);
    assert.match(dialog.texts.join(" "),/2 walls · 1 door or window/);
    const main = dialog.buttons.filter(b=>b.className==="btn-primary");
    assert.equal(main.length,1);
    assert.equal(main[0]===dialog.buttons.find(b=>b.textContent==="Open the saved plan"),first==="Open the saved plan");
    dialog.buttons.find(b=>b.textContent==="Open the saved plan").dispatchEvent(new Event("click"));
    assert.equal(opened,1);
  }
  assert.equal(world.copies().length,1,"opening the saved plan keeps the copy");
});

for (const [name, change, opens] of [
  ["comes back to it", null, true],
  ["keeps an edit made while it was being read", "edit", false],
  ["waits while the start page or a shared home comes first", "busy", false],
]) test("a reload after Save " + name, async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const {saveLocalProject} = await host.load("core/project_store");
  const raw = host.ui.serialize(), opened = [];
  await saveLocalProject(raw);
  const {savedHome} = await host.load("core/project_store");
  const reload = await host.load("persist","-reload-" + (change || "plain"));
  reload.initPersistence({...host.ui, savedHome, mayOpenSaved: () => change !== "busy", openLast: async home => { opened.push(home); }});
  if (change === "edit") reload.markDirty();
  await world.turn();
  assert.deepEqual(opened, opens ? [raw] : []);
});

test("M25. Import, Undo and reopening keep automatic holds distinct from deliberate locks", async t => {
  const {apps:{host}} = await homes(t);
  const {S,history} = host;
  const {planWallEdit,commitWallEdit} = await host.load("wall_solve_plan");
  const file = {nodes:[{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}],
    walls:[1,2,3,4].map(id=>({id,a:id-1,b:id%4,thickness:10,height:270,loc:"face",dimSide:1})),
    items:[],openings:[],roomMeta:{},wallCons:[],roomCons:[],idc:20};
  file.walls[1].lock = true;
  assert.ok(await host.open(file));
  const check = () => assert.deepEqual(S.walls.map(w=>w.lock),[undefined,true,undefined,undefined]);
  check();
  const before = structuredClone(S.nodes);
  history.pushHistory("Length");
  assert.ok(commitWallEdit(planWallEdit(S,{slide:{id:1,length:340,end:"b"}})));
  check();
  const saved = host.ui.serialize();
  assert.ok(history.undo());
  check();
  assert.deepEqual(S.nodes,before);
  assert.ok(await host.open(saved));
  check();
  assert.equal(S.walls[2].lockClearL,340);
});

test("M22. An explicit request during the first storage read takes precedence", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const reload = await host.load("persist","-ownership");
  const raw = host.ui.serialize();
  let finish, opened = false;
  reload.initPersistence({...host.ui, savedHome: () => new Promise(resolve => { finish = resolve; }),
    openLast: () => { opened = true; }});
  await world.turn();
  host.ui.prepareProjectImport({});
  finish({raw});
  await world.turn();
  assert.equal(opened, false);
});

test("C19. Automatic installation checks storage again before replacing the plan", async t => {
  const {apps:{host}} = await homes(t);
  const {saveLocalProject} = await host.load("core/project_store");
  const {openStored} = await host.load("ui/open_stored");
  const shown = JSON.stringify(other(host));
  await saveLocalProject(shown);
  move(host, 42);
  await saveLocalProject(host.ui.serialize());
  assert.equal(await openStored(shown, {wanted: () => true}), false);
  assert.equal(host.S.items[0].x, 42);
});

test("opening the stored home counts as saved only while it is the stored one and untouched", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const {saveLocalProject} = await host.load("core/project_store");
  const {openStored} = await host.load("ui/open_stored");
  const x = () => host.S.items[0].x;
  const shown = JSON.stringify(other(host)), at = JSON.parse(shown).spatial.instances[0].x;
  await saveLocalProject(shown);
  assert.equal(await openStored(shown), true);
  assert.equal(x(), at);
  assert.equal(host.persist.isDirty(), false);

  // an edit while storage is read again stays unsaved work
  await openStored(shown, {installed: () => queueMicrotask(() => move(host, 42))});
  assert.equal(x(), 42);
  assert.equal(host.persist.isDirty(), true);

  // another tab has saved since: the plan that was shown opens, and is not the saved one
  await saveLocalProject(host.ui.serialize());
  host.persist.markDirty();
  await openStored(shown);
  assert.equal(x(), at);
  assert.equal(host.persist.isDirty(), true);
});

test("work or a guest arriving while the last save is prepared stops the automatic opening", async t => {
  const world = await homes(t);
  const {host} = world.apps;
  const {openStored} = await host.load("ui/open_stored");
  const shown = JSON.stringify(other(host));
  move(host, 7);
  let wanted = true, installed = 0;
  const opening = openStored(shown, {wanted: () => wanted, installed: () => installed++});
  wanted = false;
  assert.equal(await opening, false);
  assert.equal(host.S.items[0].x, 7);
  assert.equal(installed, 0);
});

test("Import updates a mounted project title before the caller can show Loaded", async t => {
  const {apps:{host}} = await homes(t);
  const {registerShell, wireShell} = await host.load("pro_shell");
  const span = {};
  const button = {querySelector:()=>span,getAttribute:()=>null,setAttribute(){}};
  registerShell({projectName:()=>host.S.workspace.name});
  wireShell({isConnected:true,querySelectorAll:s=>s===".ps-project-btn"?[button]:[]}, "plan");
  const file = JSON.parse(host.ui.serialize());
  file.workspace.name = "Friendly East studio";
  assert.ok(await host.open(file));
  assert.equal(span.textContent,"Friendly East studio");
});

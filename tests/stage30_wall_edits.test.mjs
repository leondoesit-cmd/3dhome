import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const app = await editApp({realSelection:true});
const {S,ui,history,tools,load,drag,pointer,geometry} = app;
const persist = await load("persist");
const {ensureWallTypes} = await load("wall_types");
const {planIndex} = await load("spatial_index");
const key = (name,extra)=>Object.assign(new Event("keydown",{cancelable:true}),{key:name,...extra});
const escape = ()=>window.dispatchEvent(key("Escape"));
const turn = ()=>new Promise(resolve=>setImmediate(resolve));

function setup() {
  seed(S);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"wall",gsnap:false,snapStrength:1,
    workSet:"all",wallDrawDefaults:{thickness:10},wallCons:[],roomCons:[],acceptedAngles:{}});
  S.nodes.push({x:0,z:200},{x:600,z:200});
  S.walls.push({id:2,a:2,b:3,thickness:10,height:270});
  ensureWallTypes(S);
  planIndex.invalidate();
  history.resetSharedDocumentHistory();
}

test("30.1. Select and Door after a single midpoint click on a 600 cm wall",()=>{
  for (const tool of ["select","door"]) {
    setup();
    const before = ui.serialize();
    const revision = persist.getDirtyRevision();
    drag(300,0);
    assert.equal(ui.serialize(),before);
    assert.equal(persist.getDirtyRevision(),revision);
    assert.equal(history.canUndo(),true);
    S.sel = {kind:"wall",ref:S.walls[1]};
    tools.setTool(tool);
    assert.equal(S.tool,tool);
    assert.equal(S.sel?.ref,S.walls[1]);
    assert.deepEqual([S.walls.length,S.nodes.length,S.idc,S.drawing],[2,4,20,false]);
    drag(300,400);
    assert.equal(S.drawing,false);
  }
});

test("30.2. Ctrl+S between (300,200) and (300,400), then unload and reopen",async t=>{
  setup();
  const store = new Map();
  t.mock.method(localStorage,"getItem",k=>store.get(k) ?? null);
  t.mock.method(localStorage,"setItem",(k,v)=>store.set(k,v));
  t.mock.method(globalThis,"setInterval",()=>0);
  t.mock.method(globalThis,"BroadcastChannel",class { close() {} });
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  persist.initPersistence(ui);
  await turn();
  (await load("ui/keyboard")).wireKeyboardShortcuts();
  const save = async ()=>{
    document.dispatchEvent(key("s",{ctrlKey:true,code:"KeyS"}));
    await turn();
    assert.equal(persist.isDirty(),false);
    return (await load("core/project_store")).loadLocalProject();
  };
  drag(300,200);
  const saved = JSON.parse(await save());
  const revision = persist.getDirtyRevision();
  drag(300,400);
  escape();
  assert.equal(persist.getDirtyRevision(),revision+1);
  assert.equal(persist.isDirty(),true);
  assert.equal(saved.spatial.walls.length,2);
  window.dispatchEvent(new Event("beforeunload",{cancelable:true}));
  await turn();
  const copy = [...store].find(([k])=>k.startsWith("home3d_auto:"));
  assert.ok(copy);
  await ui.applyData(JSON.parse(copy[1]).json);
  assert.deepEqual([S.walls.length,S.nodes.length],[4,6]);
  assert.ok(S.walls.some(w=>S.nodes[w.a].z===200 && S.nodes[w.b].z===400));
});

test("30.2. A second arrow edit inside the same history step dirties a saved plan",t=>{
  setup();
  const item = {id:11,type:"chair",x:300,z:400,w:50,d:50,h:80};
  S.items.push(item);
  S.sel = {kind:"item",ref:item};
  t.mock.method(Date,"now",()=>1000);
  const nudge = ()=>window.dispatchEvent(key("ArrowRight"));
  nudge();
  persist.markSaved();
  const revision = persist.getDirtyRevision();
  nudge();
  assert.equal(item.x,304);
  assert.equal(persist.getDirtyRevision(),revision+1);
  assert.equal(persist.isDirty(),true);
  assert.ok(history.undo());
  assert.equal(S.items[0].x,300);
});

test("30.3. Studio keeps its spur and New sheet name beside the 800 ? 300 replacement",async ()=>{
  setup();
  S.nodes = [[400,0],[0,0],[0,300],[400,300],[800,0],[800,300],
    [1000,0],[1400,0],[1400,300],[1000,300],[1200,0],[1200,100]].map(([x,z])=>({x,z}));
  S.walls = [[1,0],[0,4],[4,5],[5,3],[3,2],[2,1],[0,3],
    [6,10],[7,8],[8,9],[9,6],[10,7],[10,11]].map(([a,b],i)=>({
    id:i+1,a,b,thickness:10,height:270,phase:i===6?"demolition":"existing"
  }));
  ensureWallTypes(S);
  const studio = "8,9,10,11,12,13,13";
  for (const room of geometry.detectRooms())
    S.roomMeta[room.key] = {name:room.cx>900?"Studio":room.cx<400?"West":"East"};
  assert.equal(S.roomMeta[studio].name,"Studio");
  drag(400,0,400,300);
  geometry.reconcileRoomMeta();
  await ui.applyData(ui.serialize());
  assert.equal(geometry.detectRooms().find(r=>r.cx>900).key,studio);
  const {sheetSnapshot} = await load("drawing_snapshot");
  for (const phase of ["existing","new"])
    assert.equal(sheetSnapshot({phase}).rooms.find(r=>r.cx>900).name,"Studio");
});

test("30.5. Break at 300, preset and reopening preserve the 150 cm half wall",async ()=>{
  setup();
  const {halfWallTop} = await load("wall_curves");
  const {fields,restore} = app.inspectorFields();
  try {
    (await load("ui/wall_inputs")).wireWalkTogglesAndWallInputs();
    S.sel = {kind:"wall",ref:S.walls[0]};
    for (const [id,value] of [["w_kind","half"],["w_h","150"]]) {
      const input = fields.get(id);
      input.value = value;
      input.dispatchEvent(new Event("change"));
    }
  } finally {
    restore();
  }
  await ui.applyData(ui.serialize());
  tools.setTool("wallbreak");
  await app.breakWall(300,0);
  await ui.applyData(ui.serialize());
  const halves = S.walls.filter(w=>w.kind==="half");
  assert.deepEqual(halves.map(w=>[w.height,w.fullHeight,halfWallTop(w)]),[[150,270,150],[150,270,150]]);
  tools.setTool("wall");
  (await load("wall_draw")).setWallDrawPreset("half");
  S.wallDrawDefaults.height = 150;
  drag(0,400,600,400);
  const drawn = S.walls.at(-1);
  assert.deepEqual([drawn.fullHeight,halfWallTop(drawn)],[270,150]);
  drawn.capHeight = 95;
  await ui.applyData(ui.serialize());
  assert.equal(halfWallTop(S.walls.at(-1)),95);
  const heights = {
    height:150, fullHeight:270, halfHeight:120, capHeight:95, railingHeight:105,
    railHeight:100, curbHeight:12, baseHeight:8, ponyHeight:90, splitHeight:80,
    lowerHeight:75, lowerWallTypeId:"generic", upperWallTypeId:"interior",
    lowerTypeId:"interior", upperTypeId:"exterior"
  };
  S.sel = {kind:"wall",ref:Object.assign(S.walls.at(-1),heights)};
  await (await load("ui/run_action")).runAction("copyWallStyle");
  tools.setTool("wall");
  drag(0,550,600,550);
  tools.setTool("wallbreak");
  drag(300,550);
  await ui.applyData(ui.serialize());
  for (const w of S.walls.slice(-2))
    for (const [field,value] of Object.entries(heights)) assert.equal(w[field],value,field);
});

test("30.6. Pinch from 100 to 200 pixels and a released lens survive draft cancellation",()=>{
  setup();
  drag(300,200);
  const finger = pointerId=>({pointerId,pointerType:"touch"});
  pointer("pointerdown",400,400,finger(1));
  pointer("pointerdown",500,400,finger(2));
  pointer("pointermove",600,400,finger(2));
  pointer("pointerup",600,400,finger(2));
  pointer("pointerup",400,400,finger(1));
  const view = ()=>[S.SC,S.OX,S.OY,S.planRot];
  assert.deepEqual(view(),[2,-400,-400,0]);
  escape();
  assert.deepEqual(view(),[2,-400,-400,0]);
  setup();
  drag(300,200,300,200,finger(1));
  escape();
  assert.deepEqual([S.touchDrag,S.touchContact,S.drawing],[false,null,false]);
});

test("30. Undo and Redo immediately after the first click never expose a split",()=>{
  setup();
  const state = ()=>[S.walls.length,S.nodes.length,S.idc,S.drawing];
  drag(300,200);
  window.dispatchEvent(key("z",{ctrlKey:true}));
  assert.deepEqual(state(),[2,4,20,false]);
  window.dispatchEvent(key("y",{ctrlKey:true}));
  assert.deepEqual(state(),[2,4,20,false]);
  assert.equal(history.canUndo(),false);
});

test("30. A typed 200 cm run from a midpoint and its split undo together",()=>{
  setup();
  drag(300,200);
  const made = app.rooms.wallPointPolar(200,90);
  assert.equal(made.clearL,200);
  assert.equal(S.nodes[made.b].z,405);
  assert.ok(history.undo());
  assert.deepEqual([S.walls.length,S.nodes.length,S.idc],[2,4,20]);
  assert.equal(history.canUndo(),false);
  assert.ok(history.redo());
  assert.deepEqual([S.walls.length,S.nodes.length],[4,6]);
});

test("30. A guest can slide a door from 300 to 400 while the host is choosing an endpoint",async t=>{
  setup();
  S.openings.push({id:10,wall:1,s:300,type:"door",width:90,height:205});
  const {slide,turn} = await sharePlan(t,app);
  const move = slide(10,400);
  const next = S.idc;
  drag(300,200);
  assert.deepEqual([S.walls.length,S.nodes.length,S.idc],[2,4,next]);
  move();
  await turn();
  escape();
  assert.equal(S.openings[0].s,400);
  assert.equal(S.walls.length,2);
});

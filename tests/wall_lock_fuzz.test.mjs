import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const seedNumber = Number(process.env.WALL_LOCK_SEED ?? 271828);
const operations = [
  "wall","cross","arc","offset","break","bite","join","rectangle","preset",
  "room drag","wall drag","corner drag","opening drag","erase","delete","rotate",
  "openwall","thickness","type","flipSwing","room delete","paint","reverse","door"
];

function random(seed) {
  let value = seed >>> 0;
  return limit=>{
    value = (Math.imul(value,1664525)+1013904223) >>> 0;
    return Math.floor(value/4294967296*limit);
  };
}

function sequence(seed) {
  const next = random(seed);
  const list = [...operations,...operations];
  for (let i=list.length-1;i>0;i--) {
    const j = next(i+1);
    [list[i],list[j]] = [list[j],list[i]];
  }
  return list.map((op,i)=>({op,reopen:i%2===0,locked:!!next(2),x:120+next(36)*10,delta:40+next(8)*10}));
}

async function fixture(app) {
  const {S,load} = app;
  seed(S);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"select",workSet:"all",action:null,
    gsnap:false,interiorDims:true,wallDrawDefaults:{thickness:10,offsetDist:120},snapStrength:1,
    slabOpenings:[],wallCons:[],roomCons:[],acceptedAngles:{},roomStamp:null,roomGhost:null,
    rectDraft:null,previewPt:null,wallPress:null,rectPress:null,joinPick:null,biteDraft:null});
  S.workspace.userLayers = [{id:"blue",locked:true}];
  S.workspace.floors = [];
  delete S.workspace.designOptions;
  delete S.workspace.designOption;
  S.nodes.push({x:600,z:400},{x:0,z:400},{x:0,z:600},{x:600,z:600},
    {x:0,z:740},{x:600,z:740},{x:800,z:0});
  const wall = (id,a,b,extra={})=>({id,a,b,thickness:10,height:270,...extra});
  S.walls = [wall(1,0,1,{ulayer:"blue",tex:"data:image/png;base64,AAAA"}),
    wall(2,1,2),wall(3,2,3),wall(4,3,0),wall(5,4,5),wall(6,6,7,{phase:"demolition"}),
    wall(7,1,8,{locked:true})];
  S.openings = [{id:10,wall:1,s:300,width:90,height:205,type:"door"},
    {id:11,wall:3,s:200,width:85,height:205,type:"door",locked:true}];
  S.roomMeta["1,2,3,4"] = {name:"Hall",cx:300,cz:200};
  app.types.ensureWallTypes(S);
  app.floors.ensureFloors();
  S.workspace.floors.push({id:"upper",name:"Upper",elevation:300,scene:{nodes:[],walls:[],items:[],openings:[]}});
  const stairs = await load("stair_floors");
  const flight = stairs.designNewStairs({id:12,type:"stairs",x:140,z:160,w:90,d:230,h:260,rot:0});
  const cab = await load("cabinet");
  S.items.push(flight,{id:13,type:"wardrobe",x:500,z:300,w:120,d:60,h:210,rot:0,
    cab:cab.makeSpec(cab.defaultPreset("wardrobe"),120,210,60)});
  assert.ok(stairs.cutStairVoidAbove(flight));
  (await load("design_options")).createOption("Alternative");
  S.idc = 100;
  return app.ui.serialize();
}

function graphChecks(app) {
  const {S,geometry,types} = app;
  for (const [i,w] of S.walls.entries()) {
    const a = S.nodes[w.a], b = S.nodes[w.b];
    assert.ok(a && b && Math.hypot(a.x-b.x,a.z-b.z)>1e-6,"zero-length wall "+w.id);
    if (geometry.wallGeom(w).kind !== "line") continue;
    for (const other of S.walls.slice(0,i)) {
      if (geometry.wallGeom(other).kind !== "line" || types.wallPhase(w)==="demolition" || types.wallPhase(other)==="demolition") continue;
      const c = S.nodes[other.a], d = S.nodes[other.b];
      const same = (p,q)=>Math.hypot(p.x-q.x,p.z-q.z)<1e-6;
      assert.ok(!(same(a,c)&&same(b,d) || same(a,d)&&same(b,c)),"overlap "+w.id+" and "+other.id);
    }
  }
}

function stateOf(app) {
  const {S,history,ui} = app;
  const tree = history.captureHistorySession().history;
  return JSON.stringify({document:ui.serialize(),tree,sel:S.sel,drawing:S.drawing,drawFrom:S.drawFrom,
    drawWalls:S.drawWalls,arcDraft:S.arcDraft,offsetDraft:S.offsetDraft,joinPick:S.joinPick,
    biteDraft:S.biteDraft,rectDraft:S.rectDraft,roomStamp:S.roomStamp,roomPrepared:S.roomPrepared,
    roomGhost:S.roomGhost,previewPt:S.previewPt,wallHoverHalf:S.wallHoverHalf,wallEditEnd:S.wallEditEnd,
    wallOpenFocus:S.wallOpenFocus,warnSel:S.warnSel},(_,v)=>v instanceof Map ? [...v] : v);
}

function undoDocument(app) {
  const data = JSON.parse(app.ui.serialize());
  // The spatial revision is a cache stamp incremented by installing a scene.
  delete data.spatial.revision;
  return data;
}

function prepare(app,scenario) {
  const {S,drag,pointer} = app;
  const {op,locked} = scenario;
  const z = locked ? 0 : 600;
  const target = S.walls.find(w=>w.id===(locked?1:5));
  if (["delete","openwall","thickness","type"].includes(op)) S.sel = {kind:"wall",ref:target};
  if (["rotate","room delete"].includes(op)) S.sel = {kind:"room",ref:"1,2,3,4"};
  if (op === "flipSwing") S.sel = {kind:"opening",ref:S.openings[0]};
  if (op === "arc") {
    S.tool = "arcwall";
    drag(100,z);
    drag(240,z+100);
  }
  if (op === "offset") {
    S.tool = "walloffset";
    drag(120,600);
  }
  if (op === "join") {
    S.tool = "walljoin";
    drag(500,0);
  }
  if (op === "preset") {
    app.rooms.armRoomStamp("bedroom",{w:350,d:270});
    pointer("pointermove",locked?300:900,locked?-140:430);
  }
  if (op === "paint") S.wallDrawDefaults.typeId = "interior";
}

async function step(app,scenario) {
  const {S,drag,runAction} = app;
  const {op,locked,x,delta} = scenario;
  const z = locked ? 0 : 600;
  const click = (x,z)=>drag(x,z);
  const tool = name=>{ S.tool = name; };
  switch (op) {
    case "wall": tool("wall"); drag(x,600,x,locked?0:740); break;
    case "cross": tool("wall"); drag(x,600,x,locked?-100:500); break;
    case "arc": click(420,z); break;
    case "offset": click(120,locked?400:800); break;
    case "break": tool("wallbreak"); await app.breakWall(x,z); break;
    case "bite": tool("wallbite"); drag(100,z,100+delta,z); break;
    case "join": click(680,0); break;
    case "rectangle": tool("rect"); drag(0,locked?0:600,600,locked?-200:740); break;
    case "preset":
      click(locked?300:900,locked?-140:430);
      break;
    case "room drag": drag(300,200,300,200+delta); break;
    case "wall drag": drag(440,z,440,z+delta); break;
    case "corner drag": drag(0,z,delta,z+delta); break;
    case "opening drag": drag(300,0,300+delta,0); break;
    case "erase": tool("erase"); drag(120,600,300,0); break;
    case "delete": await runAction("deleteSel"); break;
    case "rotate": await runAction("roomRotR"); break;
    case "openwall": await runAction("openwall"); break;
    case "thickness": case "type": {
      const input = app.fields.get(op==="type"?"w_type":"w_th");
      input.value = op==="type" ? "exterior" : "15";
      input.dispatchEvent(new Event("change"));
      break;
    }
    case "flipSwing": await runAction(op); break;
    case "room delete": await runAction("deleteSel"); break;
    case "paint": tool("wallpaint"); click(120,z); break;
    case "reverse": tool("wallreverse"); click(120,z); break;
    case "door": tool("door"); click(120,z); break;
  }
}

async function run(app,initial,scenario) {
  const {S,history,ui,drag,protection} = app;
  if (scenario.reopen) await ui.applyData(initial);
  else await fixture(app);
  app.index.invalidate();
  Object.assign(S,{tool:"select",sel:null,action:null,roomStamp:null,roomGhost:null,
    roomPrepared:null,previewPt:null,wallDrawDefaults:{thickness:10,offsetDist:120},notices:[]});
  drag(0,0,0,0,{shiftKey:true});
  drag(600,0,600,0,{shiftKey:true});
  assert.deepEqual(S.sel.refs,[0,1]);
  prepare(app,scenario);
  history.resetSharedDocumentHistory();
  if (scenario.op === "thickness") history.beginHistory();
  const locked = protection.captureWallLocks(S);
  const before = undoDocument(app);
  const saved = stateOf(app);
  await step(app,scenario);
  assert.ok(protection.wallLocksIntact(locked,S),"protected wall or opening changed");
  graphChecks(app);
  const changed = JSON.stringify(undoDocument(app)) !== JSON.stringify(before);
  if (changed) {
    assert.ok(history.undo(),"no Undo");
    assert.deepEqual(undoDocument(app),before,"Undo did not restore the document");
    return "accepted";
  }
  assert.ok(S.notices.length,"refusal without explanation");
  assert.equal(stateOf(app),saved,"refusal changed the document, history, selection or drafts");
  return "refused";
}

test("seeded planner gestures preserve locks, history and saved floors",async t=>{
  const app = await editApp({realSelection:true});
  t.after(()=>app.close());
  app.types = await app.load("wall_types");
  app.floors = await app.load("floors");
  app.protection = await app.load("wall_protection");
  app.index = (await app.load("spatial_index")).planIndex;
  app.runAction = (await app.load("ui/run_action")).runAction;
  const {fields,restore} = app.inspectorFields();
  app.fields = fields;
  t.after(restore);
  (await app.load("ui/wall_inputs")).wireWalkTogglesAndWallInputs();
  await partialReplacements(app);
  const initial = await fixture(app);
  const counts = {accepted:0,refused:0};
  for (const scenario of sequence(seedNumber)) {
    try {
      counts[await run(app,initial,scenario)]++;
    } catch (error) {
      // Each gesture begins on the same saved fixture. Its single record is
      // the shortest replay, independent of the preceding random choices.
      throw new Error("seed "+seedNumber+" shortest sequence "+JSON.stringify([scenario])+
        "\n"+error.message.slice(0,300),{cause:error});
    }
  }
  t.diagnostic("seed "+seedNumber+" "+JSON.stringify(counts));
  assert.ok(counts.accepted && counts.refused);
  await interruptions(t,app);
});

async function interruptions(t,app) {
  const {S,pointer,history,ui,protection} = app;
  const next = random(seedNumber ^ 0x5eed);
  seed(S);
  Object.assign(S,{tool:"select",action:null,workSet:"all",gsnap:false,SC:1,OX:0,OY:0,planRot:0});
  S.workspace.floors = [];
  delete S.workspace.designOption;
  delete S.workspace.designOptions;
  S.workspace.userLayers = [{id:"blue",locked:true}];
  S.walls[0].ulayer = "blue";
  S.nodes.push({x:0,z:200},{x:600,z:200},{x:0,z:400},{x:600,z:400});
  S.walls.push({id:2,a:2,b:3,height:270,thickness:10},{id:3,a:4,b:5,height:270,thickness:10});
  S.openings = [{id:10,type:"door",wall:3,s:300,width:90,height:205}];
  app.types.ensureWallTypes(S);
  app.index.invalidate();
  const {sync,slide,turn} = await sharePlan(t,app);
  const exits = ["save","blur","second pointer","remote edit"];
  const counts = {};
  const store = new Map();
  t.mock.method(localStorage,"setItem",(key,value)=>store.set(key,value));
  t.mock.method(localStorage,"getItem",key=>store.get(key) ?? null);
  const {loadLocalProject} = await app.load("core/project_store");
  for (let i=0;i<32;i++) {
    const exit = exits[next(exits.length)];
    const tool = ["select","wallbreak","erase","wall"][next(4)];
    const moment = next(5);
    const x = 150+next(25)*10;
    const touch = exit==="second pointer" ? {pointerType:"touch"} : {};
    const remote = exit==="remote edit";
    const station = S.openings[0].s===300 ? 400 : 300;
    const send = remote && slide(10,station);
    const rev = sync.currentPlanRev();
    const before = undoDocument(app);
    const locks = protection.captureWallLocks(S);
    S.tool = tool;
    const replay = JSON.stringify({seedNumber,i,exit,tool,moment,x});
    pointer("pointerdown",x,200,touch);
    for (let k=0;k<moment;k++) pointer("pointermove",x,200-40*(k+1),touch);
    if (remote) {
      send();
      await turn();
      // Break only asks for a size, so it holds nothing the other person must wait for.
      if (tool!=="wallbreak") assert.equal(sync.currentPlanRev(),rev,replay);
      // Finish the gesture on a protected boundary, or explicitly cancel.
      if (tool==="wall" || tool==="erase") {
        pointer("pointermove",x,0);
        pointer("pointerup",x,0);
      } else pointer("pointercancel",x,0);
      for (let retry=0;retry<20 && sync.currentPlanRev()===rev;retry++)
        await new Promise(resolve=>setTimeout(resolve,5));
      assert.equal(sync.currentPlanRev(),rev+1,replay);
      assert.equal(S.openings[0].s,station,replay);
      before.spatial.openings[0].s = station;
      before.workspace.floors.find(f=>f.id===before.workspace.activeFloor).scene.spatial.openings[0].s = station;
    } else {
      if (exit==="save") {
        // Save waits for the press to end. Cancel the trial explicitly so
        // this interruption still checks exact rollback and the saved copy.
        const held = app.interaction.interactionLocals.wallGesture;
        let done = false;
        const saving = app.runAction("save").then(() => { done = true; });
        await turn();
        if (held) {
          assert.equal(done, false, replay);
          assert.equal(app.interaction.interactionLocals.wallGesture, held, replay);
        }
        pointer("pointercancel",x,0,touch);
        await saving;
        const saved = JSON.parse(await loadLocalProject());
        assert.equal(saved.spatial.walls.length,3,replay);
        assert.deepEqual(saved.spatial.nodes, before.spatial.nodes, replay);
        assert.deepEqual(saved.spatial.walls, before.spatial.walls, replay);
      } else if (exit==="blur") window.dispatchEvent(new Event("blur"));
      else {
        pointer("pointerdown",500,100,{...touch,pointerId:2});
        assert.equal(S.navigation,"pinch",replay);
        pointer("pointercancel",500,100,{...touch,pointerId:2});
      }
      pointer("pointerup",x,0,touch);
    }
    assert.equal(app.interaction.interactionLocals.wallGesture,null,replay);
    assert.ok(protection.wallLocksIntact(locks,S),replay);
    assert.deepEqual(undoDocument(app),before,replay);
    assert.equal(history.canUndo(),false,replay);
    graphChecks(app);
    counts[exit] = (counts[exit] || 0)+1;
  }
  t.diagnostic("interruptions "+JSON.stringify(counts));
}

async function partialReplacements(app) {
  const {S,drag,geometry,history,load,ui} = app;
  const {ensureWallTypes} = await load("wall_types");
  const {planIndex} = await load("spatial_index");
  const next = random(seedNumber);
  for (let i=0;i<12;i++) {
    seed(S);
    Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"rect",workSet:"all",action:null,
      gsnap:false,interiorDims:true,wallDrawDefaults:{thickness:10,phase:"new"},snapStrength:1,
      slabOpenings:[],wallCons:[],roomCons:[],rectDraft:null,wallPress:null,rectPress:null});
    S.workspace.floors = [];
    S.workspace.role = "owner";
    S.nodes = [[400,0],[0,0],[0,300],[400,300],[800,0],[800,300]].map(([x,z])=>({x,z}));
    S.walls = [[1,0],[0,4],[4,5],[5,3],[3,2],[2,1],[0,3]].map(([a,b],j)=>({
      id:j+1,a,b,thickness:10,height:270,phase:j===6?"demolition":"existing"
    }));
    if (next(2)) [S.walls[6].a,S.walls[6].b] = [3,0];
    ensureWallTypes(S);
    planIndex.invalidate();
    history.resetSharedDocumentHistory();
    const height = 80+next(14)*10;
    const width = 100+next(18)*10;
    const top = next(2) ? 0 : 300;
    const replay = JSON.stringify({seedNumber,i,width,height,top});
    drag(400,top,400+width,top===0?height:300-height);
    if (i%2) await ui.applyData(ui.serialize());
    const rooms = geometry.detectRooms();
    assert.equal(rooms.length,3,replay);
    assert.equal(rooms.reduce((sum,r)=>sum+r.area,0),240000,replay);
    for (const room of rooms) {
      const ids = room.key.split(",");
      assert.equal(ids.length,new Set(ids).size,replay);
    }
    S.workspace.role = "viewer";
    S.tool = "select";
    S.notices = [];
    drag(0,150);
    assert.equal(S.sel?.ref.id,6,replay);
    assert.deepEqual(S.notices,[],replay);
    S.workspace.role = "owner";
    S.sel = null;
    S.tool = "wall";
    S.openings = [{id:90,type:"door",wall:1,s:200,width:90,height:205}];
    history.resetSharedDocumentHistory();
    const before = ui.serialize();
    drag(200,300);
    if (next(2)) drag(200,0);
    else window.dispatchEvent(Object.assign(new Event("keydown"),{key:"Escape",code:"Escape"}));
    assert.equal(S.drawing,false,replay);
    assert.equal(ui.serialize(),before,replay);
    assert.equal(history.canUndo(),false,replay);
  }
}

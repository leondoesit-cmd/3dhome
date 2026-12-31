import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const app = await editApp({realSelection:true});
const {S,drag,history,ui,load} = app;
const {runAction} = await load("ui/run_action");
const {ensureWallTypes} = await load("wall_types");
const {planIndex} = await load("spatial_index");
const floors = await load("floors");
const events = [];
for (const name of ["planner-draw-start","planner-selection","wall-split","planner-room-created"])
  window.addEventListener(name,()=>events.push(name));

function setup(locked=true) {
  seed(S);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"select",workSet:"all",action:null,
    gsnap:false,interiorDims:true,wallDrawDefaults:{thickness:10},snapStrength:1,
    rectDraft:null,previewPt:null,wallPress:null,rectPress:null,roomStamp:null,roomGhost:null,
    slabOpenings:[],wallCons:[],roomCons:[],acceptedAngles:{},wallHoverHalf:null});
  S.workspace.userLayers = [{id:"blue",locked:true}];
  S.workspace.floors = [];
  delete S.workspace.designOption;
  delete S.workspace.designOptions;
  if (locked) S.walls[0].ulayer = "blue";
  ensureWallTypes(S);
  planIndex.invalidate();
  events.length = 0;
}

// a curved wall has no typed Break, so the press itself cuts it
function curveFirstWall() {
  S.walls[0].geometry = {type:"arc",bulge:0.2};
  ensureWallTypes(S);
  planIndex.invalidate();
}
function pressCurve() {
  const g = app.geometry.wallGeom(S.walls[0]), p = app.geometry.wallPointAt(S.walls[0], g.L / 3);
  press(p.x,p.z);
}

function parallel() {
  S.nodes.push({x:0,z:200},{x:600,z:200});
  S.walls.push({id:2,a:2,b:3,thickness:10,height:270});
  ensureWallTypes(S);
}

function door() {
  S.openings.push({id:10,wall:1,type:"door",s:300,width:90,height:205});
}

function checkpoint() {
  const {history:tree,model} = history.captureHistorySession();
  return JSON.stringify({model,tree},(_,v)=>v instanceof Map ? [...v] : v);
}

for (const textured of [false,true]) {
  test("1. unrelated drag after reopening, textured="+textured,async ()=>{
    setup();
    parallel();
    if (textured) S.walls[0].tex = "data:image/png;base64,AAAA";
    await ui.applyData(ui.serialize());
    history.resetSharedDocumentHistory();
    drag(300,200,300,260);
    assert.equal(S.nodes[S.walls[1].a].z,260);
    assert.ok(history.canUndo());
  });
}

test("2. refused room deletion preserves the upper stairwell and inspector",async ()=>{
  setup();
  S.nodes.push({x:600,z:600},{x:0,z:600});
  for (let i=1;i<4;i++) S.walls.push({id:i+1,a:i,b:(i+1)%4,thickness:10,height:270});
  ensureWallTypes(S);
  floors.ensureFloors();
  S.workspace.floors.push({id:"upper",name:"Upper",elevation:300,scene:{nodes:[],walls:[],items:[],openings:[]}});
  const stairs = await load("stair_floors");
  const flight = stairs.designNewStairs({id:11,type:"stairs",x:300,z:300,w:100,d:250,h:260,rot:0});
  S.items.push(flight);
  assert.ok(stairs.cutStairVoidAbove(flight));
  S.sel = {kind:"room",ref:app.geometry.detectRooms()[0].key};
  Object.assign(S,{wallEditEnd:"b",wallHoverHalf:"a",wallOpenFocus:10,warnSel:"test"});
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  await runAction("deleteSel");
  assert.equal(S.workspace.floors[1].scene.slabOpenings.length,1);
  assert.equal(checkpoint(),before);
  assert.deepEqual([S.wallEditEnd,S.wallHoverHalf,S.wallOpenFocus,S.warnSel],["b","a",10,"test"]);
  assert.deepEqual(events,[]);
  assert.equal(S.notices.length,1);
});

test("3. shift-selected corners survive refused erasing, breaking and preview",()=>{
  setup();
  door();
  drag(0,0,0,0,{shiftKey:true});
  drag(600,0,600,0,{shiftKey:true});
  assert.deepEqual(S.sel.refs,[0,1]);
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  S.tool = "erase";
  drag(300,0);
  assert.equal(S.openings.length,1);
  S.tool = "wallbreak";
  drag(150,0);
  assert.equal(checkpoint(),before);
  app.rooms.armRoomStamp("bedroom",{w:350,d:300});
  app.pointer("pointermove",400,450);
  assert.ok(S.roomGhost);
  assert.equal(S.idc,20);
});

test("4. a new rectangle has four standing sides over a demolition wall",()=>{
  setup(false);
  S.walls[0].phase = "demolish";
  S.wallDrawDefaults.phase = "new";
  S.tool = "rect";
  history.resetSharedDocumentHistory();
  drag(0,0,600,200);
  assert.equal(S.walls.filter(w=>w.phase==="new").length,4);
  assert.equal(S.walls.length,5);
});

for (const change of [{kind:"half"},{height:220},{wallTypeId:"interior"},{phase:"existing"}]) {
  test("reuse a standing span with different construction "+JSON.stringify(change),()=>{
    setup(false);
    Object.assign(S.walls[0],change);
    history.resetSharedDocumentHistory();
    S.tool = "wall";
    drag(0,0,600,0);
    assert.deepEqual(S.walls.map(w=>w.id),[1]);
  });
}

test("5. a refused connecting drag restores the first landing and history",()=>{
  setup();
  parallel();
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(300,200,300,0);
  assert.equal(S.walls.length,2);
  assert.equal(checkpoint(),before);
  assert.equal(S.drawing,false);
  assert.deepEqual(events,[]);
  assert.equal(S.notices.length,1);
});

test("5. a refused first point emits no start event",()=>{
  setup();
  S.tool = "wall";
  drag(300,0);
  assert.equal(S.drawing,false);
  assert.deepEqual(events,[]);
});

test("5. a landing inside a door rolls back the unlocked starting split",()=>{
  setup();
  parallel();
  door();
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(300,200,300,0);
  assert.equal(checkpoint(),before);
  assert.equal(S.drawing,false);
  assert.equal(S.notices.length,1);
  assert.deepEqual(events,[]);
});

test("5. a stroke across an unlocked wall then a protected wall rolls back together",()=>{
  setup();
  parallel();
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(120,200,120,0);
  assert.equal(checkpoint(),before);
  assert.equal(S.notices.length,1);
});

test("6. the real angle snap and healing path does not duplicate the host",()=>{
  setup(false);
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  drag(100,0,300,0);
  assert.equal(S.walls.length,3);
  assert.ok(history.undo());
  assert.equal(S.walls.length,1);
});

test("6. repeating a complete span leaves no new wall or Undo entry",()=>{
  setup(false);
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(0,0,600,0);
  assert.equal(S.walls.length,1);
  assert.equal(checkpoint(),before);
});

test("7. inspector openwall and flipSwing preserve the protected wall and door",async ()=>{
  setup();
  door();
  await ui.applyData(ui.serialize());
  S.sel = {kind:"opening",ref:S.openings[0]};
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  await runAction("flipSwing");
  assert.equal(checkpoint(),before);
});

test("7. openwall cannot remove the locked host",async ()=>{
  setup();
  door();
  await ui.applyData(ui.serialize());
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  S.sel = {kind:"wall",ref:S.walls[0]};
  await runAction("openwall");
  assert.equal(S.openings.length,1);
  assert.equal(checkpoint(),before);
});

for (const act of ["makeSeamless","frameReset","customAutoOpen","closeAutoOpen","clearWallTex","straightenWall","lockWallDim"]) {
  test("protected action "+act,async ()=>{
    setup();
    door();
    Object.assign(S.openings[0],{overlapL:160,overlapCenter:300,frHead:7});
    S.roomMeta["1"] = {autoOpenings:[10]};
    Object.assign(S.walls[0],{tex:"data:image/png;base64,AAAA",geometry:{type:"arc",bulge:0.2}});
    S.sel = act.includes("AutoOpen") ? {kind:"room",ref:"1"} :
      ["clearWallTex","straightenWall","lockWallDim"].includes(act) ? {kind:"wall",ref:S.walls[0]} :
      {kind:"opening",ref:S.openings[0]};
    history.resetSharedDocumentHistory();
    const before = checkpoint();
    await runAction(act);
    assert.equal(checkpoint(),before);
    assert.equal(S.notices.length,1);
  });
}

test("a protected opening cannot move along an unlocked host",()=>{
  setup(false);
  door();
  S.openings[0].locked = true;
  S.sel = {kind:"wall",ref:S.walls[0]};
  S.tool = "select";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(300,0,400,0);
  assert.equal(checkpoint(),before);
});

test("a protected door on a locked host cannot be slid by the command executor",async ()=>{
  setup();
  door();
  const {openingSlideCommand} = await load("commands/opening_slide");
  const {executeCommand} = await load("commands/executor");
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  const result = executeCommand(openingSlideCommand,{openingId:10,s:400},app.wall.agentCommandEnvironment());
  assert.equal(result.ok,false);
  assert.equal(checkpoint(),before);
});

test("a protected wall rejects inspector edits before a history step",async ()=>{
  setup();
  const {fields,restore} = app.inspectorFields();
  try {
    const {wireWalkTogglesAndWallInputs} = await load("ui/wall_inputs");
    wireWalkTogglesAndWallInputs();
    S.sel = {kind:"wall",ref:S.walls[0]};
    history.resetSharedDocumentHistory();
    for (const [id,value] of [["w_h","300"],["w_phase","demolition"],["w_th","20"],["w_type","exterior"]]) {
      const before = checkpoint();
      const input = fields.get(id);
      input.value = value;
      input.dispatchEvent(new Event("change"));
      assert.equal(checkpoint(),before,id);
    }
  } finally {
    restore();
  }
});

// A new dispatcher entry must be classified explicitly. Structural edits
// use the gesture/command guard, or the corresponding guarded dialog save.
test("every registered planner action has a reviewed lock policy",async ()=>{
  const guarded = [
    "deleteSel addroom addcorr makeSeamless roomRotL roomRotR rcArea rcMinDim rcRect",
    "wallTypeEditor wallBatch wmFillet wmChamfer wmParallel wmPerpendicular wmCollinear",
    "wmEqualLength wmOffset wmEqualSpacing wmWallAngle wmEqualLenSet reverseWallLayers",
    "straightenWall restoreSharpCorner updateCornerTreatment squareWall lockWallDim",
    "ndSquare ndSetAngle ndPin ndCoincident ndSymmetric ndSymmetricPerp ndCompareAngle",
    "ndJoin ndDistance ndAlignX ndAlignZ ndDistanceX ndDistanceZ ndEqualAngle",
    "conFlip conDelete conRepin conHorizontal conVertical conDist conRefDim conAngle",
    "conOffset conParallel conPerpendicular conCollinear conEqualLength conPointWall",
    "keepAutoOpen customAutoOpen closeAutoOpen flipSwing openwall addWallDoor addWallWindow",
    "addWallPassage openseg opCentre opFromA opFromB opAlignX opAlignZ opSpacing",
    "frameReset clearWallTex uploadWallTex openTextureGallery openFinishes roomScan autoGenerate"
  ];
  const other = [
    "addFloor lockStruct slabFromStairs dupSel roomFloor prodSize similarProducts pvAdd",
    "alLeft alRight alCenterX alTop alBottom alCenterZ alDistX alDistZ alSameRot",
    "groupItems ungroupItems selectLayoutSet furnishRoom autoArrange matchFloor rotL rotR",
    "rotSel90 faceAuto lockItem lockRoom lockRoomItems itemOnWall assignToLayer fitBetween",
    "copyWallStyle hintRect hintDoor hintLibrary mkPlace mkRelease mkDup mkGoItem",
    "toggleToolNames workspace openModeler uikitCustomize plannerTutorial agent friends",
    "lang tree rc zombies lava shortcuts coachTips edit3d dollhouse",
    "togglePlanStyle drawing3d viewPlan view3d viewSplit viewDollhouse viewDrawing walk",
    "walkview freemove physics hitmode clearDebris frame cameraViews exportWallSchedule",
    "newPlan photo reset save load exportjson importjson importBlueprint importBlueprintTrace",
    "png2d png3d exportgltf cutPlan exportCost uploadFloorTex exportWallTakeoff proDrawing",
    "clearCache undo redo"
  ];
  const actions = [];
  for (const file of ["selection","wall","view","opening","file"]) {
    const module = await load("ui/"+file+"_actions");
    for (const [name,set] of Object.entries(module)) if (name.startsWith("RUN_")) actions.push(...set);
  }
  assert.deepEqual(actions.sort(),[...guarded,...other].join(" ").split(" ").sort());
});

test("preview cost on 800 walls with 600 protected",t=>{
  setup(false);
  S.nodes = [];
  S.walls = [];
  for (let i=0;i<200;i++) {
    const x = i%20*800, z = Math.floor(i/20)*800, a = S.nodes.length;
    S.nodes.push({x,z},{x:x+600,z},{x:x+600,z:z+500},{x,z:z+500});
    for (let j=0;j<4;j++) {
      S.walls.push({id:a+j+1,a:a+j,b:a+(j+1)%4,thickness:10,height:270,ulayer:j<3?"blue":undefined});
      S.items.push({id:1000+a+j,type:"chair",x:x+100+j*60,z:z+100,w:50,d:50,h:80});
    }
  }
  S.idc = 2000;
  ensureWallTypes(S);
  app.rooms.armRoomStamp("bedroom",{w:350,d:300});
  const times = [];
  for (let i=0;i<36;i++) {
    const start = performance.now();
    app.pointer("pointermove",400,8500);
    assert.ok(S.roomPrepared?.ok);
    if (i>=6) times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  t.diagnostic("Preview median "+times[15].toFixed(2)+" ms");
  assert.ok(times[15]<4);
  app.tools.setTool("select");
  const presses = [];
  for (let i=0;i<36;i++) {
    const start = performance.now();
    app.pointer("pointerdown",300,500);
    if (i>=6) presses.push(performance.now()-start);
    app.pointer("pointerup",300,500);
  }
  presses.sort((a,b)=>a-b);
  t.diagnostic("Select press median "+presses[15].toFixed(2)+" ms");
});

test("inactive finishDraw does not read the protected document",()=>{
  setup();
  S.tool = "wall";
  let reads = 0;
  Object.defineProperty(S.walls[0],"probe",{enumerable:true,get(){reads++;return 1;}});
  app.tools.setTool("select");
  assert.equal(reads,0);
});

test("a pending review stays with the surviving option after deleting the original",async ()=>{
  setup(false);
  const options = await load("design_options");
  const review = await load("studio_shell/import_check");
  document.body.matches = ()=>true;
  review.initImportCheck(()=>{});
  options.createOption("B");
  S.tool = "wall";
  window.dispatchEvent(new CustomEvent("plan-imported",{detail:{
    floorId:S.workspace.activeFloor,wallIds:[1],texts:[],ask:true
  }}));
  assert.ok(review.importChecking());
  assert.ok(options.deleteOption("option-1"));
  assert.ok(review.importChecking());
  options.createOption("C");
  assert.ok(await options.switchOption(options.designOptions()[0].id));
  assert.ok(review.importChecking());
  assert.equal(options.designOptions()[0].name,"B");
});

const press = (x,z,extra)=>app.pointer("pointerdown",x,z,extra);
const release = (x,z,extra)=>app.pointer("pointerup",x,z,extra);
const key = (name,extra)=>Object.assign(new Event("keydown",{cancelable:true}),{key:name,...extra});

test("1. Ctrl+S during a held erase saves the protected door and both walls",async t=>{
  setup(false);
  parallel();
  door();
  S.openings[0].ulayer = "blue";
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  const store = new Map();
  t.mock.method(localStorage,"setItem",(k,v)=>store.set(k,v));
  t.mock.method(localStorage,"getItem",k=>store.get(k) ?? null);
  (await load("ui/keyboard")).wireKeyboardShortcuts();
  press(200,0);
  const held = S.openings.length;
  document.dispatchEvent(key("s",{ctrlKey:true,code:"KeyS"}));
  release(200,0);
  const saved = await (await load("core/project_store")).loadLocalProject();
  assert.ok(saved);
  await ui.applyData(saved);
  assert.deepEqual([S.walls.length,S.openings.length,held],[2,1,1]);
});

test("1. serialization during an unlocked erase settles it before reading the model",async ()=>{
  setup(false);
  door();
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  press(200,0);
  assert.equal(S.walls.length,0);
  const saved = ui.serialize();
  release(200,0);
  assert.equal(S.walls.length,1);
  await ui.applyData(saved);
  assert.equal(S.openings.length,1);
});

test("1. a schedule export during a held erase reads the restored opening",async ()=>{
  setup(false);
  door();
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  const {toScheduleCSV} = await load("exports_pro");
  press(200,0);
  assert.equal(S.openings.length,0);
  assert.match(toScheduleCSV(),/opening,door,10,/);
  release(200,0);
  assert.equal(history.canUndo(),false);
});

test("1. a held erase on the protected host cannot remove its door",()=>{
  setup();
  door();
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  press(300,0);
  assert.equal(S.openings.length,1);
  release(300,0);
  assert.equal(checkpoint(),before);
});

for (const exit of ["lostpointercapture","blur","Escape","tool","pagehide","pointercancel"]) {
  test("3. Break closes on "+exit,()=>{
    setup();
    parallel();
    S.tool = "wallbreak";
    history.resetSharedDocumentHistory();
    const before = checkpoint();
    press(200,0);
    const held = S.walls.length;
    if (exit==="tool") app.tools.setTool("select");
    else if (exit==="Escape") window.dispatchEvent(key("Escape"));
    else if (exit==="blur" || exit==="pagehide") window.dispatchEvent(new Event(exit));
    else app.pointer(exit,200,0);
    assert.equal(app.interaction.interactionLocals.wallGesture,null);
    assert.equal(checkpoint(),before);
    assert.equal(held,2);
  });
}

test("3. an unlocked Break rolls back on capture loss and ignores a late release",()=>{
  setup(false);
  parallel();
  curveFirstWall();
  S.tool = "wallbreak";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  pressCurve();
  assert.equal(S.walls.length,3);
  app.pointer("lostpointercapture",200,0,{pointerId:9});
  assert.equal(S.walls.length,3);
  app.pointer("lostpointercapture",200,0);
  release(200,0);
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
  assert.equal(checkpoint(),before);
});

test("3. a thrown press after the split restores the whole plan",()=>{
  setup();
  parallel();
  S.tool = "wallbreak";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  const push = S.walls.push;
  S.walls.push = function(wall){
    push.call(this,wall);
    throw Error("down");
  };
  try {
    assert.throws(()=>press(200,200),/down/);
  } finally {
    delete S.walls.push;
  }
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
  assert.equal(checkpoint(),before);
});

test("3. an exception during release restores the split and disarms history",async t=>{
  setup(false);
  parallel();
  curveFirstWall();
  S.tool = "wallbreak";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  pressCurve();
  assert.equal(S.walls.length,3);
  const {dispatchPlannerInput,setPlannerInputView} = await load("planner_input");
  t.after(()=>setPlannerInputView(null));
  t.mock.method(app.interaction.interactionLocals,"cancelLongPress",()=>{throw Error("up");});
  assert.throws(()=>dispatchPlannerInput("up",{point:{x:200,z:0},scale:1}),/up/);
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
  assert.equal(checkpoint(),before);
  assert.equal(history.hasActiveHistoryOwner(),false);
});

test("3. second finger cancels an unlocked erase before starting pinch",()=>{
  setup(false);
  S.tool = "erase";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  press(200,0,{pointerType:"touch"});
  assert.equal(S.walls.length,0);
  press(350,100,{pointerType:"touch",pointerId:2});
  assert.equal(S.navigation,"pinch");
  assert.equal(checkpoint(),before);
  release(350,100,{pointerType:"touch",pointerId:2});
  release(200,0,{pointerType:"touch"});
});

test("3. a thrown move after an earlier mutation restores immediately",()=>{
  setup();
  parallel();
  history.resetSharedDocumentHistory();
  press(300,200);
  app.pointer("pointermove",300,260);
  assert.equal(S.nodes[2].z,260);
  assert.throws(()=>app.interaction.interactionLocals.planMove({
    pointerId:1,pointerType:"mouse",get offsetX(){throw Error("move");},offsetY:280
  }),/move/);
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
  assert.equal(S.nodes[2].z,200);
  assert.equal(history.canUndo(),false);
});

for (const change of [{phase:"existing"},{height:280},{thickness:29,wallTypeId:"exterior"},{phase:"demolition"}]) {
  test("4. rectangle and deletion with "+JSON.stringify(change),async ()=>{
    setup(false);
    door();
    Object.assign(S.walls[0],change);
    S.wallDrawDefaults.phase = "new";
    S.tool = "rect";
    history.resetSharedDocumentHistory();
    drag(0,0,600,200);
    const demo = change.phase==="demolition";
    assert.equal(S.walls.length,demo?5:4);
    assert.ok(history.undo());
    assert.ok(history.redo());
    await ui.applyData(ui.serialize());
    const rooms = app.geometry.detectRooms();
    app.geometry.reconcileRoomMeta(rooms);
    assert.equal(rooms.length,1);
    assert.equal(rooms[0].key.split(",").includes("1"),!demo);
    S.sel = {kind:"room",ref:rooms[0].key};
    await runAction("deleteSel");
    assert.deepEqual(S.walls.map(w=>w.id),demo?[1]:[]);
    assert.deepEqual(S.openings.map(o=>o.id),demo?[10]:[]);
  });
}

test("4. docking after reopening joins two facing walls of different heights",async ()=>{
  setup(false);
  S.nodes.push({x:600,z:400},{x:0,z:400},{x:0,z:-400},{x:600,z:-400},{x:600,z:-100},{x:0,z:-100});
  for (const [a,b] of [[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4]])
    S.walls.push({id:S.walls.length+1,a,b,thickness:10,height:a===6?280:270});
  ensureWallTypes(S);
  await ui.applyData(ui.serialize());
  history.resetSharedDocumentHistory();
  S.sel = {kind:"room",ref:"5,6,7,8"};
  drag(250,-250,250,-165);
  assert.equal(S.walls.length,7);
  assert.equal(app.geometry.detectRooms().length,2);
});

test("4. docking onto a demolition wall keeps its door through room deletion",async ()=>{
  setup(false);
  door();
  S.walls[0].phase = "demolition";
  S.nodes.push({x:0,z:-400},{x:600,z:-400},{x:600,z:-100},{x:0,z:-100});
  for (const [a,b] of [[2,3],[3,4],[4,5],[5,2]])
    S.walls.push({id:S.walls.length+1,a,b,thickness:10,height:270,phase:"new"});
  ensureWallTypes(S);
  await ui.applyData(ui.serialize());
  history.resetSharedDocumentHistory();
  S.sel = {kind:"room",ref:"2,3,4,5"};
  drag(250,-250,250,-165);
  assert.equal(S.walls.length,5);
  assert.equal(app.geometry.detectRooms()[0].key,"2,3,4,5");
  const side = S.walls.find(w=>w.id===4);
  assert.equal(S.nodes[side.a].z,0);
  await runAction("deleteSel");
  assert.deepEqual(S.walls.map(w=>w.id),[1]);
  assert.deepEqual(S.openings.map(o=>o.id),[10]);
});

test("5. an unlocked endpoint inside a door restores the split, ids, draft and redo",()=>{
  setup(false);
  parallel();
  door();
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  const before = checkpoint();
  drag(300,200,300,0);
  assert.deepEqual([S.walls.length,S.nodes.length,S.idc,S.drawing],[2,4,20,false]);
  assert.equal(checkpoint(),before);
  assert.equal(history.canRedo(),false);
});

test("Select press does not traverse protected walls before a mutation",()=>{
  setup();
  parallel();
  let reads = 0;
  Object.defineProperty(S.walls[0],"probe",{enumerable:true,get(){reads++;return 1;}});
  press(200,200);
  const held = reads;
  release(200,200);
  assert.equal(held,0);
});

async function renovationFixture() {
  setup(false);
  S.nodes = [[400,0],[0,0],[0,300],[400,300],[800,0],[800,300]].map(([x,z])=>({x,z}));
  S.walls = [[1,0],[0,4],[4,5],[5,3],[3,2],[2,1],[0,3]].map(([a,b],i)=>({
    id:i+1,a,b,thickness:10,height:270,phase:i===6?"demolition":"existing"
  }));
  ensureWallTypes(S);
  app.geometry.reconcileRoomMeta();
  for (const room of app.geometry.detectRooms()) {
    S.roomMeta[room.key] = {name:room.cx<400?"West":"East"};
  }
  S.wallDrawDefaults.phase = "new";
  app.geometry.reconcileRoomMeta();
  history.resetSharedDocumentHistory();
}

test("4 A. 800 by 300, half of partition 7 replaced, reopen and delete", async ()=>{
  await renovationFixture();
  S.tool = "rect";
  drag(400,0,600,150);
  app.geometry.reconcileRoomMeta();
  await ui.applyData(ui.serialize());
  const rooms = app.geometry.detectRooms();
  assert.deepEqual(rooms.map(r=>r.area).sort((a,b)=>a-b),[30000,90000,120000]);
  const old = S.walls.find(w=>w.id===7);
  assert.deepEqual([old.a,old.b],[0,3]);
  for (const room of rooms) {
    const ids = room.key.split(",");
    assert.equal(new Set(ids).size,ids.length);
  }
  const west = rooms.find(r=>r.cx<400);
  const shared = west.key.split(",").filter(id=>rooms.some(r=>r!==west && r.key.split(",").includes(id)));
  assert.equal(shared.length,2);
  S.sel = {kind:"room",ref:west.key};
  await runAction("deleteSel");
  assert.ok(shared.every(id=>S.walls.some(w=>String(w.id)===id)));
  assert.equal(app.geometry.detectRooms().length,2);
});

test("4 B. reverse 600 cm docking preserves stations and refuses overlapping doors",async ()=>{
  for (const station of [null,100,500]) {
    setup(false);
    S.nodes.push({x:600,z:400},{x:0,z:400},{x:0,z:-400},{x:600,z:-400},{x:600,z:-100},{x:0,z:-100});
    for (const [a,b] of [[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4]])
      S.walls.push({id:S.walls.length+1,a,b,thickness:10,height:a===6?280:270});
    S.openings.push({id:10,wall:7,type:"door",s:100,width:90,height:205});
    if (station) S.openings.push({id:11,wall:1,type:"door",s:station,width:90,height:205});
    ensureWallTypes(S);
    await ui.applyData(ui.serialize());
    history.resetSharedDocumentHistory();
    S.sel = {kind:"room",ref:"5,6,7,8"};
    const before = checkpoint();
    drag(250,-250,250,-165);
    if (station===500) {
      assert.equal(checkpoint(),before);
      assert.equal(S.notices.at(-1),(await load("i18n")).t("room_dock_openings"));
    } else {
      assert.equal(S.walls.length,7);
      assert.deepEqual(S.openings.map(o=>[o.wall,o.s]).sort((a,b)=>a[1]-b[1]),
        station?[[1,100],[1,500]]:[[1,500]]);
      // its wall now runs the other way: the leaf still opens into its room
      assert.equal(S.openings.find(o=>o.id===10).swingDir,"L_OUT");
    }
  }
});

test("4 C. full replacement keeps West and East on both sheets and blocks both keep controls",async t=>{
  await renovationFixture();
  S.tool = "wall";
  drag(400,0,400,300);
  app.geometry.reconcileRoomMeta();
  const {sheetSnapshot} = await load("drawing_snapshot");
  for (const reopen of [false,true]) {
    if (reopen) await ui.applyData(ui.serialize());
    for (const phase of ["existing","demolition","new"]) {
      assert.deepEqual(sheetSnapshot({phase}).rooms.map(r=>r.name).sort(),["East","West"]);
    }
  }
  S.phaseView = "existing";
  S.sel = {kind:"wall",ref:S.walls.find(w=>w.id===7)};
  const {fields,restore} = app.inspectorFields();
  t.after(restore);
  (await load("ui/wall_inputs")).wireWalkTogglesAndWallInputs();
  const before = checkpoint();
  (await load("ui_renovation")).demolishSelected();
  const field = fields.get("w_phase");
  field.value = "existing";
  field.dispatchEvent(new Event("change"));
  assert.equal(field.value,"demolition");
  assert.equal(checkpoint(),before);
  const message = (await load("i18n")).t("phase_wall_replaced");
  assert.deepEqual(S.notices.slice(-2),[message,message]);
});

test("3 D. Join, Delete and validation refusal settle without a release",async ()=>{
  setup(false);
  S.tool = "walljoin";
  drag(200,0);
  assert.equal(S.joinPick.id,1);
  await runAction("deleteSel");
  assert.equal(S.joinPick,null);
  S.joinPick = {id:1};
  press(200,200);
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
  assert.equal(S.joinPick,null);
  press(200,200);
  assert.equal(app.interaction.interactionLocals.wallGesture,null);
});

test("E. viewer selection survives release and pan",()=>{
  setup(false);
  S.workspace.role = "viewer";
  try {
    drag(200,0);
    assert.equal(S.sel?.ref.id,1);
    assert.deepEqual(S.notices,[]);
    drag(200,0,230,10);
    assert.equal(S.sel?.ref.id,1);
    assert.equal(S.OX,30);
    assert.deepEqual(S.notices,[]);
  } finally {
    S.workspace.role = "owner";
  }
});

test("5 F. 300,200 to 300,0 inside a 90 cm door, or Escape before the second click",async ()=>{
  for (const escape of [false,true]) {
    setup(false);
    parallel();
    door();
    S.tool = "wall";
    history.resetSharedDocumentHistory();
    const before = checkpoint();
    drag(300,200);
    assert.equal(S.drawing,true);
    if (escape) window.dispatchEvent(key("Escape"));
    else {
      drag(300,0);
      assert.deepEqual(S.notices,[(await load("i18n")).t("wall_end_in_opening")]);
    }
    assert.deepEqual([S.walls.length,S.nodes.length,S.idc,S.drawing],[2,4,20,false]);
    assert.equal(checkpoint(),before);
  }
});

test("J. held erase during a delayed survey photo read waits through cancellation",async t=>{
  setup(false);
  parallel();
  door();
  floors.ensureFloors();
  const survey = await load("ui_survey");
  const {startSurvey} = await load("survey");
  S.workspace.survey = startSurvey(S);
  S.workspace.survey.photos = [{id:"photo",attachmentId:"photo"}];
  S.tool = "erase";
  const downloads = [];
  window.open = ()=>null;
  t.after(()=>{delete window.open;});
  t.mock.method(URL,"createObjectURL",blob=>{downloads.push(blob);return "blob:survey";});
  t.mock.method(URL,"revokeObjectURL",()=>{});
  const element = document.createElement;
  t.mock.method(document,"createElement",tag=>Object.assign(element(tag),{click(){}}));
  let pending;
  globalThis.indexedDB = {open(){
    const open = {result:{close(){},transaction(){
      const tx = {objectStore(){return {get(){
        const request = {result:{id:"photo",data:"data:image/png;base64,AAAA"}};
        pending = ()=>{request.onsuccess();tx.oncomplete();};
        return request;
      }};}};
      return tx;
    }}};
    queueMicrotask(()=>open.onsuccess());
    return open;
  }};
  t.after(()=>{delete globalThis.indexedDB;});
  for (const output of [survey.exportSurvey,survey.reportSurvey]) {
    pending = null;
    const done = output();
    for (let i=0;i<100 && !pending;i++) await new Promise(resolve=>setImmediate(resolve));
    assert.ok(pending);
    press(300,0);
    assert.equal(S.openings.length,0);
    pending();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(downloads.length,0);
    app.pointer("pointercancel",300,0);
    await done;
    const text = await downloads.pop().text();
    if (output===survey.exportSurvey) {
      const {geometry} = JSON.parse(text);
      assert.deepEqual([geometry.walls.length,geometry.openings.length],[2,1]);
    } else {
      assert.match(text,/width="90"/);
      assert.equal((text.match(/<figure class="elevation">/g)||[]).length,2);
    }
  }
});

test("3. practice save retries after the held press settles",async t=>{
  setup(false);
  parallel();
  door();
  S.workspace.survey = {mode:"practice",scenario:"rectangle"};
  const {initSurvey} = await load("ui_survey");
  const {afterRender} = await load("plan2d");
  const {surveyStore} = await load("survey_store");
  let due;
  t.mock.method(globalThis,"setTimeout",(fn,ms)=>{ if(ms===1200) due=fn; return 1; });
  const element = document.createElement;
  const container = {append(){},after(){},dataset:{}};
  const lookup = document.getElementById;
  t.mock.method(document,"getElementById",id=>["viewModePill","view-2d"].includes(id)?container:lookup(id));
  t.mock.method(document,"createElement",tag=>Object.assign(element(tag),container));
  document.body.append = container.append;
  t.after(()=>{delete document.body.append;});
  const count = afterRender.length;
  initSurvey();
  const render = afterRender.splice(count,1)[0];
  render();
  S.tool = "erase";
  press(300,0);
  const saved = due();
  assert.equal(await surveyStore("get","practice-rectangle"),undefined);
  app.pointer("pointercancel",300,0);
  await saved;
  const record = await surveyStore("get","practice-rectangle");
  assert.equal(JSON.parse(record.document).spatial.openings.length,1);
});

test("3. project replacement waits for a held press",async ()=>{
  setup(false);
  parallel();
  door();
  const {prepareReplacement} = await load("ui/project_import");
  S.tool = "erase";
  press(300,0);
  const pending = prepareReplacement();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(app.interaction.interactionLocals.wallGesture);
  app.pointer("pointercancel",300,0);
  assert.equal(await pending,true);
  assert.equal(S.openings.length,1);
});

test("5 F. Escape after another person's edit keeps their work",async ()=>{
  setup(false);
  parallel();
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  drag(300,200);
  assert.equal(S.drawing,true);
  S.walls[0].height = 300;
  (await load("persist")).markDirty({remote:true});
  window.dispatchEvent(key("Escape"));
  assert.equal(S.walls[0].height,300);
  assert.equal(S.drawing,false);
});

test("3. recovery verification waits for a new press before comparing the plan",async t=>{
  setup(false);
  parallel();
  door();
  const persist = await load("persist");
  const store = new Map();
  t.mock.method(localStorage,"getItem",key=>store.get(key) ?? null);
  t.mock.method(localStorage,"setItem",(key,value)=>store.set(key,value));
  t.mock.method(localStorage,"removeItem",key=>store.delete(key));
  t.mock.method(globalThis,"setInterval",()=>0);
  t.mock.method(globalThis,"BroadcastChannel",class { close() {} });
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const {pointerEdit} = await load("wall_protection");
  persist.initPersistence({...ui,busy:()=>!!pointerEdit(S),settled:()=>pointerEdit(S)?.settled});
  await new Promise(resolve=>setImmediate(resolve));
  persist.markDirty();
  const pending = persist.keepHome(ui.serialize);
  S.tool = "erase";
  press(300,0);
  await new Promise(resolve=>setImmediate(resolve));
  const held = app.interaction.interactionLocals.wallGesture;
  app.pointer("pointercancel",300,0);
  assert.equal(await pending,true);
  assert.ok(held);
  assert.equal(S.openings.length,1);
});

test("1. autosave and the last recovery copy interrupt a held edit",async t=>{
  setup(false);
  parallel();
  door();
  S.openings[0].wall = 2;
  history.resetSharedDocumentHistory();
  const {initPersistence,markDirty} = await load("persist");
  const store = new Map();
  t.mock.method(localStorage,"getItem",key=>store.get(key) ?? null);
  t.mock.method(localStorage,"setItem",(key,value)=>store.set(key,value));
  t.mock.method(localStorage,"removeItem",key=>store.delete(key));
  t.mock.method(globalThis,"setInterval",()=>0);
  t.mock.method(globalThis,"BroadcastChannel",class { close() {} });
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  initPersistence(ui);
  await new Promise(resolve=>setImmediate(resolve));
  S.tool = "erase";
  for (const event of ["timer","beforeunload"]) {
    markDirty();
    press(200,200);
    assert.equal(S.walls.length,1);
    if (event==="timer") t.mock.timers.tick(10000);
    else window.dispatchEvent(new Event("beforeunload",{cancelable:true}));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(app.interaction.interactionLocals.wallGesture,null);
    const copy = [...store].find(([key])=>key.startsWith("home3d_auto:"));
    assert.ok(copy);
    const saved = JSON.parse(JSON.parse(copy[1]).json);
    assert.equal(saved.spatial.walls.length,2);
    assert.equal(saved.spatial.openings[0].s,300);
    release(200,200);
  }
});

test("2. accepted guest slide survives a refused host drag",async t=>{
  setup();
  parallel();
  door();
  S.openings[0].wall = 2;
  const {sync,slide,turn} = await sharePlan(t,app);
  const send = slide(10,400);
  press(200,0);
  assert.equal(S.action,null);
  send();
  await turn();
  const held = sync.currentPlanRev();
  app.pointer("pointermove",200,20);
  release(200,20);
  await turn();
  sync.syncStructureIfChanged();
  assert.deepEqual([held,sync.currentPlanRev(),S.openings[0].s],[0,1,400]);
});

test("a wall marked for demolition still parts its two rooms until a new wall replaces it",()=>{
  setup(false);
  S.nodes = [[0,0],[400,0],[800,0],[800,300],[400,300],[0,300]].map(([x,z])=>({x,z}));
  S.walls = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4]].map(([a,b],i)=>
    ({id:i+1,a,b,thickness:10,height:270,phase:i===6 ? "demolition" : "existing"}));
  const keys = ()=>app.geometry.detectRooms().map(r=>r.key).sort();
  assert.deepEqual(keys(),["1,5,6,7","2,3,4,7"]);
  S.walls.push({id:8,a:1,b:4,thickness:10,height:270,phase:"new"});
  assert.deepEqual(keys(),["1,5,6,8","2,3,4,8"]);
});

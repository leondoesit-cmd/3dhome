import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp();
const { S, load, history, geometry, ui, tools } = app;
const { previewParallelOffset, planWallEdit, commitWallEdit, planWallBreak } = await load("wall_solve_plan");
const { addDistance, conCurrent, conSatisfied, setConFaces } = await load("wall_constraints");
const { syncLocks } = await load("constraint_engine");
const { installPlannerHistory } = await load("state");
installPlannerHistory(history.pushHistory);
const snapshot = () => JSON.parse(JSON.stringify([S.nodes, S.walls, S.openings, S.wallCons]));
test.after(() => app.close());

function polygon(points) {
  seed(S);
  S.nodes = points.map(([x,z])=>({x,z}));
  S.walls = points.map((_,i)=>({id:i+1,a:i,b:(i+1)%points.length,thickness:10,height:270}));
  S.wallCons = [];
  S.roomCons = [];
  syncLocks();
  history.resetSharedDocumentHistory();
}

function rectangle() {
  polygon([[0,0],[400,0],[400,300],[0,300]]);
}

test("A length slide keeps a rectangle square and undoes once", async () => {
  rectangle();
  const before = snapshot();
  const spec = {id:1,length:450,end:"b"};
  const slide = planWallEdit(S,{slide:spec});
  assert.ok(slide.ok,slide.reason);
  assert.equal(slide.moved.length,3);
  history.pushHistory();
  assert.ok(commitWallEdit(slide));
  assert.deepEqual(S.nodes.map(n=>[n.x,n.z]),[[0,0],[460,0],[460,300],[0,300]]);
  assert.equal(S.walls[2].lockL,460);
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),before);
  assert.equal(history.canUndo(),false);
});

test("A slide follows the L and stops at parallel runs", () => {
  polygon([[0,0],[400,0],[400,150],[200,150],[200,300],[0,300]]);
  const p = planWallEdit(S,{slide:{id:1,length:450,end:"b"}});
  assert.ok(commitWallEdit(p),p.reason);
  assert.deepEqual(S.nodes.map(n=>n.x),[0,460,460,200,200,0]);
});

test("A shared partition carries its door and stretches the two rooms", () => {
  polygon([[0,0],[400,0],[700,0],[700,300],[400,300],[0,300]]);
  S.walls.push({id:7,a:1,b:4,thickness:10,height:270});
  S.openings.push({id:10,wall:7,s:150,type:"door",width:90,height:205});
  const p = planWallEdit(S,{slide:{id:1,length:450,end:"b"}});
  assert.ok(commitWallEdit(p),p.reason);
  assert.equal(geometry.detectRooms().length,2);
  assert.equal(S.openings[0].s,150);
  assert.equal(p.openings[0].moved,60);
  assert.deepEqual(S.nodes.map(n=>n.x),[0,460,700,700,460,0]);
});

test("A rigid neighbour carries a held item and an explicit distance stops the slide", async () => {
  rectangle();
  const {holdToWall,reseatHeldItems} = await load("item_align");
  const it = {id:50,type:"sofa",x:340,z:130,w:80,d:50,h:80,rot:0};
  S.items.push(it);
  holdToWall(it,S.walls[1],0);
  reseatHeldItems();
  const start = it.x;
  const slide = {id:1,length:450,end:"b"};
  const hold = addDistance({k:"wall",id:3,end:"a"},{k:"wall",id:3,end:"b"},null,"a");
  const blocked = planWallEdit(S,{slide});
  assert.equal(blocked.ok,false);
  assert.ok(blocked.broken.some(h=>h.id===hold.id && h.kind==="dist"));
  assert.equal(it.x,start);
  S.wallCons = [];
  const accepted = planWallEdit(S,{slide});
  assert.ok(commitWallEdit(accepted),accepted.reason);
  assert.equal(it.x,start+60);
  assert.equal(it.z,130);
});

test("A slide from a wall's a end moves its opening with the moving side", () => {
  rectangle();
  S.openings.push({id:10,wall:1,s:80,type:"door",width:90,height:205});
  const p = planWallEdit(S,{slide:{id:1,length:450,end:"a"}});
  assert.ok(commitWallEdit(p),p.reason);
  assert.equal(S.nodes[0].x,-60);
  assert.equal(S.openings[0].s,80);
  assert.equal(p.openings[0].moved,60);
});

test("A T chooses the lighter end and names holds on the heavier end", async () => {
  rectangle();
  const {previewWallSlide} = await load("wall_solve_plan");
  S.nodes.push({x:400,z:-100});
  S.walls.push({id:5,a:1,b:4,thickness:10,height:270});
  const spec = {id:1,length:450};
  assert.equal(previewWallSlide(S,spec).end,"a");
  for (const [obj,key,kind] of [[S.nodes[4],"pinned","pinned"],[S.walls[4],"locked","wallLocked"],
    [S.walls[2],"lock","length"],[S.walls[2],"dimUser","length"]]) {
    obj[key] = true;
    const p = previewWallSlide(S,{...spec,end:"b"});
    assert.equal(p.ok,false);
    assert.ok(p.broken.some(h=>h.kind===kind));
    delete obj[key];
  }
  assert.ok(commitWallEdit(planWallEdit(S,{slide:{...spec,end:"b"}})));
  assert.equal(S.nodes[4].x,460);
});

test("A slide refuses a door that would need clamping, an arc and a fixed-end loop", () => {
  rectangle();
  const slide = {id:1,length:250,end:"b"};
  S.openings.push({id:10,wall:1,s:320,type:"door",width:90,height:205});
  const p = planWallEdit(S,{slide});
  assert.equal(p.ok,false);
  assert.equal(p.broken[0].id,10);
  S.openings = [];
  S.walls[1].geometry = {type:"arc",bulge:0.2};
  assert.equal(planWallEdit(S,{slide}).reason,"arc");
  delete S.walls[1].geometry;
  S.walls.push({id:5,a:1,b:3,thickness:10,height:270});
  assert.equal(planWallEdit(S,{slide}).reason,"sharedCorner");
});

function pair() {
  seed(S, 100);
  S.nodes.push({x:0,z:95}, {x:100,z:95});
  S.walls.push({id:2,a:2,b:3,thickness:10,height:270}, {id:3,a:0,b:2,thickness:10,height:270});
  S.wallCons = [];
  syncLocks();
  history.resetSharedDocumentHistory();
}

test("a satisfied offset adds just a hold, even on the negative side", () => {
  pair();
  const before = snapshot();
  const offset = {wall:1, ref:2, wallFace:1, refFace:-1, value:85};
  assert.deepEqual(previewParallelOffset(S, offset), {ok:true, reason:null, moved:[], broken:[]});
  assert.deepEqual(snapshot(), before);
  // half a millimetre is a real request, not a rounding of the gap: a cross wall
  // held on purpose refuses it, one held by the app follows
  assert.equal(previewParallelOffset(S, {...offset, value:85.05}).ok, true);
  S.walls[2].lock = true;
  assert.equal(previewParallelOffset(S, {...offset, value:85.05}).ok, false);
  delete S.walls[2].lock;
  assert.deepEqual(snapshot(), before);
  const plan = planWallEdit(S, {offset});
  history.pushHistory();
  assert.ok(commitWallEdit(plan));
  assert.deepEqual(snapshot().slice(0,3), before.slice(0,3));
  const c = S.wallCons[0];
  assert.equal(c.value,85);
  assert.ok(conSatisfied(c));
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),before);
  assert.equal(history.canUndo(),false);
});

test("changing faces rereads the gap and a held cross wall blocks a new target", () => {
  pair();
  const plan = planWallEdit(S, {offset:{wall:1,ref:2}});
  assert.ok(commitWallEdit(plan));
  const c = S.wallCons[0];
  setConFaces(c.id,1,-1);
  assert.equal(c.value,85);
  S.walls[0].lock = false;
  S.walls[2].lock = true;
  const before = snapshot();
  const spec = {id:c.id, value:90};
  const preview = previewParallelOffset(S,spec);
  assert.equal(preview.ok,false);
  assert.equal(preview.broken[0].wall,3);
  const cross = preview.moved.find(m => m.id === 3);
  assert.equal(cross.after - cross.before,5);
  assert.equal(cross.moved,5);
  assert.equal(commitWallEdit(planWallEdit(S,{dimension:spec},{mode:"whole"})),false);
  assert.deepEqual(snapshot(),before);
  S.walls[2].lock = false;
  const changed = planWallEdit(S,{dimension:spec},{mode:"whole"});
  assert.ok(commitWallEdit(changed),changed.reason);
  assert.equal(conCurrent(c),90);
  assert.deepEqual(S.nodes.slice(2), before[0].slice(2));
});

test("a wall's own length can be retyped; Distance respects one held on purpose, and a locked wall never moves", () => {
  const edits = {dimension:c => ({dimension:{id:c.id,value:410}}), typed:() => ({input:{id:1,length:410,end:"b"}})};
  for (const [wall, allowed] of [[{}, ["dimension","typed"]], [{dimUser:1}, ["dimension","typed"]],
    [{lock:true}, ["typed"]], [{locked:true}, []]]) for (const kind of ["dimension","typed"]) {
    seed(S,408.5);
    S.wallCons = [];
    Object.assign(S.walls[0], wall);
    syncLocks();
    const c = kind === "dimension" && addDistance({k:"wall",id:1,end:"a"},{k:"wall",id:1,end:"b"},null,"a");
    const before = snapshot(), plan = planWallEdit(S,edits[kind](c),{mode:"whole"});
    assert.equal(plan.ok, allowed.includes(kind), JSON.stringify(wall) + " " + kind);
    if (plan.ok) continue;
    assert.equal(plan.broken[0].wall,1);
    assert.equal(commitWallEdit(plan),false);
    assert.deepEqual(snapshot(),before);
  }
});

for (const end of ["a","b"]) test("exact Break from " + end + " preserves the span and undoes once", async () => {
  seed(S,1031);
  S.nodes.push({x:0,z:100},{x:1031,z:100});
  S.walls.push({id:2,a:0,b:2,thickness:10,height:270},{id:3,a:1,b:3,thickness:10,height:270});
  S.openings = [{id:9,wall:1,type:"door",width:80,height:205,s:500}];
  S.wallCons = [];
  await ui.applyData(ui.serialize());
  history.resetSharedDocumentHistory();
  const before = snapshot();
  const spec = {wall:1,end,distance:373.5};
  const plan = planWallBreak(S,spec);
  assert.ok(plan.ok,plan.reason);
  assert.deepEqual(snapshot(),before);
  assert.ok(commitWallEdit(plan));
  assert.equal(commitWallEdit(plan),false);
  const piece = S.walls.find(w => w.id === plan.splitJoints[0].part);
  assert.equal(geometry.wallClearLength(piece),373.5);
  assert.deepEqual(S.nodes.slice(0,4).map(({x,z}) => ({x,z})),before[0]);
  assert.equal(S.wallCons.length,0); // the whole stays as long without a rule nobody asked for
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),before);
  assert.equal(history.canUndo(),false);
  assert.equal(planWallBreak(S,{...spec,end:"a",distance:495}).reason,"insideOpening");
  assert.equal(planWallBreak(S,{...spec,distance:2}).reason,"tooClose");
});

test("Undo takes a run back one segment at a time, the split with its segment, to every list as it was", async () => {
  seed(S);
  S.wallCons = [];
  S.openings = [{id:8,wall:1,type:"door",width:80,height:205,s:400}];
  await ui.applyData(ui.serialize());
  history.resetSharedDocumentHistory();
  const before = snapshot();
  tools.wallPoint({x:200,z:0});
  tools.wallPoint({x:200,z:100});
  tools.wallPoint({x:300,z:100});
  tools.finishDraw();
  assert.equal(S.walls.length,4);
  assert.ok(history.undo()); // the last segment, then the first with its split
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),before);
  assert.equal(history.canUndo(),false);
});

test("thickness displays cleanly and Enter releases the field", () => {
  const fields = app.inspectorFields();
  try {
    const input = document.getElementById("w_th");
    const thickness = 9.100000381469727;
    ui.writeFieldLength(input,thickness);
    assert.equal(input.value,"9.1");
    let focused = true;
    input.blur = () => { focused = false; };
    ui.bindLength("w_th",v=>v,null,"change",true);
    input.dispatchEvent(Object.assign(new Event("keydown"),{key:"Enter"}));
    assert.equal(focused,false);
  } finally { fields.restore(); }
});

test("the named concrete safe room is checked and skipped rooms have reasons", async () => {
  const {planForCodeCheck} = await load("code_check_plan");
  const {checkCode} = await load("code_check");
  seed(S);
  S.nodes = [{x:0,z:0},{x:300,z:0},{x:300,z:320},{x:0,z:320}];
  S.walls = [0,1,2,3].map(i=>({id:i+1,a:i,b:(i+1)%4,height:270,thickness:20,wallTypeId:"concrete"}));
  S.roomMeta["1,2,3,4"] = {name:"Safe room (protected space)"};
  const plan = planForCodeCheck();
  plan.rooms.push({key:"untyped"},{key:"outside",type:"balcony"});
  const result = checkCode(plan,"il",{safeRoomPeriod:"1994"});
  assert.ok(result.findings.some(f=>f.rule==="safeRoomOuterWall"));
  assert.deepEqual(result.coverage.map(r=>[r.key,r.checked,r.reason]),[
    ["1,2,3,4",true,null], ["untyped",false,"untyped"], ["outside",false,"outdoor"]
  ]);
});

test("joint warnings show the length unit only once", async () => {
  seed(S,100);
  S.wallCons = [];
  const {renderWarnPanel} = await load("ui_warn");
  const lookup = document.getElementById, create = document.createElement;
  const texts = [];
  const list = {appendChild(){}};
  document.getElementById = id => id === "warnList" ? list : lookup(id);
  document.createElement = tag => Object.assign(create(tag), {
    dataset:{}, appendChild(child){ if (child.textContent) texts.push(child.textContent); }
  });
  try {
    renderWarnPanel(true);
    assert.ok(texts.some(text => text.includes("100 cm")));
    assert.ok(texts.every(text => !text.includes("cm cm")));
  } finally {
    document.getElementById = lookup;
    document.createElement = create;
  }
});

test("starting a fresh trace carries the name into the replacement workspace", async () => {
  const {startBlueprintTrace} = await load("ui_blueprint_trace");
  const {freshWorkspace} = await load("ui/project_import");
  const {makeBlueprintReference} = await load("blueprint_trace");
  const ref = makeBlueprintReference({width:100,height:100,dataUrl:"data:image/png;base64,AA=="},
    {x:0,y:0},{x:100,y:0},500,false,"plan.png");
  S.workspace.name = "Apartment exact";
  const fresh = {documentKey:S.workspace.documentKey, begin:async () => {
    S.workspace = freshWorkspace();
    return true;
  }, finish:()=>{}};
  assert.ok(await startBlueprintTrace(ref,fresh));
  assert.equal(S.workspace.name,"Apartment exact");
  assert.equal(S.blueprintTrace.name,"plan.png");
});

test("3D PNG offers a download link without claiming the file was saved", async () => {
  const hooks = registerHooks({resolve(spec,ctx,next) {
    if (ctx.parentURL?.endsWith("/ui/file_actions.js?png") && spec === "../view3d.js")
      return {url:'data:text/javascript,export const applyEnv=0,frameView=0,has3D=()=>true,snapshot3D=async()=>%22data:image/png;base64,AA==%22',shortCircuit:true};
    return next(spec,ctx);
  }});
  const create = document.createElement;
  let link, dialog;
  document.body.append = () => {};
  document.createElement = tag => {
    const element = create(tag);
    if (tag === "a") link = element;
    return Object.assign(element,{
      append:()=>{}, focus:()=>{}, remove:()=>{}, showModal(){ dialog = this; },
      click(){ assert.fail("automatic download"); },
    });
  };
  S.notices = [];
  try {
    const {runFileAction} = await import("../js/ui/file_actions.js?png");
    await runFileAction("png3d");
    assert.ok(dialog);
    assert.equal(link.download,"home-3d.png");
    assert.deepEqual(S.notices,[]);
    dialog.dispatchEvent(new Event("close"));
  } finally {
    document.createElement = create;
    hooks.deregister();
  }
});

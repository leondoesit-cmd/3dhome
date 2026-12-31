import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { editApp, seed } from "./helpers/edit_app.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = await readFile(new URL("../js/ui/wall_distance_dialog.js", import.meta.url), "utf8");
const facingFaces = new Function(sourceFunctionText(source, "facingFaces").replace(/^export /, "") + ";return facingFaces;")();
const { S, load, geometry, close, pointer, tools } = await editApp({sourceOf:dialogSource});
function dialogSource(url) {
  const text = readFileSync(new URL(url),"utf8");
  if (url.endsWith("/js/ui/inspector_wiring.js")) {
    // Only mount the field listeners, leaving unrelated toolbar widgets out.
    const history = sourceFunctionText(text,"wireHistoryAndTools");
    const display = sourceFunctionText(text,"wireDisplayAndPointInspector");
    return text.replace(history,history.split("// manual ")[0]+"}")
      .replace(display,"function wireDisplayAndPointInspector(){"+display.slice(display.indexOf("function moveJoint"),display.indexOf("/* The point's brief"))+"}");
  }
  if (!url.endsWith("/js/ui.js")) return text;
  return text.replace(sourceFunctionText(text,"openModal"),"function openModal(){return S.testDialog;}");
}
const { planWallEdit, commitWallEdit } = await load("wall_solve_plan");
test.after(() => close());

test("the distance offered first is the free space between the walls, however they were drawn", () => {
  for (const [a, b] of [[0, 1], [1, 0]]) for (const [c, d] of [[2, 3], [3, 2]]) for (const [wall, ref] of [[1, 2], [2, 1]]) {
    seed(S, 100);
    S.nodes.push({ x: 0, z: 95 }, { x: 100, z: 95 });
    Object.assign(S.walls[0], { a, b, thickness: 10 });
    S.walls.push({ id: 2, a: c, b: d, thickness: 20, height: 270 });
    S.wallCons = [];
    const [w, r] = [wall, ref].map(id => geometry.wallGeom(S.walls.find(q => q.id === id)));
    const plan = planWallEdit(S, { offset: { wall, ref, ...facingFaces(w, r) } });
    assert.ok(plan.ok, plan.reason);
    assert.equal(plan.dimensions.at(-1).to.value, 80);
  }
});

const {offerWallDistance} = await load("ui/wall_distance_dialog");
const {applyWallPlan, wallHoldControls} = await load("ui/wall_edit_actions");
const {offerWallSlide} = await load("ui/wall_slide_dialog");
const {breakAtSize} = await load("ui/wall_break_dialog");
const {fillOpeningNote} = await load("ui/opening_note");
const {t} = await load("i18n");
const {flipConDirection, conCurrent} = await load("wall_constraints");
const units = await load("unit_settings");
const tick = () => new Promise(resolve=>setTimeout(resolve,5));

function dialog() {
  const elements = [];
  const planCanvas = {tagName:"CANVAS",focus(){S.focused = "plan"; document.activeElement = this;}};
  const lookup = document.getElementById;
  document.getElementById = id => id === "plan" ? planCanvas : lookup(id);
  S.focused = null;
  function create(tag) {
    const el = Object.assign(new EventTarget(),{tag,children:[],style:{},classList:{add(){}},
      focus(){S.focused = tag;},select(){},after(){},insertBefore(){},append(...children){this.children.push(...children);},
      replaceChildren(...children){this.children = children;},
      setAttribute(){},viewBox:{baseVal:{x:-60,y:-60,width:600,height:480}},
      createTHead:create,createTBody:create,insertRow:create,insertCell:create});
    if (tag === "tr") el.insertCell = () => create("td");
    if (tag === "tbody" || tag === "thead") el.insertRow = () => create("tr");
    el.createTBody = () => create("tbody");
    el.createTHead = () => create("thead");
    elements.push(el);
    return el;
  }
  document.createElement = create;
  document.createElementNS = (_,tag)=>create(tag);
  globalThis.Option = function(text,value){Object.assign(this,{text,value});};
  const callbacks = [];
  const dlg = S.testDialog = {body:create("body"),actions:create("actions"),modal:create("modal"),
    onClose(fn){callbacks.push(fn);},close(){dlg.closed=true; callbacks.forEach(fn=>fn());}};
  return {dlg,fields:tag=>elements.filter(e=>e.tag===tag),apply:()=>dlg.actions.children.at(-1).onclick()};
}

function rectangle() {
  seed(S);
  S.nodes = [{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}];
  S.walls = [1,2,3,4].map(id=>({id,a:id-1,b:id%4,thickness:10,height:270,lock:false}));
  Object.assign(S,{wallCons:[],roomCons:[],wallEditEnd:null,interiorDims:true,SC:1,planRot:0,OX:0,OY:0});
  const settings = units.defaultUnitSettings();
  settings.overrides.rooms.unit = "cm";
  units.saveUnitSettings(settings);
}

test("M25. Length and Distance name the automatic changes and show a before and after row", async () => {
  for (const slide of [true,false]) {
    rectangle();
    for (const w of S.walls) delete w.lock;
    const {fields,dlg} = dialog();
    if (slide) {
      offerWallSlide(1,340);
      await tick();
    } else {
      offerWallDistance(1,3);
      const input = fields("input")[0];
      input.value = "190";
      input.dispatchEvent(new Event("input"));
    }
    const name = slide ? "W3" : "W2";
    assert.ok(fields("p").some(p=>/^cw_also(Shorter|Longer)/.test(p.textContent) || /W\d.{0,3} also (shortens|lengthens) to/.test(p.textContent)),name);
    assert.ok(fields("td").some(td=>td.textContent.includes(name)));
    assert.equal(fields("input").filter(c=>c.type==="checkbox").length,0);
    assert.equal(dlg.actions.children.at(-1).disabled,false);
    dlg.close();
  }
});

test("M12. Break refreshes the total and the second piece after a shared length change", async () => {
  rectangle();
  S.walls.length = 1;
  S.nodes[1].x = 600;
  const {fields,apply} = dialog();
  assert.ok(breakAtSize(S.walls[0],150));
  window.dispatchEvent(new Event("pointerup"));
  await tick();
  S.nodes[1].x = 800;
  const [a,b] = fields("input");
  a.value = "200";
  a.dispatchEvent(new Event("input"));
  assert.equal(b.value,"600");
  assert.ok(fields("p").some(p=>p.textContent?.includes("800")));
  apply();
  assert.deepEqual(S.walls.map(w=>geometry.wallGeom(w).L),[200,600]);
  assert.equal(S.focused,"plan");
});

test("M12. Changing the moving wall re-reads the gap and the map after shared edits", () => {
  rectangle();
  const {fields,apply} = dialog();
  assert.ok(offerWallDistance(1,3));
  const [size] = fields("input"), [,moves] = fields("select");
  assert.equal(size.value,"290");
  S.nodes[2].z = S.nodes[3].z = 350;
  moves.value = "3";
  moves.onchange();
  assert.equal(size.value,"340");
  assert.equal(fields("svg").length,2);
  apply();
  assert.equal(S.wallCons[0].value,340);
  assert.equal(S.focused,"plan");
});

test("M12. Deleting a wall closes each window on its next control", async () => {
  for (const kind of ["break","distance","length"]) {
    rectangle();
    const {dlg,fields} = dialog();
    if (kind === "break") {
      breakAtSize(S.walls[0],150);
      window.dispatchEvent(new Event("pointerup"));
    } else if (kind === "distance") offerWallDistance(1,3);
    else offerWallSlide(1,450);
    await tick();
    S.walls = S.walls.filter(w=>w.id !== (kind==="distance" ? 3 : 1));
    if (kind === "break") fields("input")[0].dispatchEvent(new Event("input"));
    else fields("select")[0].onchange();
    assert.ok(dlg.closed,kind);
    assert.equal(S.notices.at(-1),t("cw_stale"));
  }
});

test("M12. Length re-plans from current ends after the wall reverses", async () => {
  rectangle();
  const {fields,apply} = dialog();
  offerWallSlide(1,450);
  await tick();
  const [select] = fields("select");
  const old = select.children[0].value;
  Object.assign(S.walls[0],{a:1,b:0});
  S.nodes[1].x = S.nodes[2].x = 420;
  select.value = "a";
  select.onchange();
  assert.notEqual(select.children[0].value,old);
  assert.equal(S.wallEditProposal.plan.moved.find(w=>w.id===1).before,410);
  assert.equal(fields("svg").length,2);
  apply();
  assert.equal(S.focused,"plan");
});

test("M16. Distance discloses the translated door and the item carried on the moving wall", () => {
  rectangle();
  S.openings.push({id:10,wall:1,s:200,width:90,type:"door",height:205});
  S.items.push({id:12,type:"sofa",x:100,z:30,w:100,d:50,hold:{wall:1,side:1,gap:0}});
  const {fields} = dialog();
  offerWallDistance(1,3);
  const [size] = fields("input");
  size.value = "190";
  size.dispatchEvent(new Event("input"));
  assert.ok(fields("p").some(p=>p.textContent===t("cw_carried",{o:1,i:1})));
});

test("C10. Swapping opposite directions preserves a held facing distance", () => {
  rectangle();
  const plan = planWallEdit(S,{offset:{wall:1,ref:3,wallFace:-1,refFace:1}});
  assert.ok(commitWallEdit(plan));
  const [hold] = S.wallCons;
  assert.equal(hold.value,290);
  assert.ok(flipConDirection(hold.id));
  assert.equal(hold.value,290);
  assert.equal(conCurrent(hold),290);
  assert.ok(flipConDirection(hold.id));
  assert.equal(hold.value,290);
});

test("C11. The length control names the room lock", async () => {
  rectangle();
  S.roomMeta[geometry.detectRooms()[0].key] = {locked:true};
  const {fields,dlg} = dialog();
  assert.ok(offerWallSlide(1,450));
  await tick();
  assert.ok(fields("p").some(p=>p.textContent===t("guide_resize_ROOM_LOCKED")));
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  dlg.close();
});

test("C13. A half millimetre is a real change in the Distance window", () => {
  rectangle();
  units.saveUnitSettings({overrides:{...units.defaultUnitSettings().overrides,rooms:{unit:"mm",digits:0}}});
  const {fields,apply} = dialog();
  offerWallDistance(1,3);
  const [size] = fields("input");
  size.value = "2900.5";
  size.dispatchEvent(new Event("input"));
  assert.ok(S.wallEditProposal.plan.maxMove>0.049);
  apply();
  assert.equal(S.wallCons[0].value,290.05);
  assert.ok(Math.abs(S.nodes[0].z+0.05)<1e-8);
});

test("C17. The movement sentence preserves half a millimetre in each unit", () => {
  for (const [unit,digits,value,expected] of [["mm",0,"2900.5","0.5 mm"],["m",2,"2.9005","0.0005 m"]]) {
    rectangle();
    const settings = units.defaultUnitSettings();
    settings.overrides.plan = settings.overrides.rooms = {unit,digits};
    units.saveUnitSettings(settings);
    const {fields,dlg} = dialog();
    offerWallDistance(1,3);
    const [size] = fields("input");
    size.value = value;
    size.dispatchEvent(new Event("input"));
    const messages = fields("p").map(p=>p.textContent).join(" ");
    assert.ok(messages.includes(expected),messages);
    dlg.close();
  }
});

test("M26. A drag names the new area and distance failures and stages all three releases", async () => {
  rectangle();
  tools.setTool("select");
  S.workSet = "all";
  (await load("spatial_index")).planIndex.invalidate();
  const {key} = geometry.detectRooms()[0];
  S.roomMeta[key] = {name:"Library",locked:true};
  const {addDistance,nodeAnchor} = await load("wall_constraints");
  const {addRoomArea,roomAreaM2} = await load("room_cons");
  addDistance(nodeAnchor(1),nodeAnchor(2),300,"a");
  addRoomArea(key,roomAreaM2(key),"exact");
  const {fields,dlg,apply} = dialog();
  pointer("pointerdown",200,0);
  pointer("pointermove",200,50);
  pointer("pointerup",200,50);
  await tick();
  const check = fields("input").find(c=>c.type==="checkbox");
  check.checked = true;
  check.onchange();
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  assert.ok(fields("button").some(b=>b.textContent?.includes("Area =")));
  assert.equal(S.nodes[0].z,0);
  assert.equal(S.wallCons.length,1);
  assert.equal(S.roomCons.length,1);
  fields("button").filter(b=>b.className==="wb-holds-all").at(-1).onclick();
  assert.equal(dlg.actions.children.at(-1).disabled,false);
  apply();
  assert.equal(S.nodes[0].z,50);
  assert.equal(S.roomCons.length,0);
  assert.equal(S.wallCons.length,0);
  assert.ok((await load("history")).undo());
  assert.equal(S.roomMeta[key].locked,true);
  assert.equal(S.roomCons.length,1);
  assert.equal(S.wallCons.length,1);
  assert.equal(S.nodes[0].z,0);
});

test("a drag against a fixed distance offers to move the tied wall along, or to release it", async () => {
  const {addDistance,nodeAnchor} = await load("wall_constraints");
  for (const release of [false,true]) {
    rectangle();
    tools.setTool("select");
    S.workSet = "all";
    (await load("spatial_index")).planIndex.invalidate();
    const depth = S.nodes[2].z;
    addDistance(nodeAnchor(1),nodeAnchor(2),depth,"a");
    const {fields,dlg,apply} = dialog();
    pointer("pointerdown",200,0);
    pointer("pointermove",200,50);
    pointer("pointerup",200,50);
    await tick();
    assert.equal(S.nodes[0].z,0);
    const check = fields("input").find(c=>c.type==="checkbox");
    assert.equal(!!check.checked,false);
    assert.equal(dlg.actions.children.at(-1).disabled,false);
    if (release) { check.checked = true; check.onchange(); }
    apply();
    assert.equal(S.nodes[1].z,50);
    assert.equal(S.wallCons.length,release ? 0 : 1);
    assert.equal(S.nodes[2].z,release ? depth : depth + 50);
  }
});

test("M21. A boundary drag rolls back and offers an explicit room release", async () => {
  rectangle();
  tools.setTool("select");
  S.workSet = "all";
  (await load("spatial_index")).planIndex.invalidate();
  const {key} = geometry.detectRooms()[0];
  S.roomMeta[key] = {name:"Library",locked:true};
  const {fields,dlg} = dialog();
  pointer("pointerdown",200,0);
  pointer("pointermove",200,50);
  assert.equal(S.action,"wall");
  assert.notEqual(S.nodes[0].z,0);
  pointer("pointerup",200,50);
  await tick();
  assert.equal(S.nodes[0].z,0);
  assert.ok(fields("button").some(b=>b.textContent?.includes("Library")));
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  dlg.close();
  assert.equal(S.roomMeta[key].locked,true);
});

test("one press releases every hold that blocks the preview, and Cancel keeps them all", async () => {
  rectangle();
  const {key} = geometry.detectRooms()[0];
  S.roomMeta[key] = {name:"Library",locked:true};
  for (const w of S.walls) w.lock = true;
  (await load("constraint_engine")).syncLocks();
  const edit = {input:{id:1,length:S.nodes[1].x - 40,end:"b"}};
  assert.ok(planWallEdit(S,edit).broken.length > 1);
  let releases = [], shown = 0;
  const {fields} = dialog();
  const parent = document.createElement("div");
  const holds = wallHoldControls(parent,() => { releases = holds.releases(); shown++; holds.show(planWallEdit(S,edit,{releases})); });
  holds.show(planWallEdit(S,edit));
  const all = fields("button").find(b=>b.className==="wb-holds-all");
  assert.match(all.textContent,/\d/);
  all.onclick();
  assert.equal(shown,1);
  assert.equal(planWallEdit(S,edit,{releases}).ok,true);
  assert.ok(S.walls.every(w=>w.lock));
  assert.equal(S.roomMeta[key].locked,true);
});

test("M21. Updating a held distance offers the same room release as creating one", () => {
  rectangle();
  const {key} = geometry.detectRooms()[0];
  const offset = {wall:1,ref:3,wallFace:-1,refFace:1};
  assert.ok(commitWallEdit(planWallEdit(S,{offset})));
  S.roomMeta[key] = {name:"Library",locked:true};
  const {fields,dlg,apply} = dialog();
  const plan = applyWallPlan({dimension:{id:S.wallCons[0].id,value:190}},{mode:"whole"});
  assert.equal(plan.reason,"roomLocked");
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  assert.ok(fields("button").some(b=>b.textContent?.includes("Library")));
  const release = fields("input").find(el=>el.type==="checkbox");
  release.checked = true;
  release.onchange();
  assert.equal(S.roomMeta[key].locked,true);
  assert.equal(S.nodes[0].z,0);
  apply();
  assert.equal(S.roomMeta[key].locked,false);
  assert.equal(S.nodes[0].z,100);
});

test("M21. Distance names the locked room and releases it only on Apply", () => {
  rectangle();
  const {key} = geometry.detectRooms()[0];
  S.roomMeta[key] = {name:"Library",locked:true};
  const {fields,dlg,apply} = dialog();
  offerWallDistance(1,3);
  const [size] = fields("input");
  size.value = "190";
  size.dispatchEvent(new Event("input"));
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  assert.ok(fields("button").some(b=>b.textContent?.includes("Library")));
  const release = fields("input").find(el=>el.type==="checkbox");
  release.checked = true;
  release.onchange();
  assert.equal(S.roomMeta[key].locked,true);
  assert.equal(S.nodes[0].z,0);
  assert.equal(dlg.actions.children.at(-1).disabled,false);
  apply();
  assert.equal(S.roomMeta[key].locked,false);
  assert.equal(S.nodes[0].z,100);
});

test("M15. A repair button cannot change a locked door or one in a locked wall", () => {
  for (const lock of ["door","wall"]) {
    rectangle();
    S.nodes[1].x = 180;
    const door = {id:10,wall:1,type:"door",isSliding:true,width:90,s:90,height:205};
    S.openings.push(door);
    dialog();
    const box = document.createElement("div");
    document.getElementById = id=>id==="o_slide_warn" ? box : null;
    fillOpeningNote(door);
    const repair = box.children.find(el=>el.textContent===t("slide_hinged"));
    assert.ok(repair);
    (lock === "door" ? door : S.walls[0]).locked = true;
    repair.dispatchEvent(new Event("click"));
    assert.equal(door.isSliding,true);
    (lock === "door" ? door : S.walls[0]).locked = false;
    repair.dispatchEvent(new Event("click"));
    assert.equal(door.isSliding,false);
  }
});

test("M12. Apply on a stale distance refreshes it before a second Apply can commit", () => {
  rectangle();
  const {dlg,fields,apply} = dialog();
  offerWallDistance(1,3);
  S.nodes[2].z = S.nodes[3].z = 350;
  apply();
  assert.equal(S.wallCons.length,0);
  assert.equal(fields("input")[0].value,"340");
  assert.ok(!dlg.closed);
  apply();
  assert.equal(S.wallCons[0].value,340);
});

test("Distance keeps competing holds until explicitly released, including on cancel and Undo", async () => {
  rectangle();
  S.walls[1].lock = true;
  S.walls[1].lockL = 300;
  for (const cancel of [true,false]) {
    const {fields,dlg,apply} = dialog();
    offerWallDistance(1,3);
    const size = fields("input")[0];
    size.value = "240";
    size.dispatchEvent(new Event("input"));
    assert.equal(dlg.actions.children.at(-1).disabled,true);
    const select = fields("button").find(b=>b.textContent?.includes("W2"));
    assert.match(select.textContent,/300/);
    select.onclick();
    assert.equal(S.sel.ref.id,2);
    const release = fields("input").find(el=>el.type==="checkbox");
    release.checked = true;
    release.onchange();
    assert.equal(S.walls[1].lock,true);
    assert.equal(S.nodes[0].z,0);
    if (cancel) dlg.close();
    else {
      assert.equal(dlg.actions.children.at(-1).disabled,false);
      apply();
      assert.equal(S.walls[1].lock,false);
      assert.equal(S.nodes[0].z,50);
      const key = Object.assign(new Event("keydown", {cancelable:true}), {key:"z",ctrlKey:true});
      window.dispatchEvent(key);
      assert.equal(key.defaultPrevented,true);
    }
    assert.equal(S.walls[1].lock,true);
    assert.equal(S.nodes[0].z,0);
  }
});

test("Square cannot apply a newly broken dimension", async () => {
  rectangle();
  S.nodes[2].x = 440;
  const {previewSquare} = await load("ui/wall_edit_actions");
  const {dlg,apply} = dialog();
  const {addRoomArea,roomAreaM2} = await load("room_cons");
  const key = geometry.detectRooms()[0].key;
  addRoomArea(key,roomAreaM2(key),"exact");
  const plan = previewSquare(1,[1,2]);
  assert.ok(plan.newlyUnresolved.length);
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  apply();
  assert.equal(S.nodes[2].x,440);
});

test("Break immediately carries a named room, its type and selection to the new boundary", async () => {
  rectangle();
  const key = geometry.detectRooms()[0].key;
  S.roomMeta[key] = {name:"East studio",type:"study",cx:200,cz:150};
  S.sel = {kind:"room",ref:key};
  const {apply} = dialog();
  breakAtSize(S.walls[0],150);
  window.dispatchEvent(new Event("pointerup"));
  await tick();
  apply();
  const next = geometry.detectRooms()[0].key;
  assert.notEqual(next,key);
  assert.equal(S.roomMeta[next]?.name,"East studio");
  assert.equal(S.roomMeta[next].type,"study");
  assert.equal(S.sel.ref,next);
});

test("Undo names a measured angle by its walls", async () => {
  rectangle();
  S.nodes[2].x = 470;
  const {addAngleDimensions,jointWarnings} = await load("constraint_engine");
  const {undo,undoSummary} = await load("history");
  const keys = jointWarnings().filter(w=>w.kind==="angle").map(w=>w.key);
  addAngleDimensions(keys);
  undo();
  const labels = undoSummary().changed.filter(o=>o.kind==="con").map(o=>o.label);
  assert.ok(labels.length);
  assert.ok(labels.every(s=>s.includes("W") && !s.includes("?")));
});

test("Creation tips retreat when an enclosure is declined, cancelled or undone", async () => {
  const {watchCreationTips} = await load("ui/creation_tips");
  let stage = "door", hidden = 0;
  watchCreationTips(window, () => stage, previous => {stage = previous; hidden++;});
  for (const event of ["planner-room-declined","plan-undo"]) {
    window.dispatchEvent(new Event(event));
    assert.equal(stage,"room");
    stage = "door";
  }
  for (const [current,previous] of [["furnish","door"],["item","furnish"]]) {
    stage = current;
    window.dispatchEvent(new Event("plan-undo"));
    assert.equal(stage,previous);
  }
  assert.equal(hidden,4);
});

test("Length preview identifies the carried door and shows both axis gaps before and after", async () => {
  rectangle();
  S.wallEditEnd = "b";
  S.openings.push({id:406,wall:3,s:145,width:90,height:205,type:"door"});
  const {fields,dlg} = dialog();
  offerWallSlide(1,330);
  await tick();
  const cells = fields("td").map(c=>c.textContent).join(" ");
  assert.match(cells,/D406/);
  assert.match(cells,/Right.*100.*100/);
  assert.match(cells,/Left.*210.*150/);
  dlg.close();
});

test("Opening inspector identifies the clear corner and shows the axis offset separately", async () => {
  rectangle();
  const {fillOpeningGaps} = await load("ui/opening_gap_fields");
  const opening = {id:406,wall:1,s:145,width:90,type:"door"};
  const fields = {o_gaps:{},o_gap1:{previousElementSibling:{}},o_gap2:{previousElementSibling:{}}};
  const lookup = document.getElementById;
  document.getElementById = id => fields[id] || lookup(id);
  try {
    fillOpeningGaps(opening);
    assert.match(fields.o_gap1.previousElementSibling.textContent,/clear/i);
    assert.match(fields.o_gap1.title,/axis.*100/i);
    assert.match(fields.o_gap2.title,/axis.*210/i);
  } finally {
    document.getElementById = lookup;
  }
});

test("Dragging a desk from search prepares the same furniture placement as a click", async () => {
  rectangle();
  const {FURN} = await load("furniture");
  const {placeFurnAt} = await load("ui/furniture_placement");
  const {setTool} = await load("interaction/mep_tools");
  const ui = new EventTarget(), canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({left:0,top:0});
  const bind = sourceFunctionText(readFileSync(new URL("../js/planner_chrome.js",import.meta.url),"utf8"),"bindLibraryDrag");
  const run = new Function("$","S","FURN","placeFurnAt","wx","wz","setTool","canEditPlan",bind+";bindLibraryDrag();");
  const {canEditPlan} = await load("state");
  S.tool = "wall";
  let armed;
  const place = (...args) => {
    armed = [S.tool,S.placeType];
    placeFurnAt(...args);
  };
  run(id=>({furnUI:ui,plan:canvas})[id],S,FURN,place,x=>x,(_,z)=>z,setTool,canEditPlan);
  const data = new Map(), transfer = {setData:(k,v)=>data.set(k,v),getData:k=>data.get(k)};
  const start = Object.assign(new Event("dragstart"),{dataTransfer:transfer});
  Object.defineProperty(start,"target",{value:{closest:()=>({dataset:{type:"desk"}})}});
  ui.dispatchEvent(start);
  canvas.dispatchEvent(Object.assign(new Event("drop"),{dataTransfer:transfer,clientX:200,clientY:150}));
  assert.deepEqual(armed,["select","desk"]);
  assert.equal(S.items.at(-1)?.type,"desk");
  assert.equal(S.placeType,null);
});

test("Hebrew start card accepts a whole value in each field and builds the typed inside dimensions", async () => {
  rectangle();
  S.walls = [];
  S.nodes = [];
  const {setLang} = await load("i18n");
  const {setStartWallLocation} = await load("wall_draw");
  const {commitRectFromTo} = await load("interaction/mep_tools");
  const {roomMeasurements} = await load("room_summary");
  const {roomSize,rectangleSize} = await load("studio_shell/first_steps");
  const {displayUnit,fmtLen} = await load("display_units");
  const {startMsg} = await load("studio_shell/start_strings");
  const source = readFileSync(new URL("../js/studio_shell/start_page.js",import.meta.url),"utf8");
  const {t} = await load("i18n");
  const {parseLen,fmtAreaM2,fmtSizeText,unitLabel} = await load("display_units");
  const run = new Function("el","displayUnit","fmtLen","startMsg","roomSize","rectangleSize","makeRoom","t","parseLen","fmtAreaM2","fmtSizeText","unitLabel","WALL_T","WALL_MIN_THICKNESS","WALL_MAX_THICKNESS","basisChoice",
    "let typed={}, START_SIZE={width:420,depth:350};"+sourceFunctionText(source,"sizeForm")+";return sizeForm()");
  const el = tag => Object.assign(new EventTarget(),{tag,children:[],append(...nodes){this.children.push(...nodes);},
    prepend(n){this.children.unshift(n);},setAttribute(){},removeAttribute(){},select(){},focus(){}});
  let size, choice;
  const basisChoice = options => (choice = options, {el:{},sync(){}});
  await setLang("he");
  try {
    const form = run(el,displayUnit,fmtLen,startMsg,roomSize,rectangleSize,v=>{size=v;},t,parseLen,fmtAreaM2,fmtSizeText,unitLabel,10,2,60,basisChoice);
    for (const [i,value] of ["400","300"].entries()) {
      const input = form.children[i].children[0];
      input.dispatchEvent(new Event("focus"));
      input.value = value;
      input.dispatchEvent(new Event("input"));
    }
    assert.equal(form.children[0].children[1].tag,"bdi");
    const [thickness,,preview] = form.children[3].children;
    const field = thickness.children[1];
    field.value = "20";
    field.dispatchEvent(new Event("input"));
    assert.match(preview.textContent,/12/);
    assert.match(preview.textContent,/440/);
    assert.doesNotMatch(preview.textContent,/cm/);
    assert.match(preview.textContent,/440 × 340/);
    assert.equal(choice.centre(),false);
    choice.choose(true);
    assert.match(preview.textContent,/380/);
    choice.choose(false);
    form.dispatchEvent(new Event("submit"));
    assert.deepEqual([size.width,size.depth,size.thickness],[400,300,20]);
    setStartWallLocation("recreate","design");
    const {setWallDrawThickness} = await load("wall_draw");
    assert.ok(setWallDrawThickness(size.thickness).ok);
    commitRectFromTo({x:0,z:0},{x:size.width,z:size.depth});
    const inside = roomMeasurements(S,geometry.detectRooms()[0]).interior;
    assert.deepEqual([inside.width,inside.depth],[400,300]);
  } finally {
    await setLang("en");
  }
});

test("A split span and the moving piece need release, the other length stays held", async () => {
  rectangle();
  const {planWallBreak} = await load("wall_solve_plan");
  const {undo} = await load("history");
  assert.ok(commitWallEdit(planWallBreak(S,{wall:1,end:"a",distance:137.5})));
  S.walls[0].lock = S.walls.at(-1).lock = true;
  const {addDistance,nodeAnchor} = await load("wall_constraints");
  const span = addDistance(nodeAnchor(0),nodeAnchor(1),400,"a");
  const {fields,dlg,apply} = dialog();
  offerWallDistance(2,4);
  const size = fields("input")[0];
  size.value = "340";
  size.dispatchEvent(new Event("input"));
  const release = () => fields("input").filter(b=>b.type==="checkbox" && !b.checked).at(-1);
  for (let i=0;i<2;i++) {
    assert.equal(dlg.actions.children.at(-1).disabled,true);
    const check = release();
    check.checked = true;
    check.onchange();
  }
  assert.equal(dlg.actions.children.at(-1).disabled,false);
  assert.equal(S.wallCons[0],span);
  apply();
  assert.equal(S.nodes[1].x,350);
  assert.equal(S.walls[0].lock,true);
  assert.equal(S.wallCons.some(c=>c.type==="dist"),false);
  undo();
  assert.equal(S.nodes[1].x,400);
  assert.equal(S.wallCons[0].value,400);
  assert.equal(S.walls[0].lock,true);
  assert.equal(S.walls.at(-1).lock,true);
});

test("Square exposes an anchored wall as a releasable hold before rotating it", async () => {
  rectangle();
  S.nodes[2].x = 440;
  const edit = {square:{node:1,walls:[1,2]}};
  const moved = planWallEdit(S,edit).nodes[0].index;
  const adjacent = S.walls.find(w=>[w.a,w.b].includes(moved) && ![1,2].includes(w.id));
  adjacent.lock = true;
  adjacent.lockL = geometry.wallGeom(adjacent).L;
  const {previewSquare} = await load("ui/wall_edit_actions");
  const {fields,dlg,apply} = dialog();
  previewSquare(1,[1,2]);
  assert.equal(dlg.actions.children.at(-1).disabled,true);
  const check = fields("input").find(c=>c.type==="checkbox");
  check.checked = true;
  check.onchange();
  assert.equal(adjacent.lock,true);
  assert.equal(dlg.actions.children.at(-1).disabled,false);
  apply();
  assert.equal(adjacent.lock,false);
  assert.ok(Math.abs(S.nodes[2].x-400)<1e-8);
});

test("M30. Angle and editing an existing distance preview other automatic lengths", () => {
  for (const angle of [false,true]) {
    rectangle();
    for (const w of S.walls) delete w.lock;
    const {dlg,fields} = dialog();
    if (!angle) assert.ok(commitWallEdit(planWallEdit(S,{offset:{wall:1,ref:3,wallFace:-1,refFace:1}})));
    const edit = angle ? {input:{id:1,angle:10,end:"b"}} : {dimension:{id:S.wallCons[0].id,value:190}};
    const before = structuredClone(S.nodes);
    const result = applyWallPlan(edit,{mode:angle?"local":"whole"});
    assert.equal(result.reason,"preview");
    assert.deepEqual(S.nodes,before);
    assert.ok(fields("td").some(td=>td.textContent.includes("W2")));
    dlg.close();
  }
});

async function resizePreview(held) {
  rectangle();
  for (const w of S.walls) delete w.lock;
  const {fields} = dialog();
  const {previewRoomResize} = await load("ui/wall_edit_actions");
  const {roomResizeCommand} = await load("commands/room_resize");
  const services = {detectRooms:geometry.detectRooms};
  const params = {roomKey:geometry.detectRooms()[0].key,width:340,depth:290};
  if (held) for (const w of [S.walls[0],S.walls[2]]) w.dimUser = 1;
  const prepared = roomResizeCommand.prepare(params,{state:S,services});
  const applied = [];
  document.body = {append(){}};
  const create = document.createElement;
  document.createElement = tag=>Object.assign(create(tag),{showModal(){},close(){},querySelector(){return null;}});
  assert.ok(previewRoomResize(params,prepared,services,next=>applied.push(next),()=>{}));
  return {fields,applied,apply:()=>fields("footer")[0].children.at(-1).onclick()};
}

test("M32. A changed depth needs a fresh preview before approval", async () => {
  const {fields,applied,apply} = await resizePreview(false);
  S.nodes[2].z = S.nodes[3].z = 320;
  apply();
  assert.equal(applied.length,0);
  assert.ok(fields("td").some(td=>td.textContent.includes("310")));
  apply();
  assert.equal(applied.length,1);
});

test("C25. Releasing both lengths keeps both comparison rows", async () => {
  const {fields} = await resizePreview(true);
  const checks = fields("input").filter(c=>c.type==="checkbox");
  assert.equal(checks.length,2);
  for (const check of checks) {
    check.checked = true;
    check.onchange();
  }
  assert.ok(fields("td").some(td=>td.textContent.includes("W1")));
  assert.ok(fields("td").some(td=>td.textContent.includes("W3")));
});

test("M30. Moving a corner previews its changing lengths, an isolated angle applies directly",()=>{
  rectangle();
  for (const w of S.walls) delete w.lock;
  const {dlg} = dialog();
  assert.equal(applyWallPlan({move:[{node:1,x:370,z:0}]}).reason,"preview");
  dlg.close();
  seed(S);
  assert.ok(applyWallPlan({input:{id:1,angle:10,end:"b"}}).ok);
});

test("M31. Many walls offers a release and drops it when the drawing changes",async()=>{
  rectangle();
  S.walls[1].dimUser = 1;
  S.sel = {kind:"wall",ref:S.walls[0]};
  const {fields,dlg} = dialog();
  const create = document.createElement;
  document.createElement = tag=>{
    const el = create(tag);
    el.querySelector = ()=>null;
    el.prepend = ()=>{};
    el.classList.toggle = ()=>{};
    el.classList.contains = ()=>false;
    el.value = "";
    return el;
  };
  document.createElementNS = (_,tag)=>document.createElement(tag);
  const {openWallBatchDialog} = await load("ui_wall_batch");
  openWallBatchDialog();
  const thickness = fields("input").find(el=>el.type==="number");
  fields("select")[1].value = "center";
  thickness.value = "20";
  thickness.dispatchEvent(new Event("input"));
  const release = fields("input").filter(el=>el.type==="checkbox").at(-1);
  assert.ok(release);
  const apply = dlg.actions.children.at(-1);
  assert.ok(apply.disabled);
  release.checked = true;
  release.dispatchEvent(new Event("change"));
  assert.equal(apply.disabled,false);
  S.nodes[2].z = 320;
  apply.dispatchEvent(new Event("click"));
  assert.equal(S.walls[0].thickness,10);
  assert.equal(S.walls[1].dimUser,1);
  assert.ok(apply.disabled);
  dlg.close();
});

test("A preview names the walls that stop being square", async () => {
  const {tiltedWalls} = await load("ui/wall_edit_actions");
  const state = { nodes: [{x:0,z:0},{x:100,z:0},{x:100,z:80}], walls: [{id:1,a:0,b:1},{id:2,a:1,b:2}] };
  assert.deepEqual(tiltedWalls({ nodes: [{ index: 0, to: {x:0,z:20} }] }, state), ["W1"]);
  assert.deepEqual(tiltedWalls({ nodes: [{ index: 2, to: {x:100,z:60} }] }, state), []);
});

async function inspectorEdit(id,value) {
  const {registerHooks} = await import("node:module");
  const hook = registerHooks({load(url,context,next){
    if (url.endsWith("/js/ui/inspector_wiring.js?fields"))
      return {format:"module",source:dialogSource(url.split("?")[0]),shortCircuit:true};
    return next(url,context);
  }});
  const {wireHistoryAndTools,wireDisplayAndPointInspector} = await import("../js/ui/inspector_wiring.js?fields");
  hook.deregister();
  const {wireWalkTogglesAndWallInputs} = await load("ui/wall_inputs");
  const history = await load("history");
  const lookup = document.getElementById, fields = new Map();
  document.getElementById = id => {
    if (id==="plan") return lookup(id);
    if (!fields.has(id)) fields.set(id,Object.assign(new EventTarget(),{
      id,value:"",style:{},classList:{add(){},remove(){},toggle(){}},querySelectorAll:()=>[],
      setAttribute(){},getAttribute(){},removeAttribute(){},closest(){},querySelector(){},dataset:{},children:[],append(){},appendChild(){}
    }));
    return fields.get(id);
  };
  try {
    wireHistoryAndTools();
    wireWalkTogglesAndWallInputs();
    wireDisplayAndPointInspector();
    rectangle();
    for (const wall of S.walls) Object.assign(wall,{loc:"face",dimSide:1,datum:"interior",lock:undefined});
    history.resetSharedDocumentHistory();
    const before = structuredClone(S.nodes);
    S.sel = id.startsWith("w_") ? {kind:"wall",ref:S.walls[0]} : {kind:"node",ref:1};
    const field = fields.get(id), ui = dialog();
    field.dispatchEvent(new Event("focus"));
    if (id === "w_len") {
      const pending = history.currentHistoryId();
      field.classList.contains = name => name === "dim-knob-live";
      for (const v of ["410", value]) {
        field.value = v;
        field.dispatchEvent(new Event("change"));
        await tick();
        assert.equal(field.value, v);
        assert.deepEqual(S.nodes, before);
        assert.equal(ui.dlg.actions.children.length, 0, "no slide dialog during the turn");
        assert.equal(history.currentHistoryId(), pending);
      }
      field.classList.contains = () => false; // Done sends one final change
    }
    field.value = value;
    field.dispatchEvent(new Event("change"));
    field.dispatchEvent(new Event("blur"));
    await tick();
    ui.apply();
    assert.notDeepEqual(S.nodes,before,id);
    if (id === "w_len") assert.equal(geometry.wallClearLength(S.walls[0]), Number(value));
    assert.ok(history.undo());
    assert.deepEqual(S.nodes,before);
    assert.equal(history.canUndo(),false);
  } finally {
    document.getElementById = lookup;
  }
}

test("the wall dial waits for Done before offering a slide, then applies once", () =>
  inspectorEdit("w_len", "420"));

for (const [id,value] of [["w_ang","10"],["nd_x","380"],["nd_z","20"]]) {
  test("C28. Inspector focus, change, blur and Apply leave one undo step for "+id,()=>inspectorEdit(id,value));
}

test("M37. A planner attachment rehomes its held item and refuses a named relation", async ()=>{
  const {commitRectFromTo} = await load("interaction/mep_tools");
  const {heldItemPosition} = await load("item_align");
  rectangle();
  const defaults = {loc:"face",dimSide:1,datum:"interior",thickness:10};
  Object.assign(S.wallDrawDefaults,defaults);
  for (const wall of S.walls) Object.assign(wall,defaults);
  S.items = [{id:50,type:"sofa",x:445,z:255,w:80,d:60,hold:{wall:2,side:-1,gap:0}}];
  const from = {x:405,z:60,host:2}, to = {x:555,z:200};
  S.wallCons = [{id:51,type:"equalLength",wall:2,ref:4}];
  for (const wall of S.walls) Object.assign(wall,{wallTypeId:"generic",phase:"new",layersReversed:false});
  const before = structuredClone(S.walls);
  assert.equal(commitRectFromTo(from,to),null);
  assert.deepEqual(S.walls,before);
  assert.match(S.notices.at(-1),/W2\/W4/);
  S.wallCons = [];
  assert.ok(commitRectFromTo(from,to));
  assert.equal(heldItemPosition(S.items[0]).z,255);
});

test("M37. An exact Break preserves a furniture station without a release",async ()=>{
  rectangle();
  for (const wall of S.walls) Object.assign(wall,{loc:"face",dimSide:1,datum:"interior",lock:true});
  S.items = [{id:50,type:"sofa",x:445,z:255,w:80,d:60,hold:{wall:2,side:-1,gap:0}}];
  const {planWallBreak} = await load("wall_solve_plan");
  const plan = planWallBreak(S,{wall:2,end:"a",distance:60});
  assert.ok(plan.ok,plan.reason);
  assert.ok(commitWallEdit(plan));
  assert.equal(S.items[0].hold.wall,plan.splitJoints[0].newWall);
});

test("C69 hand-edited Join and Dock finishes survive a whole-wall texture", async () => {
  const {fillWallZones} = await load("ui_wall_zones");
  const {selectZone,zoneEdit} = await load("wall_zones_elevation");
  const {joinedWallFinish,coverWall} = await load("wall_face_finish");
  const host = {replaceChildren(){}};
  for (const id of ["texture:1","texture:-1","paint:paper"]) {
    rectangle();
    const w = S.walls[0];
    w.finishZones = id.startsWith("texture")
      ? joinedWallFinish({...w,tex:"mat:oak_natural",texScale:83},{a:1,b:2},1,200,200).zones
      : [{id,kind:"full",side:1,tex:"mat:oak_natural",scale:83}];
    const zone = w.finishZones.find(z=>z.id===id);
    const {fields} = dialog();
    const create = document.createElement;
    document.createElement = tag => Object.assign(create(tag),{prepend(){},classList:{add(){},remove(){},toggle(){}}});
    document.querySelector = ()=>host;
    document.getElementById = key=>key==="w_zones" ? host : null;
    selectZone(w.id,zone.side,id);
    fillWallZones(w);
    const repeat = fields("input").at(-1);
    repeat.value = "115";
    repeat.dispatchEvent(new Event("change"));
    assert.equal(zone.scale,115);
    assert.notEqual(zone.id,id);
    assert.equal(zoneEdit.zone,zone.id);
    coverWall(w,"mat:white_ash",100,null);
    assert.deepEqual(w.finishZones,[zone]);
  }
});

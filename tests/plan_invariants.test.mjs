import test from "node:test";
import assert from "node:assert/strict";
import { createHistory } from "../js/edit_history.js";
import { applyFitBetween, planFitBetween } from "../js/fit_between.js";
import { createHost, createGuest } from "../js/plan_sync/replica.js";
import { invalidPlan } from "../js/plan_sync/batches.js";
import { readPlan, diffPlans, diffStates, rows, unchanged, kinds } from "../js/plan_sync/changes.js";
import { sceneDefaults } from "../js/core/spatial_project.js";
import { wallCurveGeom } from "../js/wall_curves.js";
import { ensureItemDefinition } from "../js/core/project.js";
import { prepareItemPlace, applyItemPlace } from "../js/commands/item_place.js";
import { prepareItemDuplicate, applyItemDuplicate } from "../js/commands/item_duplicate.js";
import { prepareWallDraw, applyWallDraw } from "../js/commands/wall_draw.js";
import { prepareRoomCreate, applyRoomCreate } from "../js/commands/room_create.js";
import { prepareRoomStamp, applyRoomStamp } from "../js/commands/room_stamp.js";
import { prepareCorners } from "../js/plan_sync/scene.js";
import { proposeWallFillet, proposeWallChamfer } from "../js/wall_fillet.js";
import { prepareOpeningPlace, applyOpeningPlace } from "../js/commands/opening_place.js";
import { prepareItemMove } from "../js/commands/item_move.js";
import { tabs } from "./helpers/shared_plan_app.mjs";
import { commitWallEdit, planWallEdit, wallEditSnapshot } from "../js/wall_solve_plan.js";
import { settleWallGesture } from "../js/wall_edit_proposal.js";
import { wallPoints } from "../js/wall_map.js";

function trials(label, seed, run, count = 72) {
  test(label, {timeout:5000}, () => {
    let value = seed;
    const random = n => {
      value = (Math.imul(value,1664525) + 1013904223) >>> 0;
      return Math.floor(value / 4294967296 * n);
    };
    for (let i = 0; i < count; i++) {
      try {
        run(random,i);
      } catch (error) {
        throw new Error(`seed ${seed}, case ${i}: ${error.message}`, {cause:error});
      }
    }
  });
}

function home(random, i) {
  const width = 90 + random(60);
  const length = 250 + random(150);
  const nodes = [[0,0],[0,length],[width,length],[width,0]].map(([x,z],j) => ({
    vid:"n" + j, x, z,
  }));
  const walls = [[0,1],[1,2],[2,3],[3,0]].map(([a,b],j) => ({
    id:j+1, a, b, thickness:10, height:270, lock:false,
  }));
  const bulge = (random(2) ? 1 : -1) * (2+random(9))/100;
  if (i%3 === 1) walls[0].bulge = bulge;
  if (i%3 === 2) {
    const x = -length*(1-bulge**2)/(4*bulge);
    walls[0].geometry = {type:"arc",center:{x,z:length/2},clockwise:bulge < 0};
  }
  const openings = [{id:5,wall:1,type:"door",width:65,s:70,height:205,swingDir:"R_IN"}];
  const items = [{id:6,type:"cabsys",x:width/2,z:100,w:60,d:40,h:50,elev:210,rot:0,ulayer:"k"}];
  const workspace = {activeFloor:"g",floors:[{id:"g"}],userLayers:[{id:"k",locked:false}]};
  const layers = {structure:{locked:false},furniture:{locked:false}};
  const wallCons = [{id:7,type:"dist",a:{k:"node",id:"n2",wall:3,end:"a"},
    b:{k:"node",id:"n3",wall:3,end:"b"},value:length}];
  return {nodes,walls,openings,items,workspace,layers,wallCons,roomCons:[],roomMeta:{},idc:20};
}

function fit(state, random, i) {
  const z = 20 + random(state.nodes[1].z-20);
  return {
    point:{x:state.nodes[2].x/2,z}, wallA:1, wallB:3, back:false,
    item:i%2 ? state.items[0] : undefined, depth:15+random(50),
    elevation:random(2) ? 210 : 100, height:40+random(55),
  };
}

function apply(state, options) {
  const history = createHistory({
    get:() => JSON.stringify(state),
    set:data => Object.assign(state,JSON.parse(data)),
  }).seed();
  return applyFitBetween(state,options,{history});
}

function quarter() {
  return {
    nodes:[{vid:"a",x:0,z:0},{vid:"b",x:200,z:200}],
    walls:[{id:1,a:0,b:1,height:270,thickness:10,
      geometry:{type:"arc",center:{x:0,z:200},radius:200,clockwise:false}}],
    openings:[],items:[],workspace:{activeFloor:"g",floors:[{id:"g"}]},idc:20,
  };
}

function moved(state, node, x, z) {
  const after = structuredClone(state);
  const plan = planWallEdit(after,{move:[{node,x,z}]});
  assert.ok(commitWallEdit(plan),plan.reason);
  return diffStates(state,after);
}

function checkQuarter(host) {
  const wall = rows(host.plan,"g","wall").get(1);
  const arc = wallCurveGeom(wall,rows(host.plan,"g","node"));
  assert.equal(arc.kind,"arc");
  assert.ok(Math.abs(arc.sweep-Math.PI/2)<1e-8);
}

test("concurrent endpoint edits preserve the imported quarter-circle", () => {
  const state = quarter();
  const host = createHost(readPlan(state));
  const a = host.accept({sequence:1,changes:moved(state,0,-20,0)},"a");
  const b = host.accept({sequence:1,changes:moved(state,1,220,200)},"b");
  assert.equal(a.reason,undefined);
  assert.equal(b.reason,undefined);
  checkQuarter(host);
  assert.ok(b.corrections.some(c=>c.kind==="wall"));
});

test("old records compare equal after loading, including the loader's arc spellings", async t => {
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host:app}} = await tabs(t,["host"]);
  const state = quarter();
  state.nodes = [];
  state.walls = [];
  let seed = 17071;
  for (let i=0;i<300;i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    const offset = state.nodes.length;
    const {nodes,walls} = legacy(i%spellings.length);
    walls[0].height += seed%50;
    state.nodes.push(...nodes.map(n=>({...n,vid:n.vid+i})));
    const wall = {...walls[0],id:i+1,a:offset,b:offset+1};
    if (wall.geometry?.center === 2) wall.geometry.center += offset;
    state.walls.push(wall);
  }
  state.items = [{id:310,type:"table",x:30,z:50,w:120,d:80,h:75}];
  state.markers = [{id:311,x:20,z:40}];
  state.slabOpenings = [{id:312,x:60,z:40,w:70,d:90}];
  state.annotations = [{id:313,kind:"note",x:10,z:20,text:"Desk"}];
  state.openings = [{id:314,type:"door",wall:1,s:90,width:60,height:200}];
  state.roomMeta = {"1,2":{name:"Study"}};
  state.wallCons = [{id:317,type:"horizontal",wall:12}];
  state.roomCons = [{id:318,type:"area",room:"1,2",value:20}];
  state.planVars = [{id:319,name:"span",value:200}];
  state.cabinetPresets = [{id:"kitchen",name:"Kitchen",cab:{cols:[]}}];
  state.surveyFeatures = [{id:"site-320",kind:"point",points:[{x:1,y:2,z:3}],category:"site",label:"Site"}];
  state.mep = {
    nodes:[{id:315,sys:"power",k:"outlet",x:12,z:34}],
    runs:[{id:316,sys:"power",k:"circuit",a:315,pts:[{x:12,z:34},{x:40,z:80}]}],
  };
  const saved = readPlan(state);
  await app.ui.applyData(structuredClone(state));
  const loaded = readPlan(app.S);
  for (const kind of Object.keys(kinds)) {
    assert.ok(Object.hasOwn(sceneDefaults,kind),kind);
    const raw = {id:1};
    assert.ok(unchanged(kind,raw,{...raw,...sceneDefaults[kind]}),kind);
    if (kind === "settings") continue;
    for (const [id,old] of rows(saved,"g",kind)) {
      const next = rows(loaded,"g",kind).get(id);
      if (kind === "wall") {
        const a = wallCurveGeom(old,rows(saved,"g","node"));
        const b = wallCurveGeom(next,rows(loaded,"g","node"));
        assert.equal(b.kind,a.kind,id);
        assert.ok(Math.abs(a.L-b.L)<1e-8,id);
      }
      assert.ok(unchanged(kind,old,next,rows(saved,"g","node"),rows(loaded,"g","node")),
        JSON.stringify({kind,old,next}));
    }
  }
  const roundTrip = app.ui.serialize();
  await app.ui.applyData(roundTrip);
  const again = readPlan(app.S);
  for (const kind of Object.keys(kinds)) {
    for (const [id,old] of rows(loaded,"g",kind)) {
      assert.ok(unchanged(kind,old,rows(again,"g",kind).get(id)),kind);
    }
  }
});


test("undo restores the curve between the current endpoints", () => {
  const state = quarter();
  const host = createHost(readPlan(state));
  const line = structuredClone(state);
  delete line.walls[0].geometry;
  const straight = host.accept({sequence:1,changes:diffStates(state,line)},"a");
  assert.equal(straight.reason,undefined);
  assert.equal(host.accept({sequence:1,changes:moved(line,1,220,200)},"b").reason,undefined);
  const undo = host.accept({sequence:2,changes:[{undo:straight.token}]},"a");
  assert.equal(undo.reason,undefined);
  checkQuarter(host);
});

test("redo restores an added centre arc after a later endpoint edit and journal reload", () => {
  const state = quarter();
  const line = structuredClone(state);
  delete line.walls[0].geometry;
  const first = createHost(readPlan(line));
  const add = first.accept({sequence:1,changes:diffStates(line,state)},"a");
  assert.equal(add.reason,undefined);
  assert.equal(first.accept({sequence:2,changes:[{undo:add.token}]},"a").reason,undefined);
  assert.equal(first.accept({sequence:1,changes:moved(line,1,220,200)},"b").reason,undefined);
  const peer = createGuest(first.plan,first.rev,"a",undefined,first.snapshot());
  const batch = {sequence:3,changes:[{undo:add.token,redo:true}]};
  assert.equal(peer.submit(batch).reason,undefined);
  const redo = first.accept(batch,"a");
  assert.equal(redo.reason,undefined);
  checkQuarter(first);
  assert.ok(peer.receive(redo));
  assert.deepEqual(peer.live,first.plan);
});

function copiedOption(state, active, saved) {
  const copy = structuredClone(state);
  const {workspace, layers, ...scene} = copy;
  workspace.designOption = {active,main:"A",order:[{id:"A",name:"A"},{id:"B",name:"B"}]};
  workspace.floors[0].scene = scene;
  workspace.designOptions = [{id:saved,activeFloor:"g",floors:structuredClone(workspace.floors)}];
  return {...state,workspace};
}

test("a pinned built-in table and a locked layer survive option creation and switching", () => {
  for (const local of [false,true]) {
    for (const pin of [true,false]) {
      const state = quarter();
      state.items = [{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,locked:pin,ulayer:"blue"}];
      state.workspace.userLayers = [{id:"blue",locked:!pin}];
      ensureItemDefinition(state,state.items[0]);
      const host = createHost(readPlan(state));
      const b = copiedOption(state,"B","A");
      const a = copiedOption(state,"A","B");
      const create = host.accept({sequence:1,baseRev:0,changes:diffStates(state,b)},"a",{local});
      assert.equal(create.reason,undefined);
      const swap = host.accept({sequence:2,baseRev:1,changes:diffStates(b,a)},"a",{local});
      assert.equal(swap.reason,undefined);
    }
  }
});

test("actual option capture and reload preserve pinned records and detect an edit during a switch", async t => {
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host:app}} = await tabs(t,["host"]);
  const options = await app.load("design_options");
  const state = quarter();
  state.items = [{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,locked:true,ulayer:"blue"}];
  state.walls[0].locked = true;
  state.openings = [{id:3,type:"door",width:80,s:80,height:205,wall:1,locked:true}];
  await app.ui.applyData(state);
  app.S.workspace.userLayers = [{id:"blue",locked:true}];
  const initial = readPlan(app.S);
  const host = createHost(initial);
  const id = options.createOption("B");
  assert.ok(id);
  const created = readPlan(app.S,initial);
  assert.equal(host.accept({sequence:1,baseRev:0,changes:diffPlans(initial,created)},"a").reason,undefined);
  assert.ok(await options.switchOption("option-1"));
  const switched = readPlan(app.S,created);
  app.S.items[0].x++;
  const tampered = readPlan(app.S,created);
  assert.equal(host.accept({sequence:2,baseRev:1,changes:diffPlans(created,tampered)},"a").reason,"locked");
  assert.equal(host.accept({sequence:3,baseRev:1,changes:diffPlans(created,switched)},"a").reason,undefined);
  assert.deepEqual(host.plan.get("g"),initial.get("g"));
});

test("locked destinations prevent new fits, placements and copies before preview", () => {
  const state = home(()=>0,0);
  state.layers.furniture.sub = {kitchen:{locked:true}};
  const options = {...fit(state,()=>0,0),point:{x:45,z:242.5},depth:45};
  const plan = planFitBetween(state,options);
  assert.equal(plan.reason,"locked");
  assert.equal(plan.usableDepth,undefined);
  assert.equal(apply(state,{...options,depth:15}).reason,"locked");
  const env = {state,itemCatalog:{cabsys:{w:60,d:40,h:50}}};
  const params = {type:"cabsys",x:45,z:120};
  assert.equal(prepareItemPlace(params,env).reason,"locked");
  assert.equal(prepareItemDuplicate({sourceIds:[6]},env).reason,"locked");
  state.layers.furniture.sub.kitchen.locked = false;
  state.workspace.userLayers[0].locked = true;
  assert.equal(planFitBetween(state,{...options,ulayer:"k"}).reason,"locked");
  assert.equal(prepareItemPlace({...params,ulayer:"k"},env).reason,"locked");
  const prepared = prepareItemPlace(params,env);
  env.services = {createItem:()=>({...state.items[0],id:9})};
  assert.equal(applyItemPlace(prepared.plan,env).reason,"locked");
});

test("structure locks cover new walls, rooms and openings on a locked host layer", () => {
  const state = home(()=>0,0);
  const env = {state};
  const params = {from:{x:0,z:0},to:{x:300,z:300}};
  state.layers.structure.locked = true;
  assert.equal(prepareWallDraw(params,env).ok,false);
  assert.equal(prepareRoomCreate(params,env).ok,false);
  state.layers.structure.locked = false;
  state.workspace.userLayers[0].locked = true;
  state.walls[1].ulayer = "k";
  assert.equal(prepareOpeningPlace({wallId:2,type:"door",width:60,s:45},env).ok,false);
});

test("a move without a browser permission service still respects the shared layer rule", () => {
  const state = home(()=>0,0);
  state.workspace.userLayers[0].locked = true;
  assert.equal(prepareItemMove({itemId:6,x:44,z:115},{state}).ok,false);
});

test("a mixed bulge and centre stays consistent when concurrent edits meet", () => {
  const state = quarter();
  const geometry = state.walls[0].geometry;
  geometry.bulge = Math.tan(Math.PI/8);
  const host = createHost(readPlan(state));
  const a = host.accept({sequence:1,changes:moved(state,0,-20,0)},"a");
  const b = host.accept({sequence:1,changes:moved(state,1,220,200)},"b");
  assert.equal(a.reason,undefined);
  assert.equal(b.reason,undefined);
  const wall = structuredClone(rows(host.plan,"g","wall").get(1));
  delete wall.geometry.bulge;
  assert.equal(wallCurveGeom(wall,rows(host.plan,"g","node")).kind,"arc");
});

test("undoing either concurrent endpoint keeps the other edit and the arc", () => {
  for (const author of ["a","b"]) {
    const state = quarter();
    const host = createHost(readPlan(state));
    const a = host.accept({sequence:1,changes:moved(state,0,-20,0)},"a");
    const b = host.accept({sequence:1,changes:moved(state,1,220,200)},"b");
    const token = author === "a" ? a.token : b.token;
    const undo = host.accept({sequence:2,changes:[{undo:token}]},author);
    assert.equal(undo.reason,undefined);
    checkQuarter(host);
    assert.equal(rows(host.plan,"g","node").get("a").x,author === "a" ? 0 : -20);
    assert.equal(rows(host.plan,"g","node").get("b").x,author === "b" ? 200 : 220);
    const redo = host.accept({sequence:3,changes:[{undo:token,redo:true}]},author);
    assert.equal(redo.reason,undefined);
    checkQuarter(host);
  }
});

test("a zero bulge straightens the shared wall without changing legacy centre decoding", () => {
  const state = quarter();
  const legacy = structuredClone(state.walls[0]);
  legacy.geometry.bulge = 0;
  assert.equal(wallCurveGeom(legacy,state.nodes).kind,"arc");
  const host = createHost(readPlan(state));
  const after = structuredClone(state);
  after.walls[0].geometry.bulge = 0;
  const packet = host.accept({sequence:1,changes:diffStates(state,after)},"a");
  assert.equal(packet.reason,undefined);
  const wall = rows(host.plan,"g","wall").get(1);
  assert.equal(wallCurveGeom(wall,rows(host.plan,"g","node")).kind,"line");
  assert.equal(host.accept({sequence:2,changes:[{undo:packet.token}]},"a").reason,undefined);
  checkQuarter(host);
});

trials("a. every successful fit and suggestion can be applied", 21321, (random,i) => {
  const state = home(random,i);
  const options = fit(state,random,i);
  const plan = planFitBetween(state,options);
  const candidates = [];
  if (plan.ok) candidates.push(options);
  if (plan.usableDepth) candidates.push({...options,depth:plan.usableDepth});
  if (plan.toward) candidates.push({...options,point:plan.toward});
  for (const candidate of candidates) {
    const copy = structuredClone(state);
    assert.ok(planFitBetween(copy,candidate).ok);
    const applied = apply(copy,candidate);
    assert.ok(applied.ok,applied.reason);
  }
});

trials("b. wall preview samples and fitted cabinet poses equal the committed geometry", 73192, (random,i) => {
  const state = home(random,i);
  const options = fit(state,random,i);
  const preview = planFitBetween(state,options);
  if (preview.ok) {
    const copy = structuredClone(state);
    assert.ok(apply(copy,options).ok);
    const fitted = options.item ? copy.items[0] : copy.items.at(-1);
    for (const key of ["x","z","w","d","h","elev","rot"]) assert.equal(fitted[key],preview[key],key);
  }
  const node = state.nodes[1];
  const edit = {move:[{node:1,x:random(31)-15,z:node.z+random(31)-15}]};
  const plan = planWallEdit(state,edit);
  assert.ok(plan.ok,plan.reason);
  const nodes = state.nodes.slice();
  for (const change of plan.nodes) nodes[change.index] = change.to;
  const points = (wall,list) => wallPoints(wall,list).map(({x,z}) => [x,z]);
  const samples = plan.walls.map(w => points(w.to,nodes));
  assert.ok(commitWallEdit(plan));
  for (const [j,w] of plan.walls.entries()) {
    const wall = state.walls.find(v => v.id === w.id);
    assert.deepEqual(samples[j],points(wall,state.nodes));
  }
});

trials("c. manual locks protect shared writes, wall edits and fits", 12039, (random,i) => {
  const state = home(random,i);
  const item = state.items[0];
  const door = state.openings[0];
  const lock = random(8);
  if (lock === 0) item.locked = true;
  if (lock === 1) state.workspace.userLayers[0].locked = true;
  if (lock === 2) state.layers.furniture.locked = true;
  if (lock === 3) door.locked = true;
  if (lock === 4) state.layers.structure.locked = true;
  if (lock === 5) state.walls[0].locked = true;
  if (lock === 6) {
    door.ulayer = "k";
    state.workspace.userLayers[0].locked = true;
  }
  if (lock === 7) state.nodes[0].locked = true;
  const before = readPlan(state);
  const host = createHost(before);
  const after = structuredClone(state);
  if (lock < 3) {
    after.items[0].x++;
    const options = {...fit(state,random,i),item};
    assert.equal(planFitBetween(state,options).reason,"locked");
    assert.equal(apply(state,options).reason,"locked");
    const held = structuredClone(state);
    held.items[0].hold = {wall:1,side:-1,gap:0};
    const original = structuredClone(held.items[0]);
    const plan = planWallEdit(held,{move:[{node:1,x:5,z:held.nodes[1].z}]});
    if (commitWallEdit(plan)) assert.deepEqual(held.items[0],original);
  } else if (lock === 3 || lock === 6) {
    after.openings.pop();
  } else {
    after.nodes[0].x++;
    const plan = planWallEdit(state,{move:[{node:0,x:1,z:0}]});
    assert.equal(commitWallEdit(plan),false);
  }
  const result = host.accept({sequence:1,changes:diffStates(state,after)},"a");
  assert.ok(result.reason);
  assert.deepEqual(host.plan,before);
  assert.deepEqual(readPlan(state),before);
});

trials("d. every accepted shared edit survives undo and redo", 45280, (random,i) => {
  const state = home(random,i);
  const after = structuredClone(state);
  const choice = random(12);
  if (choice === 0) after.openings.pop();
  if (choice === 1) after.openings[0].s += random(30)+1;
  if (choice === 2) after.openings[0].locked = true;
  if (choice === 3) after.items[0].locked = true;
  if (choice === 4) after.items[0].z += random(20)+1;
  if (choice === 5) after.workspace.userLayers[0].locked = true;
  if (choice === 6) after.walls[0].bulge = 0.2;
  if (choice === 7) {
    delete after.walls[0].geometry;
    delete after.walls[0].bulge;
    after.walls[0].height++;
  }
  if (choice === 8) {
    const target = {node:1,x:random(20)+1,z:state.nodes[1].z};
    const plan = planWallEdit(after,{move:[target]});
    assert.ok(commitWallEdit(plan),plan.reason);
  }
  if (choice === 9) {
    after.items[0].x++;
    after.workspace.userLayers[0].locked = true;
  }
  if (choice === 10) {
    const scene = {nodes:state.nodes,walls:state.walls,openings:state.openings};
    state.workspace.designOptions = [{id:"B",floors:[{id:"g",scene:structuredClone(scene)}]}];
    after.workspace.designOptions = structuredClone(state.workspace.designOptions);
    after.workspace.designOptions[0].floors[0].scene.openings[0].s++;
    after.workspace.designOptions[0].floors[0].scene.openings[0].locked = true;
  }
  if (choice === 11) {
    const scene = {nodes:after.nodes,walls:after.walls,openings:after.openings};
    scene.openings[0].locked = true;
    after.workspace.designOptions = [{id:"B",floors:[{id:"g",scene}]}];
    after.openings = structuredClone(state.openings);
  }
  const before = readPlan(state);
  const host = createHost(before);
  const accepted = host.accept({sequence:1,changes:diffStates(state,after)},"a");
  assert.equal(accepted.reason,undefined);
  const saved = host.plan;
  const undo = accepted.token;
  assert.ok(undo);
  const back = host.accept({sequence:2,changes:[{undo}]},"a");
  assert.equal(back.reason,undefined);
  assert.deepEqual(host.plan,before);
  const forward = host.accept({sequence:3,changes:[{undo,redo:true}]},"a");
  assert.equal(forward.reason,undefined);
  assert.deepEqual(host.plan,saved);
});

trials("e. ordinary corner drags preserve the requested endpoint", 28136, (random,i) => {
  const state = home(random,i);
  const original = wallEditSnapshot(state);
  const node = state.nodes[1];
  const target = {x:random(41)-20,z:node.z+random(41)-20};
  Object.assign(node,target);
  const local = settleWallGesture(state,original);
  assert.ok(local?.ok,local?.reason);
  assert.deepEqual({x:node.x,z:node.z},target);
  assert.deepEqual(state.nodes[0],original.nodes[0]);
  assert.deepEqual(state.nodes[2],original.nodes[2]);
  assert.deepEqual(state.nodes[3],original.nodes[3]);
});

function furnished(random,i) {
  const state = home(random,i);
  const {items,workspace} = state;
  const table = {id:8,type:"table",w:120,d:70,h:75,x:360,z:40,rot:0,ulayer:"k"};
  const custom = {id:9,type:"custom-chair",w:30,d:30,h:40,x:360,z:40,rot:0,
    on:8,elev:75,definitionId:"custom-1"};
  items.push(table,custom);
  ensureItemDefinition(state,table);
  ensureItemDefinition(state,custom);
  if (i%2) ensureItemDefinition(state,items[0]);
  if (i%4) {
    const scene = {nodes:structuredClone(state.nodes),walls:structuredClone(state.walls),
      instances:structuredClone(items),openings:structuredClone(state.openings)};
    workspace.floors.push({id:"upper",scene:i%2 ? {spatial:scene} : scene});
  }
  return state;
}

function lockRandomly(state,random) {
  const {workspace,layers} = state;
  const locked = () => random(3) === 0;
  workspace.userLayers[0].locked = locked();
  layers.structure.locked = locked();
  layers.furniture.locked = locked();
  layers.furniture.sub = {kitchen:{locked:locked()},furniture:{locked:locked()},other:{locked:locked()}};
  for (const row of [...state.items,...state.openings,...state.walls,...state.nodes]) {
    if (locked()) row.locked = true;
    if (locked()) row.ulayer = "k";
  }
}

trials("f. concurrent endpoints preserve sweep and converge on both peers", 482197, (random,i) => {
  const state = furnished(random,i);
  const initial = readPlan(state);
  const host = createHost(initial);
  const arc = wallCurveGeom(state.walls[0],state.nodes);
  const peers = ["a","b"].map(name=>createGuest(initial,0,name));
  const edits = [0,1].map(node=>{
    const old = state.nodes[node];
    const changes = moved(state,node,random(21)-10,old.z+(node ? 1 : -1)*(random(10)+1));
    const batch = {sequence:1,baseRev:0,changes};
    const result = peers[node].submit(batch,{local:true});
    assert.equal(result.reason,undefined);
    return batch;
  });
  const first = random(2);
  for (const n of [first,1-first]) {
    const packet = host.accept(edits[n],n ? "b" : "a");
    assert.equal(packet.reason,undefined);
    for (const peer of peers) assert.ok(peer.receive(packet));
  }
  assert.equal(invalidPlan(host.plan),undefined);
  const result = wallCurveGeom(rows(host.plan,"g","wall").get(1),rows(host.plan,"g","node"));
  assert.equal(result.kind,arc.kind);
  if (arc.kind === "arc") assert.ok(Math.abs(result.sweep-arc.sweep)<1e-8);
  for (const peer of peers) assert.deepEqual(peer.live,host.plan);
}, 300);

trials("g. options preserve every locked record through create, switch, rename and delete", 50127, (random,i) => {
  const state = furnished(random,i);
  lockRandomly(state,random);
  const initial = readPlan(state);
  const host = createHost(initial);
  const b = copiedOption(state,"B","A");
  const a = copiedOption(state,"A","B");
  const rename = structuredClone(a);
  rename.workspace.designOption.order[1].name = "New name";
  let previous = state;
  for (const next of [b,a,rename,state]) {
    const batch = {sequence:host.rev+1,baseRev:host.rev,changes:diffStates(previous,next)};
    const packet = host.accept(batch,"a",{local:i%2===0});
    assert.equal(packet.reason,undefined);
    for (const floor of state.workspace.floors) assert.deepEqual(host.plan.get(floor.id),initial.get(floor.id));
    previous = next;
  }
  assert.deepEqual(host.plan,initial);
}, 300);

trials("h. locally accepted creation commands are accepted by the host", 87013, (random,i) => {
  const state = furnished(random,i);
  lockRandomly(state,random);
  const after = structuredClone(state);
  const env = {state:after,itemCatalog:{table:{w:100,d:60,h:75},cabsys:{w:60,d:40,h:50},
    "custom-chair":{w:30,d:30,h:40}}};
  const ulayer = random(2) ? "k" : undefined;
  const type = ["table","custom-chair","cabsys"][random(3)];
  const params = {type,x:560,z:60,ulayer};
  const choice = i%4;
  let result;
  if (choice === 0) {
    result = apply(after,{...fit(after,random,0),ulayer});
  } else if (choice === 1) {
    const prepared = prepareItemPlace(params,env);
    result = prepared.ok ? applyItemPlace(prepared.plan,env) : prepared;
  } else if (choice === 2) {
    const prepared = prepareItemDuplicate({sourceIds:[8,9]},env);
    result = prepared.ok ? applyItemDuplicate(prepared.plan,env) : prepared;
  } else {
    const prepared = prepareOpeningPlace({wallId:3,type:"door",s:90,ulayer},env);
    result = prepared.ok ? applyOpeningPlace(prepared.plan,env) : prepared;
  }
  if (result.ok) {
    const host = createHost(readPlan(state));
    const packet = host.accept({sequence:1,changes:diffStates(state,after)},"a");
    assert.equal(packet.reason,undefined);
    assert.equal(invalidPlan(host.plan),undefined);
  }
}, 300);

function send(host, changes, author = "a") {
  const result = host.accept({sequence:host.rev+1,baseRev:host.rev,changes},author);
  assert.equal(result.reason,undefined);
  return result.token;
}

function measured(host, floor = "g") {
  return wallCurveGeom(rows(host.plan,floor,"wall").get(1),rows(host.plan,floor,"node"));
}

const spellings = [
  {geometry:{type:"arc",center:{x:0,z:200},radius:200,bulge:0}},
  {curve:{c:{x:0,y:200},r:200,cw:false,bulge:0}},
  {centerX:0,centerZ:200,radius:200,bulge:0},
  {cx:0,cz:200,r:200,direction:"ccw"},
  {center:{x:0,z:200},clockwise:false},
  {curve:{kind:"circularArc",radius:200,sweepAngle:Math.PI/2}},
  {geometry:{r:200,direction:"counterclockwise"}},
  {bulge:Math.tan(Math.PI/8)},
  {geometry:{bulge:Math.tan(Math.PI/8),center:{x:0,z:200},radius:200}},
  {curve:{bulge:String(Math.tan(Math.PI/8))}},
  {geometry:{center:2,bulge:0}},
  {geometry:{type:"line",sweep:Math.PI/2}},
  {geometry:{type:"line",radius:0}},
  {curve:{bulge:0,sweepAngle:1}},
  {sweep:1,bulge:0},
  {geometry:{type:"line",center:{x:3,z:4},radius:10}},
  {geometry:{type:"arc",center:{x:0,z:200},direction:"clockwise",bulge:0}},
  {geometry:{c:{x:0,z:200},cw:true,largeArc:true}},
  {curve:{centerX:200,centerZ:0,r:200,direction:"cw"}},
  {geometry:{type:"circulararc",center:{x:200,y:0},direction:"anticlockwise"}},
  {radius:200,curveType:"arc",sweep:-Math.PI/2},
  {geometryType:"arc",r:200,largeArc:true},
  {curve:{kind:"arc",bulge:-Math.tan(Math.PI/8)}},
  {curve:{center:{x:0,z:200},radius:200,bulge:0},sweepAngle:Math.PI/2},
  {geometry:{type:"line",sweep:1,radius:0,bulge:0}},
  {radius:0,curveType:"arc",center:{x:0,z:200}},
  {curve:{type:"line",sweepAngle:-1,bulge:0}},
];

function legacy(i) {
  const state = quarter();
  delete state.walls[0].geometry;
  Object.assign(state.walls[0],structuredClone(spellings[i%spellings.length]));
  state.nodes.push({vid:"c",x:0,z:200});
  return state;
}

trials("i. height edits and Undo preserve the exact measured path", 518, (random,i) => {
  const state = legacy(i);
  const next = structuredClone(state);
  next.walls[0].height += 1+random(50);
  const host = createHost(readPlan(state));
  const shape = measured(host);
  const token = send(host,diffStates(state,next));
  assert.deepEqual(measured(host),shape);
  send(host,[{undo:token}]);
  assert.deepEqual(measured(host),shape);
}, 300);

const legacyArcs = spellings.map((_,i)=>legacy(i)).filter(state=>
  wallCurveGeom(state.walls[0],state.nodes).kind === "arc");

trials("j. two options, concurrent endpoints and consecutive Undo", 372, (random,i) => {
  const state = copiedOption(legacyArcs[i%legacyArcs.length],"A","B");
  const host = createHost(readPlan(state));
  const initial = measured(host);
  const a = send(host,moved(state,0,-1-random(20),0));
  const b = send(host,moved(state,1,201+random(20),200),"b");
  for (const [token,author] of [[null,"a"],[a,"a"],[b,"b"]]) {
    if (token) send(host,[{undo:token}],author);
    assert.equal(measured(host).kind,"arc");
    assert.ok(Math.abs(measured(host).sweep-initial.sweep)<1e-8);
  }
  assert.deepEqual(measured(host),initial);
}, 300);

trials("k. delete and restore walls, floors and options after a layer lock", 491, (random,i) => {
  const state = legacy(i);
  state.walls[0].ulayer = "k";
  state.workspace.userLayers = [{id:"k",locked:false}];
  const floor = i%3 === 1 ? "upper" : "g";
  if (floor === "upper") {
    state.workspace.floors.push({id:floor,scene:{
      nodes:structuredClone(state.nodes),walls:structuredClone(state.walls),
      items:[{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,ulayer:"k"}],
    }});
  }
  if (i%3 === 2) {
    state.items = [{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,ulayer:"k"}];
    state.workspace = copiedOption(state,"A","B").workspace;
    state.workspace.designOptions[0].floors[0].scene.items[0].x += 1+random(90);
  }
  const after = structuredClone(state);
  if (i%3 === 0) after.walls = [];
  if (i%3 === 1) after.workspace.floors.pop();
  if (i%3 === 2) {
    delete after.workspace.designOption;
    delete after.workspace.designOptions;
  }
  const host = createHost(readPlan(state));
  const shape = measured(host,floor);
  const records = host.plan.get(floor);
  const saved = rows(host.plan,null,"workspace").get("workspace").designOptions;
  const token = send(host,diffStates(state,after));
  const locked = structuredClone(after);
  locked.workspace.userLayers[0].locked = true;
  send(host,diffStates(after,locked),"b");
  send(host,[{undo:token}]);
  assert.equal(rows(host.plan,null,"workspace").get("workspace").userLayers[0].locked,true);
  assert.deepEqual(measured(host,floor),shape);
  if (floor === "upper") assert.deepEqual(host.plan.get(floor),records);
  assert.deepEqual(rows(host.plan,null,"workspace").get("workspace").designOptions,saved);
}, 900);

test("an active third copy cannot hide an edit to a pinned table", () => {
  const state = quarter();
  state.items = [{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,locked:true}];
  const before = copiedOption(state,"B","A");
  const next = structuredClone(before);
  next.workspace.designOptions.push(copiedOption(state,"A","B").workspace.designOptions[0]);
  next.workspace.designOption.order.push({id:"C",name:"C"});
  next.workspace.designOption.active = "C";
  next.items[0].x = 80;
  const host = createHost(readPlan(before));
  assert.equal(host.accept({sequence:1,baseRev:0,changes:diffStates(before,next)},"a").reason,"locked");
});

test("a locked wall switches between drawn and loaded defaults", () => {
  const state = quarter();
  delete state.walls[0].geometry;
  state.layers = {structure:{locked:true}};
  const before = copiedOption(state,"B","A");
  const next = copiedOption(state,"A","B");
  next.walls[0] = {...next.walls[0],locked:false};
  send(createHost(readPlan(before)),diffStates(before,next));
});

trials("l. landings preflight the entire command and agree with the host", 987, (random,i) => {
  const state = quarter();
  state.nodes[1] = {vid:"b",x:400,z:0};
  state.walls[0] = {id:1,a:0,b:1,thickness:10,height:270,ulayer:"k"};
  state.workspace.userLayers = [{id:"k",locked:i%2===0}];
  state.roomMeta = {};
  const x = 60+random(100);
  const params = {from:{x,z:0},to:{x:x+200,z:200}};
  const commands = [
    [prepareRoomCreate,applyRoomCreate,params],
    [prepareWallDraw,applyWallDraw,{from:params.to,to:params.from}],
    [prepareRoomStamp,applyRoomStamp,{preset:"bedroom",x:x+100,z:100,w:190,d:190,dock:false,grid:false}],
  ];
  const [prepare,commit,input] = commands[i%3];
  const after = structuredClone(state);
  const env = {state:after};
  const result = prepare(input,env);
  if (i%2===0) {
    assert.equal(result.ok,false);
    assert.deepEqual(after,state);
    after.workspace.userLayers[0].locked = false;
    const ready = prepare(input,env);
    assert.ok(ready.ok);
    after.workspace.userLayers[0].locked = true;
    assert.equal(commit(ready.plan,env).ok,false);
    assert.deepEqual(after,state);
    return;
  }
  assert.ok(result.ok,result.reason);
  assert.ok(commit(result.plan,env).ok);
  prepareCorners(after,()=>after.idc++);
  send(createHost(readPlan(state)),diffStates(state,after));
}, 900);

test("Undo restores a saved zero bulge arc on an inactive floor", () => {
  const state = quarter();
  state.workspace.floors.push({id:"upper",scene:legacy(0)});
  const host = createHost(readPlan(state));
  const before = measured(host,"upper");
  const token = send(host,diffStates(state,quarter()));
  send(host,[{undo:token}]);
  assert.deepEqual(measured(host,"upper"),before);
});

test("the repaired wall remains the current journal record in an option", () => {
  const state = copiedOption(legacy(8),"A","B");
  const host = createHost(readPlan(state));
  const a = send(host,moved(state,0,-20,0));
  const b = send(host,moved(state,1,220,200),"b");
  send(host,[{undo:a}]);
  send(host,[{undo:b}],"b");
  checkQuarter(host);
});

test("a deleted option with its own layout can return after locking its layer", () => {
  const state = quarter();
  state.workspace.userLayers = [{id:"k",locked:true}];
  state.items = [{id:2,type:"table",x:30,z:50,w:120,d:80,h:75,ulayer:"k"}];
  const before = copiedOption(state,"A","B");
  before.workspace.designOptions[0].floors[0].scene.items[0].x = 120;
  const host = createHost(readPlan(before));
  const token = send(host,diffStates(before,state));
  send(host,[{undo:token}]);
  assert.deepEqual(host.plan,readPlan(before));
});

test("an authored zero bulge straightens an arc, but not its restoration", () => {
  const state = quarter();
  const host = createHost(readPlan(state));
  const next = structuredClone(state);
  next.walls[0].geometry.bulge = 0;
  const token = send(host,diffStates(state,next));
  assert.equal(measured(host).kind,"line");
  send(host,[{undo:token}]);
  checkQuarter(host);
});

test("the scene loader and option comparison agree on a drawn wall", async t => {
  t.mock.method(globalThis,"setInterval",()=>0);
  const {apps:{host:app}} = await tabs(t,["host"]);
  const options = await app.load("design_options");
  const state = quarter();
  state.walls = [];
  await app.ui.applyData(state);
  const prepared = prepareWallDraw({from:{x:0,z:0},to:{x:400,z:0}},{state:app.S});
  assert.ok(applyWallDraw(prepared.plan,{state:app.S}).ok);
  app.S.nodes.at(-1).vid = "new";
  const engine = await app.load("constraint_engine");
  engine.captureLock(app.S.walls[0]);
  app.S.layers.structure.locked = true;
  const host = createHost(readPlan(app.S));
  assert.ok(options.createOption("B"));
  send(host,diffPlans(host.plan,readPlan(app.S)));
  assert.ok(await options.switchOption("option-1"));
  send(host,diffPlans(host.plan,readPlan(app.S)));
});

trials("m. corner trims, crossings and shared endpoints respect manual locks", 381, (random,i) => {
  const state = quarter();
  state.nodes[1] = {vid:"b",x:400,z:0};
  state.nodes.push({vid:"c",x:400,z:300});
  state.walls[0] = {id:1,a:0,b:1,thickness:10,height:270,ulayer:"blue"};
  state.walls.push({id:2,a:1,b:2,thickness:10,height:270});
  state.workspace.userLayers = [{id:"blue",locked:i%2===0}];
  state.walls[0].locked = i%2===1;
  const before = structuredClone(state);
  const x = 50 + random(250);
  const crossing = {from:{x,z:-100},to:{x,z:100}};
  assert.equal(prepareWallDraw(crossing,{state}).ok,false);
  const trim = i%3 ? proposeWallFillet : proposeWallChamfer;
  assert.equal(trim(state,...state.walls,20+random(40)).ok,false);
  assert.deepEqual(state,before);
  const join = {from:{x:0,z:0},to:{x:0,z:100}};
  const result = prepareWallDraw(join,{state});
  assert.ok(result.ok,result.reason);
  assert.ok(applyWallDraw(result.plan,{state}).ok);
  prepareCorners(state,()=>state.idc++);
  send(createHost(readPlan(before)),diffStates(before,state));
}, 300);

test("switching to a stored arc does not straighten its existing zero bulge", () => {
  const before = copiedOption(legacy(11),"B","A");
  const next = copiedOption(legacy(0),"A","B");
  before.workspace.designOptions = structuredClone(copiedOption(legacy(0),"B","A").workspace.designOptions);
  next.workspace.designOptions = structuredClone(copiedOption(legacy(11),"A","B").workspace.designOptions);
  const host = createHost(readPlan(before));
  const token = send(host,diffStates(before,next));
  checkQuarter(host);
  send(host,[{undo:token}]);
  assert.equal(measured(host).kind,"line");
  send(host,[{undo:token,redo:true}]);
  checkQuarter(host);
});

test("undoing only a height preserves a later author's curve", () => {
  const state = copiedOption(legacy(8),"A","B");
  const host = createHost(readPlan(state));
  const taller = structuredClone(state);
  taller.walls[0].height++;
  const height = send(host,diffStates(state,taller));
  const changed = structuredClone(taller);
  changed.walls[0].geometry = {type:"arc",bulge:0.25,center:{x:0,z:200},radius:200};
  send(host,diffStates(taller,changed),"b");
  const before = measured(host);
  send(host,[{undo:height}]);
  assert.deepEqual(measured(host),before);
});

test("a removed straight wall stays straight when another author moves an endpoint", () => {
  const state = legacy(11);
  state.walls[0].geometry = {type:"line",radius:100};
  const host = createHost(readPlan(state));
  const removed = structuredClone(state);
  removed.walls = [];
  const token = send(host,diffStates(state,removed));
  const moved = structuredClone(removed);
  moved.nodes[1].x = 100;
  moved.nodes[1].z = 100;
  send(host,diffStates(removed,moved),"b");
  send(host,[{undo:token}]);
  assert.equal(measured(host).kind,"line");
});

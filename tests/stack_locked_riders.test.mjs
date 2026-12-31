import { dragStopOf, noteDragStop } from "../js/drag_stop.js";
import { stackDropElevation, canTranslateAssembly, constrainStackElevation } from "../js/item_surface_limits.js";
import { wallSnapSegments } from "../js/item_orient.js";
import { prepareWallDrag, resolveItemDrag } from "../js/item_wall_snap.js";
import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createHistory } from "../js/edit_history.js";
import { itemVSpan } from "../js/furniture.js";
import { categoryState } from "../js/item_categories.js";
import { readPlan, diffPlans } from "../js/plan_sync/changes.js";
import {
  attach, carryChildren, descendantsOf, detach, findSupport, inLockedStack, normalizeStacks, orphanChildren,
  refreshSupport, releaseLockedRiders, reseat, rotateWith, selectedStackRoots, topOf, withStackIndex,
} from "../js/stack.js";
import { S, canEditPlan } from "../js/state.js";
import { cutStairVoidAbove, syncStairVoids } from "../js/stair_floors.js";
import { configureFloorIO } from "../js/floors.js";
import { keepItem, keepScene } from "../js/item_keep_scene.js";
import { reseatKept } from "../js/item_keep_plan.js";
import { refLocked } from "../js/user_layers.js";
import { plannerOwnsShortcut, plannerShortcutKey } from "../js/ui/keyboard_input.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";

const interactionDeclarationNames = [
  "applyRemove",
  "applyResolvedItemTranslation",
  "finishPlanItemDrag",
  "armDragProxy",
  "moveItemTo",
  "resolveFloorItemDrag",
  "moveOneItem",
  "moveRoomItems",
  "rotateRoomEdit",
  "normalizedRotation",
  "supportChanges",
  "commitItemPlacement",
  "afterPlacementCommandBatch",
  "drag3DItemElev",
  "wirePlanListeners",
];
const interactionDeclarationTexts = moduleFunctionTexts("js/interaction.js", interactionDeclarationNames);
const interactionDeclarations = new Map(interactionDeclarationNames.map((name, index) => [name, interactionDeclarationTexts[index]]));
const [applySmartChoiceSource, replaceMarkerItemSource] = moduleFunctionTexts("js/ui.js", ["applySmartChoice", "replaceMarkerItem"]);

const readEdit = (name, env) => runInNewContext(`(${interactionDeclarations.get(name)})`, env);
const noop = () => {};

test("a 32-piece drop settles once after placement and excludes locked roots", () => {
  const roots = Array.from({length:33},(_,i) => ({id:i+1,locked:i===32}));
  const calls = [], final = [], released = new Set();
  let treeRefreshes = 0;
  const finish = readEdit("finishPlanItemDrag", {
    S:{ itemSnapWall:null,items:roots }, inLockedStack:it=>it.locked,
    finalizeItemPlacement(it,options) { assert.equal(options.deferKeeps,true); final.push(it.id); },
    syncStairVoids:()=>false, fillProps:noop, refreshTree() { treeRefreshes++; },
    settleGroupKeeps(list) { calls.push(list.map(it=>it.id)); assert.equal(final.length,32); return []; },
    broadcastItemDrag(list,detached) { assert.deepEqual(list.map(it=>it.id),final); assert.equal(detached,released); }
  });
  finish({kind:"items",refs:roots},released);
  assert.equal(calls.length,1); assert.deepEqual(calls[0],final);
  assert.equal(treeRefreshes,1);
});

test("selected and dependent stairs recut the upper floor at their final kept poses", () => {
  const stair = (id, x) => ({ id, type:"stairs", x, z:150, w:100, d:250, h:300, rot:0 });
  const selected = stair(71,100), dependent = stair(72,400), chair = {id:73,type:"chair"};
  const carried = { ...stair(74,425),on:dependent.id };
  S.items = [selected,dependent,chair,carried]; S.slabOpenings = []; S.itemSnapWall = null;
  S.nodes = [{x:0,z:0},{x:0,z:600}]; S.walls = [{id:51,a:0,b:1,thickness:10,height:330}];
  S.openings=[]; S.roomMeta={};
  selected.keep = [{axis:{x:-1,z:0},ref:{kind:"wall",id:51,side:-1},value:95}];
  dependent.keep = [{axis:{x:-1,z:0},ref:{kind:"item",id:selected.id},value:200}];
  S.workspace = { activeFloor:"ground", floors:[
    {id:"ground",elevation:0,scene:{}},{id:"upper",elevation:300,scene:{slabOpenings:[]}}
  ] };
  configureFloorIO({sceneObject:()=>({items:S.items,slabOpenings:S.slabOpenings}),applyData:()=>true});
  for (const it of [selected,dependent,carried]) cutStairVoidAbove(it);
  const holes = () => S.workspace.floors[1].scene.slabOpenings.map(h => [h.stairsId,h.x,h.z]);
  assert.deepEqual(holes(),[[71,100,150],[72,400,150],[74,425,150]]);
  selected.x = 135;
  const finalized = [], finish = readEdit("finishPlanItemDrag", {
    S, inLockedStack:()=>false, broadcastItemDrag:noop, fillProps:noop, refreshTree:noop, render2D:noop, syncStairVoids,
    descendantsOf,withStackIndex,
    finalizeItemPlacement(it,opt) { assert.equal(opt.deferKeeps,true); finalized.push(it); },
    settleGroupKeeps(roots) {
      assert.deepEqual(finalized,[selected,chair]);
      return reseatKept(S.items,{scene:keepScene,me:keepItem,move(it,d) {
        it.x+=d.dx; it.z+=d.dz; carryChildren(it,d.dx,d.dz);
      }},{only:roots.map(it=>it.id)}).moved;
    },
  });
  finish({kind:"items",refs:[selected,chair]},new Set());
  assert.deepEqual(holes(),[selected,dependent,carried].map(it=>[it.id,it.x,it.z]));
  assert.ok(Math.abs(selected.x-150)<1e-7 && Math.abs(dependent.x-450)<1e-7 && Math.abs(carried.x-475)<1e-7);
});

test("visible physical tabletop determines saved support and height at a round edge", () => {
  S.snapObj = true; S.roomMeta = {}; S.walls = []; S.nodes = [];
  S.workspace = { userLayers: [{ id:"stands", vis:"show" }] };
  const table = {id:20,type:"roundTable",x:100,z:100,w:100,d:100,h:75,rot:0,ulayer:"stands"};
  const plant = {id:21,type:"plant",x:134,z:134,w:12,d:12,h:30,rot:0};
  S.items = [table,plant];
  assert.equal(findSupport(plant,134,134),table);
  assert.equal(findSupport(plant,136,136),null); // inside the bounding box, outside the tabletop
  attach(plant,table);
  const save = () => JSON.parse(JSON.stringify(plant));
  const mounted = save();
  assert.equal(mounted.on,20); assert.equal(mounted.elev,topOf(table));
  S.workspace.userLayers[0].vis = "hide";
  assert.equal(findSupport(plant,134,134),table);
  plant.x=136; plant.z=136; assert.equal(refreshSupport(plant),true);
  assert.equal(save().on,undefined); assert.equal(save().elev,undefined);
  assert.equal(findSupport(plant,134,134),null);
  S.workspace.userLayers[0].vis = "ghost";
  assert.equal(findSupport(plant,134,134),null);
  S.workspace.userLayers[0].vis = "show"; S.workspace.userLayers[0].locked = true;
  assert.equal(findSupport(plant,134,134),null);
  S.workspace.userLayers[0].locked = false;
  assert.equal(findSupport(plant,134,134),table);
});

test("indexed group ancestry matches a scan and updates immediately on detach or reattachment", () => {
  const {table,lamp,box} = fixture();
  const chairs = Array.from({length:902},(_,i)=>({ id:10+i,type:"chair",x:5*i,z:150,w:40,d:45,h:80 }));
  S.items = [...chairs,table,lamp,box];
  const selected = [...chairs.slice(0,160),table,box];
  const roots = selectedStackRoots(selected);
  assert.equal(roots.length,161);
  const baseline = selected.map(it => inLockedStack(it));
  withStackIndex(() => {
    assert.deepEqual(selectedStackRoots(selected),roots);
    assert.deepEqual(selected.map(it => inLockedStack(it)),baseline);
    detach(lamp);
    assert.ok(selectedStackRoots(selected).includes(box));
    attach(lamp,table);
    assert.deepEqual(selectedStackRoots(selected),roots);
    lamp.locked = true;
    assert.equal(inLockedStack(box),true);
    const released = releaseLockedRiders(table);
    assert.deepEqual(released,[lamp]);
    assert.equal(lamp.on,undefined); assert.equal(box.on,lamp.id);
  });
  assert.ok(selectedStackRoots(selected).includes(box));
});

function fixture() {
  S.workspace = { userLayers: [{ id: "fixtures", locked: true }] };
  S.snapObj = true;
  categoryState("lighting").locked = false;
  const table = { id: 1, type: "table", x: 100, z: 100, w: 120, d: 80, h: 75, rot: 0 };
  const lamp = { id: 2, type: "tableLamp", x: 110, z: 100, w: 22, d: 22, h: 40, rot: 30 };
  const box = { id: 3, type: "box", x: 110, z: 100, w: 12, d: 12, h: 10, rot: 10 };
  S.items = [table, lamp, box];
  attach(lamp, table);
  attach(box, lamp);
  return { table, lamp, box };
}

const pose = it => [it.x, it.z, it.rot, it.elev];
const edits = {
  translation(table) {
    table.x += 20;
    table.z += 10;
    carryChildren(table, 20, 10);
  },
  rotation(table) {
    table.rot += 90;
    rotateWith(table, 90);
  },
  height(table) {
    table.h += 30;
    reseat(table);
  },
  deletion(table) {
    S.items = S.items.filter(it => it !== table);
    orphanChildren(null);
  },
};

for (const [name, edit] of Object.entries(edits)) {
  test(`locked lamp and its rider stay put during host ${name}`, () => {
    const { table, lamp, box } = fixture();
    lamp.locked = true;
    const lampBefore = pose(lamp), boxBefore = pose(box);
    assert.deepEqual(releaseLockedRiders(table), [lamp]);
    edit(table);
    assert.equal(lamp.on, undefined);
    assert.deepEqual(pose(lamp), lampBefore);
    assert.equal(itemVSpan(lamp).lo, lampBefore[3]);
    assert.equal(box.on, lamp.id);
    assert.deepEqual(pose(box), boxBefore);
  });
}

test("unlocked stacks still translate, rotate, reseat, and drop with their host", () => {
  const { table, lamp, box } = fixture();
  assert.deepEqual(releaseLockedRiders(table), []);
  edits.translation(table);
  assert.deepEqual([lamp.x, lamp.z, box.x, box.z], [130, 110, 130, 110]);
  edits.rotation(table);
  assert.deepEqual([lamp.x, lamp.z, lamp.rot, box.x, box.z, box.rot], [120, 120, 120, 120, 120, 100]);
  const oldHeight = lamp.elev;
  edits.height(table);
  assert.notEqual(lamp.elev, oldHeight);
  assert.equal(lamp.elev, topOf(table));
  assert.equal(box.elev, topOf(lamp));
  edits.deletion(table);
  assert.equal(lamp.on, undefined);
  assert.equal(lamp.elev, undefined);
  assert.equal(box.on, lamp.id);
  assert.equal(box.elev, topOf(lamp));
});

test("release finds deep user-layer locks and stops at a category-locked rider", () => {
  const { table, lamp, box } = fixture();
  box.ulayer = "fixtures";
  assert.deepEqual(releaseLockedRiders(new Set([table, lamp])), [box]);
  assert.equal(box.on, undefined);
  assert.equal(lamp.on, table.id);
  attach(box, lamp);
  categoryState("lighting").locked = true;
  assert.deepEqual(releaseLockedRiders([lamp]), []);
  assert.deepEqual(releaseLockedRiders([table, lamp]), [lamp]);
  assert.equal(box.on, lamp.id);
  const height = lamp.elev;
  normalizeStacks();
  assert.equal(lamp.elev, height);
  assert.equal(lamp.on, undefined);
  assert.equal(box.on, lamp.id);
});

test("stack traversal skips a locked branch even when the caller forgot to release it", () => {
  const { table, lamp, box } = fixture();
  lamp.locked = true;
  const lampBefore = pose(lamp), boxBefore = pose(box);
  assert.deepEqual(descendantsOf(table), []);
  assert.deepEqual(carryChildren(table, 5, 5), []);
  assert.deepEqual(rotateWith(table, 90), []);
  edits.height(table);
  assert.equal(lamp.on, table.id);
  assert.deepEqual(pose(lamp), lampBefore);
  assert.deepEqual(pose(box), boxBefore);
  edits.deletion(table);
  assert.equal(lamp.on, undefined);
  assert.deepEqual(pose(lamp), lampBefore);
  assert.equal(box.on, lamp.id);
  assert.deepEqual(pose(box), boxBefore);
});

test("orphan fallback protects a locked rider below an unlocked orphan", () => {
  const { table, lamp, box } = fixture();
  box.locked = true;
  const boxBefore = pose(box);
  edits.deletion(table);
  assert.equal(lamp.elev, undefined);
  assert.equal(box.on, undefined);
  assert.deepEqual(pose(box), boxBefore);
});

test("releasing a legacy rider with no stored elevation preserves its rendered mount height", () => {
  const { table, lamp } = fixture();
  lamp.locked = true;
  delete lamp.elev;
  const height = itemVSpan(lamp).lo;
  releaseLockedRiders(table);
  assert.ok(Number.isFinite(lamp.elev));
  assert.equal(lamp.elev, height);
});

test("support search excludes a locked branch and keeps excluding it after release", () => {
  const { table, lamp, box } = fixture();
  const moved = { ...table, id: 4 };
  lamp.ulayer = "fixtures";
  const released = new Set();
  assert.equal(findSupport(moved, lamp.x, lamp.z, released), table);
  releaseLockedRiders(table, released);
  delete lamp.ulayer;
  assert.equal(findSupport(moved, lamp.x, lamp.z), box);
  assert.equal(findSupport(moved, lamp.x, lamp.z, released), table);
});

function floorDragEnv(overrides) {
  const env = {
    S, refLocked, releaseLockedRiders, findSupport, topOf, descendantsOf, carryChildren,
    stackAttach: attach, stackDetach: detach, stackReseat: reseat, rotateWith,
    stackDropElevation, itemVSpan, wallSnapSegments, prepareWallDrag, wallPlaneDrag: () => false, applyAutoFace: () => 0, flashSnap: noop, touchItem3D: noop, wallSnapMemo: null, noteDragStop,
    ...overrides,
  };
  env.applyResolvedItemTranslation = readEdit("applyResolvedItemTranslation", env);
  env.moveOneItem = readEdit("moveOneItem", env);
  return env;
}

test("moveItemTo keeps half centimetres with Snap off or Alt and returns a blocked gap even without movement", t => {
  const { nodes, walls, snapObj, orientHold } = S;
  t.after(() => Object.assign(S, { nodes, walls, snapObj, orientHold }));
  fixture();
  const item = { id: 1, type: "cabsys", x: -52.5, z: 40, rot: 0, w: 85, d: 45, h: 50, elev: 210, cab: {} };
  S.items = [item];
  S.nodes = [-5, 83].flatMap(x => [{ x, z: 0 }, { x, z: 200 }]);
  S.walls = [{ id: 1, a: 0, b: 1, thickness: 10 }, { id: 2, a: 2, b: 3, thickness: 10 }];
  const env = floorDragEnv({
    resolveItemDrag, orientMode: () => "hung", snapMul: () => 1, dragAim: () => null,
    wallSnapPrev: () => null, alignItem: (x, z) => ({ x, z }), commitPending: noop,
  });
  env.resolveFloorItemDrag = readEdit("resolveFloorItemDrag", env);
  const drag = readEdit("moveItemTo", env);
  for (const alt of [false, true]) {
    S.snapObj = alt;
    S.orientHold = alt;
    item.x = -52.5;
    const blocked = drag(item, 39, 40);
    assert.equal(item.x, -52.5);
    assert.deepEqual([blocked.reason, blocked.gap, blocked.need], ["gap", 78, 85]);
    assert.equal(dragStopOf(item).gap, 78);
    S.nodes[2].x = S.nodes[3].x = 90;
    assert.equal(drag(item, 42.5, 40).blocked, false);
    assert.equal(item.x, 42.5);
    S.nodes[2].x = S.nodes[3].x = 83;
  }
});

test("plan drag releases on the first changed snap and excludes the released branch on later frames", () => {
  const { table, lamp, box } = fixture();
  categoryState("lighting").locked = true;
  S.action = "item";
  S.sel = { kind: "item", ref: table };
  let proxy;
  const armDragProxy = readEdit("armDragProxy", {
    S, proxyNodes: null, itemProxyArmed: false, descendantsOf,
    setDragProxy: sel => { assert.equal(lamp.on, undefined); proxy = sel; },
  });
  const released = new Set(), before = pose(lamp);
  let target = { x: table.x, z: table.z }, historyCaptured = false;
  const drag = readEdit("moveItemTo", floorDragEnv({
    resolveFloorItemDrag: () => target,
    commitPending() {
      if (!historyCaptured) assert.equal(lamp.on, table.id);
      historyCaptured = true;
    },
  }));
  const frame = () => drag(table, lamp.x, lamp.z, { released, onMove: () => armDragProxy(true) });
  armDragProxy();
  frame();
  assert.equal(lamp.on, table.id);
  assert.equal(proxy, undefined);
  assert.equal(historyCaptured, false);
  target = { x: lamp.x, z: lamp.z };
  frame();
  assert.equal(table.x, lamp.x);
  assert.equal(table.on, undefined);
  assert.equal(lamp.on, undefined);
  assert.equal(box.on, lamp.id);
  assert.equal(proxy, S.sel);
  categoryState("lighting").locked = false;
  target = { x: lamp.x + 2, z: lamp.z };
  frame();
  assert.equal(table.on, undefined);
  assert.deepEqual([...released], [lamp]);
  assert.deepEqual(pose(lamp), before);
});

test("room translation and rotation leave locked branches at their original poses", () => {
  for (const mode of ["drag", "rotate"]) {
    const { table, lamp, box } = fixture();
    lamp.ulayer = "fixtures";
    const locked = { ...table, id: 4, x: 60, locked: true };
    S.items.push(locked);
    S.sel = { kind: "room", ref: "room" };
    const before = [lamp, box, locked].map(pose);
    const tableBefore = pose(table);
    if (mode === "drag") {
      const env = { inLockedStack, releaseLockedRiders, interactionLocals: { releasedRiders: new Set() } };
      const move = readEdit("moveRoomItems", env);
      const room = { items: S.items.map(it => ({ it, x: it.x, z: it.z })) };
      move(room, 0, 0);
      assert.equal(lamp.on, table.id);
      move(room, 20, 30);
      move(room, 30, 40);
      assert.deepEqual([...env.interactionLocals.releasedRiders], [lamp]);
    } else {
      readEdit("rotateRoomEdit", {
        S, roomByKey: () => ({ cx: 80, cz: 80, nidx: [] }), itemsInRoom: () => S.items,
        canDrag: () => true, detectRooms: () => [], refLocked,
        inLockedStack, releaseLockedRiders, normalizedRotation: x => x % 360,
        pushHistory: () => assert.equal(lamp.on, table.id), fillProps: noop, render2D: noop,
      })(90);
    }
    assert.notDeepEqual(pose(table), tableBefore);
    assert.equal(lamp.on, undefined);
    assert.equal(box.on, lamp.id);
    assert.deepEqual([lamp, box, locked].map(pose), before);
  }
});

test("rotation leaves the corners of locked neighboring rooms unchanged", () => {
  const room = { key: "moving", nidx: [0,1,2,3], cx: 50, cz: 50 };
  const neighbor = { key: "fixed", nidx: [1,4,5,2] };
  const nodes = [{x:0,z:0}, {x:100,z:0}, {x:100,z:100}, {x:0,z:100}];
  const state = { nodes, walls: [], sel: { kind:"room", ref:room.key }, roomMeta: { fixed:{locked:true} } };
  const rotate = readEdit("rotateRoomEdit", { S:state, roomByKey:()=>room, canDrag:()=>!state.roomMeta.moving?.locked,
    detectRooms:()=>[room,neighbor], itemsInRoom:()=>[], normalizedRotation:x=>x%360,
    releaseLockedRiders:noop, pushHistory:noop, fillProps:noop, render2D:noop });
  const before = structuredClone(nodes);
  rotate(15);
  assert.deepEqual(nodes,before);
  state.roomMeta = { moving:{locked:true} };
  rotate(15);
  assert.deepEqual(nodes,before);
  state.roomMeta = {};
  rotate(15);
  assert.notDeepEqual(nodes,before);
});

test("AI moves retain locked riders on a no-op and report them on a real pose change", () => {
  for (const batch of [false, true]) {
    const { table, lamp, box } = fixture();
    lamp.ulayer = "fixtures";
    const before = pose(lamp);
    const env = floorDragEnv({ finalizeItemPlacement: noop, syncStairVoids: noop });
    env.normalizedRotation = readEdit("normalizedRotation", env);
    env.supportChanges = readEdit("supportChanges", env);
    const commandEnv = { services: { canPlaceItem: () => true } };
    if (batch) {
      Object.assign(commandEnv, {
        placementBatchItems: new Set([table]), placementMovedItems: new Set(), placementReleasedRiders: new Set(),
      });
    }
    const commit = readEdit("commitItemPlacement", env);
    const afterBatch = readEdit("afterPlacementCommandBatch", env);
    assert.deepEqual([...commit(table, { x: table.x, z: table.z }, commandEnv).changedIds], [table.id]);
    afterBatch([], commandEnv);
    assert.equal(lamp.on, table.id);
    assert.deepEqual([...commit(table, { x: lamp.x, z: lamp.z }, commandEnv).changedIds], [table.id, lamp.id]);
    afterBatch([], commandEnv);
    assert.equal(table.on, undefined);
    assert.equal(lamp.on, undefined);
    assert.equal(box.on, lamp.id);
    assert.deepEqual(pose(lamp), before);
  }
});

test("item drag broadcasts send the released rider's cleared link and preserved height", () => {
  const { table, lamp, box } = fixture();
  lamp.locked = true;
  const before = readPlan(S), start = pose(lamp);
  releaseLockedRiders(table);
  const changes = diffPlans(before, readPlan(S));
  assert.ok(changes.some(c => c.id===lamp.id && c.field==="on" && c.now==null));
  assert.deepEqual(pose(lamp),start);
  assert.equal(box.on, lamp.id);
});

test("3D lift releases the locked branch and updates only the pieces that moved", () => {
  const { table, lamp, box } = fixture();
  lamp.locked = true;
  const extra = { ...box, id: 4 };
  S.items.push(extra);
  attach(extra, table);
  const lampBefore = pose(lamp), boxBefore = pose(box), updated = [];
  const drag = readEdit("drag3DItemElev", {
    canEditPlan,
    constrainStackElevation, refLocked, itemVSpan, releaseLockedRiders, descendantsOf, stackDetach: detach, stackReseat: reseat,
    released3DRiders: new Set(),
    itemDragged3D: false, render2D: noop, touchItem3D: it => updated.push(it),
    commitPending: () => assert.equal(lamp.on, table.id),
  });
  drag(table, itemVSpan(table).lo);
  assert.equal(lamp.on, table.id);
  assert.deepEqual(updated, []);
  drag(table, 30);
  assert.equal(table.elev, 30);
  assert.equal(extra.elev, topOf(table));
  assert.equal(lamp.on, undefined);
  assert.deepEqual(pose(lamp), lampBefore);
  assert.equal(box.on, lamp.id);
  assert.deepEqual(pose(box), boxBefore);
  assert.deepEqual(updated, [table, extra]);
});

test("a rejected resize proposal keeps the stack and an accepted choice can be undone", () => {
  const { table, lamp } = fixture();
  table.cab = {};
  lamp.locked = true;
  const before = pose(lamp), height = table.h;
  const history = createHistory({
    get: () => JSON.stringify(S.items),
    set: snapshot => { S.items = JSON.parse(snapshot); },
  }).seed();
  const applyChoice = runInNewContext(`(${applySmartChoiceSource})`, {
    S, canEditPlan, refLocked, releaseLockedRiders, finishSmartDimension: noop, offerCabinetFix: noop,
    beginHistory: () => history.begin(), cancelPending: () => history.cancel(), commitPending: () => history.commit(),
    applyCabinetDimension(_state, item, result) {
      assert.equal(lamp.on, table.id);
      if (!result.accepted) return null;
      item.h = height + 30;
      return { ok: true };
    },
  });
  let closed = false;
  const dialog = { close: () => { closed = true; } };
  applyChoice(table, "height", { accepted: false }, "alternative", dialog);
  assert.equal(history.undo(), false);
  assert.equal(lamp.on, table.id);
  assert.equal(closed, false);
  applyChoice(table, "height", { accepted: true }, "alternative", dialog);
  assert.equal(table.h, height + 30);
  assert.equal(lamp.on, undefined);
  assert.deepEqual(pose(lamp), before);
  assert.equal(closed, true);
  assert.equal(history.undo(), true);
  assert.equal(S.items[0].h, height);
  assert.equal(S.items[1].on, table.id);
});

test("failed marker replacement restores the old item and its stack", () => {
  const { table, lamp, box } = fixture();
  lamp.locked = true;
  const marker = { id: 5, x: table.x, z: table.z, itemId: table.id };
  S.markers = [marker];
  const snapshot = () => JSON.stringify({ items: S.items, markers: S.markers });
  const before = snapshot();
  const history = createHistory({ get: snapshot, set: saved => Object.assign(S, JSON.parse(saved)) }).seed();
  const replace = runInNewContext(`(${replaceMarkerItemSource})`, {
    S, canEditPlan, FURN: { chair: {} }, fin: Number.isFinite, cancelPending: noop,
    applyRemove: readEdit("applyRemove", {
      S, canEditPlan, refLocked, releaseLockedRiders, orphanChildren, leaveEditorsOf: noop, removeStairVoids: noop,
    }),
    releaseLockedRiders, orphanChildren, select: sel => { S.sel = sel; },
    beginHistoryTransaction: () => history.begin(),
    commitHistoryTransaction: () => history.commit(),
    abortHistoryTransaction: () => assert.equal(history.abort(), true),
    placeOnMarker() {
      assert.equal(S.items.includes(table), false);
      assert.equal(lamp.on, undefined);
      assert.equal(box.on, lamp.id);
      return null;
    },
  });
  assert.equal(replace(marker, "chair", table), null);
  assert.equal(snapshot(), before);
  assert.equal(history.undo(), false);
  assert.equal(S.sel.ref, S.markers[0]);
});

test("undoing a table nudge restores its lamp's support link", () => {
  const { table, lamp } = fixture();
  lamp.locked = true;
  const before = pose(lamp);
  S.sel = { kind: "item", ref: table };
  const history = createHistory({
    get: () => JSON.stringify(S.items),
    set: snapshot => { S.items = JSON.parse(snapshot); },
  }).seed();
  let keydown;
  readEdit("wirePlanListeners", {
    S, canEditPlan, refLocked, canTranslateAssembly, inLockedStack, releaseLockedRiders, carryChildren, refreshSupport,
    plannerOwnsShortcut, plannerShortcutKey,
    canDrag: sel => !refLocked(sel.ref), touchItem3D: noop, syncStairVoids: noop, broadcastItemDrag: noop,
    interactionLocals: { modelerKeyboardOwnsInput: () => false },
    plan: { addEventListener: noop },
    window: { addEventListener: (_, fn) => { keydown = fn; } },
    document: { addEventListener: noop, activeElement: { tagName: "BODY" } },
    isWalk: () => false, isElevation: () => false, hudKeydown: () => false, gripModeKey: () => false,
    pushHistory: () => history.push("Nudge"), releaseIfMoved: noop, fillProps: noop, render2D: noop,
  })();
  keydown({ key: "ArrowRight", preventDefault: noop });
  assert.equal(table.x, 102);
  assert.equal(lamp.on, undefined);
  assert.deepEqual(pose(lamp), before);
  assert.equal(history.undo(), true);
  assert.equal(S.items[0].x, 100);
  assert.equal(S.items[1].on, table.id);
  assert.deepEqual(pose(S.items[1]), before);
});

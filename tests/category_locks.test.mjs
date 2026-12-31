import { canTranslateAssembly, fitItemToSurfaces, surfaceTurnPosition } from "../js/item_surface_limits.js";
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { runInNewContext } from "node:vm";
import { detectRoomCycles, detectRooms, hiddenSets, itemsInRoom, roomByKey, usedNodes } from "../js/geometry.js";
import { categoryState, itemCategory, itemCategoryLocked } from "../js/item_categories.js";
import { canDrag, isLayerLocked, layerOf, layerRank, resetLayers } from "../js/layers.js";
import { carryChildren, inLockedStack, orphanChildren, refreshSupport, releaseLockedRiders, rotateWith } from "../js/stack.js";
import { wallPhase } from "../js/wall_types.js";
import { S, canEditPlan, validateDraftTargets } from "../js/state.js";
import { createHistory } from "../js/edit_history.js";
import { removeStairVoids } from "../js/stair_floors.js";
import { slabOpenings, removeSlabOpening } from "../js/slab_openings.js";
import { captureTextureMisses } from "../js/texture_dependencies.js";
import { itemUserUnpickable, itemUserVis, refLocked, userLayerOf } from "../js/user_layers.js";
import { plannerOwnsShortcut, plannerShortcutKey } from "../js/ui/keyboard_input.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const noop = () => {};
const interaction = moduleSource("js/interaction.js");
const readFunction = (src, name, env) => runInNewContext(`(${sourceFunctionText(src, name)})`, env);
const applyRemove = readFunction(interaction, "applyRemove", {
  S, canEditPlan, refLocked, orphanChildren, releaseLockedRiders, removeStairVoids, leaveEditorsOf: noop,
});

beforeEach(() => {
  resetLayers();
  Object.assign(S, {
    items: [], nodes: [], walls: [], openings: [], roomMeta: {}, sel: null,
    workspace: { userLayers: [] }, dirty3D: false,
  });
});

function item(type = "floorLamp", id = type) {
  const it = { id, type, x: 100, z: 100, w: 60, d: 40, rot: 0 };
  S.items.push(it);
  S.sel = { kind: "item", ref: it };
  return it;
}

test("a viewer cannot delete an opening through its tree row", () => {
  S.workspace.role = "viewer";
  const opening = { id: 1, w: 100, d: 200 };
  S.slabOpenings = [opening];
  let snapshots = 0, broadcasts = 0;
  const element = () => ({ children: [], appendChild(child) { this.children.push(child); } });
  const body = element();
  const append = readFunction(moduleSource("js/ui_tree.js"), "appendVoidsGroup", {
    S, canEditPlan, slabOpenings, removeSlabOpening, document: { createElement: element },
    t: key => key, voidDisplayName: noop, pushHistory: () => snapshots++,
    broadcastPlanOp: () => broadcasts++, refreshTree: noop, render2D: noop,
  });
  append(body);
  body.children[1].children[1].onclick({ stopPropagation: noop });
  assert.deepEqual(S.slabOpenings, [opening]);
  assert.deepEqual([snapshots, broadcasts], [0, 0]);
});

test("a history jump rechecks permission after a role change", () => {
  let value = 1;
  const history = createHistory({ get: () => value, set: v => { value = v; }, canNavigate: canEditPlan });
  history.push("edit");
  const earlier = history.position();
  value = 2;
  history.push("edit again");
  S.workspace.role = "viewer";
  assert.equal(history.jump(earlier), false);
  assert.equal(value, 2);
});

test("tree deletion removes a flight's bound upstairs opening and detaches its rider", () => {
  const flight = item("stairs", 1);
  const rider = item("tableLamp", 2);
  rider.on = flight.id;
  const other = { id: 4 };
  S.workspace.activeFloor = "ground";
  S.workspace.floors = [
    { id: "ground", scene: {} },
    { id: "upper", scene: { slabOpenings: [{ id: 3, stairsId: 1, stairsFloorId: "ground" }, other] } },
  ];
  const del = readFunction(moduleSource("js/ui_tree.js"), "deleteItem", {
    S, canEditPlan, refLocked, applyRemove,
    pushHistory: noop, select: noop, refreshTree: noop, render2D: noop,
  });
  del(flight);
  assert.deepEqual(S.workspace.floors[1].scene.slabOpenings, [other]);
  assert.deepEqual(S.items, [rider]);
  assert.equal(rider.on, undefined);
});

test("tree deletion refuses a group-locked item before touching history or the selection", () => {
  const lamp = item();
  let snapshots = 0;
  const del = readFunction(moduleSource("js/ui_tree.js"), "deleteItem", {
    S, canEditPlan, refLocked, applyRemove, pushHistory: () => snapshots++,
    select: sel => { S.sel = sel; }, refreshTree: noop, render2D: noop,
  });
  categoryState("lighting").locked = true;
  del(lamp);
  assert.equal(snapshots, 0);
  assert.deepEqual(S.items, [lamp]);
  assert.equal(S.sel.ref, lamp);
  assert.equal(S.dirty3D, false);
  categoryState("lighting").locked = false;
  del(lamp);
  assert.equal(snapshots, 1);
  assert.deepEqual(S.items, []);
  assert.equal(S.sel, null);
});

test("deleting a room keeps its group-locked lamp at the same position", () => {
  S.nodes = [[0, 0], [300, 0], [300, 300], [0, 300]].map(([x, z]) => ({ x, z }));
  S.walls = S.nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 12 }));
  const table = item("table");
  const lamp = item("tableLamp");
  Object.assign(lamp, { on: table.id, elev: 80 });
  const [room] = detectRooms();
  assert.deepEqual(itemsInRoom(room), [table, lamp]);
  const deleteRoom = readFunction(interaction, "removeRoom", {
    S, canEditPlan, roomByKey, detectRoomCycles, validateDraftTargets, wallPhase, wallById: id => S.walls.find(w => w.id === id), itemsInRoom, refLocked, applyRemove,
    afterWallEdit: (_,notify)=>notify(),
    pushHistory: noop, detachNodesFromWalls: noop, pruneCons: noop,
    refreshTree: noop, render2D: noop, flash: noop, t: key => key,
  });
  categoryState("lighting").locked = true;
  assert.equal(deleteRoom(room.key), true);
  assert.deepEqual(S.items, [lamp]);
  assert.deepEqual([lamp.x, lamp.z, lamp.elev], [100, 100, 80]);
  assert.equal(lamp.on, undefined);
  assert.equal(S.sel.ref, lamp);
  assert.equal(S.walls.length, 0);
});

test("arrow nudges and keyboard rotation refuse group-locked items before taking history", () => {
  const lamp = item();
  let keydown;
  let snapshots = 0;
  const interactionLocals = { modelerKeyboardOwnsInput: () => false };
  const turnItem = readFunction(moduleSource("js/ui.js"), "turnItem", {
    fitItemToSurfaces, surfaceTurnPosition, refLocked, releaseLockedRiders, rotateWith, markManualRot: noop, syncStairVoids: noop, touchItem3D: noop,
  });
  readFunction(interaction, "wirePlanListeners", {
    S, canEditPlan, refLocked, canTranslateAssembly, canDrag, inLockedStack, interactionLocals, carryChildren, refreshSupport, releaseLockedRiders, turnItem,
    plannerOwnsShortcut, plannerShortcutKey,
    plan: { addEventListener: noop },
    window: { addEventListener: (_, handler) => { keydown = handler; } },
    document: { addEventListener: noop, activeElement: { tagName: "BODY" } },
    isWalk: () => false, isElevation: () => false, hudKeydown: () => false, gripModeKey: () => false,
    pushHistory: () => snapshots++, rotStep: () => 15,
    releaseIfMoved: noop, fillProps: noop, render2D: noop,
    touchItem3D: noop, syncStairVoids: noop, broadcastItemDrag: noop,
  })();
  const press = (key, code) => keydown({ key, code, preventDefault: noop });
  const lighting = categoryState("lighting");
  lighting.locked = true;
  press("ArrowRight");
  press("ר", "KeyR");
  assert.deepEqual([lamp.x, lamp.rot, snapshots], [100, 0, 0]);
  assert.equal(interactionLocals.nudgeT, undefined);

  const other = item("tableLamp");
  S.sel = { kind: "items", refs: [lamp, other] };
  press("ArrowRight");
  assert.deepEqual([lamp.x, other.x, snapshots], [100, 100, 0]);
  const seat = item("chair");
  lamp.on = seat.id;
  S.sel = { kind: "items", refs: [lamp, seat] };
  press("ArrowRight");
  assert.deepEqual([lamp.x, seat.x, snapshots], [100, 102, 1]);

  S.sel = { kind: "item", ref: lamp };
  interactionLocals.nudgeT = 0;
  lighting.locked = false;
  press("ArrowRight");
  press("ר", "KeyR");
  assert.deepEqual([lamp.x, lamp.rot, snapshots], [102, 15, 3]);
});

test("single and multi-item rotation respect group locks", async () => {
  const lamp = item();
  let snapshots = 0;
  const rotate = readFunction(moduleSource("js/ui.js"), "runSelectionAction", {
    S, canEditPlan, refLocked, uiLocals: { AL_ACTS: {} }, pushHistory: () => snapshots++,
    rotStep: () => 15, turnItem: (it, deg) => { it.rot = deg; }, fillProps: noop, render2D: noop,
    // Single-item rotL/rotR run item.move (tests/panel_item_rotation_actions.test.mjs);
    // here only runSelectionAction's lock guard is under test.
    rotateSelectedItem: (it, act) => { snapshots++; it.rot = (((it.rot + (act === "rotL" ? -15 : 15)) % 360) + 360) % 360; },
  });
  const lighting = categoryState("lighting");
  lighting.locked = true;
  await rotate("rotL");
  await rotate("rotR");
  await rotate("rotSel90");
  assert.deepEqual([lamp.rot, snapshots], [0, 0]);

  const seat = item("chair");
  S.sel = { kind: "items", refs: [lamp, seat] };
  await rotate("rotSel90");
  assert.deepEqual([lamp.rot, seat.rot, snapshots], [0, 90, 1]);
  lighting.locked = false;
  await rotate("rotSel90");
  assert.deepEqual([lamp.rot, seat.rot, snapshots], [90, 180, 2]);
  S.sel = { kind: "item", ref: lamp };
  await rotate("rotL");
  assert.equal(lamp.rot, 75);
  await rotate("rotR");
  assert.deepEqual([lamp.rot, snapshots], [90, 4]);
});

test("wall corner snaps and alignment guides skip hidden and faded cabinets", () => {
  const cabinet = item("base");
  S.snapObj = true;
  const nearItems = [{ ref: cabinet }];
  const env = { S, hiddenSets, itemUserVis, itemUserUnpickable, usedNodes, snapMul: () => 1, inputScale: () => 1 };
  const offer = readFunction(interaction, "offerItemCornerSnaps", env);
  env.halfExtents = readFunction(interaction, "halfExtents", env);
  env.snapAxis = readFunction(interaction, "snapAxis", env);
  const align = readFunction(interaction, "alignItem", env);
  const kitchen = categoryState("kitchen");
  kitchen.locked = true;
  for (const vis of ["show", "hide", "ghost"]) {
    kitchen.vis = vis;
    const snaps = [];
    offer(nearItems, hiddenSets().items, (kind, x, z) => snaps.push([kind, x, z]));
    assert.equal(snaps.length, vis === "show" ? 5 : 0, vis);
    const result = align(102, 103, null, { flash: false });
    assert.equal(result.key, vis === "show" ? "align:100,100" : null, vis);
  }
  kitchen.vis = "show";
  cabinet.locked = true;
  offer(nearItems, hiddenSets().items, () => assert.fail("pinned cabinet offered a wall snap"));
});

test("elevation fading covers the fill, outline and label and leaves the item unpickable", () => {
  const lamp = item();
  const src = moduleSource("js/elevation.js");
  const env = {
    S, hiddenSets, itemUserVis, itemUserUnpickable, layerRank,
    FURN: { floorLamp: {} }, fcolor: () => "#fff", flabel: () => "Lamp",
    X: x => x, Y: y => -y, TF: { ox: 0, y0: 0, sc: 1 },
    itemURange: () => ({ lo: 70, hi: 130 }), itemVSpan: () => ({ lo: 0, hi: 140 }),
    projDepth: () => 100, zoneFocusItems: items => items, elevationHitMarker: noop, elevationHitOpening: noop,
  };
  env.shown = readFunction(src, "shown", env);
  const draw = readFunction(src, "drawItemElev", env);
  const hit = readFunction(src, "elevationHit", env);
  const alphas = [];
  const pc = {
    globalAlpha: 0.8, measureText: () => ({ width: 25 }),
    fillRect() { alphas.push(this.globalAlpha); },
    strokeRect() { alphas.push(this.globalAlpha); },
    fillText() { alphas.push(this.globalAlpha); },
  };
  assert.equal(hit(100, -80).ref, lamp);
  categoryState("lighting").vis = "ghost";
  draw(pc, "front", lamp);
  const faded = 0.8 * 0.35;
  assert.deepEqual(alphas, [faded * 0.96, faded, faded, faded]);
  assert.equal(pc.globalAlpha, 0.8);
  assert.equal(hit(100, -80), null);
});

test("a rebuilt 3D item reapplies category and user-layer fading to fresh materials", () => {
  const lamp = item();
  const src = moduleSource("js/view3d.js");
  const itemCache = new Map();
  const env = {
    itemCache, itemUserVis, captureTextureMisses, catalogRev: 0, itemSig: () => "sig",
    dropItem: id => itemCache.delete(id),
    buildItem: it => ({ userData: { item: it }, opacity: 1 }),
    ghostSwap: (group, on) => { group.opacity = on ? 0.35 : 1; },
  };
  env.syncUserGhost = readFunction(src, "syncUserGhost", env);
  const rebuild = readFunction(src, "buildAndCache", env);
  const lighting = categoryState("lighting");
  assert.equal(rebuild(lamp).opacity, 1);
  lighting.vis = "ghost";
  assert.equal(rebuild(lamp).opacity, 0.35);
  lighting.vis = "show";
  lamp.ulayer = "custom";
  S.workspace.userLayers.push({ id: lamp.ulayer, vis: "ghost" });
  const group = rebuild(lamp);
  assert.equal(itemCache.get(lamp.id).g, group);
  assert.equal(group.opacity, 0.35);
});

test("drag reports the category after rank, layer, pin and user-layer locks", () => {
  const lamp = item();
  const lighting = categoryState("lighting");
  lighting.locked = true;
  const userLayer = { id: "custom", locked: true };
  S.workspace.userLayers.push(userLayer);
  lamp.ulayer = userLayer.id;
  lamp.locked = true;
  S.layers.furniture.locked = true;
  S.workSet = "structure";
  let event;
  const blockedDrag = readFunction(interaction, "blockedDrag", {
    canEditPlan, layerOf, layerRank, isLayerLocked, userLayerOf, itemCategory, itemCategoryLocked,
    inputIs3D: () => false, CustomEvent,
    window: { dispatchEvent: next => { event = next; } },
  });
  for (const [reason, clear] of [
    ["rank", () => { S.workSet = "furniture"; }],
    ["layer", () => { S.layers.furniture.locked = false; }],
    ["object", () => { lamp.locked = false; }],
    ["ulayer", () => { userLayer.locked = false; }],
    ["category", noop],
  ]) {
    blockedDrag(S.sel);
    assert.equal(event.type, "layers:blocked-drag");
    assert.equal(event.detail.reason, reason);
    assert.equal(event.detail.sel, S.sel);
    assert.equal(event.detail.layer, "furniture");
    assert.equal(event.detail.where, "2d");
    clear();
  }
  assert.equal(event.detail.category, "lighting");
});

test("the category unlock pill names the group and commits its unlock without history", () => {
  const lamp = item();
  categoryState("lighting").locked = true;
  const src = moduleSource("js/ui_layers.js");
  let commits = 0;
  const flashes = [];
  const env = {
    S, canEditPlan, categoryState, commit: () => commits++, hidePill: noop,
    pillDetail: { reason: "category", category: "lighting", layer: "furniture", sel: S.sel },
    pillMsg: {}, pillFix: {}, pillHint: {}, labelOf: id => id,
    t: (key, vars) => ({ lay_cat_lighting: "Lighting", lp_cat: `The ${vars?.name} group is locked`,
      lp_fix_layer: `Unlock ${vars?.layer}`, lp_unlocked_obj: "Unlocked" })[key],
    flash: msg => flashes.push(msg), pushHistory: () => assert.fail("unlock took a snapshot"),
  };
  env.setCategoryLocked = readFunction(src, "setCategoryLocked", env);
  readFunction(src, "fillPill", env)();
  assert.equal(env.pillMsg.textContent, "The Lighting group is locked");
  assert.equal(env.pillFix.textContent, "Unlock Lighting");
  readFunction(src, "applyFix", env)();
  assert.equal(refLocked(lamp), false);
  assert.equal(commits, 1);
  assert.deepEqual(flashes, ["Unlocked"]);
});

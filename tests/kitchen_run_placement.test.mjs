import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S } from "../js/state.js";
import { loadThree, THREE } from "../js/three_lazy.js";
import { flabel, mkItem, itemVSpan, buildItem } from "../js/furniture.js";
import { itemMeshBox, rememberVSpan } from "../js/furniture_api.js";
import { addRunParts } from "../js/cabinet_mesh.js";
import { setLang } from "../js/i18n.js";
import { dialogText } from "../js/pro_dialog_strings.js";
import { wallGeom, detectRooms, wallPointAt } from "../js/geometry.js";
import { freeStretches, proposeRun, runSpace, wallSides } from "../js/kitchen_run_fit.js";
import { planKitchenRun } from "../js/kitchen_run_plan.js";
import { kitchenBlockers, kitchenItems, placeKitchenItems } from "../js/kitchen_run_items.js";
import { WORKTOP_OVERHANG } from "../js/cabinet/layout.js";
import { faceOffset } from "../js/room_finishes.js";
import { executeCommand, itemPlaceCommand } from "../js/commands/index.js";
import { createHistory } from "../js/edit_history.js";
import { piecesInTheWay, canonicalPlacementItem, canonicalPlacementWall } from "../js/placement_resolver.js";
import { checkRoomFit } from "../js/layout_analysis.js";
import { newPiecesFit } from "../js/interaction/placement_preview.js";
import { bindCabinetHelpers, swingPolysForItem } from "../js/swing_clearance.js";
import { layoutCab, doorSweeps, planCab } from "../js/cabinet.js";

const vendor = new URL("../vendor/three/", import.meta.url);
registerHooks({ resolve(specifier, context, next) {
  const path = { three: "three.webgpu.js", "three/webgpu": "three.webgpu.js", "three/tsl": "three.tsl.js" }[specifier]
    || (specifier.startsWith("three/addons/") && specifier.slice(6));
  return path ? { url: new URL(path, vendor).href, shortCircuit: true } : next(specifier, context);
} });
await loadThree();

function flat() {
  S.nodes = [[0,900],[400,900],[400,600],[0,600],[0,1200],[400,1200]].map(([x,z]) => ({x,z}));
  S.walls = [[0,1],[1,2],[2,3],[3,0],[0,4],[4,5],[5,1]].map(([a,b], i) =>
    ({ id: i + 1, a, b, thickness: 10, height: 270, kind: "normal", wallTypeId: "generic" }));
  S.items = []; S.openings = []; S.slabOpenings = []; S.roomMeta = {};
  S.sel = { kind: "wall", ref: S.walls[0] };
}

// Run the real form callback with its default fields, replacing only the UI.
const source = readFileSync(new URL("../js/pro_actions.js", import.meta.url), "utf8");

test("Kitchen run asks before leaving the designer and opens for the picked wall", async () => {
  flat();
  const wall = S.walls[1];
  S.sel = { kind: "item", ref: {} };
  const window = new EventTarget();
  const buttons = new Map();
  const prompts = [], forms = [];
  let editor = "cab", discard = false, questions = 0;
  const cabinet = readFileSync(new URL("../js/ui_cabinet.js", import.meta.url), "utf8");
  const cancelCabinet = Function("E", "isEdited", "confirm", "T", "revert", "closeCabinet",
    sourceFunctionText(cabinet, "cancelCabinet") + ";return cancelCabinet")(
    { open: true }, () => true, () => { questions++; return discard; }, key => key,
    () => {}, () => { editor = "plan"; });
  const env = {
    S, window, dialogText, activeEditor: () => editor, loadCabinet: async () => ({ cancelCabinet }),
    cabinetLoadFailed: assert.fail,
    setTool: () => window.dispatchEvent(new Event("planner-tool")),
    flash: text => { prompts.push(text); return () => prompts.pop(); },
    reportDialog: () => ({
      action: (label, run) => buttons.set(label, run),
      close: () => buttons.clear(),
    }),
    wallGeom, wallSides, freeStretches, WORKTOP_OVERHANG, fmtLen: String, fmtLenText: String, roomName: () => "Kitchen",
    proForm: form => forms.push(form), setTimeout,
  };
  const functions = ["runFields", "openCabRun", "pickRunWall"].map(name => sourceFunctionText(source, name)).join("\n");
  const open = Function(...Object.keys(env), source.match(/const RUN_LIMITS = .*;/)[0] +
    "\nlet stopPicking = null;\n" + functions + "\nreturn openCabRun")(...Object.values(env));
  open();
  const label = dialogText("runGoPick");
  assert.ok(buttons.has(label), "the dialog offers to pick a wall");
  await buttons.get(label)();
  assert.equal(questions, 1);
  assert.equal(editor, "cab");
  assert.deepEqual(prompts, []);
  discard = true;
  open();
  await buttons.get(label)();
  assert.equal(questions, 2);
  assert.equal(editor, "plan");
  assert.deepEqual(prompts, [dialogText("runPick")]);
  S.sel = { kind: "wall", ref: wall };
  window.dispatchEvent(new Event("planner-selection"));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(prompts, []);
  assert.equal(forms.length, 1);
  assert.equal(forms[0].id, "proCabRun");
  assert.equal(forms[0].fields[0].max, wallGeom(wall).L);
});

function submit(side, overrides = {}) {
  const undo = createHistory({ get: () => JSON.stringify(S.items), set: json => { S.items = JSON.parse(json); } });
  undo.seed();
  const noop = () => {};
  let result;
  const env = {
    S, wallGeom, wallSides, freeStretches, proposeRun, runSpace, planKitchenRun, kitchenItems, placeKitchenItems,
    kitchenBlockers, WORKTOP_OVERHANG, faceOffset,
    dialogText, flabel, executeCommand, itemPlaceCommand, fmtLen: String, fmtLenText: String, fmtAreaM2: String, roomName: () => "Kitchen",
    select: noop, render2D: noop, refreshTree: noop, updateCost: noop, window: { dispatchEvent: noop },
    history: { beginHistoryTransaction: undo.begin, commitHistoryTransaction: undo.commit, abortHistoryTransaction: () => undo.abort() },
    proForm: ({ fields }, apply) => { result = apply({ ...Object.fromEntries(fields.map(f => [f.key, f.value])), side, upper: true, ...overrides }, noop); },
  };
  const functions = ["runFields", "commitCabinetItems", "openCabRun"].map(name => sourceFunctionText(source, name)).join("\n");
  Function(...Object.keys(env), source.match(/const RUN_LIMITS = .*;/)[0] + functions + "\nopenCabRun()")(...Object.values(env));
  return result;
}

function fullRun() {
  flat();
  assert.equal(submit(1), undefined);
  bindCabinetHelpers({ layoutCab, doorSweeps });
  const scene = {
    rooms: detectRooms().map(room => ({ ...room, wallIds: room.key.split(",") })),
    walls: S.walls.map(wall => canonicalPlacementWall(wall, { wallGeom, wallPointAt })),
    items: S.items.map(item => canonicalPlacementItem(item, { itemVSpan })),
  };
  const roomKey = scene.rooms.find(room => room.cz < 900).key;
  const itemSwings = Object.fromEntries(S.items.map(item => [item.id, swingPolysForItem(item)
    .map(({ poly, band }) => ({ points: poly, elev: band.lo, h: band.hi - band.lo }))]));
  return { scene, roomKey, itemSwings };
}

test("the shared top and hanging units leave the full run clear in the placement scene", () => {
  const snapshot = fullRun();
  const { scene } = snapshot;
  const first = S.items.find(item => item.cab.top);
  const group = new THREE.Group();
  buildItem(group, first);
  const box = itemMeshBox(group);
  assert.ok(box.max.x - box.min.x > first.w);
  rememberVSpan(first, box);
  assert.deepEqual(canonicalPlacementItem(first, { itemVSpan }), scene.items.find(i => i.id === first.id));
  assert.deepEqual(itemVSpan(first), { lo: 0, hi: first.h });
  assert.deepEqual(piecesInTheWay(S, first), []);
  const hits = scene.items.flatMap(item => piecesInTheWay(scene, item).map(hit => [item.id, hit.itemId]));
  assert.deepEqual(hits, []);
  assert.deepEqual(checkRoomFit(snapshot, undefined, { report: true }).filter(i => i.kind === "physical"), []);
  const upper = S.items.find(item => item.cab.fam === "kitchenUpper");
  assert.equal(canonicalPlacementItem(upper).elev, 144);
  assert.deepEqual(piecesInTheWay(S, upper), []);
  assert.equal(canonicalPlacementItem({ ...upper, elev: 125 }, { itemVSpan }).elev, 125);
  const chair = mkItem("chair", upper.x, upper.z, 0);
  const shelf = { ...mkItem("shelf", upper.x, upper.z, 0), elev: 150, h: 20, w: 20, d: 20 };
  assert.ok(piecesInTheWay(scene, chair).length);
  assert.deepEqual(piecesInTheWay(scene, shelf).map(hit => hit.itemId), [upper.id]);
  const corner = kitchenItems(planKitchenRun({ length: 180 }), { x: 36.5, z: 893.5, rot: -90, depth: 60, height: 90 });
  assert.ok(kitchenBlockers(corner, S.items).length);
});

test("a placement preview can put a hanging cabinet over a base but not through an upper", () => {
  const { scene } = fullRun();
  const upper = S.items.find(item => item.cab.fam === "kitchenUpper");
  const entries = [{ commandId: "item.place", plan: { params: upper } }];
  assert.equal(newPiecesFit(entries, scene, [upper.id]).ok, true);
  assert.deepEqual(newPiecesFit(entries, scene).blockedBy.map(i => i.itemId), [upper.id]);
});

test("the room and the sink unit preview both draw the tap over the open basin", () => {
  fullRun();
  const first = S.items.find(item => item.cab.top);
  const sink = S.items.find(item => planCab(item).cutouts.some(h => h.kind === "sink"));
  for (const item of [first, sink]) {
    const group = new THREE.Group();
    buildItem(group, item);
    if (item === sink) addRunParts(group, item);
    const centre = (item.x - sink.x);
    const meshes = group.children.filter(child => child.isMesh);
    const spout = meshes.find(m => m.position.y > item.h && m.rotation.x === Math.PI / 2);
    assert.ok(spout);
    assert.ok(Math.abs(spout.position.x - centre) < 1e-6);
    const ray = new THREE.Raycaster(new THREE.Vector3(centre + 8, item.h + 1, 0), new THREE.Vector3(0, -1, 0));
    group.updateMatrixWorld(true);
    const hit = ray.intersectObjects(meshes)[0];
    assert.ok(Math.abs(hit.point.y - (item.h - 17.5)) < 1e-5);
    assert.equal(hit.object.userData.cabinetPanelId, undefined);
  }
});

test("upper sweeps clear the bases and the fridge door reaches the side wall at full opening", () => {
  const snapshot = fullRun();
  const fridge = S.items.find(item => item.cab.fam === "kitchenTall");
  assert.equal(395 - fridge.x - fridge.w / 2, 1.5);
  const upper = S.items.find(item => item.cab.fam === "kitchenUpper");
  assert.ok(snapshot.itemSwings[upper.id].every(s => s.elev >= 144));
  const issues = checkRoomFit(snapshot, undefined, { report: true }).filter(i => i.kind === "operation");
  assert.deepEqual(issues.map(i => i.itemId), [fridge.id]);
  // Removing the fridge leaves the upper clear. With the fridge alone
  // its leaf still hits the wall, even with the 1.5 cm gap.
  const blocked = items => checkRoomFit(snapshot, items, { report: true }).filter(i => i.kind === "operation");
  assert.deepEqual(blocked(snapshot.scene.items.filter(i => i.id !== fridge.id)), []);
  assert.deepEqual(blocked(snapshot.scene.items.filter(i => i.id === fridge.id)), [{ kind: "operation", itemId: fridge.id }]);
});

test("a single upper beside a fridge swings away from either end of the run", () => {
  for (const left of [true, false]) {
    const windows = [left ? { from: 120, to: 180 } : { from: 0, to: 60 }];
    const plan = planKitchenRun({ length: 180, windows, ticks: { fridge: true, upper: true } });
    const upper = kitchenItems(plan, { x: 0, z: 0, rot: 180, depth: 60, height: 90 }).at(-1);
    assert.equal(upper.cab.fam, "kitchenUpper");
    assert.equal(upper.cab.cols[0].door.hinge, left ? "R" : "L");
  }
});

test("the 390 cm wall clears both corners on either face, with a straight fridge and wall uppers", () => {
  for (const side of [0, 1]) {
    flat();
    assert.equal(submit(side), undefined);
    const units = S.items.filter(i => i.cab.fam !== "kitchenUpper");
    const uppers = S.items.filter(i => i.cab.fam === "kitchenUpper");
    assert.ok(units.some(i => i.h === 196));
    assert.ok(units.every(i => Math.abs(i.z - units[0].z) < 1e-5));
    assert.ok(uppers.length && uppers.every(i => itemVSpan(i).lo === 144 && Math.abs(i.z - 900) === 22.5));
    assert.equal(Math.abs(units[0].z - 900), 36.5);
  }
});

test("the 30 cm upper at x = 20 uses its own footprint at the end corner", () => {
  flat();
  assert.equal(submit(1, { start: 5, length: 390 }), undefined);
  assert.ok(S.items.some(i => i.x === 20 && i.w === 30 && i.cab.fam === "kitchenUpper"));
});

test("the untouched form places the default base run on the first press", () => {
  flat();
  assert.equal(submit(1, { upper: false }), undefined);
  assert.ok(S.items.some(i => i.h === 196));
  assert.ok(S.items.every(i => i.z === 863.5));
});

test("a window above the worktop leaves room for bases and keeps the uppers clear", () => {
  flat();
  S.openings = [{ id: 20, wall: 1, type: "window", s: 200, width: 100, sill: 105, height: 110 }];
  assert.equal(submit(0), undefined);
  assert.ok(S.items.some(i => i.cab.fam === "kitchenBase" && Math.abs(i.x - 200) < 50));
  assert.ok(S.items.some(i => i.cab.fam === "kitchenUpper"));
  assert.ok(S.items.filter(i => i.cab.fam === "kitchenUpper").every(i => Math.abs(i.x - 200) >= 50 + i.w / 2));
});

test("the form names obstructing furniture in both languages and rolls back", async t => {
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });
  for (const [lang, message] of [["en", "In the way: Chair, Wall art"], ["he", "מפריעים להצבה: כיסא, תמונת קיר"]]) {
    await setLang(lang);
    flat();
    S.items = [mkItem("chair", 200, 850, 0), { ...mkItem("art", 100, 890, 0), elev: 145 }];
    const before = structuredClone(S.items);
    assert.equal(submit(1), message);
    assert.deepEqual(S.items, before);
  }
});

test("unexpected kitchen errors reach the console after rollback", t => {
  const failure = new Error("builder broke");
  const log = t.mock.method(console, "error", () => {});
  const history = { beginHistoryTransaction: () => 1, abortHistoryTransaction: () => {} };
  assert.equal(placeKitchenItems([], "Kitchen", () => { throw failure; }, history), false);
  assert.equal(log.mock.calls[0]?.arguments[0], failure);
});

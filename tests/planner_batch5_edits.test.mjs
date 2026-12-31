import assert from "node:assert/strict";
import test from "node:test";
import { refLocked } from "../js/user_layers.js";
import { canEditPlan } from "../js/state.js";
import { setRoomName } from "../js/room_types.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const noop = () => {};
const t = key => key;
const ui = moduleSource("js/ui.js");
function handler(source, name, scope) {
  const code = sourceFunctionText(source, name);
  return new Function(...Object.keys(scope), "return (" + code + ")")(...Object.values(scope));
}
function element() {
  return {children: [], appendChild(child) { this.children.push(child); }, focus: noop, select: noop};
}

test("tree lock and rename controls snapshot model state before each change", () => {
  const S = {roomMeta: {r: {name: "Office"}}, items: [{id: 1}, {id: 2}]};
  const snapshots = [];
  const rows = [];
  const controls = [];
  const document = {getElementById: element, createElement() {
    const el = element();
    el.replaceWith = replacement => controls.push(replacement);
    controls.push(el);
    return el;
  }};
  const tree = moduleSource("js/ui_tree.js");
  const scope = {
    S, canEditPlan, document, t, weldCoincidentNodes: noop, normalizeStructure: noop, syncLocks: noop,
    syncClears: noop, pruneIgnored: noop, renderWarnPanel: noop, roomsKnown: null,
    reconcileRoomMeta: () => [{key: "r", area: 100}], seedKnownRooms: noop,
    roomDeclined: () => false, updateCost: noop, roomHidden: () => false,
    itemsInRoom: () => [S.items[0]], roomName: key => S.roomMeta[key].name, setRoomName,
    roomAreaPass: () => () => ({area: 100}), roomAreaLabel: () => "100", flabel: String, partCode: String,
    treeRow: (_label, _locked, _selected, _select, lock) => {
      rows.push(lock);
      return { ...element(), querySelector: () => ({}) };
    },
    refLocked, itemDeleteControls: new Map(), refreshTree: () => refresh(),
    appendPointsGroup: noop, appendVoidsGroup: noop, appendSystemsGroup: noop,
    render2D: noop, fillProps: noop, pushHistory: () => snapshots.push(structuredClone(S)),
  };
  scope.itemTreeRow = handler(tree, "itemTreeRow", scope);
  scope.renderTreeRows = handler(tree, "renderTreeRows", scope);
  const refresh = handler(tree, "refreshTree", scope);
  refresh();
  const event = {stopPropagation: noop};
  controls.find(el => el.className === "trLk").onclick(event);
  assert.equal(snapshots.at(-1).roomMeta.r.locked, undefined);
  assert.equal(S.roomMeta.r.locked, true);
  const name = controls.find(el => el.className === "trRoomName");
  name.ondblclick(event);
  let input = controls.at(-1);
  input.onblur();
  assert.equal(snapshots.length, 1, "unchanged rename");
  name.ondblclick(event);
  input = controls.at(-1);
  input.value = "Study";
  input.oninput();
  input.onblur();
  assert.equal(snapshots.at(-1).roomMeta.r.name, "Office");
  assert.equal(S.roomMeta.r.name, "Study");
  S.roomMeta.r.sampleName = {english: "Study", type: "office", suffix: ""};
  name.ondblclick(event);
  input = controls.at(-1);
  input.onblur();
  assert.ok(S.roomMeta.r.sampleName);
  name.ondblclick(event);
  input = controls.at(-1);
  input.oninput();
  input.onblur();
  assert.equal(S.roomMeta.r.sampleName, undefined);
  rows[0]();
  rows[1]();
  assert.deepEqual(snapshots.slice(-2).map(s => s.items.map(it => !!it.locked)), [[false,false], [true,false]]);
  assert.deepEqual(S.items.map(it => it.locked), [true,true]);
});

test("wall relations use the same driven wall and only commit successful actions", async () => {
  const S = {sel: {kind: "walls", refs: [{id: 4}, {id: 7}]}};
  const events = [];
  let success = true;
  const scope = {S, canEditPlan, t, flash: noop, settleRelation: noop, fillProps: noop, render2D: noop,
    refreshTree: noop, renderWarnPanel: noop, beginHistory: () => events.push("begin"),
    commitPending: () => events.push("commit"), cancelPending: () => events.push("cancel"),
    addWallRelation(...args) { events.push(args); return success; }};
  const toolbar = handler(ui, "runWallModifierAction", scope);
  const keyboard = handler(ui, "runConVerb", scope);
  for (const run of [() => toolbar("wmParallel"), () => keyboard("parallel")]) {
    success = true;
    await run();
    assert.deepEqual(events.splice(0), ["begin", ["parallel", 4, 7], "commit"]);
    success = false;
    await run();
    assert.deepEqual(events.splice(0), ["begin", ["parallel", 4, 7], "cancel"]);
  }
  S.sel.refs.pop();
  await toolbar("wmWallAngle");
  assert.deepEqual(events, ["begin", "cancel"]);
});

test("locked items ignore both rotation steps and Auto-Face", async () => {
  const S = {sel: {kind: "item", ref: {rot: 25, locked: true}}};
  const run = handler(ui, "runSelectionAction", {S, canEditPlan, refLocked, uiLocals: {AL_ACTS: {}}});
  for (const action of ["rotL", "rotR", "faceAuto"]) await run(action);
  assert.equal(S.sel.ref.rot, 25);
  assert.equal(S.dirty3D, undefined);
});

test("Match Floor captures one snapshot on apply and tolerates a deleted room", async () => {
  const S = {walls: [{id: 1, thickness: 10}], roomMeta: {"1": {floor: "oak"}},
    sel: {kind: "opening", ref: {wall: 1, s: 5}}};
  const snapshots = [];
  let modal;
  const run = handler(ui, "runSelectionAction", { S, canEditPlan, uiLocals: {AL_ACTS: {}}, t, flash: noop,
    render2D: noop, roomFloor: key => S.roomMeta[key].floor, roomName: key => S.roomMeta[key].name,
    wallGeom: () => ({a: {x: 0,z: 0}, b: {x: 10,z: 0}, ux: 1, uz: 0}), distSeg: () => 0,
    openModal: () => (modal = {body: element(), actions: element(), close: noop}),
    document: {createElement: element, createTextNode: String},
    pushHistory: () => snapshots.push(structuredClone(S.roomMeta)) });
  await run("matchFloor");
  S.roomMeta["1,2"] = {floor: "tile"};
  S.roomMeta["1,3"] = {floor: "stone"};
  await run("matchFloor");
  modal.actions.children[0].onclick();
  assert.equal(snapshots.length, 0);
  await run("matchFloor");
  delete S.roomMeta["1,3"];
  S.roomMeta["1,2"].floor = "cork";
  modal.body.children[0].children[0].onclick();
  assert.deepEqual(snapshots, [{"1": {floor: "oak"}, "1,2": {floor: "cork"}}]);
  assert.deepEqual(S.roomMeta["1,2"], {floor: "oak"});
  await run("matchFloor");
  assert.equal(snapshots.length, 1, "matching floors already agree");
});

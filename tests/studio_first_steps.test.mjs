import test from "node:test";
import assert from "node:assert/strict";
import { wireStartScreen } from "../js/start_screen.js";
import { registerEditor } from "../js/pro_shell.js";
import { isProjectFile } from "../js/core/project_store.js";
import { rectangleSize, roomFacts, stepKey, nextStep, planFileKind, roomSize, ROOM_USES } from "../js/studio_shell/first_steps.js";
import { roomPreset } from "../js/room_presets.js";
import { startMsg, startMsgKeys } from "../js/studio_shell/start_strings.js";

const bedroom = { key: "r1", use: "bedroom" };
const facts = over => ({ rooms: [bedroom], seen3d: false, skipped: new Set(), ...over });

test("a room's inside size is read in the plan's unit or in one that is typed", () => {
  assert.deepEqual(rectangleSize(400,300,20), {width:420,depth:320,insideWidth:400,insideDepth:300,outsideWidth:440,outsideDepth:340,area:12});
  assert.deepEqual(rectangleSize(420,320,20,true),rectangleSize(400,300,20));
  assert.equal(rectangleSize(10,300,20,true),null);
  assert.deepEqual(roomSize("4200", "3500", "mm"), { width: 420, depth: 350 });
  assert.deepEqual(roomSize("420", "3.5m", "cm"), { width: 420, depth: 350 });
  assert.deepEqual(roomSize("4.2", "3.5", "m"), { width: 420, depth: 350 });
  assert.deepEqual(roomSize("", "350", "cm"), { bad: "width" });
  assert.deepEqual(roomSize("420", "35", "cm"), { bad: "depth" });
  assert.deepEqual(roomSize("420", "9000", "cm"), { bad: "depth" });
});

test("one step is suggested at a time, in the order a home is made", () => {
  assert.equal(nextStep(facts({ rooms: [] })).id, "room");
  assert.equal(nextStep(facts()).id, "door");
  const open = { ...bedroom, door: true };
  assert.equal(nextStep(facts({ rooms: [open] })).id, "window");
  const lit = { ...open, window: true };
  assert.deepEqual(nextStep(facts({ rooms: [lit] })), { id: "furnish", at: 5, of: 6, room: "r1" });
  const complete = { ...lit, furnished: true };
  assert.equal(nextStep(facts({ rooms: [complete] })).id, "see");
  assert.equal(nextStep(facts({ rooms: [complete], seen3d: true })), null);
});

test("selection takes priority and completed rooms pass control to the next room", () => {
  const rooms = [bedroom, { key: "b", use: null }];
  assert.equal(nextStep(facts({ rooms })).room, "r1");
  assert.deepEqual(nextStep(facts({ rooms, selected: "b" })), { id: "use", at: 2, of: 6, room: "b" });
  rooms[1] = { key: "b", use: "kitchen", door: true, window: true, furnished: true };
  assert.equal(nextStep(facts({ rooms, selected: "b" })).room, "r1");
  assert.equal(nextStep(facts({ rooms, selected: "missing" })).room, "r1");
});

test("skips are local and a request to arrange an unnamed room brings its use back", () => {
  const rooms = [{ key: "a" }, { key: "b" }];
  const skipped = new Set(["use", "door", "window"].map(id => stepKey({ id, room: "a" })));
  assert.equal(nextStep(facts({ rooms, skipped })).id, "furnish");
  assert.equal(nextStep(facts({ rooms, skipped, requestedUse: "a" })).id, "use");
  skipped.add("furnish:a");
  assert.deepEqual(nextStep(facts({ rooms, skipped })), { id: "use", at: 2, of: 6, room: "b" });
});

test("shared openings count on both sides, furniture and windows only where present", () => {
  const square = (key, x) => ({ key, pts: [{ x, z: 0 }, { x: x + 10, z: 0 }, { x: x + 10, z: 10 }, { x, z: 10 }] });
  const rooms = [square("1,2,3,4", 0), square("2,5,6,7", 10), square("8,9,10,11", 30)];
  const state = {
    roomMeta: Object.fromEntries(rooms.map(r => [r.key, { roomType: "bedroom" }])),
    openings: [{ type: "passage", wall: 2 }, { type: "window", wall: 1 }, { type: "door", wall: 8 }],
    items: [{ x: 2, z: 3 }, { x: 80, z: 4 }],
  };
  const result = roomFacts(rooms, state);
  assert.deepEqual(result.map(r => [r.door, r.window, r.furnished]), [[true, true, true], [true, false, false], [true, false, false]]);
  assert.equal(nextStep(facts({ rooms: result })).room, rooms[1].key);
  for (const use of ["bathroom", "corridor", "storage"]) {
    result[1].use = use;
    assert.equal(nextStep(facts({ rooms: result })).id, "furnish");
  }
  result[1].furnished = true;
  assert.equal(nextStep(facts({ rooms: result })).room, rooms[2].key);
});

test("only recognizable projects, including empty plans and legacy files, can replace a scene", () => {
  const scene = { nodes: [], walls: [] };
  assert.ok(isProjectFile(scene));
  assert.ok(isProjectFile({ spatial: scene, workspace: { floors: [{ scene: { spatial: scene } }] } }));
  for (const invalid of [null, {}, [], { title: "notes" }, { spatial: {} }, { walls: [] },
    { ...scene, walls: [{ a: 0, b: 1 }] }, { ...scene, items: "bad" },
    { spatial: scene, workspace: { floors: [{ scene: {} }] } }]) {
    assert.equal(isProjectFile(invalid), false);
  }
});

test("Start traps focus and only allows native editing shortcuts inside fields", context => {
  const input = { matches: selector => selector.includes("input"), offsetParent: {}, focus() { document.activeElement = this; } };
  const button = { matches: () => false, offsetParent: {}, focus() { document.activeElement = this; } };
  const screen = { offsetParent: {}, contains: node => node === input || node === button,
    querySelectorAll: () => [input, { ...button, disabled: true }, button] };
  globalThis.window = new EventTarget();
  globalThis.document = { activeElement: input, querySelector: () => null };
  globalThis.getComputedStyle = () => ({ visibility: "visible" });
  context.after(() => { delete globalThis.document; delete globalThis.window; delete globalThis.getComputedStyle; });
  wireStartScreen(screen, () => {});
  let plannerKeys = 0;
  window.addEventListener("keydown", () => plannerKeys++);
  function press(key, ctrlKey = true) {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ctrlKey });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }
  for (const key of ["a", "c", "v", "x", "z"]) assert.equal(press(key), false);
  assert.equal(press("s"), true);
  assert.equal(press("Tab", false), false);
  document.activeElement = button;
  assert.equal(press("z"), true);
  assert.equal(press("s"), true);
  assert.equal(press("Tab", false), true);
  assert.equal(document.activeElement, input);
  assert.equal(plannerKeys, 0);
  let modelOpen = true;
  registerEditor("model", { isOpen: () => modelOpen });
  const reportClose = document.activeElement = {};
  assert.equal(press("Tab", false), false);
  assert.equal(document.activeElement, reportClose);
  assert.equal(plannerKeys, 1);
  modelOpen = false;
  assert.equal(press("Tab", false), true);
  assert.equal(document.activeElement, input);
});

test("every kind of plan file goes to the reader that understands it", () => {
  const kinds = ["Flat.PDF", "site photo.JPG", "plan.webp", "A1.dxf", "home-plan.json", "notes.docx"].map(name => planFileKind(name));
  assert.deepEqual(kinds, ["pdf", "image", "image", "dxf", "project", ""]);
  assert.equal(planFileKind("scan", "image/png"), "image");
});

test("the suggested uses are rooms the app can furnish, and every text has both languages", () => {
  for (const id of ROOM_USES) assert.ok(roomPreset(id), id);
  for (const key of startMsgKeys) assert.ok(startMsg(key).length > 1, key);
  assert.equal(startMsg("step", { at: 2, of: 6 }), "Step 2 of 6");
});

test("a home read from a drawing goes to 3D, not back to its doors", () => {
  const rooms = [{ key: "1,2,3", use: "named", door: false, window: false, furnished: false }];
  assert.equal(nextStep({ rooms, imported: true }).id, "see");
  assert.equal(nextStep({ rooms, imported: true, selected: "1,2,3" }).id, "door");
  assert.equal(nextStep({ rooms }).id, "door");
});

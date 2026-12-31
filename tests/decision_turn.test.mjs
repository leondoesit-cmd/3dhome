import test from "node:test";
import assert from "node:assert/strict";
import { decisionName, decisionPrompt, decisionStep } from "../js/agent/decision_turn.js";
import { requestNumbers } from "../js/agent/request_numbers.js";

const wall = (id, ax, az, bx, bz) => ({ id, thickness: 10, kind: "normal", physical: true, curved: false, points: [{ x: ax, z: az }, { x: bx, z: bz }] });
const item = (id, type, x, z, w, d, extra) => ({ id, type, x, z, w, d, h: 80, elev: 0, rot: 0, blocksPlacement: type !== "rug", ...extra });
const scene = (items = []) => ({ items, walls: [wall(1, 0, 0, 500, 0), wall(2, 500, 0, 500, 400), wall(3, 500, 400, 0, 400), wall(4, 0, 400, 0, 0)],
  rooms: [{ key: "1,2,3,4", area: 20, cx: 250, cz: 200, wallIds: ["1", "2", "3", "4"], pts: [{ x: 5, z: 5 }, { x: 495, z: 5 }, { x: 495, z: 395 }, { x: 5, z: 395 }] }] });
const sizes = { sofa: { w: 200, d: 90 }, nightstand: { w: 45, d: 40 }, bed: { w: 160, d: 200 } };
const step = (d, text, items, focus) => decisionStep({ item: null, ref: null, ...d }, requestNumbers(text), { scene: scene(items), sizes, focus });

test("a move takes its distance from the text and its direction from the model", () => {
  const got = step({ command: "item.move", item: 7, dir: "left" }, "תזיז את הספה חצי מטר שמאלה", [item(7, "sofa", 250, 200, 200, 90)]);
  assert.deepEqual(got.tries, [[{ name: "preview_model_command", args: { commandId: "item.move", params: { itemId: 7, deltaX: -50, deltaZ: 0 } } }]]);
  assert.equal(step({ command: "item.move", item: 7, dir: "left" }, "move the sofa left", [item(7, "sofa", 250, 200, 200, 90)]).say, "local_how_far");
});
test("the rotate button's command turns the named piece itself", () => {
  const params = step({ command: "plan/act:rotR", item: 7 }, "rotate it", [item(7, "desk", 250, 200, 120, 60, { rot: 300 })]).tries[0][0].args.params;
  assert.deepEqual(params, { itemId: 7, rot: 30 });
});
test("two pieces that fit, or none, are asked about and never guessed", () => {
  assert.equal(step({ command: "item.move", item: "?", dir: "left" }, "10 cm", [item(1, "chair", 100, 100, 45, 45)]).say, "local_which_piece");
  assert.equal(step({ command: "item.duplicate" }, "copy it", []).say, "local_no_piece");
});
test("a new piece against a wall stands on that wall, clear of what is there", () => {
  const first = step({ command: "item.place", type: "sofa", wall: "left" }, "sofa on the left wall").tries[0][0].args.params;
  assert.equal(first.type, "sofa"); assert.ok(first.x < 80, "x " + first.x);
  const blocked = step({ command: "item.place", type: "nightstand", wall: "top" }, "", [item(1, "sofa", 250, 55, 200, 90)]).tries[0][0].args.params;
  assert.ok(blocked.z < 60 && Math.abs(blocked.x - 250) > 100, JSON.stringify(blocked));
});
test("a new piece with no place gets a free spot; a full room says so", () => {
  const p = step({ command: "item.place", type: "sofa" }, "", [item(1, "bed", 250, 200, 160, 200)]).tries[0][0].args.params;
  assert.ok(Math.abs(p.x - 250) > 100 || Math.abs(p.z - 200) > 100);
  assert.equal(step({ command: "item.place", type: "sofa" }, "", [item(1, "wardrobe", 250, 200, 480, 380)]).say, "local_no_fit");
});
test("a new piece beside another", () => {
  const p = step({ command: "item.place", type: "nightstand", side: "left", ref: 1 }, "", [item(1, "bed", 250, 105, 160, 200)]).tries[0][0].args.params;
  assert.ok(p.x < 170 && p.x > 130, JSON.stringify(p));
});
test("openings go on the asked side with the asked width, middle first", () => {
  const tries = step({ command: "opening.place", open: "door", wall: "bottom" }, "90 cm door at the bottom").tries;
  assert.deepEqual(tries[0][0].args, { commandId: "opening.place", params: { wallId: 3, type: "door", s: 250, width: 90 } });
  assert.equal(tries.length, 1);
});
test("copies keep clear of the piece and of each other; a rectangle lands beside the plan", () => {
  const set = step({ command: "item.duplicate", item: 1 }, "two more", [item(1, "nightstand", 100, 100, 45, 40)]).tries[0];
  assert.deepEqual(set.map(c => c.args.params.offsetX), [55, 110]);
  assert.deepEqual(step({ command: "room.create" }, "חדר 3 על 4 מטר").tries[0][0].args.params, { from: { x: 600, z: 0 }, to: { x: 900, z: 400 } });
});
test("questions, unsupported requests and user-run commands never reach a tool", () => {
  assert.equal(step({ command: "__chat" }, "").say, "local_chat"); assert.equal(step({ command: "__none" }, "").say, "local_cannot");
  assert.deepEqual(step({ command: "plan/act:save" }, ""), { guide: "plan/act:save" });
});
test("the prompt marks the end of every choice", () => {
  const { prompt, marks } = decisionPrompt(" move\n it ", [decisionName({ type: "bed", w: 90 }), decisionName({ type: "piano" }, "Piano / פסנתר")], 1);
  assert.deepEqual(marks.map(m => prompt.slice(0, m).split("\n- ").pop()), ["Single bed / מיטת יחיד", "Piano / פסנתר", "this / the selected piece", "no piece"]);
  assert.ok(prompt.startsWith("Request: move it\nSelected: Piano"));
});

/* two rooms side by side: 1..4 around the left one, 2 shared, 5..7 around the right one */
const flat = (items = []) => { const s = scene(items); s.walls.push(wall(5, 500, 0, 800, 0), wall(6, 800, 0, 800, 400), wall(7, 800, 400, 500, 400));
  s.rooms.push({ key: "r", area: 12, cx: 650, cz: 200, wallIds: ["2", "5", "6", "7"], pts: [{ x: 505, z: 5 }, { x: 795, z: 5 }, { x: 795, z: 395 }, { x: 505, z: 395 }] }); return s; };
const there = (d, extra, items) => decisionStep({ item: null, ref: null, ...d }, {}, { scene: flat(items), sizes, ...extra });
test("a named room is where the piece and the opening go", () => {
  assert.ok(there({ command: "item.place", type: "double_bed" }, { room: "r" }).tries[0][0].args.params.x > 500);
  assert.ok(["2", "5", "6", "7"].includes(String(there({ command: "opening.place", open: "door" }, { room: "r" }).tries[0][0].args.params.wallId)));
  const moved = there({ command: "item.move", item: 9 }, { room: "r" }, [item(9, "nightstand", 100, 100, 45, 40)]).tries[0][0].args.params;
  assert.ok(moved.itemId === 9 && moved.x > 500);
});
test("a bed with no room named goes to the bedroom", () => {
  assert.ok(there({ command: "item.place", type: "double_bed" }, { roomTypes: { r: "masterBedroom" } }).tries[0][0].args.params.x > 500);
});
test("a door between two rooms uses their shared wall; a window prefers an outside wall", () => {
  assert.equal(there({ command: "opening.place", open: "door" }, { between: ["1,2,3,4", "r"] }).tries[0][0].args.params.wallId, 2);
  assert.equal(there({ command: "opening.place", open: "window", wall: "right" }).tries[0][0].args.params.wallId, 6);
  assert.equal(there({ command: "opening.place", open: "window" }, {}).say, "local_which_room");
});
test("a bare direction asks how far instead of running to the wall", () => {
  assert.equal(there({ command: "item.snap", item: 9, wall: "left" }, { saysWall: false }, [item(9, "sofa", 250, 200, 200, 90)]).say, "local_how_far");
  const face = saysTurn => there({ command: "item.snap", item: 9, face: "west" }, { saysWall: false, saysTurn }, [item(9, "sofa", 250, 200, 200, 90)]);
  assert.equal(face(false).say, "local_how_far"); assert.ok(face(true).tries);
});
test("an opening keeps clear of the wall's other openings, and moves to the next wall when one is full", () => {
  const place = openings => decisionStep({ item: null, ref: null, command: "opening.place", open: "window", wall: "top" }, {}, { scene: { ...scene(), openings }, sizes });
  const s = place([{ wallId: 1, s: 250, width: 120 }]).tries[0][0].args.params.s;
  assert.ok(Math.abs(s - 250) >= 120, "s " + s);
  assert.equal(place([{ wallId: 1, s: 250, width: 480 }]).say, "local_no_fit");
});
test("a window goes beside the ones already there, and never into an inner wall when the room has an outside one", () => {
  const put = openings => decisionStep({ item: null, ref: null, command: "opening.place", open: "window" }, {}, { scene: { ...flat(), openings }, sizes, room: "r" });
  const full = [5, 6, 7].map(wallId => ({ wallId, s: 150, width: 290 }));
  assert.equal(put(full).say, "local_no_fit");
  assert.equal(put(full.slice(1)).tries[0][0].args.params.wallId, 5);
});

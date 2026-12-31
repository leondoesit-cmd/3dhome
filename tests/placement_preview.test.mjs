import test from "node:test";
import assert from "node:assert/strict";
import { newPiecesFit } from "../js/interaction/placement_preview.js";

const pts = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 400 }, { x: 0, z: 400 }];
const scene = { floorId: "f", rooms: [{ key: "r", area: 160000, pts, wallIds: [] }], walls: [],
  items: [{ id: 7, type: "desk", x: 100, z: 100, w: 120, d: 60, h: 75, elev: 0, rot: 0 }] };
const place = (type, x, z, more = {}) => ({ commandId: "item.place", plan: { params: { type, x, z, rot: 0, w: 60, d: 60, h: 90, ...more } } });

test("a new piece is refused where another stands, and the piece in the way is named", () => {
  assert.deepEqual(newPiecesFit([place("chair", 120, 100)], scene), { ok: false, blockedBy: [{ itemId: 7, type: "desk" }] });
  assert.deepEqual(newPiecesFit([place("chair", 300, 300)], scene), { ok: true });
  assert.equal(newPiecesFit([place("chair", 390, 300)], scene).ok, false, "through the wall");
});

test("new pieces are checked against each other and against where moved ones end", () => {
  assert.equal(newPiecesFit([place("chair", 300, 300), place("chair", 310, 300)], scene).ok, false);
  const move = { commandId: "item.move", plan: { params: { itemId: 7, to: { x: 300, z: 300 }, rotation: null } } };
  assert.equal(newPiecesFit([move, place("chair", 100, 100)], scene).ok, true);
  assert.equal(newPiecesFit([move, place("chair", 300, 300)], scene).ok, false);
  assert.equal(newPiecesFit([place("chair", 100, 100)], scene, [7]).ok, true, "the desk leaves in the same step");
});

test("a table lamp needs something to stand on", () => {
  assert.match(newPiecesFit([place("tableLamp", 300, 300, { h: 40 })], scene).needs, /table/);
});

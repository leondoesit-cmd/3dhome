/* roomMeasurements (js/room_summary.js) keeps its answers: every model paint
   asks for every room twice. The cache is keyed on the text of everything the
   measurement reads, so an edit made in place (a wall thickened, a corner
   moved, a wall type's layers changed) must give the fresh answer, and a
   caller changing what it got back must not change the next caller's. */
import test from "node:test";
import assert from "node:assert/strict";
import { measureRoom, roomMeasurements } from "../js/room_summary.js";

function fixture() {
  const nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  const walls = nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: [10, 20, 30, 40][i] }));
  const room = { key: "1,2,3,4", pts: nodes.map(p => ({ ...p })), area: 120000 };
  return { state: { nodes, walls, wallTypes: [], openings: [], items: [] }, room };
}

// only a measurement copies the catalogue (JSON text starting {"wallTypes")
function parsesDuring(fn) {
  const parse = JSON.parse;
  let n = 0;
  JSON.parse = function (...a) { if (String(a[0]).startsWith('{"wallTypes"')) n++; return parse.apply(JSON, a); };
  try { fn(); } finally { JSON.parse = parse; }
  return n;
}

test("asking again for an unchanged room does not measure it again", () => {
  const { state, room } = fixture();
  const first = roomMeasurements(state, room);
  let again;
  assert.equal(parsesDuring(() => { again = roomMeasurements(state, room); }), 0);
  assert.deepEqual(again, first);
  assert.deepEqual(first.interior, { width: 370, depth: 280 });
});

test("edits made in place give the fresh answer", () => {
  const { state, room } = fixture();
  assert.deepEqual(roomMeasurements(state, room).interior, { width: 370, depth: 280 });
  state.walls[1].thickness = 40; // the right wall, in place
  assert.deepEqual(roomMeasurements(state, room).interior, { width: 360, depth: 280 });
  state.walls[1].thickness = 20;
  state.nodes[1].x = state.nodes[2].x = 410; // a corner moved in place; the outline follows
  room.pts[1].x = room.pts[2].x = 410; room.area = 410 * 300;
  assert.deepEqual(roomMeasurements(state, room).interior, { width: 380, depth: 280 });
  state.walls[3].kind = "roomDivider"; // not a full-height boundary any more
  assert.equal(roomMeasurements(state, room).interior, null);
});

test("a wall type's layers edited in place reach the measurement", () => {
  const { state, room } = fixture();
  state.wallTypes = [{ id: "t", name: "T", layers: [{ id: "core", material: "concrete", thickness: 10, main: true }] }];
  state.walls.forEach(w => { w.wallTypeId = "t"; w.thickness = 10; });
  assert.deepEqual(roomMeasurements(state, room).interior, { width: 390, depth: 290 });
  state.wallTypes[0].layers[0].thickness = 30; // only the catalogue, edited in place
  assert.deepEqual(roomMeasurements(state, room).interior, { width: 370, depth: 270 });
});

test("changing a returned measurement does not change the next one", () => {
  const { state, room } = fixture();
  const m = roomMeasurements(state, room);
  m.interior.width = 1;
  m.referenceWidth = 2;
  const n = roomMeasurements(state, room);
  assert.deepEqual(n.interior, { width: 370, depth: 280 });
  assert.equal(n.referenceWidth, 400);
});

// the cached answer equals a fresh, uncached measurement of the same state
const same = (state, room) => assert.deepEqual(roomMeasurements(state, room), measureRoom(state, room));

test("a node read through the curve's own reference gives the fresh answer when it moves", () => {
  // a data-URL end is dropped from the measured copy, so curve.a is the end read
  const { state, room } = fixture();
  state.walls[0].a = "data:old-endpoint";
  state.nodes.push({ x: 0, z: 0 }); // node 4: the same corner, named only by curve.a
  state.walls[0].curve = { a: 4 };
  same(state, room);
  state.nodes[4].z = 30; // moved in place (the wall tilts): only this wall reads it
  same(state, room);
});

test("NaN and null coordinates, which serialise alike, are told apart", () => {
  const { state, room } = fixture();
  state.nodes[2].y = 300;
  state.nodes[2].z = null; // falls back to y
  same(state, room);
  state.nodes[2].z = NaN; // does not
  same(state, room);
});

test("odd values Sol found still match the uncached measurement", () => {
  // a NaN end is null on the measured copy: the curve's own reference is read
  let { state, room } = fixture();
  state.nodes.push({ x: 0, z: 0 });
  state.walls[0].a = NaN;
  state.walls[0].curve = { a: 4 };
  same(state, room);
  state.nodes[4].z = 30;
  same(state, room);
  // a missing area is not a null one
  ({ state, room } = fixture());
  room.area = null;
  same(state, room);
  delete room.area;
  same(state, room);
  // a string coordinate is not a tagged number
  ({ state, room } = fixture());
  room.pts[1].x = Infinity;
  same(state, room);
  room.pts[1].x = "nInfinity";
  same(state, room);
  room.pts[1].x = "#Infinity";
  same(state, room);
});

test("an object used as a node key, and -0 against 0, match the uncached measurement", () => {
  // an object-backed node table looked up with an object reference
  let { state, room } = fixture();
  const table = Object.fromEntries(state.nodes.map((n, i) => [i, n]));
  table["[object Object]"] = { x: 0, z: 0 };
  state.nodes = table;
  state.walls[0].a = {};
  same(state, room);
  table["[object Object]"].z = 30;
  same(state, room);
  // -0 and 0 are equal but not the same value: the room spans x -400..-0,
  // its right wall (side-b datum) standing on -0, then on 0
  ({ state, room } = fixture());
  state.walls[1].datum = "side-b";
  state.nodes[0].x = state.nodes[3].x = -400;
  state.nodes[1].x = state.nodes[2].x = -0;
  room.pts = state.nodes.map(p => ({ ...p }));
  same(state, room);
  state.nodes[1].x = 0;
  same(state, room);
});

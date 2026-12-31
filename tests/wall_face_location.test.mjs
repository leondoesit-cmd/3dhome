import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { detectRooms, wallGeom } from "../js/geometry.js";
import { roomClearArea } from "../js/room_area.js";
import { floorAreaForRooms } from "../js/area_snapshot.js";
import { wallLayerBands } from "../js/wall_types.js";
import { WALL_DRAW_FROM } from "../js/wall_draw.js";
import { addRoomRect, roomMinDim, solveRoomCons } from "../js/room_cons.js";

/* A 420 x 350 rectangle drawn in the direction the Rectangle tool draws it. */
function room(fields, thickness = 10) {
  S.nodes = [{ x: 0, z: 0 }, { x: 420, z: 0 }, { x: 420, z: 350 }, { x: 0, z: 350 }];
  S.walls = [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness, height: 270,
    wallTypeId: "generic", kind: "normal", ...fields }));
  S.openings = []; S.items = []; S.slabOpenings = []; S.roomMeta = {};
  return detectRooms()[0];
}
const extent = (wall) => {
  const g = wallGeom(wall), bands = wallLayerBands(wall, S), z = (d) => g.a.z + g.ux * d;
  return [z(Math.min(...bands.map((b) => b.start))), z(Math.max(...bands.map((b) => b.end)))].sort((a, b) => a - b);
};

test("a room measured from its inner faces keeps the size that was typed", () => {
  const found = room({ loc: "face", dimSide: 1, datum: "interior" });
  assert.equal(roomClearArea(S, found).area, 14.7); // 420 x 350
  // the wall stands outside the drawn line, with its inner face on it
  assert.deepEqual(extent(S.walls[0]), [-10, 0]);
});

test("a room measured from its outer faces loses a wall on every side", () => {
  const found = room({ loc: "face", dimSide: -1, datum: "exterior" });
  assert.equal(roomClearArea(S, found).area, 13.2); // 400 x 330
  assert.deepEqual(extent(S.walls[0]), [0, 10]);
});

test("the layers stand on the wall's own axis for every way to draw from a face", () => {
  for (const from of WALL_DRAW_FROM) {
    room({ loc: from.loc, dimSide: from.dimSide, datum: from.datum });
    const bands = wallLayerBands(S.walls[0], S);
    assert.deepEqual([bands[0].start, bands.at(-1).end], [-5, 5], from.id);
  }
});

test("a wall on its centre line, and a curved one, is still moved by its datum", () => {
  room({ loc: "center", datum: "interior" });
  assert.deepEqual(extent(S.walls[0]), [-10, 0]);
  const curved = { ...S.walls[0], loc: "face", dimSide: 1, bulge: 40 };
  assert.deepEqual(wallLayerBands(curved, S).map((b) => [b.start, b.end]), [[-10, 0]]);
});

test("a room beside a face-located wall has square corners and its real clear width", () => {
  room({ loc: "face", dimSide: 1, datum: "interior" });
  // the second room shares wall 2, whose body stands on its side of the line
  S.nodes.push({ x: 730, z: 0 }, { x: 730, z: 350 });
  const side = { thickness: 10, height: 270, wallTypeId: "generic", kind: "normal", loc: "face", dimSide: 1, datum: "interior" };
  S.walls.push({ id: 5, a: 1, b: 4, ...side }, { id: 6, a: 4, b: 5, ...side }, { id: 7, a: 5, b: 2, ...side });
  const rooms = detectRooms();
  assert.deepEqual(rooms.map((r) => r.pts.length), [4, 4]);
  assert.equal(Math.round(rooms[1].area), 310 * 360);
  assert.equal(roomClearArea(S, rooms[1]).area, 10.5); // 300 x 350
  assert.equal(roomMinDim(rooms[1].key), 300);
});

test("squaring up a face-located room moves its corners, not onto the wall axes", () => {
  const found = room({ loc: "face", dimSide: 1, datum: "interior" });
  S.roomCons = [];
  addRoomRect(found.key);
  const before = structuredClone(S.nodes);
  assert.equal(solveRoomCons().moved, 0);
  assert.deepEqual(S.nodes, before);
  S.nodes[2].x = 440; // out of square
  solveRoomCons();
  const width = (a, b) => Math.hypot(S.nodes[a].x - S.nodes[b].x, S.nodes[a].z - S.nodes[b].z);
  assert.ok(Math.abs(width(0, 1) - width(3, 2)) < 1e-6);
  assert.ok(Math.abs(width(1, 2) - width(0, 3)) < 1e-6);
  S.roomCons = [];
});

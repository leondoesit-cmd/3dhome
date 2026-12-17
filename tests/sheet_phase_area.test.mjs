// The living area a renovation-view sheet prints (js/area_snapshot.js
// floorAreaForRooms with a phase wall pool): stale room metadata and walls
// whose thickness comes only from their layers must not change it.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sheetSnapshot } from "../js/drawing_snapshot.js";
import { detectRooms } from "../js/geometry.js";
import { S } from "../js/state.js";

// a 400 x 400 enclosure of existing walls, split in two by a NEW partition
beforeEach(() => {
  S.nodes = [{ x: 0, z: 0 }, { x: 200, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 400 }, { x: 200, z: 400 }, { x: 0, z: 400 }];
  const pairs = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4]];
  S.walls = pairs.map(([a, b], i) => ({ id: i + 1, a, b, phase: i === 6 ? "new" : "existing", thickness: 20, height: 270 }));
  S.wallTypes = [];
  S.openings = [];
  S.roomMeta = {};
  S.items = [];
  S.slabOpenings = [];
  S.surveyFeatures = [];
  S.workspace = { activeFloor: "f", floors: [{ id: "f", name: "F", elevation: 0 }] };
});

function mergedRoomKey() {
  // the one room the Existing view sees: the enclosure without the new partition
  const saved = S.walls;
  S.walls = saved.slice(0, 6);
  const key = detectRooms()[0].key;
  S.walls = saved;
  return key;
}

test("stale metadata at a phase-only room's key does not zero the Existing area", () => {
  const clean = sheetSnapshot({ phase: "existing" }).area.m2;
  assert.ok(clean > 10, "the merged room has a living area: " + clean);
  // a terrace type left at the merged key (the live plan has two other rooms)
  S.roomMeta[mergedRoomKey()] = { roomType: "terrace" };
  assert.ok(detectRooms().every(r => !S.roomMeta[r.key]), "the key is not a live room");
  assert.equal(sheetSnapshot({ phase: "existing" }).area.m2, clean);
});

test("walls whose thickness comes only from their layers give the same area in All and Existing", () => {
  // no partition here: All and Existing see the same four walls
  S.walls = S.walls.slice(0, 6).map(w => {
    const { thickness, ...rest } = w;
    return { ...rest, layers: [{ id: "core", thickness: 20, material: "generic-masonry", role: "core", main: true, structural: true }] };
  });
  const all = sheetSnapshot({ phase: "all" }).area.m2, existing = sheetSnapshot({ phase: "existing" }).area.m2;
  assert.ok(all > 10, "area " + all);
  assert.ok(Math.abs(all - existing) < 1e-6, `all ${all} vs existing ${existing}`);
});

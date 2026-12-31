import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { applyDefaultLayers } from "../js/wall_limits.js";
import { normalizeWall, wallThickness } from "../js/wall_types.js";

for (const [type, thickness] of [["generic", 12], ["interior", 7], ["exterior", 20]])
  test(`a ${type} wall made ${thickness} thick stays ${thickness} thick`, () => {
    S.wallTypes = []; S.wallDefaults = undefined;
    const wall = { id: 1, a: 0, b: 1, wallTypeId: type, thickness };
    applyDefaultLayers(wall, S, true);
    normalizeWall(wall, S);
    assert.ok(Math.abs(wallThickness(wall, S) - thickness) < 1e-9);
  });
test("a thickness nobody asked for still follows the wall type", () => {
  const wall = { id: 1, a: 0, b: 1, wallTypeId: "exterior", thickness: 10 };
  applyDefaultLayers(wall, S);
  normalizeWall(wall, S);
  assert.equal(wall.layers, undefined);
  assert.ok(wallThickness(wall, S) > 10);
});

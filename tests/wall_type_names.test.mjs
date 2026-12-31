import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_WALL_TYPES } from "../js/wall_types.js";
import { categoryLabel, materialLabel, wallTypeName } from "../js/wall_type_strings.js";
test("every built-in wall type shows words, not internal names", () => {
  for (const type of BUILTIN_WALL_TYPES) {
    assert.match(categoryLabel(type.category), /^[A-Z]/, type.category);
    for (const layer of type.layers) assert.match(materialLabel(layer.material), /^[A-Z][^-]*$/, layer.material);
  }
  assert.equal(materialLabel("my own brick"), "my own brick");
  assert.equal(wallTypeName({ name: "Generic wall" }), "Generic wall");
});

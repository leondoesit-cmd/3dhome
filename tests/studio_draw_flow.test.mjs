import test from "node:test";
import assert from "node:assert/strict";
import { openingPlaceCommand } from "../js/commands/index.js";
import * as en from "../js/i18n/en_ui2.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

test("a door that cannot be placed says why, not just 'click a wall'", async () => {
  const words = Object.values(en).find(v => v && v.opening_too_big);
  const refusal = new Function("t", sourceFunctionText(await moduleSource("js/interaction.js"), "openingRefusal").replace("export ", "") + "; return openingRefusal;")(k => k);
  assert.equal(refusal("OPENING_OUT_OF_BOUNDS"), "opening_too_big");
  assert.equal(refusal("OPENING_OVERLAP"), "opening_overlaps");
  assert.equal(refusal("WALL_NOT_FOUND"), "opening_need_wall");
  assert.ok(words.opening_too_big && words.opening_overlaps);
  for (const code of ["OPENING_OUT_OF_BOUNDS", "OPENING_OVERLAP"]) assert.ok(openingPlaceCommand.failureCodes.includes(code));
});

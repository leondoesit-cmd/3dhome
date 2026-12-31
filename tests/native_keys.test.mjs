import test from "node:test";
import assert from "node:assert/strict";
import { controlTakesKey } from "../js/core/native_keys.js";
import { buildTreeModel, friendlyTreeName } from "../js/core/tree_model.js";

const button = (visible, inside = false) => ({ tagName: "BUTTON", matches: q => q === ":focus-visible" ? visible : q.startsWith("button"), closest: () => inside ? {} : null });

test("a list keeps its keys, a keyboard-focused button keeps Space and Enter", () => {
  assert.equal(controlTakesKey({ tagName: "SELECT" }, "3"), true);
  assert.equal(controlTakesKey({ tagName: "SELECT" }, "Escape"), false);
  assert.equal(controlTakesKey(button(true), " "), true);
  assert.equal(controlTakesKey(button(true), "3"), false, "a letter or number is still a shortcut");
  assert.equal(controlTakesKey(button(false), " "), false, "after a mouse press Space belongs to the canvas");
  assert.equal(controlTakesKey(button(false, true), "Enter"), true, "inside an open list of choices the buttons come first");
  assert.equal(controlTakesKey(null, " "), false);
});

test("the tree shows a typed step name exactly as typed", () => {
  const names = ["my pin", "feature:bolt", "Bolt 2 2"];
  const sketch = { id: "s", name: "my profile", nameTyped: true, entities: [] };
  const def = { metadata: { authoringSystem: "parametric-v1" }, sketches: [sketch],
    features: names.map((name, i) => ({ id: "f" + i, type: "extrude", name, nameTyped: true, params: {}, references: { sketches: i ? [] : ["s"] } })),
    history: [{ id: "hs", kind: "sketch", targetId: "s" }, ...names.map((_, i) => ({ id: "h" + i, kind: "feature", targetId: "f" + i }))] };
  const shown = JSON.stringify(buildTreeModel(def));
  for (const name of [...names, "my profile"]) assert.ok(shown.includes(`"name":"${name}"`), name);
  assert.equal(friendlyTreeName("feature:bolt", "Extrude"), "Extrude", "a generated key still gets a readable name");
});

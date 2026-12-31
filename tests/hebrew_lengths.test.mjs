import test from "node:test";
import assert from "node:assert/strict";
import { parseLength } from "../js/planning_units.js";

test("a length typed or shown with a Hebrew unit is read back", () => {
  for (const [text, cm] of [["45 ס״מ", 45], ['45ס"מ', 45], ["450 מ״מ", 45], ["4.5 מ׳", 450], ["4.5 מ'", 450], ["\u206845 ס״מ\u2069", 45]])
    assert.equal(+parseLength(text, "in").toFixed(6), cm, text);
  for (const [text, cm] of [["9'-6\"", 289.56], ["108in", 274.32], ["2.74m", 274], ["12", 12]])
    assert.equal(+parseLength(text, "cm").toFixed(6), cm, text);
  assert.ok(Number.isNaN(parseLength("45 אבג", "cm")));
});

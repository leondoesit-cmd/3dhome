/* Item name tags step off each other on the technical plan
   (js/plan2d/tag_layout.js, fed by js/plan2d/room_labels.js). */
import test from "node:test";
import assert from "node:assert/strict";
import { placeTags } from "../js/plan2d/tag_layout.js";

const lamp = (key, x, y, rank = 2) => ({ key, rank, x, y, w: 80, h: 12, slots: [23, -23, 36, -36] });
const overlap = (a, ay, b, by) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y + ay - b.y - by) < (a.h + b.h) / 2;

test("tags that do not meet keep their own spot", () => {
  const out = placeTags([lamp("a", 0, 0), lamp("b", 300, 0)]);
  assert.deepEqual([out.get("a"), out.get("b")], [23, 23]);
});

test("a later tag steps off the earlier one, then is dropped when nothing is free", () => {
  const tags = ["a", "b", "c", "d", "e"].map((key, i) => lamp(key, 200 + i * 3, 200));
  const out = placeTags(tags);
  assert.equal(out.get("a"), 23);
  assert.equal(out.get("b"), -23);
  assert.equal(out.get("e"), null);
  const kept = tags.filter(t => out.get(t.key) !== null);
  for (const a of kept)
    for (const b of kept)
      if (a !== b) assert.ok(!overlap(a, out.get(a.key), b, out.get(b.key)), a.key + " over " + b.key);
});

test("a lower rank chooses first whatever the order given", () => {
  const out = placeTags([lamp("lamp", 0, 0), lamp("table", 0, 0, 1)]);
  assert.equal(out.get("table"), 23);
  assert.equal(out.get("lamp"), -23);
});

test("lamp glyphs are avoided when a slot allows, never at the price of the tag", () => {
  const glyph = { x: 0, y: 23, w: 22, h: 22 };
  assert.equal(placeTags([lamp("a", 0, 0)], [glyph]).get("a"), -23);
  const everywhere = { x: 0, y: 0, w: 200, h: 200 };
  assert.equal(placeTags([lamp("a", 0, 0)], [everywhere]).get("a"), 23);
});

test("nothing carries over between paints, and a tag without a position is left alone", () => {
  placeTags([lamp("a", 0, 0)]);
  const out = placeTags([lamp("b", 0, 0), lamp("c", NaN, 0)]);
  assert.equal(out.get("b"), 23);
  assert.equal(out.has("c"), false);
});

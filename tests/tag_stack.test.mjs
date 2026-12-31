// The 3D pane's tag stacking (js/tag_stack.js), and that a distance pill's
// click box is registered where planner_3d.js drew it (js/keep_paint.js).
import test from "node:test";
import assert from "node:assert/strict";
import { placeTag, stackTags } from "../js/tag_stack.js";

const pane = { w: 390, h: 600 };
const tag = (x, y, w = 100) => ({ x, y, w, h: 22 });
function assertApart(boxes, at) {
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
    const clear = Math.abs(at[i].x - at[j].x) >= (boxes[i].w + boxes[j].w) / 2 ||
      Math.abs(at[i].y - at[j].y) >= (boxes[i].h + boxes[j].h) / 2;
    assert.ok(clear, `tags ${i} and ${j} overlap: ${JSON.stringify([at[i], at[j]])}`);
  }
}
function assertInside(boxes, at) {
  at.forEach((p, i) => {
    assert.ok(p.x - boxes[i].w / 2 >= 0 && p.x + boxes[i].w / 2 <= pane.w, `x of ${i}: ${p.x}`);
    assert.ok(p.y - boxes[i].h / 2 >= 0 && p.y + boxes[i].h / 2 <= pane.h, `y of ${i}: ${p.y}`);
  });
}

test("clear tags stay on their own spots", () => {
  const boxes = [tag(100, 100), tag(280, 100), tag(100, 200)];
  assert.deepEqual(stackTags(boxes, pane), boxes.map(({ x, y }) => ({ x, y })));
});

test("a tag under another one steps off it, by the shortest way", () => {
  const boxes = [tag(200, 300, 130), tag(205, 306, 60)];
  const at = stackTags(boxes, pane);
  assert.deepEqual(at[0], { x: 200, y: 300 }, "the first stays");
  assert.deepEqual(at[1], { x: 205, y: 324 }, "below it, not beside");
});

test("a dense phone view ends with no tag over another, all in the pane", () => {
  const boxes = [];
  for (let i = 0; i < 9; i++) boxes.push(tag(190 + (i % 3) * 7, 300 + (i % 4) * 5, 50 + (i % 3) * 40));
  const at = stackTags(boxes, pane);
  assertApart(boxes, at);
  assertInside(boxes, at);
});

test("at a corner of the pane tags are held whole and still apart", () => {
  const boxes = [tag(388, 598), tag(395, 599), tag(389, 597)];
  const at = stackTags(boxes, pane);
  assertApart(boxes, at);
  assertInside(boxes, at);
});

test("a tag anchored above or below the pane is not dragged into it", () => {
  assert.deepEqual(placeTag([], tag(200, -40), pane), { x: 200, y: -40 });
  assert.deepEqual(placeTag([], tag(200, 900), pane), { x: 200, y: 900 });
});

test("a tag's click box is where it was drawn, live or moved", async () => {
  const { pill3D } = await import("../js/keep_paint.js");
  const { beginPills, pillsOf } = await import("../js/distance_pills.js");
  const context = { save() {}, restore() {}, measureText: (s) => ({ width: s.length * 7 }) };
  const moved = { x: 140, y: 77 };
  const calls = [];
  const o = {
    context,
    project: () => ({ x: 4, y: 50 }),
    label: (pos, text, stack) => { calls.push(stack); return moved; },
  };
  beginPills("3d");
  pill3D(o, { x: 0, y: 0, z: 0 }, "195 cm", { id: 7 }, { gap: 195 });
  assert.deepEqual(calls, [true], "distance tags ask to be stacked");
  const [pill] = pillsOf("3d");
  assert.deepEqual({ x: pill.x, y: pill.y }, { x: moved.x, y: moved.y - 5 });
});

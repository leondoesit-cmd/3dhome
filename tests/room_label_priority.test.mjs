/* Room stamps give way to what is being edited and to a room inside
   (js/plan2d/room_labels.js stampShift). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import * as slots from "../js/plan2d/stamp_slots.js";

const source = readFileSync(new URL("../js/plan2d/room_labels.js", import.meta.url), "utf8");
const loop = (x0, z0, x1, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
const names = ["stampScale", "stampShift", "lineBox", "islandBoxes"];
const bindings = {
  S: { CW: 800, CH: 800, action: null }, rotatePx: (x, y) => ({ x, y }), sx: v => v, sz: v => v,
  roomScreenPoly: r => r.pts.map(p => ({ x: p.x, y: p.z })), labelSize: text => ({ w: text.length * 8, h: 20 }),
  ...slots,
};
function shiftOf(room, texts, obstacles = [], editing = false, furniture = []) {
  const run = new Function(...Object.keys(bindings),
    "let lastOffsets = new Map(), currentOffsets = new Map(); const slotMemo = new Map(), nearbySlots = STAMP_OFFSETS;\n" +
    names.map(n => sourceFunctionText(source, n)).join("\n") + "\nreturn stampShift;")(...Object.values(bindings));
  const lines = texts.map((text, i) => ({ text, big: !i, dy: i ? 12 : -12 }));
  obstacles.editing = editing;
  const shift = run(room, lines, obstacles, [], [], furniture);
  return { lines, shift, boxes: lines.map(l => ({ x: room.cx + shift.dx, y: room.cz + shift.dy + l.dy, w: l.text.length * 8 * shift.scale, h: 20 * shift.scale })) };
}
const meet = (b, [x0, y0, x1, y1]) => b.x + b.w / 2 > x0 && b.x - b.w / 2 < x1 && b.y + b.h / 2 > y0 && b.y - b.h / 2 < y1;
const plain = { key: "1", cx: 200, cz: 200, pts: loop(0, 0, 400, 400) };

test("an ordinary room keeps its whole stamp in the middle", () => {
  const { lines, shift } = shiftOf(plain, ["Hall", "16 m2 usable"]);
  assert.equal(lines.length, 2);
  assert.deepEqual([shift.dx, shift.dy, shift.alpha], [0, 0, undefined]);
});

test("the stamp of a room round another room never lies on the inner one", () => {
  for (const inner of [[80, 80, 320, 320], [100, 40, 380, 300], [150, 150, 250, 250]]) {
    const hall = { ...plain, holes: [loop(...inner)] };
    const { lines, boxes, shift } = shiftOf(hall, ["Hall", "33.9 m2 usable"]);
    assert.ok(lines.length >= 1 && !shift.alpha);
    for (const box of boxes) assert.ok(!meet(box, inner), JSON.stringify([inner, box]));
  }
});

test("while editing, the name alone moves clear, and a stamp with no place waits", () => {
  const pill = { x: 200, y: 200, w: 60, h: 60 };
  const narrow = { key: "2", cx: 200, cz: 200, pts: loop(140, 130, 260, 270) };
  const one = shiftOf(narrow, ["Den", "11.31 m2 use"], [pill], true);
  assert.equal(one.lines.length, 1);
  assert.ok(!meet(one.boxes[0], [170, 170, 230, 230]));
  const none = shiftOf(narrow, ["Den", "11.31 m2 use"], [{ x: 200, y: 200, w: 400, h: 400 }], true);
  assert.equal(none.lines.length, 0);
  // under a service badge, with nothing being edited, it stays and fades
  const faint = shiftOf(narrow, ["Den", "11.31 m2 use"], [{ x: 200, y: 200, w: 400, h: 400 }], false);
  assert.equal(faint.shift.alpha, slots.STAMP_FAINT);
  assert.equal(faint.lines.length, 2);
});

test("a stamp steps off a chair when the room has space, and stays whole when it has not", () => {
  const chair = [175, 180, 225, 220], box = { x: 200, y: 200, w: 50, h: 40 };
  const free = shiftOf(plain, ["Den", "16 m2"], [], false, [box]);
  assert.equal(free.lines.length, 2);
  for (const b of free.boxes) assert.ok(!meet(b, chair), JSON.stringify(b));
  const full = shiftOf(plain, ["Den", "16 m2"], [], false, [{ x: 200, y: 200, w: 390, h: 390 }]);
  assert.equal(full.lines.length, 2);
  assert.deepEqual([full.shift.dx, full.shift.dy, full.shift.alpha], [0, 0, undefined]);
});

test("a narrow room round another prints no name over the inner one", () => {
  const hall = { ...plain, holes: [loop(12, 12, 388, 388)] };
  assert.equal(shiftOf(hall, ["Hall", "2.3 m2"]).lines.length, 0);
});

test("a room too full for its stamp keeps its name readable, small if need be, before it fades", () => {
  // a small bedroom on a phone, two held distances across its middle
  const room = { key: "3", cx: 60, cz: 40, pts: loop(0, 0, 120, 80) };
  const held = [{ x: 60, y: 14, w: 28, h: 16 }, { x: 60, y: 38, w: 28, h: 16 }];
  const { lines, boxes, shift } = shiftOf(room, ["Bedroom 1", "10.8 m2 use"], held);
  assert.equal(lines.length, 1);
  assert.equal(shift.alpha, undefined);
  assert.ok(shift.scale >= 0.7);
  for (const h of held) assert.ok(!meet(boxes[0], [h.x - h.w / 2, h.y - h.h / 2, h.x + h.w / 2, h.y + h.h / 2]));
  assert.ok(boxes[0].y + boxes[0].h / 2 <= 80 && boxes[0].x - boxes[0].w / 2 >= 0);
});

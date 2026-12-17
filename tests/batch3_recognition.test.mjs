import test from "node:test";
import assert from "node:assert/strict";
import { extractJSON, validateFloorplan, toLayout } from "../js/blueprint.js";
import { fillWalls } from "../js/plan_recog/fill_walls.js";
import { measureDimensionLabels } from "../js/plan_recog/dimensions.js";
import { roomLabelScale } from "../js/plan_recog/room_scale.js";

const room = (name, x, y) => ({
  translated_label: name, x, y, dimensions: { width: 300, length: 300 },
});

test("null and blank blueprint coordinates trigger packing while numeric zero is valid", () => {
  const plan = validateFloorplan({ rooms: [room("A", null, " "), room("B", "0", 0)] });
  assert.deepEqual(plan.rooms.map(({ x, y }) => [x, y]), [[null, null], [0, 0]]);
  const { rooms } = toLayout(plan);
  assert.notDeepEqual([rooms[0].x0, rooms[0].z0], [rooms[1].x0, rooms[1].z0]);
});

test("JSON repair retains complete rooms before a partial key or trailing comma", () => {
  const data = { rooms: [{ name: "Bedroom" }] };
  const prefix = JSON.stringify(data).slice(0, -1);
  for (const tail of [', "widt', ", "]) {
    assert.deepEqual(extractJSON(prefix + tail), { data, repaired: true });
  }
  assert.deepEqual(extractJSON('{"rooms":["A", "B').data, { rooms: ["A", "B"] });
});

test("a room visited before its bridge room gets its door on a later pass", () => {
  const plan = validateFloorplan({ rooms: [
    room("A", 0, 0), room("C", 600, 0), room("B", 300, 0), room("Detached", 1200, 0),
  ] });
  const edges = toLayout(plan).doors.map(({ from, to }) => [from, to]);
  assert.deepEqual(edges, [["A", "B"], ["B", "C"], ["Outside", "A"]]);
});

test("filled wall masks preserve even-odd holes, overlaps and adjoining colours", () => {
  const rect = (x, y, w, h) => ({ points: [
    { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h },
  ] });
  const grey = [120, 120, 120], blue = [48, 48, 120];
  const paths = [
    { fill: grey, subpaths: [rect(0, 0, 1000, 40), rect(200, 10, 200, 20)] },
    { fill: grey, subpaths: [rect(100, 10, 200, 20)] },
    { fill: blue, subpaths: [rect(1000, 0, 20, 300)] },
  ];
  const { mask, w, colours } = fillWalls({ width: 1020, height: 300, paths }, 1, { cell: 2 });
  const at = (x, y) => mask[(y / 2) * w + x / 2];
  assert.deepEqual(colours.map(c => c.rgb), [grey, blue]);
  assert.deepEqual([at(150, 20), at(250, 20), at(350, 20), at(1010, 280)], [1, 1, 0, 1]);
});

test("repeated room labels retain scale votes across visit stamp rollover", () => {
  const corners = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const walls = corners.map((a, i) => ({ a, b: corners[(i + 1) % 4], thickness: 10 }));
  const label = { x: 50, y: 50, str: "12 m2", angle: 0, width: 0, size: 1 };
  const scale = roomLabelScale([label], walls);
  assert.ok(scale);
  assert.deepEqual(roomLabelScale(Array(256).fill(label), walls), { ...scale, support: 256 });
});

test("dimension candidates include reversed lines across the orientation-bin boundary", () => {
  const line = { a: { x: 100, y: -0.1 }, b: { x: -100, y: 0.1 } };
  const ticks = [40, -40].map(x => ({ a: { x, y: -2 }, b: { x, y: 2 } }));
  const label = { x: -5, y: 1, str: "80 cm", angle: 0.001, width: 10, size: 3 };
  const [result] = measureDimensionLabels([label], [line, ...ticks]);
  assert.ok(Math.abs(result.spanUnits - 80) < 0.01);
  assert.deepEqual(result.lines, [line]);
  assert.deepEqual(result.ticks, [ticks[1], ticks[0]]);
});

// Drawing-scale evidence beyond tight dimension clusters: labels whose spans
// scatter a few percent (js/plan_recog/dimensions.js loose pass) and the
// printed apartment area against the walls' footprint (area_scale.js).
import test from "node:test";
import assert from "node:assert/strict";
import { dimensionScale } from "../js/plan_recog/dimensions.js";
import { wallFootprint, areaCheck } from "../js/plan_recog/area_scale.js";
import { statedAreas } from "../js/plan_recog/area_labels.js";

// One dimension line per label, each with its own ticks, so every label is
// measured on its own span. spans[i] in sheet units, labels in cm.
function chains(pairs) {
  const segs = [], texts = [];
  pairs.forEach(([cm, span], i) => {
    const y = i * 40;
    segs.push({ a: { x: 0, y }, b: { x: span, y } });
    for (const x of [0, span]) segs.push({ a: { x: x - 3, y: y + 3 }, b: { x: x + 3, y: y - 3 } });
    const str = String(cm);
    texts.push({ str, x: span / 2 - (str.length * 4.4) / 2, y: y - 2, angle: 0, size: 8, width: str.length * 4.4 });
  });
  return { segs, texts };
}

test("dimension scale: labels scattered a few percent around the true scale become a candidate", () => {
  // true scale 2 cm/unit, spans off by -4..+5%: no two readings within 1.5%,
  // so no tight cluster forms; three agree within 8%
  const { segs, texts } = chains([[105, 54.6], [135, 64.3], [173, 84.0], [295, 61.0], [393, 119.0]]);
  const s = dimensionScale(texts, segs);
  const all = [s, ...s.alternatives];
  const loose = all.find((x) => x.loose);
  assert.ok(loose, JSON.stringify(all.map((x) => x.cmPerUnit)));
  assert.ok(Math.abs(loose.cmPerUnit / 2 - 1) < 0.04, `loose reading ${loose.cmPerUnit}`);
  assert.ok(loose.support >= 3);
});

test("dimension scale: two scattered labels do not make a loose candidate", () => {
  const { segs, texts } = chains([[105, 54.6], [135, 64.3], [295, 61.0], [393, 119.0]]);
  const s = dimensionScale(texts, segs);
  assert.ok(![s, ...s.alternatives].some((x) => x.loose));
});

// A 10 x 8 m flat drawn at 2 cm per unit: outer walls 20 cm with a door gap
// and a window gap, one partition.
const K = 2;
const W = (ax, ay, bx, by, t) => ({ a: { x: ax / K, y: ay / K }, b: { x: bx / K, y: by / K }, thickness: t });
const flat = [
  W(0, 0, 1000, 0, 20), W(0, 800, 400, 800, 20), W(500, 800, 1000, 800, 20),
  W(0, 0, 0, 800, 20), W(1000, 0, 1000, 300, 20), W(1000, 500, 1000, 800, 20), W(600, 0, 600, 800, 10),
];

test("wall footprint closes door and window gaps and measures to the outer faces", () => {
  const m2 = wallFootprint(flat, K);
  assert.ok(Math.abs(m2 - 10.2 * 8.2) < 3, `footprint ${m2} m²`);
});

test("area check: a stated area that matches fits; a wrong scale gets the scale that would match", () => {
  assert.equal(areaCheck(flat, K, 84).fit, 1);
  // read at half the true scale the footprint is a quarter: suggest about 2
  const wrong = areaCheck(flat.map((w) => ({ ...w, thickness: w.thickness / 2 })), 1, 84);
  assert.equal(wrong.fit, 0);
  assert.ok(Math.abs(wrong.suggest / K - 1) < 0.06, `suggest ${wrong.suggest}`);
  assert.equal(areaCheck(flat, K, null), null);
});

test("stated area: read from split Hebrew text runs (moved from the triage tool)", () => {
  assert.equal(statedAreas([{ str: "שטח הדירה:" }, { str: "87" }, { str: "מ" }, { str: '"' }, { str: "ר" }]).apartment, 87);
});

// ---- door swings, room-size labels, printed areas in English and tables,
// and the drawing-size seed (gold-set scale failures, 2026-11-29)
import { arcScale } from "../js/plan_recog/vector_plan.js";
import { parseRoomDim, parseRoomSize, roomLabelScale } from "../js/plan_recog/room_scale.js";
import { mainDrawingBox, seedScale, footprintShare } from "../js/plan_recog/area_scale.js";

const quarter = (r) => ({ r, sweep: Math.PI / 2 });

test("door swings: the doors, not the many small fixture arcs, set the scale", () => {
  // 30 basin/cushion arcs of 2–4 units and five 40-unit door leaves (80 cm at 2 cm/unit)
  const arcs = [...Array.from({ length: 30 }, (_, i) => quarter(2 + (i % 3))), ...[39, 40, 40, 41, 42].map(quarter)];
  const s = arcScale(arcs);
  assert.ok(Math.abs(s.cmPerUnit / 2 - 1) < 0.05, `door scale ${s.cmPerUnit}`);
  assert.equal(s.support, 5);
  // one stray big curve does not count as the door size
  assert.ok(Math.abs(arcScale([...arcs, quarter(200)]).cmPerUnit / 2 - 1) < 0.05);
});

test("room-size labels: bare inside sizes and slash pairs parse; other numbers do not", () => {
  assert.equal(parseRoomDim("319"), 319);
  assert.equal(parseRoomDim("-334-"), 334);
  assert.equal(parseRoomDim("12"), null);
  assert.equal(parseRoomDim("2021"), null);
  assert.equal(parseRoomDim("3.40"), null);
  assert.deepEqual(parseRoomSize("296/481"), [[{ cm: 296 }], [{ cm: 481 }]]);
  assert.equal(parseRoomSize("1/4"), null);
});

// a row of rooms 150 x 200 units with 10-unit walls, drawn at 2 cm/unit:
// the inside of each is 300 x 400 cm
function roomRow(n) {
  const walls = [], T = 10;
  const W = (ax, ay, bx, by) => walls.push({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: T });
  W(0, 0, n * 160, 0); W(0, 210, n * 160, 210);
  for (let i = 0; i <= n; i++) W(i * 160, 0, i * 160, 210);
  return walls;
}
const label = (str, x, y) => ({ str, x, y, angle: 0, size: 8, width: str.length * 4.4 });

test("room labels: bare inside sizes in several rooms give the scale; two rooms are not enough", () => {
  const walls = roomRow(4);
  const texts = [0, 1, 2, 3].flatMap((i) => [label("300", i * 160 + 70, 100), label("400", i * 160 + 70, 120)]);
  const s = roomLabelScale(texts, walls);
  assert.ok(s && Math.abs(s.cmPerUnit / 2 - 1) < 0.04, JSON.stringify(s));
  assert.ok(s.sizesOnly && s.support >= 5);
  assert.equal(roomLabelScale(texts.slice(0, 2), walls), null);
});

test("stated area: English sales sheets and area tables", () => {
  assert.equal(statedAreas([{ str: "Apartment area: approx. 144 sqm", x: 76, y: 241 }, { str: "Balcony area: approx. 22 sqm", x: 76, y: 268 }]).apartment, 144);
  const table = [
    { str: "46", x: 1439, y: 343, size: 8 },
    { str: "Apartment Area, sqm", x: 1319, y: 407, size: 8 }, { str: "100", x: 1438, y: 407, size: 8 },
    { str: "Balcony Area, sqm", x: 1319, y: 423, size: 8 }, { str: "12", x: 1441, y: 423, size: 8 },
  ];
  assert.equal(statedAreas(table).apartment, 100);
});

test("drawing-size seed: the plan's box, not the frame or title block, and the scale a stated area implies", () => {
  const L = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
  // sheet frame 0..1000, a 300 x 200 plan at 100..400 / 100..300, a title block at 800..980
  const lines = [L(0, 0, 1000, 0), L(1000, 0, 1000, 700), L(1000, 700, 0, 700), L(0, 700, 0, 0),
    ...roomRow(2).map((w) => L(w.a.x * (300 / 320) + 100, w.a.y * (200 / 210) + 100, w.b.x * (300 / 320) + 100, w.b.y * (200 / 210) + 100)),
    L(800, 500, 980, 500), L(800, 560, 980, 560), L(800, 620, 980, 620), L(800, 500, 800, 680), L(980, 500, 980, 680)];
  const box = mainDrawingBox(lines);
  assert.ok(box.x0 > 80 && box.x0 < 110 && box.x1 > 390 && box.x1 < 420, JSON.stringify(box));
  assert.ok(box.y0 > 80 && box.y1 < 320, JSON.stringify(box));
  // a 300 x 200 unit box at 2 cm/unit is 24 m²; a flat filling 70% of it is 16.8 m²
  const k = seedScale({ x0: 0, y0: 0, x1: 300, y1: 200 }, 16.8);
  assert.ok(Math.abs(k / 2 - 1) < 0.01, `seed ${k}`);
  assert.ok(Math.abs(footprintShare(16.8, 2, { x0: 0, y0: 0, x1: 300, y1: 200 }) - 0.7) < 1e-9);
});

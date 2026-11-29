// In-browser model runtime helpers (js/ml/ort_runtime.js) and the door
// and window labels the training set is built from (tools/ml_dataset.mjs,
// tools/ml_windows.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { preprocess, decodeDetr, decodeYoloE2E } from "../js/ml/ort_runtime.js";
import { doorBoxes } from "../tools/ml_dataset.mjs";
import { windowBoxes } from "../tools/ml_windows.mjs";

test("preprocess: stretches to the square input, planar RGB, optional mean/std", () => {
  // 2 x 1 image: a red pixel then a white one
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 255, 255, 255, 255]);
  const t = preprocess(rgba, 2, 1, 2);
  assert.equal(t.length, 3 * 4);
  assert.deepEqual([...t.slice(0, 4)], [1, 1, 1, 1]); // red plane
  assert.deepEqual([...t.slice(4, 8)], [0, 1, 0, 1]); // green plane: left column red, right white
  const n = preprocess(rgba, 2, 1, 2, { mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5] });
  assert.equal(n[4], -1);
});

test("decoders: DETR logits/boxes and YOLO end-to-end rows give the same detections", () => {
  // one confident query (class 1) and one weak one
  const logits = new Float32Array([-5, 4, -5, -5, -5, -1]);
  const boxes = new Float32Array([0.5, 0.5, 0.2, 0.4, 0.1, 0.1, 0.05, 0.05]);
  const d = decodeDetr(logits, boxes, 2, 3, 0.5);
  assert.equal(d.length, 1);
  assert.equal(d[0].label, 1);
  assert.deepEqual(d[0].box.map((v) => +v.toFixed(3)), [0.4, 0.3, 0.6, 0.7]);
  const rows = new Float32Array([256, 192, 384, 448, 0.9, 1, 10, 10, 20, 20, 0.1, 0]);
  const y = decodeYoloE2E(rows, 2, 640, 0.5);
  assert.equal(y.length, 1);
  assert.deepEqual(y[0].box, [0.4, 0.3, 0.6, 0.7]);
  assert.equal(y[0].label, 1);
});

test("door labels: quarter arcs of a door leaf's radius at the page scale, each once", () => {
  const q = (cx, cy, r) => ({ center: { x: cx, y: cy }, r, sweep: Math.PI / 2, start: { x: cx + r, y: cy }, end: { x: cx, y: cy + r }, mid: { x: cx + r * Math.SQRT1_2, y: cy + r * Math.SQRT1_2 } });
  const k = 2; // cm per unit: an 80 cm leaf is 40 units
  const boxes = doorBoxes([q(0, 0, 40), q(0, 0, 40), q(100, 0, 10), q(200, 0, 40)], k);
  assert.equal(boxes.length, 2); // the duplicate and the 20 cm arc are dropped
  assert.deepEqual([boxes[0].x0, boxes[0].y0, boxes[0].x1, boxes[0].y1], [0, 0, 40, 40]);
  // a half circle (a round table edge) is not a door
  assert.equal(doorBoxes([{ ...q(0, 0, 40), sweep: Math.PI }], k).length, 0);
});

test("windowBoxes: only multi-line glazing in an outside wall is a sure window", () => {
  // a 1000 x 600 cm box (1 unit = 1 cm) split by a partition at x = 500
  const W = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 20 });
  const walls = [W(0, 0, 1000, 0), W(1000, 0, 1000, 600), W(1000, 600, 0, 600), W(0, 600, 0, 0), W(500, 0, 500, 600)];
  const win = (wall, x, y, glazing, width = 120) => ({ type: "window", wall, center: { x, y }, width, glazing });
  const plan = { cmPerUnit: 1, walls, openings: [
    win(0, 250, 0, 3), // outside wall, three glazing lines: sure
    win(0, 750, 0, 1), // outside wall, one line: unsure
    win(4, 500, 300, 2), // partition, open on neither side: unsure
    win(2, 250, 600, 2, 600), // too wide for a window: unsure
    { type: "door", wall: 3, center: { x: 0, y: 300 }, width: 90 },
  ] };
  const { boxes, erase } = windowBoxes(plan);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].cls, "window");
  assert.ok(boxes[0].x0 < 250 && boxes[0].x1 > 250 && boxes[0].y0 < 0 && boxes[0].y1 > 0);
  assert.equal(erase.length, 3);
  assert.ok(erase.every((e) => !("cls" in e)));
});

test("gap classifier crop matches the training crop (PIL) within resize tolerance", async () => {
  const { gapCropRect, cropToTensor } = await import("../js/ml/gap_classifier.js");
  const { readFileSync } = await import("node:fs");
  const ref = JSON.parse(readFileSync(new URL("./fixtures/gap_crop_ref.json", import.meta.url), "utf8"));
  // the same synthetic page tools/ml_gap_crops.py cropped: red ramp across,
  // green ramp down, a blue bar
  const rgba = new Uint8ClampedArray(ref.w * ref.h * 4);
  for (let y = 0; y < ref.h; y++) for (let x = 0; x < ref.w; x++) {
    const i = (y * ref.w + x) * 4;
    rgba[i] = Math.floor((x * 255) / ref.w); rgba[i + 1] = Math.floor((y * 255) / ref.h);
    rgba[i + 2] = y >= 60 && y < 70 && x >= 40 && x < 200 ? 255 : 0; rgba[i + 3] = 255;
  }
  for (const c of ref.cases) {
    const rect = gapCropRect(c.box, 2, 1);
    const t = cropToTensor(rgba, ref.w, ref.h, rect, 128);
    const grey = Array.from({ length: c.grey.length }, (_, j) => t[j * 97]);
    const err = grey.reduce((m, g, j) => Math.max(m, Math.abs(g - c.grey[j])), 0);
    assert.ok(err < 0.06, `max grey difference ${err.toFixed(3)} (rotate=${rect.rotate})`);
  }
});

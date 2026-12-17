// The drawing scale from standard-size fixtures (js/plan_recog/fixture_scale.js):
// the reading itself, and when it may overrule the recognizer's own scale.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtureScale, shouldRescale } from "../js/plan_recog/fixture_scale.js";

// fixtures drawn at 2 cm per sheet unit
const box = (cls, w, h, score = 0.9) => ({ cls, score, x0: 100, y0: 100, x1: 100 + w, y1: 100 + h });
const at2 = [box("washer", 29, 27), box("toilet", 21, 29.5), box("bed", 47.5, 98.5), box("wardrobe", 87, 28.5), box("bathtub", 80, 35)];

test("fixture scale: the median of the per-fixture readings, with their agreement", () => {
  const est = fixtureScale(at2);
  assert.equal(est.support, 5);
  assert.ok(Math.abs(est.cmPerUnit - 2) < 0.02, `k ${est.cmPerUnit}`);
  assert.ok(est.spread < 0.05);
});

test("fixture scale: unsure detections, other classes and too few fixtures give nothing", () => {
  assert.equal(fixtureScale([box("washer", 29, 27), box("toilet", 21, 29.5, 0.2), box("door", 40, 40), box("sink", 30, 20)]), null);
  // a shower read as a bathtub reads half: the spread shows it
  const mixed = fixtureScale([box("washer", 29, 27), box("bathtub", 40, 35), box("bathtub", 40, 35), box("toilet", 21, 29.5)]);
  assert.ok(mixed.spread > 0.25);
});

test("rescale: weak scales give way past 5%, labelled readings past 20%, printed scales never", () => {
  const est = { cmPerUnit: 2, support: 5, spread: 0.1 };
  assert.equal(shouldRescale({ cmPerUnit: 2.3, source: "door-swings" }, est), true);
  assert.equal(shouldRescale({ cmPerUnit: 2.06, source: "door-swings" }, est), false);
  assert.equal(shouldRescale({ cmPerUnit: 2.4, source: "stated-area" }, est), true);
  assert.equal(shouldRescale({ cmPerUnit: 2.3, source: "dimensions" }, est), false);
  assert.equal(shouldRescale({ cmPerUnit: 2.6, source: "dimensions" }, est), true);
  assert.equal(shouldRescale({ cmPerUnit: 3, source: "scale-note" }, est), false);
  assert.equal(shouldRescale({ cmPerUnit: 3, source: "given" }, est), false);
  assert.equal(shouldRescale({ cmPerUnit: 2.6, source: "door-swings" }, { ...est, spread: 0.4 }), false);
  assert.equal(shouldRescale({ cmPerUnit: 2.6, source: "door-swings" }, null), false);
});

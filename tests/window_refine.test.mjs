// Classifier-decided windows of a vector plan (js/plan_recog/window_refine.js):
// which gaps and detector boxes are classified, and how the votes land.
import test from "node:test";
import assert from "node:assert/strict";
import { windowCandidates, applyWindowVotes } from "../js/plan_recog/window_refine.js";

// a 1000 x 600 cm box, 1 unit = 1 cm, walls 20 cm thick
const W = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 20 });
const plan = () => ({
  cmPerUnit: 1,
  walls: [W(0, 0, 1000, 0), W(1000, 0, 1000, 600), W(1000, 600, 0, 600), W(0, 600, 0, 0)],
  openings: [
    { type: "window", wall: 0, center: { x: 200, y: 0 }, width: 120, glazing: 1 },
    { type: "passage", wall: 2, center: { x: 500, y: 600 }, width: 90 },
    { type: "door", wall: 3, center: { x: 0, y: 300 }, width: 90, swing: 1 },
  ],
});

test("candidates: every non-door gap, plus detector boxes no gap covers", () => {
  const dets = [
    { x0: 140, y0: -10, x1: 260, y1: 10, score: 0.9 }, // the same window as gap 0
    { x0: 990, y0: 200, x1: 1010, y1: 350, score: 0.4 }, // a window on the east wall
  ];
  const c = windowCandidates(plan(), dets);
  assert.deepEqual(c.map((x) => x.opening ?? "det"), [0, 1, "det"]);
});

test("votes: gaps become window or passage; an accepted detector box becomes a window on its wall", () => {
  const p = plan();
  const c = windowCandidates(p, [{ x0: 990, y0: 200, x1: 1010, y1: 350, score: 0.4 }, { x0: 600, y0: 590, x1: 700, y1: 610, score: 0.2 }]);
  const res = applyWindowVotes(p, c, [0.1, 0.8, 0.9, 0.3]);
  assert.equal(res.plan.openings[0].type, "passage", "a one-line 'window' the classifier rejects");
  assert.equal(res.plan.openings[1].type, "window");
  assert.equal(res.plan.openings[2].type, "door", "doors are never voted on");
  assert.equal(res.added, 1);
  const added = res.plan.openings[3];
  assert.equal(added.wall, 1);
  assert.equal(added.type, "window");
  assert.ok(Math.abs(added.center.x - 1000) < 1e-9 && Math.abs(added.center.y - 275) < 1e-9);
  assert.ok(Math.abs(added.width - 150) < 1e-9);
  assert.equal(p.openings[0].type, "window", "the input plan is not changed");
});

test("votes: a detector window overlapping an opening on the same wall is not added", () => {
  const p = plan();
  const c = [{ x0: 450, y0: 590, x1: 600, y1: 610, detection: true }];
  assert.equal(applyWindowVotes(p, c, [0.99]).added, 0);
});

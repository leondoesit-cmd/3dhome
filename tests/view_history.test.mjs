import test from "node:test";
import assert from "node:assert/strict";
import { createViewHistory } from "../js/core/view_history.js";

function rig(options) {
  let now = 0, next = 1;
  const timers = new Map();
  const history = createViewHistory({ ...options, delay: 300, schedule: (run, ms) => { timers.set(next, { run, at: now + ms }); return next++; }, cancel: id => timers.delete(id) });
  const pass = ms => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run(); } };
  return { history, pass };
}
const pose = (az, dist = 100) => ({ az, el: 0.4, dist, zoom: 1, worldTarget: { x: 0, y: 0, z: 0 }, projection: "perspective" });

test("an orbit and a run of wheel clicks are one step each", () => {
  const { history, pass } = rig();
  history.seen(pose(0)); pass(400);
  history.hold(true);
  for (let i = 1; i <= 20; i++) { history.seen(pose(i / 10)); pass(50); }
  pass(5000);                       // hand resting with the button down
  history.seen(pose(2.5));
  history.hold(false); pass(400);
  for (let i = 1; i <= 6; i++) { history.seen(pose(2.5, 100 / 1.12 ** i)); pass(120); }
  pass(400);
  assert.equal(history.size(), 3);
  assert.equal(history.back().az, 2.5);
  assert.equal(history.back().az, 0);
  assert.equal(history.back(), null);
  assert.equal(history.forward().dist, 100);
  assert.ok(history.forward().dist < 60);
  assert.equal(history.canForward(), false);
});

test("going back right after a move returns to the view before it", () => {
  const { history, pass } = rig();
  history.seen(pose(0)); pass(400);
  history.seen(pose(1)); pass(10);
  assert.equal(history.canBack(), true);
  assert.equal(history.back().az, 0);
  history.seen(pose(0)); pass(400);     // the redraw of the restored pose is no new step
  assert.equal(history.canForward(), true);
  assert.equal(history.forward().az, 1);
});

test("a new view after going back drops the ones ahead; the list is bounded and per document", () => {
  const { history, pass } = rig({ limit: 4 });
  for (let i = 0; i < 9; i++) { history.seen(pose(i)); pass(400); }
  assert.equal(history.size(), 4);
  history.back(); history.back();
  history.seen(pose(50)); pass(400);
  assert.equal(history.canForward(), false);
  assert.equal(history.back().az, 6);
  history.reset();
  assert.deepEqual([history.canBack(), history.canForward(), history.size()], [false, false, 0]);
});

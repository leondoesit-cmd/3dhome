import test from "node:test";
import assert from "node:assert/strict";
import { localToWorld, symbolPrims } from "../js/plan_symbols.js";
import { stairLayout } from "../js/stair_layout.js";
import { moveSurveyWalker, navigationPosition, stairSupport } from "../js/navigation_geometry.js";

const profile = { stepHeight: 22, slopeLimit: 45, radius: 18, height: 165 };
const designed = (runs, turns, extra = {}) => {
  const stair = { v: 1, width: 90, going: 28, runs, turns, turnType: "landing", ...extra };
  const lay = stairLayout({ h: 272, configuration: { stair } });
  return { id: 7, type: "stairs", x: 300, z: 200, rot: 0, w: lay.w, d: lay.d, h: 272, configuration: { stair } };
};
const scene = (it) => ({ items: [it], walls: [], nodes: [], openings: [], slabOpenings: [] });

function climb(it) {
  const state = scene(it), walk = stairLayout(it).walk.map((p) => localToWorld(it, p.x, p.z));
  let at = { ...walk[0], y: 0 }, steepest = 0;
  for (const to of walk) {
    for (let guard = 0; guard < 200 && Math.hypot(to.x - at.x, to.z - at.z) > 1; guard++) {
      const d = Math.hypot(to.x - at.x, to.z - at.z), step = Math.min(6, d);
      const next = moveSurveyWalker(state, at, ((to.x - at.x) / d) * step, ((to.z - at.z) / d) * step, profile);
      assert.ok(next.y >= at.y - 0.5, "never sinks on the way up");
      steepest = Math.max(steepest, next.y - at.y);
      at = next;
    }
  }
  return { at, steepest, end: walk[walk.length - 1] };
}

test("an L, a U and a winder stair are climbed from the foot to the full rise", () => {
  for (const it of [designed([7, 7], ["R"]), designed([7, 0, 7], ["L", "L"]), designed([6, 6], ["L"], { turnType: "winder" }), { ...designed([7, 7], ["R"]), rot: 90 }]) {
    const { at, steepest, end } = climb(it);
    assert.ok(Math.hypot(at.x - end.x, at.z - end.z) < 2, "reaches the top step");
    assert.ok(at.y > 255, `climbed to ${at.y}`);
    assert.ok(steepest < 19, `no jump of a whole flight (${steepest})`);
  }
});

test("a landing is level, and the corner an L leaves empty is floor", () => {
  const it = designed([7, 7], ["R"]), state = scene(it), lay = stairLayout(it);
  const landing = lay.steps.find((s) => s.kind === "landing");
  const mid = landing.poly.reduce((m, p) => ({ x: m.x + p.x / 4, z: m.z + p.z / 4 }), { x: 0, z: 0 });
  const at = (x, z) => stairSupport(state, localToWorld(it, x, z), profile);
  assert.ok(Math.abs(at(mid.x, mid.z).y - landing.top) < 0.01);
  assert.ok(Math.abs(at(mid.x + 20, mid.z - 20).y - landing.top) < 0.01);
  const corner = localToWorld(it, it.w / 2 - 25, it.d / 2 - 25);
  assert.equal(stairSupport(state, corner, profile), null);
  assert.deepEqual(navigationPosition(state, corner, profile), { clear: true, y: 0, stairId: null });
});

test("a flight is not climbed through its side", () => {
  const it = designed([7, 7], ["R"]), state = scene(it);
  const start = { ...localToWorld(it, it.w / 2 - 25, 20), y: 0 };
  const end = moveSurveyWalker(state, start, -it.w, 0, profile);
  assert.equal(end.y, 0);
  assert.equal(end.hit, true);
});

test("a raw item prints its catalogue variant's shape", () => {
  const it = { type: "stairs", w: 200, d: 260, h: 270, steps: 14 };
  const prims = (extra) => JSON.stringify(symbolPrims("stairs", 200, 260, { ...it, ...extra }));
  assert.equal(prims({ variant: "lShape" }), prims({ shape: "L" }));
  assert.equal(prims({ variant: "curved" }), prims({ shape: "curved" }));
  assert.notEqual(prims({ variant: "lShape" }), prims({}));
});

import test from "node:test";
import assert from "node:assert/strict";
import { inferExtensionSnap, inferLineDirectionSnap, inferLineRelations, inferOrthoSnap, inferWokenAlignment, liveWokenPoints, wakeSnapPoint } from "../js/modeler_inference.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

test("snapped points wake, newest last, four at most, no repeats", () => {
  let woken = [];
  for (let i = 0; i < 6; i++) woken = wakeSnapPoint(woken, { u: i, v: 0, k: "e" });
  assert.deepEqual(woken.map(p => p.u), [2, 3, 4, 5]);
  woken = wakeSnapPoint(woken, { u: 3, v: 0, k: "e" });
  assert.deepEqual(woken.map(p => p.u), [2, 4, 5, 3]);
  assert.equal(wakeSnapPoint([], { u: 1, v: 1, k: "on" }).length, 0, "a spot on a curve is not a point");
  assert.equal(wakeSnapPoint([], { u: 1, v: 1, k: "c" }).length, 1);
});

test("a woken point whose geometry went stops guiding", () => {
  const woken = [{ u: 0, v: 0, k: "e" }, { u: 5, v: 5, k: "e" }];
  assert.deepEqual(liveWokenPoints(woken, [{ u: 5, v: 5, k: "e" }]), [{ u: 5, v: 5, k: "e" }]);
});

test("the pointer lines up with woken points within 8 px", () => {
  const woken = [{ u: 10, v: 0, k: "e" }, { u: 0, v: 20, k: "e" }];
  // 10 px per cm: 8 px is 0.8 cm
  const vertical = inferWokenAlignment({ u: 10.5, v: 7 }, woken, 10);
  assert.deepEqual(vertical.point, { u: 10, v: 7 });
  assert.equal(vertical.guides.length, 1);
  const both = inferWokenAlignment({ u: 10.3, v: 19.6 }, woken, 10);
  assert.deepEqual(both.point, { u: 10, v: 20 }, "two woken points give their crossing");
  assert.equal(both.guides.length, 2);
  assert.equal(inferWokenAlignment({ u: 12, v: 7 }, woken, 10), null);
});

test("a horizontal lock aligns only u, a vertical one only v", () => {
  const woken = [{ u: 10, v: 3, k: "e" }];
  assert.deepEqual(inferWokenAlignment({ u: 10.4, v: 0 }, woken, 10, "h").point, { u: 10, v: 0 });
  assert.equal(inferWokenAlignment({ u: 4, v: 3.2 }, woken, 10, "h"), null);
  assert.deepEqual(inferWokenAlignment({ u: 4, v: 3.2 }, woken, 10, "v").point, { u: 4, v: 3 });
});

test("near the woken point itself only one axis aligns, leaving the point snap to the pick", () => {
  const out = inferWokenAlignment({ u: 10.2, v: 3.5 }, [{ u: 10, v: 3, k: "e" }], 10);
  assert.deepEqual(out.point, { u: 10, v: 3.5 });
});

function sketchSnapFixture(wokenLive, picked) {
  const E = { osnap: true, scl: 50, wokenLive };
  const deps = {
    E, snapV: v => v, snapTargets: () => [], onCurveTargets: () => [], ensureSketch: () => ({}),
    wakeHoveredSnap: () => {}, pickSnap: () => ({ snap: picked }),
    inferOrthoSnap, inferLineDirectionSnap, inferExtensionSnap, inferWokenAlignment,
    sketchLineSegments: () => [{ id: 'diagonal', a: { u: 0, v: 3 }, b: { u: 5, v: 8 } }],
  };
  const snap = new Function(...Object.keys(deps), `${sourceFunctionText(modelerSource(), "snapPt")}\nreturn snapPt;`)(...Object.values(deps));
  return { E, snap };
}

test("Shift locks the line before direction and woken guides, and explicit point snaps still win", () => {
  const origin = { u: 0, v: 0 }, pointer = { u: 1, v: 0.99 };
  const { E, snap } = sketchSnapFixture([{ u: 1.45, v: 3 }, { u: 3, v: 0.1 }]);
  assert.equal(snap(pointer, null, origin).v > 0.9, true);
  assert.equal(E._osnap.k, "par");
  assert.deepEqual(snap(pointer, null, origin, true), { u: 1.45, v: 0 });
  assert.equal(E._osnap.k, "h");
  const picked = sketchSnapFixture([], { u: 1, v: 0.98, pointId: "p", k: "e" });
  assert.deepEqual(picked.snap(pointer, null, origin, true), { u: 1, v: 0.98, pointId: "p" });
});

test("a woken guide places a point without adding a new orientation relation", () => {
  const origin = { u: 0, v: 0 };
  const { E, snap } = sketchSnapFixture([{ u: 5, v: 0 }]);
  const line = { id: "line", b: "end" };
  const placed = snap({ u: 0.5, v: 0.1 }, null, origin);
  assert.deepEqual(placed, { u: 0.5, v: 0 });
  assert.equal(E._osnap.k, "wake");
  assert.deepEqual(inferLineRelations(line, origin, placed, E._osnap), []);
  const almost = snap({ u: 0.5, v: 0.02 }, null, origin);
  assert.deepEqual(inferLineRelations(line, origin, almost, E._osnap), [{ type: "horizontal", entity: "line" }]);
});

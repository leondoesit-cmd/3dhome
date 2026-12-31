import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMassProperties } from "../js/cad_mass_properties.js";

/* A circular pattern draws its copy turned; the mass card must weigh it there. */
test("mass properties stand a turned pattern copy where it is drawn", async () => {
  const box = { id: "a", kind: "box", x0: 0, x1: 4, y0: 0, y1: 4, z0: 0, z1: 3 };
  const turned = { ...box, id: "b", patternRotations: [{ axis: "y", angle: Math.PI, pivot: { x: 10, y: 0, z: 0 } }] };
  const mass = await evaluateMassProperties({ parts: [box, turned] });
  assert.equal(mass.accuracy, "exact");
  assert.ok(Math.abs(mass.volumeCm3 - 96) < 1e-6);
  assert.deepEqual([mass.centerOfMass.x, mass.centerOfMass.y, mass.centerOfMass.z].map(Math.round), [10, 2, 0]);
  assert.ok(Math.abs(mass.bounds.min.x - 0) < 1e-3 && Math.abs(mass.bounds.max.x - 20) < 1e-3);
});

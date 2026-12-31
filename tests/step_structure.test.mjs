import test from "node:test";
import assert from "node:assert/strict";
import { disposeBrep, importStep, makeBrepPrimitive, shapeMassProperties } from "../js/cad_kernel.js";
import { exportStructuredStep, readStepStructure } from "../js/cad_kernel/step_structure.js";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1], at = (x, y, z, matrix = IDENTITY) => ({ matrix, translation: { x, y, z } });

test("structured STEP: names, nesting, shared parts, colours and placed geometry survive", async () => {
  const plate = await makeBrepPrimitive({ type: "box", w: 10, h: 1, d: 10 }), pin = await makeBrepPrimitive({ type: "cylinder", r: 1, h: 4 });
  let read;
  try {
    const pinNode = (n, placement) => ({ name: "Pin", instanceName: "Pin:" + n, color: "#336699", brep: pin, placement });
    const stand = { name: "Stand O'Neil", children: [{ name: "לוח בסיס", color: "#ff0000", brep: plate }, pinNode(1, at(2, 1, 2)), pinNode(2, at(8, 1, 8))] };
    // A quarter turn about Z sends x to y: the second stand must stay a rigid instance.
    const bytes = await exportStructuredStep({ name: "Top", children: [{ ...stand, key: "stand" }, { ...stand, key: "stand", placement: at(50, 0, 0, [0, -1, 0, 1, 0, 0, 0, 0, 1]) }] });
    const step = readStepStructure(bytes);
    assert.deepEqual(step.products.slice().sort(), ["Pin", "Stand O'Neil", "Top", "לוח בסיס"].sort());
    assert.equal(step.solids, 2, "each part is written once");
    const usage = step.usages.map((u) => [u.parent, u.child, u.name].join(">")).sort();
    assert.deepEqual(usage, ["Stand O'Neil>Pin>Pin:1", "Stand O'Neil>Pin>Pin:2", "Stand O'Neil>לוח בסיס>לוח בסיס", "Top>Stand O'Neil>Stand O'Neil", "Top>Stand O'Neil>Stand O'Neil"].sort());
    assert.deepEqual(step.dangling, []); assert.equal(step.millimetres, true); assert.ok(step.styled >= 2);
    const has = (r, g, b) => step.colours.some((c) => Math.hypot(c[0] - r, c[1] - g, c[2] - b) < 0.005);
    assert.ok(has(0.2, 0.4, 0.6), JSON.stringify(step.colours)); assert.ok(has(1, 0, 0) || new TextDecoder().decode(bytes).includes("'red'"));
    read = await importStep(bytes, "structured.step");
    const mass = await shapeMassProperties(read);
    assert.equal(mass.solidCount, 6);
    assert.ok(Math.abs(mass.volume - 2 * (100 + 8 * Math.PI)) < 1e-6);
    assert.ok(Math.abs(mass.bounds.min.x - 0) < 1e-6 && Math.abs(mass.bounds.max.x - 50) < 1e-6 && Math.abs(mass.bounds.max.y - 10) < 1e-6, JSON.stringify(mass.bounds));
  } finally { [plate, pin, read].forEach((body) => body && disposeBrep(body)); }
});

// Evaluate requests through the real CAD worker executor and kernel.
import test from "node:test";
import assert from "node:assert/strict";
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";
import { cadWorkerDocument } from "../js/core/cad_worker_client.js";
import { cadWorkerTransferList } from "../js/cad_worker.js";
import { interferenceDocument } from "../js/core/worker_interference.js";
import { createFeatureDefinition, createPartDocument } from "../js/core/parametric_document.js";
import { disposeBrep, importStep, shapeMassProperties } from "../js/cad_kernel.js";
import { readStepStructure } from "../js/cad_kernel/step_structure.js";
import { runSteps } from "../js/core/worker_analysis.js";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1], at = (x, y = 0, z = 0) => ({ matrix: IDENTITY, translation: { x, y, z } });
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
function part(type, params) {
  const document = createPartDocument({ metadata: { authoringSystem: "parametric-v1" } });
  createFeatureDefinition(document, type, { id: "body", name: "Body", params });
  return document;
}
const box = part("box", { x: 0, y: 0, z: 0, w: 4, h: 2, d: 6 });
const sources = [{ document: box, canonical: true }], exact = (placement, extra) => ({ source: 0, head: "body", label: "Box", placement, ...extra });
const execute = createCadWorkerExecutor();

// A 1 cm cube as an ASCII STL in millimetres, Z up.
function cubeStl(mm = 10) {
  const v = [[0, 0, 0], [mm, 0, 0], [mm, mm, 0], [0, mm, 0], [0, 0, mm], [mm, 0, mm], [mm, mm, mm], [0, mm, mm]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const facets = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).map((t) => "facet normal 0 0 0\nouter loop\n" + t.map((i) => "vertex " + v[i].join(" ")).join("\n") + "\nendloop\nendfacet");
  return new TextEncoder().encode("solid cube\n" + facets.join("\n") + "\nendsolid cube\n");
}

test("a mesh file is read, encoded in the chosen unit and displayed again", async () => {
  const bytes = cubeStl(), read = await execute({ kind: "mesh-read", name: "cube.stl", bytes });
  assert.equal(read.triangleCount, 12); assert.equal(read.unit, null); assert.deepEqual(read.hi, [10, 10, 10]); assert.equal(read.positions, undefined);
  const saved = await execute({ kind: "mesh-encode", name: "cube.stl", bytes, unitCm: 2.54, upAxis: "z" });
  assert.equal(saved.closed, true); near(saved.bounds.x1, 25.4); near(saved.bounds.y1, 25.4); near(saved.bounds.z0, -25.4);
  const shown = await execute({ kind: "mesh-display", payload: JSON.parse(JSON.stringify(saved.payload)) });
  assert.equal(shown.vertices.length, 24); assert.equal(shown.indices.length, 36); assert.equal(shown.lines.length, 24, "twelve creases, no diagonals");
  assert.equal(cadWorkerTransferList(shown).length, 4);
  await assert.rejects(execute({ kind: "mesh-read", name: "cube.stl", bytes: bytes.subarray(0, 300) }), /truncated|empty/);
});

test("draft, thickness and overhang run on the rebuilt exact body, in place", async () => {
  const request = { kind: "analyze", sources, bodies: [exact(at(10))], deflection: 0.01 };
  const thick = await execute({ ...request, analysis: "thickness", settings: { min: 2.5, budget: 2000 } });
  near(thick.min, 2); near(thick.max, 6); near(thick.thinArea, 48, 1e-3); assert.ok(thick.positions instanceof Float32Array);
  assert.ok(Math.min(...thick.positions.filter((_, i) => i % 3 === 0)) >= 10 - 1e-6, "results are in assembly space");
  const draft = await execute({ ...request, analysis: "draft", settings: { direction: [0, 1, 0], minDraft: 2, budget: 2000 } });
  assert.equal(draft.needsDraft.length, 4); assert.equal(draft.names.length, 6); assert.equal(draft.undercuts.length, 0);
  const over = await execute({ ...request, analysis: "overhang", settings: { up: [0, 1, 0], budget: 2000 } });
  near(over.contact, 24, 1e-3); near(over.area, 0);
  const best = await execute({ ...request, analysis: "orient", settings: {} });
  near(best.best[0].area, 0); near(Math.max(...best.best[0].up.map(Math.abs)), 1, 1e-6);
});

test("a cancelled analysis stops between steps", async () => {
  const controller = new AbortController(); let steps = 0;
  await assert.rejects(runSteps((function* () { for (;;) { if (++steps === 3) controller.abort(); yield 0; } })(), { signal: controller.signal, cancellationCheckpoint: async () => {} }), { name: "AbortError" });
  assert.equal(steps, 3);
});

test("distance: exact bodies, two named faces, and a body to a mesh", async () => {
  const gap = await execute({ kind: "body-distance", sources, a: [exact(at(0))], b: [exact(at(7, 0, 0))] });
  assert.equal(gap.exact, true); near(gap.distance, 3); near(gap.pointA.x, 4); near(gap.pointB.x, 7);
  const topology = (await execute({ kind: "topology", canonical: true, document: box, head: "body" })).topology;
  const side = (sign) => topology.find((entry) => entry.kind === "face" && Math.round(entry.descriptor.normal?.y) === sign);
  const faces = await execute({ kind: "body-distance", sources, a: [exact(at(0), { face: side(1) })], b: [exact(at(0), { face: side(-1) })] });
  assert.equal(faces.exact, true); near(faces.distance, 2, 1e-6); assert.equal(faces.overlap, false);
  const clicked = (y, sign) => ({ persistentId: "display:face", descriptor: null, near: { point: [1, y, 1], normal: [0, sign, 0] } });
  const near2 = await execute({ kind: "body-distance", sources, a: [exact(at(0), { face: clicked(2.01, 1) })], b: [exact(at(0), { face: clicked(0, -1) })] });
  near(near2.distance, 2, 1e-6);
  await assert.rejects(execute({ kind: "body-distance", sources, a: [exact(at(0), { face: clicked(1, 1) })], b: [exact(at(9))] }), /could not be matched/);
  const { payload } = await execute({ kind: "mesh-encode", name: "cube.stl", bytes: cubeStl(), unitCm: 0.1, upAxis: "y" });
  const mixed = await execute({ kind: "body-distance", sources, deflection: 0.01, a: [exact(at(0))], b: [{ payload, transform: { x: 9 }, label: "Mesh" }] });
  assert.equal(mixed.exact, false); near(mixed.distance, 5, 1e-5);
  const inside = await execute({ kind: "body-distance", sources, deflection: 0.01, a: [exact(at(0))], b: [{ payload, transform: { x: 1, y: 0.5, z: 1 }, label: "Mesh" }] });
  assert.equal(inside.overlap, true); near(inside.distance, 0);
});

test("section: two exact bodies combine about one centroid and a mesh joins them", async () => {
  const frame = { origin: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] };
  const { section, bodies } = await execute({ kind: "plane-section", sources, frame, bodies: [exact(at(0)), exact(at(10))] });
  assert.equal(bodies, 2); assert.equal(section.exact, true); near(section.area, 48); near(section.centroid.u, 7);
  near(section.iy, 2 * (6 * 64 / 12 + 24 * 25)); near(section.ix, 2 * 4 * 216 / 12); assert.ok(section.torsion.j > 0);
  const { payload } = await execute({ kind: "mesh-encode", name: "cube.stl", bytes: cubeStl(20), unitCm: 0.1, upAxis: "y" });
  const mixed = await execute({ kind: "plane-section", sources, frame, torsion: false, bodies: [exact(at(0)), { payload, transform: { x: 20 }, label: "Mesh" }] });
  assert.equal(mixed.section.exact, false); near(mixed.section.area, 28, 1e-5);
  assert.equal((await execute({ kind: "plane-section", sources, frame: { ...frame, origin: [0, 50, 0] }, bodies: [exact(at(0))] })).section, null);
});

test("structured STEP: tree, names and colours, and the app's own import reads the same solids", async () => {
  const leg = { name: "Leg", color: "#336699", body: exact() };
  const root = { name: "Table", children: [{ ...leg, instanceName: "Leg <1>", placement: at(0) }, { name: "Side", instanceName: "Side <1>", placement: at(20), children: [{ ...leg, instanceName: "Leg <2>", placement: at(5) }] }] };
  const result = await execute({ kind: "structured-step", sources, root, maxToleranceCm: 0.005 }), step = readStepStructure(result.bytes);
  assert.equal(result.bodies, 2); assert.deepEqual(step.products.slice().sort(), ["Leg", "Side", "Table"]); assert.equal(step.solids, 1);
  assert.deepEqual(step.usages.map((u) => u.parent + ">" + u.name).sort(), ["Side>Leg <2>", "Table>Leg <1>", "Table>Side <1>"]);
  assert.ok(step.colours.some((c) => Math.hypot(c[0] - 0.2, c[1] - 0.4, c[2] - 0.6) < 0.005));
  const back = await importStep(result.bytes, "table.step");
  try { const mass = await shapeMassProperties(back); near(mass.volume, 96); near(mass.bounds.max.x, 29); } finally { disposeBrep(back); }
});

test("reference meshes never ride along with an exact rebuild", () => {
  const document = { ...box, referenceMeshes: [{ id: "m", meshPayload: {} }] };
  assert.equal(cadWorkerDocument(document).referenceMeshes, undefined); assert.equal(interferenceDocument(document).referenceMeshes, undefined);
});

test("draft: a neighbouring body does not make an undercut", async () => {
  const stacked = await execute({ kind: "analyze", sources, analysis: "draft", settings: { direction: [0, 1, 0], minDraft: 0, budget: 500 }, deflection: 0.01,
    bodies: [exact(at(0)), exact({ matrix: IDENTITY, translation: { x: 0, y: 5, z: 0 } })] });
  assert.equal(stacked.undercuts.length, 0); assert.equal(stacked.areas[3], 0);
});

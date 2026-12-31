/* A rebuild publishes the kernel's bodies onto the drawn parts. The result of a
   body pattern holds the original and all copies, so handing it to each copy
   drew, counted and saved the whole pattern once per copy. */
import test from "node:test";
import assert from "node:assert/strict";
import { meshDataBounds } from "../js/core/kernel_body.js";
import { copyLayout } from "../js/core/layout_copies.js";
import { historyEntryRolled } from "../js/core/parametric_document.js";
import { leavesInputStanding } from "../js/core/rebuild.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";

const names = ["carriesFusedCopies", "cutTargetFeatureId", "layoutCopyMesh", "publishExactBodies"];

function setup(layout, copies = 2) {
  const doc = {
    features: [{ id: "seed", type: "extrude", inputs: [], params: {} }, { id: "layout", inputs: ["seed"], ...layout }],
    parts: [{ id: "a", featureId: "seed" }, ...Array.from({ length: copies }, (_, i) => ({ id: "c" + i, featureId: "feature:part:c" + i, derivedFeatureId: "layout", patternIndex: i + 1, meshData: { from: "stale" } }))],
  };
  const disposed = [];
  const bindings = { copyLayout, historyEntryRolled, leavesInputStanding, meshDataBounds, partSupportsExactMesh: part => !part.plain,
    exactBrepForPart: async part => { if (part.broken) throw new Error("no solid"); return { shape: true, from: "own:" + part.id }; }, shapeSolidCount: async () => 1, disposeBrep: brep => disposed.push(brep.from) };
  const api = new Function(...Object.keys(bindings), modelerFunctionTexts(names).join("\n") + ";return {" + names.join(",") + "};")(...Object.values(bindings));
  const run = { ok: true, issues: [], results: new Map([["seed", { shape: true, from: "seed" }], ["layout", { shape: true, from: "layout" }]]) };
  const publish = (isCurrent) => api.publishExactBodies(doc.parts, run, doc, async body => ({ from: body.from, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] }), isCurrent);
  return { doc, disposed, publish };
}

test("every pattern copy gets its own solid, not the whole pattern", async () => {
  for (const layout of [{ type: "pattern", params: { scope: "body" } }, { type: "mirror", params: { scope: "body" } }]) {
    const { doc, disposed, publish } = setup(layout);
    await publish();
    assert.deepEqual(doc.parts.map(part => part.meshData.from), ["seed", "own:c0", "own:c1"], layout.type);
    assert.ok(doc.parts.slice(1).every(part => part.meshData.nativeSolidCount === 1 && part.bounds && part.exactError === null && part.exactPending === false));
    assert.deepEqual(disposed, ["own:c0", "own:c1"], "the temporary solids are released");
  }
});

test("a merged pattern keeps its fused copies on the body that carries them", async () => {
  const { doc, publish } = setup({ type: "pattern", params: { scope: "body", mergeResult: true } }, 0);
  doc.parts[0].merges3d = [{ kind: "placed", featureId: "layout", patternFeatureId: "layout" }];
  await publish();
  assert.equal(doc.parts[0].meshData.from, "own:a");
  doc.parts[0].merges3d[0].suppressed = true;
  await publish();
  assert.equal(doc.parts[0].meshData.from, "seed", "a suppressed pattern leaves the plain body");
});

test("a copy whose solid fails says so and does not fail the others", async () => {
  const { doc, publish } = setup({ type: "pattern", params: { scope: "body" } }, 2);
  doc.parts[1].broken = true;
  await publish();
  assert.equal(doc.parts[1].exactError, "no solid");
  assert.equal(doc.parts[1].meshData, undefined);
  assert.equal(doc.parts[2].meshData.from, "own:c1");
});

test("a mirror that replaces its original still shows the kernel's body", async () => {
  const { doc, publish } = setup({ type: "mirror", params: { scope: "body", keepOriginal: false } }, 1);
  await publish();
  assert.equal(doc.parts[1].meshData.from, "layout");
});

test("a copy the kernel cannot build falls back to its drawn form, and a stale rebuild publishes nothing", async () => {
  const plain = setup({ type: "pattern", params: { scope: "body" } }, 1);
  plain.doc.parts[1].plain = true;
  await plain.publish();
  assert.equal(plain.doc.parts[1].meshData, undefined);
  const stale = setup({ type: "pattern", params: { scope: "body" } }, 1);
  let current = true;
  const work = stale.publish(() => { const was = current; if (stale.disposed.length) current = false; return was && current; });
  assert.equal((await work).length, 0);
  assert.equal(stale.doc.parts[1].meshData.from, "stale");
});

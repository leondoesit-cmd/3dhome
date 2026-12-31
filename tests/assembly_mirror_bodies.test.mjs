/* Opposite-hand parts, checked on the solids the kernel builds: each body once,
   with the volume of the original and its exact mirror image. */
import test from "node:test";
import assert from "node:assert/strict";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { shapeToMeshData } from "../js/cad_kernel.js";
import { deduplicateBooleanProjections } from "../js/core/boolean_projection.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { mirrorPartBodies } from "../js/core/opposite_hand_part.js";
import { createFeatureDefinition, createPartDocument, historyEntryRolled, recordSketchInHistory } from "../js/core/parametric_document.js";
import { leavesInputStanding } from "../js/core/rebuild.js";
import { featureHistoryIndex } from "../js/modeler_chrome.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = modelerSource();
const editor = { fin: Number.isFinite, featureHistoryIndex, historyEntryRolled, leavesInputStanding, deduplicateBooleanProjections, E: {} };
const { cutTargetFeatureId, activeParts } = new Function(...Object.keys(editor), sourceFunctionText(source, "cutTargetFeatureId") + "\n" +
  sourceFunctionText(source, "activeParts").replace(/^export /, "") + "\nreturn { cutTargetFeatureId, activeParts };")(...Object.values(editor));

function document() {
  const doc = createPartDocument({ name: "Part", metadata: { authoringSystem: "parametric-v1" } });
  let n = 0;
  const block = (corners, depth) => {
    const id = "s" + ++n;
    recordSketchInHistory(doc, { id, plane: "front", points: corners.map(([x, y], i) => ({ id: i + 1, x, y })), entities: corners.map((_, i) => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % corners.length + 1 })), constraints: [] });
    const feature = createFeatureDefinition(doc, "extrude", { inputs: [], references: { sketches: [id], features: [], topology: [], references: [] }, params: { depth, mergeResult: false, profileEntityIds: corners.map((_, i) => 10 + i) } });
    doc.parts.push({ id: "part" + n, featureId: feature.id });
    return feature.id;
  };
  const layout = (type, input, params) => createFeatureDefinition(doc, type, { inputs: [].concat(input), references: { sketches: [], features: [].concat(input), topology: [], references: params.plane ? [params.plane] : [] }, params }).id;
  return { doc, block, layout };
}

/* What the editor would show: one triangle soup per projection, with the
   projection's own placement still to be applied. */
async function shown(doc) {
  const compiled = compileKernelFeatureTree(doc);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
  const run = await regenerateFeatures({ ...compiled.document, features: compiled.features });
  try {
    assert.equal(run.ok, true, JSON.stringify(run.issues));
    const meshes = [];
    for (const part of activeParts(doc)) meshes.push({ part, head: cutTargetFeatureId(part, doc), positions: Array.from((await shapeToMeshData(run.results.get(cutTargetFeatureId(part, doc)), { deflection: .05, angle: .1 })).positions) });
    return meshes;
  } finally { releaseRegeneration(run); }
}

function volume(meshes) {
  let sum = 0;
  for (const { positions: p } of meshes) for (let i = 0; i < p.length; i += 9) sum += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  return Math.abs(sum);
}
/* The corners as a sorted, repeat-free list: where the material is. */
const corners = (meshes, sign = 1) => [...new Set(meshes.flatMap(({ positions: p }) => Array.from({ length: p.length / 3 }, (_, i) => [sign * p[i * 3], p[i * 3 + 1], p[i * 3 + 2]].map(value => (Math.round(value * 1e4) / 1e4 + 0).toFixed(3)).join())))].sort();

async function checkMirror(doc, expectedVolume, bodies) {
  const before = await shown(doc), copy = structuredClone(doc);
  const mirrors = mirrorPartBodies(copy, activeParts, cutTargetFeatureId), after = await shown(copy);
  assert.equal(mirrors.length, bodies);
  assert.equal(after.length, bodies, "each body is shown once");
  assert.ok(after.every(({ part, head }) => mirrors.includes(head) && !part.patternRotations && !part.patternRotation), "nothing is turned again");
  assert.ok(Math.abs(volume(after) - expectedVolume) < 1e-3, volume(after) + " vs " + expectedVolume);
  assert.deepEqual(corners(after), corners(before, -1));
  return copy;
}

test("a Boolean of two bodies is mirrored once, with no trace of the original side", async () => {
  for (const [operation, size] of [["union", 5 * 2 * 3 + 2 * 6 * 3 - 2 * 2 * 3], ["subtract", 3 * 2 * 3]]) {
    const { doc, block, layout } = document();
    const a = block([[1, 0], [6, 0], [6, 2], [1, 2]], 3), b = block([[2, 0], [4, 0], [4, 6], [2, 6]], 3);
    layout("boolean", [a, b], { operation });
    assert.equal(activeParts(doc).length, 1);
    await checkMirror(doc, size, 1);
  }
});

test("a circular body pattern is mirrored as one body, placed once", async () => {
  const { doc, block, layout } = document();
  const seed = block([[5, 0], [8, 0], [8, 1], [5, 2]], 2);
  const pattern = layout("pattern", seed, { scope: "body", mode: "circular", count: 3, angle: 120, totalAngle: 120, axis: "z", radialDistance: 0 });
  const area = 3 * 1 + 3 * 1 / 2;
  for (let k = 1; k < 3; k++) doc.parts.push({ id: "copy" + k, featureId: "feature:part:copy" + k, sourceFeatureId: seed, derivedFeatureId: pattern, patternIndex: k, patternRotations: [{ axis: "z", angle: k, pivot: { x: 0, y: 0, z: 0 } }] });
  const copy = await checkMirror(doc, 3 * area * 2, 1);
  assert.deepEqual(copy.parts.map(part => part.id), ["part1"], "the seed's row stands for the layout");
});

test("linear patterns, kept-original mirrors and separate bodies keep every body exactly once", async () => {
  const { doc, block, layout } = document();
  const seed = block([[1, 0], [2, 0], [2, 1], [1, 1]], 1), other = block([[20, 0], [23, 0], [20, 1]], 1), loose = block([[-4, 5], [-2, 5], [-4, 6]], 2);
  const row = layout("pattern", seed, { scope: "body", mode: "linear", count: 3, spacing: 3, axis: "x" });
  for (const k of [1, 2]) doc.parts.push({ id: "copy" + k, featureId: "feature:part:copy" + k, derivedFeatureId: row });
  const twin = layout("mirror", other, { scope: "body", keepOriginal: true, plane: "plane:top" });
  doc.parts.push({ id: "twin", featureId: "feature:part:twin", derivedFeatureId: twin });
  assert.ok(loose);
  await checkMirror(doc, 3 + 2 * 1.5 + 2, 3);
});

test("copies merged onto their original are mirrored with it", async () => {
  const { doc, block, layout } = document();
  const half = block([[1, 0], [4, 0], [4, 2], [1, 3]], 2);
  const twin = layout("mirror", half, { scope: "body", keepOriginal: true, merge: true, plane: "plane:top" });
  doc.parts[0].merges3d = [{ kind: "placed", part: {}, placements: [], featureId: twin, patternFeatureId: twin }];
  const copy = structuredClone(doc), mirrors = mirrorPartBodies(copy, activeParts, cutTargetFeatureId), after = await shown(copy);
  assert.deepEqual(mirrors, [copy.parts[0].derivedFeatureId]);
  assert.deepEqual(copy.parts[0].merges3d, []);
  assert.ok(Math.abs(volume(after) - 2 * 3 * 2.5 * 2) < 1e-3, String(volume(after)));
  assert.ok(corners(after).every(point => Number(point.split(",")[0]) < 0), "on the other side");
});

// The editor side of the Evaluate commands that needs no viewport: which
// bodies are asked for, the STEP product tree, cutting frames, colours, words,
// and reference meshes in undo and save.
import test from "node:test";
import assert from "node:assert/strict";
import { documentBodies, partBodies, sectionFrame, structuredStepTree } from "../js/core/evaluate_document.js";
import { ANALYSIS_COLORS, hexRgb, triangleColors } from "../js/core/analysis_colors.js";
import { EVALUATE_STRINGS, evaluateErrorText } from "../js/modeler/evaluate_strings.js";
import { createFeatureDefinition, createPartDocument, ensureParametricDocument } from "../js/core/parametric_document.js";
import { createHistorySnapshotCodec } from "../js/core/history_value_pool.js";
import { externalizeAttachments, isAttachmentReference, resolveAttachmentPayload } from "../js/core/attachment_store.js";
import { hasSaveableModelContent } from "../js/core/model_save_policy.js";
import { decodeMeshPayload, encodeMeshPayload } from "../js/core/reference_mesh.js";
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";
import { readStepStructure } from "../js/cad_kernel/step_structure.js";
import { modelerSource } from "./helpers/modeler_source.mjs";

function doc(name, ids) {
  const document = createPartDocument({ name, metadata: { authoringSystem: "parametric-v1" } });
  ids.forEach((id, i) => createFeatureDefinition(document, "box", { id, name: "Feature " + id, params: { x: i * 10, y: 0, z: 0, w: 2, h: 2, d: 2 } }));
  document.parts = ids.map((id) => ({ id: "p-" + id, featureId: id, name: "Body " + id, color: "#336699" }));
  return document;
}
const lookups = { activeParts: (def) => def.parts, headOf: (part) => part.featureId };
const pose = (x) => ({ x, y: 0, z: 0, rx: 0, ry: 0, rz: 0 });
const bracket = doc("Bracket", ["a"]), pair = doc("Pair", ["b", "c"]);
const component = (id, def, x, extra) => ({ id, name: id, def, transform: pose(x), ...extra });
const assembly = { name: "Rig", components: [
  component("left", bracket, 0), component("right", structuredClone(bracket), 20), component("hidden", bracket, 40, { visible: false }),
  { id: "sub", kind: "assembly", name: "Cart", transform: pose(100), asm: { name: "Cart assembly", components: [component("inner", pair, 5)] } },
] };
const assemblyLookups = { docType: "assembly", assembly, componentDef: (item) => item.def, ...lookups };

test("display parts that end one feature chain are one body", () => {
  const joined = { ...pair, parts: [...pair.parts, { id: "p-b2", featureId: "b" }] };
  assert.deepEqual(partBodies(joined, lookups).map((body) => [body.head, body.partIds, body.exact]), [["b", ["p-b", "p-b2"], true], ["c", ["p-c"], true]]);
});

test("assembly bodies: one source per part document, mated placement, nothing hidden", () => {
  const { sources, bodies } = documentBodies({ ...assemblyLookups, referenceMeshes: [{ id: "m", name: "Scan", meshPayload: {}, transform: pose(1) }, { id: "off", name: "Off", visible: false }] });
  assert.equal(sources.length, 2);
  assert.deepEqual(bodies.map((body) => body.label), ["left", "right", "Cart / inner / Body b", "Cart / inner / Body c", "Scan"]);
  assert.equal(bodies[2].request.placement.translation.x, 105); assert.deepEqual(bodies[2].path, ["sub", "inner"]);
  assert.equal(new Set(bodies.map((body) => body.key)).size, 5);
});

test("a body without exact history is measured on its triangles, or left out", () => {
  const legacy = { parts: [{ id: "x", name: "Old" }, { id: "y", name: "Empty" }] };
  const { bodies, sources } = documentBodies({ docType: "part", def: legacy, ...lookups, trianglesOf: ({ partIds }) => partIds[0] === "x" ? [0, 0, 0, 1, 0, 0, 0, 1, 0] : [] });
  assert.equal(sources.length, 0); assert.deepEqual(bodies.map((body) => [body.kind, body.label]), [["mesh", "Old"]]);
});

test("STEP tree of an assembly survives the worker with its names, nesting and shared parts", async () => {
  const { root, sources, missing } = structuredStepTree(assemblyLookups);
  assert.deepEqual(missing, []);
  const { bytes, bodies } = await createCadWorkerExecutor()({ kind: "structured-step", root, sources, maxToleranceCm: 0.005 }), step = readStepStructure(bytes);
  assert.equal(bodies, 4); assert.equal(step.solids, 3, "Bracket is written once");
  assert.deepEqual(step.usages.map((use) => use.parent + " > " + use.name + " = " + use.child).sort(), ["Cart assembly > inner = Pair", "Pair > Body b = Body b", "Pair > Body c = Body c", "Rig > Cart = Cart assembly", "Rig > left = Bracket", "Rig > right = Bracket"]);
});

test("a STEP tree names the parts that have no exact solid", () => {
  const { missing } = structuredStepTree({ ...assemblyLookups, assembly: { name: "A", components: [component("Scan", { parts: [{ id: "x" }] }, 0)] } });
  assert.deepEqual(missing, ["Scan"]);
});

test("a cutting frame is right-handed and keeps v up on upright cuts", () => {
  for (const normal of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, -1, 0], [1, 2, 3], [-1, 0, 0]]) {
    const { u, v, normal: n } = sectionFrame([0, 0, 0], normal), cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    cross.forEach((value, k) => assert.ok(Math.abs(value - n[k]) < 1e-12)); if (Math.abs(n[1]) < 0.9) assert.ok(v[1] > 0);
  }
});

test("map colours say what the legend says", () => {
  const positions = new Float32Array(27), near = (color, hex) => hexRgb(hex).forEach((v, k) => assert.ok(Math.abs(color[k] - v) < 1e-6));
  const thick = triangleColors("thickness", { positions, values: [0.1, -1, 2], flags: [1, 0, 0], min: 0.1, max: 2 }, { min: 0.5 });
  near(thick.slice(0, 3), ANALYSIS_COLORS.bad); near(thick.slice(3, 6), ANALYSIS_COLORS.unknown); near(thick.slice(6, 9), "#4a7fc1");
  const over = triangleColors("overhang", { positions, values: [90, 90, 10], flags: [1, 2, 0] }, { limit: 45 });
  near(over.slice(0, 3), "#d64545"); near(over.slice(3, 6), ANALYSIS_COLORS.contact); near(over.slice(6, 9), ANALYSIS_COLORS.good);
});

test("every string has both languages with the same blanks, and file errors are explained", () => {
  for (const [key, pair] of Object.entries(EVALUATE_STRINGS)) {
    assert.equal(pair.length, 2, key); assert.ok(pair[0] && pair[1], key);
    assert.deepEqual(pair[0].match(/\{\w+\}/g) || [], pair[1].match(/\{\w+\}/g) || [], key);
  }
  assert.equal(evaluateErrorText(new Error("truncated")), "The file is cut short. Download or export it again.");
});

test("reference meshes: shared by undo states, saved as an attachment, kept on load", async () => {
  const soup = []; for (let i = 0; i < 3000; i++) soup.push(i, Math.sin(i) * 7, 0, i + 1, Math.cos(i) * 5, 0, i, 1, Math.sin(i * 3) * 9);
  const meshPayload = await encodeMeshPayload(soup), document = doc("Host", ["a"]);
  document.referenceMeshes = [{ id: "m", name: "Scan", visible: true, transform: pose(0), meshPayload }];
  const keys = modelerSource().match(/historySnapshots = createHistorySnapshotCodec\((\[[^\]]*\])/)[1], codec = createHistorySnapshotCodec(JSON.parse(keys));
  const first = codec.stringify(document); document.referenceMeshes[0].transform.x = 5; const second = codec.stringify(document);
  assert.ok(meshPayload.data.data.length > 4096); assert.ok(!String(second).includes(meshPayload.data.data.slice(0, 200)), "a move does not copy the triangles");
  assert.equal(codec.parse(first).referenceMeshes[0].transform.x, 0); assert.deepEqual(codec.parse(second).referenceMeshes[0].meshPayload, meshPayload);
  const saved = JSON.parse(JSON.stringify(await externalizeAttachments(document))), opened = ensureParametricDocument(saved);
  assert.ok(isAttachmentReference(opened.referenceMeshes[0].meshPayload.data));
  const mesh = opened.referenceMeshes[0].meshPayload, back = await decodeMeshPayload({ ...mesh, data: await resolveAttachmentPayload(mesh.data) });
  assert.equal(back.indices.length / 3, meshPayload.triangleCount);
  assert.equal(hasSaveableModelContent({ parts: [], referenceMeshes: opened.referenceMeshes }), true); assert.equal(hasSaveableModelContent({ parts: [], referenceMeshes: [] }), false);
});

// One behaviour test for each problem a review found in the Evaluate tools.
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { triangleColors, ANALYSIS_COLORS, hexRgb } from "../js/core/analysis_colors.js";
import { collectUnusedAttachments, garbageCollectAttachments } from "../js/core/attachment_gc.js";
import { clearMemoryAttachmentCache, installAttachmentRecords, putAttachment, resolveAttachmentPayload } from "../js/core/attachment_store.js";
import { encodeBinaryPayload } from "../js/core/binary_payload.js";
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";
import { announceEditorTab, otherEditorTabOpen } from "../js/core/editor_tabs.js";
import { packLibrary } from "../js/core/library_transfer.js";
import { faceInPatch, facingTriangles } from "../js/core/flat_faces.js";
import { thicknessAnalysis } from "../js/core/mesh_analysis.js";
import { buildBvh, meshDistance } from "../js/core/mesh_bvh.js";
import { MAX_POLYGON_CORNERS, MAX_REFERENCE_TRIANGLES, parseMeshFile, parseObj, parseStl } from "../js/core/mesh_formats.js";
import { parseLibraryBundle } from "../js/core/model_library_store.js";
import { createFeatureDefinition, createPartDocument } from "../js/core/parametric_document.js";
import { rectangleTorsion, sectionProperties } from "../js/core/section_properties.js";
import { runEvaluateRequest } from "../js/core/worker_analysis.js";
import { workerBodyDistance } from "../js/core/worker_bodies.js";
import { displayFaceTriangles } from "../js/modeler_mesh_geometry.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText, withSetters } from "./helpers/source_function.mjs";

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
const code = (expected) => (error) => { assert.equal(error.code, expected, error.stack); return true; };
const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
function boxSoup([x, y, z], [a, b, c]) {
  const v = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]].map((p) => [p[0] + x, p[1] + y, p[2] + z]);
  return QUADS.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]].flatMap((i) => v[i]));
}
const payload = (...bytes) => encodeBinaryPayload(new Uint8Array(bytes), { format: "refmesh" });

/* `claim` overrides the size the directory states for the one file inside. */
function package3mf(xml, claim) {
  const raw = Buffer.from(xml), body = deflateRawSync(raw), name = Buffer.from("3D/a.model"), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(claim ?? raw.length, 24); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + body.length, 16);
  return new Uint8Array(Buffer.concat([local, name, body, central, name, end]));
}
const triangleObject = '<object id="0"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>';
const doubling = (first, levels) => `<model unit="millimeter"><resources>${first}${Array.from({ length: levels }, (_, i) => `<object id="${i + 1}"><components><component objectid="${i}"/><component objectid="${i}"/></components></object>`).join("")}</resources><build><item objectid="${levels}"/></build></model>`;

test("1: a library file brings its imported geometry to an empty browser, and says what is missing", async (context) => {
  context.after(clearMemoryAttachmentCache); clearMemoryAttachmentCache();
  const mesh = await putAttachment(payload(1, 2, 3)), inside = await putAttachment(payload(4, 5));
  const models = [{ key: "a", referenceMeshes: [{ meshPayload: { data: mesh } }] }], assemblies = [{ key: "s", components: [{ def: { referenceMeshes: [{ meshPayload: { data: inside } }] } }] }];
  const { bundle, missing } = await packLibrary(models, assemblies);
  assert.equal(missing, 0);
  clearMemoryAttachmentCache();
  const incoming = parseLibraryBundle(JSON.stringify(bundle));
  await installAttachmentRecords(incoming.attachments);
  assert.deepEqual(await resolveAttachmentPayload(incoming.models[0].referenceMeshes[0].meshPayload.data), payload(1, 2, 3));
  assert.deepEqual(await resolveAttachmentPayload(incoming.assemblies[0].components[0].def.referenceMeshes[0].meshPayload.data), payload(4, 5));
  clearMemoryAttachmentCache(); await putAttachment(payload(4, 5));
  const partial = await packLibrary(models, assemblies);
  assert.equal(partial.missing, 1); assert.equal(partial.bundle.attachments.length, 1); assert.equal(partial.bundle.models.length, 1);
  assert.deepEqual(parseLibraryBundle({ format: "modelforge-library", models: [], assemblies: [] }).attachments, [], "older files still open");
});

test("2: stored geometry is not collected while another editor tab lives, nor when a saved draft names it", async (context) => {
  context.after(clearMemoryAttachmentCache); clearMemoryAttachmentCache();
  const held = [], locks = { request: (name, options, hold) => { held.push({ name }); return hold(); }, query: async () => ({ held, pending: [] }) };
  announceEditorTab(locks);
  assert.equal(held.length, 1); assert.equal(await otherEditorTabOpen(locks), false, "this tab does not block itself");
  const orphan = await putAttachment(payload(9)), otherTab = () => otherEditorTabOpen(locks);
  held.push({ name: held[0].name + "-other" });
  assert.equal(await collectUnusedAttachments([], { otherTab }), null); await resolveAttachmentPayload(orphan);
  held.pop();
  assert.deepEqual((await collectUnusedAttachments([], { otherTab })).removed, [orphan.attachmentId]);
  assert.equal(await otherEditorTabOpen(null), true, "without Web Locks nobody can tell, so nothing is deleted");
  const draft = await putAttachment(payload(10)), stored = [["home3d_modeler_draft:tab", JSON.stringify({ def: { referenceMeshes: [{ data: draft }] } })]];
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { length: 1, key: (i) => stored[i][0], getItem: (key) => stored.find(([name]) => name === key)?.[1] ?? null } });
  try { assert.deepEqual((await garbageCollectAttachments()).removed, []); }
  finally { if (original) Object.defineProperty(globalThis, "localStorage", original); else delete globalThis.localStorage; }
});

test("3: a 3MF that expands past the size it states is refused", async () => {
  const xml = doubling(triangleObject, 1);
  assert.equal((await parseMeshFile("a.3mf", package3mf(xml))).positions.length, 18);
  for (const claim of [10, xml.length + 5]) await assert.rejects(parseMeshFile("a.3mf", package3mf(xml, claim)), code("bad-zip"));
  await assert.rejects(parseMeshFile("a.3mf", package3mf(xml + " ".repeat(5e6), 100)), code("bad-zip"));
  const cut = package3mf(xml); new DataView(cut.buffer).setUint32(cut.length - 22 - 56 + 20, 1e6, true);
  await assert.rejects(parseMeshFile("a.3mf", cut), code("bad-zip"));
});

test("4: triangle limits stop a file while it is read", async () => {
  await assert.rejects(parseMeshFile("a.3mf", package3mf(doubling(triangleObject.replace(/<triangle .*\/>/, (row) => row.repeat(40)), 30))), code("too-many-triangles"));
  await assert.rejects(parseMeshFile("a.3mf", package3mf(doubling('<object id="0"></object>', 30))), code("too-large"));
  const stl = new Uint8Array(84 + (MAX_REFERENCE_TRIANGLES + 1) * 50); new DataView(stl.buffer).setUint32(80, MAX_REFERENCE_TRIANGLES + 1, true);
  assert.throws(() => parseStl(stl), code("too-many-triangles"));
  const row = "f " + Array.from({ length: 5000 }, (_, i) => i % 3 + 1).join(" ") + "\n";
  assert.throws(() => parseObj("v 0 0 0\nv 1 0 0\nv 0 1 0\n" + ("f 1 2 3\n").repeat(MAX_REFERENCE_TRIANGLES) + row), code("too-many-triangles"));
});

test("5: an analysis hands its rebuilt body back to the worker's cache, which stays usable", async () => {
  const document = createPartDocument({ metadata: { authoringSystem: "parametric-v1" } });
  createFeatureDefinition(document, "box", { id: "body", params: { x: 0, y: 0, z: 0, w: 4, h: 2, d: 6 } });
  const execute = createCadWorkerExecutor();
  const request = { kind: "body-distance", sources: [{ document, canonical: true }] }, body = (x) => ({ source: 0, head: "body", label: "Box", placement: { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: { x, y: 0, z: 0 } } });
  for (let round = 0; round < 3; round++) {
    const stages = [], result = await execute({ ...request, a: [body(0)], b: [body(7)] }, (progress) => stages.push(progress.stage));
    near(result.distance, 3); assert.equal(execute.cacheStats().liveBodies, 1);
    assert.equal(stages.includes("cache"), round > 0, "the body is reused after the first run");
  }
  const released = [], run = { ok: true, finalShape: { shape: {} }, results: new Map() };
  await runEvaluateRequest({ kind: "structured-step", sources: [{ document: {} }], root: { name: "A", children: [{ name: "a", body: { source: 0 } }] } }, async () => ({ run }), () => {}, {},
    { release: (item) => released.push(item), validate: async () => {}, write: async () => new Uint8Array(1) });
  assert.deepEqual(released, [run]);
});

test("6: a mesh request says it started before it reads, and a cancel stops it inside one polygon", async () => {
  const corners = Array.from({ length: 1500 }, (_, i) => [Math.cos(i / 1500 * 2 * Math.PI), Math.sin(i / 1500 * 2 * Math.PI), 0]);
  const bytes = new TextEncoder().encode(corners.map((p) => "v " + p.join(" ")).join("\n") + "\nf " + corners.map((_, i) => i + 1).join(" ") + "\n");
  const controller = new AbortController(), progress = []; let steps = 0;
  const control = { signal: controller.signal, cancellationCheckpoint: () => { if (++steps === 20) controller.abort(); } };
  const reading = runEvaluateRequest({ kind: "mesh-read", name: "disc.obj", bytes }, null, (item) => progress.push(item.stage), control);
  assert.deepEqual(progress, ["start"]);
  await assert.rejects(reading, { name: "AbortError" }); assert.equal(steps, 20);
  const huge = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf " + Array.from({ length: MAX_POLYGON_CORNERS + 1 }, (_, i) => i % 3 + 1).join(" ");
  assert.throws(() => parseObj(huge), code("polygon"));
});

test("7: a piece inside a solid is an overlap whichever piece comes first in the file", () => {
  const outside = boxSoup([11, 0, 0], [1, 1, 1]), inside = boxSoup([4, 4, 4], [1, 1, 1]), solid = buildBvh(Float64Array.from(boxSoup([0, 0, 0], [10, 10, 10])));
  for (const pieces of [[...outside, ...inside], [...inside, ...outside]]) for (const swap of [false, true]) {
    const pair = [buildBvh(Float64Array.from(pieces)), solid], result = meshDistance(...(swap ? pair.reverse() : pair));
    assert.equal(result.distance, 0); assert.equal(result.overlap, true);
  }
  const apart = meshDistance(buildBvh(Float64Array.from(outside)), solid); near(apart.distance, 1); assert.equal(apart.overlap, false);
});

test("8: a linked part updated by another tab is announced to an open result", () => {
  const E = { trackedRevision: 4, sel: null }, order = [], note = (name) => () => order.push(name);
  const context = { E, assemblyPreviewSolved: false, invalidateInterference: note("interference"), updatePreview: note("preview"), drawSketch() {}, syncEvaluateTool: () => order.push("evaluate " + E.trackedRevision), root: { querySelector: () => null }, fillLibraryLinkStatus() {} };
  new Function(...Object.keys(context), withSetters(sourceFunctionText(modelerSource(), "redrawTrackedUpdates")) + ";redrawTrackedUpdates();")(...Object.values(context));
  assert.deepEqual(order, ["interference", "preview", "evaluate 5"]);
});

test("9: recentring a legacy model takes its reference meshes along", () => {
  const def = { parts: [{ x: 20 }], referenceMeshes: [{ transform: { x: 21, y: 3, z: 0, rx: 90, scale: 2 } }, {}] }, none = () => {};
  const bounds = () => { const x = def.parts[0].x; return { x0: x - 1, x1: x + 1, y0: 2, y1: 4, z0: 4, z1: 6 }; };
  const context = { defBounds: bounds, movePart: (part, dx) => { part.x += dx; }, translateTopologyReferences: none, translateNotes: none, translateMarkups: none, modelDimensions: () => ({}) };
  new Function(...Object.keys(context), sourceFunctionText(modelerSource(), "normalizeDef") + ";return normalizeDef;")(...Object.values(context))(def);
  assert.equal(def.parts[0].x, 0);
  assert.deepEqual(def.referenceMeshes, [{ transform: { x: 1, y: 1, z: -5, rx: 90, scale: 2 } }, { transform: { x: -20, y: -2, z: -5 } }]);
});

test("10: face mode measures the picked face of a body that has no exact history", async () => {
  const mesh = (cadFaceRanges) => ({ geometry: {}, userData: { cadFaceRanges } });
  const ranges = mesh([{ persistentId: "wall-1", triangleStart: 0, triangleCount: 2 }, { persistentId: "wall-2", triangleStart: 2, triangleCount: 1 }, { persistentId: "top", triangleStart: 3, triangleCount: 2 }]);
  assert.deepEqual(displayFaceTriangles(ranges, 4, ["top"]), [3, 4]);
  assert.deepEqual(displayFaceTriangles(ranges, 1, ["merged", "wall-1", "wall-2"]), [0, 1, 2], "a wall shown as one face is one face");
  assert.equal(displayFaceTriangles(ranges, undefined), null);
  // A smooth patch: two flat sides joined by a narrow rounding, then a round wall.
  const strip = (outline) => Float64Array.from(outline.slice(1).flatMap((b, i) => { const a = outline[i]; return [a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], 9, a[0], a[1], 0, b[0], b[1], 9, a[0], a[1], 9]; }));
  const arc = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + (to - from) * i / n) * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; });
  const rounded = strip([[-9, 1], ...arc(90, 0, 4).map(([x, y]) => [x * 0.1, 0.9 + y * 0.1]), [0.1, -9]]), all = Array.from({ length: rounded.length / 9 }, (_, t) => t);
  assert.deepEqual(faceInPatch(rounded, all, 0), [0, 1]); assert.deepEqual(faceInPatch(rounded, all, all.length - 1), all.slice(-2));
  assert.equal(faceInPatch(rounded, all, 5), null, "a click on the rounding names neither side");
  const round = strip(arc(0, 180, 24)); assert.equal(faceInPatch(round, Array.from({ length: 48 }, (_, t) => t), 7).length, 48);
  assert.deepEqual(facingTriangles(boxSoup([0, 0, 0], [5, 2, 5]), [1, 0, 0]), [6, 7]); assert.equal(facingTriangles(boxSoup([0, 0, 0], [5, 2, 5]), [0.7071, 0.7071, 0]), null);
  // Two 1 cm boxes, 1 cm apart; the picked faces are the outer ends, 3 cm apart.
  const face = (x, left) => { const soup = boxSoup([x, 0, 0], [1, 1, 1]), at = left ? 5 : 3; return soup.slice(at * 18, at * 18 + 18); };
  const measure = (a, b) => workerBodyDistance({ sources: [], a: [a], b: [b] }, null);
  near((await measure({ positions: boxSoup([0, 0, 0], [1, 1, 1]) }, { positions: boxSoup([2, 0, 0], [1, 1, 1]) })).distance, 1);
  near((await measure({ positions: face(0, true), open: true }, { positions: face(2, false), open: true })).distance, 3);
  near((await measure({ positions: face(0, true), open: true }, { positions: face(0, false), open: true })).distance, 1, 1e-9);
  const corner = await measure({ positions: face(0, true), open: true }, { positions: boxSoup([0, 0, 0], [1, 1, 1]).slice(0, 18), open: true });
  assert.equal(corner.distance, 0); assert.equal(corner.overlap, false, "adjoining faces touch");
});

test("11: torsion is exact for a rectangle, solved where the walls resolve, and withheld where they do not", () => {
  const rectangle = (a, b, x = 0, y = 0) => ({ points: [[0, 0], [a, 0], [a, b], [0, b]].map(([u, v]) => ({ u: u + x, v: v + y })) });
  near(sectionProperties([{ outer: rectangle(100, 0.1) }]).torsion.j, 100 * 0.1 ** 3 / 3, 3e-5);
  near(rectangleTorsion(1, 1), 0.140577, 1e-5); near(rectangleTorsion(2, 1), 0.457, 1e-3);
  const angle = (t) => ({ outer: { points: [[0, 0], [100, 0], [100, t], [t, t], [t, 100], [0, 100]].map(([u, v]) => ({ u, v })) } });
  const thin = sectionProperties([angle(0.1)]); assert.equal(thin.torsion, null); assert.equal(thin.torsionUnresolved, true); near(thin.area, 19.99, 1e-9);
  const thick = sectionProperties([angle(2)]); near(thick.torsion.j / (198 * 8 / 3), 1, 0.05); assert.equal(thick.torsionUnresolved, false);
  const tube = (t, right = t) => sectionProperties([{ outer: rectangle(100, 100), holes: [rectangle(100 - t - right, 100 - 2 * t, t, t)] }]);
  near(tube(0.5).torsion.j / (0.5 * 99.5 ** 3), 1, 0.02);
  assert.equal(tube(5, 0.05).torsion, null, "one wall too thin to see decides the whole tube");
  assert.equal(sectionProperties([angle(2), angle(0.1)]).torsion, null, "a sum with an unknown part is unknown");
});

test("12: a wall exactly at the limit is not thin, in the sum, the list and the colours alike", () => {
  const cube = (side) => ({ positions: Float64Array.from(boxSoup([0, 0, 0], [side, side, side])) }), red = hexRgb(ANALYSIS_COLORS.bad).map(Math.fround);
  const reds = (result, min) => { const colors = triangleColors("thickness", result, { min }); let count = 0; for (let i = 0; i < colors.length; i += 3) if (red.every((v, k) => v === colors[i + k])) count++; return count; };
  const same = thicknessAnalysis(cube(0.12), { min: 0.12, max: 0.12, budget: 600 });
  assert.equal(same.thinArea, 0); assert.equal(same.thickArea, 0); assert.deepEqual(same.spots, []); assert.equal(reds(same, 0.12), 0);
  const thin = thicknessAnalysis(cube(0.119), { min: 0.12, budget: 600 });
  near(thin.thinArea, 6 * 0.119 ** 2, 1e-9); assert.equal(thin.spots.length, 1); assert.equal(reds(thin, 0.12), thin.values.length);
});

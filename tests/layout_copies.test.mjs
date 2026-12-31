/* Copies of a body pattern or a mirror follow their original's shape in their
   own place (js/core/layout_copies.js). A re-read sketch used to put every
   linear copy back on top of the original. */
import test from "node:test";
import assert from "node:assert/strict";
import { adoptCopy, bodyStep, copyBodies, copyLayout, layoutSource, mirroredMerge, relayCopies, sourceAt } from "../js/core/layout_copies.js";
import { linearPatternOffsets } from "../js/core/pattern_geometry.js";
import { mirrorProjectionPart, partBounds, placePatternCopy } from "../js/modeler_part_geometry.js";

const square = (u) => [{ u, v: 0 }, { u: u + 2, v: 0 }, { u: u + 2, v: 1 }, { u, v: 1 }];
const place = (source, layout, copy) => layout.type === "mirror" ? mirrorProjectionPart(source, "plane:right")
  : placePatternCopy(source, layout.params, layout.params.mode === "circular" ? { circularIndex: copy.patternIndex } : linearPatternOffsets(layout.params, layout.params.count)[copy.patternIndex - 1], Math.PI / 4);
const head = (part) => part.derivedFeatureId || part.featureId;

function pattern(params, type = "pattern") {
  return {
    features: [{ id: "f1", type: "extrude", inputs: [], params: {} }, { id: "cut", type: "extrudeCut", inputs: ["f1"], params: {} },
      { id: "lay", type, inputs: ["f1"], params: { scope: "body", ...params } }, { id: "later", type: "extrudeCut", inputs: ["lay"], params: {} }],
    parts: [{ id: "a", featureId: "f1", kind: "ext", axis: "z", from: 0, to: 2, pts: square(5), holes: [], sketchDriven: true, color: "wood" },
      ...[1, 2].map((n) => ({ id: "c" + n, featureId: "feature:part:c" + n, derivedFeatureId: "lay", sourceFeatureId: "f1", patternIndex: n,
        kind: "ext", axis: "z", from: 0, to: 2, pts: square(5), holes: [], sketchDriven: true, color: "red", meshData: { old: true } }))],
  };
}

test("linear copies stand at their own offset and follow the original", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  assert.equal(relayCopies(doc, head, place).length, 2, "copies that lay on the original are moved");
  assert.deepEqual(doc.parts.map((part) => partBounds(part).x0), [5, 14, 23]);
  assert.ok(doc.parts.slice(1).every((part) => !part.meshData && part.color === "red"));
  assert.equal(relayCopies(doc, head, place).length, 0, "a second pass finds nothing to do");
  doc.parts[0].pts = square(6); doc.parts[0].to = 4;
  relayCopies(doc, head, place);
  assert.deepEqual(doc.parts.map((part) => [partBounds(part).x0, part.to]), [[6, 4], [15, 4], [24, 4]]);
});

test("a cut made before the pattern reaches every copy; one made later on a single copy stays there", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  doc.parts[2].cuts3d = [{ axis: "z", from: 0, to: 1, loop: square(23), featureId: "later" }];
  doc.parts[0].cuts3d = [{ axis: "z", from: 0, to: 1, loop: square(5), featureId: "cut" }];
  relayCopies(doc, head, place);
  assert.deepEqual(doc.parts.map((part) => (part.cuts3d || []).map((cut) => [cut.featureId, cut.loop[0].u])), [[["cut", 5]], [["cut", 14]], [["cut", 23], ["later", 23]]]);
  assert.equal(relayCopies(doc, head, place).length, 0);
});

test("a finish of the original is taken over, with its edges named on the copy", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  doc.parts[0].exactOperations = [{ id: "cut", type: "fillet", amount: 1, targets: [{ ownerFeatureId: "f1", persistentId: "f1:edge:3" }], params: { radius: 1 } }];
  relayCopies(doc, head, place);
  assert.deepEqual(doc.parts[1].exactOperations[0].targets, [{ ownerFeatureId: "feature:part:c1", persistentId: "feature:part:c1:edge:3" }]);
  doc.parts[0].exactOperations[0].amount = 2;
  relayCopies(doc, head, place);
  assert.deepEqual(doc.parts[1].exactOperations.map((operation) => operation.amount), [2]);
});

test("circular copies keep their turn and mirrored ones their side", () => {
  const round = pattern({ mode: "circular", count: 3, axis: "z", radialDistance: 0 });
  relayCopies(round, head, place);
  assert.deepEqual(round.parts.slice(1).map((part) => part.patternRotations.map((turn) => +turn.angle.toFixed(4))), [[0.7854], [1.5708]]);
  assert.equal(relayCopies(round, head, place).length, 0);
  const twin = pattern({}, "mirror");
  twin.parts.pop();
  relayCopies(twin, head, place);
  assert.deepEqual([partBounds(twin.parts[1]).x0, partBounds(twin.parts[1]).x1], [-7, -5]);
});

test("a merged pattern fuses on the original's present shape, once", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 1, axis: "x", mergeResult: true });
  const { id, featureId, ...stored } = structuredClone(doc.parts[0]);
  const placements = [{ matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: { x: 1, y: 0, z: 0 } }];
  doc.parts = [{ ...doc.parts[0], merges3d: [{ kind: "placed", part: stored, placements, featureId: "lay", patternFeatureId: "lay" }], meshData: {} }];
  assert.equal(relayCopies(doc, head, place).length, 0);
  assert.ok(doc.parts[0].meshData, "an up-to-date body keeps its mesh");
  doc.parts[0].to = 4;
  assert.deepEqual(relayCopies(doc, head, place), [doc.parts[0]]);
  assert.equal(doc.parts[0].merges3d[0].part.to, 4);
  assert.deepEqual(doc.parts[0].merges3d[0].placements, placements);
  assert.equal(doc.parts[0].merges3d[0].part.merges3d, undefined, "the pattern does not contain itself");
  assert.equal(doc.parts[0].meshData, undefined);
});

test("only real layout copies count as copies", () => {
  const doc = pattern({});
  assert.equal(copyLayout(doc.parts[0], doc), null);
  assert.equal(copyLayout(doc.parts[1], doc).id, "lay");
  assert.equal(copyLayout({ derivedFeatureId: "lay", featureId: "f1" }, doc), null, "an opposite-hand part keeps the kernel's body");
  assert.equal(copyLayout(doc.parts[1], pattern({ scope: "feature" })), null);
  assert.equal(copyLayout(doc.parts[1], pattern({ keepOriginal: false }, "mirror")), null);
});

test("a pattern of one copy starts from that copy, not from the first one", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  relayCopies(doc, head, place);
  // The second copy (x 23) patterned again: its step reads "lay", as the editor records it.
  doc.features.splice(3, 1, { id: "again", type: "pattern", inputs: ["lay"], params: { scope: "body", mode: "linear", count: 2, spacing: 20, axis: "x" } });
  doc.parts.push({ ...structuredClone(doc.parts[2]), id: "d", featureId: "feature:part:d", derivedFeatureId: "again", sourceFeatureId: "feature:part:c2", patternIndex: 1 });
  relayCopies(doc, head, place);
  assert.equal(partBounds(doc.parts[3]).x0, 43);
});

test("a merged pattern of a copy keeps that copy's place", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  relayCopies(doc, head, place);
  const { id, featureId, derivedFeatureId, sourceFeatureId, patternIndex, meshData, ...stored } = structuredClone(doc.parts[2]);
  doc.features.splice(3, 1, { id: "again", type: "pattern", inputs: ["lay"], params: { scope: "body", mode: "linear", count: 2, spacing: 1, axis: "x", mergeResult: true } });
  doc.parts[2].merges3d = [{ kind: "placed", part: stored, placements: [], featureId: "again", patternFeatureId: "again", patternSourceId: "feature:part:c2" }];
  relayCopies(doc, head, place);
  assert.equal(partBounds(doc.parts[2].merges3d[0].part).x0, 23);
});

test("a step laid out again keeps each copy's identity, name, colour and own later cut", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  const layout = doc.features[2], seed = doc.parts[0], old = doc.parts[2];
  Object.assign(old, { name: "Mine", color: "blue", cuts3d: [{ axis: "z", from: 0, to: 1, loop: square(23), featureId: "later" }] });
  assert.equal(layoutSource(doc, layout, head), seed);
  seed.to = 5;
  const fresh = { ...structuredClone(seed), id: "new", featureId: "feature:part:new", derivedFeatureId: "lay", sourceFeatureId: "f1", patternIndex: 2, pts: square(23), color: "wood" };
  const kept = adoptCopy(old, fresh, seed, doc, layout);
  assert.equal(kept, old);
  assert.deepEqual([kept.id, kept.featureId, kept.name, kept.color, kept.to, kept.pts[0].u], ["c2", "feature:part:c2", "Mine", "blue", 5, 23]);
  assert.deepEqual(kept.cuts3d.map((cut) => cut.featureId), ["later"]);
  assert.equal(kept.meshData, undefined);
});

test("the body list has one row for each patterned cube, and stays the usual one without copies", () => {
  const doc = pattern({ mode: "linear", count: 3, spacing: 9, axis: "x" });
  doc.features[2].name = "Pattern 1";
  const rows = copyBodies(doc, doc.parts, head);
  assert.deepEqual(rows.map((row) => row.id), ["body:f1", "body:feature:part:c1", "body:feature:part:c2"]);
  assert.equal(rows[2].name, "Pattern 1 · 2");
  assert.equal(copyBodies(doc, [doc.parts[0]], head), null);
});

test("a mirrored half fused onto its original follows an edit, and a later cut stays off the reflection", () => {
  const doc = pattern({ keepOriginal: true, merge: true }, "mirror"), seed = doc.parts[0], layout = doc.features[2];
  doc.parts.length = 1;
  seed.merges3d = [{ ...mirroredMerge(seed, place(sourceAt(doc, layout, seed), layout)), featureId: "lay", patternFeatureId: "lay", patternSourceId: "f1" }];
  const held = () => partBounds(seed.merges3d[0].part);
  assert.deepEqual([held().x0, held().x1], [-7, -5]);
  assert.equal(relayCopies(doc, head, place).length, 0, "nothing changed yet");
  seed.to = 5;
  seed.cuts3d = [{ featureId: "later", axis: "z", from: 0, to: 1, pts: square(5) }];
  assert.deepEqual(relayCopies(doc, head, place), [seed]);
  assert.equal(seed.merges3d[0].part.to, 5);
  assert.equal(seed.merges3d[0].part.cuts3d?.length || 0, 0);
  assert.equal(relayCopies(doc, head, place).length, 0);
});

test("a dry run measures the step that holds the original and its copies", () => {
  const doc = pattern({ mode: "linear", count: 3 });
  assert.deepEqual(doc.parts.map((part) => bodyStep(part, doc, head)), ["lay", "lay", "lay"]);
  doc.features[2].params.scope = "feature";
  assert.equal(bodyStep(doc.parts[0], doc, head), "f1");
});

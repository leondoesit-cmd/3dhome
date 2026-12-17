// K2 naming from OpenCascade's own history: a boolean or finishing operation
// records which named input subshape each output piece came from
// (js/cad_kernel/naming_history.js), and extractBrepTopology names the pieces
// from their parent (js/core/history_names.js).
import test from "node:test";
import assert from "node:assert/strict";
import { booleanBrep, chamferBrep, disposeBrep, extractBrepTopology, filletBrep, makeBrepPrimitive, resolveBrepSubshape } from "../js/cad_kernel.js";
import { aliasPieces, applyHistoryNames, legacyIdMap } from "../js/core/history_names.js";
import { publishTopology, splitEdgeIds } from "../js/core/split_references.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { topologyForFeature } from "../js/core/topology.js";

const item = (kind, ordinal, id, x) => ({ kind, transportOrdinal: ordinal, persistentId: id, signature: id,
  descriptor: { curve: "line", bounds: { min: { x, y: 0, z: 0 }, max: { x: x + 1, y: 0, z: 0 } } } });

test("one piece keeps its parent's name; a split's pieces are parent~k by position", () => {
  const raw = [item("edge", 0, "op:edge:generated:line:1", 5), item("edge", 1, "op:edge:generated:line:2", 0),
    item("edge", 2, "op:edge:generated:line:3", 9), item("face", 0, "op:face:generated:plane:1", 0)];
  const used = new Set(raw.map((r) => r.persistentId));
  applyHistoryNames(raw, new Set(raw), { edge: [{ parent: "a:edge:top", pieces: [0, 1] }, { parent: "a:edge:side", pieces: [2] }],
    face: [{ parent: "a:face:top", pieces: [0] }] }, used);
  assert.deepEqual(raw.map((r) => [r.persistentId, r.aliasOf, r.legacyPersistentId]), [
    ["a:edge:top~2", "a:edge:top", "op:edge:generated:line:1"],
    ["a:edge:top~1", "a:edge:top", "op:edge:generated:line:2"],
    ["a:edge:side", undefined, "op:edge:generated:line:3"],
    ["a:face:top", undefined, "op:face:generated:plane:1"]]);
  assert.deepEqual([...legacyIdMap(raw)].slice(0, 1), [["op:edge:generated:line:1", "a:edge:top~2"]]);
  assert.deepEqual(aliasPieces("a:edge:top", raw, "edge").map((r) => r.persistentId), ["a:edge:top~2", "a:edge:top~1"]);
});

test("a piece an expected name already took keeps it, and k does not shift", () => {
  const raw = [item("edge", 0, "kept:name", 0), item("edge", 1, "op:edge:generated:line:1", 5)];
  applyHistoryNames(raw, new Set([raw[1]]), { edge: [{ parent: "a:edge:top", pieces: [0, 1] }] }, new Set(["kept:name", "op:edge:generated:line:1"]));
  assert.deepEqual(raw.map((r) => r.persistentId), ["kept:name", "a:edge:top~2"]);
  const lone = [item("edge", 0, "op:edge:generated:line:1", 0)];
  applyHistoryNames(lone, new Set(lone), { edge: [{ parent: "taken", pieces: [0] }] }, new Set(["taken"]));
  assert.equal(lone[0].persistentId, "taken~1", "a lone piece whose parent name is taken is still its child");
  applyHistoryNames(lone, new Set(lone), null, new Set());
});

test("an ordinal name from an earlier build resolves to the renamed item, a real name wins", () => {
  const registry = { list: [], byPersistentId: new Map() };
  const piece = { kind: "edge", persistentId: "a:edge:top~1", legacyPersistentId: "op:edge:generated:line:2" };
  publishTopology(registry, [piece]);
  assert.equal(registry.byPersistentId.get("op:edge:generated:line:2"), piece);
  assert.deepEqual(registry.list, [piece], "the old name is a lookup, not another item");
  const real = { kind: "edge", persistentId: "op:edge:generated:line:2" };
  publishTopology(registry, [real]);
  assert.equal(registry.byPersistentId.get("op:edge:generated:line:2"), real);
});

test("a finishing feature uses the history pieces of a split curved edge", () => {
  const arc = (id, aliasOf) => ({ kind: "edge", persistentId: id, aliasOf, descriptor: { curve: "circle", radius: 1.5 } });
  const topology = [arc("rim~1", "rim"), arc("rim~2", "rim"), arc("other")];
  const out = splitEdgeIds(["rim"], [{ topology: arc("rim") }], topology, { id: "c" });
  assert.deepEqual(out.ids, ["rim~1", "rim~2"]);
  assert.equal(out.issues[0].code, "topology-reference-split");
});

test("verified splits outrank one-piece traces and keep the original ancestor", () => {
  const raw = [item("edge", 0, "cut:generated:1", 0), item("edge", 1, "cut:generated:2", 2)];
  applyHistoryNames(raw, new Set(raw), { edge: [
    { parent: "other", pieces: [0] },
    { parent: "rim~1", pieces: [0, 1], ancestors: ["rim"] },
  ] }, new Set(raw.map((edge) => edge.persistentId)));
  assert.deepEqual(aliasPieces("rim", raw, "edge").map((edge) => edge.persistentId), ["rim~1~1", "rim~1~2"]);
});

test("the exact kernel names a cut's split edges from their parent and keeps the old ordinal reachable", async () => {
  const plate = await makeBrepPrimitive({ type: "box", x: 0, y: 0, z: 0, w: 20, h: 4, d: 12 });
  const slot = await makeBrepPrimitive({ type: "box", x: 8, y: -1, z: -1, w: 4, h: 6, d: 4 });
  let cut, plain;
  try {
    extractBrepTopology(plate, { ownerFeatureId: "plate" });
    extractBrepTopology(slot, { ownerFeatureId: "slot" });
    cut = await booleanBrep("subtract", plate, slot, { history: true });
    assert.ok(cut.history.edge.length, "the cut records which edges it changed");
    const topology = extractBrepTopology(cut, { ownerFeatureId: "cut", expectedTopology: [], history: cut.history }).topology;
    const pieces = topology.filter((e) => e.kind === "edge" && e.aliasOf);
    assert.ok(topology.some((e) => e.kind === "face" && e.aliasOf), "and the faces it splits");
    assert.ok(pieces.length >= 4, "the slot splits edges of the plate: " + pieces.length);
    pieces.forEach((p) => {
      assert.match(p.persistentId, /^plate:edge:generated:line:\d+~[12]$/);
      assert.equal(p.persistentId.replace(/~\d+$/, ""), p.aliasOf);
      assert.equal(p.ownerFeatureId, "cut", "a piece stays owned by the operation that made it");
      assert.ok(resolveBrepSubshape(cut, p.legacyPersistentId, "edge"), "the old ordinal still finds the piece");
      assert.equal(resolveBrepSubshape(cut, p.legacyPersistentId, "edge"), resolveBrepSubshape(cut, p.persistentId, "edge"));
    });
    plain = await booleanBrep("subtract", plate, slot);
    assert.equal(plain.history, undefined, "history is read only when a rebuild asks for it");
    const before = extractBrepTopology(plain, { ownerFeatureId: "cut", expectedTopology: [] }).topology;
    assert.deepEqual(pieces.map((p) => p.legacyPersistentId).sort(),
      before.filter((e) => pieces.some((p) => p.transportOrdinal === e.transportOrdinal && p.kind === e.kind)).map((e) => e.persistentId).sort(),
      "the legacy names are exactly the ordinals the same body got without history");
  } finally { [plate, slot, cut, plain].forEach((b) => b && disposeBrep(b)); }
});

test("a chamfer's deleted edge does not land on another edge by name", async () => {
  const box = await makeBrepPrimitive({ type: "box", x: 0, y: 0, z: 0, w: 4, h: 4, d: 4 });
  let bevel;
  try {
    const topology = extractBrepTopology(box, { ownerFeatureId: "box" }).topology;
    const edge = topology.find((e) => e.kind === "edge" && Math.abs(e.descriptor.axis.y) > 0.99);
    bevel = await chamferBrep(box, 0.3, { edgePersistentIds: [edge.persistentId], history: true });
    assert.ok(bevel.history.deleted.edge.includes(edge.persistentId));
    const named = extractBrepTopology(bevel, { ownerFeatureId: "bevel", expectedTopology: topology, history: bevel.history }).topology;
    assert.ok(!named.some((e) => e.persistentId === edge.persistentId), "the chamfered edge's name is gone");
    assert.ok(named.some((e) => e.persistentId === topology.find((f) => f.kind === "face" && f.descriptor.normal?.y > 0.99).persistentId), "a face the chamfer trimmed keeps its name");
  } finally { [box, bevel].forEach((b) => b && disposeBrep(b)); }
});

const plateFeature = { id: "plate", type: "box", params: { w: 20, h: 4, d: 12 }, inputs: [] };
const cutFeature = { id: "cut", type: "subtract", params: {}, inputs: ["plate", "tool"] };
const shave = { id: "tool", type: "box", params: { x: -1, y: -1, z: -1, w: 22, h: 6, d: 3 }, inputs: [] };
const slot = { id: "tool", type: "box", params: { x: 17, y: -1, z: -1, w: 1, h: 6, d: 4 }, inputs: [] };
const rebuild = (...features) => regenerateFeatures({ features: structuredClone(features) });
const finish = (type, reference, params) => ({ id: "finish", type, inputs: ["cut"], params, references: [reference] });
const volume = (body) => {
  const props = new body.oc.GProp_GProps_1();
  try {
    body.oc.BRepGProp.VolumeProperties_1(body.shape, props, false, false, false);
    return props.Mass();
  } finally { props.delete(); }
};

test("a saved generated cut edge keeps its pre-history descriptor and is the edge chamfered", async () => {
  const cutRun = await rebuild(plateFeature, shave, cutFeature);
  let finished;
  try {
    const [, , cut] = [...cutRun.results.values()];
    const inherited = topologyForFeature(cutFeature, {}, [cutRun.results.get("plate"), cutRun.results.get("tool")]);
    const legacy = extractBrepTopology(cut, { ownerFeatureId: "cut", expectedTopology: inherited }).topology;
    const saved = legacy.find((edge) => edge.persistentId === "cut:edge:generated:line:2");
    assert.deepEqual(saved.descriptor.origin, { x: 20, y: 2, z: 2 });
    finished = await rebuild(plateFeature, shave, cutFeature, finish("chamfer", {
      ...saved, type: "topology-reference", stageFeatureId: "cut",
    }, { distance: 0.3 }));
    assert.equal(finished.ok, true, JSON.stringify(finished.issues));
    const binding = finished.topologyBindings.find(({ reference }) => reference.persistentId === saved.persistentId);
    assert.equal(binding.status, "exact");
    assert.deepEqual(binding.topology.descriptor, saved.descriptor);
    assert.ok(finished.results.get("finish").history.deleted.edge.includes(binding.topology.persistentId));
    assert.ok(Math.abs(volume(finished.results.get("cut")) - volume(finished.finalShape) - 4 * 0.3 ** 2 / 2) < 1e-6);
  } finally { releaseRegeneration(cutRun); releaseRegeneration(finished); }
});

test("a cut consuming the only selected chamfer or fillet edge refuses the feature", async () => {
  const base = await rebuild(plateFeature);
  try {
    const edge = base.finalShape.topology.find((entry) => entry.persistentId === "plate:edge:x:bottom:back");
    for (const type of ["chamfer", "fillet"]) {
      const run = await rebuild(plateFeature, shave, cutFeature, finish(type, edge, { distance: 0.3, radius: 0.3 }));
      try {
        assert.equal(run.ok, false);
        assert.ok(!run.results.has("finish"));
        assert.equal(run.finalShape, run.results.get("cut"));
        assert.ok(run.issues.some((issue) => issue.code === "topology-reference-consumed" && issue.reference === edge.persistentId));
      } finally { releaseRegeneration(run); }
    }
  } finally { releaseRegeneration(base); }
});

test("exact history takes both pieces of an asymmetric slot before expected names", async () => {
  const base = await rebuild(plateFeature);
  try {
    const edge = base.finalShape.topology.find((entry) => entry.persistentId === "plate:edge:x:top:back");
    const run = await rebuild(plateFeature, slot, cutFeature, finish("chamfer", edge, { distance: 0.3 }));
    try {
      assert.equal(run.ok, true, JSON.stringify(run.issues));
      const pieces = run.results.get("cut").topology.filter((entry) => entry.aliasOf === edge.persistentId);
      assert.deepEqual(pieces.map((entry) => entry.descriptor.endpoints.map((p) => p.x)).sort((a, b) => a[0] - b[0]), [[0, 17], [18, 20]]);
      const split = run.issues.find((issue) => issue.code === "topology-reference-split");
      assert.deepEqual(new Set(split.pieces), new Set(pieces.map((entry) => entry.persistentId)));
      const deleted = run.finalShape.history.deleted.edge;
      assert.ok(split.pieces.every((id) => deleted.includes(id)));
      assert.ok(Math.abs(volume(run.results.get("cut")) - volume(run.finalShape) - 19 * 0.3 ** 2 / 2) < 1e-6);
    } finally { releaseRegeneration(run); }
  } finally { releaseRegeneration(base); }
});

test("split fillets retain a constant override and the directed variable-radius law", async () => {
  const base = await rebuild(plateFeature);
  try {
    const edge = base.finalShape.topology.find((entry) => entry.persistentId === "plate:edge:x:top:back");
    for (const variableRadius of [false, true]) {
      for (const startX of variableRadius ? [0, 20] : [0]) {
        const params = { radius: 0.2, endRadius: 0.25, variableRadius, edgeRadii: [{
          id: edge.persistentId, radius: 0.8, endRadius: 0.4, startPoint: { x: startX, y: 4, z: 0 },
        }] };
        const run = await rebuild(plateFeature, slot, cutFeature, finish("fillet", edge, params));
        let expected;
        try {
          assert.equal(run.ok, true, JSON.stringify(run.issues));
          const cut = run.results.get("cut");
          const r = (x) => variableRadius ? 0.8 - 0.4 * Math.abs(startX - x) / 20 : 0.8;
          const edgeRadii = [[0, 17], [18, 20]].map(([left, right]) => {
            const id = cut.topology.find(({ aliasOf, descriptor }) => aliasOf === edge.persistentId
              && descriptor.endpoints[0].x === left && descriptor.endpoints[1].x === right).persistentId;
            const [start, end] = startX === 0 ? [left, right] : [right, left];
            return { id, radius: r(start), endRadius: r(end), startPoint: { x: start, y: 4, z: 0 } };
          });
          expected = await filletBrep(cut, 0.2, { edgePersistentIds: edgeRadii.map(({ id }) => id), variableRadius, edgeRadii });
          assert.ok(Math.abs(volume(run.finalShape) - volume(expected)) < 1e-5,
            `the rebuilt solid matches manually applying each law from x=${startX}`);
        } finally {
          if (expected) disposeBrep(expected);
          releaseRegeneration(run);
        }
      }
    }
  } finally { releaseRegeneration(base); }
});

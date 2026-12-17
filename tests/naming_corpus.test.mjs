// K2 naming corpus (tools/naming_corpus.mjs): persistent references through
// upstream edits, checked by name AND by geometry. The recorded baseline in
// tests/data/naming_corpus.json may only improve.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runCorpus } from "../tools/naming_corpus.mjs";
import { splitEdgeIds } from "../js/core/split_references.js";

const baseline = JSON.parse(readFileSync(new URL("./data/naming_corpus.json", import.meta.url), "utf8")).rows;
const line = (id, a, b) => ({ kind: "edge", persistentId: id, descriptor: { curve: "line",
  axis: (() => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], n = Math.hypot(...d); return { x: d[0] / n, y: d[1] / n, z: d[2] / n }; })(),
  endpoints: [{ x: a[0], y: a[1], z: a[2] }, { x: b[0], y: b[1], z: b[2] }] } });

test("a named edge an earlier cut split becomes its pieces, flagged", () => {
  const old = line("old", [0, 4, 0], [20, 4, 0]);
  const topology = [
    { ...line("p1", [0, 4, 0], [8, 4, 0]), aliasOf: "old" },
    { ...line("p2", [12, 4, 0], [20, 4, 0]), aliasOf: "old" },
    line("other", [0, 4, 12], [20, 4, 12]),
    line("kept", [0, 0, 0], [0, 4, 0]),
  ];
  const out = splitEdgeIds(["old", "kept"], [{ topology: old }], topology, { id: "c", name: "Bevel" });
  assert.deepEqual(out.ids, ["p1", "p2", "kept"]);
  assert.deepEqual(out.issues.map((i) => [i.code, i.severity, i.pieces]), [["topology-reference-split", "warning", ["p1", "p2"]]]);
});

test("a named edge with nothing left is reported, not skipped silently", () => {
  const old = line("old", [0, 4, 0], [20, 4, 0]);
  const out = splitEdgeIds(["old"], [{ topology: old }], [line("other", [0, 4, 12], [20, 4, 12])], { id: "c" });
  assert.deepEqual(out.ids, []);
  assert.equal(out.issues[0].code, "topology-reference-consumed");
  assert.deepEqual(splitEdgeIds(["a"], [], [], { id: "c" }), { ids: ["a"], issues: [] }, "no input topology: nothing to judge");
});

test("an unrelated collinear edge does not become a split piece", () => {
  const old = line("plate:edge", [0, 4, 0], [20, 4, 0]);
  const other = line("box:edge", [5, 4, 0], [10, 4, 0]);
  const out = splitEdgeIds([old.persistentId], [{ topology: old }], [other], { id: "c" });
  assert.deepEqual(out.ids, []);
  assert.equal(out.issues[0].code, "topology-reference-consumed");
});

test("the naming corpus does not get worse", async () => {
  const rows = await runCorpus();
  assert.equal(rows.length, baseline.length, "the corpus and its baseline list the same cases");
  rows.forEach((row) => {
    const was = baseline.find((b) => b.case === row.case && b.edit === row.edit);
    assert.ok(was, row.case + "/" + row.edit + " has a baseline");
    const label = row.case + "/" + row.edit;
    if (was.built) assert.equal(row.built, true, label + " still builds");
    if (was.right != null) assert.ok(row.right >= was.right, label + " keeps every reference on the right geometry: " + JSON.stringify(row));
    assert.ok((row.wrong ?? 0) <= was.wrong, label + " binds no more references to the wrong geometry: " + JSON.stringify(row));
    assert.ok((row.missing || 0) + (row.consumed || 0) <= was.lost, label + " loses no more references: " + JSON.stringify(row));
    if (was.splitPieces) {
      assert.deepEqual(row.splitChecks.map((check) => check.expected.length), was.splitPieces, label + " has the expected split geometry");
      for (const check of row.splitChecks) {
        assert.deepEqual(check.reported, check.expected, label + " resolves all surviving pieces");
        assert.deepEqual(check.finished, check.expected, label + " finishes all surviving pieces");
      }
    }
  });
});

test("a resolved name is used only after the original edge and its pieces are gone", () => {
  const edge = (persistentId, aliasOf) => ({ kind: "edge", persistentId, aliasOf });
  const topology = [
    edge("kept"),
    edge("p1", "active"),
    edge("p2", "active"),
    edge("renamed-piece", "renamed"),
    edge("replacement"),
  ];
  const resolutions = [
    ["unrelated", "replacement"], ["kept", "renamed"], ["active", "renamed"],
    ["former", "renamed"], ["prior", "replacement"], ["missing", "unpublished"],
  ].map(([persistentId, resolved]) => ({
    reference: { persistentId },
    topology: { persistentId: resolved },
  }));
  const result = splitEdgeIds(
    ["kept", "active", "former", "prior", "missing"],
    resolutions, topology, { id: "c", name: "Bevel" },
  );
  assert.deepEqual(result.ids, ["kept", "p1", "p2", "renamed-piece", "replacement"]);
  assert.deepEqual(result.issues, [
    {
      severity: "warning", code: "topology-reference-split", featureId: "c",
      reference: "active", pieces: ["p1", "p2"],
      message: "Bevel uses 2 pieces of active, which an earlier feature split",
    },
    {
      severity: "warning", code: "topology-reference-split", featureId: "c",
      reference: "former", pieces: ["renamed-piece"],
      message: "Bevel uses 1 pieces of former, which an earlier feature split",
    },
    {
      severity: "warning", code: "topology-reference-consumed", featureId: "c",
      reference: "missing", message: "Bevel skipped missing: an earlier feature removed it",
    },
  ]);
});

test("group members and surviving split pieces are each selected once", () => {
  const topology = [
    { kind: "edge", persistentId: "chain", memberPersistentIds: ["member"] },
    { kind: "edge", persistentId: "p1", aliasOf: "old" },
    { kind: "edge", persistentId: "p2", aliasOf: "old" },
    { kind: "face", persistentId: "face" },
  ];
  const ids = ["member", "member", "old", "old", "face"];
  assert.deepEqual(splitEdgeIds(ids, [], topology, { id: "c" }).ids, ["member", "p1", "p2"]);
  const available = new Set(["member", "p2"]);
  const result = splitEdgeIds(ids, [], topology, { id: "c" }, (id) => available.has(id));
  assert.deepEqual(result.ids, ["member", "p2"]);
  assert.equal(result.issues.at(-1).message, "c skipped face: an earlier feature removed it");
});

test("topology publishing registers legacy names and preserves real names on collisions", async () => {
  const { publishTopology } = await import("../js/core/split_references.js");
  const registry = { list: [], byPersistentId: new Map() };
  const renamed = { persistentId: "renamed", legacyPersistentId: "ordinal" };
  const other = { persistentId: "other", legacyPersistentId: "real" };
  const real = { persistentId: "real" };
  assert.equal(publishTopology(registry, [renamed, other, real]), registry);
  assert.deepEqual(registry.list, [renamed, other, real]);
  assert.equal(registry.byPersistentId.get("ordinal"), renamed);
  assert.equal(registry.byPersistentId.get("real"), real);
  assert.equal(registry.byPersistentId.has(undefined), false);

  const update = { ...renamed, updated: true };
  publishTopology(registry, [update]);
  assert.deepEqual(registry.list, [renamed, other, real]);
  assert.equal(registry.byPersistentId.get("renamed"), update);
  assert.equal(publishTopology(registry), registry);
});

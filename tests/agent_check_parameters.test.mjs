import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMassProperties } from "../js/cad_mass_properties.js";
import { FEATURE_CATALOG } from "../js/core/feature_catalog.js";
import { checkExpectations, expectationIssues, parameterIssues, summarizeBodies } from "../js/core/param_check.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function checkFixture(measureHeadsInCadWorker) {
  const E = { open: true, docType: "part", def: {
    metadata: { authoringSystem: "parametric-v1" },
    features: [{ id: "boss", type: "extrude", params: { depth: 2 } }],
    parts: [{ id: "body", featureId: "boss", exactOperations: [{ type: "fillet" }] }],
  } };
  const deps = {
    E, measureHeadsInCadWorker, evaluateMassProperties, FEATURE_CATALOG,
    cadWorkerAvailable: () => true,
    exactDisplayBody: () => assert.fail('A parametric head should use the batch request'),
    checkExpectations, expectationIssues, parameterIssues, summarizeBodies,
    cloneData: structuredClone, activeParts: doc => doc.parts, cutTargetFeatureId: part => part.featureId,
  };
  const functions = ["findFeature", "measure", "checkFeatureParameters"].map(name => sourceFunctionText(modelerSource(), name));
  const check = new Function(...Object.keys(deps), ["let parameterCheckRun = 0;", ...functions, "return checkFeatureParameters;"].join("\n"))(...Object.values(deps));
  return { check, E };
}

function exactBox(volume) {
  return { massProperties: {
    volume, solidCount: 1, centerOfMass: { x: 0, y: 0, z: 0 },
    inertia: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: volume } },
  } };
}

test("an exact rebuild failure cannot satisfy a zero-volume dry-run expectation", async () => {
  const variants = [];
  const { check, E } = checkFixture(async (doc, heads) => {
    const depth = doc.features[0].params.depth;
    variants.push(depth);
    return new Map([[heads[0], depth === 5 ? { error: "exact builder failed" } : exactBox(24)]]);
  });
  const result = await check({ feature: "boss", params: { depth: 5 }, expect: { volume: 0, bodies: 0 } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "REBUILD_FAILED");
  assert.match(result.detail, /exact builder failed/);
  assert.equal(result.before.volume, 24);
  assert.equal(result.allExpectationsHold, undefined);
  assert.equal(E.def.features[0].params.depth, 2);
  assert.deepEqual(variants, [2, 5]);
});

test("malformed dry-run input is rejected before starting exact work", async () => {
  let builds = 0;
  const { check } = checkFixture(async () => { ++builds; });
  assert.equal((await check({ feature: "boss", params: null })).reason, "INVALID_PARAMS");
  assert.equal((await check({ feature: "boss", params: { depth: 5 }, expect: { volume: "60" } })).reason, "INVALID_EXPECTATIONS");
  assert.equal(builds, 0);
});

test("parameter checks batch their heads per variant and abort between variants", async () => {
  const controller = new AbortController(), jobs = [], pending = new Set();
  const { check, E } = checkFixture(async (doc, heads, { signal, scope }) => {
    jobs.push({ heads, signal, scope, depth: doc.features[0].params.depth });
    pending.add(scope);
    try {
      return new Map(heads.map(head => [head, exactBox(head === "boss" ? doc.features[0].params.depth * 12 : 3)]));
    } finally {
      pending.delete(scope);
      if (jobs.length === 1) controller.abort();
    }
  });
  E.def.features.push({ id: "other", type: "extrude", params: { depth: 1 } });
  E.def.parts.push({ id: "fused", featureId: "boss" }, { id: "other", featureId: "other" });
  const args = { feature: "boss", params: { depth: 5 } };
  await assert.rejects(check(args, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].signal, controller.signal);
  assert.match(jobs[0].scope, /^check-parameters:/);
  assert.equal(pending.size, 0);
  const result = await check(args);
  assert.equal(result.ok, true);
  assert.equal(result.before.volume, 27);
  assert.equal(result.after.volume, 63);
  assert.deepEqual(jobs.map(job => job.heads), Array(3).fill(["boss", "other"]));
  assert.deepEqual(jobs.map(job => job.depth), [2, 2, 5]);
  assert.notEqual(jobs[1].scope, jobs[0].scope);
  assert.equal(jobs[1].scope, jobs[2].scope);
});

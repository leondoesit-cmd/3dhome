import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMassProperties } from "../js/cad_mass_properties.js";
import { FEATURE_CATALOG } from "../js/core/feature_catalog.js";
import { checkExpectations, expectationIssues, parameterIssues, summarizeBodies } from "../js/core/param_check.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function checkFixture(exactDisplayBody) {
  const E = { open: true, docType: "part", def: {
    metadata: { authoringSystem: "parametric-v1" },
    features: [{ id: "boss", type: "extrude", params: { depth: 2 } }],
    parts: [{ id: "body", featureId: "boss", exactOperations: [{ type: "fillet" }] }],
  } };
  const deps = {
    E, exactDisplayBody, evaluateMassProperties, FEATURE_CATALOG,
    checkExpectations, expectationIssues, parameterIssues, summarizeBodies,
    cloneData: structuredClone, activeParts: doc => doc.parts, cutTargetFeatureId: part => part.featureId,
  };
  const functions = ["findFeature", "measure", "checkFeatureParameters"].map(name => sourceFunctionText(modelerSource(), name));
  const check = new Function(...Object.keys(deps), ["let parameterCheckRun = 0;", ...functions, "return checkFeatureParameters;"].join("\n"))(...Object.values(deps));
  return { check, E };
}

function exactBox(volume, release) {
  return { release, brep: { workerMassProperties: {
    volume, solidCount: 1, centerOfMass: { x: 0, y: 0, z: 0 },
    inertia: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: volume } },
  } } };
}

test("an exact rebuild failure cannot satisfy a zero-volume dry-run expectation", async () => {
  let released = 0;
  const { check, E } = checkFixture(async (part, doc) => {
    if (doc.features[0].params.depth === 5) throw new Error("exact builder failed");
    return exactBox(24, () => ++released);
  });
  const result = await check({ feature: "boss", params: { depth: 5 }, expect: { volume: 0, bodies: 0 } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "REBUILD_FAILED");
  assert.match(result.detail, /exact builder failed/);
  assert.equal(result.before.volume, 24);
  assert.equal(result.allExpectationsHold, undefined);
  assert.equal(E.def.features[0].params.depth, 2);
  assert.equal(released, 1);
});

test("malformed dry-run input is rejected before starting exact work", async () => {
  let builds = 0;
  const { check } = checkFixture(async () => { ++builds; return exactBox(27, () => {}); });
  assert.equal((await check({ feature: "boss", params: null })).reason, "INVALID_PARAMS");
  assert.equal((await check({ feature: "boss", params: { depth: 5 }, expect: { volume: "60" } })).reason, "INVALID_EXPECTATIONS");
  assert.equal(builds, 0);
});

test("each parameter check passes its abort signal and isolated scope to exact CAD", async () => {
  const controller = new AbortController(), jobs = [];
  const { check } = checkFixture(async (part, doc, head, options) => {
    jobs.push(options);
    if (jobs.length === 1) controller.abort();
    return exactBox(24, () => {});
  });
  const args = { feature: "boss", params: { depth: 5 } };
  await assert.rejects(check(args, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].signal, controller.signal);
  assert.match(jobs[0].scope, /^check-parameters:/);
  assert.equal((await check(args)).ok, true);
  assert.notEqual(jobs[1].scope, jobs[0].scope);
  assert.equal(jobs[1].scope, jobs[2].scope);
});

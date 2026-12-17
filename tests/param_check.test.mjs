import test from "node:test";
import assert from "node:assert/strict";
import { checkExpectations, expectationIssues, parameterIssues, summarizeBodies } from "../js/core/param_check.js";
import { FEATURE_CATALOG } from "../js/core/feature_catalog.js";

test("a parameter change is checked against the feature catalog", () => {
  const spec = FEATURE_CATALOG.extrude;
  assert.deepEqual(parameterIssues(spec, { depth: 25 }), []);
  assert.deepEqual(parameterIssues(spec, { depht: 25 }).map((i) => i.reason), ["UNKNOWN_PARAMETER"]);
  assert.deepEqual(parameterIssues(spec, { depth: -1 }).map((i) => i.reason), ["OUT_OF_RANGE"]);
  assert.deepEqual(parameterIssues(spec, { depth: "x" }).map((i) => i.reason), ["NOT_A_NUMBER"]);
  assert.deepEqual(parameterIssues(spec, { endCondition: "sideways" }).map((i) => i.reason), ["NOT_ONE_OF"]);
  assert.deepEqual(parameterIssues(spec, { symmetric: "yes" }).map((i) => i.reason), ["NOT_A_BOOLEAN"]);
});

test("parameters and expectations reject coercion and inherited schema keys", () => {
  const spec = FEATURE_CATALOG.extrude;
  for (const params of [null, [], { depth: [5] }, { depth: "5" }, { constructor: 5 }]) {
    assert.equal(parameterIssues(spec, params).length, 1);
  }
  for (const expect of [null, { volume: "60" }, { volume: {} }, { volume: { min: "5" } },
    { volume: { min: 6, max: 5 } }, { size: { w: 1 } }, { size: [] }]) {
    assert.equal(expectationIssues(expect).length, 1);
    assert.throws(() => checkExpectations({ volume: 27 }, expect), TypeError);
  }
});

test("bodies sum into one summary with the overall box", () => {
  const s = summarizeBodies([
    { volume: 24, solidCount: 1, accuracy: "exact", bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 3, z: 2 } } },
    { volume: 6, solidCount: 2, accuracy: "exact", bounds: { min: { x: 4, y: 0, z: 0 }, max: { x: 6, y: 3, z: 1 } } },
    { volume: 0, accuracy: "failed" },
  ]);
  assert.deepEqual(s, { bodies: 2, solids: 3, volume: 30, size: { x: 6, y: 3, z: 2 }, failed: 1 });
});

test("expectations: numbers within 0.5 %, counts exact, ranges inclusive", () => {
  const summary = { volume: 30.1, bodies: 2, solids: 3, size: { x: 6, y: 3, z: 2 } };
  const checks = checkExpectations(summary, { volume: 29.8, bodies: 2, solids: { min: 4 }, size: { x: { max: 6 }, z: 2.5 } });
  assert.deepEqual(checks.map((c) => [c.name, c.ok]), [["volume", false], ["bodies", true], ["solids", false], ["size.x", true], ["size.z", false]]);
  assert.equal(checkExpectations(summary, { volume: 30.05 })[0].ok, true);
  assert.deepEqual(checkExpectations(summary, {}), []);
});

test("parameter schemas accept declared values and inclusive bounds", () => {
  const spec = { parameters: {
    mode: { type: "enum", values: ["blind"] },
    empty: { type: "enum" },
    copies: { type: "number", integer: true, min: 1, max: 4 },
    offset: { type: "number", max: 5 },
    symmetric: { type: "boolean" },
  } };
  assert.deepEqual(parameterIssues(spec, { mode: "blind", copies: 1, offset: -2.5, symmetric: false }), []);
  assert.deepEqual(parameterIssues(spec, { copies: 4, offset: 5 }), []);
  assert.deepEqual(parameterIssues(spec, { empty: "blind", copies: 1.5, offset: 6 }), [
    { key: "empty", reason: "NOT_ONE_OF", values: undefined },
    { key: "copies", reason: "NOT_AN_INTEGER" },
    { key: "offset", reason: "OUT_OF_RANGE", min: undefined, max: 5 },
  ]);
});

test("expectation issues identify nested fields and allow both bounds to coincide", () => {
  assert.deepEqual(expectationIssues(), []);
  assert.deepEqual(checkExpectations({ volume: 5 }), []);
  assert.deepEqual(expectationIssues({ size: { x: { min: 2, max: 2 }, y: { min: 1 }, z: "wide" } }), [
    { key: "expect.size.z", reason: "INVALID_EXPECTED_VALUE" },
  ]);
});

test("small bodies contribute measurements even when their bounds are incomplete", () => {
  const min = { x: 2, y: -3, z: 4 }, max = { x: 5, y: 1, z: 6 };
  const summary = summarizeBodies([
    { volume: 0.123456789123, solidCount: 2, accuracy: "exact", bounds: { min, max } },
    { volume: 0.125, accuracy: "exact" },
    { volume: 0.25, accuracy: "exact", bounds: { min } },
    { volume: 0.5, accuracy: "exact", bounds: { max } },
  ]);
  assert.deepEqual(summary, { bodies: 4, solids: 5, volume: 0.998456789, size: { x: 3, y: 4, z: 2 }, failed: 0 });
});

test("measurement tolerance includes its boundary and applies only to volume and dimensions", () => {
  const summary = { volume: 1e-9, bodies: 1001, solids: 1001, size: { x: 5.01, y: 3 } };
  const checks = checkExpectations(summary, { volume: 0, bodies: 1000, solids: 1000, size: { x: 5, y: { min: 3 } } });
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [
    ["volume", true], ["bodies", false], ["solids", false], ["size.x", true], ["size.y", true],
  ]);
});

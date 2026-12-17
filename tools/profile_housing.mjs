#!/usr/bin/env node
// node tools/profile_housing.mjs --case rebuilt [--json <out>]
// Case names: rebuilt, saved, fresh. Each invocation starts a fresh kernel.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { disposeBrep, loadCadKernel, shellBrep, validateBrepForExport } from "../js/cad_kernel.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { resetTrace, setTraceEnabled, span, summarizeSpans, traceSpans } from "../js/core/trace_spans.js";
import {
  THICK, freshHousingOpening, frontCapId, housingBody, readHousingRecord,
} from "../tests/helpers/housing_shell_input.mjs";

const { values } = parseArgs({
  options: { case: { type: "string", default: "rebuilt" }, json: { type: "string" } },
});
const caseName = values.case;
if (!["rebuilt", "saved", "fresh"].includes(caseName)) {
  throw new Error(`Unknown HOUSING case "${caseName}". Use rebuilt, saved, or fresh.`);
}

const profileSpan = (name, fn) => span("io", name, fn);

async function validateShell(shell) {
  assert.ok(shell?.shape, "Shell1 produced a shape");
  assert.equal(shell.approximate, undefined, "Shell1 is exact");
  assert.equal(shell.invalid, undefined, "Shell1 is valid");
  const { solidCount, volumeCm3, maxToleranceCm } = await validateBrepForExport(shell);
  return { solidCount, volumeCm3, maxToleranceCm };
}

async function buildCase() {
  let body, run, shell;
  try {
    if (caseName === "saved") {
      const { compiled } = readHousingRecord("planchard_housing_record.json");
      const index = compiled.features.findIndex((feature) => feature.type === "shell");
      assert.ok(index > 0, "the record has Shell1");
      run = await profileSpan("saved rebuild through Shell1", () =>
        regenerateFeatures({ ...compiled.document, features: compiled.features.slice(0, index + 1) }));
      assert.ok(run.ok, JSON.stringify(run.issues));
      return await profileSpan("downstream export validation", () => validateShell(run.results.get(compiled.features[index].id)));
    }

    const options = await profileSpan("build shell input", async () => {
      if (caseName === "rebuilt") {
        body = await housingBody();
        return { facePersistentIds: [frontCapId(body)] };
      }
      const { record, compiled } = readHousingRecord("planchard_housing_fresh_2026_record.json");
      run = await regenerateFeatures({ ...compiled.document, features: compiled.features });
      assert.ok(run.ok, JSON.stringify(run.issues));
      body = run.results.get(record.features.at(-1).id);
      const opening = freshHousingOpening(body);
      assert.ok(opening, "front disk at z=0");
      return { facePersistentIds: [opening.persistentId], join: "round", tolerance: .001 };
    });
    console.error(`HOUSING ${caseName}: input ready, starting Shell1`);
    shell = await shellBrep(body, THICK, options);
    return await profileSpan("downstream export validation", () => validateShell(shell));
  } finally {
    if (shell) disposeBrep(shell);
    if (run) releaseRegeneration(run);
    else if (body) disposeBrep(body);
  }
}

resetTrace();
setTraceEnabled(true);
// Pair trace time with the monotonic clock for matching CPU-profile samples.
const clockSync = { performanceMs: performance.now(), monotonicUs: Number(process.hrtime.bigint()) / 1e3 };
let geometry, failure;
try {
  geometry = await profileSpan("HOUSING wall time", async () => {
    await profileSpan("cold kernel load", loadCadKernel);
    const coldLoad = traceSpans().find(({ name }) => name === "cold kernel load");
    console.error(`HOUSING ${caseName}: cold kernel loaded in ${coldLoad.dur.toFixed(2)} ms`);
    return buildCase();
  });
} catch (error) {
  failure = error;
} finally {
  setTraceEnabled(false);
}

const spans = traceSpans();
const { dropped, top } = summarizeSpans(spans, Infinity);
const phases = top.map(({ name, count, totalMs, selfMs }) => ({ phase: name, calls: count, inclusiveMs: totalMs, selfMs }));
const joins = spans.filter(({ name }) => name === "junction band join" || name === "junction final join")
  .map(({ name, dur, args }) => ({ phase: name, inclusiveMs: dur, ...args }));
const fallbackCount = joins.filter((join) => join.fuzzyFallback).length;
const elapsedMs = spans.find(({ name }) => name === "HOUSING wall time").dur;
const coldLoadMs = spans.find(({ name }) => name === "cold kernel load").dur;
const accountedMs = phases.reduce((sum, phase) => sum + phase.selfMs, 0);
const report = {
  case: caseName, elapsedMs, coldLoadMs, accountedMs, dropped, geometry, phases,
  joinCount: joins.length, fallbackCount, joins, clockSync, spans,
  ...(failure ? { error: failure.message } : {}),
};

console.table(phases);
console.log(`Self time sums to ${accountedMs.toFixed(2)} ms across ${elapsedMs.toFixed(2)} ms wall time (rounded rows).`);
console.log(`${joins.length} joins, ${fallbackCount} fuzzy fallbacks.`);
console.table(joins);
if (geometry) console.log("Export validation", geometry);
if (values.json) writeFileSync(values.json, JSON.stringify(report, null, 2) + "\n");
assert.equal(dropped, 0, "the trace buffer retained all spans");
assert.ok(Math.abs(accountedMs - elapsedMs) <= phases.length * 0.005 + 1e-6, "every millisecond belongs to one phase");
if (failure) throw failure;

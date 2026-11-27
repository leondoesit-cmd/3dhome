#!/usr/bin/env node
// Replay the exact CAD worker's failure dumps headless (K7, after SolidCraft's
// failure-input dumps).
//
// In the browser:  copy(JSON.stringify(await __mfTrace.failures()))  and save
// the clipboard to a file. Then:
//
//   node tools/replay_failure.mjs dump.json [--index N] [--trace]
//
// Each dump is run through a fresh worker executor (the worker's own code path,
// OpenCascade in WASM); the tool prints what failed then and what happens
// now, and whether the kernel revisions recorded with it still match.
import { readFileSync } from "node:fs";
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";
import { nativeOperationRevisions } from "../js/core/native_operation_revision.js";
import { setTraceEnabled, resetTrace, summarizeSpans, traceSpans } from "../js/core/trace_spans.js";

export function dumpsFrom(json) {
  const value = typeof json === "string" ? JSON.parse(json) : json;
  const list = Array.isArray(value) ? value : Array.isArray(value?.dumps) ? value.dumps : value?.request ? [value] : [];
  return list.filter(dump => dump && typeof dump.request === "object");
}

export function revisionChanges(recorded = {}) {
  const changed = [];
  for (const key of new Set([...Object.keys(recorded || {}), ...Object.keys(nativeOperationRevisions)]))
    if ((recorded || {})[key] !== nativeOperationRevisions[key]) changed.push(key);
  return changed.sort();
}

export async function replayDump(dump, execute = createCadWorkerExecutor({ bodyStore: { async get() { return null; }, async put() {}, async remove() {} } })) {
  try {
    const result = await execute(dump.request);
    const failed = (result?.issues || []).filter(issue => issue.code === "regeneration-failed");
    return { ok: !failed.length, issues: failed, result };
  } catch (error) {
    return { ok: false, error: { name: error.name, kind: error.kind, message: String(error.message || error), largest: error.largest } };
  }
}

async function main() {
  const args = process.argv.slice(2), file = args.find(arg => !arg.startsWith("--"));
  if (!file) { console.error("usage: node tools/replay_failure.mjs dump.json [--index N] [--trace]"); process.exit(2); }
  const dumps = dumpsFrom(readFileSync(file, "utf8"));
  const indexArg = args.indexOf("--index"), only = indexArg >= 0 ? Number(args[indexArg + 1]) : null;
  if (args.includes("--trace")) { resetTrace(); setTraceEnabled(true); }
  let stillFailing = 0;
  for (const [index, dump] of dumps.entries()) {
    if (only != null && index !== only) continue;
    const changed = revisionChanges(dump.kernelRevision);
    console.log(`#${index} ${dump.at || ""} ${dump.request.kind || "regenerate"}${dump.request.type ? " " + dump.request.type : ""}`);
    console.log("  then: " + JSON.stringify(dump.outcome).slice(0, 400));
    if (changed.length) console.log("  kernel revisions changed since: " + changed.join(", "));
    const now = await replayDump(dump);
    console.log("  now:  " + (now.ok ? "builds" : JSON.stringify(now.error || now.issues).slice(0, 400)));
    if (!now.ok) stillFailing += 1;
  }
  if (args.includes("--trace")) {
    setTraceEnabled(false);
    for (const row of summarizeSpans(traceSpans(), 12).top) console.log(`  ${row.cat} ${row.name}: self ${row.selfMs} ms`);
  }
  process.exitCode = stillFailing ? 1 : 0;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) main();

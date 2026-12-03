#!/usr/bin/env node
// Kernel ladder with golden timings (K4, after SolidCraft's kernel ladder).
// Not part of `npm test`: timings are machine-dependent, so this is a check
// you run before and after kernel or worker changes.
//
//   node tools/kernel_ladder.mjs              # run, compare with the golden file
//   node tools/kernel_ladder.mjs --bless      # write tests/data/kernel_golden.json
//   node tools/kernel_ladder.mjs --runs 5     # best of 5 (default 3)
//
// Cases, in order of complexity: the analytic reference parts
// (tests/oracle/analytic_cases.json) then the edit-benchmark models of
// tools/bench_edit.mjs. Each is built on a fresh worker executor; the best
// time of --runs is kept. A case is flagged when it is slower than its golden
// time by more than 2x AND by more than 0.25 s, or when it stops building.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GOLDEN = join(ROOT, "tests/data/kernel_golden.json");
const store = () => ({ async get() { return null; }, async put() {}, async remove() {} });

export function slowdown(golden, ms) {
  if (!golden || !Number.isFinite(golden.ms)) return null;
  return ms > golden.ms * 2 && ms - golden.ms > 250 ? { from: golden.ms, to: ms } : null;
}

async function ladderCases() {
  const oracle = JSON.parse(readFileSync(join(ROOT, "tests/oracle/analytic_cases.json"), "utf8")).cases
    .map(item => ({ id: "oracle/" + item.id, request: { kind: "regenerate", document: item.document, head: item.head, meshOnly: true } }));
  const { benchModels } = await import("./bench_edit.mjs");
  const models = benchModels().map(model => ({ id: "bench/" + model.name, request: model.request }));
  return [...oracle, ...models];
}

export async function timeCase(item, runs) {
  let best = Infinity, ok = true, message = "";
  for (let i = 0; i < runs; i++) {
    const execute = createCadWorkerExecutor({ bodyStore: store() });
    const start = performance.now();
    try {
      const result = await execute(structuredClone(item.request));
      const payload = result.results?.find(([id]) => id === item.request.head)?.[1];
      if (!result.ok || payload?.proof !== "exact-native-mesh" || !payload.meshData?.positions?.length) {
        ok = false;
        const issues = (result.issues || []).map(issue => issue.message);
        if (result.ok) issues.unshift("Missing exact mesh for requested head " + item.request.head);
        message = issues.join("; ") || "Rebuild failed";
      }
    } catch (error) { ok = false; message = String(error.message || error); }
    best = Math.min(best, performance.now() - start);
  }
  return { ok, ms: Math.round(best), message };
}

async function main() {
  const args = process.argv.slice(2);
  const runsAt = args.indexOf("--runs"), runs = runsAt >= 0 ? Math.max(1, Number(args[runsAt + 1]) || 3) : 3;
  let golden = {};
  try { golden = JSON.parse(readFileSync(GOLDEN, "utf8")).cases || {}; } catch { golden = {}; }
  // warm the WASM kernel once so the first case is not charged its load
  await createCadWorkerExecutor({ bodyStore: store() })({ kind: "regenerate", document: { features: [{ id: "w", type: "box", params: { w: 1, h: 1, d: 1 }, inputs: [] }] } });
  const results = {}, flagged = [];
  for (const item of await ladderCases()) {
    const measured = await timeCase(item, runs);
    results[item.id] = measured;
    const slow = slowdown(golden[item.id], measured.ms);
    const broke = golden[item.id]?.ok && !measured.ok;
    if (slow || broke) flagged.push(item.id);
    console.log((broke ? "BROKE " : slow ? "SLOW  " : measured.ok ? "ok    " : "fails ") + item.id.padEnd(30) + String(measured.ms).padStart(7) + " ms" +
      (golden[item.id] ? "  (golden " + golden[item.id].ms + " ms)" : "") + (measured.ok ? "" : "  " + measured.message.slice(0, 120)));
  }
  if (args.includes("--bless")) {
    mkdirSync(dirname(GOLDEN), { recursive: true });
    writeFileSync(GOLDEN, JSON.stringify({ about: "Golden kernel ladder timings (tools/kernel_ladder.mjs --bless). Machine-dependent; compare runs on one machine.", blessedAt: new Date().toISOString(), cases: results }, null, 2) + "\n");
    console.log("golden written: " + Object.keys(results).length + " cases");
    return;
  }
  if (flagged.length) { console.error("flagged: " + flagged.join(", ")); process.exitCode = 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(error => { console.error(error); process.exit(1); });

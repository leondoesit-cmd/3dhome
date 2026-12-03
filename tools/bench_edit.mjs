#!/usr/bin/env node
// Edit benchmark for the exact CAD worker: how long a rebuild takes, and how
// many features it recomputes, after the edits people make all the time.
//
//   node tools/bench_edit.mjs [--runs 3] [--model plate-bosses] [--json] [--trace]
//                         [--display-mesh-bytes 33554432]
//
// Each model is built on ONE executor (as the app's worker keeps one between
// edits), then put through: an unchanged rebuild, a late parameter edit,
// setting it back, an early parameter edit, undo (the earlier document again)
// and redo. Per step it reports the median wall time over --runs fresh
// executors, the features recomputed (visited minus restored from cache), and
// the mesher calls and retained display-mesh bytes.
// The numbers are the "before" and "after" for the evaluation cache work; see
// docs/performance-<date>.md. --trace prints the profiler's top self-time rows.
import { createCadWorkerExecutor } from "../js/core/cad_worker_runtime.js";
import { setTraceEnabled, resetTrace, summarizeSpans, traceSpans } from "../js/core/trace_spans.js";
import { createPartDocument, createFeatureDefinition, recordSketchInHistory } from "../js/core/parametric_document.js";

const memoryStore = () => { const map = new Map(); return {
  async get(key) { return map.get(key) || null; },
  async put(key, payload) { map.set(key, payload); },
  async remove(key) { map.delete(key); },
}; };

// A plate with a grid of bosses joined one by one, then a centre hole: a long
// chain where an early edit invalidates everything and a late edit little.
function plateBosses(columns = 4, rows = 3) {
  const features = [{ id: "plate", name: "Plate", type: "box", params: { w: "$w", h: "$d", d: "$t" }, inputs: [] }];
  let body = "plate", n = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    n += 1;
    const boss = "boss" + n, joined = "join" + n;
    features.push({ id: boss, name: "Boss " + n, type: "cylinder", params: { r: "$r", h: 3, axis: "z", x: 5 + x * 10, y: 5 + y * 10, z: 2 }, inputs: [] });
    features.push({ id: joined, name: "Join " + n, type: "union", params: {}, inputs: [body, boss] });
    body = joined;
  }
  features.push({ id: "hole", name: "Hole", type: "cylinder", params: { r: "$holeR", h: 20, axis: "z", x: 20, y: 15, z: -5 }, inputs: [] });
  features.push({ id: "cut", name: "Cut", type: "subtract", params: {}, inputs: [body, "hole"] });
  return {
    name: "plate-bosses",
    early: "w", late: "holeR",
    document: { features, sketches: [], references: [],
      parameters: { w: { value: 40 }, d: { value: 30 }, t: { value: 2 }, r: { value: 1.5 }, holeR: { value: 3 } } },
  };
}

// Three stacked blocks joined, then cut twice: short, mixed history.
function stackedCuts() {
  const features = [
    { id: "a", name: "Base", type: "box", params: { w: "$w", h: 10, d: 4 }, inputs: [] },
    { id: "b", name: "Middle", type: "box", params: { w: 16, h: 8, d: 4, z: 4 }, inputs: [] },
    { id: "ab", name: "Join base", type: "union", params: {}, inputs: ["a", "b"] },
    { id: "c", name: "Top", type: "box", params: { w: 12, h: 6, d: 4, z: 8 }, inputs: [] },
    { id: "abc", name: "Join top", type: "union", params: {}, inputs: ["ab", "c"] },
    { id: "t1", name: "Slot tool", type: "box", params: { x: 2, y: 2, w: "$slot", h: 2, d: 20, z: -2 }, inputs: [] },
    { id: "cut1", name: "Slot", type: "subtract", params: {}, inputs: ["abc", "t1"] },
    { id: "t2", name: "Bore tool", type: "cylinder", params: { r: "$bore", h: 20, axis: "z", x: 10, y: 6, z: -2 }, inputs: [] },
    { id: "cut2", name: "Bore", type: "subtract", params: {}, inputs: ["cut1", "t2"] },
  ];
  return {
    name: "stacked-cuts",
    early: "w", late: "bore",
    document: { features, sketches: [], references: [], parameters: { w: { value: 20 }, slot: { value: 6 }, bore: { value: 2 } } },
  };
}

// The editor's own path: sketches, profile extrusions that add bosses, and
// Extrude Cuts, compiled by the worker (canonical documents).
function sketchedPlate(count = 6) {
  const variant = ({ t = 2, lastHoleR = 1 } = {}) => {
    const doc = createPartDocument({ name: "Sketched plate", units: { length: "mm" }, metadata: { authoringSystem: "parametric-v1" } });
    const circle = (id, x, y, r) => ({ id, name: id, plane: "top", offset: 0, points: [{ id: 1, x, y }], entities: [{ id: 2, type: "circle", c: 1, r }], constraints: [] });
    recordSketchInHistory(doc, { id: "plateSketch", name: "Plate", plane: "top", offset: 0,
      points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 10 * count + 4, y: 0 }, { id: 3, x: 10 * count + 4, y: 24 }, { id: 4, x: 0, y: 24 }],
      entities: [{ id: 5, type: "line", a: 1, b: 2 }, { id: 6, type: "line", a: 2, b: 3 }, { id: 7, type: "line", a: 3, b: 4 }, { id: 8, type: "line", a: 4, b: 1 }], constraints: [] });
    createFeatureDefinition(doc, "extrude", { id: "plate", name: "Plate", references: { sketches: ["plateSketch"] }, params: { sketchId: "plateSketch", profileEntityIds: [5, 6, 7, 8], depth: t } });
    let body = "plate";
    for (let i = 0; i < count; i++) {
      recordSketchInHistory(doc, circle("boss" + i + "Sketch", 7 + i * 10, 6, 2));
      createFeatureDefinition(doc, "extrude", { id: "boss" + i, name: "Boss " + i, inputs: [body], references: { sketches: ["boss" + i + "Sketch"], features: [body] }, params: { sketchId: "boss" + i + "Sketch", profileEntityIds: [2], depth: 3, operation: "add" } });
      body = "boss" + i;
    }
    for (let i = 0; i < count; i++) {
      recordSketchInHistory(doc, circle("hole" + i + "Sketch", 7 + i * 10, 18, i === count - 1 ? lastHoleR : 1));
      createFeatureDefinition(doc, "extrudeCut", { id: "hole" + i, name: "Hole " + i, inputs: [body], references: { sketches: ["hole" + i + "Sketch"], features: [body] }, params: { sketchId: "hole" + i + "Sketch", profileEntityIds: [2] } });
      body = "hole" + i;
    }
    return doc;
  };
  return { name: "sketched-plate", canonical: true, head: "hole" + (count - 1), early: "t", late: "lastHoleR", values: { t: 2, lastHoleR: 1 }, variant };
}

const MODELS = { "plate-bosses": plateBosses, "stacked-cuts": stackedCuts, "sketched-plate": sketchedPlate };

// Each model's build request, as the editor's viewport sends it (for the
// kernel ladder, tools/kernel_ladder.mjs).
export function benchModels() {
  return Object.values(MODELS).map(make => {
    const model = make(), document = model.document || model.variant(model.values);
    const head = model.head || document.features[document.features.length - 1].id;
    return { name: model.name, request: { kind: "regenerate", document, head, canonical: !!model.canonical, meshOnly: true } };
  });
}

const withParameter = (document, name, value) => ({
  ...structuredClone(document),
  parameters: { ...structuredClone(document.parameters), [name]: { value } },
});

async function timed(execute, document, canonical = false, headId = null) {
  let visited = 0, restored = 0;
  const progress = event => {
    if (event?.stage === "rebuild" && event.featureId && !String(event.featureId).startsWith("feature:sketch:")) visited += 1;
    if (event?.stage === "cache") restored += 1;
  };
  const before = execute.cacheStats().mesherCalls;
  const start = performance.now();
  // Like the editor's viewport rebuild: ask for the displayed (last) body only.
  const head = headId || document.features[document.features.length - 1].id;
  const result = await execute({ kind: "regenerate", document, ...(head ? { head } : {}), canonical, meshOnly: true }, progress);
  const ms = performance.now() - start;
  if (!result.ok) throw new Error("rebuild failed: " + (result.issues || []).map(issue => issue.message).join("; "));
  const { mesherCalls, displayMeshBytes } = execute.cacheStats();
  return { ms, recomputed: visited - restored, visited, restored, mesherCalls: mesherCalls - before, displayMeshBytes };
}

export async function benchModel(model, { runs = 3, displayMeshBytes } = {}) {
  const base = model.document;
  const value = name => model.variant ? model.values[name] : base.parameters[name].value;
  const make = (name, next) => model.variant ? model.variant({ ...model.values, ...(name ? { [name]: next } : {}) }) : name ? withParameter(base, name, next) : base;
  const earlyValue = value(model.early), lateValue = value(model.late);
  const steps = [
    ["build", make()],
    ["unchanged", make()],
    ["edit late (" + model.late + ")", make(model.late, lateValue * 1.1)],
    ["set back", make()],
    ["edit early (" + model.early + ")", make(model.early, earlyValue * 1.02)],
    ["undo", make()],
    ["redo", make(model.early, earlyValue * 1.02)],
  ];
  const samples = steps.map(() => []);
  for (let run = 0; run < runs; run++) {
    const execute = createCadWorkerExecutor({ bodyStore: memoryStore(), displayMeshBytes });
    for (let i = 0; i < steps.length; i++) samples[i].push(await timed(execute, steps[i][1], !!model.canonical, model.head || null));
  }
  const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return steps.map(([name], i) => ({
    step: name,
    ms: Math.round(median(samples[i].map(sample => sample.ms))),
    recomputed: samples[i][0].recomputed,
    visited: samples[i][0].visited,
    restored: samples[i][0].restored,
    mesherCalls: median(samples[i].map(sample => sample.mesherCalls)),
    displayMeshBytes: Math.max(...samples[i].map(sample => sample.displayMeshBytes)),
  }));
}

function parseArgs(argv) {
  const args = { runs: 3, model: null, json: false, trace: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--runs") args.runs = Math.max(1, Number(argv[++i]) || 3);
    else if (argv[i] === "--model") args.model = argv[++i];
    else if (argv[i] === "--json") args.json = true;
    else if (argv[i] === "--trace") args.trace = true;
    else if (argv[i] === "--display-mesh-bytes") {
      args.displayMeshBytes = Number(argv[++i]);
      if (!Number.isSafeInteger(args.displayMeshBytes) || args.displayMeshBytes < 0) {
        throw new Error("--display-mesh-bytes requires a nonnegative integer");
      }
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const names = args.model ? [args.model] : Object.keys(MODELS);
  const report = {};
  if (args.trace) { resetTrace(); setTraceEnabled(true); }
  for (const name of names) {
    if (!MODELS[name]) throw new Error("unknown model " + name + " (have: " + Object.keys(MODELS).join(", ") + ")");
    const model = MODELS[name]();
    const features = (model.document || model.variant(model.values)).features.length;
    const steps = await benchModel(model, args);
    report[name] = { features, steps, peakDisplayMeshBytes: Math.max(...steps.map(step => step.displayMeshBytes)) };
  }
  if (args.trace) { setTraceEnabled(false); report.trace = summarizeSpans(traceSpans(), 15); }
  if (args.json) { console.log(JSON.stringify(report, null, 2)); return; }
  for (const name of names) {
    console.log("\n" + name + " (" + report[name].features + " features, median of " + args.runs + " runs)");
    console.log("| Step | ms | Recomputed | Restored from cache | Mesher calls | Display mesh bytes |");
    console.log("|---|---:|---:|---:|---:|---:|");
    for (const row of report[name].steps) console.log("| " + [row.step, row.ms, row.recomputed, row.restored, row.mesherCalls, row.displayMeshBytes].join(" | ") + " |");
    console.log("Peak retained display mesh bytes " + report[name].peakDisplayMeshBytes);
  }
  if (report.trace) {
    console.log("\nTop self time");
    for (const row of report.trace.top) console.log(row.cat.padEnd(8) + " " + row.name.padEnd(24) + " self " + row.selfMs + " ms, total " + row.totalMs + " ms, " + row.count + "x");
  }
}

if (import.meta.url === "file://" + process.argv[1].replace(/\\/g, "/") || import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  main().catch(error => { console.error(error); process.exit(1); });
}

// Console and agent switch for the span profiler: `window.__mfTrace`.
//
//   await __mfTrace.start()          // clear and record, on the page and in the CAD worker
//   ... do the work ...
//   await __mfTrace.dump({top: 30})  // {page, worker} summaries; {trace:true} adds Chrome traces
//   await __mfTrace.stop()
//
// The page and the worker keep separate span lists (different threads); a
// dump returns both, and `chromeTrace(dump)` merges them into one file with
// the worker on its own row.
import { traceControl } from "./trace_spans.js";

// The worker client (and with it the kernel's module graph) loads only when a
// trace is asked for: the planner's start-up graph must not grow for a debug switch.
async function both(control) {
  const page = traceControl(control);
  let worker = null;
  try { worker = await (await import("./cad_worker_client.js")).traceInCadWorker(control); }
  catch (error) { worker = { error: String(error?.message || error) }; }
  return { page, worker };
}

export function mergedChromeTrace(dump) {
  const events = [];
  for (const [side, tid] of [["page", 1], ["worker", 2]]) {
    for (const event of dump?.[side]?.trace?.traceEvents || []) events.push({ ...event, tid });
  }
  return { traceEvents: events, displayTimeUnit: "ms" };
}

export function installTraceConsole(win = typeof window !== "undefined" ? window : null) {
  if (!win) return null;
  const api = {
    start: () => both({ op: "start" }),
    stop: () => both({ op: "stop" }),
    status: () => both({ op: "status" }),
    dump: (options = {}) => both({ op: "dump", top: options.top ?? 30, trace: !!options.trace }),
    chromeTrace: mergedChromeTrace,
    // The worker's last failed requests: save the JSON and run
    // `node tools/replay_failure.mjs <file>` to replay them headless.
    failures: async () => (await import("./cad_worker_client.js")).failureDumpsInCadWorker(),
  };
  win.__mfTrace = api;
  return api;
}

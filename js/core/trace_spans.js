// Span profiler for the exact CAD worker (and anything else that wants one).
//
// Off by default. While off, `span(cat, name, fn)` is one boolean test and a
// direct call, so it can wrap hot kernel entry points permanently. While on,
// every span records its category, name, start and duration into a bounded
// list; `summarizeSpans` turns them into self/total time per name (self time
// is a span's time less the spans nested inside it), and `toChromeTrace`
// writes the Chrome trace-event format chrome://tracing and ui.perfetto.dev
// read. Nothing here imports from the rest of js/, so the worker, the page and
// Node tests share one copy without pulling in the kernel.

export const TRACE_CATEGORIES = Object.freeze(["command", "feature", "kernel", "sketch", "import", "io"]);
export const TRACE_SPAN_LIMIT = 200000;

const clock = typeof performance !== "undefined" && typeof performance.now === "function"
  ? () => performance.now()
  : () => Date.now();

let enabled = false;
let spans = [];
let dropped = 0;
let recording = 0;

export function traceEnabled() { return enabled; }

export function setTraceEnabled(on) { enabled = !!on; return enabled; }

export function resetTrace() { spans = []; dropped = 0; recording += 1; }

export function traceSpans() { return spans.slice(); }

function record(session, cat, name, start, end, args) {
  if (session !== recording) return;
  if (spans.length >= TRACE_SPAN_LIMIT) { dropped += 1; return; }
  const item = { cat, name: String(name), ts: start, dur: Math.max(0, end - start) };
  if (args) item.args = args;
  spans.push(item);
}

// Time `fn`. A returned promise is timed until it settles. The result and any
// thrown error pass through unchanged.
export function span(cat, name, fn, args) {
  if (!enabled) return fn();
  const start = clock(), session = recording;
  let result;
  try { result = fn(); }
  catch (error) { record(session, cat, name, start, clock(), args); throw error; }
  if (result && typeof result.then === "function") {
    return result.then(
      value => { record(session, cat, name, start, clock(), args); return value; },
      error => { record(session, cat, name, start, clock(), args); throw error; },
    );
  }
  record(session, cat, name, start, clock(), args);
  return result;
}

// Wrap a function so every call is a span. Used on kernel entry points.
export function traced(cat, name, fn) {
  const wrapped = function (...args) { return span(cat, name, () => fn.apply(this, args)); };
  Object.defineProperty(wrapped, "name", { value: fn.name || name });
  return wrapped;
}

// Open-ended spans for work whose start and end are separate events (such as
// the progress callback a rebuild emits as each feature starts). `end` is
// idempotent, and a span opened while tracing was off records nothing.
export function beginSpan(cat, name, args) {
  return { cat, name, args, start: enabled ? clock() : null, open: true, session: recording };
}

export function endSpan(token) {
  if (!token || !token.open) return 0;
  token.open = false;
  if (token.start === null) return 0;
  const end = clock();
  record(token.session, token.cat, token.name, token.start, end, token.args);
  return end - token.start;
}

// The first feature of a session waits while the CAD kernel loads (seconds).
// That wait is not the feature's cost, so the build clock leaves it out.
let kernelLoad = null;
export function timeKernelLoad(promise, now = clock) {
  const load = kernelLoad = { start: now(), end: Infinity }, done = () => { load.end = now(); };
  promise.then(done, done);
  return promise;
}
function kernelWait(start, end) {
  return kernelLoad ? Math.max(0, Math.min(end, kernelLoad.end) - Math.max(start, kernelLoad.start)) : 0;
}

// Per-feature build times from a rebuild's progress events. Each
// `{stage:"rebuild", featureId}` event closes the previous feature and opens
// the next; `finish()` closes the last one and returns {featureId: ms}. The
// time is measured whether or not tracing is on, so the timeline can always
// show it; spans are recorded only while tracing is on.
export function featureBuildClock(onProgress = () => {}, now = clock) {
  const times = {};
  let current = null, currentId = null, currentStart = 0;
  const close = () => {
    if (currentId === null) return;
    endSpan(current);
    const end = now();
    times[currentId] = (times[currentId] || 0) + Math.max(0, end - currentStart - kernelWait(currentStart, end));
    current = null; currentId = null;
  };
  return {
    onProgress(event) {
      if (event && event.stage === "rebuild" && event.featureId) {
        close();
        currentId = event.featureId; currentStart = now();
        current = beginSpan("feature", event.name || event.featureId, { featureId: event.featureId });
      }
      return onProgress(event);
    },
    finish() {
      close();
      for (const id of Object.keys(times)) times[id] = Math.round(times[id] * 100) / 100;
      return times;
    },
  };
}

// Self and total time per (category, name), most self time first. Spans are
// nested by containment in time: a span inside another's interval is its
// child, so a command that runs a feature that runs a boolean counts each
// millisecond once in self time.
export function summarizeSpans(list = spans, top = 30) {
  const ordered = list.slice().sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const stack = [], self = new Map();
  for (const item of ordered) {
    const end = item.ts + item.dur;
    while (stack.length && stack[stack.length - 1].end <= item.ts) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent && end <= parent.end + 1e-9) parent.child += item.dur;
    const entry = { item, end, child: 0 };
    stack.push(entry);
    self.set(item, entry);
  }
  const rows = new Map(), byCategory = new Map();
  for (const [item, entry] of self) {
    const key = item.cat + "\u0000" + item.name;
    const row = rows.get(key) || { cat: item.cat, name: item.name, count: 0, totalMs: 0, selfMs: 0 };
    const own = Math.max(0, item.dur - entry.child);
    row.count += 1; row.totalMs += item.dur; row.selfMs += own;
    rows.set(key, row);
    byCategory.set(item.cat, (byCategory.get(item.cat) || 0) + own);
  }
  const round = value => Math.round(value * 100) / 100;
  return {
    spans: list.length,
    dropped,
    categories: Object.fromEntries([...byCategory].map(([cat, ms]) => [cat, round(ms)])),
    top: [...rows.values()]
      .sort((a, b) => b.selfMs - a.selfMs)
      .slice(0, Math.max(0, top))
      .map(row => ({ ...row, totalMs: round(row.totalMs), selfMs: round(row.selfMs) })),
  };
}

export function toChromeTrace(list = spans, { pid = 1, tid = 1 } = {}) {
  return {
    traceEvents: list.map(item => ({
      name: item.name, cat: item.cat, ph: "X", pid, tid,
      ts: Math.round(item.ts * 1000), dur: Math.round(item.dur * 1000),
      ...(item.args ? { args: item.args } : {}),
    })),
    displayTimeUnit: "ms",
  };
}

// One entry point for the worker protocol and the console/agent switch:
// {op:"start"} clears and enables, {op:"stop"} disables, {op:"dump", top,
// trace} returns the summary (and the Chrome trace when `trace` is true),
// {op:"status"} reports the state.
export function traceControl({ op = "status", top = 30, trace = false } = {}) {
  if (op === "start") { resetTrace(); setTraceEnabled(true); }
  else if (op === "stop") setTraceEnabled(false);
  else if (op === "reset") resetTrace();
  const state = { enabled, spans: spans.length, dropped };
  if (op !== "dump") return state;
  return { ...state, summary: summarizeSpans(spans, top), ...(trace ? { trace: toChromeTrace(spans) } : {}) };
}

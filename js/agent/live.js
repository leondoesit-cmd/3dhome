/* What an agent can wait for: the user's answer to a preview, a change of the
   project or the selection, a quiet moment, the end of a background task.
   The app connects its own readers once (js/agent_runtime.js), so this module
   has no imports and runs in Node. */
const DONE = new Set(["completed", "failed", "cancelled"]);
const KEEP = 40; // answered proposals and ended tasks remembered

export function createLive(o = {}) {
  const now = o.now || (() => Date.now()), pollMs = o.pollMs || 200;
  let host = { documentVersion: () => null, selection: () => null, show: () => {} };
  let ids = new WeakMap();
  const proposals = new Map(), tasks = new Map(), listeners = new Set(), stops = new Set();
  let count = 0;
  const wake = () => [...listeners].forEach((fn) => fn());
  const trim = (map, ended) => { for (const [id, v] of map) { if (map.size <= KEEP) break; if (ended(v)) map.delete(id); } };
  const newId = (kind) => kind + "-" + (++count) + "-" + Math.random().toString(36).slice(2, 8);

  function register(proposal) {
    if (ids.has(proposal)) return ids.get(proposal);
    const id = newId("proposal");
    ids.set(proposal, id);
    (proposal.choices || []).forEach((choice) => ids.set(choice, id)); // the user applies one of them
    proposals.set(id, { proposalId: id, commandId: proposal.commandId || null, outcome: "pending", at: now() });
    trim(proposals, (p) => p.outcome !== "pending");
    return id;
  }
  function settle(id, outcome, extra) {
    const entry = proposals.get(id);
    if (!entry || entry.outcome !== "pending") return;
    Object.assign(entry, { outcome, at: now() }, extra);
    wake();
  }
  /* the card replaced whatever was waiting for an answer before it */
  function shown(proposal) {
    const id = register(proposal);
    for (const other of proposals.keys()) if (other !== id) settle(other, "replaced");
    return id;
  }
  function show(proposal) {
    proposal.proposalId = shown(proposal);
    host.show(proposal);
    return proposal.proposalId;
  }
  function decided(proposal, outcome, result) {
    if (proposal && ids.has(proposal)) settle(ids.get(proposal), outcome, result && result.ok === false ? { reason: result.reason || "FAILED" } : null);
  }

  const taskView = (t, full) => ({ taskId: t.taskId, status: t.status, statusMessage: t.statusMessage, createdAt: t.createdAt, lastUpdatedAt: t.lastUpdatedAt,
    ...(full && t.status === "completed" ? { result: t.result } : {}), ...(t.error ? { error: t.error } : {}) });
  /* run(signal, say) works on its own; its end wakes everyone who waits */
  function startTask(run, about) {
    const stop = new AbortController(), stamp = () => new Date(now()).toISOString();
    const task = { taskId: newId("task"), status: "working", statusMessage: about || "Working", createdAt: stamp(), lastUpdatedAt: stamp(), stop };
    const end = (status, extra) => { if (DONE.has(task.status)) return; Object.assign(task, { status, lastUpdatedAt: stamp() }, extra); wake(); };
    task.cancel = () => { end("cancelled", { statusMessage: "Cancelled" }); stop.abort(); };
    tasks.set(task.taskId, task);
    trim(tasks, (t) => DONE.has(t.status));
    Promise.resolve().then(() => run(stop.signal, (text) => { if (!DONE.has(task.status)) Object.assign(task, { statusMessage: text, lastUpdatedAt: stamp() }); }))
      .then((result) => end("completed", { result, statusMessage: "Done" }), (error) => end("failed", { error: { message: String(error?.message || error) }, statusMessage: "Failed" }));
    return taskView(task);
  }
  function manage(args = {}) {
    if (args.op === "list") return { ok: true, tasks: [...tasks.values()].map((t) => taskView(t)) };
    const task = tasks.get(String(args.taskId || ""));
    if (!task) return { ok: false, reason: "UNKNOWN_TASK" };
    if (args.op === "cancel" && !DONE.has(task.status)) task.cancel();
    return { ok: true, task: taskView(task, true) };
  }

  /* null while the thing has not happened yet */
  function probe(args) {
    const started = now(), selected = JSON.stringify(host.selection());
    const since = args.since === undefined ? host.documentVersion() : args.since;
    if (args.event === "proposal") {
      const id = args.proposalId || [...proposals.keys()].pop();
      if (!proposals.has(id)) return { error: "UNKNOWN_PROPOSAL" };
      return { check: () => { const p = proposals.get(id); return !p ? { outcome: "forgotten", proposalId: id } : p.outcome === "pending" ? null : { ...p, documentVersion: host.documentVersion() }; }, more: { proposalId: id } };
    }
    if (args.event === "task") {
      const task = tasks.get(String(args.taskId || ""));
      return task ? { check: () => (DONE.has(task.status) ? { task: taskView(task, true) } : null), more: { taskId: task.taskId }, late: () => ({ task: taskView(task) }) } : { error: "UNKNOWN_TASK" };
    }
    if (args.event === "document") return { check: () => { const v = host.documentVersion(); return String(v) === String(since) ? null : { documentVersion: v }; }, more: { since } };
    if (args.event === "selection") return { check: () => { const s = host.selection(); return JSON.stringify(s) === selected ? null : { selection: s }; }, more: {} };
    if (args.event === "idle") {
      const quiet = Math.max(200, Math.min(60000, Number(args.quietMs) || 1500));
      let version = host.documentVersion(), at = started;
      return { check: () => { const v = host.documentVersion(); if (v !== version) { version = v; at = now(); } return now() - at >= quiet ? { documentVersion: v, quietMs: now() - at } : null; }, more: {} };
    }
    return { error: "UNKNOWN_EVENT" };
  }
  function waitFor(args = {}, signal) {
    const p = probe(args), limit = Math.max(0, Math.min(600000, args.timeoutMs === undefined ? 20000 : Number(args.timeoutMs) || 0)), started = now();
    if (p.error) return Promise.resolve({ ok: false, reason: p.error });
    return new Promise((resolve) => {
      let timer = null;
      const finish = (value) => { clearInterval(timer); listeners.delete(look); stops.delete(stopped); signal?.removeEventListener("abort", stopped); resolve({ ok: true, event: args.event, waitedMs: now() - started, ...value }); };
      const stopped = () => finish({ cancelled: true, ...p.more });
      const look = () => {
        const hit = p.check();
        if (hit) finish(hit);
        else if (now() - started >= limit) finish({ timedOut: true, ...p.more, ...(p.late?.() || {}) });
      };
      if (signal?.aborted) return stopped();
      listeners.add(look);
      stops.add(stopped);
      signal?.addEventListener("abort", stopped, { once: true });
      timer = setInterval(look, pollMs);
      look();
    });
  }
  function reset() {
    for (const stop of stops) stop();
    for (const task of tasks.values()) if (!DONE.has(task.status)) task.cancel();
    tasks.clear();
    proposals.clear();
    ids = new WeakMap();
  }
  return { connect: (h) => { host = { ...host, ...h }; }, register, shown, show, decided, startTask, manage, waitFor, reset };
}

export const live = createLive();

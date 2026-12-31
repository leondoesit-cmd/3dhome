/* The relay's side of the agent bridge: an outside agent's calls (from the
   stdio MCP server through /api/agent-bridge/call, or over HTTP through
   /api/agent-mcp) queue here until the open ModelForge page takes them. */
import { randomUUID } from "node:crypto";
import { AGENT_TOOL_NAMES } from "../js/agent/tool_defs.js";
import { createMcpServer } from "./agent_mcp_core.mjs";
import { httpMcp } from "./agent_mcp_http.mjs";

const NAMES = new Set(AGENT_TOOL_NAMES);
const CALL_MS = 30000, WAIT_MS = 25000, PER_MINUTE = 600;

export function createAgentBridge({ token, browserToken = token, allowed = () => true, projectInstructions,
  sameSecret, json, readJsonBody, originAllowed, callMs = CALL_MS }) {
  const queue = [], pending = new Map(), waiters = [];
  let closed = false;
  /* Background programs live in one page, so one page answers until it goes
     quiet; a page the user looks at may take over after a minute without calls. */
  let owner = null, windowStart = 0, inWindow = 0;

  const bearer = (req) => /^Bearer (.+)$/i.exec(String(req.headers.authorization || ""))?.[1];
  const authorized = (req, secret = token) => !closed && !!secret && (sameSecret(req.headers["x-modelforge-bridge-token"], secret) || sameSecret(bearer(req), secret));
  /* the caller holds the secret: its limit only stops a runaway loop */
  function withinRate() {
    const now = Date.now();
    if (now - windowStart >= 60000) { windowStart = now; inWindow = 0; }
    return ++inWindow <= PER_MINUTE;
  }
  function owns(client, visible) {
    const now = Date.now();
    if (!owner || owner.id === client || now - owner.seen > 5000 && !waiters.some((w) => w.client === owner.id) || (visible && !owner.visible && now - owner.called > 60000 && !pending.size))
      owner = { id: client, seen: now, called: owner?.id === client ? owner.called : 0, visible };
    if (owner.id !== client) return false;
    owner.seen = now; owner.visible = visible;
    return true;
  }
  function deliver() {
    while (queue.length) {
      const i = waiters.findIndex((w) => owns(w.client, w.visible));
      if (i < 0) return;
      const [waiter] = waiters.splice(i, 1);
      owner.called = Date.now();
      waiter.give(queue.shift());
    }
  }
  /** One tool call in the page. Rejects with .status for the HTTP answer. */
  function invoke(name, args, { id = randomUUID(), signal, timeoutMs = callMs } = {}) {
    const refuse = (status, message) => Promise.reject(Object.assign(new Error(message), { status }));
    if (closed) return refuse(410, "Session ended");
    if (!allowed(name)) return refuse(403, "Tool unavailable for this session");
    if (!withinRate()) return refuse(429, "bridge rate limit");
    if (pending.size >= 50) return refuse(503, "bridge busy");
    if (!id || !NAMES.has(name)) return refuse(400, "invalid bridge call");
    if (pending.has(id)) return refuse(409, "duplicate bridge call");
    if (signal?.aborted) return refuse(499, "cancelled");
    return new Promise((resolve, reject) => {
      const end = () => { clearTimeout(timer); pending.delete(id); signal?.removeEventListener("abort", gone); };
      const drop = (status, message) => {
        end();
        const i = queue.findIndex((entry) => entry.id === id);
        if (i >= 0) queue.splice(i, 1);
        else { queue.push({ id, cancel: true }); deliver(); } // the page is working on it
        reject(Object.assign(new Error(message), { status }));
      };
      const gone = () => drop(499, "cancelled");
      const timer = setTimeout(() => drop(504, "No active ModelForge browser answered the bridge call"), timeoutMs);
      signal?.addEventListener("abort", gone, { once: true });
      pending.set(id, { resolve: (v) => { end(); resolve(v); }, reject: (e) => { end(); reject(e); } });
      queue.push({ id, name, args: args && typeof args === "object" && !Array.isArray(args) ? args : {} });
      deliver();
    });
  }
  const whenClosed = (res) => { const stop = new AbortController(); res.once("close", () => { if (!res.writableEnded) stop.abort(); }); return stop.signal; };

  async function call(req, res) {
    if (req.method !== "POST") return json(res, 405, { error: "POST only" });
    if (!authorized(req)) return json(res, 401, { error: "bridge authorization" });
    let payload;
    try { payload = await readJsonBody(req, 256 * 1024); }
    catch (error) { return json(res, 400, { error: String(error.message || error) }); }
    try {
      return json(res, 200, { result: await invoke(String(payload.name || ""), payload.args, { id: String(payload.id || "").slice(0, 100), signal: whenClosed(res) }) });
    } catch (error) {
      if (!res.destroyed) json(res, error.status || 502, { error: error.message });
    }
  }
  function poll(req, res) {
    if (req.method !== "GET") return json(res, 405, { error: "GET only" });
    if (!originAllowed(req)) return json(res, 403, { error: "origin" });
    if (!authorized(req, browserToken)) return json(res, 401, { error: "bridge authorization" });
    const query = new URL(req.url, "http://localhost").searchParams;
    const wait = Math.max(0, Math.min(WAIT_MS, Number(query.get("wait")) || 0));
    const waiter = { client: String(query.get("client") || "").slice(0, 100), visible: query.get("visible") === "1" };
    const leave = () => { clearTimeout(waiter.timer); const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); };
    const nothing = () => { leave(); if (!res.writableEnded) { res.writeHead(204, { "Cache-Control": "no-store" }); res.end(); } };
    waiter.give = (request) => { leave(); json(res, 200, request); };
    waiter.close = nothing;
    waiters.push(waiter);
    res.once("close", leave);
    owns(waiter.client, waiter.visible);
    deliver();
    if (!waiters.includes(waiter)) return;
    if (wait) waiter.timer = setTimeout(nothing, wait); else nothing();
  }
  async function reply(req, res) {
    if (req.method !== "POST") return json(res, 405, { error: "POST only" });
    if (!originAllowed(req)) return json(res, 403, { error: "origin" });
    if (!authorized(req, browserToken)) return json(res, 401, { error: "bridge authorization" });
    let payload;
    try { payload = await readJsonBody(req, 4 * 1024 * 1024); }
    catch (error) { return json(res, 400, { error: String(error.message || error) }); }
    const waiting = pending.get(String(payload.id || ""));
    if (!waiting) return json(res, 404, { error: "bridge call not found" });
    if (payload.error) waiting.reject(Object.assign(new Error(String(payload.error)), { status: 502 }));
    else waiting.resolve(payload.result);
    return json(res, 200, { ok: true });
  }
  function close() {
    closed = true;
    queue.length = 0;
    for (const waiter of [...waiters]) waiter.close();
    for (const entry of pending.values()) entry.reject(Object.assign(new Error("Session ended"), { status: 410 }));
  }
  const server = createMcpServer({ allowed, projectInstructions, call: (name, args, signal) => invoke(name, args, { signal }) });
  const mcp = httpMcp({ server, authorized, originAllowed, readJsonBody, json });
  return { call, poll, reply, mcp, invoke, close };
}

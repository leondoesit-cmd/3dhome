/* The MCP server itself, without a transport: server/agent_mcp.mjs runs it on
   stdio, server/agent_mcp_http.mjs over HTTP. It serves both kinds of client:
   2026-07-28 (no session; every request names its version in _meta; tasks and
   subscriptions) and the earlier versions that start with initialize.
   call(name, args, signal) runs one tool in the open page. */
import { AGENT_TOOLS, NOT_IN_PROGRAMS } from "../js/agent/tool_defs.js";
import { commandMap, decisionExamples, decisionSchema } from "../js/agent/command_map.js";

export const MODERN = "2026-07-28";
export const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META = "io.modelcontextprotocol/", TASKS = META + "tasks";
const INFO = { name: "modelforge-live", version: "2.0.0" };
const INSTRUCTIONS = "Connects to an open ModelForge page. Tools read or preview; the user confirms every change in the app. " +
  "Start with get_plan_snapshot. choose_command finds the command for a request. run_program does many reads or previews in one call. " +
  "After a preview, pass its proposalId to wait_for with event 'proposal' to track that exact card. Lengths are in cm.";
const SLICE_MS = 20000; // one wait inside the page; longer waits are repeated, with progress in between
const FIRST_WAIT_MS = 2500; // a program that ends by then is answered directly

export class McpError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }

const TOOLS = AGENT_TOOLS.map(({ function: f, readOnly }) => ({ name: f.name, description: f.description, inputSchema: f.parameters,
  annotations: { readOnlyHint: readOnly && f.name !== "manage_tasks", destructiveHint: false, idempotentHint: !["run_program", "manage_tasks"].includes(f.name), openWorldHint: false } }));
// Compact stdio clients fetch schemas on demand. This is adapter metadata,
// never forwarded to the browser or made callable by an interpreted program.
const PROGRAM_TOOLS = TOOLS.filter((tool) => !NOT_IN_PROGRAMS.has(tool.name));
const DESCRIBE = {
  name: "describe_tools",
  description: "List names available inside run_program, or pass names to get their descriptions and input schemas. Works offline.",
  inputSchema: { type: "object", properties: { names: { type: "array", items: { type: "string" }, maxItems: 8 } }, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const COMPACT_TOOLS = [DESCRIBE, ...TOOLS.filter((tool) => ["get_plan_snapshot", "run_program", "wait_for", "manage_tasks"].includes(tool.name))];
const COMPACT_INSTRUCTIONS = "Use describe_tools to discover tools, then call them inside run_program with await tools.name({...}). " +
  "For example, return await tools.choose_command({request:args.request}). " +
  "describe_tools, run_program and manage_tasks are top-level only. " + INSTRUCTIONS;

function describeTools({ names = [] }) {
  if (!Array.isArray(names) || names.length > 8 || names.some((name) => typeof name !== "string"))
    return { ok: false, reason: "Pass up to eight tool names." };
  const available = PROGRAM_TOOLS.map((tool) => tool.name);
  if (!names.length) return { names: available };
  const unknown = names.filter((name) => !available.includes(name));
  if (unknown.length) return { ok: false, unknown, names: available };
  return { tools: PROGRAM_TOOLS.filter((tool) => names.includes(tool.name)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
}

const RESOURCES = [
  { uri: "modelforge://project/summary", name: "project-summary", title: "Open project", description: "Compact live state of the open project.", mimeType: "application/json", read: (call) => call("get_project_summary", {}) },
  { uri: "modelforge://commands/map", name: "command-map", title: "Command decision map", description: "Every app command: when to choose it, needs, effect, risk, who runs it, what to do on failure.", mimeType: "application/json", read: () => commandMap() },
  { uri: "modelforge://commands/decision-schema", name: "decision-schema", title: "Decision schema", description: "JSON Schema of the answer of a command-choosing model.", mimeType: "application/schema+json", read: () => decisionSchema() },
  { uri: "modelforge://commands/examples", name: "decision-examples", title: "Labelled requests", description: "English and Hebrew requests with the right command, for training or testing a chooser.", mimeType: "application/json", read: () => decisionExamples() },
];
const TEMPLATES = [{ uriTemplate: "modelforge://objects/{kind}", name: "objects", title: "Objects of one kind", description: "walls, openings, items, nodes, markers, …", mimeType: "application/json" }];

const PROMPTS = [
  { name: "furnish_room", title: "Furnish a room", description: "Read the room, choose pieces that fit, propose them as one change.", arguments: [{ name: "room", description: "Which room", required: true }, { name: "style", description: "Style or wishes" }],
    text: (a) => `Furnish the ${a.room}${a.style ? " (" + a.style + ")" : ""} in ModelForge. Read get_project_summary and the room's walls, openings and items with query_objects. Take pieces and sizes from search_catalog. Keep 80 cm walkways and the door swings clear. Prepare all pieces in one run_program with preview_model_command (item.place), so the user gets one proposal, then wait_for its answer.` },
  { name: "review_layout", title: "Review the layout", description: "Find tight walkways, blocked doors and poor placement.", arguments: [],
    text: () => "Review the open plan. With run_program, read all walls, openings and items once and measure the gaps between them. List the problems with object ids and centimetres, the worst first, and propose a fix for the first with preview_item_snap or item.move. Change nothing without the user's answer." },
  { name: "do_request", title: "Do what the user asks", description: "Choose the right command for a sentence.", arguments: [{ name: "request", description: "The user's words", required: true }],
    text: (a) => `The user says: ${JSON.stringify(a.request)}. Call choose_command with it. act: look up the missing values and preview it. guide: tell the user where the command is. ask or blocked: put the question to the user. Then wait_for the answer to a preview and report it.` },
];

const structured = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : { value }); // must be an object
const toolResult = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: structured(value), isError: value?.ok === false });
const toolError = (error) => ({ content: [{ type: "text", text: String(error?.message || error) }], isError: true });

export function createMcpServer({ call, compact = false, allowed = () => true, projectInstructions }) {
  const modernOf = (message) => message.params?._meta?.[META + "protocolVersion"];
  const tools = (compact ? COMPACT_TOOLS : TOOLS).filter((tool) => allowed(tool.name));
  const instructions = projectInstructions || (compact ? COMPACT_INSTRUCTIONS : INSTRUCTIONS);

  /* ctx = { notify(method, params), signal, legacy } */
  async function dispatch(message, ctx) {
    const { method } = message, params = message.params || {}, version = modernOf(message);
    if (version !== undefined && version !== MODERN && !LEGACY.includes(version)) throw new McpError(-32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: version });
    const modern = version === MODERN;
    const done = (value, cache) => (modern ? { resultType: "complete", ...value, ...(cache && !projectInstructions ? { ttlMs: cache, cacheScope: "private" } : {}) } : value);
    const capabilities = { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } };
    switch (method) {
      case "server/discover":
        return { resultType: "complete", supportedVersions: [MODERN, ...LEGACY], capabilities: { ...capabilities, resources: { subscribe: true, listChanged: false }, extensions: { [TASKS]: {} } }, instructions,
          ...(projectInstructions ? { ttlMs: 0, cacheScope: "private" } : { ttlMs: 3600000, cacheScope: "public" }), _meta: { [META + "serverInfo"]: INFO } };
      case "initialize":
        return { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities, serverInfo: INFO, instructions };
      case "ping": return done({});
      case "tools/list": return done({ tools }, 3600000);
      case "tools/call": return callTool(params, ctx, done, modern && !!params._meta?.[META + "clientCapabilities"]?.extensions?.[TASKS]);
      case "resources/list": return done({ resources: RESOURCES.map(({ read, ...r }) => r) }, 3600000);
      case "resources/templates/list": return done({ resourceTemplates: TEMPLATES }, 3600000);
      case "resources/read": return done({ contents: [await readResource(String(params.uri || ""), ctx.signal)] }, modern ? 1000 : 0);
      case "prompts/list": return done({ prompts: projectInstructions ? [] : PROMPTS.map(({ text, ...p }) => p) }, 3600000);
      case "prompts/get": {
        const prompt = PROMPTS.find((p) => p.name === params.name), given = params.arguments || {};
        if (!prompt || projectInstructions) throw new McpError(-32602, "Unknown prompt");
        const missing = prompt.arguments.find((a) => a.required && !given[a.name]);
        if (missing) throw new McpError(-32602, "Missing argument: " + missing.name);
        return done({ description: prompt.description, messages: [{ role: "user", content: { type: "text", text: prompt.text(given) } }] });
      }
      case "tasks/get": return done(taskFields((await appTask("get", params, ctx.signal)).task, true));
      case "tasks/cancel": await appTask("cancel", params, ctx.signal); return done({});
      case "tasks/update": await appTask("get", params, ctx.signal); return done({}); // our tasks never ask the client for input
      case "subscriptions/listen": return listen(message, ctx, done);
      default: throw new McpError(-32601, "Method not found");
    }
  }

  async function readResource(uri, signal) {
    const known = RESOURCES.find((r) => r.uri === uri), kind = /^modelforge:\/\/objects\/([A-Za-z]+)$/.exec(uri)?.[1];
    if (!known && !kind) throw new McpError(-32602, "Resource not found", { uri });
    const value = known ? await known.read((name, args) => call(name, args, signal)) : await call("query_objects", { kind, limit: 500 }, signal);
    if (kind && value?.ok === false) throw new McpError(-32602, "Resource not found", { uri });
    return { uri, mimeType: known?.mimeType || "application/json", text: JSON.stringify(value) };
  }

  async function callTool(params, ctx, done, tasks) {
    const name = String(params.name || ""), args = params.arguments || {}, token = params._meta?.progressToken;
    if (!tools.some((tool) => tool.name === name)) throw new McpError(-32602, compact ? "Use describe_tools and run_program for other tools" : "Unknown tool");
    if (name === DESCRIBE.name) return done(toolResult(describeTools(args)));
    let step = 0;
    const progress = (text) => { if (token !== undefined) ctx.notify("notifications/progress", { progressToken: token, progress: ++step, message: text }); };
    try {
      if (name === "wait_for") return done(toolResult(await longWait(args, ctx.signal, progress)));
      if (name !== "run_program") return done(toolResult(await call(name, args, ctx.signal)));
      /* a program always runs as a task in the page, so no request has to stay
         open for it: a short one is answered here, a long one is a task for
         clients that know tasks and a wait with progress for the others */
      const begun = await call("run_program", { ...args, background: true }, ctx.signal);
      if (!begun?.task) return done(toolResult(begun));
      if (args.background === true && !tasks) return done(toolResult(begun));
      const { taskId } = begun.task, cancel = () => { call("manage_tasks", { op: "cancel", taskId }).catch(() => {}); };
      ctx.signal?.addEventListener("abort", cancel, { once: true });
      try {
        const first = await call("wait_for", { event: "task", taskId, timeoutMs: args.background ? 0 : FIRST_WAIT_MS }, ctx.signal);
        if (first.timedOut && tasks) return { resultType: "task", ...taskFields(first.task) };
        const last = first.timedOut ? await longWait({ event: "task", taskId, timeoutMs: 610000 }, ctx.signal, progress) : first;
        return done(programResult(last.task));
      } finally { ctx.signal?.removeEventListener("abort", cancel); }
    } catch (error) {
      if (error instanceof McpError || ctx.signal?.aborted) throw error;
      return done(toolError(error));
    }
  }
  const programResult = (task) => (task?.status === "completed" ? toolResult(task.result) : toolError(task?.error?.message || "The program was " + (task?.status || "lost")));

  async function longWait(args, signal, progress) {
    const total = Math.max(0, Math.min(610000, args.timeoutMs === undefined ? SLICE_MS : Number(args.timeoutMs) || 0)), started = Date.now();
    let ask = { ...args };
    for (;;) {
      const left = total - (Date.now() - started);
      const got = await call("wait_for", { ...ask, timeoutMs: Math.max(0, Math.min(SLICE_MS, left)) }, signal);
      if (!got?.timedOut || Date.now() - started >= total - 50) return got && typeof got === "object" && "waitedMs" in got ? { ...got, waitedMs: Date.now() - started } : got;
      if (got.since !== undefined) ask.since = got.since;
      if (got.proposalId) ask.proposalId = got.proposalId;
      progress(got.task?.statusMessage || "Still waiting");
    }
  }

  async function appTask(op, params, signal) {
    const got = await call("manage_tasks", { op, taskId: String(params.taskId || "") }, signal);
    if (!got?.ok) throw new McpError(-32602, "Unknown task");
    return got;
  }
  function taskFields(task, full) {
    const { result, error, ...rest } = task;
    return { ...rest, ttlMs: null, pollIntervalMs: 1000,
      ...(full && task.status === "completed" ? { result: toolResult(result) } : {}), ...(full && task.status === "failed" ? { error: { code: -32603, message: error?.message || "Failed" } } : {}) };
  }

  /* One long request: acknowledged first, then a notification per change until
     the client cancels it. */
  async function listen(message, ctx, done) {
    const wanted = message.params?.notifications || {}, subscription = { [META + "subscriptionId"]: message.id };
    const uris = (wanted.resourceSubscriptions || []).filter((uri) => uri === RESOURCES[0].uri || /^modelforge:\/\/objects\/[A-Za-z]+$/.test(uri));
    const taskIds = (wanted.taskIds || []).map(String).slice(0, 20);
    ctx.notify("notifications/subscriptions/acknowledged", { notifications: { ...(uris.length ? { resourceSubscriptions: uris } : {}), ...(taskIds.length ? { taskIds } : {}) }, _meta: subscription });
    const watchTask = async (taskId) => {
      const got = await longWait({ event: "task", taskId, timeoutMs: 610000 }, ctx.signal, () => {});
      if (got?.task) ctx.notify("notifications/tasks", { ...taskFields(got.task, true), _meta: subscription });
    };
    const watchProject = async () => {
      let since;
      while (!ctx.signal?.aborted) {
        const got = await call("wait_for", { event: "document", timeoutMs: SLICE_MS, ...(since === undefined ? {} : { since }) }, ctx.signal);
        if (got?.timedOut) { since = got.since; continue; }
        if (!got?.ok) return;
        since = got.documentVersion;
        uris.forEach((uri) => ctx.notify("notifications/resources/updated", { uri, _meta: subscription }));
      }
    };
    await Promise.all([...taskIds.map(watchTask), ...(uris.length ? [watchProject()] : [])]);
    return done({});
  }

  /** The JSON-RPC answer of one request. */
  async function handle(message, ctx = {}) {
    try { return { jsonrpc: "2.0", id: message.id, result: await dispatch(message, { notify: () => {}, ...ctx }) }; }
    catch (error) {
      const known = error instanceof McpError;
      return { jsonrpc: "2.0", id: message.id, error: { code: known ? error.code : -32603, message: String(error?.message || error), ...(known && error.data !== undefined ? { data: error.data } : {}) } };
    }
  }
  return { handle, versionOf: modernOf };
}

// Headless ModelForge world for agent evals: the real planner state S, the real
// MCP tool handlers (executeAgentTool) and the real command executor. A preview
// the agent makes is auto-confirmed (as if the user pressed Apply), so the plan
// changes and later reads see it. Run with: node --import ./bench/agent_eval/register.mjs
const ROOT = new URL("../../", import.meta.url).href;
const { S } = await import(ROOT + "js/state.js");
const { apartmentGenerateCommand } = await import(ROOT + "js/generator.js");
const { executeCommand } = await import(ROOT + "js/commands/executor.js");
const runtime = await import(ROOT + "js/agent_runtime.js");
const { executePlannerProposal } = await import(ROOT + "js/interaction.js");

export { S };

export function resetEmpty() {
  S.nodes = []; S.walls = []; S.openings = []; S.items = [];
  S.roomMeta = {};
  if (Array.isArray(S.markers)) S.markers = [];
}

export function loadGenerated(seed) {
  const r = executeCommand(apartmentGenerateCommand,
    { size: "random", replace: true, replaceInfrastructure: true, infrastructure: false, seed },
    { domain: "planner", state: S }, { history: false });
  if (!r.ok) throw new Error("generator failed for seed " + seed + ": " + r.reason);
}

export function setup(task) {
  if (task.setup.kind === "empty") resetEmpty();
  else if (task.setup.kind === "generated") loadGenerated(task.setup.seed);
  else throw new Error("unknown setup " + task.setup.kind);
}

export function snapshot() {
  return JSON.parse(JSON.stringify({ walls: S.walls, openings: S.openings, items: S.items, nodes: S.nodes }));
}

// One MCP tool call. Returns the JSON the agent sees, and logs commands.
export function callTool(name, args, log) {
  let result;
  try { result = runtime.executeAgentTool(name, args || {}); }
  catch (error) { result = { ok: false, reason: "TOOL_THREW", message: String(error && error.message || error) }; }
  if (result == null) result = { ok: false, reason: "UNKNOWN_TOOL" };
  if ((name === "preview_model_command" || name === "preview_item_snap") && result && result.ok) {
    let applied;
    try { applied = executePlannerProposal(result); }
    catch (error) { applied = { ok: false, reason: "APPLY_THREW", message: String(error && error.message || error) }; }
    log.push({ name, args, preview: true, applied: !!(applied && applied.ok), reason: applied && !applied.ok ? applied.reason : undefined });
    result = Object.assign({}, result, { applied: !!(applied && applied.ok), applyReason: applied && !applied.ok ? applied.reason : undefined, note: applied && applied.ok ? "The user confirmed this change; it is now in the plan." : undefined });
  } else if (name === "preview_model_command" || name === "preview_item_snap") {
    log.push({ name, args, preview: true, applied: false, reason: result && result.reason });
  } else {
    log.push({ name, args });
  }
  return result;
}

// Apply a gold command directly (task generation): returns ok/reason.
export function applyGold(commandId, params) {
  const log = [];
  const r = callTool("preview_model_command", { commandId, params }, log);
  return { ok: !!r.applied, reason: r.applied ? undefined : (r.applyReason || r.reason) };
}

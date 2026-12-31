#!/usr/bin/env node
// Single-shot client for agents working from a shell. Program files are sent
// as text to the same interpreter as MCP, never imported into Node.
import { readFile } from "node:fs/promises";
import { AGENT_TOOLS } from "../js/agent/tool_defs.js";
import { parseProgram } from "../js/agent/script_run.js";

const help = `node tools/agent.mjs <command>
  list [filter]              List tool names offline
  describe <name>            Show one input schema offline
  check <file|->             Check program syntax offline
  doctor                     Test the relay and active page (5 s)
  call <name> [JSON]         Call a ModelForge tool
  run <file|-> [JSON]        Run a program with optional args

Use - for stdin, @file for JSON from disk. Live calls use HOME3D_AGENT_BRIDGE_TOKEN
and HOME3D_MCP_BRIDGE_URL (default http://127.0.0.1:8765). Confirm edits in the app.
Examples in docs/agent_setup.md.`;
const definitions = new Map(AGENT_TOOLS.map(({ function: f }) => [f.name, f]));

async function input(path) {
  if (path !== "-") return (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
  if (process.stdin.isTTY) throw new Error("Pipe input to stdin or supply a file.");
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text.replace(/^\uFEFF/, "");
}
async function parameters(raw) {
  if (raw === undefined) return {};
  const text = raw === "-" ? await input("-") : raw.startsWith("@") ? await input(raw.slice(1)) : raw;
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error("Invalid JSON. Use @file or pipe JSON to - to avoid shell quoting."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
  return value;
}

async function call(name, args, doctor = false) {
  const token = process.env.HOME3D_AGENT_BRIDGE_TOKEN;
  if (!token) throw new Error("Set HOME3D_AGENT_BRIDGE_TOKEN for live calls. See docs/agent_setup.md.");
  const base = (process.env.HOME3D_MCP_BRIDGE_URL || "http://127.0.0.1:8765").replace(/\/+$/, "");
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  try {
    const response = await fetch(base + "/api/agent-mcp", {
      method: "POST", redirect: "error",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(doctor ? 5000 : 660000)]),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + token },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    if (response.status === 401) throw new Error("Bridge authorization failed. Check the relay and client tokens.");
    if (!response.ok) throw new Error("ModelForge MCP returned HTTP " + response.status);
    const { result, error } = await response.json();
    if (error || !result) throw new Error(error?.message || "Invalid MCP reply.");
    if (result.isError && !result.structuredContent) throw new Error(result.content?.[0]?.text || "Tool failed.");
    if (result.isError) process.exitCode = 1;
    // The text preserves the original JSON type for tools returning arrays.
    return JSON.parse(result.content[0].text);
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Interrupted.");
    if (error.name === "TimeoutError") throw new Error("No answer in time. Check the open page and Settings → AI agent → External MCP bridge.");
    if (error instanceof TypeError) throw new Error("Cannot reach ModelForge. Check npm start and HOME3D_MCP_BRIDGE_URL.");
    throw error;
  } finally {
    process.removeListener("SIGINT", interrupt);
  }
}

async function main([command, target, raw, ...extra]) {
  if (!command || command === "--help" || command === "help") return help;
  if (extra.length || (raw !== undefined && !["call", "run"].includes(command))) throw new Error("Unexpected arguments. See --help.");
  if (command === "list") return [...definitions.keys()].filter((name) => name.includes(target || ""));
  if (command === "doctor" && target === undefined) return call("get_plan_snapshot", {}, true);
  if (command === "describe" || command === "call") {
    const tool = definitions.get(target);
    if (!tool) throw new Error("Unknown tool. Use list to see available names.");
    if (command === "describe") return tool;
    return call(target, await parameters(raw));
  }
  if ((command === "check" || command === "run") && target) {
    const code = await input(target);
    parseProgram(code);
    if (command === "check") return { ok: true, syntax: "valid", characters: code.length };
    return call("run_program", { code, args: await parameters(raw) });
  }
  throw new Error("Invalid command or missing argument. See --help.");
}

try {
  const value = await main(process.argv.slice(2));
  console.log(typeof value === "string" ? value : JSON.stringify(value));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error.message, ...(error.line ? { line: error.line } : {}) }));
  process.exitCode = 1;
}

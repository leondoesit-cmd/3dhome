import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test("stdio MCP adapter advertises live read and preview tools without execute", async (t) => {
  const child = spawn(process.execPath, ["server/agent_mcp.mjs"], { cwd: new URL("..", import.meta.url), stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill("SIGTERM"));
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const replies = [];
  lines.on("line", (line) => replies.push(JSON.parse(line)));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
  for (let i = 0; i < 50 && replies.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(replies.length, 2);
  const tools = replies.find((entry) => entry.id === 2).result.tools;
  assert.ok(tools.some((entry) => entry.name === "get_project_summary"));
  assert.ok(tools.some((entry) => entry.name === "preview_model_command"));
  assert.equal(tools.some((entry) => /execute/.test(entry.name)), false);
  // a client must be able to shape params from the schema alone, without guessing names first
  const params = tools.find((entry) => entry.name === "preview_model_command").inputSchema.properties.params.description;
  for (const line of ["opening.place: wallId*", "item.duplicate: sourceIds*", "room.create: from*", "item.move: itemId*"])
    assert.ok(params.includes(line), line);
});


test("the profiler is offered to agents as a read-only tool in every place a tool must be named", async () => {
  // Wiring Node cannot run (agent_runtime imports the 3D view): the tool is
  // declared for the in-app agent, dispatched, allowed through the bridge and
  // advertised read-only by the MCP adapter.
  const { readFile } = await import("node:fs/promises");
  const [runtime, relay, mcp, bridge] = await Promise.all(["js/agent_runtime.js", "server/relay.mjs", "server/agent_mcp.mjs", "js/agent_external_bridge.js"].map(path => readFile(new URL("../" + path, import.meta.url), "utf8")));
  assert.ok(runtime.includes('tool("get_performance_trace", '), "declared for the in-app agent");
  assert.ok(runtime.includes('if (name === "get_performance_trace") return performanceTrace(args);'), "dispatched");
  assert.ok(runtime.includes('if (!api) return { ok: false, reason: "PROFILER_UNAVAILABLE" };'), "a page without the profiler refuses, never throws");
  assert.match(relay, /AGENT_TOOL_NAMES = new Set\(\[[^\]]*"get_performance_trace"/, "allowed through the bridge");
  assert.match(mcp, /name: "get_performance_trace"[^\n]*readOnlyHint: true/, "advertised read-only over MCP");
  assert.ok(bridge.includes("result = await executeAgentTool("), "the bridge waits for an asynchronous tool");
});

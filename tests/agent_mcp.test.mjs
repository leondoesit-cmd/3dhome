import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("compact stdio exposes five tools and resolves program schemas offline", async () => {
  const execution = promisify(execFile)(process.execPath, ["server/agent_mcp.mjs", "--compact"], {
    cwd: new URL("..", import.meta.url), timeout: 15_000, env: { ...process.env, HOME3D_AGENT_BRIDGE_TOKEN: "" },
  });
  const requests = [
    ["initialize", {}], ["tools/list", {}], ["tools/call", { name: "describe_tools" }],
    ["tools/call", { name: "describe_tools", arguments: { names: ["preview_model_command", "query_objects"] } }],
    ["tools/call", { name: "describe_tools", arguments: { names: ["manage_tasks"] } }],
    ["tools/call", { name: "query_objects", arguments: { kind: "items" } }],
  ];
  execution.child.stdin.end(requests.map(([method, params], id) => JSON.stringify({ jsonrpc: "2.0", method, params, id })).join("\n") + "\n");
  const replies = (await execution).stdout.trim().split(/\r?\n/).map(JSON.parse).sort((a, b) => a.id - b.id);
  assert.match(replies[0].result.instructions, /describe_tools/);
  assert.deepEqual(replies[1].result.tools.map((tool) => tool.name), ["describe_tools", "get_plan_snapshot", "run_program", "wait_for", "manage_tasks"]);
  const names = replies[2].result.structuredContent.names;
  assert.ok(names.includes("preview_model_command") && !names.includes("run_program"));
  const { AGENT_TOOLS } = await import("../js/agent/tool_defs.js");
  const schemas = replies[3].result.structuredContent.tools;
  assert.equal(schemas.length, 2);
  for (const tool of schemas) assert.deepEqual(tool.inputSchema, AGENT_TOOLS.find((entry) => entry.function.name === tool.name).function.parameters);
  assert.equal(replies[4].result.isError, true);
  assert.equal(replies[5].error.code, -32602);
});

test("stdio MCP adapter advertises live read and preview tools without execute", async () => {
  const execution = promisify(execFile)(process.execPath, ["server/agent_mcp.mjs"], {
    cwd: new URL("..", import.meta.url),
    timeout: 15_000,
  });
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ];
  execution.child.stdin.end(requests.map(request => JSON.stringify(request)).join("\n") + "\n");
  const { stdout } = await execution;
  const output = stdout.trimEnd();
  const replies = output ? output.split(/\r?\n/).map(line => JSON.parse(line)) : [];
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


test("every host reads the one tool list, and every tool in it is dispatched", async () => {
  const { readFile } = await import("node:fs/promises");
  const { AGENT_TOOLS, AGENT_TOOL_NAMES } = await import("../js/agent/tool_defs.js");
  assert.equal(new Set(AGENT_TOOL_NAMES).size, AGENT_TOOLS.length);
  assert.ok(AGENT_TOOL_NAMES.includes("get_performance_trace"));
  assert.ok(AGENT_TOOLS.every((entry) => entry.readOnly), "no tool changes the project by itself");
  // Node cannot run the page side with a live document here
  const runtime = await readFile(new URL("../js/agent_runtime.js", import.meta.url), "utf8");
  for (const name of AGENT_TOOL_NAMES) assert.ok(runtime.includes('if (name === "' + name + '") return'), name + " is dispatched");
});

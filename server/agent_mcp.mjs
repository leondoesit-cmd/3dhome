#!/usr/bin/env node
// MCP on stdio for a live ModelForge page (server/agent_mcp_core.mjs does the
// work). The relay token and URL are supplied to this process, never written to disk.
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { createMcpServer } from "./agent_mcp_core.mjs";

const BRIDGE_URL = String(process.env.HOME3D_MCP_BRIDGE_URL || "http://127.0.0.1:8765").replace(/\/+$/, "");
const BRIDGE_TOKEN = String(process.env.HOME3D_AGENT_BRIDGE_TOKEN || "");

async function call(name, args, signal) {
  if (!BRIDGE_TOKEN) throw new Error("HOME3D_AGENT_BRIDGE_TOKEN is required");
  const late = AbortSignal.timeout(35000);
  const response = await fetch(BRIDGE_URL + "/api/agent-bridge/call", {
    method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, late]) : late,
    headers: { "Content-Type": "application/json", "X-ModelForge-Bridge-Token": BRIDGE_TOKEN },
    body: JSON.stringify({ id: randomUUID(), name, args: args || {} }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Bridge HTTP " + response.status);
  return body.result;
}

const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const server = createMcpServer({ call, compact: process.argv.includes("--compact") }), running = new Map();

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", async (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); }
  catch { return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return;
  if (message.id === undefined || message.id === null) {
    if (message.method === "notifications/cancelled") running.get(message.params?.requestId)?.abort();
    return;
  }
  const stop = new AbortController();
  running.set(message.id, stop);
  const answer = await server.handle(message, { signal: stop.signal, notify: (method, params) => send({ jsonrpc: "2.0", method, params }) });
  running.delete(message.id);
  if (!stop.signal.aborted) send(answer); // a cancelled request gets no answer
});
lines.on("close", () => running.forEach((stop) => stop.abort()));

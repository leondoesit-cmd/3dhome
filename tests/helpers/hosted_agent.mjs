import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm } from "node:fs/promises";
import { waitForRelay } from "./relay_readiness.mjs";

export async function hostedRelay(t, modelUrl = "", cloudFile) {
  const alice = randomBytes(32).toString("hex"), bob = randomBytes(32).toString("hex");
  const config = [
    { id: "alice", token: alice, preview: true, dailyRequests: 2 },
    { id: "bob", token: bob, projects: ["doc-common"], dailyRequests: 1 },
  ];
  const probe = createServer();
  await new Promise((go) => probe.listen(0, "127.0.0.1", go));
  const port = probe.address().port, base = "http://127.0.0.1:" + port;
  await new Promise((go) => probe.close(go));
  const identity = join(tmpdir(), "mf-hosted-test-" + process.pid + "-" + port + ".json");
  const child = spawn(process.execPath, ["server/relay.mjs", String(port)], {
    cwd: new URL("../..", import.meta.url), stdio: "ignore",
    env: { ...process.env, HOME3D_PUBLIC: "1", HOME3D_AGENT_ACCOUNTS: cloudFile ? undefined : JSON.stringify(config),
      HOME3D_CLOUD_DB: cloudFile,
      HOME3D_AGENT_ACCESS_TOKEN: "legacy", HOME3D_AGENT_BRIDGE_TOKEN: "legacy",
      HOME3D_IDENTITIES_FILE: identity, HOME3D_AGENT_BASE_URL: modelUrl, HOME3D_AGENT_API_KEY: "", HOME3D_AGENT_MODEL: "fixture" },
  });
  async function stop() {
    if (child.exitCode == null && !child.signalCode)
      await new Promise(resolve => { child.once("exit", resolve); child.kill(); });
    await rm(identity, { force: true });
  }
  t.after(stop);
  await waitForRelay(base + "/api/ping", child);
  const request = (path, token, body, header = "X-ModelForge-Bridge-Token", method = body ? "POST" : "GET") =>
    fetch(base + "/api/" + path, { method, headers: { "Content-Type": "application/json", [header]: token },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const login = (key, options) => request("agent-session", key, {
    projectId: "project-default", documentKey: "doc-common", role: "owner", share: true, ...options,
  }, "X-ModelForge-Account");
  const mcp = (key, method, params = {}) => request("agent-mcp", "Bearer " + key,
    { jsonrpc: "2.0", id: 1, method, params }, "Authorization");
  return { alice, bob, base, request, login, mcp, stop };
}

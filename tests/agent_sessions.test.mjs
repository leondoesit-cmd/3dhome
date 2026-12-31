import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { hostedRelay } from "./helpers/hosted_agent.mjs";
import { createAgentSessions } from "../server/agent_sessions.mjs";

const auth = "X-ModelForge-Agent-Token";
const call = { id: "same-id", name: "get_plan_snapshot", args: {} };

test("hosted queues isolate simultaneous customers, projects and tabs, even for identical identifiers", async (t) => {
  const { alice, bob, request, login, mcp } = await hostedRelay(t);
  const [a, b, other, tab] = await Promise.all([login(alice), login(bob), login(alice, { documentKey: "another" }), login(alice)]
    .map(async (r) => (await r).json()));
  const grants = [a, b, other, tab];
  assert.equal(new Set(grants.flatMap((g) => [g.browserToken, g.agentToken])).size, 8);
  const calls = grants.map((g, i) => request("agent-bridge/call", g.agentToken, { ...call, args: { index: i } }));
  const delivered = await Promise.all(grants.map(async (g) => (await request("agent-bridge/poll?wait=3000&client=tab", g.browserToken)).json()));
  assert.deepEqual(delivered.map((r) => r.args.index), [0, 1, 2, 3]);
  for (const i of [2, 1, 3, 0]) {
    const response = await request("agent-bridge/reply", grants[i].browserToken, { id: call.id, result: { index: i } });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(await Promise.all(calls.map(async (r) => (await (await r).json()).result.index)), [0, 1, 2, 3]);

  const rpc = mcp(a.agentToken, "tools/call", { name: "get_plan_snapshot" });
  const q = await (await request("agent-bridge/poll?wait=3000&client=tab", a.browserToken)).json();
  assert.equal(q.name, "get_plan_snapshot");
  assert.equal((await request("agent-bridge/reply", b.browserToken, { id: q.id, result: {} })).status, 404);
  assert.equal((await request("agent-session", a.browserToken, null, auth, "DELETE")).status, 200);
  assert.equal((await (await rpc).json()).result.isError, true);
  assert.equal((await mcp(a.agentToken, "ping")).status, 401);
  assert.equal((await request("agent-bridge/poll", a.browserToken)).status, 401);
  assert.equal((await mcp(other.agentToken, "ping")).status, 200);
});

test("public relay accepts only the issued credential for each role and limits tools by grant", async (t) => {
  const { alice, bob, request, login, mcp } = await hostedRelay(t);
  assert.equal((await login("legacy")).status, 401);
  assert.equal((await login(bob, { documentKey: "another" })).status, 403);
  const a = await (await login(alice)).json();
  const b = await (await login(bob, { preview: true })).json();
  const viewer = await (await login(alice, { role: "viewer" })).json();
  const solo = await (await login(alice, { share: false })).json();
  assert.equal(solo.agentToken, null);
  assert.equal((await request("agent-bridge/poll", solo.browserToken)).status, 401);
  for (const key of ["legacy", alice, a.browserToken]) assert.equal((await mcp(key, "ping")).status, 401);
  for (const key of ["legacy", alice, a.agentToken]) {
    assert.equal((await request("agent-bridge/poll", key)).status, 401);
    assert.equal((await request("agent/status", key, null, auth)).status, 401);
  }
  for (const g of [a, b, viewer]) {
    const names = (await (await mcp(g.agentToken, "tools/list")).json()).result.tools.map((v) => v.name);
    assert.equal(names.includes("preview_model_command"), g === a);
    assert.ok(names.includes("run_program") && !names.includes("get_performance_trace"));
    assert.equal((await request("agent-bridge/call", g.agentToken, { ...call, name: "get_app_context" })).status, 403);
  }
  assert.equal((await request("agent-bridge/call", b.agentToken, { ...call, name: "preview_model_command" })).status, 403);
});

test("server model budget follows the account across projects and concurrent requests", async (t) => {
  let count = 0;
  const upstream = createServer((req, res) => {
    count++;
    req.resume();
    res.end(JSON.stringify({ choices: [{ message: { content: "fixture" } }] }));
  });
  await new Promise((go) => upstream.listen(0, "127.0.0.1", go));
  t.after(() => upstream.close());
  const { alice, bob, request, login } = await hostedRelay(t, "http://127.0.0.1:" + upstream.address().port);
  const [a, other, b] = await Promise.all([login(alice), login(alice, { documentKey: "two" }), login(bob)].map(async (r) => (await r).json()));
  const chat = async (g) => (await request("agent/chat", g.browserToken, { messages: [] }, auth)).status;
  assert.deepEqual((await Promise.all([chat(a), chat(other), chat(a)])).sort(), [200, 200, 429]);
  assert.equal(await chat(b), 200);
  assert.equal(await chat(b), 429);
  assert.equal(count, 3);
  assert.equal((await (await request("agent/status", other.browserToken, null, auth)).json()).quota.used, 2);
});

test("expired sessions release their queue, and invalid account config fails closed", async () => {
  const account = { id: "one", token: "a".repeat(32) };
  for (const config of ["bad", JSON.stringify([account, account]), JSON.stringify([{ ...account, token: "short" }])])
    assert.throws(() => createAgentSessions({ config }), /Invalid HOME3D_AGENT_ACCOUNTS/);
  let now = 0;
  const sessions = createAgentSessions({
    config: JSON.stringify([account]), now: () => now, originAllowed: () => true, sameSecret: (a, b) => a === b,
    json: (_, status, data) => ({ status, data }), readJsonBody: async () => ({ projectId: "p", documentKey: "d", role: "editor", share: true }),
  });
  try {
    const { data } = await sessions.sessionRoute({ method: "POST", headers: { "x-modelforge-account": account.token } });
    const req = { headers: { "x-modelforge-agent-token": data.browserToken } };
    const session = sessions.browser(req);
    const pending = session.bridge.invoke("get_plan_snapshot", {});
    now = data.expiresAt;
    assert.equal(sessions.browser(req), undefined);
    await assert.rejects(pending, /Session ended/);
    assert.ok(session.controller.signal.aborted);
  } finally { sessions.close(); }
});

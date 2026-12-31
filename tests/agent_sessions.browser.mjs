import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
import { hostedRelay } from "./helpers/hosted_agent.mjs";

async function customer(t, base, key, name) {
  const page = await openPage({ width: 1100, height: 760, lang: "en" });
  t.after(() => page.close());
  await page.send("Page.navigate", { url: base + "/?hosted-agent" });
  await page.waitUntil(() => location.search === "?hosted-agent");
  await page.waitForBoot();
  await page.eval(async (name) => {
    const { S } = await import("/js/state.js");
    S.workspace.id = "project-default";
    S.workspace.documentKey = "doc-common";
    S.workspace.name = name;
    S.items = [{ id: 1001, type: "chair", x: 2000, z: 2000, w: 50, d: 50, h: 90, rot: 0 }];
    const { buildAgentSettingsPane } = await import("/js/ui_agent.js");
    document.body.append(buildAgentSettingsPane());
  }, name);
  await page.waitUntil(() => !!document.querySelector('[data-role="account-key"]'));
  const result = await page.eval(async (key) => {
    const pane = document.querySelector('[data-role="project-session"]');
    const input = pane.querySelector('[data-role="account-key"]');
    input.value = key;
    pane.querySelector('[data-role="share-project"]').checked = true;
    await pane.querySelector("button").onclick();
    const { agentSession } = await import("/js/agent/session.js");
    const s = agentSession();
    if (!s) throw new Error(pane.textContent);
    return { token: s.agentToken, cleared: !input.value, visible: pane.textContent.includes(s.accountId),
      saved: [key, s.browserToken, s.agentToken].some((value) => JSON.stringify(localStorage).includes(value)) };
  }, key);
  assert.ok(result.cleared && result.visible && !result.saved);
  return { page, token: result.token };
}

test("two live planners keep MCP programs, confirmations and project changes separate", {
  skip: !(await findChrome()), timeout: 150000,
}, async (t) => {
  const requests = [];
  const model = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Ready" } }] }));
  });
  await new Promise((go) => model.listen(0, "127.0.0.1", go));
  t.after(() => model.close());
  const { base, alice, bob, mcp } = await hostedRelay(t, "http://127.0.0.1:" + model.address().port);
  const a = await customer(t, base, alice, "North");
  const b = await customer(t, base, bob, "South");
  async function tool(user, name, args = {}) {
    const response = await mcp(user.token, "tools/call", { name, arguments: args });
    const reply = await response.json();
    assert.ok(reply.result?.structuredContent, JSON.stringify(reply.error || reply.result?.content));
    return reply.result.structuredContent;
  }
  const snapshots = await Promise.all([a, b].map((u) => tool(u, "get_plan_snapshot")));
  assert.deepEqual(snapshots.map((s) => s.workspace.name), ["North", "South"]);
  const message = await b.page.eval(async () => {
    const { runAgentTurn } = await import("/js/agent_runtime.js");
    const turn = await runAgentTurn({ provider: "server", fullContext: true }, [{ role: "user", content: "How many items?" }]);
    return turn.message.content;
  });
  assert.equal(message, "Ready");
  assert.equal(requests.length, 1);
  const sent = JSON.stringify(requests[0]);
  assert.ok(sent.includes("South") && !sent.includes("North"));
  assert.ok(!sent.includes(bob) && !sent.includes(b.token));
  assert.ok(!requests[0].tools.some((entry) => entry.function.name.startsWith("preview_")));
  const args = { itemId: 1001, face: "west" };
  const denied = await tool(b, "run_program", { code: "return await tools.preview_item_snap(args)", args });
  assert.equal(denied.value.reason, "TOOL_UNAVAILABLE");
  const privateRead = await tool(b, "run_program", { code: "return await tools.get_app_context({includeHistory:true})" });
  assert.equal(privateRead.value.reason, "TOOL_UNAVAILABLE");
  const preview = await tool(a, "preview_item_snap", args);
  assert.ok(preview.proposalId);
  await a.page.waitUntil(() => !!document.querySelector(".agent-proposal"));
  assert.equal(await b.page.eval(() => !!document.querySelector(".agent-proposal")), false);
  const wait = { event: "proposal", proposalId: preview.proposalId, timeoutMs: 0 };
  assert.equal((await tool(b, "wait_for", wait)).reason, "UNKNOWN_PROPOSAL");
  const run = await tool(a, "run_program", { code: "await sleep(5000); return await tools.get_plan_snapshot()", background: true });
  assert.equal((await tool(b, "manage_tasks", { op: "get", taskId: run.task.taskId })).reason, "UNKNOWN_TASK");
  const changed = await a.page.eval(async () => {
    const { S } = await import("/js/state.js");
    const { live } = await import("/js/agent/live.js");
    const card = document.querySelector(".agent-proposal");
    const config = await import("/js/agent_config.js");
    config.setAgentApiKey("fixture-key");
    config.saveAgentConfig({ provider: "openai", endpoint: "https://fixture.invalid", model: "fixture" });
    S.workspace.documentKey = "other";
    card.querySelector(".agent-proposal-actions button").click();
    const { agentSession } = await import("/js/agent/session.js");
    return { disconnected: !agentSession(), removed: !card.isConnected, rot: S.items[0].rot,
      tasks: live.manage({ op: "list" }).tasks.length, provider: config.loadAgentConfig().provider, cleared: !config.agentApiKey() };
  });
  assert.deepEqual(changed, { disconnected: true, removed: true, rot: 0, tasks: 0, provider: "browser", cleared: true });
  for (let i = 0; i < 40 && (await mcp(a.token, "ping")).ok; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal((await mcp(a.token, "ping")).status, 401);
  assert.equal((await tool(b, "get_plan_snapshot")).workspace.name, "South");
  await b.page.eval(() => document.querySelector('[data-role="project-session"] .agent-data-actions button:last-child').click());
  await b.page.waitUntil(() => !!document.querySelector('[data-role="account-key"]'));
});

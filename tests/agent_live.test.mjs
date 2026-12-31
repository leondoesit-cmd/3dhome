import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { createServer } from "node:net";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createLive } from "../js/agent/live.js";
import { createProgramRunner } from "../js/agent/programs.js";
import { waitForRelay } from "./helpers/relay_readiness.mjs";

const later = (ms) => new Promise((go) => setTimeout(go, ms));

/* A page: the real hub and program runner over a tiny project. */
function page() {
  const live = createLive({ pollMs: 5 }), state = { version: 1, selection: null, shown: [] };
  live.connect({ documentVersion: () => state.version, selection: () => state.selection, show: (p) => state.shown.push(p) });
  const base = {
    get_plan_snapshot: async () => ({ ok: true, documentVersion: state.version, results: [] }),
    get_project_summary: async () => ({ ok: true, documentVersion: state.version }),
    query_objects: async () => ({ ok: true, documentVersion: state.version, nextOffset: null,
      objects: [{ id: 1, type: "chair" }, { id: 2, type: "desk" }, { id: 3, type: "chair" }] }),
    preview_model_command: async (a) => ({ ok: true, commandId: a.commandId, plan: { params: a.params } }),
    wait_for: (a, call) => live.waitFor(a, call.signal), manage_tasks: async (a) => live.manage(a),
  };
  const programs = createProgramRunner({ live, tools: { query_objects: base.query_objects, preview_model_command: base.preview_model_command, wait_for: base.wait_for },
    isPreview: (n) => n === "preview_model_command", assemble: (list) => (list.length === 1 ? list[0] : { ok: true, commandId: "batch", commands: list }) });
  const run = async (name, args, call = {}) => {
    if (name === "run_program") return programs.run(args, call.signal);
    const value = await base[name](args || {}, call);
    if (name === "preview_model_command") live.show(value);
    return value;
  };
  return { live, state, run, programs };
}

test("waiting ends with the event, with the time, or with a cancel", async () => {
  const { live, state } = page();
  const change = live.waitFor({ event: "document", timeoutMs: 1000 });
  state.version = 2;
  assert.equal((await change).documentVersion, 2);
  assert.equal((await live.waitFor({ event: "document", since: 1 })).documentVersion, 2, "a change made before the call is not missed");
  const none = await live.waitFor({ event: "document", timeoutMs: 20 });
  assert.equal(none.timedOut, true);
  assert.equal(none.since, 2);
  const pick = live.waitFor({ event: "selection", timeoutMs: 1000 });
  state.selection = { kind: "item", id: 4 };
  assert.deepEqual((await pick).selection, { kind: "item", id: 4 });
  assert.ok((await live.waitFor({ event: "idle", quietMs: 200, timeoutMs: 2000 })).quietMs >= 200);
  const stop = new AbortController(), long = live.waitFor({ event: "document" }, stop.signal);
  stop.abort();
  assert.equal((await long).cancelled, true);
  assert.equal((await live.waitFor({ event: "task", taskId: "no" })).reason, "UNKNOWN_TASK");
});

test("a proposal's answer reaches the one who waits, also through a choice of it", async () => {
  const { live } = page(), one = { commandId: "a" }, choice = { commandId: "b" }, two = { commandId: "choices", choices: [choice] };
  const first = live.show(one), waitFirst = live.waitFor({ event: "proposal", proposalId: first });
  const second = live.show(two);
  assert.equal((await waitFirst).outcome, "replaced");
  const wait = live.waitFor({ event: "proposal" });
  live.decided(choice, "accepted", { ok: true });
  live.decided(two, "rejected");
  const got = await wait;
  assert.deepEqual([got.proposalId, got.outcome], [second, "accepted"], "the first answer counts");
});

test("a program's previews become one proposal, and it can wait for the user in the middle", async () => {
  const { live, state, run, programs } = page();
  const code = "const { objects } = await tools.query_objects({ kind: 'items' }); for (const o of objects) await tools.preview_model_command({ commandId: 'item.move', params: { itemId: o.id } });";
  const r = await run("run_program", { code: code + " return objects.length" });
  assert.deepEqual([r.value, r.proposed, state.shown.length, state.shown[0].commands.length], [3, 3, 1, 3]);
  const { task } = await run("run_program", { code: code + " const a = await tools.confirm({ timeoutMs: 5000 }); return a.outcome", background: true });
  await later(40);
  assert.match(live.manage({ op: "get", taskId: task.taskId }).task.statusMessage, /answer/);
  live.decided(state.shown[1], "accepted", { ok: true });
  const done = await live.waitFor({ event: "task", taskId: task.taskId });
  assert.equal(done.task.result.value, "accepted");
  const failed = await run("run_program", { code: code + " throw new Error('stop')" });
  assert.equal(failed.ok, false);
  assert.equal(state.shown.length, 2, "a failed program proposes nothing");
  assert.equal((await programs.runInTurn({ code })).proposals.length, 3);
});

async function relay(t) {
  const probe = createServer();
  await new Promise((go) => probe.listen(0, "127.0.0.1", go));
  const port = probe.address().port, base = `http://127.0.0.1:${port}`, token = "live-test-secret";
  await new Promise((go) => probe.close(go));
  const identities = join(tmpdir(), `home3d-agent-live-${process.pid}-${port}.json`), stop = new AbortController();
  const child = spawn(process.execPath, ["server/relay.mjs", String(port)], { cwd: new URL("..", import.meta.url), stdio: "ignore", env: { ...process.env, HOME3D_AGENT_BRIDGE_TOKEN: token, HOME3D_IDENTITIES_FILE: identities } });
  t.after(async () => { stop.abort(); child.kill("SIGTERM"); await rm(identities, { force: true }); });
  await waitForRelay(base + "/api/ping", child);
  const headers = { "Content-Type": "application/json", "X-ModelForge-Bridge-Token": token };
  const world = page(), running = new Map();
  (async () => { // the page's side of js/agent_external_bridge.js
    while (!stop.signal.aborted) {
      const r = await fetch(base + "/api/agent-bridge/poll?wait=2000&client=page", { headers, signal: stop.signal }).catch(() => null);
      if (!r || r.status !== 200) continue;
      const q = await r.json();
      if (q.cancel) { running.get(q.id)?.abort(); continue; }
      const call = new AbortController();
      running.set(q.id, call);
      world.run(q.name, q.args, { signal: call.signal }).then((result) => !call.signal.aborted && fetch(base + "/api/agent-bridge/reply", { method: "POST", headers, body: JSON.stringify({ id: q.id, result }) })).catch(() => {});
    }
  })();
  return { base, token, headers, world, running };
}
const META = "io.modelcontextprotocol/";
const meta = (o = {}) => ({ [META + "protocolVersion"]: "2026-07-28", [META + "clientInfo"]: { name: "t", version: "1" }, [META + "clientCapabilities"]: {}, ...o });
const withTasks = { [META + "clientCapabilities"]: { extensions: { [META + "tasks"]: {} } } };

test("MCP over stdio: both generations, programs, waiting, progress, cancel, tasks, subscriptions", { timeout: 60000 }, async (t) => {
  const { base, token, world, running } = await relay(t);
  const child = spawn(process.execPath, ["server/agent_mcp.mjs"], { cwd: new URL("..", import.meta.url), env: { ...process.env, HOME3D_AGENT_BRIDGE_TOKEN: token, HOME3D_MCP_BRIDGE_URL: base }, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  const waiting = new Map(), notes = [];
  let count = 0;
  createInterface({ input: child.stdout }).on("line", (line) => { const m = JSON.parse(line); if (m.id !== undefined) waiting.get(m.id)?.(m); else notes.push(m); });
  const post = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const ask = (method, params, id = ++count) => new Promise((go) => { waiting.set(id, go); post({ id, method, params }); });
  const tool = async (name, args, m) => (await ask("tools/call", { name, arguments: args, ...(m ? { _meta: m } : {}) })).result;

  const legacy = (await ask("initialize", { protocolVersion: "2025-06-18" })).result;
  assert.equal(legacy.protocolVersion, "2025-06-18");
  assert.equal((await ask("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-11-25");
  const found = (await ask("server/discover", { _meta: meta() })).result;
  assert.equal(found.resultType, "complete");
  assert.ok(found.supportedVersions.includes("2026-07-28") && found.capabilities.extensions[META + "tasks"]);
  const bad = (await ask("tools/list", { _meta: { [META + "protocolVersion"]: "2031-01-01" } })).error;
  assert.equal(bad.code, -32022);
  assert.equal(bad.data.requested, "2031-01-01");

  const program = await tool("run_program", { code: "return (await tools.query_objects({ kind: 'items' })).objects.map((o) => o.id)" });
  assert.deepEqual(program.structuredContent.value, [1, 2, 3]);
  assert.equal(program.resultType, undefined, "an old client sees the old shape");
  assert.equal((await tool("run_program", { code: "return nope" })).isError, true);

  const previewed = (await tool("preview_model_command", { commandId: "item.move", params: { itemId: 1 } })).structuredContent;
  const answer = tool("wait_for", { event: "proposal", proposalId: previewed.proposalId, timeoutMs: 8000 });
  await later(60);
  world.live.decided(world.state.shown.at(-1), "rejected");
  assert.equal((await answer).structuredContent.outcome, "rejected");

  const created = await tool("run_program", { code: "await sleep(300); return 'slow'", background: true }, meta(withTasks));
  assert.equal(created.resultType, "task");
  assert.equal(created.status, "working");
  ask("subscriptions/listen", { notifications: { taskIds: [created.taskId], resourceSubscriptions: ["modelforge://project/summary"] }, _meta: meta() }, "sub");
  await later(500);
  world.state.version++;
  await later(150);
  const byMethod = (m) => notes.find((n) => n.method === m)?.params;
  assert.deepEqual(byMethod("notifications/subscriptions/acknowledged").notifications.taskIds, [created.taskId]);
  assert.equal(byMethod("notifications/tasks").result.structuredContent.value, "slow");
  assert.equal(byMethod("notifications/resources/updated").uri, "modelforge://project/summary");
  const got = (await ask("tasks/get", { taskId: created.taskId, _meta: meta() })).result;
  assert.deepEqual([got.resultType, got.status], ["complete", "completed"]);
  assert.equal((await ask("tasks/get", { taskId: "gone", _meta: meta() })).error.code, -32602);

  let ended = false;
  ask("tools/call", { name: "run_program", arguments: { code: "await sleep(20000)" } }, "long").then(() => { ended = true; });
  await later(150);
  post({ method: "notifications/cancelled", params: { requestId: "long" } });
  post({ method: "notifications/cancelled", params: { requestId: "sub" } });
  await later(200);
  assert.equal(ended, false, "a cancelled request gets no answer");
  assert.equal(world.live.manage({ op: "list" }).tasks.at(-1).status, "cancelled", "the program in the page stopped");
  assert.equal([...running.values()].at(-1) !== undefined, true);
});

test("agent CLI checks offline and runs files and stdin against the HTTP MCP relay", { timeout: 60000 }, async (t) => {
  const { base, token, world } = await relay(t);
  function cli(argv, stdin = "", secret = token) {
    const run = promisify(execFile)(process.execPath, ["tools/agent.mjs", ...argv], {
      cwd: new URL("..", import.meta.url), timeout: 15000,
      env: { ...process.env, HOME3D_MCP_BRIDGE_URL: base, HOME3D_AGENT_BRIDGE_TOKEN: secret },
    });
    run.child.stdin.end(stdin);
    return run.then(({ stdout }) => JSON.parse(stdout));
  }
  assert.deepEqual(await cli(["list", "snap"], "", ""), ["get_plan_snapshot", "preview_item_snap"]);
  assert.deepEqual((await cli(["describe", "query_objects"], "", "")).parameters.required, ["kind"]);
  assert.equal((await cli(["check", "-"], "return await tools.query_objects({kind:'items'})", "")).ok, true);
  await assert.rejects(cli(["check", "-"], "return (", ""), (e) => e.code === 1 && JSON.parse(e.stderr).line === 1);
  await assert.rejects(cli(["doctor"], "", "wrong-value"), (e) => e.code === 1 && !e.stderr.includes("wrong-value") && /authorization/.test(e.stderr));
  assert.equal((await cli(["doctor"])).documentVersion, 1);
  assert.deepEqual((await cli(["run", "docs/agent_examples/inventory.js"])).value, { documentVersion: 1, counts: { chair: 2, desk: 1 } });
  const result = await cli(["run", "-", JSON.stringify({ min: 2 })],
    "const {objects} = await tools.query_objects({kind:'items'}); return objects.filter(o => o.id >= args.min).map(o => o.id)");
  assert.deepEqual(result.value, [2, 3]);
  const preview = await cli(["call", "preview_model_command", "-"], JSON.stringify({ commandId: "item.move", params: { itemId: 1 } }));
  assert.equal(world.state.shown.length, 1);
  world.live.decided(world.state.shown[0], "rejected");
  const answer = await cli(["call", "wait_for", JSON.stringify({ event: "proposal", proposalId: preview.proposalId, timeoutMs: 0 })]);
  assert.equal(answer.outcome, "rejected");
  await assert.rejects(cli(["run", "-"], "return nope"), (e) => e.code === 1 && JSON.parse(e.stdout).ok === false);
});

test("MCP over HTTP: token, origin, headers, JSON and event stream", { timeout: 60000 }, async (t) => {
  const { base, token } = await relay(t), url = base + "/api/agent-mcp";
  const post = (body, headers = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + token, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }) });
  assert.equal((await post({ method: "ping" }, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await post({ method: "ping" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(url, { headers: { Authorization: "Bearer " + token } })).status, 405);
  assert.equal((await post({ id: undefined, method: "notifications/initialized" })).status, 202);
  assert.equal((await post({ method: "nothing/here" })).status, 404);
  assert.equal((await (await post({ method: "initialize", params: { protocolVersion: "2025-11-25" } })).json()).result.protocolVersion, "2025-11-25");
  const mismatch = await post({ method: "tools/list", params: { _meta: meta() } });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error.code, -32020);
  const modern = { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "run_program" };
  const plain = await post({ method: "tools/call", params: { name: "run_program", arguments: { code: "return 6 * 7" }, _meta: meta() } }, modern);
  assert.match(plain.headers.get("content-type"), /json/);
  assert.equal((await plain.json()).result.structuredContent.value, 42);
  const stream = await post({ method: "tools/call", params: { name: "run_program", arguments: { code: "return 1" }, _meta: meta({ progressToken: "p" }) } }, modern);
  assert.match(stream.headers.get("content-type"), /event-stream/);
  assert.match(await stream.text(), /"value":1/);
  const map = await (await post({ method: "resources/read", params: { uri: "modelforge://commands/map" } })).json();
  assert.ok(JSON.parse(map.result.contents[0].text).length > 300);
  assert.equal((await (await post({ method: "prompts/get", params: { name: "do_request", arguments: { request: "add a sofa" } } })).json()).result.messages[0].role, "user");
});

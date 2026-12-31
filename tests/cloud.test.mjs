import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { openCloudStore } from "../server/cloud_store.mjs";
import { cloudFixture } from "./helpers/cloud.mjs";

const plan = { name: "Home", data: { workspace: { id: "shared", documentKey: "shared" },
  spatial: { walls: [], instances: [{ type: "chair" }] } } };

test("cloud users, project revisions and agent credentials are scoped to an owner", async t => {
  const f = await cloudFixture(t);
  const { login, api, grant, relay } = f;
  const a = await login(f.north.key), b = await login(f.south.key);
  const member = await api(a, "users", 200, "POST", { name: "Staff", admin: true, tenant: "south" });
  const c = await login(member.key);
  await api(c, "users", 403);
  assert.equal((await api(b,"users")).length, 1);
  assert.equal(JSON.stringify(await api(a, "users")).includes(member.key), false);
  await api(b, "users/" + member.id, 404, "PUT", { action: "disable" });
  await api(a, "users/" + f.north.id, 404, "PUT", { action: "disable" });
  await api(a, "projects", 400, "POST", { name: "bad" });
  const p = await api(c, "projects", 200, "POST", plan);
  const path = "projects/" + p.id;
  for (const other of [a, b]) {
    assert.deepEqual(await api(other, "projects"), []);
    await api(other, path, 404);
    await api(other, path, 404, "PUT", { ...plan, revision: 1 });
    await api(other, path, 404, "DELETE", { revision: 1 });
    await grant(other, p, 403);
  }
  const snapshot = await api(c, path);
  assert.equal(snapshot.data.workspace.id, p.id);
  assert.equal(snapshot.data.workspace.documentKey, p.documentKey);
  await grant(c, { ...p, documentKey: "shared" }, 403);
  const g = await grant(c, p);
  assert.equal((await relay.mcp(g.agentToken, "ping")).status, 200);
  await api(g.agentToken, path, 401);
  await api(g.browserToken, path, 401);
  const changed = await api(c, path, 200, "PUT", { ...snapshot, name: "v2" });
  assert.equal(changed.revision, 2);
  await api(c, path, 409, "PUT", snapshot);
  await api(c, path, 409, "DELETE", snapshot);
  assert.equal((await api(c, path)).name, "v2");
  const next = await api(a, "users/" + member.id, 200, "PUT", { action: "rotate" });
  await login(member.key, 401);
  await api(c, path, 401);
  assert.equal((await relay.mcp(g.agentToken, "ping")).status, 401);
  const newToken = await login(next.key);
  const newGrant = await grant(newToken, p);
  await api(newToken, path, 200, "DELETE", changed);
  assert.equal((await relay.mcp(newGrant.agentToken, "ping")).status, 401);
  await api(a, "users/" + member.id, 200, "PUT", { action: "disable" });
  await api(newToken, "projects", 401);
  await login(next.key, 401);
  await api(a, "session", 200, "DELETE");
  await api(a, "session", 401);
});

test("a fresh process reopens private projects and shared tenant quota without restoring sessions", async t => {
  let calls = 0;
  const upstream = createServer((req,res) => {
    calls++; req.resume(); res.end(JSON.stringify({ choices: [{ message: { content: "fixture" } }] }));
  });
  await new Promise(go => upstream.listen(0, "127.0.0.1", go));
  t.after(() => upstream.close());
  const f = await cloudFixture(t, "http://127.0.0.1:" + upstream.address().port);
  const { login, api, grant } = f;
  const a = await login(f.north.key), b = await login(f.south.key);
  const member = await api(a, "users", 200, "POST", { name: "Peer" });
  const c = await login(member.key);
  const [pa,pb,pc] = await Promise.all([a,b,c].map(token => api(token, "projects", 200, "POST", plan)));
  const ga = await grant(a,pa), gb = await grant(b,pb), gc = await grant(c,pc);
  const chat = async g => (await f.relay.request("agent/chat", g.browserToken, { messages: [] }, "X-ModelForge-Agent-Token")).status;
  assert.deepEqual((await Promise.all([ga,ga,gc].map(chat))).sort(), [200,200,429]);
  assert.equal(await chat(gb), 200);
  await f.restart();
  await api(a, "session", 401);
  assert.equal(await chat(gc), 401);
  const fresh = await login(member.key);
  assert.deepEqual(await api(fresh, "projects"), [pc]);
  assert.deepEqual((await api(fresh, "projects/" + pc.id)).data.spatial, plan.data.spatial);
  assert.equal((await api(fresh, "session")).quota.used, 2);
  assert.equal(await chat(await grant(fresh, pc)), 429);
  assert.equal(calls, 3);
  assert.deepEqual(await api(await login(f.south.key), "projects"), [pb]);
  let now = Date.now() + 86400000;
  const db = openCloudStore(f.file, { now: () => now });
  try {
    const copyPath = f.file + ".backup";
    assert.equal((await db.snapshot(copyPath)).verified, true);
    await assert.rejects(db.snapshot(copyPath), { code: "EEXIST" });
    const restored = openCloudStore(copyPath);
    try {
      assert.equal(restored.quota("north").used, 2);
      assert.deepEqual({ ...restored.project(restored.login(member.key), pc.id) }, pc);
    } finally { restored.close(); }
    assert.equal(db.quota("north").used, 0);
    db.setQuota("north", 0);
    assert.equal(db.reserve("north"), false);
    db.setQuota("north", 1);
    assert.equal(db.reserve("north"), true);
    assert.equal(db.reserve("north"), false);
    now += 86400000;
    assert.equal(db.reserve("north"), true);
  } finally { db.close(); }
});

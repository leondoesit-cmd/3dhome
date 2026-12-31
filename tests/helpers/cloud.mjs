import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCloudStore } from "../../server/cloud_store.mjs";
import { hostedRelay } from "./hosted_agent.mjs";

export async function cloudFixture(t, model = "") {
  const dir = await mkdtemp(join(tmpdir(), "mf-cloud-"));
  const file = join(dir, "test.sqlite");
  let relay;
  t.after(async () => {
    await relay?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const db = openCloudStore(file, { init: true });
  const north = db.createTenant("north", "Manager", 2, true);
  const south = db.createTenant("south", "Manager", 1);
  db.close();
  async function restart() {
    await relay?.stop();
    relay = await hostedRelay(t, model, file);
  }
  await restart();
  async function api(token, path, status = 200, method = "GET", body) {
    const result = await relay.request("cloud/" + path, token, body,
      path === "login" ? "X-ModelForge-Account" : "X-ModelForge-Session", method);
    assertStatus(result.status, status, method + " " + path);
    return result.json();
  }
  function assertStatus(actual, expected, label) {
    if (actual !== expected) throw new Error(label + " expected " + expected + " got " + actual);
  }
  const login = async (key, status) => (await api(key, "login", status, "POST")).token;
  const grant = async (token, project, status = 200) => {
    const r = await relay.request("agent-session", token, { projectId: project.id, documentKey: project.documentKey,
      role: "owner", share: true }, "X-ModelForge-Session");
    assertStatus(r.status, status, "grant");
    return r.json();
  };
  return { file, north, south, api, login, grant, restart, get relay() { return relay; } };
}

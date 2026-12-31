import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";

const main = await readFile(new URL("../js/main.js", import.meta.url), "utf8");
const settings = await readFile(new URL("../js/ui_site.js", import.meta.url), "utf8");
const ui = await readFile(new URL("../js/ui_agent.js", import.meta.url), "utf8");
const runtime = await readFile(new URL("../js/agent_runtime.js", import.meta.url), "utf8");
const server = await readFile(new URL("../server/relay.mjs", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("AI helper has a distinct launcher, settings tab, and boot path", () => {
  assert.match(html, /id="agentBtn"/);
  assert.match(main, /initAgent\(\)/);
  assert.match(settings, /buildAgentSettingsPane/);
  assert.match(settings, /showPane\("agent"\)/);
  assert.match(ui, /id = "agent-dock"/);
});

test("the bridge boots immediately and two cold clicks load and open one panel", async t => {
  const button = {};
  // the panel shows at once and says so; the module takes the same element over
  const on = new Set(), dock = { classList: { add: c => on.add(c), contains: c => on.has(c) } };
  globalThis.document = { getElementById: id => id === "agentBtn" ? button : id === "agent-dock" ? dock : null };
  globalThis.window = new EventTarget();
  // Exercise the real launcher with just its two browser-only dependencies stubbed.
  const modules = {
    "agent_runtime.js": "export function installAgentBridge() { window.bridge = true; }",
    "ui_agent.js": `
      window.loads++;
      export function initAgent() { window.initializations++; }
      export function openAgent() { window.open = true; }
      export function toggleAgent() { window.open = !window.open; }
    `,
  };
  const hooks = registerHooks({ load(url, context, next) {
    const source = modules[url.split("/").at(-1)];
    return source ? { format: "module", source, shortCircuit: true } : next(url, context);
  } });
  t.after(() => { hooks.deregister(); delete globalThis.window; delete globalThis.document; });
  window.loads = window.initializations = 0;
  const { initAgent } = await import("../js/agent_launch.js");
  initAgent();
  assert.equal(window.bridge, true);
  assert.equal(window.loads, 0);
  button.onclick();
  assert.ok(on.has("on"), "the first click opens the panel before its code arrives");
  button.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.loads, 1);
  assert.equal(window.initializations, 1);
  assert.equal(window.open, true);
  button.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.open, false);
});

test("model mutations stop at preview until the user explicitly confirms", () => {
  assert.match(runtime, /preview_item_snap/);
  assert.match(runtime, /preview_model_command/);
  assert.doesNotMatch(runtime, /name: "execute_model_command"/);
  assert.match(runtime, /agent-external-proposal/);
  assert.match(ui, /accept\.onclick/);
  assert.match(ui, /executePlannerProposal\(proposal, \{ ai: true \}\)/);
  assert.doesNotMatch(runtime, /executeConfirmed/);
});

test("server-managed provider is fixed by environment and cannot proxy a client URL", () => {
  const agentSlice = server.slice(server.indexOf("async function agentChat"), server.indexOf("// ---- static app"));
  assert.match(server, /HOME3D_AGENT_BASE_URL/);
  assert.match(server, /if \(!AGENT_BASE_URL \|\| !AGENT_MODEL\)/);
  assert.match(server, /const endpoint = \/\\\/v1\$\/i\.test\(AGENT_BASE_URL\)/);
  assert.doesNotMatch(agentSlice, /payload\.url/);
  assert.match(server, /HOME3D_AGENT_ACCESS_TOKEN/);
  assert.match(server, /responseTextLimited/);
});

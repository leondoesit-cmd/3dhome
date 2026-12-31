import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
import { cloudFixture } from "./helpers/cloud.mjs";

test("cloud planner round trip, independent users on the same browser, agent binding and logout", {
  skip: !(await findChrome()), timeout: 240000,
}, async t => {
  const f = await cloudFixture(t);
  const page = await openPage({ width: 1250, height: 850, lang: "en" });
  t.after(() => page.close());
  await page.send("Page.navigate", { url: f.relay.base + "/?cloud" });
  await page.waitUntil(() => location.search === "?cloud");
  await page.waitForBoot();
  const login = async key => {
    await page.waitUntil(() => !!document.querySelector('[data-cloud="key"]'), { ms: 60000, what: "cloud login" });
    await page.eval(async key => {
      document.querySelector('[data-cloud="key"]').value = key;
      await document.querySelector('[data-cloud="login"]').onclick();
    }, key);
    await page.waitUntil(() => !!document.querySelector('[data-cloud="create"]'));
  };
  await login(f.north.key);
  await page.eval(async () => {
    document.querySelector('[data-cloud="member"]').value = "Planner";
    await document.querySelector('[data-cloud="add"]').onclick();
    if (!document.querySelector('[data-cloud="issued-key"]')?.value) throw new Error("Missing member key");
    document.querySelector('[data-cloud="name"]').value = "North house";
    await document.querySelector('[data-cloud="create"]').onclick();
  });
  assert.equal(await page.eval(() => document.querySelector('[data-cloud="project"] strong')?.textContent), "North house");
  await page.eval(async () => {
    document.querySelector('[data-cloud="name"]').value = "North revised";
    await document.querySelector('[data-cloud="update"]').onclick();
    await document.querySelector('[data-cloud="open"]').onclick();
  });
  // replacing unsaved cloud work asks first, and a refusal keeps it on screen
  assert.deepEqual(await page.eval(async () => {
    const { markDirty, isDirty, markSaved } = await import("/js/persist.js");
    const { prepareReplacement } = await import("/js/ui/project_import.js");
    const native = window.confirm, asked = [];
    window.confirm = text => { asked.push(text); return false; };
    markDirty();
    const replaced = await prepareReplacement(), kept = isDirty();
    window.confirm = native;
    markSaved();
    return [replaced, kept, asked.length];
  }), [false, true, 1]);
  const grant = await page.eval(async () => {
    const { S } = await import("/js/state.js");
    const { startAgentSession } = await import("/js/agent/session.js");
    const s = await startAgentSession("", true);
    localStorage.setItem("private-test", "north");
    return { name: S.workspace.name, agent: s.agentToken };
  });
  assert.equal(grant.name, "North revised");
  assert.equal((await f.relay.mcp(grant.agent, "ping")).status, 200);
  await page.eval(async () => {
    const { openWorkspace } = await import("/js/workspace.js");
    await openWorkspace("project");
    document.querySelector('[data-cloud="logout"]').click();
  });
  await login(f.south.key);
  assert.equal((await f.relay.mcp(grant.agent, "ping")).status, 401);
  assert.deepEqual(await page.eval(async () => {
    const { S } = await import("/js/state.js");
    return [document.querySelectorAll('[data-cloud="project"]').length, localStorage.getItem("private-test"),
      S.workspace.name === "North revised"];
  }), [0, null, false]);
});

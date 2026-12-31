// The CAD editor's commands reach the agent: once the editor has built its
// ribbon, search_app_tools finds them with help, ribbon place and parameters.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("search_app_tools finds CAD commands with their ribbon place", chrome ? { timeout: 120000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { openModeler } = await import("/js/modeler.js");
      openModeler(null, null, null);
      await new Promise(r => setTimeout(r, 300));
      const { executeAgentTool } = await import("/js/agent_runtime.js");
      const found = await executeAgentTool("search_app_tools", { query: "cad.extrude", limit: 10 });
      const tool = (found.tools || []).find(t => t.id === "cad.extrude");
      return { ids: (found.tools || []).map(t => t.id), location: tool && tool.location, help: tool && tool.help && tool.help.en,
        depth: tool?.parameters?.depth, keywords: tool?.keywords, shortcut: tool?.shortcut,
        cadCount: (await executeAgentTool("search_app_tools", { query: "cad-command", limit: 100 })).total };
    });
    console.log(JSON.stringify(out));
    assert.ok(out.ids.includes("cad.extrude"), JSON.stringify(out.ids));
    assert.match(out.location, /^Model editor › .+/, "the task that holds it");
    assert.match(out.help, /closed sketch profile/);
    assert.equal(out.depth.type, "number");
    assert.equal(typeof out.keywords, "string");
    assert.equal(typeof out.shortcut, "string");
    assert.ok(out.cadCount >= 100, "the whole catalog is registered: " + out.cadCount);
  } finally { await page.close(); }
});

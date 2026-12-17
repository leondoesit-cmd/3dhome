// Planner actions reach the agent: after boot, search_app_tools lists every
// routed action as plan.<action>, labelled by the button that runs it.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("search_app_tools finds planner actions with button labels and needs", chrome ? { timeout: 120000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { executeAgentTool } = await import("/js/agent_runtime.js");
      const { listCapabilities } = await import("/js/core/tool_registry.js");
      const plan = listCapabilities().filter(c => c.source === "planner-action");
      const modules = await Promise.all([
        import("/js/ui/selection_actions.js"), import("/js/ui/wall_actions.js"),
        import("/js/ui/file_actions.js"), import("/js/ui/view_actions.js"), import("/js/ui/opening_actions.js"),
      ]);
      const actions = modules.flatMap((module) => Object.entries(module)
        .filter(([name]) => /^RUN_[A-Z_]+_ACTIONS$/.test(name))
        .flatMap(([, set]) => [...set]));
      const expected = [...new Set(actions.map((act) => "plan." + act))].sort();
      const found = await executeAgentTool("search_app_tools", { query: "plan.straightenWall", limit: 5 });
      return { ids: plan.map(c => c.id).sort(), expected, straight: (found.tools || []).find(t => t.id === "plan.straightenWall") };
    });
    assert.deepEqual(out.ids, out.expected, "every routed action is registered");
    assert.ok(out.straight, "the agent finds plan.straightenWall");
    assert.notEqual(out.straight.label.en, "straightenWall", "labelled from its button");
    assert.deepEqual(out.straight.prerequisites, ["a selected wall"]);
  } finally { await page.close(); }
});

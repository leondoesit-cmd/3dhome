import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { ACTION_DOMAINS, READ_ONLY_ACTIONS, describePlannerActions, plannerActionCapability } from "../js/ui/action_metadata.js";

const read = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
const files = ["selection", "wall", "file", "view", "opening"].map((n) => `js/ui/${n}_actions.js`);
const sources = await Promise.all(files.map(read));
const runAction = await read("js/ui/run_action.js");

// RUN_X_ACTIONS = new Set([ "a", "b", ... ]) in the handler files
const sets = {};
for (const src of sources) {
  for (const m of src.matchAll(/export const (RUN_[A-Z_]+_ACTIONS) = new Set\(\[([\s\S]*?)\]\)/g)) {
    sets[m[1]] = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  }
}
// the order runAction tests them in
const routed = [...runAction.matchAll(/if \((RUN_[A-Z_]+_ACTIONS)\.has\(act\)\)/g)].map((m) => m[1]);

test("all routed actions and ribbon commands have an explicit project permission", async () => {
  const { ACTION_ACCESS } = await import("../js/ui/action_metadata.js");
  const pro = (await read("js/pro_actions.js")).split("export const PRO_ACTIONS = {")[1];
  const commands = [...pro.matchAll(/^  (\w+)(?:[:,])/gm)].map(match => "pro:" + match[1]);
  const expected = new Set([...Object.values(sets).flat(), ...commands, "rotStep15", "rotStep45", "rotStep90"]);
  assert.deepEqual(new Set(ACTION_ACCESS.keys()), expected);
  for (const act of ["lang", "walk", "view3d", "selectLayoutSet", "pro:daylightMap"])
    assert.equal(ACTION_ACCESS.get(act), "display");
  for (const act of ["reset", "addFloor", "frameReset", "pro:dimension", "pro:wallDemolish"])
    assert.equal(ACTION_ACCESS.get(act), "edit");
});

test("every Set runAction routes has a domain description, in routing order", () => {
  assert.ok(routed.length >= 10, routed.join());
  assert.deepEqual(Object.keys(ACTION_DOMAINS), routed, "ACTION_DOMAINS follows runAction's order");
  routed.forEach((name) => assert.ok(sets[name], name + " was read from its handler file"));
});

test("each routed action is described once, with its domain and needs", () => {
  const described = describePlannerActions(sets);
  const all = new Set(Object.values(sets).flat());
  assert.equal(described.length, all.size);
  const wall = described.find((d) => d.act === "straightenWall");
  assert.equal(wall.domain, "wall");
  assert.match(wall.needs, /wall/);
});

test("the planner registry contains the union of the dispatcher's action sets", async () => {
  const registry = new URL("../js/ui/action_registry.js", import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const path = "js/ui/" + specifier.slice(2);
      const index = files.indexOf(path);
      if (context.parentURL !== registry || index < 0) return nextResolve(specifier, context);
      // Supply the real routing sets without booting the browser UI in Node.
      const declarations = Object.entries(sets).filter(([name]) => sources[index].includes("export const " + name + " ="))
        .map(([name, values]) => `export const ${name} = new Set(${JSON.stringify(values)});`).join("\n");
      return { url: "data:text/javascript," + encodeURIComponent(declarations), shortCircuit: true };
    },
  });
  try {
    const { registerPlannerActions } = await import(registry);
    const expected = new Set(routed.flatMap((name) => sets[name].map((act) => "plan." + act)));
    const registered = registerPlannerActions(null).map(({ id }) => id);
    assert.deepEqual(new Set(registered), expected);
  } finally { hooks.deregister(); }
});

test("prerequisites and effects describe each action independently of viewer access", () => {
  const descriptions = new Map(describePlannerActions(sets).map((meta) => [meta.act, meta]));
  const cap = (act) => plannerActionCapability(descriptions.get(act), { label: "L", location: "toolbar" });
  assert.deepEqual(cap("addFloor").prerequisites, []);
  assert.equal(cap("addFloor").availableWhen, "always");
  assert.deepEqual(cap("addFloor").effects, ["adds a floor and switches to it"]);
  assert.equal(cap("addFloor").reversible, true);
  assert.deepEqual(cap("clearCache").effects, ["deletes the application caches and reloads the page"]);
  assert.equal(cap("clearCache").reversible, false);
  assert.deepEqual(cap("png2d").effects, []);
  assert.deepEqual(cap("agent").effects, []);
  assert.equal(descriptions.get("png2d").viewerAllowed, true);
  assert.equal(descriptions.get("agent").viewerAllowed, false);
  assert.equal(descriptions.get("clearCache").viewerAllowed, false);
  assert.equal(cap("conFlip").availableWhen, "with a selected dimension");
  assert.deepEqual(cap("addWallDoor").prerequisites, ["a selected wall"]);
  assert.equal(cap("straightenWall").location, "Planner › toolbar");
  assert.ok(READ_ONLY_ACTIONS.includes("png3d"));
  assert.match(runAction, /READ_ONLY_ACTIONS\.indexOf\(act\) < 0/, "runAction reads the same viewer list");
});

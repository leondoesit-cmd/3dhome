// Hostile-parameter sweep (after SolidCraft's hostile_params_never_panic):
// every JSON-parameter planner command, every documented parameter, junk
// values. A command may refuse (ok:false) but must never throw, and a plan it
// accepts must carry only finite numbers, so junk can never reach the model.
import { rememberPreset } from "../js/catalog/placing.js";
import test from "node:test";
import assert from "node:assert/strict";
import { PLANNER_COMMANDS, PLANNER_COMMAND_PARAMETERS, prepareCommand, executeCommand } from "../js/commands/index.js";

const JUNK = [NaN, Infinity, -Infinity, -1e12, 1e12, 0, -1, "", "abc", null, undefined, {}, [], [1, 2], { x: NaN, z: 1 }, true];
const catalog = { chair: { w: 48, d: 52, h: 86 }, table: { w: 120, d: 80, h: 75 } };

function freshEnv() {
  const state = { nodes: [], walls: [], openings: [], items: [], roomMeta: {}, idc: 1, sel: null, tool: "select" };
  let version = 1, snapshot = null;
  const history = {
    current: () => version,
    begin: () => { snapshot = structuredClone(state); return { version }; },
    commit: () => { snapshot = null; version += 1; },
    abort: () => { Object.keys(state).forEach(key => delete state[key]); Object.assign(state, snapshot); snapshot = null; },
  };
  return { domain: "planner", state, history, version: { current: () => version }, itemCatalog: catalog, services: { presentCommandResult() {} } };
}

function nonFinitePath(value, path = "plan", seen = new Set()) {
  if (typeof value === "number") return Number.isFinite(value) ? null : path;
  if (!value || typeof value !== "object" || seen.has(value)) return null;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    const hit = nonFinitePath(child, path + "." + key, seen);
    if (hit) return hit;
  }
  return null;
}

rememberPreset("p_hostile", { type: "chair", size: { w: 50, d: 55 } });
// A scene the commands can act on: a room, a door host and a chair.
function sceneEnv() {
  const env = freshEnv();
  const room = executeCommand(PLANNER_COMMANDS["room.create"], { from: { x: 0, z: 0 }, to: { x: 400, z: 300 } }, env);
  const placed = executeCommand(PLANNER_COMMANDS["item.place"], { type: "chair", x: 200, z: 150 }, env);
  return { env, ready: room.ok !== false && placed.ok !== false };
}

function validParams(id, state) {
  const wall = state.walls[0], item = state.items[0];
  return {
    "opening.place": { wallId: wall && wall.id, type: "door", s: 100 },
    "wall.draw": { from: { x: 500, z: 0 }, to: { x: 800, z: 0 } },
    "item.place": { type: "table", x: 120, z: 120 },
    "item.duplicate": { sourceIds: [item && item.id] },
    "item.move": { itemId: item && item.id, x: 150, z: 150 },
    "item.replace": { itemId: item && item.id, productId: "p_hostile" },
    "room.create": { from: { x: 600, z: 400 }, to: { x: 900, z: 700 } },
    "room.resize": { roomKey: state.walls.map(w => w.id).join(","), deltaWidth: 30 },
    "room.stamp": { preset: "bedroom", x: 1200, z: 1200, dock: false },
  }[id];
}

test("the sweep has a scene to act on", () => {
  const { env, ready } = sceneEnv();
  assert.equal(ready, true);
  assert.ok(env.state.walls.length >= 4 && env.state.items.length === 1);
});

for (const id of Object.keys(PLANNER_COMMANDS)) {
  test(`${id}: junk in any parameter is refused or yields a plan of finite numbers, never a throw`, () => {
    const keys = Object.keys(PLANNER_COMMAND_PARAMETERS[id]?.properties || {});
    assert.ok(keys.length > 0);
    let accepted = 0, refused = 0;
    for (const key of keys) for (const junk of JUNK) {
      const { env } = sceneEnv();
      const params = { ...validParams(id, env.state), [key]: junk };
      let prepared;
      assert.doesNotThrow(() => { prepared = prepareCommand(PLANNER_COMMANDS[id], params, env); }, `${id}.${key} = ${String(junk)}`);
      assert.ok(prepared && typeof prepared.ok === "boolean");
      if (!prepared.ok) { refused += 1; assert.ok(prepared.reason || prepared.code || prepared.error, `${id}.${key}: a refusal says why`); continue; }
      accepted += 1;
      const bad = nonFinitePath(prepared.plan);
      assert.equal(bad, null, `${id}.${key} = ${String(junk)} put a non-finite number in ${bad}`);
    }
    assert.ok(refused > 0, "some junk is refused");
    assert.ok(accepted + refused === keys.length * JUNK.length);
  });
}

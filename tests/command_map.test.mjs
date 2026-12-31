import test from "node:test";
import assert from "node:assert/strict";
import { proTools } from "../js/pro_catalog.js";
import { plannerCommandManifest } from "../js/commands/index.js";
import { EFFECTS, bindEffect, chooseCommand, commandMap, decisionExamples, decisionSchema, failureStep, listCommandMap } from "../js/agent/command_map.js";

const pieces = ["Sofa", "Chair", "Dining table", "Double bed", "Wardrobe", "ספה", "כיסא", "שולחן", "מיטה", "ארון"];
const state = { domain: "planner", workspace: { role: "owner" }, counts: { walls: 4, items: 3 }, selection: null };
const choose = (text, o = {}) => chooseCommand(text, { state, pieces, ...o });

test("every catalogue tool and every model command has one complete record", () => {
  const map = commandMap(), ids = new Set(map.map((r) => r.id));
  assert.equal(ids.size, map.length);
  for (const tool of proTools()) assert.ok(ids.has(tool.editor + "/" + tool.bind), tool.bind);
  for (const command of plannerCommandManifest()) assert.ok(ids.has(command.id), command.id);
  for (const r of map) {
    assert.ok(r.title.en && r.title.he && EFFECTS[r.effect] && ["agent", "user"].includes(r.runBy), r.id);
    if (r.agentCommand) assert.ok(ids.has(r.agentCommand), r.id);
  }
});

test("every refusal of a model command has a next step", () => {
  for (const command of plannerCommandManifest()) for (const code of command.failureCodes) assert.doesNotMatch(failureStep(code).say, /Report the refusal/, code);
});

test("an agent only prepares what the user can undo and confirms", () => {
  for (const r of commandMap()) if (r.runBy === "agent") assert.ok(r.confirm && r.reversible && r.risk === 2, r.id);
  assert.equal(bindEffect("act:newPlan"), "remove");
  assert.equal(bindEffect("act:somethingNew"), "edit", "an unknown tool is never taken for a harmless one");
});

test("requests in English and Hebrew find their command", () => {
  for (const [text, id, decision] of [
    ["add a sofa to the living room", "item.place", "act"], ["move the table 30 cm left", "item.move", "act"], ["put the sofa against the wall", "item.snap", "act"],
    ["draw a wall 4 m long", "wall.draw", "act"], ["add a window", "opening.place", "act"], ["duplicate the chair", "item.duplicate", "act"], ["replace the sofa with a real product", "item.replace", "act"], ["החלף את הספה במוצר מהקטלוג", "item.replace", "act"], ["create a room 4 by 3 m", "room.create", "act"],
    ["הוסף דלת לקיר", "opening.place", "act"], ["הזז את השולחן 30 ס״מ", "item.move", "act"], ["הצמד את הארון לקיר", "item.snap", "act"], ["שים מיטה בחדר השינה", "item.place", "act"],
    ["export ifc", "plan/pro:ifc", "guide"], ["mirror the plan", "plan/pro:planTransform", "guide"], ["add a bedroom", "room.stamp", "guide"],
    ["make the kitchen 3 by 4", "room.resize", "act"], ["move the kitchen's right wall 30 cm out", "room.resize", "act"],
    ["תרחיב את המטבח ב-30 סמ", "room.resize", "act"],
  ]) {
    const r = choose(text);
    assert.deepEqual([r.candidates[0]?.id, r.decision], [id, decision], text);
  }
});

test("the name of a tool finds that tool", () => {
  const map = new Map(commandMap().map((r) => [r.id, r])), examples = decisionExamples();
  const hits = examples.filter((e) => {
    const best = choose(e.text, { state: { ...state, editor: map.get(e.command).editor } }).candidates[0];
    return best && (best.id === e.command || best.title.en === map.get(e.command).title.en || best.agentCommand === e.command);
  });
  assert.ok(hits.length / examples.length > 0.97, hits.length + " of " + examples.length);
});

test("what is missing is asked for, not guessed", () => {
  const window = choose("add a window", { params: { type: "window" } }).candidates[0];
  assert.deepEqual(window.missing.map((m) => m.name), ["wallId", "s"]);
  assert.equal(window.missing[0].tool, "query_objects");
  const empty = { ...state, counts: { walls: 0, items: 0 } };
  assert.equal(choose("add a window", { state: empty }).decision, "blocked");
  assert.equal(choose("align left").decision, "blocked");
  assert.equal(choose("draw a wall", { state: { ...state, workspace: { role: "viewer" } } }).decision, "blocked");
  assert.equal(choose("make coffee").decision, "unclear");
  assert.equal(choose("").decision, "unclear");
});

test("the map can be filtered and paged, and the schema fits the common tool formats", () => {
  const first = listCommandMap({ editor: "model", limit: 10 }), next = listCommandMap({ editor: "model", limit: 10, offset: first.nextOffset });
  assert.equal(first.commands.length, 10);
  assert.notEqual(first.commands[0].id, next.commands[0].id);
  assert.deepEqual(listCommandMap({ id: "wall.draw" }).commands.map((c) => c.id), ["wall.draw"]);
  assert.ok(listCommandMap({ query: "door" }).commands.some((c) => c.id === "opening.place"));
  const schema = decisionSchema();
  assert.equal(schema.properties.command.enum.length, commandMap().length + 1);
  assert.deepEqual(decisionSchema("mcp").inputSchema, schema);
  assert.deepEqual(decisionSchema("openai").function.parameters, schema);
  assert.deepEqual(decisionSchema("anthropic").input_schema, schema);
});

import test from "node:test";
import assert from "node:assert/strict";
import { rankChoices, readDecision } from "../js/agent/decision_model.js";
import { createDecisionTokenizer } from "../js/agent/decision_tokenizer.js";

const about = { temperature: 2, heads: { cmd: ["item.move", "__none"], wall: ["-", "left"], side: ["-", "left"], face: ["-", "west"], dir: ["-", "up"], open: ["-", "door"], room: ["-", "kitchen"], type: ["-", "sofa"] } };
const scores = (item, extra) => ({ cmd: [4, 0], wall: [1, 0], side: [1, 0], face: [1, 0], dir: [0, 1], open: [1, 0], room: [1, 0], type: [1, 0], item, ref: [0, 0, 0, 9], ...extra });
const two = [{ id: 11, name: "Sofa" }, { id: 12, name: "Desk" }];

test("a decision names the piece, and leaves unsaid choices empty", () => {
  const d = readDecision(scores([0, 5, 0, 0]), about, two, -1);
  assert.equal(d.command, "item.move"); assert.equal(d.item, 12); assert.equal(d.ref, null); assert.equal(d.dir, "up"); assert.equal(d.wall, null);
});
test("'this' is the selected piece, or a question when nothing is selected", () => {
  assert.equal(readDecision(scores([0, 0, 5, 0]), about, two, 0).item, 11);
  assert.equal(readDecision(scores([0, 0, 5, 0]), about, two, -1).item, "?");
});
test("two pieces with one name are a question", () => {
  assert.equal(readDecision(scores([5, 0, 0, 0]), about, [{ id: 1, name: "Chair" }, { id: 2, name: "Chair" }], -1).item, "?");
});
test("temperature lowers confidence without changing the order", () => {
  const cold = rankChoices([3, 1], ["a", "b"], 1), warm = rankChoices([3, 1], ["a", "b"], 2);
  assert.equal(warm[0].id, "a"); assert.ok(warm[0].p < cold[0].p);
});
test("tokenizer: lowest list position merges first; unknown letters fall back to bytes; marks point at their token", () => {
  const encode = createDecisionTokenizer(["<bos>", "<eos>", "<unk>", "\n", "<0xC3>", "<0xA9>", "▁", "a", "b", "▁a", "ab"]);
  assert.deepEqual(encode("ab\na é", [2, 4]), { ids: [0, 9, 8, 3, 9, 6, 4, 5, 1], ends: [2, 4] });
});

test("tools of the other editors are never offered in the planner", () => {
  const more = { ...about, heads: { ...about.heads, cmd: ["model/mcmd:helix", "item.move", "cab/act:save"] } };
  assert.deepEqual(readDecision(scores([5, 0, 0, 0], { cmd: [9, 1, 8] }), more, two, -1).commands.map(c => c.id), ["item.move"]);
});

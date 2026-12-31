import test from "node:test";
import assert from "node:assert/strict";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { runInNewContext } from "node:vm";

const source = sourceFunctionText(moduleSource("js/studio_shell.js"), "undoWords");
const words = runInNewContext(`(${source.replace(/^export /, "")})`, { getLang: () => "en", NAMED: 3 });
const wall = n => ({ kind: "wall", id: "wall:" + n, label: "Wall " + n });
const plain = v => v && v.text.replace(/[\u2066-\u2069]/g, "");

test("walls and groups are named, one small edit is not", () => {
  assert.match(plain(words({ exact: true, changed: [1, 2, 3, 4].map(wall) })), /Wall 3, Wall 4/);
  assert.equal(plain(words({ exact: true, changed: [1, 2, 3, 4, 5].map(wall) })), "Undone: Wall 1, Wall 2, Wall 3 and 2 more. The plan is as it was before this step.");
  assert.equal(words({ exact: true, changed: [{ kind: "item", id: "item:1", label: "Sofa" }] }), null);
});

test("the message says which kind of step was taken back", () => {
  const one = change => plain(words({ exact: true, changed: [{ ...wall(7), change }] }));
  assert.match(one("add"), /^Undone: added Wall 7\./);
  assert.match(one("edit"), /^Undone: change to Wall 7\./);
  assert.match(one("del"), /^Undone: deleted Wall 7\./);
  assert.match(plain(words({ exact: true, changed: [{ ...wall(1), change: "add" }, { ...wall(2), change: "edit" }] })), /^Undone: Wall 1, Wall 2\./);
});

test("an inexact Undo is an error alone, and promises nothing in a shared plan", () => {
  const summary = { exact: false, changed: [wall(1)] };
  assert.equal(words(summary).error, true);
  assert.equal(plain(words(summary, true)), "Undone: Wall 1.");
});

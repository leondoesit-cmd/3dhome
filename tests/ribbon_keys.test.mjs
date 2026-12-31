import test from "node:test";
import assert from "node:assert/strict";
import { keepOneStop, toolbarStep } from "../js/ribbon_keys.js";

test("arrows step through a tool row and wrap; Hebrew direction swaps left and right", () => {
  assert.equal(toolbarStep("ArrowRight", 0, 5), 1);
  assert.equal(toolbarStep("ArrowRight", 4, 5), 0);
  assert.equal(toolbarStep("ArrowLeft", 0, 5), 4);
  assert.equal(toolbarStep("ArrowRight", 2, 5, true), 1);
  assert.equal(toolbarStep("ArrowLeft", 2, 5, true), 3);
  assert.equal(toolbarStep("Home", 3, 5), 0);
  assert.equal(toolbarStep("End", 1, 5), 4);
  assert.equal(toolbarStep("Enter", 1, 5), -1);
  assert.equal(toolbarStep("ArrowRight", 0, 0), -1);
});

test("a tool row is one Tab stop, and keeps one when the current tool goes away", () => {
  const tools = Array.from({ length: 4 }, () => ({ tabIndex: 0, dataset: {} }));
  const stops = () => tools.map((tool) => tool.tabIndex);
  keepOneStop(tools);
  assert.deepEqual(stops(), [0, -1, -1, -1]);
  keepOneStop(tools.slice(1), tools);
  assert.deepEqual(stops(), [-1, 0, -1, -1], "the first tool was switched off");
  keepOneStop(tools);
  assert.deepEqual(stops(), [-1, 0, -1, -1], "the stop stays where it is");
  assert.equal(keepOneStop([], tools), null);
});

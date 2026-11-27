import assert from "node:assert/strict";
import test from "node:test";
import { createHistory } from "../model/history.js";
import { setToken } from "../model/ops.js";
import { createRenderer } from "../runtime/render.js";
import { treeDropTarget } from "../editor/drag.js";
import { moduleSource } from "../../tests/helpers/module_source.mjs";
import { sourceFunctionText } from "../../tests/helpers/source_function.mjs";

test("jumping up several steps remembers the complete redo branch", () => {
  const h = createHistory({doc: {}});
  const root = h.id;
  h.apply("first", {value: 1});
  h.apply("second", {value: 2});
  const tip = h.id;
  h.jump(root);
  h.apply("sibling", {value: 3});
  h.jump(tip);
  h.jump(root);
  assert.deepEqual(h.redo(), {value: 1});
  assert.deepEqual(h.redo(), {value: 2});
});

test("resuming a tagged edit at a fork preserves the ancestor", () => {
  const h = createHistory({doc: {}});
  h.apply("resize", {width: 20}, "drag");
  const ancestor = h.id;
  h.apply("next", {width: 30});
  h.jump(ancestor);
  h.apply("resize", {width: 40}, "drag");
  assert.notEqual(h.id, ancestor);
  assert.deepEqual(h.undo(), {width: 20});
});

test("variant token no-ops preserve identity and the last removal restores inheritance", () => {
  const doc = {variants: {phone: {}}, overrides: {tokens: {ink: "blue"}}};
  const write = (doc, name, value) => setToken(doc, {variant: "phone", name, value});
  assert.equal(write(doc, "ink", "blue"), doc);
  assert.equal(write(doc, "absent", null), doc);
  assert.equal(write(doc, "ink", null), doc, "clearing the sole inherited token still inherits it");
  const red = write(doc, "ink", "red");
  assert.equal(write(red, "ink", "red"), red);
  assert.equal(write(red, "ink", null).variants.phone.tokens, null);
});

test("updating an adopted group retains its claim until its element changes", () => {
  function element() {
    const attrs = new Map();
    return {
      getAttribute: key => attrs.get(key), removeAttribute: key => attrs.delete(key),
      setAttribute: (key, value) => attrs.set(key, value),
      style: {removeProperty() {}},
      insertBefore(child) { this.firstChild = this.firstElementChild = child; },
    };
  }
  const mount = element();
  let host = element();
  const events = [];
  const renderer = createRenderer({ mount, slots: {names: () => []},
    adopter: {claim: el => events.push(["claim", el]), release: el => events.push(["release", el])} });
  const group = {type: "group", id: "tools", entry: {adopt: () => host}};
  const layout = {tree: {id: "root", type: "bar", children: [group]}};
  renderer.update(layout);
  renderer.update(layout);
  assert.deepEqual(events, [["claim", host]]);
  const old = host;
  host = element();
  renderer.update(layout);
  assert.deepEqual(events, [["claim", old], ["release", old], ["claim", host]]);
});

test("tree drag dwell follows its current target and cancellation never moves a node", t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const source = moduleSource("uikit/editor/tree.js");
  const handlers = ["onTreePointerMove", "onTreePointerUp"].map(name => sourceFunctionText(source, name)).join("\n");
  const classList = {add() {}, remove() {}};
  let measurements = 0;
  const rows = ["drag", "one", "two"].map((id, i) => ({
    dataset: {nodeId: id}, classList, getAttribute: () => "1",
    closest() { return this; },
    getBoundingClientRect() {
      measurements++;
      return {top: i * 40 + 50, bottom: i * 40 + 90, left: 0, width: 60, height: 40};
    },
  }));
  const doc = {elementFromPoint: (_x,y) => rows[Math.floor((y - 50) / 40)]};
  const list = {classList, contains: el => rows.includes(el), querySelectorAll: () => rows, querySelector: () => rows[0],
    getBoundingClientRect: () => ({top: 0, bottom: 300})};
  const collapsed = new Set(["one", "two"]);
  const moves = [];
  const ctx = {nodeFor: () => ({children: []}), command: (...args) => moves.push(args)};
  const drag = new Function("treeDropTarget", "doc", "list", "collapsed", "ctx", "rowEl", `
    let treeDrag = {active:true, pointerId:1, id:"drag", rowEl}, dwellTimer = null;
    function clearDropIndicators() {} function renderCurrent() {}
    ${handlers}
    return {move:onTreePointerMove, finish:onTreePointerUp, current:() => treeDrag};
  `)(treeDropTarget, doc, list, collapsed, ctx, rows[0]);
  const move = y => drag.move({pointerId: 1, clientX: 30, clientY: y});
  move(110);
  assert.equal(measurements, 1);
  t.mock.timers.tick(400);
  move(150);
  t.mock.timers.tick(400);
  assert.deepEqual([...collapsed], ["one", "two"]);
  t.mock.timers.tick(200);
  assert.deepEqual([...collapsed], ["one"]);
  move(110);
  drag.finish({pointerId: 2, type: "pointercancel"});
  assert.ok(drag.current());
  drag.finish({pointerId: 1, type: "pointercancel"});
  t.mock.timers.tick(600);
  assert.equal(drag.current(), null);
  assert.deepEqual([...collapsed], ["one"]);
  assert.deepEqual(moves, []);
});

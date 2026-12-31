import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

const chrome = await findChrome();
const browserTest = chrome ? {timeout: 120000} : {skip: "Chrome unavailable"};

async function openSketch(sketch) {
  const page = await openPage({width: 1440, height: 1000, lang: "en"});
  try {
    await page.eval(async (initial) => {
      const {E, openModeler} = await import("/js/modeler.js");
      const {editSketchFromHistory} = await import("/js/modeler/tree_assembly.js");
      const {setMode} = await import("/js/modeler/library_io.js");
      const {addSketch} = await import("/js/sketch_solver.js");
      openModeler(null, {key: "sketch_review_tools", name: "Sketch review", parts: []}, null);
      setMode("2d");
      const live = E.def.sketches?.[0] || addSketch(E.def, "top", 0);
      Object.assign(live, initial);
      editSketchFromHistory(live);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }, sketch);
  } catch (error) {
    await page.close();
    throw error;
  }
  return page;
}

test("conflict review previews geometry and applies an undoable reference dimension", browserTest, async () => {
  const page = await openSketch({
    points: [{id: "from", x: 0, y: 0, fixed: true}, {id: "to", x: 10, y: 0}],
    entities: [{id: "line", type: "line", a: "from", b: "to"}],
    constraints: [{id: "short", type: "distance", entity: "line", value: 10},
      {id: "long", type: "distance", entity: "line", value: 15}],
  });
  try {
    const result = await page.eval(async () => {
      const {E} = await import("/js/modeler.js");
      const {doUndo} = await import("/js/modeler/document_history.js");
      const pane = document.querySelector("[data-sketch-conflict-review]");
      pane.querySelector("[data-conflict-select]").click();
      const selected = E.ssel.map((item) => item.id);
      const live = E.def.sketches[0];
      const before = JSON.stringify(live);
      pane.querySelector("[data-conflict-ref-id=short]").click();
      pane.querySelector("[data-conflict-preview]").click();
      const unchanged = JSON.stringify(live) === before;
      const apply = pane.querySelector("[data-conflict-apply]");
      const available = !apply.disabled;
      apply.click();
      const reference = live.constraints.find((constraint) => constraint.id === "short");
      const committed = {driven: reference.driven, value: reference.value, status: E.solveInfo.status};
      const mobility = document.querySelector("#mdStatus [data-sketch-mobility]");
      mobility.click();
      const movementShown = mobility.getAttribute("aria-pressed") === "true";
      doUndo();
      const restored = E.def.sketches[0].constraints.find((constraint) => constraint.id === "short");
      return {selected, unchanged, available, committed, movementShown, restored: [!!restored.driven, restored.value]};
    });
    assert.deepEqual(result.selected, ["line"]);
    assert.equal(result.unchanged, true);
    assert.equal(result.available, true);
    assert.equal(result.committed.driven, true);
    assert.ok(Math.abs(result.committed.value - 15) < 1e-7);
    assert.equal(result.committed.status, "under-constrained");
    assert.equal(result.movementShown, true);
    assert.deepEqual(result.restored, [false, 10]);
  } finally {
    await page.close();
  }
});

test("cycling two endpoints places the selected snap and leaves keyboard navigation available in Select", browserTest, async () => {
  const page = await openSketch({points: [], entities: [], constraints: []});
  try {
    const result = await page.eval(async () => {
      const {E, refreshAll} = await import("/js/modeler.js");
      const {toPx, toUV} = await import("/js/modeler/document_history.js");
      const {setTool} = await import("/js/modeler/sketch_workflow.js");
      const live = E.def.sketches[0];
      const origin = toPx(0, 0);
      const first = toUV(origin.x + 140, origin.y + 70);
      const second = toUV(origin.x + 146, origin.y + 70);
      live.points.push({id: "first", x: first.u, y: first.v}, {id: "second", x: second.u, y: second.v});
      live.entities.push({id: "firstMark", type: "point", p: "first"}, {id: "secondMark", type: "point", p: "second"});
      refreshAll();
      setTool("sketchpoint", true);
      const canvas = document.querySelector("#mdCanvas");
      const rect = canvas.getBoundingClientRect();
      const at = toPx(first.u, first.v);
      const pointer = {bubbles: true, button: 0, pointerId: 1, pointerType: "mouse",
        clientX: rect.left + at.x, clientY: rect.top + at.y};
      canvas.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 0}));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const caption = () => document.querySelector("[data-sketch-snap-label]").textContent;
      const firstLabel = caption();
      const press = (key) => !window.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
      const cycled = press("]");
      const secondLabel = caption();
      canvas.dispatchEvent(new PointerEvent("pointerdown", {...pointer, buttons: 1}));
      canvas.dispatchEvent(new PointerEvent("pointerup", {...pointer, buttons: 0}));
      const placed = live.points.find((point) => point.id !== "first" && point.id !== "second");
      setTool("select", true);
      return {firstLabel, secondLabel, cycled, idleKeyConsumed: press("]"), placed,
        expected: {x: second.u, y: second.v}};
    });
    assert.match(result.firstLabel, /Endpoint.*1\/2/);
    assert.match(result.secondLabel, /Endpoint.*2\/2/);
    assert.equal(result.cycled, true);
    assert.equal(result.idleKeyConsumed, false);
    assert.ok(Math.hypot(result.placed.x - result.expected.x, result.placed.y - result.expected.y) < 1e-7);
  } finally {
    await page.close();
  }
});

test("formula inputs navigate across sketches and the tangent flip is undoable", browserTest, async () => {
  const page = await openSketch({
    points: [{id: "a", x: 0, y: 0, fixed: true}, {id: "b", x: 10, y: 0}],
    entities: [{id: "edge", type: "line", a: "a", b: "b"}],
    constraints: [{id: "width", type: "distance", entity: "edge", name: "Span", value: 10}],
  });
  try {
    const result = await page.eval(async () => {
      const {E, refreshAll} = await import("/js/modeler.js");
      const {doUndo} = await import("/js/modeler/document_history.js");
      const {resolveSketch} = await import("/js/modeler/sketch_entities.js");
      const {editSketchFromHistory} = await import("/js/modeler/tree_assembly.js");
      const {addSketch} = await import("/js/sketch_solver.js");
      const source = E.def.sketches[0];
      const target = addSketch(E.def, "top", 0, "Tangent profile");
      target.points = [{id: "l", x: 0, y: 0, fixed: true}, {id: "r", x: 10, y: 0, fixed: true}, {id: "c", x: 5, y: 2}];
      target.entities = [{id: "axis", type: "line", a: "l", b: "r"}, {id: "round", type: "circle", c: "c", r: 2}];
      target.constraints = [{id: "radius", type: "radius", entity: "round", name: "ComputedRadius", value: 2, expr: "Span / 5"},
        {id: "tangent", type: "tangent", a: "axis", b: "round"}];
      editSketchFromHistory(target);
      resolveSketch(false);
      refreshAll();
      document.querySelector("[data-equation-inspect=radius]").click();
      const jump = document.querySelector("[data-equation-source=Span]");
      const inputText = jump.parentElement.textContent;
      jump.click();
      await new Promise(requestAnimationFrame);
      const navigated = E.def.activeSketch === source.id;
      const highlighted = !!document.querySelector("[data-equation-dimension=width][data-equation-active-source]");
      const focused = document.activeElement.closest("[data-equation-dimension=width]") != null;
      editSketchFromHistory(target);
      const before = target.constraints[1].tangentSide;
      document.querySelector("[data-tangent-flip=tangent]").click();
      const flipped = {side: target.constraints[1].tangentSide, y: target.points[2].y};
      doUndo();
      const restored = E.def.sketches.find((sketch) => sketch.id === target.id);
      return {inputText, navigated, highlighted, focused, before, flipped, restored: {side: restored.constraints[1].tangentSide, y: restored.points[2].y}};
    });
    assert.match(result.inputText, /Span = /);
    assert.equal(result.navigated, true, JSON.stringify(result));
    assert.equal(result.highlighted, true, JSON.stringify(result));
    assert.equal(result.flipped.side, -result.before);
    assert.ok(result.flipped.y < -1.99);
    assert.equal(result.restored.side, result.before);
    assert.ok(result.restored.y > 1.99);
  } finally {
    await page.close();
  }
});

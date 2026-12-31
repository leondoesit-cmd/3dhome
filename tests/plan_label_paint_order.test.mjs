/* A plan label is a pill with text on it. Room stamps are painted with
   globalCompositeOperation = "destination-over" (under the HUD), where a later
   draw lands BEHIND an earlier one: the text must then be drawn first, or the
   opaque pill hides it and the plan shows blank capsules.

   label() and planPill() run here against a recording context, with the
   plan's coordinate helpers stubbed. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = readFileSync(new URL("../js/plan2d/constraints.js", import.meta.url), "utf8");

function sandbox(composite) {
  const ops = [];
  const pc = {
    globalCompositeOperation: composite,
    globalAlpha: 1,
    shadowBlur: 0,
    measureText: text => ({ width: String(text).length * 7 }),
    fill() { ops.push({ op: "fill", shadow: this.shadowBlur > 0 }); },
    stroke() { ops.push({ op: "stroke" }); },
    fillText(text) { ops.push({ op: "text", text }); },
  };
  for (const name of ["save", "restore", "beginPath", "roundRect", "translate", "rotate"]) pc[name] = () => {};
  const context = vm.createContext({
    pc,
    PLAN_LABEL_FONT: "sans-serif",
    planRotRad: () => 0,
    rotatePx: (x, y) => ({ x, y }),
    unrotatePx: (x, y) => ({ x, y }),
    sx: v => v,
    sz: v => v,
    planLabelBoxes: [],
    placePlanLabel: (x, y) => ({ x, y }),
  });
  vm.runInContext(
    sourceFunctionText(source, "planPill") + "\n" + sourceFunctionText(source, "label"), context);
  return { ops, label: context.label };
}

function paint(composite) {
  const { ops, label } = sandbox(composite);
  label(100, 100, "Kitchen", "#33312c", true, { dx: 0, dy: 0, fixed: true });
  return ops;
}

test("a label painted normally lays its pill down before the text", () => {
  const ops = paint("source-over");
  const text = ops.findIndex(o => o.op === "text");
  const lastFill = ops.map(o => o.op).lastIndexOf("fill");
  assert.ok(text >= 0 && lastFill >= 0, "label draws a pill and its text");
  assert.ok(lastFill < text, "pill first, text on top");
});

test("a label painted under existing content draws its text before the pill", () => {
  const ops = paint("destination-over");
  const text = ops.findIndex(o => o.op === "text");
  const firstFill = ops.findIndex(o => o.op === "fill");
  assert.ok(text >= 0 && firstFill >= 0, "label draws a pill and its text");
  assert.ok(text < firstFill, "text first, so the pill lands behind it");
});

test("under existing content the pill's shadow is laid last, beneath the fill", () => {
  const fills = paint("destination-over").filter(o => o.op === "fill");
  assert.equal(fills.length, 2, "a plain fill, then the shadowed one beneath it");
  assert.equal(fills[0].shadow, false, "the visible fill carries no shadow");
  assert.equal(fills[1].shadow, true, "the shadow comes from the last draw, under everything");
});

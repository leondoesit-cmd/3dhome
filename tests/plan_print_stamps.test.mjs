// Print CSS hides the HUD canvas, so a printed plan must get its room stamps on
// the model canvas. Runs finishPlanPaint against recording contexts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = readFileSync(new URL("../js/plan2d.js", import.meta.url), "utf8");

function paintedOn(printing) {
  const painted = [];
  const context = name => ({ name, save() {}, restore() {}, globalCompositeOperation: "source-over" });
  const sandbox = {
    mc: context("model"), hc: context("hud"), pc: null, printing,
    afterRender: [], isPresentation: () => false, pushPlan: () => false,
    band: (_name, draw) => draw(),
    drawRoomLabels: () => painted.push([sandbox.pc.name, sandbox.pc.globalCompositeOperation]),
  };
  vm.createContext(sandbox);
  vm.runInContext(sourceFunctionText(source, "finishPlanPaint") +
    "\nfinishPlanPaint({ rooms: [], paintKey: 1, hid: {} });", sandbox);
  return painted;
}

test("on screen the stamps paint under the HUD chrome", () => {
  assert.deepEqual(paintedOn(false), [["hud", "destination-over"]]);
});

test("while printing the stamps paint over the model canvas", () => {
  assert.deepEqual(paintedOn(true), [["model", "source-over"]]);
});

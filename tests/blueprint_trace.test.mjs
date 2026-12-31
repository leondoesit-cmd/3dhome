import test from "node:test";
import assert from "node:assert/strict";

import {
  blueprintBounds,
  calibrationScale,
  makeBlueprintReference,
  normalizeBlueprintReference,
  pixelToWorld,
} from "../js/blueprint_trace.js";

const raster = {
  dataUrl: "data:image/jpeg;base64,AA==",
  width: 1000,
  height: 700,
  sourceType: "image",
};

test("two-point calibration converts pixels to centimeters", () => {
  assert.equal(calibrationScale({ x: 20, y: 10 }, { x: 220, y: 10 }, 400), 2);
  assert.equal(calibrationScale({ x: 0, y: 0 }, { x: 0, y: 0 }, 400), null);
  assert.equal(calibrationScale({ x: 0, y: 0 }, { x: 100, y: 0 }, -1), null);
});

test("straightening rotates the picked calibration segment to world X", () => {
  const ref = makeBlueprintReference(
    raster,
    { x: 200, y: 100 },
    { x: 200, y: 300 },
    400,
    true,
    "plan.pdf",
  );
  const a = pixelToWorld(ref, ref.calibration.p1);
  const b = pixelToWorld(ref, ref.calibration.p2);
  assert.ok(Math.abs(a.z - b.z) < 1e-9);
  assert.ok(Math.abs(Math.hypot(b.x - a.x, b.z - a.z) - 400) < 1e-9);
  assert.deepEqual(ref.guidePoints, [a, b]);
});

test("blueprint bounds include all corners after calibration rotation", () => {
  const ref = makeBlueprintReference(
    raster,
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    Math.SQRT2 * 100,
    true,
  );
  const bounds = blueprintBounds(ref);
  assert.ok(bounds.w > 1199 && bounds.w < 1203);
  assert.ok(bounds.d > 1199 && bounds.d < 1203);
  assert.equal(bounds.cx, 0);
  assert.equal(bounds.cz, 0);
});

test("saved references are sanitized before use", () => {
  assert.equal(normalizeBlueprintReference({}), null);
  const ref = normalizeBlueprintReference({
    dataUrl: raster.dataUrl,
    width: 100,
    height: 80,
    cmPerPx: 2,
    opacity: 9,
    visible: false,
  });
  assert.equal(ref.opacity, 1);
  assert.equal(ref.visible, false);
});

import { packSheet, unpackSheet } from "../js/blueprint_trace.js";
import { encodeSheet } from "../js/plan_recog/page_underlay.js";

test("a saved PDF sheet has one image and both file layouts reopen with a complete floor", () => {
  const sheet = {...raster, sourceType: "pdf", cmPerPx: 2};
  const scene = {blueprintTrace: {...sheet}};
  const data = {blueprintTrace: sheet, workspace: {activeFloor: "a", floors: [{id: "a", scene}]}};
  const json = JSON.stringify(packSheet(data));
  assert.equal(json.split(sheet.dataUrl).length, 2);
  assert.equal(scene.blueprintTrace.dataUrl, sheet.dataUrl);
  for (const file of [JSON.parse(json), structuredClone(data)]) {
    const opened = unpackSheet(file.blueprintTrace, file.workspace);
    assert.equal(opened.dataUrl, sheet.dataUrl);
    assert.equal(file.workspace.floors[0].scene.blueprintTrace.dataUrl, sheet.dataUrl);
  }
});

test("sheet encoding tries quality before reducing dimensions", t => {
  const calls = [];
  const canvas = () => ({
    width: 2000, height: 1000,
    getContext: () => ({drawImage() {}}),
    toDataURL(type, quality) {
      calls.push([this.width, quality]);
      return "a".repeat(this.width < 2000 || quality < 0.4 ? 590000 : 610000);
    },
  });
  assert.equal(encodeSheet(canvas()).width, 2000);
  assert.deepEqual(calls.map(c => c[1]), [0.72, 0.6, 0.48, 0.36]);
  calls.length = 0;
  const large = canvas();
  large.toDataURL = (_, q) => { calls.push(q); return "a".repeat(610000); };
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  globalThis.document = {createElement: canvas};
  const smaller = encodeSheet(large);
  assert.deepEqual(calls, [0.72, 0.6, 0.48, 0.36, 0.24, [1600, 0.72]]);
  assert.equal(smaller.width, 1600);
  assert.equal(smaller.height, 800);
  assert.ok(smaller.dataUrl.length <= 600000);
});

import { S, syncProjectRole, installPlannerHistory } from "../js/state.js";
import { syncBlueprintTraceControls } from "../js/blueprint_trace.js";

test("reference toolbar checks current permissions and records only removal", t => {
  const controls = new Map();
  const bar = {
    closest:()=>null,
    addEventListener(type,fn) { this[type] = fn; },
    querySelector(key) {
      if (!controls.has(key)) controls.set(key, {
        style:{}, setAttribute(){}, querySelector:()=>({}),
        addEventListener(type,fn) { this[type] = fn; },
      });
      return controls.get(key);
    },
  };
  const host = {appendChild(){}};
  globalThis.document = {
    body:{dataset:{}}, documentElement:{dataset:{}},
    getElementById:id=>id === "bp-trace-controls" ? bar : host,
  };
  t.after(()=> {
    delete globalThis.document;
    S.workspace.role = "owner";
    installPlannerHistory(null);
  });
  const steps = [];
  installPlannerHistory(()=>steps.push(S.blueprintTrace));
  S.blueprintTrace = normalizeBlueprintReference({...raster,cmPerPx:1});
  syncBlueprintTraceControls();
  const click = action => bar.click({target:{closest:()=>({getAttribute:()=>action})}});
  S.workspace.role = "viewer";
  click("remove");
  assert.ok(S.blueprintTrace);
  syncProjectRole();
  assert.equal(bar.querySelector('[data-bptrace="remove"]').disabled,true);
  click("visible");
  bar.querySelector('input[type="range"]').input();
  assert.equal(steps.length,0);
  S.workspace.role = "editor";
  syncProjectRole();
  click("remove");
  assert.equal(steps.length,1);
  assert.ok(steps[0]);
  assert.equal(S.blueprintTrace,null);
});

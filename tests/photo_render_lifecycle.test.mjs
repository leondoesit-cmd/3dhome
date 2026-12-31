import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { moduleSource } from "./helpers/module_source.mjs";

function photoHarness() {
  const jobs = [], paints = [];
  class Worker {
    constructor(url) { this.url = url; jobs.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
  }
  const context = vm.createContext({
    Worker, performance: { now: () => 0 }, navigator: { hardwareConcurrency: 3 },
    extractPTScene: () => ({ camera: { aspect: 1 } }), has3D: () => true, t: key => key,
    currentLens: () => ({ aperture: 0 }), getLang: () => "",
  });
  vm.runInContext(moduleSource("js/photomode.js").replace(/^import .*;$/gm, "").replace(/^export /gm, ""), context);
  Object.assign(context, {
    RES: { tiny: { h: 2 } }, qSel: { value: "tiny" }, aspectSel: { value: "1" },
    canvas: { style: {}, getContext: () => ({
      createImageData: () => ({ data: new Uint8ClampedArray(16) }),
      putImageData: image => paints.push(Array.from(image.data)),
    }) },
    progEl: {}, dnEl: { value: "40" }, sppEl: { value: "40" },
    overlay: { focus() {}, classList: { add() {}, remove() {}, contains: () => true } },
    syncBatch() {}, showPreview() {},
  });
  context.start();
  function report(worker, y0) {
    worker.onmessage({ data: { type: "pass", buf: new Float32Array(6).fill(1), pass: 20, y0, step: 2, nRows: 1 } });
  }
  return { context, jobs, paints, report };
}

test("denoise waits for every band and discards replies after reopen or restart", () => {
  const { context, jobs, paints, report } = photoHarness();
  report(jobs[0], 0);
  assert.equal(context.minPass(), 0);
  context.paintAll(true);
  assert.equal(jobs.length, 2);
  report(jobs[1], 1);
  assert.equal(context.minPass(), 20);
  const filter = jobs[2];
  assert.equal(filter.url, "js/photo_denoise.js");
  context.openPhotoMode();
  assert.ok(filter.terminated);
  const count = paints.length;
  filter.onmessage({ data: new Float32Array(12) });
  report(jobs[0], 0);
  assert.equal(paints.length, count);
  context.start();
  filter.onmessage({ data: new Float32Array(12) });
  report(jobs[1], 1);
  assert.equal(context.minPass(), 0);
  assert.equal(paints.length, count + 1);
});

test("the denoise worker smooths similar pixels while preserving sky boundaries", () => {
  let result;
  const self = { postMessage(frame, transfer) { result = frame; assert.equal(transfer[0], frame.buffer); } };
  vm.runInNewContext(moduleSource("js/photo_denoise.js"), { self });
  const hdr = Float32Array.from([0,0,0, 0.2,0.2,0.2, 1,1,1]);
  const nrm = Float32Array.from([0,1,0, 0,1,0, 0,0,0]);
  self.onmessage({ data: { W: 3, H: 1, hdr, alb: new Float32Array(9), nrm, amount: 0.5 } });
  assert.ok(result[0] > 0 && result[0] < 0.1);
  assert.ok(result[3] > 0.1 && result[3] < 0.2);
  assert.equal(result[6], 1);
});

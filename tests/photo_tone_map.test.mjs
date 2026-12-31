import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { toneMapRows } from "../js/photomode/tone_map.js";
import { moduleSource } from "./helpers/module_source.mjs";

const samples = Float32Array.of(
  -2, -0.05, -0, 0, 1e-7, 0.001, 0.018, 0.18, 0.5,
  1, 2.5, 8, 64, 10_000, 3.4e38, NaN, Infinity, -Infinity,
);

function oldToneMap(data, src, width, y0, y1, exposure, sliderValue) {
  function aces(x) {
    const brightness = (parseInt(sliderValue, 10) || 100) / 100;
    x *= exposure * brightness;
    const r = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    return r < 0 ? 0 : r > 1 ? 1 : r;
  }
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 3;
      const di = (y * width + x) * 4;
      data[di] = (255 * Math.pow(aces(src[si]), 1 / 2.2)) | 0;
      data[di + 1] = (255 * Math.pow(aces(src[si + 1]), 1 / 2.2)) | 0;
      data[di + 2] = (255 * Math.pow(aces(src[si + 2]), 1 / 2.2)) | 0;
      data[di + 3] = 255;
    }
  }
}

function loadPhotoMode(globals) {
  const context = vm.createContext(globals);
  const source = moduleSource("js/photomode.js");
  vm.runInContext(source.replace(/^import .*;$/gm, "").replace(/^export /gm, ""), context);
  return context;
}

test("tone mapping preserves the old RGBA bytes across HDR values and exposure settings", () => {
  const width = samples.length / 3;
  const hdr = new Float32Array(samples.length * 3);
  hdr.set(samples, samples.length);
  for (const exposure of [0.125, 1, 1.37, 4]) {
    for (const sliderValue of ["20", "65", "100", "250"]) {
      const expected = new Uint8ClampedArray(width * 3 * 4).fill(42);
      const actual = expected.slice();
      oldToneMap(expected, hdr, width, 1, 2, exposure, sliderValue);
      toneMapRows(hdr, actual, width, 1, 2, exposure * (Number(sliderValue) / 100));
      assert.deepEqual(actual, expected, `exposure=${exposure}, slider=${sliderValue}`);
    }
  }
});

test("each paint reads the brightness slider once and uses its current value for the whole frame", () => {
  const width = 3, height = 2, exposure = 1.37;
  const image = { data: new Uint8ClampedArray(width * height * 4) };
  const photo = loadPhotoMode({});
  let reads = 0;
  let sliderValue = "20";
  Object.assign(photo, {
    W: width, H: height, img: image, exposure,
    ctx: { putImageData() {} },
    exEl: { get value() { reads++; return sliderValue; } },
  });
  for (const value of ["20", "250"]) {
    sliderValue = value;
    reads = 0;
    photo.paintRows(samples, 0, height);
    assert.equal(reads, 1);
    const expected = new Uint8ClampedArray(image.data.length);
    oldToneMap(expected, samples, width, 0, height, exposure, sliderValue);
    assert.deepEqual(image.data, expected);
  }
});

test("worker passes share a repaint cooldown measured from the end of each raw paint", () => {
  let now = 1_000;
  const workers = [], paintStarts = [];
  class Worker {
    constructor() { workers.push(this); }
    postMessage() {}
  }
  const photo = loadPhotoMode({
    Worker, performance: { now: () => now }, navigator: { hardwareConcurrency: 17 },
    extractPTScene: () => ({ camera: { aspect: 1 } }), t: key => key, currentLens: () => ({ aperture: 0 }),
  });
  Object.assign(photo, {
    RES: { tiny: { h: 16 } }, qSel: { value: "tiny" }, aspectSel: { value: "1" },
    progEl: {}, dnEl: { value: "0" }, sppEl: { value: "40" },
    canvas: { style: {}, getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData(...args) {
        if (args.length === 3) return;
        paintStarts.push(now);
        now += 500;
      },
    }) },
  });
  photo.start();
  assert.equal(workers.length, 16);

  const buf = new Float32Array(16 * 3).fill(1);
  function report(y0) {
    workers[y0].onmessage({ data: { type: "pass", buf, pass: 1, y0, step: 16, nRows: 1 } });
  }
  report(0);
  for (let y0 = 1; y0 < workers.length; y0++) report(y0);
  now += 350;
  report(1);
  assert.deepEqual(paintStarts, [1_000]);
  now += 1;
  report(2);
  assert.deepEqual(paintStarts, [1_000, 1_851]);

  photo.paintAll(false);
  report(3);
  assert.deepEqual(paintStarts, [1_000, 1_851, 2_351]);
});

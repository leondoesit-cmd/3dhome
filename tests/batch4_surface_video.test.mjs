import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { S } from "../js/state.js";
import { hitSlabOpening } from "../js/slab_openings.js";
import { getTexturePresetBumpUrl, createBumpMapFromImage } from "../js/textures.js";
import { captureTextureMisses, matchesTextureRefresh } from "../js/texture_dependencies.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

test("eraser margin follows both edges of a rotated slab opening", () => {
  const opening = { x: 100, z: 30, w: 80, d: 20, rot: 45 };
  S.slabOpenings = [opening];
  function hit(x, z, pad) {
    return hitSlabOpening(100 + (x - z) * Math.SQRT1_2, 30 + (x + z) * Math.SQRT1_2, pad);
  }
  assert.equal(hit(42, 12, 4), opening);
  assert.equal(hit(42, 12, 0), null);
  assert.equal(hit(42, 15, 4), null);
});

test("baked furniture roughness uses the part finish before maps overwrite it", () => {
  const source = sourceFunctionText(moduleSource("js/primitives.js"), "applyDetail");
  const detail = new Function("pbrEntryFor", "pbrTextures", "worldUVs", "applyPbrMaps", "grainPlace", "GRAINED",
    source + "\nreturn applyDetail;")(() => ({ rough: [0.4, 0.8] }), () => true, () => {}, m => { m.roughness = 1; }, () => null, {});
  for (const rough of [undefined, 0.45]) {
    const material = { roughness: 0.55 };
    detail(material, {}, 0, { pbr: "steel", rough }, 0);
    assert.ok(Math.abs(material.roughness - (rough ?? 0.55) / 0.6) < 1e-12);
  }
});

test("generated bump maps report their own texture dependency and coalesce loads", t => {
  const images = [], ready = new Set();
  globalThis.window = { dispatchEvent: event => ready.add(event.detail.textureKey) };
  globalThis.Image = class { constructor() { images.push(this); } };
  const pixels = () => ({ data: new Uint8ClampedArray(256 * 256 * 4) });
  globalThis.document = { createElement: () => ({
    toDataURL: () => "bump-result",
    getContext: () => ({ drawImage() {}, putImageData() {}, getImageData: pixels, createImageData: pixels }),
  }) };
  t.after(() => { delete globalThis.Image; delete globalThis.document; delete globalThis.window; });
  const url = "https://example.invalid/wood-floor.jpg";
  S.dirty3D = S.repaint3D = false;
  const requested = captureTextureMisses(() => getTexturePresetBumpUrl(url));
  assert.equal(requested.result, null);
  assert.equal(getTexturePresetBumpUrl(url), null);
  let result;
  createBumpMapFromImage(url, value => { result = value; });
  assert.equal(images.length, 1);
  images[0].onload();
  assert.equal(result, "bump-result");
  assert.equal(getTexturePresetBumpUrl(url), result);
  assert.equal(matchesTextureRefresh(requested.keys, ready), true);
  assert.equal(S.dirty3D, false);
  const missing = url + "?missing";
  assert.equal(getTexturePresetBumpUrl(missing), null);
  images[1].onerror();
  assert.equal(getTexturePresetBumpUrl(missing), null);
  assert.equal(images.length, 2);
  assert.equal(ready.size, 1);
});

test("video export completes each transition, names MP4 downloads and stops capture tracks", async () => {
  // Inject the recorder, canvas and clock at the browser boundary.
  const source = readFileSync(new URL("../js/video_studio.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace(/^export /gm, "");
  let stopped = 0, download;
  const stream = { getTracks: () => [{ stop() { stopped++; } }] };
  const document = {
    getElementById: () => null,
    createElement: tag => tag === "canvas" ? { getContext: () => ({}), captureStream: () => stream } :
      { click() { download = this.download; } },
    body: { appendChild() {}, removeChild() {} },
  };
  class Recorder {
    static isTypeSupported(type) { return type === "video/mp4"; }
    constructor(stream, options) { this.mimeType = options.mimeType; }
    start() {}
    stop() { this.onstop(); }
  }
  const VideoStudio = new Function("MediaRecorder", "document", "setTimeout", source + "\nreturn VideoStudio;")(
    Recorder, document, fn => fn());
  const studio = new VideoStudio();
  studio.addFrame({ src: "first" });
  studio.addFrame({ src: "second" });
  const samples = [];
  studio.renderCurrent = ctx => { if (ctx) samples.push(studio.transitionProgress); };
  const blob = await studio.exportVideo();
  assert.equal(blob.type, "video/mp4");
  assert.match(download, /\.mp4$/);
  assert.deepEqual(samples, [0, 0, 0.5, 1, 0, 0, 0.5, 1]);
  assert.equal(stopped, 1);
  studio.renderCurrent = () => { throw Error("drawing failed"); };
  await assert.rejects(studio.exportVideo(), /drawing failed/);
  assert.equal(stopped, 2);
});

test("adding shots and toggling playback retain existing timeline thumbnails", () => {
  function element() {
    return {
      dataset: {}, children: [],
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children.length = 0; },
      addEventListener() {},
    };
  }
  const timeline = element();
  const studio = { frames: [], currentIndex: 0, isPlaying: false };
  const document = { createElement: element, getElementById: () => null };
  const body = sourceFunctionText(moduleSource("js/video_studio.js"), "updateTimeline");
  const update = new Function("studio", "timelineStrip", "document", "scrubSlider", "playBtn", "t", "appendFrameCard",
    body + "\nreturn updateTimeline;")(studio, timeline, document, {}, {}, key => key,
    (strip, _studio, frame) => strip.appendChild({ src: frame.src }));
  studio.frames.push({ label: "one", src: "1.png" });
  update("append");
  const first = timeline.children[0];
  studio.frames.push({ label: "two", src: "2.png" });
  update("append");
  studio.isPlaying = true;
  update("playback");
  assert.equal(timeline.children.length, 2);
  assert.equal(timeline.children[0], first);
  assert.equal(timeline.children[1].src, "2.png");
});

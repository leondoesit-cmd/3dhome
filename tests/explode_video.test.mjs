import test from "node:test";
import assert from "node:assert/strict";
import { boxFitDistance, recordVideo, videoProgress, videoType, withWebmDuration } from "../js/core/explode_video.js";

function fakeEnv({ supported = ["video/webm"], frameCost = 0, fail = false } = {}) {
  let clock = 0;
  const log = { stopped: 0, tracks: 0 };
  class MediaRecorder {
    static isTypeSupported(type) { return supported.includes(type); }
    constructor(stream, options) { this.mimeType = options.mimeType; this.state = "inactive"; log.options = options; }
    start() { this.state = "recording"; queueMicrotask(() => this.onstart?.()); if (fail) setTimeout(() => this.onerror?.({ error: new Error("encoder died") }), 0); }
    stop() { this.state = "inactive"; log.stopped++; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["film"]) }); this.onstop?.(); }); }
  }
  class HTMLCanvasElement { captureStream() { return { getTracks: () => [{ stop: () => log.tracks++ }] }; } }
  const canvas = Object.assign(new HTMLCanvasElement(), { width: 64, height: 36 });
  return { log, canvas, env: { MediaRecorder, HTMLCanvasElement, now: () => clock, wait: async ms => { await new Promise(setImmediate); if (ms < 1500) clock += Math.max(ms, frameCost); } } };
}

test("the film starts and ends on a still and moves one way in between", () => {
  assert.equal(videoProgress("explode", 5, 0), 0);
  assert.equal(videoProgress("explode", 5, .5), 0);
  assert.equal(videoProgress("explode", 5, 5), 1);
  assert.equal(videoProgress("collapse", 5, 0), 1);
  assert.equal(videoProgress("collapse", 5, 5), 0);
  const both = Array.from({ length: 101 }, (_, i) => videoProgress("both", 10, i / 10));
  assert.equal(both[0], 0);
  assert.equal(both[100], 0);
  assert.equal(both[50], 1);
  const top = both.lastIndexOf(1);
  assert.ok(both.slice(0, 51).every((value, i, all) => !i || value >= all[i - 1]) && both.slice(top).every((value, i, all) => !i || value <= all[i - 1]));
  assert.ok(both.every((value, i) => !i || Math.abs(value - both[i - 1]) < .05), "no jump in the middle");
});

test("the container is chosen from what the browser can record, or nothing", () => {
  assert.equal(videoType(fakeEnv({ supported: ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"] }).env), "video/webm;codecs=vp8");
  assert.equal(videoType(fakeEnv({ supported: [] }).env), "");
  assert.equal(videoType({}), "");
  assert.equal(videoType({ MediaRecorder: fakeEnv().env.MediaRecorder }), "", "no canvas capture");
});

test("a recording lasts the asked time on a fast and on a slow computer", async () => {
  for (const frameCost of [0, 400]) {
    const { env, canvas, log } = fakeEnv({ frameCost }), drawn = [];
    const blob = await recordVideo({ canvas, env, motion: "explode", seconds: 2, type: "video/webm", draw: progress => drawn.push(progress) });
    assert.equal(await blob.text(), "film");
    assert.equal(drawn[0], 0);
    assert.equal(drawn.at(-1), 1);
    assert.ok(frameCost ? drawn.length < 10 : drawn.length > 55 && drawn.length < 66, String(drawn.length));
    assert.deepEqual([log.stopped, log.tracks], [2, 1]);
  }
});

test("Cancel, a failing encoder and a failing frame all release the recorder", async () => {
  const cancel = new AbortController(), a = fakeEnv();
  let frames = 0;
  assert.equal(await recordVideo({ canvas: a.canvas, env: a.env, motion: "both", seconds: 60, type: "video/webm", signal: cancel.signal, draw: () => { if (++frames === 5) cancel.abort(); } }), null);
  assert.equal(frames, 5);
  assert.deepEqual([a.log.stopped, a.log.tracks], [2, 1]);
  const b = fakeEnv({ fail: true });
  await assert.rejects(recordVideo({ canvas: b.canvas, env: b.env, motion: "explode", seconds: 60, type: "video/webm", draw() {} }), /encoder died/);
  assert.equal(b.log.tracks, 1);
  const c = fakeEnv();
  let n = 0;
  await assert.rejects(recordVideo({ canvas: c.canvas, env: c.env, motion: "explode", seconds: 60, type: "video/webm", draw() { if (++n === 3) throw new Error("lost view"); } }), /lost view/);
  assert.deepEqual([c.log.stopped, c.log.tracks], [2, 1]);
});

test("the camera stands just far enough for the box from its own direction", () => {
  const box = { x0: -10, x1: 10, y0: 0, y1: 2, z0: -1, z1: 1 }, lens = { fov: 90, aspect: 2, margin: 1 };
  assert.ok(Math.abs(boxFitDistance(box, { az: 0, el: 0, ...lens }) - 6) < 1e-9, "10 wide at twice the width, plus the near face");
  assert.ok(Math.abs(boxFitDistance(box, { az: Math.PI / 2, el: 0, ...lens }) - 11) < 1e-9, "end on");
});

test("the length is written into a live WebM and anything else is left alone", () => {
  const scale = [0x2A, 0xD7, 0xB1, 0x83, 0x0F, 0x42, 0x40], cluster = [0x1F, 0x43, 0xB6, 0x75, 0xFF, 1, 2, 3];
  const film = Uint8Array.from([0x1A, 0x45, 0xDF, 0xA3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x01, 255, 255, 255, 255, 255, 255, 255, 0x15, 0x49, 0xA9, 0x66, 0x80 | scale.length, ...scale, ...cluster]);
  const out = withWebmDuration(film, 2500), at = 17;
  assert.deepEqual([...out.slice(0, at + 4)], [...film.slice(0, at + 4)]);
  assert.deepEqual([...out.slice(at + 4, at + 12)], [1, 0, 0, 0, 0, 0, 0, scale.length + 11]);
  assert.deepEqual([...out.slice(at + 12, at + 19)], scale);
  assert.deepEqual([...out.slice(at + 19, at + 22)], [0x44, 0x89, 0x88]);
  assert.equal(new DataView(out.buffer).getFloat64(at + 22), 2500);
  assert.deepEqual([...out.slice(at + 30)], cluster);
  assert.equal(withWebmDuration(out, 9), out, "already has a length");
  const other = Uint8Array.from([1, 2, 3, 4]);
  assert.equal(withWebmDuration(other, 9), other);
});

/* The presentation-plan picture queue's pure parts (js/plan_sprite_batch.js):
   docs/perf_review_fixes.md 1.1, 1.2, 3.1 and the input-stop rule. */
import test from "node:test";
import assert from "node:assert/strict";
import { pickBatch, storeCounted, trimCounted, quietStep, INPUT_QUIET_MS, MAX_PICTURE_WAIT_MS, fingerprint } from "../js/plan_sprite_batch.js";

const req = (key, pri, id) => ({ key, pri, it: { id } });

test("N requests for one picture produce one bake, and every item gets it", () => {
  const q = new Map();
  for (let i = 1; i <= 6; i++) q.set("chair" + i, req("K-chair", 100 + i, "chair" + i));
  q.set("sofa", req("K-sofa", 50, "sofa"));
  const batch = pickBatch(q, 4, () => false);
  assert.deepEqual(batch.map((b) => b.req.key), ["K-chair", "K-sofa"], "one entry per key, priority order");
  assert.equal(batch[0].also.length, 5, "the other five chairs ride along");
  assert.deepEqual(new Set([batch[0].req, ...batch[0].also].map((r) => r.it.id)),
    new Set(["chair1", "chair2", "chair3", "chair4", "chair5", "chair6"]));
  assert.equal(q.size, 0);
});

test("a batch takes the highest priorities, leaves the rest, and pulls queued duplicates of its keys", () => {
  const q = new Map([["a", req("A", 9, "a")], ["b", req("B", 8, "b")], ["c", req("C", 7, "c")], ["a2", req("A", 1, "a2")]]);
  const batch = pickBatch(q, 2, () => false);
  assert.deepEqual(batch.map((b) => b.id), ["a", "b"]);
  assert.deepEqual(batch[0].also.map((r) => r.it.id), ["a2"], "the low-priority duplicate would only bake A again");
  assert.deepEqual([...q.keys()], ["c"]);
});

test("a key already cached is dropped, not baked", () => {
  const q = new Map([["a", req("A", 9, "a")], ["b", req("B", 8, "b")]]);
  const batch = pickBatch(q, 3, (k) => k === "A");
  assert.deepEqual(batch.map((b) => b.req.key), ["B"]);
  assert.equal(q.size, 0);
});

test("storing one key twice counts its pixels once", () => {
  const cache = new Map();
  let px = storeCounted(cache, "k", { px: 100 }, 0, 1e9);
  px = storeCounted(cache, "k", { px: 100 }, px, 1e9);
  assert.equal(px, 100);
  px = storeCounted(cache, "k", { px: 40 }, px, 1e9);
  assert.equal(px, 40, "a replacement of another size");
  assert.equal(cache.size, 1);
});

test("the cache evicts the oldest past the budget, keeps the newest, and the count matches", () => {
  const cache = new Map();
  let px = 0;
  for (const k of ["a", "b", "c"]) px = storeCounted(cache, k, { px: 100 }, px, 250);
  assert.deepEqual([...cache.keys()], ["b", "c"]);
  assert.equal(px, 200);
  px = storeCounted(cache, "b", { px: 100 }, px, 250); // b used again: now newest
  px = storeCounted(cache, "d", { px: 100 }, px, 250);
  assert.deepEqual([...cache.keys()], ["b", "d"]);
  assert.equal(px, [...cache.values()].reduce((s, v) => s + v.px, 0));
  px = storeCounted(cache, "huge", { px: 1000 }, px, 250);
  assert.deepEqual([...cache.keys()], ["huge"], "the newest stays even over budget");
  assert.equal(px, 1000);
});

test("capture pins can outlast the budget and are evictable after capture", () => {
  const cache = new Map(), pins = new Set(["chair", "table"]);
  const pinned = key => pins.has(key);
  let px = storeCounted(cache, "chair", { px: 70 }, 0, 100, null, pinned);
  px = storeCounted(cache, "unrelated", { px: 20 }, px, 100, null, pinned);
  px = storeCounted(cache, "table", { px: 70 }, px, 100, null, pinned);
  assert.deepEqual([...cache.keys()], ["chair", "table"]);
  assert.equal(px, 140);
  pins.clear();
  assert.equal(trimCounted(cache, px, 100, null, pinned), 70);
  assert.deepEqual([...cache.keys()], ["table"]);
});

test("background bakes wait for quiet input, urgent ones go at once", () => {
  assert.deepEqual(quietStep({ urgent: true, now: 100, lastInput: 99 }), { go: true });
  assert.deepEqual(quietStep({ urgent: false, now: 1000, lastInput: 800 }), { waitMs: INPUT_QUIET_MS - 200 });
  assert.deepEqual(quietStep({ urgent: false, now: 5000, lastInput: 800 }), { idle: true });
  assert.deepEqual(quietStep({ urgent: false, now: 5, lastInput: -Infinity }), { idle: true });
});

test("picture work after a drop waits for the final 3D settle frame", () => {
  const afterDrop = { lastInput: 800, lastPlannerFrame: 1050 };
  assert.deepEqual(quietStep({ ...afterDrop, now: 1090, pressed: true }), { waitMs: INPUT_QUIET_MS });
  assert.deepEqual(quietStep({ ...afterDrop, now: 1500 }), { waitMs: INPUT_QUIET_MS - 450 });
  assert.deepEqual(quietStep({ ...afterDrop, now: 1750 }), { idle: true });
  assert.deepEqual(quietStep({ ...afterDrop, now: 1750, lastPlannerFrame: 1730 }), { waitMs: INPUT_QUIET_MS - 20 });
});

test("a deadline allows one background slice through live frames after the settle frames", () => {
  const since = 1000, now = since + MAX_PICTURE_WAIT_MS;
  const live = { since, now, lastInput: since, lastPlannerFrame: now - 1 };
  assert.deepEqual(quietStep({ ...live, now: now - 2 }), { waitMs: 2 });
  assert.deepEqual(quietStep(live), { idle: true, bounded: true });
  assert.deepEqual(quietStep({ ...live, since: now }), { waitMs: INPUT_QUIET_MS - 1 });
  assert.deepEqual(quietStep({ ...live, itemHeld: true, urgent: true }), { waitMs: INPUT_QUIET_MS });
});

test("settling frames from passive redraws every 500 ms cannot extend the drop deadline", () => {
  const release = 1450;
  const state = { lastInput: release, since: 1200 };
  assert.deepEqual(quietStep({ ...state, now: release + 450, lastPlannerFrame: release + 400,
    lastSettleFrame: release + 400 }), { waitMs: 650 });
  for (const redraw of [3000, 6000, 60000]) {
    const now = release + redraw;
    assert.deepEqual(quietStep({ ...state, now, lastPlannerFrame: now - 32,
      lastSettleFrame: now - 32 }), { idle: true, bounded: true });
  }
});

test("the prewarm fingerprint moves with any item field and is stable otherwise", () => {
  const items = [{ id: 1, type: "sofa", x: 10.5, z: -3, w: 200, d: 90, finish: { color: "#aabbcc", parts: [1, 2] } },
    { id: 2, type: "chair", x: 0, z: 0, w: 50, d: 50 }];
  const base = fingerprint([items, 1.25, 2]);
  assert.equal(fingerprint([JSON.parse(JSON.stringify(items)), 1.25, 2]), base, "same content, other objects");
  const edits = [
    (a) => { a[0].x = 10.25; }, (a) => { a[0].finish.color = "#aabbcd"; }, (a) => { a[0].finish.parts.push(3); },
    (a) => { a[1].variant = "arm"; }, (a) => { a.pop(); }, (a) => { a[1].type = "stool"; }, (a) => { a[0].finish.parts[0] = 1.0000001; },
  ];
  for (const edit of edits) {
    const copy = JSON.parse(JSON.stringify(items));
    edit(copy);
    assert.notEqual(fingerprint([copy, 1.25, 2]), base, String(edit));
  }
  assert.notEqual(fingerprint([items, 1.3, 2]), base, "zoom");
  assert.notEqual(fingerprint([items, 1.25, 1]), base, "pixel ratio");
});

test("a height kept on disk is known at boot, before three has loaded (review 4.2)", async () => {
  const { knownVSpan, seedVSpan, vSpanKeyOf } = await import("../js/furniture_api.js");
  const { threeLoaded } = await import("../js/three_lazy.js");
  assert.equal(threeLoaded(), false);
  const sofa = { type: "sofa", w: 211, d: 93, h: 79 };
  assert.equal(knownVSpan(sofa), null);
  assert.equal(seedVSpan(vSpanKeyOf(sofa), { lo: 0, hi: 79.5 }), true);
  assert.deepEqual(knownVSpan(sofa), { lo: 0, hi: 79.5 });
});

test("the pump holds the renderer for pictures only while a batch bakes (review 4.1)", async () => {
  const { readFileSync } = await import("node:fs");
  const { stripComments } = await import("./source.mjs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const pump = sourceFunctionText(stripComments(readFileSync(new URL("../js/plan_sprites.js", import.meta.url), "utf8")), "pump");
  assert.match(pump, /setSpritesUrgent\(false\);\s*const slot = await quietSlot\(/);
  assert.match(pump, /setSpritesUrgent\(true\);[\s\S]*pickBatch\(queue, slot\.bounded \? 1 : batchSize,/);
  assert.match(pump, /batchSize = adaptBatch\(batchSize, \{ longTaskMs: sliceLongMs \}, top\);/);
});

test("the tile warm-up re-checks for a bake after its GPU drain, right before its readback", async () => {
  const { readFileSync } = await import("node:fs");
  const { stripComments } = await import("./source.mjs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const warm = sourceFunctionText(stripComments(readFileSync(new URL("../js/thumbs.js", import.meta.url), "utf8")), "warmOne");
  assert.match(warm, /await spritesFirst\(\);\s*const drained = gl\(\);\s*if \(drained\) await offscreenIdle\(drained\);\s*if \(!spritesBusy\(\) && !pictureIdleStep\(false, since\)\.waitMs\) break;/);
  // no await between that last check and the snap
  const after = warm.slice(warm.indexOf("g.root.add(model);"), warm.indexOf("capture = captureThumb(paintThumb(g, box))"));
  assert.doesNotMatch(after, /await /);
  assert.match(warm, /capture = captureThumb\(paintThumb\(g, box\)\);[\s\S]*g\.root\.remove\(model\);\s*}\s*const url = await capture;/);
});

test("background thumbnails wait for PNG encoding asynchronously", async () => {
  const { readFileSync } = await import("node:fs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const source = readFileSync(new URL("../js/thumbs.js", import.meta.url), "utf8");
  const capture = Function("FileReader", "return " + sourceFunctionText(source, "captureThumb"))(class {
    readAsDataURL(blob) {
      this.result = "data:" + blob.type + ";base64,cG5n";
      this.onload();
    }
  });
  let encode, complete = false;
  const png = capture({ toBlob: callback => { encode = callback; } }).then(result => {
    complete = true;
    return result;
  });
  await Promise.resolve();
  assert.equal(complete, false);
  encode({ type: "image/png" });
  assert.equal(await png, "data:image/png;base64,cG5n");
});

test("a library thumbnail waits for its shared custom finish to be decoded", async () => {
  const { readFileSync } = await import("node:fs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const { pictureMaterialLoads, quietPbrLoads } = await import("../js/pbr_material.js");
  const { loadCustomBitmap, usePendingBitmap } = await import("../js/primitives.js");
  const source = readFileSync(new URL("../js/thumbs.js", import.meta.url), "utf8");
  const remembered = [];
  let finish, builds = 0, drawn = 0, current;
  const texture = loadCustomBitmap({
    load(url, ready) {
      const bitmap = { image: null };
      finish = () => { bitmap.image = { url }; ready(bitmap); };
      return bitmap;
    },
  }, "fixture://library-finish.png");
  const slot = async () => {};
  const deps = {
    THREE: { Group: class {} }, pictureMaterialLoads, quietPbrLoads,
    keyOf: () => "fixture#same-key", cache: new Map(), FURN: { fixture: {} },
    entryOf: () => ({}), lookOf: () => null, plainType: type => type,
    buildItem(model) {
      builds++;
      if (!texture.image) usePendingBitmap(texture);
      model.textured = !!texture.image;
    },
    warmSince: 0, TEX_PX: 256, idleSlot: slot, pictureIdleStep: () => ({}),
    wait: () => new Promise(() => {}), boundsOf: () => ({}), clearGroup() {},
    shrinkAll: slot, useSmallTextures: () => [], fitSize: () => false, frame() {}, useRig() {},
    compilePictureModels: slot, offscreenIdle: slot, spritesFirst: slot, spritesBusy: () => false,
    gl: () => ({ root: { add(model) { current = model; }, remove() { current = null; } } }),
    paintThumb() { drawn++; return current.textured ? "textured" : "fallback"; },
    captureThumb: async pixels => pixels, remember: (key, pixels) => remembered.push([key, pixels]),
  };
  const warm = Function(...Object.keys(deps),
    [sourceFunctionText(source, "buildModel"), sourceFunctionText(source, "warmOne"), "return warmOne"].join("\n"))(...Object.values(deps));
  const pending = warm("fixture");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(builds, 1);
  assert.equal(drawn, 0);
  assert.deepEqual(remembered, []);
  finish();
  await pending;
  assert.equal(builds, 2);
  assert.equal(drawn, 1);
  assert.deepEqual(remembered, [["fixture#same-key", "textured"]]);
});

test("the tile warm-up honors a bounded slot even with a stream of 2 ms idle callbacks", async () => {
  const { readFileSync } = await import("node:fs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const src = readFileSync(new URL("../js/thumbs.js", import.meta.url), "utf8");
  const idleCallbacks = [], timers = [];
  let held = true;
  const idleSlot = Function("idle", "pictureIdleStep", "setTimeout", "return " + sourceFunctionText(src, "idleSlot"))(
    fn => idleCallbacks.push(fn), () => quietStep({ now: 4000, since: 1000, lastInput: 1000, lastPlannerFrame: 3999, itemHeld: held }),
    fn => timers.push(fn));
  let steps = 0;
  const ready = idleSlot(1000).then(() => { steps++; });
  const tinyIdle = { timeRemaining: () => 2, didTimeout: false };
  idleCallbacks.shift()(tinyIdle);
  assert.equal(steps, 0);
  assert.equal(timers.length, 1);
  held = false;
  timers.shift()();
  for (let i = 0; i < 5 && idleCallbacks.length; i++) idleCallbacks.shift()(tinyIdle);
  await Promise.resolve();
  assert.equal(steps, 1);
  await ready;
  assert.equal(idleCallbacks.length, 0);
});

test("2 ms thumbnail callbacks make progress at the request deadline without planner frames", async () => {
  const { readFileSync } = await import("node:fs");
  const { sourceFunctionText } = await import("./helpers/source_function.mjs");
  const src = readFileSync(new URL("../js/thumbs.js", import.meta.url), "utf8");
  const callbacks = [];
  let now = 1000, granted = false;
  const idleSlot = Function("idle", "pictureIdleStep", "return " + sourceFunctionText(src, "idleSlot"))(
    fn => callbacks.push(fn), (urgent, since) => quietStep({ urgent, since, now, lastInput: -Infinity }));
  const ready = idleSlot(now).then(() => { granted = true; });
  const tinyIdle = { timeRemaining: () => 2, didTimeout: false };
  for (; now < 1000 + MAX_PICTURE_WAIT_MS; now += 20) callbacks.shift()(tinyIdle);
  assert.equal(granted, false);
  callbacks.shift()(tinyIdle);
  await Promise.resolve();
  assert.equal(granted, true);
  await ready;
});
test("sprite disposal runs only for displaced images", () => {
  const cache = new Map(), removed = [];
  const dispose = (key, image) => removed.push([key, image]);
  const a = { px: 6 }, b = { px: 5 }, replacement = { px: 4 };
  let px = storeCounted(cache, "a", a, 0, 10, dispose);
  px = storeCounted(cache, "a", a, px, 10, dispose);
  px = storeCounted(cache, "b", b, px, 10, dispose);
  px = storeCounted(cache, "b", replacement, px, 10, dispose);
  assert.deepEqual(removed, [["a", a], ["b", b]]);
  assert.equal(px, 4);
});

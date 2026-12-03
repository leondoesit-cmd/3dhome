import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { adaptBatch, pickBudget } from "../js/device_budget.js";
import * as materials from "../js/pbr_material.js";
import { THREE } from "../js/three_lazy.js";
import { buildItemPicture } from "../js/furniture_api.js";
import { FURN } from "../js/furniture_models.js";
import { rebuildItem } from "../js/core/project.js";
import { applyTextureToMaterial, loadCustomBitmap } from "../js/primitives.js";
import { S } from "../js/state.js";

test("plan sprite discovery yields throughout a held item drag and resumes after release", () => {
  const source = readFileSync(new URL("../js/plan_sprite_prewarm.js", import.meta.url), "utf8");
  const run = sourceFunctionText(source, "runPrewarmPass");
  let held = true, scheduled, passes = 0;
  const prewarm = Function("itemTransformHeld", "prewarmPlanSprites", "isPresentation", "setTimeout", `
    let initialPrewarmPending = true, timer = 0;
    const SETTLE_MS = 800;
    ${run}
    return runPrewarmPass;
  `)(() => held, () => { passes++; }, () => false, callback => { scheduled = callback; return 1; });
  prewarm();
  for (let i = 0; i < 12; i++) scheduled();
  assert.equal(passes, 0);
  held = false;
  scheduled();
  assert.equal(passes, 1);
});

test("a cold plan finishes while unrelated planner bitmaps are still decoding", async t => {
  const src = readFileSync(new URL("../js/plan_sprites.js", import.meta.url), "utf8");
  let clock = 0, builds = 0;
  // Keep one real material triplet pending throughout the simulated dwell.
  // Its loader uses a manual completion callback in place of a decoder.
  const decodes = [];
  globalThis.document = {};
  THREE.TextureLoader = class {
    load(url, done) {
      const texture = { userData: {} };
      decodes.push(() => { texture.image = { url }; done(texture); });
      return texture;
    }
  };
  t.after(() => {
    decodes.forEach(finish => finish());
    delete THREE.TextureLoader;
    delete globalThis.document;
  });
  materials.pbrTextures({ id: "slow-hidden-wall" });
  assert.equal(decodes.length, 3);
  assert.ok(materials.pbrLoadsPending());
  const prepared = [];
  class Group {
    children = [];
    updateMatrixWorld() {}
  }
  const box = { min: { x: 0 }, max: { x: 10 }, isEmpty: () => false };
  const deps = {
    THREE: { Group, Box3: class { setFromObject() { return box; } } },
    now: () => clock, texPx: () => 256, LOAD_WAIT_MS: 3000,
    buildItemPicture(model) { builds++; clock += 3; model.children.push({}); },
    clearGroup(model) { model.children.length = 0; },
    pbrLoading: materials.pbrLoading,
    wait(ms) { clock += ms; return Promise.resolve(); },
    pictureMaterialLoads: materials.pictureMaterialLoads,
    shrinkAll: async () => {},
    spriteRect: () => ({ x0: 0, x1: 10, z0: 0, z1: 10 }),
    rememberVSpan() {}, vSpanKeyOf() {}, spanOfBox() {}, release: () => null,
  };
  const prepare = Function(...Object.keys(deps), "return " + sourceFunctionText(src, "prepare"))(...Object.values(deps));
  let batch = 4;
  while (prepared.length < 34 && clock < 3000) {
    let longest = 0;
    for (let i = 0; i < batch && prepared.length < 34 && clock < 3000; i++) {
      const p = await prepare({ w: 10, d: 10 }, 64);
      if (clock >= 3000) break;
      assert.equal(p.loading, null);
      prepared.push(p);
      longest = Math.max(longest, p.syncMs);
    }
    clock += 80; // shared compile and GPU drain
    batch = adaptBatch(batch, { longTaskMs: longest }, pickBudget({ cores: 16, bakeMs: longest }).bakesPerSlice);
  }
  assert.equal(prepared.length, 34, "every exact picture fits in the 3 s technical-plan wait");
  assert.equal(builds, 34);
  assert.ok(clock < 3000);
});

test("a failed custom bitmap settles only the picture that requested it", async t => {
  const originalLoader = THREE.TextureLoader, originalCache = S.customTexCache;
  let fail;
  THREE.TextureLoader = class {
    setCrossOrigin() {}
    load(url, onLoad, onProgress, onError) {
      fail = onError;
      return { image: null };
    }
  };
  S.customTexCache = {};
  t.after(() => { THREE.TextureLoader = originalLoader; S.customTexCache = originalCache; });
  const build = () => applyTextureToMaterial({}, { tex: "fixture://missing-color.png" }, 10, 10, 10);
  const loading = materials.pictureMaterialLoads(build);
  assert.ok(loading);
  assert.equal(materials.pictureMaterialLoads(() => {}), null);
  fail();
  assert.deepEqual(await loading, [false]);
  const failures = new Set();
  assert.equal(materials.pictureMaterialLoads(build, failures), null);
  assert.equal([...failures][0]?.failed, true, "a settled error remains visible to the next build");
});

test("cold technical prewarm drains shared pictures during short idle slots before the switch", async t => {
  // Use the real enqueue, key, scheduler, ready listener, pump and cache.
  // Substitute the asynchronous GPU backend and pixel readback in Node.
  const jobs = [], built = [], baked = [];
  let ready = false, requested = false, deviceLost = false;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "three" || name.startsWith("three/")) {
        const path = name === "three" ? "three.webgpu.js" : name.slice(6);
        return { url: new URL("../vendor/three/" + path, import.meta.url).href, shortCircuit: true };
      }
      return next(name, context);
    },
    load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith("/plan_sprites.js?cold")) return result;
      const source = Buffer.from(result.source).toString();
      return { ...result, source: source
        .replace("import { THREE }", "import { THREE as originalTHREE }")
        .replace("offscreenGL, offscreenDead, offscreenIdle", "offscreenGL as originalGL, offscreenDead as originalDead, offscreenIdle as originalIdle")
        .replace("setSpritesUrgent, compilePictureModels", "setSpritesUrgent, compilePictureModels as originalCompile")
        .replace('"./picture_idle.js"', '"./picture_idle.js?cold"')
        .replace(sourceFunctionText(source, "prepare"), "async function prepare(it, bucket, resume) { return globalThis.preparePicture(it, bucket, resume); }")
        .replace(sourceFunctionText(source, "setUp"), "function setUp() {}")
        .replace(sourceFunctionText(source, "fitCanvas"), "function fitCanvas() { return false; }")
        .replace(sourceFunctionText(source, "release"), "function release() {}")
        .replace(sourceFunctionText(source, "drawPrepared"), "function drawPrepared(g, p) { return globalThis.drawPicture(p); }") + `
          const THREE = { Group: class { add() {} remove() {} } };
          function offscreenGL() { return globalThis.getGL(); }
          function offscreenDead() { return globalThis.deviceLost(); }
          async function offscreenIdle() {}
          function compilePictureModels() { return globalThis.compilePictures(); }
          export { queue, cache, toPersist };
        ` };
    },
  });
  t.after(() => hooks.deregister());
  // Load the catalogue and other app dependencies before installing the mock DOM.
  await import("../js/plan_sprites.js");
  const { S } = await import("../js/state.js");
  S.planStyle = "technical";
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  document.getElementById = () => ({ getClientRects: () => [{}] });
  globalThis.getGL = () => { requested = true; return ready; };
  globalThis.deviceLost = () => deviceLost;
  globalThis.requestIdleCallback = fn => jobs.push(fn);
  globalThis.preparePicture = (it, bucket) => {
    built.push(it.type);
    return { it, bucket, model: { traverse() {} } };
  };
  globalThis.drawPicture = p => {
    baked.push(p.it.type);
    return { img: {}, px: 64, bucket: p.bucket };
  };
  globalThis.compilePictures = async () => {};
  t.after(() => {
    for (const k of ["window", "document", "getGL", "deviceLost", "requestIdleCallback", "preparePicture", "drawPicture", "compilePictures"]) delete globalThis[k];
  });
  const sprites = await import("../js/plan_sprites.js?cold");
  await new Promise(resolve => setImmediate(resolve)); // empty disk index
  const a = { id: 1, type: "chair", w: 42, d: 45, h: 92 }, b = { ...a, id: 2 };
  S.items = [a, b];
  for (const it of [a, b]) {
    sprites.itemSprite(it, 1, 1);
    sprites.prebakeSprite(it, 128);
  }
  const queuedKeys = sprites.queue.size, startedBeforeIdle = requested;
  ready = true;
  window.dispatchEvent(new Event("thumbsReady"));
  async function drainUntil(done) {
    for (let turn = 0; turn < 64 && !done(); turn++) {
      jobs.shift()?.({ timeRemaining: () => 2, didTimeout: false });
      await new Promise(resolve => setTimeout(resolve, 4));
    }
  }
  await drainUntil(() => sprites.cache.size === 2);
  assert.deepEqual({ queuedKeys, startedBeforeIdle, readyBeforeSwitch: sprites.cache.size, bakes: baked.length },
    { queuedKeys: 2, startedBeforeIdle: true, readyBeforeSwitch: 2, bakes: 2 });
  S.planStyle = "presentation";
  assert.equal(sprites.itemSprite(a, 1, 1)?.bucket, 64);
  assert.equal(sprites.itemSprite(a, 1, 1), sprites.itemSprite(b, 1, 1));
  assert.equal(sprites.queue.size, 0);
  const chair = sprites.itemSprite(a, 1, 1);
  const nextProjectItem = { ...a, type: "sofa", w: 180 };
  assert.equal(sprites.itemSprite(nextProjectItem, 1, 1, { noQueue: true }), null,
    "a different project may reuse a local item ID");
  a.w += 5;
  assert.equal(sprites.itemSprite(a, 1, 1, { noQueue: true }), chair,
    "resizing the original item can reuse its cached stand-in");

  S.items = [nextProjectItem];
  S.CW = S.CH = 200;
  S.OX = S.OY = 0;
  S.SC = 1;
  Object.assign(nextProjectItem, { x: 100, z: 100 });
  S.sel = { kind: "item", ref: nextProjectItem };
  S.action = "itemRotate";
  const pointer = type => window.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 }));
  pointer("pointerdown");
  sprites.itemSprite(nextProjectItem, 1, 1, { visible: true });
  const before = built.length;
  const resumed = jobs.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(built.length, before, "a visible item without any picture cannot start a bake mid-gesture");
  pointer("pointercancel");
  S.action = null;
  S.planStyle = "technical";
  assert.equal(await sprites.spritesSettled([nextProjectItem], 1, 1, 1000), true);
  await resumed;
  assert.equal(built.length, before + 1, "export demand resumes the bake after cancellation with the presentation view hidden");
  S.planStyle = "presentation";

  // A new project reuses the same item ID while the old item's batch is
  // parked after compile. It must not draw or publish the old picture.
  const oldItem = { ...nextProjectItem, type: "table", w: 81 };
  const newItem = { ...oldItem, type: "bed", w: 131 };
  let finishCompile, compiling = false;
  globalThis.compilePictures = () => new Promise(resolve => { finishCompile = resolve; compiling = true; });
  S.items = [oldItem];
  sprites.itemSprite(oldItem, 1, 1, { visible: true });
  await drainUntil(() => compiling);
  assert.equal(compiling, true);
  assert.equal(built.at(-1), "table");
  S.items = [newItem];
  sprites.retainSpriteRequests(S.items);
  globalThis.compilePictures = async () => {};
  sprites.itemSprite(newItem, 1, 1, { visible: true });
  finishCompile();
  await drainUntil(() => baked.includes("bed"));
  assert.equal(baked.includes("table"), false);
  assert.equal(baked.includes("bed"), true);
  assert.equal(sprites.itemSprite(oldItem, 1, 1, { noQueue: true }), null);

  // A real picture build resolves parameters for its clone. The live
  // record must survive both the first build and a resize during its wait.
  const type = "spriteResizeFixture";
  FURN[type] = { w: 65, d: 45, h: 75, build(group) { group.children.push({}); } };
  t.after(() => { delete FURN[type]; });
  const resized = { id: 101, type, w: 65, d: 45, h: 75, x: 100, z: 100, rot: 45 };
  S.items = [resized];
  rebuildItem(S, resized, FURN[type]);
  const originalRecord = S.parametric.runtime[resized.id];
  const realSource = readFileSync(new URL("../js/plan_sprites.js", import.meta.url), "utf8");
  let finishBitmap, checked = false, buildsOfClone = 0;
  const prepare = Function("THREE", "now", "texPx", "pictureMaterialLoads", "buildItemPicture",
    "wait", "LOAD_WAIT_MS", "release", "clearGroup", "return " + sourceFunctionText(realSource, "prepare"))(
    { Group: class { children = []; } }, () => 0, () => 256,
    build => {
      build();
      buildsOfClone++;
      return new Promise(resolve => { finishBitmap = resolve; });
    },
    buildItemPicture, () => new Promise(() => {}), 3000, () => null, model => { model.children.length = 0; });
  globalThis.preparePicture = async (it, bucket, resume) => {
    const picture = await prepare(it, bucket, resume);
    checked = true;
    return picture;
  };
  // Even if the clone's parameter cache misses, it must write to private
  // storage. Delete only the live derived entry, leaving its runtime intact.
  delete S.parametric.derived[resized.id];
  sprites.itemSprite(resized, 1, 1, { visible: true });
  await drainUntil(() => finishBitmap);
  assert.equal(typeof finishBitmap, "function");
  assert.equal(S.parametric.runtime[resized.id], originalRecord);
  resized.w = 90;
  rebuildItem(S, resized, FURN[type]);
  const resizedRecord = S.parametric.runtime[resized.id];
  finishBitmap();
  await drainUntil(() => checked);
  assert.equal(checked, true);
  assert.equal(buildsOfClone, 1, "the stale request cannot rebuild after its bitmap wait");
  assert.equal(S.parametric.runtime[resized.id], resizedRecord);
  assert.equal(sprites.itemSprite(resized, 1, 1, { noQueue: true }), null);

  const url = "fixture://shared-floor-and-furniture.png";
  const wanted = { id: 102, type: "wardrobe", w: 90, d: 45, h: 75, tex: url };
  const background = { id: 103, type: "dresser", w: 85, d: 45, h: 75 };
  S.items = [wanted, background];
  S.planStyle = "technical";
  const drawn = [], preparedDuringCapture = [];
  const oldLoader = THREE.TextureLoader, oldMaterial = THREE.MeshStandardMaterial, oldCache = S.customTexCache;
  let finishBitmapDecode, failBitmapDecode, requests = 0;
  THREE.TextureLoader = class {
    load(url, done, progress, fail) {
      requests++;
      const texture = { image: null, userData: {}, repeat: { x: 1, y: 1 } };
      texture.clone = () => ({ ...texture, repeat: { set() {} }, userData: {} });
      finishBitmapDecode = () => { texture.image = { url }; done(texture); };
      failBitmapDecode = fail;
      return texture;
    }
  };
  THREE.MeshStandardMaterial = class { color = { setHex() {} }; };
  S.customTexCache = {};
  t.after(() => {
    THREE.TextureLoader = oldLoader;
    THREE.MeshStandardMaterial = oldMaterial;
    S.customTexCache = oldCache;
  });
  const layers = readFileSync(new URL("../js/view3d/items_layers.js", import.meta.url), "utf8");
  const floor = sourceFunctionText(layers, "floorFinishMaterial");
  const floorMaterial = Function("THREE", "S", "loadCustomBitmap", "pbrEntryFor", "getTexturePresetBumpUrl", "fitBounceLights",
    "return " + floor)(THREE, S, loadCustomBitmap, () => null, () => null, () => {});
  floorMaterial("tiles", url);
  const pictureDeps = {
    THREE: {
      Group: class { children = []; updateMatrixWorld() {} traverse() {} },
      Box3: class { min = { x: 0 }; max = { x: 10 }; setFromObject() { return this; } isEmpty() { return false; } },
    },
    now: () => 0, texPx: () => 256, LOAD_WAIT_MS: 3000, wait: async () => {},
    pictureMaterialLoads: materials.pictureMaterialLoads,
    buildItemPicture(model, it) {
      const material = new THREE.MeshStandardMaterial();
      applyTextureToMaterial(material, it, it.w, it.h, it.d);
      model.children.push(material);
      model.textured = !!material.map;
      model.type = it.type;
    },
    clearGroup(model) { model.children.length = 0; },
    shrinkAll: async () => {}, release: () => null,
    rememberVSpan() {}, vSpanKeyOf() {}, spanOfBox() {},
    spriteRect: () => ({ x0: 0, z0: 0, x1: 10, z1: 10 }),
  };
  const prepareWithBitmap = Function(...Object.keys(pictureDeps),
    "return " + sourceFunctionText(realSource, "prepare"))(...Object.values(pictureDeps));
  globalThis.preparePicture = (it, bucket, resume) => {
    preparedDuringCapture.push(it.type);
    return prepareWithBitmap(it, bucket, resume);
  };
  let finishParkedCompile;
  globalThis.compilePictures = () => new Promise(resolve => { finishParkedCompile = resolve; });
  let drawnModel;
  const drawPrepared = Function("setUp", "document", "inkOutline", "now", "noteBakeMs", `
    let sliceLongMs = 0;
    const CANVAS_PX = 192;
    return ${sourceFunctionText(realSource, "drawPrepared")};
  `)(() => {}, {
    createElement() {
      const { type, textured } = drawnModel;
      return { textured, getContext: () => ({ drawImage() {} }), toBlob() {
        if (type === "wardrobe") assert.ok(textured, "only the finished wardrobe may be encoded");
      } };
    },
  }, () => {}, () => 0, () => {});
  const gpu = {
    root: { add(model) { drawnModel = model; }, remove() { drawnModel = null; } },
    r: { render() { drawn.push(drawnModel.type); }, setViewport() {} },
  };
  globalThis.drawPicture = p => drawPrepared(gpu, p);
  sprites.itemSprite(wanted, 1, 1);
  sprites.itemSprite(background, 1, 1);
  await new Promise(resolve => setTimeout(resolve, 710));
  await drainUntil(() => finishParkedCompile);
  assert.deepEqual(preparedDuringCapture, ["wardrobe", "dresser"]);
  let captured;
  const capture = sprites.spritesSettled([wanted], 1, 1, 1000, () => {
    captured = sprites.itemSprite(wanted, 1, 1);
    return true;
  });
  await new Promise(resolve => setImmediate(resolve)); // register export demand before resuming the batch
  globalThis.compilePictures = async () => {};
  finishParkedCompile();
  await drainUntil(() => drawn.length);
  assert.deepEqual(drawn, ["wardrobe"], "the other parked request cannot use the export slot");
  assert.equal(captured, undefined, "a provisional image cannot satisfy capture");
  assert.equal(sprites.toPersist.size, 0, "the provisional fallback is never queued for disk");
  assert.equal(requests, 1, "the floor and furniture share one decode");
  failBitmapDecode();
  assert.equal(await capture, true);
  assert.equal(captured.bitmapFailures[0]?.failed, true, "capture may proceed after an explicit failure");
  assert.equal(captured.img.textured, false);
  assert.equal(sprites.toPersist.size, 0, "the failed fallback is never queued for disk");
  assert.deepEqual(drawn, ["wardrobe", "wardrobe"]);

  const clock = t.mock.method(performance, "now", () => Infinity);
  assert.equal(sprites.itemSprite(wanted, 1, 1), captured, "keep the failed fallback during a retry");
  clock.mock.restore();
  assert.equal(requests, 2);
  let final;
  const retryCapture = sprites.spritesSettled([wanted], 1, 1, 1000, () => {
    final = sprites.itemSprite(wanted, 1, 1);
    return true;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(final, undefined, "export waits for the in-flight retry");
  finishBitmapDecode();
  assert.equal(await retryCapture, true);
  assert.equal(final.img.textured, true);
  assert.notEqual(final, captured);
  assert.equal(final.bitmapFailures, null);

  deviceLost = true;
  assert.equal(await sprites.spritesSettled([wanted], 1, 1, 1000, () =>
    sprites.itemSprite(wanted, 1, 1) === final), true, "export draws the cached image after device loss");
  assert.equal(sprites.itemSprite(background, 1, 1), null, "an uncached item falls back to glyphs");
});

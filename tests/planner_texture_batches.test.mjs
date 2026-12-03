import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { THREE } from "../js/three_lazy.js";
import { pbrTextures, pbrLoadsPending, pbrFailed, quietPbrLoads, pictureMaterialLoads } from "../js/pbr_material.js";
import { captureTextureMisses, matchesTextureRefresh, noteTextureMiss } from "../js/texture_dependencies.js";

test("texture misses in a furniture build belong to that build", () => {
  const floor = "floor finish", chair = {};
  const structure = captureTextureMisses(() => {
    noteTextureMiss(floor);
    return captureTextureMisses(() => noteTextureMiss(chair));
  });
  assert.deepEqual(structure.keys, new Set([floor]));
  assert.deepEqual(structure.result.keys, new Set([chair]));
  assert.equal(matchesTextureRefresh(structure.keys, new Set([chair])), false);
  assert.equal(matchesTextureRefresh(structure.result.keys, new Set([chair])), true);
});

test("only a newly usable color, normal and ORM triplet invalidates scene and sprites", async t => {
  const changes = [];
  function replace(object, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(object, key, descriptor) : delete object[key]);
  }
  replace(globalThis, "window", { dispatchEvent: e => changes.push(e) });
  replace(globalThis, "document", { createElement: () => ({ getContext: () => ({
    getExtension: () => null, getParameter: () => "Hardware"
  }) }) });
  replace(globalThis, "createImageBitmap", undefined);
  const pending = new Map();
  function channel(url) { return url.split("/").pop().split("_")[0]; }
  class Texture { constructor() { this.userData = {}; } }
  class Loader {
    load(url, success, progress, fail) {
      const tx = new Texture();
      pending.set(channel(url), { resolve() { tx.image = { url }; success(tx); }, reject: fail });
      return tx;
    }
  }
  replace(THREE, "TextureLoader", Loader);
  replace(THREE, "Texture", Texture);
  async function check(id, quietStart, failNormal) {
    pending.clear();
    changes.length = 0;
    const entry = { id };
    if (quietStart) quietPbrLoads(() => pbrTextures(entry));
    const missing = captureTextureMisses(() => pbrTextures(entry));
    assert.equal(missing.result, null);
    assert.equal(missing.keys.size, 1);
    await nextTurn();
    assert.equal(pbrLoadsPending(), true);
    assert.equal(pending.size, 3, "one load per channel despite the second caller");
    pending.get("orm").resolve();
    await nextTurn();
    if (failNormal) pending.get("normal").reject(new Error("decode failed"));
    else pending.get("normal").resolve();
    await nextTurn();
    assert.equal(pbrTextures(entry), null);
    assert.equal(changes.length, 0);
    pending.get("color").resolve();
    await nextTurn();
    assert.equal(pbrLoadsPending(), false);
    assert.equal(pbrFailed(entry), failNormal);
    assert.equal(!!pbrTextures(entry), !failNormal);
    assert.deepEqual(changes.map(e => e.type), failNormal ? [] : ["customTextureLoaded"]);
    if (!failNormal) assert.ok(missing.keys.has(changes[0].detail.textureKey));
  }
  await check("loader-test", true, false);
  await check("loader-error-test", false, true);
  pbrTextures({ id: "unrelated" });
  const unrelated = [...pending.values()];
  const model = { id: "picture" };
  const first = pictureMaterialLoads(() => pbrTextures(model));
  const shared = pictureMaterialLoads(() => pbrTextures(model));
  for (const request of pending.values()) request.resolve();
  await Promise.all([first, shared]);
  assert.ok(first && shared);
  assert.ok(pbrLoadsPending(), "the unrelated material is still decoding");
  assert.equal(pictureMaterialLoads(() => pbrTextures(model)), null);
  for (const request of unrelated) request.resolve();
  replace(globalThis, "fetch", async url => ({ ok: true, blob: async () => url }));
  replace(globalThis, "createImageBitmap", url => new Promise((resolve, reject) => {
    pending.set(channel(url), { resolve: () => resolve({ url }), reject });
  }));
  await check("bitmap-test", true, false);
  await check("bitmap-error-test", false, true);
});

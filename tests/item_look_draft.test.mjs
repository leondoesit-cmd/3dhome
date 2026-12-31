import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k) };
const { finishOfPart, lookOf, partsOfLook, putLook, withChoices, withFinish } = await import("../js/item_look_draft.js");
const { finishRole } = await import("../js/item_finishes.js");
const { savedItemFinish } = await import("../js/item_finishes.js");
const { materialRef } = await import("../js/material_library.js");
const store2 = await import("../js/finish_store.js");
const oak = materialRef("oak_natural"), navy = materialRef("tufted_velvet_navy"), walnut = materialRef("walnut_dark");

test("a designed cabinet offers itself, its body, and only the fronts and worktop it has", () => {
  const cab = { type: "cabsys", cab: {} };
  assert.deepEqual(partsOfLook(cab, []).map((p) => p.id), ["whole", "cab:body"]);
  assert.deepEqual(partsOfLook(cab, [], { fronts: true, top: true }).map((p) => p.id), ["whole", "cab:doors", "cab:body", "cab:top"]);
  assert.deepEqual(partsOfLook({ type: "sofa3" }, [finishRole("fabric")]).map((p) => p.id), ["fabric", "whole"]);
  assert.deepEqual(partsOfLook({ type: "someone" }, []), []);
});

test("the whole piece replaces the parts that would cover it, and gives everything back", () => {
  let look = withFinish({}, "fabric", navy);
  look = withFinish(look, "whole", oak);
  assert.deepEqual(look, { tex: oak });
  look = withFinish(look, "wood", walnut);
  assert.deepEqual(look, { tex: oak, materialOverrides: { wood: walnut } });
  assert.deepEqual(withFinish(look, "whole", null), {});
});

test("cabinet parts are kept apart, and Original takes only its own part back", () => {
  let look = withFinish(withFinish({}, "cab:doors", navy), "cab:body", oak);
  assert.deepEqual(look, { texParts: { doors: navy, body: oak } });
  look = withFinish(look, "cab:doors", null);
  assert.equal(finishOfPart(look, "cab:doors"), null);
  assert.equal(finishOfPart(look, "cab:body"), oak);
  assert.deepEqual(withFinish(look, "cab:body", null), {});
});

test("a picture keeps its size; a library material after it goes back to its own", () => {
  const photo = "data:image/png;base64,AA";
  const look = withFinish({}, "whole", photo, { scale: 80, bump: 0.1, tint: "#aabbcc" });
  assert.deepEqual(look, { tex: photo, texScale: 80, texBump: 0.1, texTint: "#aabbcc" });
  assert.deepEqual(withFinish(look, "whole", oak), { tex: oak });
  assert.deepEqual(withFinish({}, "fabric", photo), {}, "a single part of a model takes library materials only");
});

test("choosing never touches the piece; writing does, and survives saving", () => {
  const it = { id: 3, type: "cabsys", cab: {}, tex: navy, texScale: 150 }, before = structuredClone(it);
  const look = withChoices(it, [{ part: "cab:body", ref: oak }, { part: "cab:top", ref: walnut }], partsOfLook(it, []));
  assert.deepEqual(it, before);
  assert.deepEqual(look.texParts, { body: oak }, "no worktop, no worktop finish");
  assert.equal(putLook(it, look), true);
  assert.equal(putLook(it, look), false);
  assert.deepEqual(savedItemFinish(it).texParts, { body: oak });
  assert.deepEqual(lookOf(it), look);
});

test("favourites of a kind are separate from the general ones", () => {
  assert.equal(store2.toggleTypeFavourite("cabsys", "oak_natural"), true);
  assert.equal(store2.toggleTypeFavourite("cabsys", "walnut_dark"), true);
  assert.deepEqual(store2.typeFavourites("cabsys"), ["walnut_dark", "oak_natural"]);
  assert.deepEqual(store2.typeFavourites("sofa3"), []);
  assert.deepEqual(store2.typeFavourites("toString"), []);
  assert.deepEqual(store2.favourites(), {});
  assert.equal(store2.toggleTypeFavourite("cabsys", "walnut_dark"), false);
  assert.deepEqual(store2.typeFavourites("cabsys"), ["oak_natural"]);
});

test("what the window shows is what Apply writes, whatever was tried in between", () => {
  const it = { id: 4, type: "cabsys", cab: {} }, parts = partsOfLook(it, [], { fronts: true });
  // photo on the body, photo on the fronts, then a library material on the fronts instead
  const choices = [
    { part: "cab:body", ref: "https://example.test/body.jpg", more: { scale: 80, bump: 0.3 } },
    { part: "cab:doors", ref: oak },
  ];
  const look = withChoices(it, choices, parts);
  assert.equal(look.texScale, 80);
  assert.equal(look.texBump, 0.3);
  putLook(it, look);
  assert.deepEqual(lookOf(it), look);
});

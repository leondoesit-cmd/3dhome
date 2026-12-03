import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CATALOG } from "../js/furniture_meta.js";
import {
  ITEM_CATEGORIES, categoryCounts, categoryKey, categoryState,
  itemCategory, itemCategoryLocked, itemCategoryVis,
} from "../js/item_categories.js";
import { initLayers, resetLayers, saveLayers } from "../js/layers.js";
import { S } from "../js/state.js";
import {
  hideUserLayerItems, itemOwnUserLocked, itemUserLocked, itemUserUnpickable,
  itemUserVis, refLocked, userLayerKey,
} from "../js/user_layers.js";

beforeEach(() => {
  resetLayers();
  S.items = [];
  S.workspace.userLayers = [];
});

test("each catalog type follows its interior category", () => {
  const bySub = {
    living: "furniture", bedroom: "furniture", office: "furniture",
    cabinets: "kitchen", kitchen_apps: "kitchen",
    plumbing: "bath", laundry: "bath",
    lamps: "lighting",
    climate: "appliances", media: "appliances", smarthome: "appliances",
    outdoor: "decor", decor: "decor",
  };
  const ids = ["furniture", "kitchen", "bath", "lighting", "appliances", "decor", "other"];
  assert.deepEqual(ITEM_CATEGORIES, ids);
  for (const group of CATALOG) {
    for (const sub of group.sub) {
      for (const type of sub.items) {
        const expected = type === "cabsys" ? "kitchen"
          : group.id === "computers" ? "appliances" : bySub[sub.id] ?? "other";
        assert.equal(itemCategory({ type }), expected, group.id + "/" + sub.id + "/" + type);
      }
    }
  }
  for (const type of ["custom-library-id", "led_grow_light", "constructor", undefined]) {
    assert.equal(itemCategory({ type }), "other");
  }
  assert.equal(itemCategory(null), "other");
  S.items = [{ type: "floorLamp" }, { type: "chair" }, { type: "floorLamp" }, {}];
  assert.deepEqual(categoryCounts(), {
    furniture: 1, kitchen: 0, bath: 0, lighting: 2, appliances: 0, decor: 0, other: 1,
  });
  assert.equal(categoryCounts([{ type: "cabsys" }]).kitchen, 1);
});

test("category state is lazy and malformed layer tables fall back to the defaults", () => {
  assert.deepEqual(S.layers.furniture.sub, {});
  const state = categoryState("lighting");
  assert.deepEqual(state, { vis: "show", locked: false });
  assert.equal(S.layers.furniture.sub.lighting, state);
  assert.equal(categoryKey(), "");
  for (const malformed of [null, 2, {}, { furniture: "layer" }, { furniture: { sub: [] } },
    { furniture: Object.freeze({ sub: Object.freeze({}) }) }]) {
    S.layers = malformed;
    assert.deepEqual(categoryState("lighting"), { vis: "show", locked: false });
    assert.equal(itemCategoryVis({ type: "floorLamp" }), "show");
    assert.equal(itemCategoryLocked({ type: "floorLamp" }), false);
    assert.equal(categoryKey(), "");
  }
});

test("item visibility uses whichever layer fades or hides more", () => {
  const lamp = { id: "lamp", type: "floorLamp" };
  S.items = [lamp, { id: "chair", type: "chair" }];
  const lighting = categoryState("lighting");
  const key = userLayerKey();
  lighting.vis = "hide";
  assert.deepEqual(hideUserLayerItems({}), { lamp: 1 });
  assert.notEqual(userLayerKey(), key);

  lighting.vis = "ghost";
  assert.equal(itemUserVis(lamp), "ghost");
  assert.equal(itemUserUnpickable(lamp), true);
  assert.deepEqual(hideUserLayerItems({}), {});

  const userLayer = { id: "ul-1", vis: "hide" };
  S.workspace.userLayers = [userLayer];
  lamp.ulayer = userLayer.id;
  assert.equal(itemUserVis(lamp), "hide");
  lighting.vis = "hide";
  userLayer.vis = "ghost";
  assert.equal(itemUserVis(lamp), "hide");
  lighting.vis = "show";
  assert.equal(itemUserVis(lamp), "ghost");
});

test("a category lock applies to placed items and leaves user-layer locks independent", () => {
  const lamp = { type: "floorLamp" }, custom = { id: "model" };
  S.items = [lamp, custom];
  const key = categoryKey();
  categoryState("lighting").locked = true;
  assert.equal(itemUserLocked(lamp), true);
  assert.equal(refLocked(lamp), true);
  assert.equal(itemOwnUserLocked(lamp), false);
  assert.notEqual(categoryKey(), key);

  categoryState("other").locked = true;
  assert.equal(refLocked(custom), true);
  assert.equal(refLocked({ id: "wall", a: 0, b: 1 }), false);
  assert.equal(refLocked({ id: "wall", locked: true }), true);
});

test("category preferences round-trip and ignore invalid IDs and values", t => {
  let raw;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => raw, setItem: (_key, value) => { raw = value; } },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });

  Object.assign(categoryState("lighting"), { vis: "hide", locked: true });
  categoryState("kitchen").vis = "ghost";
  const expected = structuredClone(S.layers.furniture.sub);
  const key = categoryKey();
  saveLayers();
  const prefs = JSON.parse(raw);
  assert.deepEqual(prefs.layers.furniture.sub, expected);
  assert.deepEqual(resetLayers().furniture.sub, {});
  assert.deepEqual(initLayers().furniture.sub, expected);
  assert.equal(categoryKey(), key);

  prefs.layers.furniture.sub = {
    lighting: { vis: ["hide"], locked: true },
    kitchen: { vis: "ghost", locked: "true", extras: true },
    bath: { vis: "invisible", locked: 1 },
    appliances: ["hide"],
    furniture: null,
    unknown: { vis: "hide", locked: true },
  };
  raw = JSON.stringify(prefs);
  assert.deepEqual(initLayers().furniture.sub, {
    lighting: { vis: "show", locked: true }, kitchen: { vis: "ghost", locked: false },
  });
});

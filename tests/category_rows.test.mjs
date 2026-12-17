import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { S } from "../js/state.js";
import { hiddenSets } from "../js/geometry.js";
import { layerState, resetLayers, selectionAfterHide } from "../js/layers.js";
import { categoryCounts, categoryRowState, categoryState, ITEM_CATEGORIES, itemCategory, soloCategoryVis } from "../js/item_categories.js";
import { itemUserLocked, itemUserUnpickable } from "../js/user_layers.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

test("category rows include current-floor counts and empty groups with overrides", () => {
  const counts = categoryCounts([{ type: "chair" }, { type: "floorLamp" }, { type: "floorLamp" }]);
  const states = { bath: { vis: "hide" }, appliances: { vis: "ghost" }, decor: { locked: true } };
  assert.deepEqual(categoryRowState(counts, states), {
    rows: [
      { id: "furniture", count: 1, vis: "show", locked: false },
      { id: "bath", count: 0, vis: "hide", locked: false },
      { id: "lighting", count: 2, vis: "show", locked: false },
      { id: "appliances", count: 0, vis: "ghost", locked: false },
      { id: "decor", count: 0, vis: "show", locked: true },
    ],
    hasOverrides: true,
  });
  assert.deepEqual(categoryRowState(categoryCounts([]), { bath: { vis: "show", locked: false } }), {
    rows: [],
    hasOverrides: false,
  });
  assert.equal(categoryRowState(counts, {}).hasOverrides, false);
});

test("Shift-click shows just the target, then shows all when repeated", () => {
  const states = { lighting: { vis: "ghost", locked: true }, bath: { vis: "hide" } };
  const vis = soloCategoryVis(states, "lighting");
  for (const id of ITEM_CATEGORIES) assert.equal(vis[id], id === "lighting" ? "show" : "hide");
  assert.deepEqual(states, { lighting: { vis: "ghost", locked: true }, bath: { vis: "hide" } });

  const onlyLighting = Object.fromEntries(ITEM_CATEGORIES.map(id => [id, { vis: vis[id] }]));
  assert.ok(Object.values(soloCategoryVis(onlyLighting, "lighting")).every(v => v === "show"));
  assert.equal(soloCategoryVis(onlyLighting, "bath").lighting, "hide");
  assert.equal(soloCategoryVis(onlyLighting, "bath").bath, "show");
});

const uiLayersSrc = moduleSource("js/ui_layers.js");

test("Ctrl/Cmd-click on locked Lighting deselects the chair and flashes the empty result", () => {
  resetLayers();
  const chair = { id: "chair", type: "chair" };
  const lamp = { id: "lamp", type: "floorLamp" };
  S.items = [chair, lamp];
  categoryState("lighting").locked = true;
  const effects = [];
  const name = new EventTarget();
  const row = { dataset: {}, children: [name, {}, new EventTarget(), new EventTarget()] };
  const ctx = {
    S, layerState, hiddenSets, itemCategory, itemUserLocked, itemUserUnpickable,
    document: { createElement: () => row },
    CATEGORY_ICONS: { lighting: "ph-lightbulb" },
    select(sel) { effects.push(["select", sel]); S.sel = sel; },
    render2D() { effects.push("render"); },
    flash(key) { effects.push(key); },
    t: key => key,
    setWorkSet() {},
  };
  const functions = ["selectRefs", "selectCategoryItems", "buildCategoryRow"];
  runInNewContext(functions.map(name => sourceFunctionText(uiLayersSrc, name)).join("\n"), ctx);
  ctx.buildCategoryRow("lighting");
  for (const modifier of ["ctrlKey", "metaKey"]) {
    S.sel = { kind: "item", ref: chair };
    effects.length = 0;
    name.dispatchEvent(Object.assign(new Event("click"), { [modifier]: true }));
    assert.equal(S.sel, null);
    assert.deepEqual(effects, [["select", null], "render", "lay_select_none"]);
  }
});

test("the shared commit drops category-hidden items from a mixed selection", () => {
  resetLayers();
  const seat = { id: "chair", type: "chair" };
  const lamp = { id: "lamp", type: "floorLamp" };
  S.items = [seat, lamp];
  const ctx = {
    S, hiddenSets, selectionAfterHide,
    select: sel => { S.sel = sel; },
    saveLayers() {},
    render2D() {},
    window: { dispatchEvent() {} },
    CustomEvent: class {},
  };
  ctx.dropHiddenSelection = runInNewContext("(" + sourceFunctionText(uiLayersSrc, "dropHiddenSelection") + ")", ctx);
  const commit = runInNewContext("(" + sourceFunctionText(uiLayersSrc, "commit") + ")", ctx);
  S.sel = { kind: "items", refs: [seat, lamp] };
  categoryState("lighting").vis = "ghost";
  commit();
  assert.equal(S.sel.kind, "items");
  categoryState("lighting").vis = "hide";
  commit();
  assert.equal(S.sel.kind, "item");
  assert.equal(S.sel.ref, seat);
  categoryState("furniture").vis = "hide";
  commit();
  assert.equal(S.sel, null);
});

test("the Layers strip mounts Interior groups and runs their sync paths", () => {
  assert.match(sourceFunctionText(uiLayersSrc, "build"), /mountCategoryRows\(rows\.furniture\.row, VIS_ICON\)/);
  assert.match(sourceFunctionText(uiLayersSrc, "sync"), /rows\.furniture\.categories\.sync\(\)/);
  assert.match(sourceFunctionText(uiLayersSrc, "syncCounts"), /categories\?\.syncCounts\(\)/);
  assert.match(sourceFunctionText(uiLayersSrc, "relabel"), /\bsync\(\)/);
});

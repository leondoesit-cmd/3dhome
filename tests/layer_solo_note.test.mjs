import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { S, canEditPlan } from "../js/state.js";
import { categoryState } from "../js/item_categories.js";
import { hiddenSummary, soloApplies, initLayers, LAYER_IDS, layerState, resetLayers, revealServiceLayers, saveLayers, setWorkLayer, soloVis } from "../js/layers.js";
import { userLayers } from "../js/user_layers.js";
import en from "../js/i18n/en.js";
import he from "../js/i18n/he.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const defaultVis = { structure: "show", furniture: "show", mep: "show", annotations: "show", underlay: "show" };
const readVis = () => Object.fromEntries(LAYER_IDS.map(id => [id, layerState(id).vis]));
const uiSource = moduleSource("js/ui_layers.js");

beforeEach(() => {
  resetLayers();
  S.workspace.userLayers = [];
  S.walls = [];
});

test("Services restores its own fades after repeated selection and a preference reload", () => {
  let raw;
  globalThis.localStorage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  try {
    S.layers.mep.vis = "hide";
    S.layers.annotations.vis = "ghost";
    S.layers.underlay.vis = "hide";
    const original = readVis();
    revealServiceLayers();
    revealServiceLayers();
    assert.equal(S.workSet, "mep");
    assert.equal(S.workSetPinned, false);
    assert.equal(S.layers.structure.vis, "ghost");
    assert.equal(S.layers.furniture.vis, "ghost");
    assert.equal(S.layers.mep.vis, "show");
    saveLayers();
    initLayers();
    setWorkLayer("structure");
    assert.deepEqual(readVis(), original);
    saveLayers();
    initLayers();
    assert.deepEqual(readVis(), original);
  } finally {
    delete globalThis.localStorage;
  }
});

test("manual ghost, hide and solo take precedence over Services", () => {
  const { calls } = layerUI();
  revealServiceLayers();
  calls.visibilityRow(S.layers.structure).children.at(-1).children[1].click();
  calls.visibilityRow(S.layers.furniture).children.at(-1).children[2].click();
  setWorkLayer("furniture");
  assert.equal(S.layers.structure.vis, "ghost");
  assert.equal(S.layers.furniture.vis, "hide");
  const original = readVis();
  revealServiceLayers();
  calls.solo("annotations");
  setWorkLayer("structure");
  assert.equal(soloApplies(), true);
  calls.restoreSolo();
  assert.deepEqual(readVis(), original);
});

test("first solo saves a copy and shows only the chosen built-in layer at full opacity", () => {
  const original = { ...defaultVis, mep: "hide" };
  const result = soloVis(original, "furniture", null);
  assert.deepEqual(result, {
    vis: { structure: "ghost", furniture: "show", mep: "ghost", annotations: "ghost", underlay: "ghost" },
    solo: { target: "furniture", saved: original },
  });
  assert.notEqual(result.solo.saved, original);
  assert.equal(original.mep, "hide");
});

test("switching solo targets retains the original view and a second solo restores it exactly", () => {
  const original = { ...defaultVis, mep: "hide", furniture: "ghost", underlay: "hide" };
  const first = soloVis(original, "furniture", null);
  const second = soloVis(first.vis, "mep", first.solo);
  assert.equal(second.vis.mep, "show");
  assert.equal(second.vis.furniture, "ghost");
  assert.deepEqual(second.solo, { target: "mep", saved: original });
  assert.deepEqual(soloVis(second.vis, "mep", second.solo), { vis: original, solo: null });
});

test("solo preferences round-trip and reject invalid targets or incomplete or invalid snapshots", t => {
  let raw;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => raw, setItem: (key, value) => { raw = value; } },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  const expected = soloVis({ ...defaultVis, mep: "hide", underlay: "ghost" }, "furniture", null);
  for (const id of LAYER_IDS) layerState(id).vis = expected.vis[id];
  S.layerSolo = expected.solo;
  saveLayers();
  const prefs = JSON.parse(raw);
  resetLayers();
  assert.equal(S.layerSolo, null);
  initLayers();
  assert.deepEqual(S.layerSolo, expected.solo);
  assert.deepEqual(readVis(), expected.vis);

  const { mep, ...incomplete } = expected.solo.saved;
  for (const layerSolo of [
    undefined,
    "corrupt",
    { ...expected.solo, target: "all" },
    { ...expected.solo, saved: incomplete },
    { ...expected.solo, saved: { ...expected.solo.saved, mep: ["hide"] } },
  ]) {
    raw = JSON.stringify({ ...prefs, layerSolo });
    initLayers();
    assert.equal(S.layerSolo, null);
    assert.deepEqual(readVis(), expected.vis);
  }
});

test("hiddenSummary reports built-in states, hidden user layers, categories and the solo target", () => {
  const empty = { hidden: [], faded: [], userHidden: [], categoriesHidden: [], solo: null, phase: "all" };
  assert.deepEqual(hiddenSummary(), empty);
  layerState("underlay").vis = "ghost";
  assert.deepEqual(hiddenSummary(), { ...empty, faded: ["underlay"] });
  layerState("mep").vis = "hide";
  assert.deepEqual(hiddenSummary(), { ...empty, faded: ["underlay"], hidden: ["mep"] });
  S.workspace.userLayers = [{ name: "Kitchen", vis: "hide" }, { name: "Dining", vis: "ghost" }];
  assert.deepEqual(hiddenSummary(), { ...empty, faded: ["underlay"], hidden: ["mep"], userHidden: ["Kitchen"] });
  categoryState("lighting").vis = "hide";
  categoryState("bath").vis = "ghost";
  categoryState("decor").locked = true;
  assert.deepEqual(hiddenSummary().categoriesHidden, ["bath", "lighting"]);
  S.layerSolo = { target: "furniture", saved: { ...defaultVis, mep: "hide" } };
  assert.equal(hiddenSummary().solo, null, "a solo record the layers no longer match is stale");
  LAYER_IDS.forEach(id => { layerState(id).vis = id === "furniture" ? "show" : "ghost"; });
  assert.equal(hiddenSummary().solo, "furniture");
  // another writer (the services route view) shows a second layer: the solo no longer applies
  layerState("mep").vis = "show";
  assert.equal(hiddenSummary().solo, null);
});

class NoteElement extends EventTarget {
  children = [];
  textContent = "";
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); }
  click() { this.dispatchEvent(new Event("click")); }
}

function layerUI() {
  const window = new EventTarget();
  const panes = { "view-2d": new NoteElement(), "view-3d": new NoteElement() };
  const effects = [], explicitChanges = [];
  let language = en, syncLanguage, afterRender;
  const t = (key, vars = {}) => language[key]?.replace(/\{(\w+)\}/g, (_, name) => vars[name]) ?? key;
  const calls = {
    S, canEditPlan, LAYER_IDS, VIS_IDS: ["show", "ghost", "hide"], soloVis, soloApplies, setWorkLayer, layerState, hiddenSummary, userLayers, categoryState,
    labelOf: id => t("lay_" + id), t, window, flash() {}, showLayerNote() {},
    onLangChange: callback => { syncLanguage = callback; },
    onAfterRender: callback => { afterRender = callback; },
    document: { getElementById: id => panes[id], createElement: () => new NoteElement() },
    commit: explicit => {
      effects.push("commit");
      if (explicit) explicitChanges.push(S.workSet);
      window.dispatchEvent(new Event("layers:changed"));
    },
    pushHistory: () => effects.push(["history", ...userLayers().map(layer => layer.vis)]),
    markDirty: () => effects.push("dirty"),
  };
  const functions = ["solo", "restoreSolo", "onKey", "visibilityRow", "userChanged",
    "noteSummary", "revealHiddenLayers", "hiddenNoteText", "initHiddenNote"];
  runInNewContext(functions.map(name => sourceFunctionText(uiSource, name)).join("\n"), calls);
  calls.initHiddenNote();
  return { calls, panes, effects, explicitChanges, render: () => afterRender(), setLanguage(next) { language = next; syncLanguage(); } };
}

test("the visibility note follows the effective phase after render and returns to All on click", () => {
  const { panes, effects, render, setLanguage } = layerUI();
  const [plan, model] = Object.values(panes).map(pane => pane.children[0]);
  S.phaseView = "demolition";
  render();
  assert.ok(plan.hidden && model.hidden);
  S.walls.push({ phase: "demolition" });
  render();
  assert.equal(plan.hidden, false);
  assert.deepEqual(plan.children.map(child => child.textContent ?? child), ["Showing: Demolition", " · ", "All"]);
  setLanguage(he);
  assert.equal(model.children[2].textContent, "הכל");
  model.click();
  assert.equal(S.phaseView, "all");
  assert.deepEqual(effects, ["commit"]);
  assert.ok(plan.hidden && model.hidden);
});

test("keyboard solo captures a hidden target before focusing it, and a manual visibility row takes over", () => {
  const { calls, explicitChanges } = layerUI();
  const key = { shiftKey: true, code: "Digit3", preventDefault() {}, stopPropagation() {} };
  layerState("mep").vis = "hide";
  calls.onKey(key);
  assert.equal(S.workSet, "mep");
  assert.equal(S.layerSolo.saved.mep, "hide");
  calls.onKey(key);
  assert.equal(layerState("mep").vis, "hide");
  assert.equal(S.layerSolo, null);
  assert.deepEqual(explicitChanges, ["mep", "mep"]);

  calls.solo("furniture");
  calls.visibilityRow(layerState("mep")).children[1].children[0].click();
  assert.equal(S.layerSolo, null);
  assert.equal(layerState("mep").vis, "show");
  assert.equal(layerState("structure").vis, "ghost");
  calls.solo("furniture");
  calls.userChanged(true);
  assert.equal(S.layerSolo, null);
});

test("both notes follow solo, hidden layers and language, and reveal with one project history entry", () => {
  const { calls, panes, effects, setLanguage } = layerUI();
  const [plan, model] = Object.values(panes).map(pane => pane.children[0]);
  const text = note => note.children.map(child => child.textContent ?? child).join("").replace(/[\u2068\u2069]/g, "");
  assert.ok(plan.hidden && model.hidden);
  layerState("underlay").vis = "ghost";
  calls.commit();
  assert.ok(plan.hidden && model.hidden);
  layerState("mep").vis = "hide";
  calls.solo("furniture");
  assert.equal(text(plan), "Interior only · Restore view");
  model.click();
  assert.equal(text(plan), "Services hidden · Show");
  plan.click();
  assert.equal(layerState("mep").vis, "show");
  assert.equal(layerState("underlay").vis, "ghost");
  assert.ok(model.hidden);

  layerState("annotations").vis = "hide";
  S.workspace.userLayers = [{ name: "Kitchen", vis: "hide" }, { name: "Dining", vis: "ghost" }];
  calls.commit();
  assert.equal(text(plan), "2 layers hidden · Show all");
  setLanguage(he);
  assert.equal(text(model), "2 שכבות מוסתרות · הצגת הכול");
  effects.length = 0;
  model.click();
  assert.deepEqual(readVis(), defaultVis);
  assert.deepEqual(userLayers().map(layer => layer.vis), ["show", "show"]);
  assert.deepEqual(effects, [["history", "hide", "ghost"], "dirty", "commit"]);
  assert.ok(plan.hidden && model.hidden);
});

test("the note names hidden and faded categories and reveals them without project history", () => {
  const { calls, panes, effects, setLanguage } = layerUI();
  const [plan, model] = Object.values(panes).map(pane => pane.children[0]);
  const lighting = categoryState("lighting");
  lighting.vis = "hide";
  calls.commit();
  assert.equal(plan.children[0].textContent, "Lighting group hidden");
  const bath = categoryState("bath");
  Object.assign(bath, { vis: "ghost", locked: true });
  calls.commit();
  assert.equal(model.children[0].textContent, "Bath & laundry group faded, Lighting group hidden");
  assert.equal(model.children[2].textContent, "Show all");
  setLanguage(he);
  assert.equal(model.children[0].textContent, "הקבוצה אמבטיה וכביסה מעומעמת, הקבוצה תאורה מוסתרת");
  effects.length = 0;
  model.click();
  assert.equal(lighting.vis, "show");
  assert.deepEqual(bath, { vis: "show", locked: true });
  assert.deepEqual(effects, ["commit"]);
  assert.ok(plan.hidden && model.hidden);
});

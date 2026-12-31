import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { proTools, parseBinding } from "../js/pro_catalog.js";
import { ACTION_ACCESS } from "../js/ui/action_metadata.js";
import { buildCommandCatalog, commandUnavailableReason } from "../js/modeler_commands.js";
import { setLang } from "../js/i18n.js";
import { t as modelText } from "../js/modeler_strings.js";
import { addView, cameraViews } from "../js/camera_views.js";
import { makeSpec, normalizeSpec, layoutCab } from "../js/cabinet.js";
import { syncCabinetDefinition } from "../js/parametric_cabinet.js";
import { rebuildProject } from "../js/core/project.js";
import { recordChanges, patchValue } from "../js/plan_sync/changes.js";
import { saveCabinetPreset, deleteCabinetPresetAt, cabinetPresets } from "../js/cabinet_presets.js";
import { canEditPlan, S, syncProjectRole } from "../js/state.js";

function load(file, name, deps) {
  const source = readFileSync(new URL("../js/" + file + ".js", import.meta.url), "utf8");
  return Function(...Object.keys(deps), sourceFunctionText(source, name) + ";return " + name)(...Object.values(deps));
}

test("S2 local Viewer can change roles, host Viewer and joining cannot", async () => {
  const { canChooseRole } = await import("../js/collaboration.js");
  const state = { workspace: { role: "viewer" } };
  assert.equal(canEditPlan(state), false);
  assert.equal(canChooseRole(state), true);
  assert.equal(canChooseRole({ ...state, sharedViewOnly: true }), false);
  assert.equal(canChooseRole({ ...state, joiningPlan: true }), false);
});

test("S6 repeated activation installs no listeners", () => {
  let calls = 0;
  const target = { addEventListener() { calls++; } };
  const noop = () => {};
  const activate = load("planner_3d", "activate", {
    window: target, canvas: target, document: { documentElement: { dataset: {} } },
    S: {}, gameActive: () => false, splitVisible: () => true, set3DChrome: noop,
    movePlanToolsTo: noop, setPlannerInputView: noop, pane: null, lastInput: null,
  });
  for (let i = 0; i < 10; i++) activate();
  assert.equal(calls, 0);
});

test("J3 independent doors and sections merge by identity, old geometry survives", () => {
  const item = { id: 7, type: "cabinet", w: 180, h: 80, d: 35 };
  const cab = makeSpec("k_upper", item.w, item.h, item.d);
  for (const col of cab.cols) {
    delete col.id;
    for (const section of col.secs) delete section.id;
  }
  const original = structuredClone(cab);
  const layout = () => layoutCab({ ...item, cab: structuredClone(cab) }).parts;
  const boards = layout();
  normalizeSpec(cab, item.w, item.h, item.d);
  assert.deepEqual(layout(), boards);
  assert.deepEqual(cab.cols.map(c => c.hid), original.cols.map(c => c.hid));
  const base = { ...item, cab };
  const changed = [0, 2].map(index => {
    const next = structuredClone(base);
    next.cab.cols[index].door.t = "none";
    next.cab.cols[index].secs[0].fixed = true;
    syncCabinetDefinition({ items: [next] }, next);
    const out = [];
    recordChanges(out, null, "item", item.id, base, next);
    return out.filter(c => c.field === "cab");
  });
  let merged = cab;
  for (const c of changed.flat()) merged = patchValue(merged, c.path || [], c.now);
  assert.deepEqual(merged.cols.map(c => c.door.t), ["none", "hinged", "none"]);
  assert.ok(merged.cols[0].secs[0].fixed && merged.cols[2].secs[0].fixed);
});

test("J5 concurrent camera views stay distinct and round trip", () => {
  const a = {}, b = {};
  const views = [a, b].map(ws => addView(ws, { nav: {}, name: "Kitchen" }));
  assert.notEqual(views[0].id, views[1].id);
  assert.deepEqual(cameraViews({ cameraViews: views }), views);
});

test("J6 same-name preset additions and legacy duplicates", () => {
  const a = {}, b = {};
  const entry = { name: "B", id: "u1_B", cab: {} };
  saveCabinetPreset({ name: "A" }, a);
  saveCabinetPreset(entry, a);
  deleteCabinetPresetAt(1, a);
  saveCabinetPreset(entry, a);
  saveCabinetPreset(entry, b);
  assert.equal(new Set([...cabinetPresets(a), ...cabinetPresets(b)].map(p => p.id)).size, 3);
  const old = { spatial: { cabinetPresets: [entry, { ...entry, name: "B2" }] } };
  const repaired = cabinetPresets(old);
  assert.equal(repaired[0].id, entry.id);
  assert.notEqual(repaired[1].id, entry.id);
  assert.equal(repaired[1].name, "B2");
  assert.deepEqual(cabinetPresets(old), repaired);
});

test("J9 hidden floor controls refresh and follow grants", () => {
  let calls = 0;
  const button = {};
  const doc = { body: { dataset: {} }, querySelector: () => button,
    getElementById: () => ({ getClientRects: () => [] }) };
  const schedule = load("ui/remote_refresh", "schedulePanelRefresh", {});
  schedule(doc, cb => cb(), { "floor-tabs": () => calls++, tree: () => assert.fail() })([{}]);
  assert.equal(calls, 1);
  const sync = Function("document", "S", "canEditPlan", "let refreshReferenceControls;return " + syncProjectRole)(doc, S, canEditPlan);
  S.joiningPlan = true;
  sync();
  assert.equal(button.disabled, true);
  S.joiningPlan = false;
  sync();
  assert.equal(button.disabled, false);
});

test("loading repairs active and inactive floor presets before shared plan indexing", () => {
  const presets = () => [{ id: "u1_B", name: "B" }, { id: "u1_B", name: "B again" }];
  const state = {
    spatial: { cabinetPresets: presets() },
    workspace: { floors: [{ scene: { spatial: { cabinetPresets: presets() } } }, { scene: { cabinetPresets: presets() } }] },
  };
  rebuildProject(state);
  for (const list of [state.spatial.cabinetPresets, state.workspace.floors[0].scene.spatial.cabinetPresets,
    state.workspace.floors[1].scene.cabinetPresets]) {
    assert.equal(list[0].id, "u1_B");
    assert.notEqual(list[1].id, list[0].id);
    assert.equal(list[1].name, "B again");
  }
});

test("canonical editing needs an open sketch for dimension and trimming tools", () => {
  const editor = { docType: "part", mode: "3d", authoring: { phase: "model" } };
  const list = buildCommandCatalog({ editor, t: key => key, canonicalAuthoring: () => true });
  for (const id of ["dim", "trim", "extend", "offset"]) {
    assert.equal(commandUnavailableReason(id, list, ""), "needSketchForTool");
  }
  editor.authoring.phase = "sketch";
  assert.equal(commandUnavailableReason("dim", list, ""), "");
});

test("a hidden drawing target and an unarmed tool both refuse with one message", () => {
  for (const target of [{ hidden: true, title: "Open the plan", click() {} }, { click() {} }]) {
    const { run, messages } = ribbon({ document: { querySelector: () => target, getElementById: () => null } });
    assert.equal(run("tool:wall"), false);
    assert.equal(messages.length, 1);
  }
});

test("Viewer opens another home with one solo history boundary", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const {tabs} = await import("./helpers/shared_plan_app.mjs");
  const {apps:{host}} = await tabs(t, ["host"]);
  host.S.workspace.role = "viewer";
  const file = JSON.parse(host.ui.serialize());
  file.workspace.role = "owner";
  file.workspace.documentKey = "another";
  host.history.resetSharedDocumentHistory();
  const {importProject} = await host.load("ui/project_import");
  assert.ok(await importProject(file));
  assert.equal(host.S.workspace.role, "owner");
  assert.ok(host.history.undo());
  assert.equal(host.S.workspace.role, "viewer");
  assert.equal(host.history.canUndo(), false);
});

test("Viewer pans an elevation without moving plan coordinates", () => {
  const state = { navigation: "pan", panStart: { px: 10, py: 5 }, OX: 3, OY: 4 };
  const locals = {};
  let offset;
  const moveElevationViewport = load("interaction/plan_move", "moveElevationViewport", {
    S: state, panElevation: (...args) => { offset = args; }, render2D() {},
  });
  load("interaction/plan_move", "wirePlanMove", {
    guardPlanMove: load("interaction/plan_move", "guardPlanMove", { interactionLocals: locals, S: state, stillPressing: () => false }),
    wireOrthoHoldKeys() {}, interactionLocals: locals, S: state,
    canEditPlan: () => false, isElevation: () => true, moveElevationViewport,
  })();
  locals.planMove({ offsetX: 30, offsetY: 15 });
  assert.deepEqual(offset, [20, 10]);
  assert.deepEqual([state.OX, state.OY], [3, 4]);
});

function ribbon(overrides = {}) {
  const messages = [];
  const run = load("pro_ribbon", "runProBinding", {
    parseBinding, ACTION_ACCESS, toolNeedMessage: () => "", S: { sel: { kind: "item", ref: { type: "chair" } }, walls: [], items: [] },
    canEditPlan: () => true, he: () => false, M: k => k, toast: msg => messages.push(msg),
    rememberTool() {}, window: { __runAction: () => assert.fail("unexpected dispatch") },
    document: { getElementById: () => null, querySelector: () => ({ disabled: true, title: "Unlock Structure", click() {} }) },
    refuse(message) { messages.push(message); return false; },
    editorCommandReason: () => "",
    pressTarget: load("pro_ribbon", "pressTarget", {
      refuse(message) { messages.push(message); return false; }, M: k => k,
    }),
    ...overrides,
  });
  return { run, messages };
}

test("locked drawing button gives one reason and fails", () => {
  const { run, messages } = ribbon();
  assert.equal(run("tool:wall"), false);
  assert.deepEqual(messages, ["Unlock Structure"]);
});

test("site tools run their own handlers, not the planner action dispatcher", () => {
  for (const name of ["siteLocate", "sitePick", "siteFootprint", "siteImport"]) {
    let clicked = false;
    const { run, messages } = ribbon({
      reveal() {}, document: { querySelector: selector => {
        assert.equal(selector, '[data-act="' + name + '"]');
        return { click() { clicked = true; } };
      } },
    });
    assert.equal(run("act:" + name), true);
    assert.ok(clicked);
    assert.deepEqual(messages, []);
  }
});

test("disabled and hidden controls fail with their own reason", () => {
  for (const blocked of [{ disabled: true }, { hidden: true }]) {
    const target = { ...blocked, title: "Pick a room", click: () => assert.fail() };
    const { run, messages } = ribbon({ document: { querySelector: () => target } });
    assert.equal(run("click:#r_floor_pick"), false);
    assert.deepEqual(messages, [target.title]);
  }
});

test("an already open model editor propagates command refusal once", () => {
  const { run, messages } = ribbon({
    whenModelerOpen: callback => callback(),
    window: { __modelerRunCommand: () => false },
  });
  assert.equal(run("mcmd:revolvefeature"), false);
  assert.deepEqual(messages, []);
});

test("model command preflight gives the catalogue reason without dispatch", () => {
  const { run, messages } = ribbon({
    whenModelerOpen: callback => callback(),
    editorCommandReason: () => "Open an assembly first",
    window: { __modelerRunCommand: () => assert.fail("unexpected command") },
  });
  assert.equal(run("mcmd:explode"), false);
  assert.deepEqual(messages, ["Open an assembly first"]);
});

test("cabinet section shortcuts open the properties drawer and surface refusal", () => {
  const opened = [];
  const target = { click() { this.dataset.started = "false"; }, dataset: { pane: "look" } };
  const { run } = ribbon({
    activeEditor: () => "cab",
    document: { querySelector: () => target },
    openCabinetTabDrawer: tab => opened.push(tab),
  });
  assert.equal(run("cab:go:grain"), false);
  assert.deepEqual(opened, ["look"]);
});

test("each catalogue prerequisite has one actionable message in both languages", async () => {
  const { toolNeeds, toolNeedMessage } = await import("../js/pro_needs.js");
  const binds = new Set(proTools().map(t => t.bind));
  assert.ok(toolNeeds.size > 20);
  for (const bind of toolNeeds.keys()) assert.ok(binds.has(bind), bind);
  for (const { bind } of proTools()) {
    if (!toolNeeds.has(bind)) continue;
    for (const lang of ["en", "he"]) {
      const message = toolNeedMessage(bind, {}, lang);
      assert.match(message, lang === "he" ? /[א-ת]/ : /[a-z]/i, bind);
      const { run, messages } = ribbon({ toolNeedMessage, he: () => lang === "he", S: {} });
      assert.equal(run(bind), false, bind);
      assert.deepEqual(messages, [message], bind);
    }
  }
});

test("model catalogue commands give localized reasons on empty parts and assemblies", async () => {
  const original = globalThis.document;
  globalThis.document = { documentElement: {}, querySelectorAll: () => [], getElementById: () => null };
  try {
    for (const lang of ["en", "he"]) {
      await setLang(lang);
      for (const docType of ["part", "assembly"]) {
        const list = buildCommandCatalog({
          editor: { docType, def: { sketches: [] }, assembly: { components: [] } },
          t: modelText, closedSketchProfile: () => false, activeParts: () => [], canonicalAuthoring: () => true,
        });
        for (const tool of proTools("model")) {
          if (!tool.bind.startsWith("mcmd:")) continue;
          const id = tool.bind.slice(5);
          const def = list.find(cmd => cmd.id === id);
          if (!def?.available || def.available()) continue;
          const message = commandUnavailableReason(id, list, "");
          assert.match(message, lang === "he" ? /[א-ת]/ : /[a-z]/i, tool.bind);
          const { run, messages } = ribbon({
            he: () => lang === "he", whenModelerOpen: fn => fn(),
            editorCommandReason: () => message, window: { __modelerRunCommand: () => assert.fail() },
          });
          assert.equal(run(tool.bind), false, tool.bind);
          assert.deepEqual(messages, [message], tool.bind);
        }
      }
    }
  } finally {
    globalThis.document = original;
  }
});

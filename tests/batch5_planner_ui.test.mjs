import { test } from "node:test";
import assert from "node:assert/strict";
import { trackMouseRelease } from "../js/interaction/lost_release.js";
import vm from "node:vm";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { hideGripChipFor } from "./helpers/grip_chip.mjs";
import { plannerOwnsShortcut, plannerShortcutKey } from "../js/ui/keyboard_input.js";

const interactionSources = moduleFunctionTexts("js/interaction.js", ["wireLongPressAndPointerUp"]);
const uiSources = moduleFunctionTexts("js/ui.js", ["wireKeyboardShortcuts"]);

const noop = () => {};
function load(file, names, context) {
  const source = moduleSource("js/" + file + ".js");
  return loadSources(names.map(name => sourceFunctionText(source, name)), context);
}
function loadSources(sources, context) {
  vm.runInNewContext(sources.join("\n"), context);
  return context;
}
function frames() {
  const queued = new Map();
  let id = 0;
  return {
    queued,
    requestAnimationFrame(fn) { queued.set(++id, fn); return id; },
    cancelAnimationFrame(id) { queued.delete(id); },
    tick() { for (const [key, fn] of [...queued]) { queued.delete(key); fn(); } },
  };
}

test("frame throttle delivers the latest move and remains usable after a failed callback", () => {
  const clock = frames(), received = [];
  const { throttle } = load("state", ["throttle"], clock);
  const schedule = throttle(value => { received.push(value); if (value === 2) throw Error("callback"); });
  schedule(1); schedule(2);
  assert.throws(() => clock.tick(), /callback/);
  schedule(3); schedule.flush(); clock.tick();
  schedule(4); schedule.cancel(); clock.tick();
  assert.deepEqual(received, [2, 3]);
});

test("plan pointer moves retain canvas offsets and cancellation drops the touch and queued move", () => {
  const handlers = {}, locals = { pointers: { 7: {}, 8: {} }, cancelLongPress: noop, stopAutoPan: noop };
  let rects = 0, cancelledAll = 0;
  const moves = [], released = [], clock = frames(), S = { touchDrag: true };
  const chip = { hidden: false };
  const plan = {
    addEventListener: (name, fn) => { handlers[name] = fn; }, classList: { remove: noop },
    parentElement: { querySelector: selector => selector === ".plan-grip-mode" ? chip : null },
    getBoundingClientRect() { rects++; return { left: 10, top: 0 }; },
  };
  locals.autoPanFrom = noop;
  locals.planMove = e => moves.push(e.offsetX);
  const context = {
    ...clock, S, interactionLocals: locals, window: new EventTarget(), setPlannerInputView: noop,
    trackMouseRelease, setPickSlop: noop, plan, hideGripChip: hideGripChipFor(plan),
    registerPlannerController: noop, syncElevationTools: noop, render2D: noop, dropDragProxy: noop,
    cancelPending: noop, endSnapSession: noop, disarmHistoryGesture: noop, finishGestureSave: noop,
    releaseTouchPrecisionTrial: (...args) => released.push(args),
    cancelTouchPrecisionTrial: () => { cancelledAll++; },
  };
  load("state", ["throttle"], context);
  loadSources(interactionSources, context).wireLongPressAndPointerUp();
  handlers.pointermove({clientX: 13}); handlers.pointermove({clientX: 19});
  clock.tick();
  assert.deepEqual(moves, [9]); assert.equal(rects, 1);
  let offset = 12;
  handlers.pointermove({target: plan, clientX: 22, offsetY: 6, get offsetX() { return offset; }});
  offset = 900; // Browser offsets stop being target-relative after dispatch.
  clock.tick();
  assert.deepEqual(moves, [9, 12]); assert.equal(rects, 1);
  handlers.pointermove({clientX: 21});
  handlers.pointercancel({type: "pointercancel", pointerId: 7});
  clock.tick();
  assert.equal(rects, 1); assert.deepEqual(Object.keys(locals.pointers), ["8"]);
  assert.deepEqual(released, [[7, true]]); assert.equal(S.touchDrag, false);
  assert.equal(chip.hidden, true);
  context.window.dispatchEvent(new Event("planner-cancel-gesture"));
  assert.equal(cancelledAll, 1); assert.deepEqual(Object.keys(locals.pointers), []);
});

test("CAD owns the C accelerator until the planner is active", () => {
  const actions = [], document = new EventTarget();
  let editor = "model";
  const c = loadSources(uiSources, { document, activeEditor: () => editor,
    isWalk: () => false, lavaModule: null, runAction: action => actions.push(action),
    plannerOwnsShortcut, plannerShortcutKey });
  c.wireKeyboardShortcuts();
  const key = () => document.dispatchEvent(Object.assign(new Event("keydown", {cancelable: true}), {key: "C"}));
  assert.equal(key(), true); editor = "plan"; assert.equal(key(), false);
  assert.deepEqual(actions, ["rc"]);
});

test("site picker installs one autocomplete and can close before Leaflet starts", async () => {
  const clock = frames(), nodes = [];
  let detached = 0, attached = 0, maps = 0;
  let resolveLeaflet;
  const leaflet = new Promise(resolve => { resolveLeaflet = resolve; });
  const c = load("ui_site", ["openMapModal"], { ...clock, loadLeaflet: () => leaflet, t: k => k,
    S: {site: {}}, document: {body: {appendChild: noop}},
    el(tag, cls, text) {
      const node = { tag, text, style: {}, appendChild: noop, setAttribute: noop, remove: noop };
      nodes.push(node); return node;
    },
    attachAutocomplete() { attached++; return () => { detached++; }; },
  });
  c.openMapModal();
  assert.equal(attached, 1); nodes.find(n => n.text === "cancel").onclick();
  resolveLeaflet({map() { maps++; }});
  await leaflet;
  clock.tick(); assert.equal(maps, 0); assert.equal(detached, 1);
});

test("server-selected models accept a blank choice and explicit choices must exist", () => {
  const {checkListedModel} = load("ui_agent", ["checkListedModel"], {});
  checkListedModel("server", "", ["first"]); checkListedModel("server", "first", ["first"]);
  assert.throws(() => checkListedModel("lmstudio", "", ["first"]), /MODEL_REQUIRED/);
  assert.throws(() => checkListedModel("server", "missing", ["first"]), /SELECTED_MODEL_NOT_AVAILABLE/);
});

test("discarding a card releases its height listener immediately", () => {
  const listeners = new Set(), card = {isConnected: true};
  const c = load("ui_agent", ["regroundWhenHeightsKnown", "releaseProposalCard"], {
    window: {addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn)},
    pendingProposalCard: card,
  });
  c.regroundWhenHeightsKnown(card, {}, noop);
  assert.equal(listeners.size, 1); c.releaseProposalCard();
  assert.equal(listeners.size, 0); assert.equal(c.pendingProposalCard, null);
});

test("late progress from a superseded chat cannot restart the progress display", async () => {
  const result = Promise.withResolvers(), started = Promise.withResolvers(), progress = [];
  const c = load("ui_agent", ["sendCurrent"], {inputEl: {value: "hello"}, busy: false, t: k => k,
    pendingProposalCard: null, agentScope: () => 1, line: noop, conversation: [], persistConversation: noop, setBusy: noop,
    beginAgentProgress: noop, requestSeq: 0, activeRequest: null, AbortController,
    chatAgentConfig: async () => ({}), updateAgentProgress: p => progress.push(p),
    runAgentTurn(_, __, {onProgress}) { started.resolve(onProgress); return result.promise; },
  });
  const pending = c.sendCurrent(), report = await started.promise;
  report("current"); c.activeRequest = {id: 2}; report("old");
  result.resolve({}); await pending; assert.deepEqual(progress, ["current"]);
});

test("rebuilding the nesting pane retires its old resize and key handlers", () => {
  let fills = 0, closes = 0;
  const document = Object.assign(new EventTarget(), {body: {appendChild: noop}}), window = new EventTarget();
  const c = load("ui_nest", ["buildDOM", "destroyDOM", "nestResize", "nestKeydown"], {
    document, window, E: {open: true}, getLang: () => "en", isEn: () => true, T: k => k,
    el: () => ({querySelector: () => new EventTarget(), remove: noop}), root: null,
    mountCabinetShopSetup: noop, cabItems: noop, downloadText: noop, mountCabinetProduction: noop,
    exportCSV: noop, exportDrill: noop, exportDXF: noop, exportPOs: noop, exportQuoteDoc: noop, exportPNG: noop, shopT: k => k,
    fillSheets() { fills++; }, closeNest() { closes++; },
  });
  c.buildDOM(); c.destroyDOM(); window.dispatchEvent(new Event("resize")); assert.equal(fills, 0);
  c.buildDOM(); window.dispatchEvent(new Event("resize"));
  document.dispatchEvent(Object.assign(new Event("keydown"), {key: "Escape"}));
  assert.equal(fills, 1); assert.equal(closes, 1);
});

test("the bridge keeps one request open, runs calls side by side and stops a cancelled one", async () => {
  const answers = [], replies = [], signals = [], slow = Promise.withResolvers();
  let polls = 0, open = 0, most = 0;
  const c = load("agent_external_bridge", ["connection", "pause", "reply", "answer", "loop", "status"], {
    initialized: true, looping: false, running: new Map(), clientId: "client", polling: null, wake: null, clearTimeout, document: { hidden: false },
    agentSession: () => null, agentScope: () => 1, hostedAgent: () => false,
    loadAgentConfig: () => ({ externalBridge: true }), agentBridgeToken: () => "a", window: new EventTarget(), CustomEvent, AbortController, setTimeout,
    executeExternalTool: async (name, args, call) => { signals.push(call.signal); return name === "wait_for" ? slow.promise : { ok: true, name }; },
    fetch: async (url, o) => {
      if (String(url).includes("/reply")) { replies.push(JSON.parse(o.body).id); return { ok: true }; }
      polls++; most = Math.max(most, ++open);
      await new Promise((go) => setTimeout(go, 1));
      open--;
      const next = answers.shift();
      if (!next) { c.initialized = false; return { status: 204 }; }
      return { status: 200, ok: true, json: async () => next };
    },
  });
  answers.push({ id: "slow", name: "wait_for" }, { id: "quick", name: "get_project_summary" }, { id: "slow", cancel: true });
  await c.loop();
  slow.resolve({ ok: true });
  await new Promise((go) => setTimeout(go, 5));
  assert.equal(most, 1);
  assert.equal(polls, 4);
  assert.deepEqual(replies, ["quick"], "the wait did not hold up the next call, and its cancelled answer is dropped");
  assert.equal(signals[0].aborted, true);
});

test("an expanded inspector projects context only while its dock is visible", () => {
  let visible = false, projections = 0;
  const c = load("ui_agent", ["refreshInspector"], {inspector: {open: true}, inspectorPre: {},
    dock: {classList: {contains: () => visible}}, projectAgentContext() { projections++; return {}; }});
  c.refreshInspector(); visible = true; c.refreshInspector(); assert.equal(projections, 1);
});

test("disabling a survey releases the backing store without measuring the plan", () => {
  const overlay = {width: 1800, height: 1000, hidden: false};
  const c = load("ui_survey", ["paintSurvey2D"], {S: {workspace: {}}, overlay});
  c.paintSurvey2D(); c.paintSurvey2D();
  assert.deepEqual(overlay, {width: 0, height: 0, hidden: true});
});

test("stationary candidate previews keep their SVG and pan repaints the plan projection", () => {
  const plan = {clientWidth: 800, clientHeight: 600}, paints = [];
  const c = load("agent_preview", ["previewView", "refreshAgentPreview"], {
    active: {}, S: { SC: 2, OX: 10, OY: 15, CW: 800, CH: 600, planRot: 0 },
    lastSet: {list: ["candidate"], focus: 0}, document: {getElementById: () => plan},
    paintAgentCandidates: (...args) => paints.push(args),
  });
  c.lastSet.view = c.previewView(plan);
  c.refreshAgentPreview(); assert.equal(paints.length, 0);
  c.S.OX++; c.refreshAgentPreview(); assert.deepEqual(paints, [[["candidate"], 0]]);
});

test("panning a sheet changes only its translation and replacing the sheet releases its observer", () => {
  const attrs = new Map(), writes = [], label = {}, page = {style: {}};
  const svg = {parentNode: page, getAttribute: key => attrs.get(key),
    setAttribute(key, value) { writes.push(key); attrs.set(key, value); }};
  let disconnected = 0, rebuild;
  const V = {pane: {querySelector: s => s.includes("svg") ? svg : label, remove: noop}, page: {w: 20, h: 10},
    view: {zoom: 2, x: 0, y: 0}, observer: {disconnect() { disconnected++; }}};
  const c = load("ui_pro_drawing", ["applyView", "hookOnce"], {V, PX_PER_MM: 4,
    onAfterRender: noop, scheduleRender: noop, window: new EventTarget(), hideDrawingView: noop,
    onLangChange(fn) { rebuild = fn; }});
  c.applyView(); V.view.x = 3; c.applyView();
  assert.deepEqual(writes, ["width", "height"]); assert.equal(label.textContent, "50%");
  assert.equal(page.style.transform, "translate(3.0px, 0.0px)");
  c.hookOnce(); rebuild(); assert.equal(disconnected, 1); assert.equal(V.pane, null);
});

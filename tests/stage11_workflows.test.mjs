import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { toolNeedMessage } from "../js/pro_needs.js";
import { parseBinding } from "../js/pro_catalog.js";
import { ACTION_ACCESS } from "../js/ui/action_metadata.js";
import { setLayoutSetId } from "../js/group_frame.js";
import { editingRequired } from "../js/pro_dialog_strings.js";
import { uploadPictures, videoWord } from "../js/video_studio_strings.js";
import { wallTypeText } from "../js/wall_type_strings.js";

const source = file => readFileSync(new URL("../js/" + file, import.meta.url), "utf8");
const noop = () => {};
const need = (bind, sel) => toolNeedMessage(bind, { sel }, "en");

test("12 Ungroup accepts generated furniture", () => {
  const refs = [{}, {}];
  refs.forEach(item => setLayoutSetId(item, "dining"));
  assert.equal(need("act:ungroupItems", { kind: "items", refs }), "");
});

test("13 Design Cabinet uses the inspector opener for an ordinary sofa", async () => {
  const sofa = { type: "sofa" };
  const { run, S, opened, messages } = viewer(1, true);
  S.sel = { kind: "item", ref: sofa };
  assert.equal(run("click:#cabDesignBtn"), true);
  await new Promise(setImmediate);
  assert.deepEqual(opened, [sofa]);
  S.sel = null;
  run("click:#cabDesignBtn");
  await new Promise(setImmediate);
  assert.match(messages[0], /select/i);
});

test("Other prerequisites follow the action's selection", () => {
  assert.ok(need("act:dupSel", { kind: "wall", ref: {} }));
  assert.equal(need("act:dupSel", { kind: "item", ref: {} }), "");
  assert.ok(toolNeedMessage("act:openseg", { segPreview: {} }, "en"));
  assert.equal(need("act:ndPin", { kind: "node", ref: 0 }), "");
  assert.ok(need("act:ndPin", { kind: "node" }));
  assert.ok(need("reveal:#i_variant_box", { kind: "item", ref: { type: "unknown" } }));
});

function viewer(floorRuns = 1, editable = false) {
  const code = source("pro_ribbon.js");
  const clicked = [], messages = [], opened = [];
  const target = { click: () => clicked.push(true) };
  const panel = { querySelector: selector => ({ ...target, disabled: !floorRuns && selector.includes("floor-routes") }) };
  const S = { mep: { runs: Array.from({length: floorRuns}, () => ({layer: "floor", pts: [{}, {}]})) } };
  const messagesSource = code.match(/var MSG = \{[\s\S]*?\n\};/)[0];
  const run = runInNewContext(messagesSource + "\n" + ["M", "refuse", "pressTarget", "runProBinding"].map(name => sourceFunctionText(code, name)).join("\n") + "\nrunProBinding", {
    S, parseBinding, ACTION_ACCESS, toolNeedMessage, editingRequired, canEditPlan: () => editable, he: () => false,
    openSelectedCabinet: async () => {
      if (S.sel?.kind !== "item") return false;
      opened.push(S.sel.ref);
      return true;
    },
    cabinetLoadFailed: error => { throw error; },
    toast: message => messages.push(message), rememberTool: noop, reveal: noop,
    document: { getElementById: () => panel, querySelector: () => target },
    window: {}
  });
  return { run, messages, clicked, S, opened };
}

test("14 Viewer can inspect but cannot edit", () => {
  const { run, clicked } = viewer();
  for (const bind of ["mep:floor-routes", "mep:fixtures", "mep:sys:power", "mep:sys:water",
    "mep:sys:drain", "mep:sys:comms", "mep:sys:hvac", "mep:sys:gas", "click:#videoStudioBtn"])
    assert.equal(run(bind), true, bind);
  assert.equal(clicked.length, 9);
  assert.equal(run("mep:auto"), false);
  assert.equal(run("mep:layer:floor"), false);
  assert.equal(run("act:deleteSel"), false);
});

test("14 Viewer refusal gives no role-changing instruction", () => {
  const { run, messages } = viewer();
  assert.equal(run("act:deleteSel"), false);
  assert.doesNotMatch(messages[0], /switch|change/i);
});

for (const editable of [true, false]) test("15 missing floor routes require drawing a route " + editable, () => {
  const { run, messages } = viewer(0, editable);
  assert.equal(run("mep:floor-routes"), false);
  assert.match(messages[0], /draw a floor route/i);
});

class Element {
  dataset = {};
  children = [];
  style = {};
  classList = { contains: () => true, add: noop, toggle: noop, remove: noop };
  handlers = {};
  constructor(tag) { this.tag = tag; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this.children = children; }
  addEventListener(event, handler) { this.handlers[event] = handler; }
  click() { return this.handlers.click?.call(this); }
  setAttribute() {}
  focus() {}
  querySelector() { return new Element("div"); }
  querySelectorAll() { return []; }
  getContext() { return new Proxy({}, { get: () => noop }); }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find?.(predicate);
      if (found) return found;
    }
  }
}

function harness(file, globals) {
  const modals = [];
  const context = {
    document: { createElement: tag => new Element(tag), getElementById: () => null, body: new Element("body") },
    openModal() {
      const modal = { overlay: new Element(), modal: new Element(), body: new Element(), actions: new Element(),
        onClose(fn) { this.cleanup = fn; }, close() { this.cleanup?.(); this.closed = true; } };
      modals.push(modal);
      return modal;
    },
    window: {}, performance, setTimeout, ...globals
  };
  const code = source(file).replace(/^import .*;$/gm, "").replace(/^export /gm, "");
  runInNewContext(code, context);
  return { context, modals };
}

function video() {
  let camera = { theta: 0, phi: 1, radius: 600 };
  const frames = new Set();
  let id = 0;
  const capture = Promise.withResolvers();
  const started = Promise.withResolvers();
  const { context, modals } = harness("video_studio.js", {
    t: key => key, uploadPictures, videoWord, appendFrameCard: noop, markCurrentFrame: noop,
    has3D: () => true, picture3D: async () => "img", getOrbitCamera: () => camera,
    setOrbitCamera: value => { camera = value; },
    snapshot3D: () => { started.resolve(); return capture.promise; },
    setTimeout: fn => fn(),
    requestAnimationFrame: () => { frames.add(++id); return id; },
    cancelAnimationFrame: n => frames.delete(n)
  });
  return { open: context.openVideoStudio, modals, frames, started, capture, camera: () => camera,
    moveCamera: value => { camera = value; } };
}

test("17 closing during orbit restores camera and leaves only the new player running", async () => {
  const v = video();
  const first = v.open();
  await v.started.promise;
  v.modals[0].close();
  const restored = v.camera().theta;
  const second = v.open({ frames: [{ src: "still" }] });
  v.moveCamera({ theta: 2, phi: 1, radius: 500 });
  second.play();
  v.capture.resolve("picture");
  await new Promise(setImmediate);
  assert.equal(first.isPlaying, false);
  assert.equal(first.frames.length, 0);
  assert.equal(restored, 0);
  assert.equal(v.camera().theta, 2);
  assert.equal(v.frames.size, 1);
  second.pause();
  assert.equal(v.frames.size, 0);
});

test("17 each player cancels only its own animation", () => {
  const v = video();
  const first = v.open({ frames: [{ src: "a" }] });
  first.play();
  const second = new first.constructor();
  second.addFrame({ src: "b" });
  second.play();
  first.pause();
  assert.deepEqual([...v.frames], [2]);
});

test("28 picker offers pictures only", () => {
  const v = video();
  v.open({ frames: [{ src: "still" }] });
  const body = v.modals[0].body;
  assert.equal(body.find(el => el.type === "file").accept, "image/*");
  assert.ok(body.find(el => /upload (images|pictures)<\/span>/i.test(el.innerHTML)));
});

function wallEditor() {
  const S = { walls: [], wallTypes: [{id: "generic", layers: [{thickness: 10}]}] };
  const { context, modals } = harness("ui_wall_types.js", {
    S, guardedWallTool: edit => edit(), ensureWallTypes: noop, canEditPlan: () => true, pushHistory: noop, render2D: noop,
    fillProps: noop, updateCost: noop, WALL_CATEGORIES: [], WALL_MATERIALS: [],
    T: wallTypeText, materialLabel: String, categoryLabel: String, wallTypeName: type => type.id
  });
  context.openWallTypeEditorDialog();
  const modal = modals[0];
  return { S, modal, input: modal.body.find(el => el.type === "number"),
    save: () => modal.actions.children.at(-1).click() };
}

for (const value of ["", "0"]) test("29 refuse invalid thickness " + JSON.stringify(value), () => {
  const { modal, input, save } = wallEditor();
  input.value = value;
  input.handlers.input();
  save();
  assert.ok(!modal.closed);
  assert.ok(modal.body.find(el => el.textContent === wallTypeText("invalidThickness")));
});

test("29 accept and save 1.25 cm", () => {
  const { S, input, save } = wallEditor();
  assert.ok(input.step === "any" || Number.isInteger((1.25 - Number(input.min)) / Number(input.step)));
  input.value = "1.25";
  save();
  assert.equal(S.wallTypes[0].layers[0].thickness, 1.25);
});

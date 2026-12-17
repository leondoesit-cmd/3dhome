import test from "node:test";
import assert from "node:assert/strict";
import { copiedOutlineExtent, outlineExtent, pushPullFaceReady, pushPullFeatureType, pushPullLabel, pushPullStartDepth, pushPullText } from "../js/modeler/push_pull_text.js";
import { contextMenuItems } from "../js/modeler_chrome.js";
import { appendBoundarySketch } from "../js/cad_face_offset.js";
import { extrudeHandlePose } from "../js/modeler_instant3d.js";
import { featureDefaults } from "../js/core/feature_catalog.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const [openPushPullSource] = modelerFunctionTexts(["openPushPull"]);

const plane = { kind: "face", descriptor: { surface: "plane" } };

test("Push/Pull takes exactly one planar face", () => {
  assert.equal(pushPullFaceReady([plane]), true);
  assert.equal(pushPullFaceReady([plane, plane]), false);
  assert.equal(pushPullFaceReady([{ kind: "face", descriptor: { surface: "cylinder" } }]), false);
  assert.equal(pushPullFaceReady([{ kind: "edge" }, plane]), true);
  assert.equal(pushPullFaceReady([]), false);
  assert.equal(pushPullFaceReady(null), false);
});

test("the cut variant opens Extrude Cut, the plain one Extrude", () => {
  assert.equal(pushPullFeatureType("pushpull"), "extrude");
  assert.equal(pushPullFeatureType("pushpullcut"), "extrudeCut");
  assert.equal(pushPullLabel("pushpull"), "Push/Pull");
  assert.equal(pushPullLabel("extrude"), null);
});

test("the desktop context menu offers Push/Pull after Extrude for a picked face", () => {
  const menu = contextMenuItems({ face: true });
  const extrudeAt = menu.findIndex(item => item.id === "extrude");
  assert.equal(menu[extrudeAt + 1].id, "pushpull");
  assert.equal(menu[extrudeAt + 1].group, "action");
  assert.ok(!contextMenuItems({ edge: true }).some(item => item.id === "pushpull"));
});

test("copied arc extrema and rotated ellipse axes determine the starting depth", () => {
  const sketch = { points: [], entities: [] };
  let nextId = 0;
  const from = { u: 0, v: -2 }, to = { u: 0, v: 2 };
  const d = appendBoundarySketch(sketch, [[
    { type: "arc", from, to, center: { u: 0, v: 0 }, mid: { u: 2, v: 0 } },
    { type: "line", from: to, to: from },
  ]], () => ++nextId);
  assert.equal(copiedOutlineExtent(sketch, d), 2);
  assert.equal(pushPullStartDepth(copiedOutlineExtent(sketch, d), 1), 1);
  const ellipse = appendBoundarySketch(sketch, [[
    { type: "ellipse", center: { u: 5, v: 7 }, rx: 4, ry: 1, rot: Math.PI / 4 },
  ]], () => ++nextId);
  assert.ok(Math.abs(copiedOutlineExtent(sketch, ellipse) - Math.sqrt(34)) < 1e-9);
});

function pushPullFixture() {
  const faceA = { ...plane, persistentId: "face", ownerFeatureId: "a" };
  const faceB = { ...faceA, ownerFeatureId: "b" };
  const a = { id: "a", face: faceA }, b = { id: "b", face: faceB };
  const sketch = { id: "sketch", points: [], entities: [] };
  const E = { open: true, docType: "part", def: { parts: [b, a] }, sel: a, topologySelection: [faceA], authoring: { phase: "model" } };
  const state = { pending: true, chosen: null, copied: null, opened: null };
  const deps = {
    E, H: { generation: 1 }, currentHistoryNode: () => 1,
    selectedSketchableFace: () => E.topologySelection[0], selectedSolid: () => E.sel,
    topologyEntriesForPart: part => [part.face], modelRebuildPending: () => state.pending,
    flash: () => {}, pushPullText, ensureSketch: () => sketch, modelLengthUnit: () => "cm",
    lengthFromDocument: value => value, copiedOutlineExtent, outlineExtent, pushPullStartDepth, pushPullFeatureType,
    chooseSketchReference: reference => {
      state.chosen = reference;
      sketch.support = reference;
      E.authoring = { phase: "sketch", sketchId: sketch.id };
      E.def.activeSketch = sketch.id;
    },
    finishSketchWorkflow: () => { E.authoring.phase = "model"; },
    copyFaceBoundary: async part => {
      state.copied = part;
      const vertices = [{ u: 0, v: 0 }, { u: 4, v: 0 }, { u: 4, v: 3 }, { u: 0, v: 3 }];
      let nextId = 0;
      return appendBoundarySketch(sketch, [vertices.map((from, i) => ({
        type: "line", from, to: vertices[(i + 1) % vertices.length],
      }))], () => ++nextId);
    },
    openParametricFeature: (type, params) => { state.opened = { type, params: { ...featureDefaults(type), ...params } }; },
    setTimeout: callback => { state.resume = () => { state.pending = false; callback(); }; },
  };
  const openPushPull = new Function(...Object.keys(deps), `${openPushPullSource}\nreturn openPushPull;`)(...Object.values(deps));
  return { E, a, b, state, openPushPull };
}

test("a waiting Push/Pull yields to a new selection or sketch", async () => {
  for (const change of [
    ({ E, b }) => { E.sel = b; E.topologySelection = [b.face]; },
    ({ E }) => { E.authoring.phase = "reference"; },
  ]) {
    const fixture = pushPullFixture();
    const operation = fixture.openPushPull("pushpull");
    change(fixture);
    fixture.state.resume();
    assert.equal(await operation, false);
    assert.equal(fixture.state.chosen, null);
    assert.equal(fixture.state.copied, null);
  }
});

test("waiting Push/Pull Cut resolves on the original body and opens a blind depth handle", async () => {
  const { a, state, openPushPull } = pushPullFixture();
  const operation = openPushPull("pushpullcut");
  state.resume();
  assert.equal(await operation, true);
  assert.equal(state.chosen.ownerFeatureId, a.id);
  assert.equal(state.copied, a);
  const { type, params } = state.opened;
  assert.equal(type, "extrudeCut");
  assert.equal(params.endCondition, "blind");
  assert.equal(params.depth, 1);
  assert.equal(extrudeHandlePose({}, "z", params)?.key, "depth");
});

test("both commands route to openPushPull", () => {
  const source = moduleSource("js/modeler/part_commands.js");
  assert.match(sourceFunctionText(source, "runCommand"), /id === "pushpull" \|\| id === "pushpullcut"\) openPushPull\(id\)/);
});

test("Push/Pull starts at half the face's smaller side, on a 1-2-5 value", () => {
  assert.equal(outlineExtent([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }]), 3);
  assert.equal(outlineExtent([{ x: 1, y: 1 }]), 0);
  assert.equal(pushPullStartDepth(3, 1), 1);        // 1.5 cm -> 1 cm
  assert.equal(pushPullStartDepth(3, 0.1), 1);      // 15 mm -> 10 mm
  assert.equal(pushPullStartDepth(9, 1), 2);        // 4.5 cm -> 2 cm
  assert.equal(pushPullStartDepth(30, 2.54), 12.7); // 5.9 in -> 5 in
  assert.equal(pushPullStartDepth(0, 1), null);
});

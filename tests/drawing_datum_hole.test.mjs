/* The hole table and the one-pass ordinate and baseline dimensions, driven
   through the drawing controller: placed, followed by the model, undone,
   saved and drawn. */
import test from "node:test";
import assert from "node:assert/strict";
import { drawingRig, plate } from "./helpers/drawing_rig.mjs";
import { dimensionText, ensureSheetDoc, measureDim, sceneToSvg } from "../js/cad_sheet.js";
import { planDatumDimensions, spreadPositions } from "../js/core/drawing_datum_dims.js";
import { boundsCorner, holeTableRows, rimIsHole } from "../js/core/drawing_hole_table.js";
import { sceneToDxf } from "../js/core/dxf_sheet.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const dimTexts = (rig) => {
  const scene = rig.controller.scene(), ids = new Set(rig.doc.dims.map((dim) => dim.id));
  return scene.items.filter((item) => item.type === "text" && ids.has(item.dimId)).map((item) => item.text);
};
const sorted = (list) => [...list].sort((a, b) => a - b);

test("ordinate dimensions place every corner and hole from one datum in one step", async () => {
  const rig = drawingRig();
  rig.controller.setTool("ordinatedims");
  await rig.click(0, 0);
  assert.equal(rig.doc.dims.length, 10);
  assert.deepEqual(rig.steps(), ["Add datum dimensions"]);
  assert.ok(rig.doc.dims.every((dim) => dim.type === "ordinate" && dim.set === rig.doc.dims[0].set));
  assert.deepEqual(sorted(dimTexts(rig).map(Number)), [0, 0, 20, 30, 45, 60, 60, 80, 100].concat(20).sort((a, b) => a - b));
  assert.deepEqual(rig.controller.scene().diagnostics, []);

  // The model grows: the far corner's value follows, the holes stay.
  rig.rebuild([plate(12)]);
  assert.ok(dimTexts(rig).includes("120"), dimTexts(rig).join(" "));
  assert.ok(!dimTexts(rig).includes("100"));

  assert.equal(rig.undo(), "Add datum dimensions");
  assert.equal(rig.doc.dims.length, 0);
});

test("baseline dimensions measure from the datum and stack without crossing", async () => {
  const rig = drawingRig();
  rig.controller.setTool("baselinedims");
  await rig.click(0, 0);
  const dims = rig.doc.dims;
  assert.deepEqual(sorted(dims.filter((d) => d.type === "horizontal").map((d) => Math.round(measureDim(d) * 10))), [20, 60, 80, 100]);
  assert.deepEqual(sorted(dims.filter((d) => d.type === "vertical").map((d) => measureDim(d) * 10)).map(Math.round), [20, 30, 45, 60]);
  // Shortest nearest the part: offsets grow with the value (down is negative).
  const horizontal = dims.filter((d) => d.type === "horizontal").sort((a, b) => measureDim(a) - measureDim(b));
  const levels = horizontal.map((dim) => {
    const scene = rig.controller.scene();
    return Math.max(...scene.items.filter((item) => item.dimId === dim.id && item.type === "text").map((item) => item.y));
  });
  assert.deepEqual(levels, sorted(levels));
  assert.equal(new Set(levels.map(Math.round)).size, levels.length);
  assert.equal(rig.undo(), "Add datum dimensions");
});

test("a cancelled form places nothing and leaves no undo step", async () => {
  const rig = drawingRig();
  rig.reply = () => null;
  rig.controller.setTool("ordinatedims");
  await rig.click(0, 0);
  assert.equal(rig.doc.dims.length, 0);
  assert.deepEqual(rig.steps(), []);
});

test("ordinates on one axis drag as one set, and their values never overlap", async () => {
  const rig = drawingRig();
  rig.reply = () => ({ direction: "x" });
  rig.controller.setTool("ordinatedims");
  await rig.click(0, 0);
  rig.controller.setTool("select");
  const dims = rig.doc.dims, scene = rig.controller.scene();
  const label = scene.items.find((item) => item.dimId === dims[2].id && item.type === "text");
  const at = { x: label.x - .5, y: label.y + 1 };
  const { zoom, ox, oy } = rig.controller.state, screen = (p) => [p.x * zoom + ox, p.y * zoom + oy];
  const before = dims[0].offset;
  rig.controller.pointerDown({ button: 0 }, ...screen(at));
  rig.controller.pointerMove({ button: 0 }, ...screen({ x: at.x, y: at.y + 8 }));
  rig.controller.pointerUp({ button: 0 }, ...screen({ x: at.x, y: at.y + 8 }));
  const offsets = new Set(rig.doc.dims.map((dim) => dim.offset.toFixed(6)));
  assert.equal(offsets.size, 1, "one line of values");
  assert.ok(Math.abs(rig.doc.dims[0].offset - before) > 3);
  rig.undo();
  assert.equal(rig.doc.dims[0].offset, before);

  assert.deepEqual(spreadPositions([10, 10.5, 30], 4).map((v) => Math.round(v * 100) / 100), [8.25, 12.25, 30]);
});

test("ASME writes ordinates unsigned, ISO keeps the sign", () => {
  const dim = { type: "ordinate", axis: "x", measure: -2, refs: [{}, {}] };
  assert.equal(dimensionText(dim, { units: "mm" }), "20");
  assert.equal(dimensionText(dim, { units: "mm", draftingStandard: "ISO" }), "-20");
});

test("the planner takes one dimension per distinct position, centres first", () => {
  const place = { box: { x: 0, y: 0, w: 100, h: 60 }, k: 10, toSheet: (p) => ({ x: p.u * 10, y: 60 - p.v * 10 }) };
  const plans = planDatumDimensions(place, { u: 0, v: 0 }, [
    { u: 2, v: 2, kind: "end" }, { u: 2, v: 5, kind: "centre" }, { u: 4, v: 0, kind: "end" },
  ], { style: "baseline", direction: "x" });
  assert.deepEqual(plans.map((plan) => [plan.point.u, plan.point.kind]), [[2, "centre"], [4, "end"]]);
});

async function withTable(rig = drawingRig()) {
  rig.controller.setTool("holetable");
  await rig.click(0, 0);
  await rig.clickSheet({ x: 30, y: 30 });
  return rig;
}
const tableRows = (rig) => [...rig.controller.scene().annotations.values()].find((entry) => entry.note.kind === "holeTable").rows
  .map((row) => [row.tag, Math.round(row.x * 1000) / 100, Math.round(row.y * 1000) / 100, row.size, row.quantity]);

test("the hole table lists every hole from the picked origin, grouped by size", async () => {
  const rig = await withTable();
  assert.deepEqual(tableRows(rig), [
    ["A1", 20, 20, "⌀10", 3], ["A2", 20, 45, "⌀10", 3], ["A3", 80, 20, "⌀10", 3], ["B1", 60, 30, "⌀20", 1],
  ]);
  assert.deepEqual(rig.steps(), ["Add drawing symbol"]);
  const texts = rig.controller.scene().items.filter((item) => item.annotationId && item.type === "text").map((item) => item.text);
  for (const wanted of ["TAG", "X", "Y", "SIZE", "QTY", "A1", "A2", "A3", "B1", "⌀20", "3"]) assert.ok(texts.includes(wanted), wanted);

  // Saved with the model and rebuilt from it: nothing but view, origin, place.
  const saved = JSON.parse(JSON.stringify(rig.document));
  const stored = saved.drawing.annotations[0];
  assert.deepEqual(Object.keys(stored).sort(), ["id", "kind", "origin", "viewId", "x", "y"]);
  assert.equal(ensureSheetDoc(saved).annotations.length, 1);
  const svg = sceneToSvg(rig.controller.printScene());
  assert.match(svg, />A3</); assert.match(svg, />⌀20</);
  const dxf = flattenDxf(parseDxf(sceneToDxf(rig.controller.printScene()).dxf));
  assert.ok(dxf.texts.some((t) => t.str === "Ø20" && t.layer === "TEXT"));

  assert.equal(rig.undo(), "Add drawing symbol");
  assert.equal((rig.doc.annotations || []).length, 0);
});

test("the table follows the model, origin corner included", async () => {
  const rig = drawingRig();
  rig.controller.setTool("holetable");
  await rig.click(10, 0);                                 // the lower right corner
  await rig.clickSheet({ x: 30, y: 30 });
  assert.equal(rig.doc.annotations[0].origin.corner, "10");
  assert.equal(tableRows(rig)[0][1], -80);
  rig.rebuild([plate(12)]);
  assert.equal(tableRows(rig)[0][1], -100, "measured from the corner that moved");
});

test("a boss of the same size is not listed as a hole", () => {
  const round = { kind: "round", visible: true, u: 0, v: 0, radius: 1 };
  assert.equal(holeTableRows({ circles: [round] }, { u: 0, v: 0 }, { format: String }).length, 1);
  assert.equal(rimIsHole({ positions: [] }, { radius: 1, origin: {}, axis: {} }), null);
  assert.equal(boundsCorner({ u: 10, v: 0 }, { bounds: { u0: 0, u1: 10, v0: 0, v1: 6 } }), "10");
  assert.equal(boundsCorner({ u: 5, v: 0 }, { bounds: { u0: 0, u1: 10, v0: 0, v1: 6 } }), null);
});

test("values beside a view near the frame close up instead of running over it", () => {
  const place = { box: { x: 30, y: 40, w: 100, h: 60 }, k: 2, toSheet: (p) => ({ x: 30 + p.u * 20, y: 100 - p.v * 20 }) };
  const points = [{ u: 0, v: 0, kind: "end" }, { u: 0, v: 3, kind: "end" }];
  const edge = (options) => place.toSheet({ u: 0, v: 0 }).x + planDatumDimensions(place, { u: 0, v: 0 }, points, { direction: "y", ...options })[0].offset;
  // the values end this far left of the view's edge
  assert.equal(30 - edge({}), 10);
  assert.equal(30 - edge({ room: { left: 60 } }), 10);
  assert.equal(30 - edge({ room: { left: 14 } }), 5);
  assert.equal(30 - edge({ room: { left: 2 } }), 3);
});

test("datum dimensions go to the free side and captions never fall onto the next view", () => {
  const rig = drawingRig({ sheet: { views: ["front", "top"], scale: [1, 1] } });
  const places = () => rig.controller.scene().views;
  const top = places().find((place) => place.view.dir === "top"), front = places().find((place) => place.view.dir === "front");
  const upper = top.box.y < front.box.y ? top : front, lower = upper === top ? front : top;
  assert.ok(lower.box.y - upper.box.y - upper.box.h < 40, "the views stand close");
  for (const style of ["ordinate", "baseline"]) {
    const plans = planDatumDimensions(upper, { u: 0, v: 0 }, [{ u: 2, v: 0, kind: "end" }, { u: 5, v: 0, kind: "end" }, { u: 10, v: 0, kind: "end" }],
      { style, direction: "x", room: { below: style === "ordinate" ? 8 : 20, above: 100, left: 100, right: 100 } });
    assert.ok(plans.length && plans.every((plan) => plan.offset > 0), style + " goes above when below is tight");
    const usual = planDatumDimensions(upper, { u: 0, v: 0 }, [{ u: 2, v: 0, kind: "end" }],
      { style, direction: "x", room: { below: 100, above: 100, left: 100, right: 100 } });
    assert.ok(usual.every((plan) => plan.offset < 0), style + " stays below when it fits");
  }
  rig.doc.dims = [{ id: "d", type: "horizontal", viewId: upper.id, refs: [{ u: 0, v: 0 }, { u: 10, v: 0 }], offset: -(lower.box.y - upper.box.y - upper.box.h) }];
  rig.controller.invalidate();
  const caption = rig.controller.scene().items.find((item) => item.viewLabel === upper.id);
  assert.ok(caption.y < upper.box.y, "the caption moved above its view: " + caption.y);
});

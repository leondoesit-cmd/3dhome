/* The drawing sheet as DXF, read back with the app's own DXF reader: layers,
   units, exact circles and arcs, text, and the two export scales. */
import test from "node:test";
import assert from "node:assert/strict";
import { HOLES, drawingRig } from "./helpers/drawing_rig.mjs";
import { DXF_LAYERS, joinArcs, recoverCurves, sceneToDxf } from "../js/core/dxf_sheet.js";
import { DxfDocument } from "../js/core/dxf_writer.js";
import { dxfUnits, flattenDxf, parseDxf } from "../js/dxf_import.js";
import { sceneToSvg, sheetPrintDocument } from "../js/cad_sheet.js";
import { isRtlText, svgTextAnchor } from "../js/cad_sheet/text_direction.js";

const code = (entity, wanted) => entity.g.find(([key]) => key === wanted)?.[1];
const number = (entity, wanted) => Number(code(entity, wanted));
const onLayer = (doc, layer, type) => doc.entities.filter((entity) => code(entity, 8) === layer && (!type || entity.type === type));
const close = (actual, expected, message, tolerance = 2e-3) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, (message || "") + " " + actual + " != " + expected);

/* A 40 x 20 mm slot: two straight sides and two half circles, meshed. */
function slot() {
  const half = (cu, from) => Array.from({ length: 25 }, (_, i) => {
    const a = from + i / 24 * Math.PI;
    return { u: cu + Math.cos(a), v: 1 + Math.sin(a) };
  });
  return { id: "slot", kind: "ext", axis: "z", from: 0, to: 1, pts: [...half(3, -Math.PI / 2), ...half(1, Math.PI / 2)] };
}

test("circles and lines leave on their layers, in the sheet's units and positions", () => {
  const rig = drawingRig();
  const scene = rig.controller.printScene(), place = scene.views[0];
  const { dxf, layers } = sceneToDxf(scene, { unit: "mm" });
  const doc = parseDxf(dxf);
  assert.equal(doc.header.$INSUNITS[70], "4");
  assert.equal(dxfUnits(doc, flattenDxf(doc)).unit, "mm");
  for (const name of Object.keys(DXF_LAYERS)) assert.ok(doc.layers[name], "layer " + name);
  assert.equal(doc.layers.HIDDEN.ltype, "HIDDEN");
  assert.equal(doc.layers.CENTER.ltype, "CENTER");
  assert.ok(layers.VISIBLE && layers.CENTER && layers.TEXT && layers.BORDER);

  const circles = onLayer(doc, "VISIBLE", "CIRCLE");
  assert.equal(circles.length, HOLES.length, "every hole is one circle, not chords");
  for (const hole of HOLES) {
    const at = place.toSheet(hole);                       // paper mm, y down
    const found = circles.find((c) => Math.abs(number(c, 10) - at.x) < .01 && Math.abs(number(c, 20) - (scene.paper.h - at.y)) < .01);
    assert.ok(found, "hole at " + hole.u + "," + hole.v);
    close(number(found, 40), hole.r * 10, "radius");
  }
  const edges = onLayer(doc, "VISIBLE", "LINE").map((e) => Math.hypot(number(e, 11) - number(e, 10), number(e, 21) - number(e, 20)));
  assert.deepEqual(edges.map(Math.round).sort((a, b) => a - b), [60, 60, 100, 100]);
});

test("full size export divides the sheet scale out, inches convert", () => {
  const rig = drawingRig({ sheet: { scale: [2, 1], views: [] } });
  rig.controller.addView("front");
  const scene = rig.controller.printScene(), id = scene.views[0].id;
  const radii = (options) => onLayer(parseDxf(sceneToDxf(scene, options).dxf), "VISIBLE", "CIRCLE").map((c) => number(c, 40)).sort((a, b) => a - b);
  close(radii({ unit: "mm", scale: "paper" })[0], 10, "printed at 2:1");
  close(radii({ unit: "mm", scale: "model" })[0], 5, "full size");
  close(radii({ unit: "in", scale: "model" })[3], 10 / 25.4, "inches", 1e-4);
  const inches = parseDxf(sceneToDxf(scene, { unit: "in" }).dxf);
  assert.equal(inches.header.$INSUNITS[70], "1");
  assert.equal(inches.header.$MEASUREMENT[70], "0");

  // One view alone starts at the origin and carries no sheet furniture.
  const alone = flattenDxf(parseDxf(sceneToDxf(scene, { unit: "mm", scale: "model", viewId: id }).dxf));
  const points = alone.strokes.filter((s) => s.layer === "VISIBLE").flatMap((s) => s.points);
  close(Math.min(...points.map((p) => p.x)), 0);
  close(Math.min(...points.map((p) => p.y)), 0);
  close(Math.max(...points.map((p) => p.x)), 100);
  close(Math.max(...points.map((p) => p.y)), 60);
  assert.ok(!alone.strokes.some((s) => s.layer === "BORDER"));
  assert.throws(() => sceneToDxf(scene, { viewId: "nope" }), /View not found/);
});

test("meshed curves come back as arcs with their centres and radius", () => {
  const rig = drawingRig({ parts: [slot()] });
  const scene = rig.controller.printScene();
  const doc = parseDxf(sceneToDxf(scene, { unit: "mm", scale: "model", viewId: scene.views[0].id }).dxf);
  const arcs = onLayer(doc, "VISIBLE", "ARC");
  assert.equal(arcs.length, 2);
  const byX = arcs.sort((a, b) => number(a, 10) - number(b, 10));
  close(number(byX[0], 10), 10); close(number(byX[1], 10), 30);
  for (const arc of byX) {
    close(number(arc, 20), 10); close(number(arc, 40), 10);
    close((number(arc, 51) - number(arc, 50) + 360) % 360, 180, "half circle", .2);
  }
  // The left end bulges left: it runs anticlockwise from the top to the bottom.
  close(number(byX[0], 50), 90, "start", .2);
  close(number(byX[1], 50), 270, "start", .2);
  assert.equal(onLayer(doc, "VISIBLE", "LINE").length, 2);
});

test("hidden edges go to HIDDEN; dimensions to DIMENSION with readable turned text", async () => {
  const rig = drawingRig({ sheet: { views: ["front", "top"] } });
  rig.controller.setTool("ordinatedims");
  await rig.click(0, 0);
  const scene = rig.controller.printScene();
  const doc = parseDxf(sceneToDxf(scene).dxf), flat = flattenDxf(doc);
  assert.ok(onLayer(doc, "HIDDEN").length >= 2 * 3, "the holes' walls in the top view");
  assert.ok(onLayer(doc, "DIMENSION", "LINE").length >= 10);
  assert.equal(onLayer(doc, "VISIBLE", "LINE").filter((e) => number(e, 8) === 0).length, 0);
  const values = flat.texts.filter((t) => t.layer === "DIMENSION");
  assert.deepEqual([...new Set(values.map((t) => t.str))].sort(), ["0", "100", "20", "30", "45", "60", "80"]);
  // X values read from the bottom: the app's reader sees them turned a quarter.
  const hundred = values.find((t) => t.str === "100");
  close(Math.abs(Math.sin(hundred.angle)), 1, "rotated text", 1e-6);
  const width = values.find((t) => t.str === "45");
  close(Math.sin(width.angle), 0, "level text", 1e-6);
});

test("Hebrew, diameter and degree signs survive the file", () => {
  const rig = drawingRig();
  rig.doc.notes.push({ id: "n1", x: 40, y: 40, text: "קדח ⌀10 בזווית 45° ±0.1", leader: null });
  rig.controller.invalidate();
  const scene = rig.controller.printScene();
  const { dxf } = sceneToDxf(scene);
  assert.ok(!/[^\x00-\x7f]/.test(dxf), "R2000 text stays ASCII");
  const note = flattenDxf(parseDxf(dxf)).texts.find((t) => t.str.startsWith("קדח"));
  assert.equal(note.str, "קדח Ø10 בזווית 45° ±0.1");
});

test("Hebrew sheet text reads right to left in SVG without moving", () => {
  assert.ok(isRtlText("10 קדחים."));
  assert.ok(!isRtlText("⌀10 H7 קדח"));
  assert.ok(!isRtlText("12.5"));
  assert.equal(svgTextAnchor("start", "קדח"), "end");
  assert.equal(svgTextAnchor("end", "קדח"), "start");
  assert.equal(svgTextAnchor("middle", "קדח"), "middle");
  assert.equal(svgTextAnchor("end", "Hole"), "end");
  const rig = drawingRig();
  rig.doc.notes.push({ id: "n1", x: 40, y: 40, text: "הערה 3.", leader: null });
  rig.doc.notes.push({ id: "n2", x: 40, y: 50, text: "NOTE 3.", leader: null });
  rig.controller.invalidate();
  const svg = sceneToSvg(rig.controller.printScene());
  assert.match(svg, /text-anchor="end" direction="rtl"[^>]*>הערה 3\.</);
  assert.match(svg, /text-anchor="start" fill[^>]*>NOTE 3\.</);
});

test("curve recovery keeps polygons, closes circles and joins split arcs", () => {
  const chords = (sides, radius, from = 0, span = 2 * Math.PI) => Array.from({ length: sides }, (_, i) => [0, 1].map((end) => {
    const a = from + (i + end) / sides * span;
    return [50 + radius * Math.cos(a), 40 + radius * Math.sin(a)];
  }));
  assert.deepEqual(recoverCurves(chords(6, 10)).map((c) => c.type), Array(6).fill("line"), "a hexagon stays a hexagon");
  const [circle, ...rest] = recoverCurves(chords(36, 10));
  assert.equal(rest.length, 0);
  assert.equal(circle.type, "circle");
  close(circle.x, 50); close(circle.y, 40); close(circle.r, 10);
  const halves = [{ x: 0, y: 0, r: 5, a0: 0, a1: Math.PI }, { x: 0, y: 0, r: 5, a0: Math.PI, a1: 2 * Math.PI }];
  assert.deepEqual(joinArcs(halves).map((c) => c.type), ["circle"]);
  assert.equal(joinArcs([halves[0], { x: 0, y: 0, r: 5, a0: 4, a1: 5 }]).length, 2);
});

test("an ellipse is written with its longer axis first", () => {
  const out = new DxfDocument({ layers: { A: { color: 1 } } });
  const points = (entity) => flattenDxf(parseDxf(entity.toString())).strokes[0].points;
  // Named axis along x, 10 long, the other 20: a quarter from +x to +y.
  out.ellipse("A", 0, 0, 10, 0, 2, 0, Math.PI / 2);
  const ellipse = parseDxf(out.toString()).entities[0];
  assert.ok(number(ellipse, 40) <= 1);
  const drawn = points(out);
  close(drawn[0].x, 10); close(drawn[0].y, 0);
  close(drawn.at(-1).x, 0); close(drawn.at(-1).y, 20);
});

test("print asks for the sheet's own paper size", () => {
  const svg = sceneToSvg({ paper: { w: 420, h: 297 }, items: [] });
  assert.match(sheetPrintDocument(svg), /@page\{size:420mm 297mm;margin:0\}/);
  assert.ok(sheetPrintDocument(svg).endsWith(svg));
  assert.match(sheetPrintDocument("<svg/>"), /@page\{margin:0\}/);
});

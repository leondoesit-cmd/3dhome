/* The sheet-metal flat pattern as DXF: the blank on CUT, bend centre lines on
   BEND_UP or BEND_DOWN, read back with the app's own reader at true size. */
import test from "node:test";
import assert from "node:assert/strict";
import { addEdgeFlange, createSheetMetalPart, flatPattern } from "../js/cad_sheet_metal.js";
import { flatPatternDxf } from "../js/core/dxf_sheet.js";
import { hemRollsDown } from "../js/cad_sheet_hinge.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const close = (actual, expected, message, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, (message || "") + " " + actual + " != " + expected);

/* Model units are centimetres: a 100 x 60 mm base of 1.5 mm sheet. */
function bent() {
  const sheet = createSheetMetalPart({ thickness: .15, insideRadius: .15, kFactor: .4, base: { width: 10, height: 6 },
    cornerRelief: { type: "rectangular", width: .2 } });
  addEdgeFlange(sheet, "right", 2, 90);
  addEdgeFlange(sheet, "top", 1.5, -45);
  return sheet;
}

test("cut, bend up and bend down leave on their own layers at true size", () => {
  const sheet = bent(), pattern = flatPattern(sheet);
  const { dxf, notes, width, height } = flatPatternDxf(pattern, { unit: "mm", name: "Cover", material: "AISI 304" });
  const doc = parseDxf(dxf), flat = flattenDxf(doc);
  assert.equal(doc.header.$INSUNITS[70], "4");
  assert.deepEqual(["CUT", "BEND_UP", "BEND_DOWN", "NOTES"].filter((name) => !doc.layers[name]), []);
  assert.notEqual(doc.layers.BEND_UP.ltype, doc.layers.BEND_DOWN.ltype);

  const cut = flat.strokes.filter((s) => s.layer === "CUT");
  assert.equal(cut.length, 1, "one closed outline");
  assert.ok(cut[0].closed);
  assert.equal(cut[0].points.length, pattern.outline.length + 1, "the reader repeats the first corner to close it");
  assert.deepEqual(cut[0].points.at(-1), cut[0].points[0]);
  const x0 = Math.min(...pattern.outline.map((p) => p.x)), y0 = Math.min(...pattern.outline.map((p) => p.y));
  pattern.outline.forEach((p, i) => {
    close(cut[0].points[i].x, (p.x - x0) * 10, "x" + i);
    close(cut[0].points[i].y, (p.y - y0) * 10, "y" + i);
  });
  close(Math.max(...cut[0].points.map((p) => p.x)), width);
  close(Math.max(...cut[0].points.map((p) => p.y)), height);
  close(width, 100 + (20 - pattern.bends[0].deduction * 10), "base plus the developed flange", 1e-6);

  const line = (layer) => flat.strokes.filter((s) => s.layer === layer);
  assert.equal(line("BEND_UP").length, 1);
  assert.equal(line("BEND_DOWN").length, 1);
  const up = pattern.bends.find((bend) => bend.edge === "right");
  close(line("BEND_UP")[0].points[0].x, (up.line[0].x - x0) * 10);
  close(line("BEND_UP")[0].points[1].x, (up.line[1].x - x0) * 10);
  const down = pattern.bends.find((bend) => bend.edge === "top");
  close(line("BEND_DOWN")[0].points[0].y, (down.line[0].y - y0) * 10);

  assert.deepEqual(notes, ["UP 90° R1.5", "DOWN 45° R1.5"]);
  const texts = flat.texts.filter((t) => t.layer === "NOTES");
  assert.ok(texts.some((t) => t.str === "UP 90° R1.5"));
  assert.ok(texts.some((t) => t.str === "Cover"), "summary starts with the part name");
  // The note of the vertical bend line reads along it.
  close(Math.abs(Math.sin(texts.find((t) => t.str.startsWith("UP")).angle)), 1);
});

test("inches scale the whole pattern", () => {
  const pattern = flatPattern(bent());
  const mm = flatPatternDxf(pattern, { unit: "mm" }), inch = flatPatternDxf(pattern, { unit: "in" });
  close(inch.width, mm.width / 25.4, "width", 1e-6);
  const doc = parseDxf(inch.dxf), cut = flattenDxf(doc).strokes.find((s) => s.layer === "CUT");
  assert.equal(doc.header.$INSUNITS[70], "1");
  close(Math.max(...cut.points.map((p) => p.x)), mm.width / 25.4, "read back", 1e-6);
});

test("rolled hinge tabs are bends up with their roll note", () => {
  const sheet = createSheetMetalPart({ thickness: .15, insideRadius: .15, base: { width: 10, height: 6 } });
  sheet.hinge = { edge: "top", radius: .2, straight: .5, count: 2, pitch: 5, width: 3, offset: 1 };
  const pattern = flatPattern(sheet);
  const { dxf, notes } = flatPatternDxf(pattern);
  const flat = flattenDxf(parseDxf(dxf));
  assert.equal(flat.strokes.filter((s) => s.layer === "BEND_UP").length, 2);
  assert.equal(flat.strokes.filter((s) => s.layer === "BEND_DOWN").length, 0);
  assert.equal(flat.strokes.filter((s) => s.layer === "CUT").length, 1);
  assert.deepEqual(notes, ["ROLL UP 270° R2", "ROLL UP 270° R2"]);
});

test("the hem's layer follows the face the plate's hinge really rolls towards", () => {
  const sheet = createSheetMetalPart({ thickness: .15, insideRadius: .15, base: { width: 10, height: 6 } });
  sheet.hinge = { edge: "top", radius: .2, straight: .5, count: 2, pitch: 5, width: 3, offset: 1 };
  sheet.sourcePartId = "blank";
  const document = (span) => ({ sheetMetal: sheet, parts: [{ id: "blank", kind: "box", x0: 0, x1: 10, y0: 0, y1: 6, z0: 0, z1: 6, ...span }] });
  // flat plate on the floor: the blank's +y is the model's +z, so it is seen from below
  assert.equal(hemRollsDown(document({ y1: .15 })), true);
  assert.equal(hemRollsDown(document({ z1: .15 })), false);
  assert.equal(hemRollsDown({ sheetMetal: { ...sheet, hinge: undefined }, parts: [] }), false);
  const { dxf, notes } = flatPatternDxf(flatPattern(sheet), { hemDown: true });
  const flat = flattenDxf(parseDxf(dxf));
  assert.equal(flat.strokes.filter((s) => s.layer === "BEND_DOWN").length, 2);
  assert.equal(flat.strokes.filter((s) => s.layer === "BEND_UP").length, 0);
  assert.deepEqual(notes, ["ROLL DOWN 270° R2", "ROLL DOWN 270° R2"]);
});

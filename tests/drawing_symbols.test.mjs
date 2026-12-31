/* GD&T frames, datum features, surface finish and weld symbols: the rules they
   are checked against, the strokes they draw, and their life on a sheet. */
import test from "node:test";
import assert from "node:assert/strict";
import { drawingRig, plate } from "./helpers/drawing_rig.mjs";
import { removeViewFromSheet, sceneToSvg, sheetDimIssues } from "../js/cad_sheet.js";
import {
  GDT_CHARACTERISTICS, controlFrameItems, datumFeatureItems, gdtGlyph, nextDatumLetter, surfaceFinishItems,
  validateControlFrame, validateSurfaceFinish, validateWeldSymbol, weldSymbolItems, WELD_TYPES,
} from "../js/core/drawing_symbols.js";
import { formatTolerance } from "../js/cad_sheet/annotations.js";
import { sceneToDxf } from "../js/core/dxf_sheet.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const code = (wanted) => (error) => error.code === wanted;
const texts = (items) => items.filter((item) => item.type === "text").map((item) => item.text);
const finite = (items) => JSON.stringify(items, (key, value) => (typeof value === "number" && !Number.isFinite(value) ? "BAD" : value)).includes("BAD") === false;

test("a control frame is checked against the drafting rules", () => {
  const good = { characteristic: "position", tolerance: .005, diameter: true, modifier: "M", datums: [{ letter: "a" }, { letter: "B", modifier: "M" }, {}] };
  assert.deepEqual(validateControlFrame(good).datums.map((d) => d.letter + d.modifier), ["A", "BM"]);
  assert.throws(() => validateControlFrame({ ...good, tolerance: 0 }), code("gdtTolerance"));
  assert.throws(() => validateControlFrame({ characteristic: "flatness", tolerance: .001, datums: [{ letter: "A" }] }), code("gdtDatumForbidden"));
  assert.throws(() => validateControlFrame({ characteristic: "parallelism", tolerance: .001 }), code("gdtDatumRequired"));
  assert.throws(() => validateControlFrame({ characteristic: "flatness", tolerance: .001, diameter: true }), code("gdtDiameter"));
  assert.throws(() => validateControlFrame({ ...good, datums: [{}, { letter: "B" }] }), code("gdtDatumOrder"));
  assert.throws(() => validateControlFrame({ ...good, datums: [{ letter: "I" }] }), code("gdtDatumLetter"));
  assert.throws(() => validateControlFrame({ ...good, datums: [{ letter: "A" }, { letter: "A" }] }), code("gdtDatumRepeat"));
  assert.throws(() => validateControlFrame({ characteristic: "totalRunout", tolerance: .001, datums: [{ letter: "A", modifier: "M" }] }), code("gdtModifier"));
  for (const kind of Object.keys(GDT_CHARACTERISTICS)) {
    const glyph = gdtGlyph(kind, 0, 0, 3);
    assert.ok(glyph.length && finite(glyph), kind + " has a finite glyph");
  }
});

test("the frame's text and compartments follow the sheet's units", () => {
  const value = { characteristic: "position", tolerance: .0013, diameter: true, datums: [{ letter: "A" }] };
  assert.equal(formatTolerance(.0013, { units: "mm" }), "0.013");
  assert.equal(formatTolerance(.0013, { units: "cm" }), "0.0013");
  const built = controlFrameItems(value, (v) => formatTolerance(v, { units: "mm" }));
  assert.deepEqual(texts(built.items), ["0.013", "A"]);
  assert.equal(built.items[0].type, "rect");
  assert.ok(built.w > built.h && finite(built.items));
});

test("datum letters skip I, O and Q and continue in pairs", () => {
  assert.equal(nextDatumLetter([]), "A");
  assert.equal(nextDatumLetter([{ kind: "datum", letter: "A" }, { kind: "datum", letter: "B" }]), "C");
  const used = [..."ABCDEFGHJKLMNPRSTUVWXYZ"].map((letter) => ({ kind: "datum", letter }));
  assert.equal(nextDatumLetter(used), "AA");
  const built = datumFeatureItems({ letter: "b" }, { x: 0, y: 20 }, { x: 1, y: 0 });
  assert.deepEqual(texts(built.items), ["B"]);
  // The triangle stands on the target.
  const base = built.items.find((item) => item.type === "poly").pts.slice(1);
  assert.ok(base.every((p) => Math.abs(p.y - 20) < 1e-9));
});

test("surface finish symbols follow ISO 1302 forms", () => {
  assert.equal(validateSurfaceFinish({ roughness: "3,2" }).roughness, "Ra 3.2");
  assert.equal(validateSurfaceFinish({ roughness: "Rz 6.3" }).roughness, "Rz 6.3");
  assert.throws(() => validateSurfaceFinish({ roughness: "" }), code("finishValue"));
  assert.throws(() => validateSurfaceFinish({ roughness: "smooth" }), code("finishValue"));
  const count = (process) => surfaceFinishItems({ process, roughness: "1.6" }).items.filter((i) => i.type === "line" || i.type === "circle").length;
  assert.equal(count("machined"), count("any") + 1);
  assert.equal(surfaceFinishItems({ process: "none" }).items.filter((i) => i.type === "circle").length, 1);
});

test("weld symbols draw arrow side below the reference line and other side above", () => {
  assert.throws(() => validateWeldSymbol({ arrow: { type: "" } }), code("weldType"));
  for (const type of WELD_TYPES.filter(Boolean)) {
    const built = weldSymbolItems({ arrow: { type, contour: "convex", finish: "g" } });
    assert.ok(built.items.length > 1 && finite(built.items), type);
  }
  const ys = (value) => weldSymbolItems(value).items.slice(1).filter((item) => item.type === "line").flatMap((item) => [item.y1, item.y2]);
  assert.ok(Math.max(...ys({ arrow: { type: "fillet" } })) > 0 && Math.min(...ys({ arrow: { type: "fillet" } })) >= 0);
  assert.ok(Math.min(...ys({ other: { type: "fillet" } })) < 0 && Math.max(...ys({ other: { type: "fillet" } })) <= 0);
  // ISO 2553 system A adds the dashed identification line; AWS does not.
  const dashed = (iso) => weldSymbolItems({ arrow: { type: "v" } }, { iso }).items.filter((item) => item.style === "dimRef").length;
  assert.equal(dashed(true), 1);
  assert.equal(dashed(false), 0);
  const full = weldSymbolItems({ arrow: { type: "fillet", size: "5", length: "50-100" }, allAround: true, field: true, tail: "GMAW" });
  assert.deepEqual(texts(full.items), ["5", "50-100", "GMAW"]);
});

async function placed(rig, tool, at, reply) {
  rig.controller.setTool(tool);
  rig.reply = reply;
  await rig.click(...at);                               // the leader's target
  const target = rig.view().toSheet({ u: at[0], v: at[1] });
  await rig.clickSheet({ x: target.x + 30, y: target.y - 25 });
  return (rig.doc.annotations || []).at(-1);
}

test("each symbol is placed with a leader bound to the model, saved, drawn and undone", async () => {
  const rig = drawingRig();
  const gdt = await placed(rig, "gdt", [10, 3], () => ({ tolerance: "0.05", datum0: "A" }));
  const datum = await placed(rig, "datumfeature", [5, 0], () => ({}));
  const finish = await placed(rig, "surfacefinish", [5, 6], () => ({}));
  const weld = await placed(rig, "weldsymbol", [0, 3], () => ({ arrowsize: "4" }));
  assert.deepEqual(rig.doc.annotations.map((a) => a.kind), ["gdt", "datum", "finish", "weld"]);
  assert.equal(gdt.tolerance, .005, "kept in model units");
  assert.equal(datum.letter, "A");
  assert.equal(finish.roughness, "Ra 1.6");
  assert.equal(weld.arrow.size, "4");
  assert.equal(weld.other, null);
  for (const note of rig.doc.annotations) assert.ok(note.leader.pid, note.kind + " is bound to a named edge");

  const scene = () => rig.controller.scene();
  const tip = (id) => scene().annotations.get(id).target.x;
  const before = tip(gdt.id), width = rig.view().box.w;
  rig.rebuild([plate(12)]);
  assert.equal(rig.view().box.w - width, 20);
  assert.ok(Math.abs(tip(gdt.id) - before - 10) < 1e-6, "the frame's arrow follows the right edge (view stays centred)");
  assert.deepEqual(scene().diagnostics, []);

  const svg = sceneToSvg(rig.controller.printScene());
  for (const wanted of [">0.05<", ">A<", ">Ra 1.6<", ">4<"]) assert.ok(svg.includes(wanted), wanted);
  const dxf = parseDxf(sceneToDxf(rig.controller.printScene()).dxf);
  assert.ok(dxf.entities.some((e) => e.g.some(([c, v]) => c === 8 && v === "SYMBOL")));
  assert.ok(flattenDxf(dxf).texts.some((t) => t.str === "Ra 1.6"));
  assert.equal(JSON.parse(JSON.stringify(rig.document)).drawing.annotations.length, 4);

  assert.equal(rig.undo(), "Add drawing symbol");
  assert.equal(rig.doc.annotations.length, 3);
});

test("a symbol is dragged by its offset from the target, edited and deleted as one step each", async () => {
  const rig = drawingRig();
  const gdt = await placed(rig, "gdt", [10, 3], () => ({ tolerance: "0.05", datum0: "A" }));
  const c = rig.controller;
  c.setTool("select");
  const scene = c.scene(), value = scene.items.find((item) => item.annotationId === gdt.id && item.text === "0.05");
  const { zoom, ox, oy } = c.state, screen = (x, y) => [x * zoom + ox, y * zoom + oy];
  const start = { x: value.x + 1, y: value.y - 1 }, dx = gdt.dx;
  c.pointerDown({ button: 0 }, ...screen(start.x, start.y));
  c.pointerMove({ button: 0 }, ...screen(start.x + 7, start.y));
  c.pointerUp({ button: 0 }, ...screen(start.x + 7, start.y));
  assert.ok(Math.abs(rig.doc.annotations[0].dx - dx - 7) < 1e-6);
  rig.undo();
  assert.equal(rig.doc.annotations[0].dx, dx);

  rig.reply = () => ({ tolerance: "0.1" });
  await c.editAnnotation(gdt.id);
  assert.equal(rig.doc.annotations[0].tolerance, .01);
  assert.equal(rig.doc.annotations[0].datums[0].letter, "A", "what the form did not change stays");
  rig.undo();
  assert.equal(rig.doc.annotations[0].tolerance, .005);

  c.select({ kind: "annotation", id: gdt.id });
  assert.equal(c.deleteSelection(), true);
  assert.equal(rig.doc.annotations.length, 0);
  rig.undo();
  assert.equal(rig.doc.annotations.length, 1);
});

test("applying an unchanged weld form keeps an empty side empty", async () => {
  const rig = drawingRig();
  const weld = await placed(rig, "weldsymbol", [0, 3], () => ({ arrowtype: "", othertype: "v" }));
  assert.equal(weld.arrow, null);
  rig.reply = () => ({});
  await rig.controller.editAnnotation(weld.id);
  assert.equal(rig.doc.annotations[0].arrow, null);
  assert.equal(rig.doc.annotations[0].other.type, "v");
});

test("a refused value returns to the form and stores nothing", async () => {
  const rig = drawingRig();
  let asked = 0;
  const symbol = await placed(rig, "gdt", [10, 3], () => (++asked === 1 ? { characteristic: "flatness", tolerance: "0.02", datum0: "A" } : null));
  assert.equal(asked, 2);
  assert.equal(symbol, undefined);
  assert.equal(rig.messages.length, 1);
  assert.deepEqual(rig.steps(), []);
});

test("a lost target is reported and a deleted view takes its symbols", async () => {
  const rig = drawingRig({ sheet: { views: ["front", "top"] } });
  await placed(rig, "gdt", [10, 3], () => ({ tolerance: "0.05", datum0: "A" }));
  rig.doc.annotations[0].leader.pid = "feature:gone:edge";
  rig.controller.invalidate();
  assert.equal(sheetDimIssues(rig.controller.scene()).filter((issue) => issue.kind === "annotation").length, 1);
  const front = rig.doc.views[0].id;
  removeViewFromSheet(rig.doc, front);
  assert.equal(rig.doc.annotations.length, 0);
});

test("a datum box beside a view's caption leaves the caption where it was", () => {
  const rig = drawingRig();
  const caption = () => rig.controller.scene().items.find((item) => item.viewLabel).y;
  const before = caption(), place = rig.controller.scene().views[0];
  const note = (dx) => ({ id: "d1", kind: "datum", letter: "A", leader: { viewId: place.id, u: 1, v: 0 }, dx, dy: 9 });
  rig.doc.annotations = [note(0)];
  rig.controller.invalidate();
  assert.equal(caption(), before, "the box under one corner is beside the caption");
  rig.doc.annotations = [{ ...note(0), leader: { viewId: place.id, u: 5, v: 0 } }];
  rig.controller.invalidate();
  assert.ok(caption() > before + 5, "a box right under the middle still pushes the caption down");
});

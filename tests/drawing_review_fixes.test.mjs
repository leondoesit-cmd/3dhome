/* What a review of the drawing symbols, tables and DXF found: each case drew
   or exported something that was not so. */
import test from "node:test";
import assert from "node:assert/strict";
import { drawingRig, plate, ring } from "./helpers/drawing_rig.mjs";
import { buildSheetScene, ensureSheetDoc } from "../js/cad_sheet.js";
import { holeTableItems, holeTableRows, viewHoles } from "../js/core/drawing_hole_table.js";
import { holeCallouts } from "../js/core/hole_callout.js";
import { sceneToDxf } from "../js/core/dxf_sheet.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const code = (entity, wanted) => entity.g.find(([key]) => key === wanted)?.[1];
const onLayer = (doc, layer, type) => doc.entities.filter((entity) => code(entity, 8) === layer && (!type || entity.type === type));
const exported = (rig, options = {}) => parseDxf(sceneToDxf(rig.controller.printScene(), options).dxf);

test("facets the profile names as separate edges stay straight in DXF", () => {
  // A quarter turn in four 22.5 degree facets, closed by three sides.
  const pts = [...Array.from({ length: 5 }, (_, i) => ({ u: 4 * Math.cos(i * Math.PI / 8), v: 4 * Math.sin(i * Math.PI / 8) })), { u: -3, v: 4 }, { u: -3, v: 0 }];
  const part = { id: "facets", kind: "ext", axis: "z", from: 0, to: 1, pts };
  const rig = drawingRig({ parts: [part] });
  const scene = rig.controller.printScene();
  // The same sheet with the kernel's named straight edges.
  const index = new Map(pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], at = (p) => ({ x: p.u, y: p.v, z: 1 });
    return ["f:" + i, { kind: "edge", persistentId: "f:" + i, descriptor: { curve: "line", endpoints: [at(a), at(b)] } }];
  }));
  const doc = parseDxf(sceneToDxf({ ...scene, topologyIndex: index }, { viewId: scene.views[0].id }).dxf);
  assert.equal(onLayer(doc, "VISIBLE", "ARC").length, 0);
  assert.equal(onLayer(doc, "VISIBLE", "LINE").length, pts.length);
});

test("a pattern's copies are named where the pattern puts them, not by their size", () => {
  const def = { sketches: [{ id: "s", plane: "front", points: [{ id: "p", x: 2, y: 2 }], entities: [] }], features: [
    { id: "h", type: "hole", params: { sketchId: "s", layout: "grid", rows: 1, columns: 1, axis: "z", diameter: 10, depth: 1, x: 2, y: 2 } },
    { id: "p1", type: "pattern", params: { scope: "feature", seedFeatureId: "h", mode: "linear", axis: "x", count: 3, spacing: 3 } },
  ] };
  const [row] = holeCallouts(def);
  assert.equal(row.quantity, row.worldPoints.length + row.copyPoints.length);
  const seat = row.worldPoints[0];
  assert.deepEqual(row.copyPoints.map((p) => [p.x - seat.x, p.y - seat.y]), [[3, 0], [6, 0]]);

  const basis = { right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 } };
  const round = (u, v) => ({ kind: "round", visible: true, radius: .5, u, v });
  const rows = [{ id: "h", callout: "M10", axis: basis.forward, quantity: 2, worldPoints: [{ x: 0, y: 0, z: 0 }], copyPoints: [{ x: 5, y: 0, z: 0 }] }];
  // The plain hole of the same size comes first in the projection.
  const table = holeTableRows({ basis, circles: [round(0, 0), round(2, 3), round(5, 0)] }, { u: 0, v: 0 }, { rows, format: String });
  assert.deepEqual(Object.fromEntries(table.map((entry) => [entry.u + "," + entry.v, entry.size])), { "0,0": "M10", "5,0": "M10", "2,3": "⌀1" });
});

test("an open notch is not a hole", () => {
  const round = (closed) => ({ kind: "round", visible: true, radius: 1, u: 0, v: 0, rim: { circle: { closed } } });
  assert.equal(viewHoles({ circles: [round(false)] }).length, 0);
  assert.equal(viewHoles({ circles: [round(true)] }).length, 1);
});

test("a hole table without its origin prints no coordinates, in DXF too", async () => {
  const rig = drawingRig();
  rig.controller.setTool("holetable");
  await rig.click(0, 0);
  await rig.clickSheet({ x: 40, y: 40 });
  const note = rig.doc.annotations[0];
  assert.equal(note.kind, "holeTable");
  const cells = () => flattenDxf(exported(rig)).texts.map((t) => t.str);
  assert.ok(!cells().includes("?"));
  note.origin = { pid: "feature:gone:edge", kind: "edge", at: "a", u: 0, v: 0 };
  rig.controller.invalidate();
  const rows = rig.controller.scene().annotations.get(note.id).rows.length;
  assert.equal(cells().filter((value) => value === "?").length, rows * 2);
  assert.ok(holeTableItems([{ tag: "A1", x: 1, y: 2, size: "5", quantity: 1, first: true }], 0, 0, String).items.some((item) => item.text === "1"));
});

const gdtOn = async (rig, u, v) => {
  rig.controller.setTool("gdt");
  rig.reply = () => ({ tolerance: "0.05", datum0: "A" });
  await rig.click(u, v);
  const target = rig.view().toSheet({ u, v });
  await rig.clickSheet({ x: target.x + 30, y: target.y - 25 });
  rig.reply = null;
  return rig.doc.annotations.at(-1);
};

test("a symbol on unnamed geometry says so when that geometry moves away", async () => {
  // Unnamed: the profile's ids are not offered, as for another model's view.
  const rig = drawingRig();
  const note = await gdtOn(rig, 10, 3);
  assert.ok(note.leader.pid);
  const { on } = note.leader;
  assert.equal(on, undefined, "a named target needs no witness");
  note.leader = { viewId: note.leader.viewId, u: 10, v: 3, on: { edge: [0, 1] } };
  rig.controller.invalidate();
  const lost = () => rig.controller.scene().annotations.get(note.id).dangling;
  assert.equal(lost(), false);
  rig.rebuild([plate(12)]);
  assert.equal(lost(), true, "the right edge is no longer there");
  rig.rebuild([plate(10)]);
  assert.equal(lost(), false);
});

test("applying an unchanged control frame keeps the exact tolerance in any unit", async () => {
  const rig = drawingRig();
  const note = await gdtOn(rig, 10, 3);
  note.tolerance = .0001; note.projected = .0123457;
  rig.doc.units = "in";
  await rig.controller.editAnnotation(note.id);
  assert.equal(rig.doc.annotations[0].tolerance, .0001);
  assert.equal(rig.doc.annotations[0].projected, .0123457);
  rig.reply = () => ({ tolerance: "0.01" });
  await rig.controller.editAnnotation(note.id);
  assert.ok(Math.abs(rig.doc.annotations[0].tolerance - .0254) < 1e-12);
});

test("an ISO weld's identification line stays dashed in DXF", async () => {
  const rig = drawingRig({ sheet: { draftingStandard: "ISO" } });
  rig.controller.setTool("weldsymbol");
  rig.reply = () => ({ arrowtype: "", othertype: "fillet" });
  await rig.click(0, 3);
  await rig.clickSheet({ x: 60, y: 60 });
  const doc = exported(rig);
  assert.equal(onLayer(doc, "SYMBOL_DASHED", "LINE").length, 1);
  assert.equal(doc.layers.SYMBOL_DASHED.ltype, "HIDDEN");
});

test("a copied view keeps its symbols when the first one is deleted", async () => {
  const rig = drawingRig();
  const note = await gdtOn(rig, 10, 3), first = rig.view().id;
  rig.controller.select({ kind: "view", id: first });
  const copy = rig.controller.duplicateSelectedView();
  assert.equal(rig.doc.annotations.length, 2);
  assert.equal(rig.doc.annotations[1].leader.viewId, copy.id);
  assert.notEqual(rig.doc.annotations[1].id, note.id);
});

test("one exported view takes its callouts and section letters along", () => {
  const rig = drawingRig();
  const id = rig.view().id;
  rig.doc.notes.push({ id: "n1", x: 40, y: 40, text: "2x DRILL", leader: { viewId: id, u: 2, v: 2 } });
  rig.doc.notes.push({ id: "n2", x: 40, y: 80, text: "SHEET NOTE", leader: null });
  rig.controller.invalidate();
  const texts = flattenDxf(exported(rig, { viewId: id })).texts.map((t) => t.str);
  assert.ok(texts.includes("2x DRILL"));
  assert.ok(!texts.includes("SHEET NOTE"));
});

test("damaged annotations and unknown units in a file do not stop the sheet", () => {
  for (const annotations of [[null], "x", { a: 1 }, [{ id: "r", kind: "revisionTable", rows: {} }], [{ id: "r", kind: "revisionTable", rows: [null] }]]) {
    const rig = drawingRig();
    rig.document.drawing.annotations = annotations;
    rig.controller.invalidate();
    assert.ok(rig.controller.scene().items.length > 10, JSON.stringify(annotations));
    // A sheet built without the migration must survive too.
    const doc = { ...structuredClone(rig.doc), annotations: Array.isArray(annotations) ? annotations : [] };
    assert.ok(buildSheetScene(doc, null).items.length);
  }
  const def = { drawing: { views: [], units: "<img src=x onerror=1>", secondaryUnits: "constructor" } };
  const doc = ensureSheetDoc(def);
  assert.equal(doc.units, "mm");
  assert.equal(doc.secondaryUnits, "");
});

test("the automatic layout keeps the front view clear of the revision table", async () => {
  const big = { id: "big", kind: "ext", axis: "z", from: 0, to: 1, pts: [{ u: 0, v: 0 }, { u: 16, v: 0 }, { u: 16, v: 14 }, { u: 0, v: 14 }], holes: [ring(3, 3, 1)] };
  for (const scale of ["fit", [1, 1]]) {
    const rig = drawingRig({ parts: [big], sheet: { scale } });
    await rig.controller.editRevisions?.();
    if (!rig.doc.annotations?.length) rig.doc.annotations = [{ id: "r", kind: "revisionTable", x: null, y: null, rows: [{ rev: "A", description: "INITIAL RELEASE", date: "2026-12-24", by: "" }] }];
    rig.controller.invalidate();
    const scene = rig.controller.scene(), table = [...scene.annotations.values()][0].box, view = scene.views[0].box;
    assert.ok(!(view.x < table.x + table.w && table.x < view.x + view.w && view.y < table.y + table.h && table.y < view.y + view.h), "scale " + scale);
  }
});

/* The revision table: its last row and the title block's REV are one fact. */
import test from "node:test";
import assert from "node:assert/strict";
import { drawingRig } from "./helpers/drawing_rig.mjs";
import { sceneToSvg, titleBlockBox } from "../js/cad_sheet.js";
import { nextRevision, revisionRows } from "../js/core/drawing_revision_table.js";
import { sceneToDxf } from "../js/core/dxf_sheet.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const later = () => new Promise((resolve) => setImmediate(resolve));
async function add(rig, values = {}) {
  rig.reply = () => values;
  rig.controller.setTool("revisiontable");
  await later();
}
const printed = (rig) => rig.controller.scene().items.filter((item) => item.annotationId && item.type === "text").map((item) => item.text);

test("revisions run A, B, ... skipping the letters that read as digits", () => {
  assert.equal(nextRevision(""), "A");
  assert.equal(nextRevision("-"), "A");
  assert.equal(nextRevision("A"), "B");
  assert.equal(nextRevision("H"), "J");
  assert.equal(nextRevision("Y"), "AA");
  assert.equal(nextRevision("AY"), "BA");
  assert.equal(nextRevision("02"), "03");
  assert.equal(nextRevision("P1"), "P2");
});

test("adding a revision moves the title block's REV with it", async () => {
  const rig = drawingRig();
  await add(rig, { description: "INITIAL RELEASE", by: "LK" });
  await add(rig, { description: "Hole moved" });
  assert.deepEqual(revisionRows(rig.doc).map((row) => row.rev), ["A", "B"]);
  assert.equal(rig.doc.title.revision, "B");
  assert.deepEqual(rig.steps(), ["Update revision table", "Update revision table"]);
  assert.ok(printed(rig).includes("Hole moved"));
  assert.ok(!printed(rig).includes("ZONE"), "no zone column until a row has one");

  // Editing REV in the title block relabels the last row, never an earlier one.
  rig.doc.title.revision = "C";
  rig.controller.invalidate();
  assert.deepEqual(revisionRows(rig.doc).map((row) => row.rev), ["A", "C"]);
  assert.ok(printed(rig).includes("C"));

  rig.undo();
  assert.equal(rig.doc.title.revision, "A");
  assert.equal(revisionRows(rig.doc).length, 1);
});

test("the table sits in the top right of the frame, clear of the title block and views", async () => {
  const rig = drawingRig({ sheet: { views: ["front", "top", "right", "iso"], scale: "fit" } });
  await add(rig, { description: "INITIAL RELEASE" });
  const scene = rig.controller.scene(), box = [...scene.annotations.values()][0].box;
  assert.ok(Math.abs(box.x + box.w - scene.frame.x1) < 1e-9 && Math.abs(box.y - scene.frame.y0) < 1e-9);
  assert.ok(box.y + box.h < titleBlockBox(rig.doc).y);
  for (const view of scene.views) {
    const overlap = view.box.x < box.x + box.w && box.x < view.box.x + view.box.w && view.box.y < box.y + box.h && box.y < view.box.y + view.box.h;
    assert.ok(!overlap, "view " + view.view.dir + " is under the table");
  }
});

test("a repeated letter is refused without an undo step; a removed row hands REV back", async () => {
  const rig = drawingRig();
  await add(rig);
  await add(rig);
  const steps = rig.steps().length;
  let asked = 0;
  rig.reply = () => (++asked === 1 ? { rev: "A" } : null);
  rig.controller.setTool("revisiontable");
  await later();
  assert.equal(asked, 2, "the form comes back");
  assert.equal(rig.steps().length, steps);
  assert.equal(rig.messages.length, 1);

  const table = rig.doc.annotations.find((entry) => entry.kind === "revisionTable");
  const box = rig.controller.scene().annotations.get(table.id).box;
  rig.reply = () => ({ remove: true });
  await rig.controller.editAnnotation(table.id, { x: box.x + 5, y: box.y + 13 });   // the second row
  assert.equal(revisionRows(rig.doc).length, 1);
  assert.equal(rig.doc.title.revision, "A");
});

test("Hebrew revision text is saved, printed right to left and exported", async () => {
  const rig = drawingRig();
  await add(rig, { description: "שינוי קוטר 8." });
  assert.equal(JSON.parse(JSON.stringify(rig.document)).drawing.annotations[0].rows[0].description, "שינוי קוטר 8.");
  assert.match(sceneToSvg(rig.controller.printScene()), /direction="rtl"[^>]*>שינוי קוטר 8\.</);
  const dxf = flattenDxf(parseDxf(sceneToDxf(rig.controller.printScene()).dxf));
  assert.ok(dxf.texts.some((t) => t.str === "שינוי קוטר 8."));
});

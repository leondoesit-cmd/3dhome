/* Drawing annotations and DXF export in the editor: runs the commands of
   js/drawing_annotation_commands.js and downloads the DXF files. */
import { hemRollsDown } from "../cad_sheet_hinge.js";
import { flatPattern } from "../cad_sheet_metal.js";
import { flatPatternDxf, sceneToDxf } from "../core/dxf_sheet.js";
import { drawingMaterialName } from "../cad_appearances.js";
import { isAnnotationTool } from "../drawing_annotation_commands.js";
import { annotationText as T } from "../drawing_annotation_strings.js";
import { E } from "../modeler.js";
import { prepareConfiguredDrawingExport } from "./drawing_sheet.js";
import { sheetForm } from "./drawing_sheet_forms.js";
import { drawingDocument, drawingSheet } from "./drawing_sheet_render.js";
import { flash } from "./drawing_sheet_touch.js";
import { downloadBytes } from "./export_measure.js";
import { setMode } from "./library_io.js";
import { setTool } from "./sketch_workflow.js";

const fileName = (suffix) => ((E.docType === "assembly" ? E.assembly?.name : E.def?.name) || "drawing").replace(/[\\/:*?"<>|\s]+/g, "_") + suffix;
const failed = (error) => flash(T("dxfFailed", { error: String(error.message || error) }), 6000);
const unitField = (value) => ({ key: "unit", label: T("dxfUnit"), type: "select", value: value === "in" ? "in" : "mm", choices: [{ value: "mm", label: "mm" }, { value: "in", label: "in" }] });

async function exportSheetDxf() {
  const doc = drawingDocument();
  if (!doc) return;
  const answer = await sheetForm(T("exportDxf"), [
    { key: "view", label: T("dxfContent"), type: "select", value: "", choices: [{ value: "", label: T("dxfSheet") }, ...doc.views.map((view) => ({ value: view.id, label: view.label || view.dir }))] },
    { key: "scale", label: T("dxfScale"), type: "select", value: "paper", choices: [{ value: "paper", label: T("dxfPaper") }, { value: "model", label: T("dxfModel") }] },
    unitField(doc.units),
  ], T("dxfHint"), { drawingOnly: true });
  if (!answer) return;
  try {
    await prepareConfiguredDrawingExport();
    const { dxf, layers, skipped, otherScales } = sceneToDxf(drawingSheet().printScene(), { unit: answer.unit, scale: answer.scale, viewId: answer.view || null });
    downloadBytes(dxf, fileName(".dxf"), "application/dxf");
    const notes = [T("dxfDone", { n: Object.values(layers).reduce((sum, count) => sum + count, 0) }), skipped.shaded && T("dxfShaded"), skipped.images && T("dxfImages"),
      otherScales.length && T("dxfOther", { list: otherScales.join(", ") })].filter(Boolean);
    flash(notes.join(" · "), notes.length > 1 ? 7000 : undefined);
  } catch (error) { failed(error); }
}

export async function exportFlatPatternDxf() {
  if (!E.def?.sheetMetal) { flash(T("needSheet")); return; }
  const def = E.def, answer = await sheetForm(T("flatDxf"), [unitField(def.drawing?.units)], T("dxfFlatHint"));
  if (!answer || E.def !== def) return;
  try {
    // flatPattern reads the live history, so a stale blank is refused, not cut.
    const { dxf, notes } = flatPatternDxf(flatPattern(def), { unit: answer.unit, name: def.name, material: def.sheetMetal.material || drawingMaterialName(def), hemDown: hemRollsDown(def) });
    downloadBytes(dxf, fileName("-flat.dxf"), "application/dxf");
    flash(T("dxfDone", { n: notes.length * 2 + 2 }));
  } catch (error) { failed(error); }
}

export function wireDrawingAnnotations(root) {
  root.querySelector("#mdSheetDxf")?.addEventListener("click", exportSheetDxf);
}

/** Runs a catalog command of this feature; false when the id is not one. */
export function runDrawingAnnotationCommand(id) {
  if (id === "flatdxf") { exportFlatPatternDxf(); return true; }
  if (!isAnnotationTool(id) && !["revisiontable", "drawingdxf"].includes(id)) return false;
  if (E.mode !== "drawing") setMode("drawing");
  if (id === "drawingdxf") exportSheetDxf(); else setTool(id);
  return true;
}

/* The drawing's annotation tools as data: their buttons on the drawing toolbar
   and their entries in the command catalog. js/modeler/drawing_annotation_ui.js
   runs them; this file has no editor in it, so Node can load the catalog. */
import { annotationText } from "./drawing_annotation_strings.js";

// Tools that wait for a pick on the sheet, with the icon each one wears.
export const ANNOTATION_TOOL_ICONS = Object.freeze({
  ordinatedims: "ph-steps", baselinedims: "ph-align-left-simple", holetable: "ph-table", gdt: "ph-crosshair-simple",
  datumfeature: "ph-text-aa", surfacefinish: "ph-check-fat", weldsymbol: "ph-fire",
});
const ACTION_ICONS = { revisiontable: "ph-clock-counter-clockwise" };

export const isAnnotationTool = (tool) => Object.hasOwn(ANNOTATION_TOOL_ICONS, tool);
export const annotationToolHint = (tool) => (!isAnnotationTool(tool) ? ""
  : annotationText(["ordinatedims", "baselinedims", "holetable"].includes(tool) ? "hint_" + tool : "hint_symbol"));

/** Buttons for the drawing toolbar; the toolbar's own wiring arms them. */
export function annotationToolbarHTML() {
  return Object.entries({ ...ANNOTATION_TOOL_ICONS, ...ACTION_ICONS }).map(([tool, icon]) =>
    '<button type="button" data-drawing-tool="' + tool + '"><i class="ph ' + icon + '"></i><span>' + annotationText(tool) + "</span></button>").join("");
}
export const sheetDxfButtonHTML = () =>
  '<button type="button" id="mdSheetDxf"><i class="ph ph-file-dashed"></i><span>' + annotationText("exportDxf") + "</span></button>";

const TERMS = {
  ordinatedims: "ordinate dimension datum zero running coordinate one pass", baselinedims: "baseline dimension datum parallel one pass",
  holetable: "hole table chart origin tag xy location size quantity", gdt: "gd&t gdt geometric tolerance position flatness perpendicularity iso 1101 asme y14.5",
  datumfeature: "datum feature symbol reference letter gd&t", surfacefinish: "surface finish roughness texture ra rz symbol",
  weldsymbol: "weld symbol fillet butt groove aws iso 2553", revisiontable: "revision table rev block change history title",
  drawingdxf: "dxf export drawing layers cad laser", flatdxf: "dxf flat pattern sheet metal unfold cut bend up down laser",
};

/** Command catalog entries (js/modeler_commands.js). */
export function drawingAnnotationCommands({ editor: E, activeParts }) {
  const hasModel = () => (E.docType === "assembly" ? !!E.assembly?.components?.length : !!(E.def && activeParts(E.def).length));
  const drawing = (id, icon, key) => ({ id, icon, label: annotationText(key), group: annotationText("group"), terms: TERMS[id], available: hasModel, reason: () => annotationText("needPart") });
  return [
    ...Object.entries({ ...ANNOTATION_TOOL_ICONS, ...ACTION_ICONS }).map(([id, icon]) => drawing(id, icon, id)),
    drawing("drawingdxf", "ph-file-dashed", "exportDxf"),
    { id: "flatdxf", icon: "ph-book-open", label: annotationText("flatDxf"), group: annotationText("group"), terms: TERMS.flatdxf,
      available: () => E.docType === "part" && !!E.def?.sheetMetal, reason: () => annotationText("needSheet") },
  ];
}

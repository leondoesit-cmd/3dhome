/* PDF plan → walls. A vector PDF (an architect's export, not a scan) is read
   in the browser: js/plan_recog/vector_plan.js finds walls, doors and
   openings and its own scale, js/ml/window_pipeline.js decides the windows
   with two small local models, and the DXF importer's apply step puts the
   walls on this floor with the rooms named from the sheet's text. Nothing
   leaves the machine. The file picker is in js/pro_actions.js. */
import { S, WALL_H } from "./state.js";
import { t } from "./i18n.js";
import { flash } from "./ui.js";
import { generatedChangePermission } from "./redesign.js";
import { applyDxf } from "./ui_dxf_import.js";
import { readPagePrimitives } from "./plan_recog/pdf_primitives.js";
import { recognizeVectorPlan, vectorPlanToPlanner } from "./plan_recog/vector_plan.js";
import { refinePlanWindows } from "./ml/window_pipeline.js";

const PDF_MODULE = "../vendor/pdfjs/pdf.min.mjs";
const PDF_WORKER = "../vendor/pdfjs/pdf.worker.min.mjs";

/** Sheet texts in the planner frame of `graph` (room names come from them). */
export function planTexts(texts, graph) {
  const k = graph.cmPerUnit, o = graph.origin;
  return texts.map((x) => ({ str: x.str, x: (x.x - o.x) * k, z: (x.y - o.y) * k, size: (x.size || 0) * k }));
}

export async function importPdfPlanFile(file) {
  if (!generatedChangePermission(S, "document.import_blueprint").ok) { flash(t("redesign_protected"), "error"); return; }
  let dismiss = flash(t("pdfplan_reading"));
  let doc = null;
  try {
    const pdfjs = await import(PDF_MODULE);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(PDF_WORKER, import.meta.url).href;
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    let pageNo = 1;
    if (doc.numPages > 1) {
      const answer = window.prompt(t("pdfplan_page", { n: doc.numPages }), "1");
      if (answer == null) { dismiss(); return; }
      pageNo = Math.max(1, Math.min(doc.numPages, Math.round(Number(answer)) || 1));
    }
    const page = await doc.getPage(pageNo);
    const prims = await readPagePrimitives(page, pdfjs.OPS);
    const recognized = recognizeVectorPlan(prims);
    if (!recognized.walls.length) { dismiss(); flash(t("pdfplan_none"), "error"); return; }
    dismiss(); dismiss = flash(t("pdfplan_windows"));
    const refined = await refinePlanWindows(recognized, page, { rescale: (k) => recognizeVectorPlan(prims, { cmPerUnit: k }) });
    const firstId = S.idc;
    const graph = vectorPlanToPlanner(refined.plan, { firstId, height: WALL_H, phase: "existing" });
    const message = applyDxf({ graph, texts: planTexts(prims.texts, graph), underlay: { ref: null, dropped: 0 } },
      { name: file.name, replace: !S.walls.length, firstId });
    dismiss();
    flash(refined.warning ? message + " " + t("pdfplan_no_models") : message);
  } catch (err) {
    dismiss();
    console.error("PDF plan import", err);
    flash(err && err.code === "DXF_REFUSED" ? err.message : t("pdfplan_err"), "error");
  } finally {
    if (doc?.destroy) doc.destroy();
  }
}

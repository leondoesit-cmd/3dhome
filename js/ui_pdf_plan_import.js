/* PDF plan → walls. A vector PDF (an architect's export, not a scan) is read
   in the browser: js/plan_recog/vector_plan.js finds walls, doors and
   openings and its own scale, js/ml/window_pipeline.js decides the windows
   with two small local models, and the DXF importer's apply step puts the
   walls on this floor with the rooms named from the sheet's text. Nothing
   leaves the machine. The file picker is in js/pro_actions.js. */
import { canEditPlan, planPlace, S, WALL_H } from "./state.js";
import { t } from "./i18n.js";
import { flash } from "./ui.js";
import { applyAfterFloorSwitches, floorById } from "./floors.js";
import { generatedChangePermission } from "./redesign.js";
import { applyDxf } from "./ui_dxf_import.js";
import { readPagePrimitives } from "./plan_recog/pdf_primitives.js";
import { recognizeVectorPlan, vectorPlanToPlanner } from "./plan_recog/vector_plan.js";
import { pageUnderlay } from "./plan_recog/page_underlay.js";
import { refinePlanWindows } from "./ml/window_pipeline.js";

const PDF_MODULE = "../vendor/pdfjs/pdf.min.mjs";
const PDF_WORKER = "../vendor/pdfjs/pdf.worker.min.mjs";

/** Sheet texts in the planner frame of `graph` (room names come from them). */
export function planTexts(texts, graph) {
  const k = graph.cmPerUnit, o = graph.origin;
  return texts.map((x) => ({ str: x.str, x: (x.x - o.x) * k, z: (x.y - o.y) * k, size: (x.size || 0) * k }));
}

function choosePdfPage(numPages) {
  if (numPages === 1) return 1;
  let message = t("pdfplan_page", { n: numPages });
  let answer = "1";
  while (true) {
    answer = window.prompt(message, answer);
    if (answer == null) return null;
    const page = Number(answer);
    if (Number.isInteger(page) && page >= 1 && page <= numPages) return page;
    message = t("pdfplan_page_invalid", { n: numPages });
  }
}

async function applyPdfPlan(graph, texts, sheet, target) {
  const message = await applyDxf({ graph, texts, underlay: { ref: sheet, dropped: 0 } },
    { ...target, replace: false, keepSheet: true });
  if (!message) return;
  // applyDxf may have remapped the IDs and fresh.begin may have created a new floor.
  const floorId = target.fresh ? S.workspace.activeFloor : target.floorId;
  const detail = { floorId, wallIds: graph.walls.map(w => w.id), texts };
  window.dispatchEvent(new CustomEvent("plan-imported", { detail }));
  return message;
}

export async function importPdfPlanFile(file, { fresh } = {}) {
  if (!canEditPlan()) { flash(t("fl_viewer_ro"), "error"); return; }
  if (!generatedChangePermission(S, "document.import_blueprint").ok) { flash(t("redesign_protected"), "error"); return; }
  const { id, activeFloor: floorId } = S.workspace;
  const place = planPlace(S);
  const targetExists = () => S.workspace.id === id &&
    planPlace({workspace:{...S.workspace,activeFloor:floorId}}) === place &&
    (S.workspace.activeFloor === floorId || !!floorById(floorId));
  const checkTarget = () => {
    if (!targetExists()) throw Object.assign(new Error(t("pdfplan_target_lost")), { code: "DXF_REFUSED" });
  };
  let dismiss = flash(t("pdfplan_reading"));
  let doc = null;
  try {
    const pdfjs = await import(PDF_MODULE);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(PDF_WORKER, import.meta.url).href;
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    checkTarget();
    const pageNo = choosePdfPage(doc.numPages);
    if (pageNo == null) { dismiss(); return; }
    const page = await doc.getPage(pageNo);
    const prims = await readPagePrimitives(page, pdfjs.OPS);
    checkTarget();
    const recognized = recognizeVectorPlan(prims);
    if (!recognized.walls.length) { dismiss(); flash(t("pdfplan_none"), "error"); return { status: "no-walls", page: pageNo }; }
    dismiss(); dismiss = flash(t("pdfplan_windows"));
    const refined = await refinePlanWindows(recognized, page, { rescale: (k) => recognizeVectorPlan(prims, { cmPerUnit: k }) });
    const read = (firstId) => vectorPlanToPlanner(refined.plan, { firstId, height: WALL_H, phase: "existing" });
    // the sheet stays under the walls, to check them against; without it the walls still come in
    const sheet = await pageUnderlay(page, read(1), prims, file.name).catch(() => null);
    const message = await applyAfterFloorSwitches(() => {
      checkTarget();
      const firstId = 1, graph = read(firstId);
      const texts = planTexts(prims.texts, graph);
      return applyPdfPlan(graph, texts, sheet, { name: file.name, firstId, floorId, fresh });
    });
    dismiss();
    if (!message) return;
    flash(refined.warning ? message + " " + t("pdfplan_no_models") : message);
  } catch (err) {
    dismiss();
    console.error("PDF plan import", err);
    flash(err && err.code === "DXF_REFUSED" ? err.message : t("pdfplan_err"), "error");
  } finally {
    if (doc?.destroy) doc.destroy();
  }
}

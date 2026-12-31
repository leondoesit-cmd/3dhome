// STEP export of the open document as a product tree: assemblies, parts and
// bodies keep their names, colours and instances (js/cad_kernel/step_structure.js).
import { evaluateInCadWorker } from "../core/cad_worker_client.js";
import { structuredStepTree } from "../core/evaluate_document.js";
import { documentLookups } from "./evaluate_session.js";
import { evalText } from "./evaluate_strings.js";
import { E } from "../modeler.js";

/* Null when the document is a part whose bodies have no exact history of
   their own; the caller then writes its one rebuilt solid. */
export async function structuredStepExport(onProgress) {
  const { root, sources, missing } = structuredStepTree(documentLookups()), assembly = E.docType === "assembly";
  if (missing.length) { if (!assembly) return null; throw new Error(evalText("stepMissing", { names: missing.join(", ") })); }
  if (!root || root.children && !root.children.length) return null;
  // Assembled bodies may carry imported tolerances; the same limit as before.
  return evaluateInCadWorker({ kind: "structured-step", root, sources, ...(assembly ? { maxToleranceCm: 0.005 } : {}) }, { scope: assembly ? "assembly-step" : "part-step", onProgress });
}

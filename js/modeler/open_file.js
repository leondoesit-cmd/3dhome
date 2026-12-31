/* "Open a file" on the editor's start screen: one picker for everything the
   editor reads, sent to the importer that knows the format. */
import { importProjectBundle } from "../cad_project_bundle.js";
import { t } from "../modeler_strings.js";
import { importStepDocument, openImportedBundle } from "./document_io.js";
import { flash } from "./drawing_sheet_touch.js";
import { openMeshImport } from "./reference_mesh_ui.js";

const KINDS = { step: "step", stp: "step", stl: "mesh", "3mf": "mesh", obj: "mesh", mforge: "bundle", json: "bundle" };
export const modelFileKind = name => KINDS[String(name).split(".").pop().toLowerCase()] || null;

export async function openModelFile(file) {
  const kind = modelFileKind(file.name);
  if (kind === "step") return importStepDocument(file);
  if (kind === "mesh") return openMeshImport(file);
  try {
    if (!kind) throw new Error(file.name);
    await openImportedBundle(await importProjectBundle(file));
  } catch (error) { flash(t("errBundle") + ": " + String(error.message || error)); }
}
export function pickModelFile() {
  const input = document.createElement("input");
  input.type = "file"; input.accept = Object.keys(KINDS).map(k => "." + k).join(",");
  input.addEventListener("change", () => { if (input.files[0]) void openModelFile(input.files[0]); });
  input.click();
}

// The library file: saved models and assemblies together with the stored
// geometry (imported meshes, STEP bodies) their records only refer to.
import { collectAttachmentReferences, exportAttachmentRecords } from "./attachment_store.js";
import { libraryBundle } from "./model_library_store.js";

/* `missing` counts geometry this browser no longer has. The rest of the library
   is still worth exporting, so the caller says so instead of failing. */
export async function packLibrary(models, assemblies) {
  const bundle = { ...libraryBundle(models, assemblies), attachments: [] };
  let missing = 0;
  for (const reference of collectAttachmentReferences(bundle).values()) {
    try { bundle.attachments.push(...await exportAttachmentRecords(reference)); } catch { missing++; }
  }
  return { bundle, missing };
}

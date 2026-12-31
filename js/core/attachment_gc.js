import { otherEditorTabOpen } from "./editor_tabs.js";
import { readLocalProject } from "../persist.js";
import { openDatabase, openLegacy, openNamed, storeRequest } from "./project_databases.js";
import { isAttachmentReference, deleteAttachment, listAttachmentIds } from "./attachment_store.js";

function collect(value,reachable) {
  if (typeof value==="string" && /^[\[{]/.test(value.trim())) {
    try { collect(JSON.parse(value),reachable); } catch(error) {}
    return;
  }
  if (!value || typeof value!=="object") return;
  if (isAttachmentReference(value)) { reachable.set(value.attachmentId,value); return; }
  if (Array.isArray(value)) value.forEach((item)=>collect(item,reachable));
  else Object.values(value).forEach((item)=>collect(item,reachable));
}

async function readStores(open, ...names) {
  const db = await open();
  try {
    const results = [];
    for (const name of names) {
      if (db.objectStoreNames.contains(name)) {
        results.push(await storeRequest(db, name, "readonly", store => store.getAll()));
      }
    }
    return results.flat();
  } finally {
    db.close();
  }
}

/* What the editor calls. Another editor tab may need geometry only its own undo
   steps still name; an orphan costs some disk until the next time. */
export async function collectUnusedAttachments(liveRoots=[],{otherTab=otherEditorTabOpen}={}) {
  return await otherTab() ? null : garbageCollectAttachments(liveRoots);
}

/** Delete only attachments unreachable from every known persistent root. */
export async function garbageCollectAttachments(liveRoots=[]) {
  const reachable=new Map();
  liveRoots.forEach((root)=>collect(root,reachable));
  if (typeof localStorage!=="undefined") {
    collect(readLocalProject(),reachable);
    for (const key of ["home3d_models","home3d_assemblies"]) collect(localStorage.getItem(key),reachable);
    for (let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if (/^home3d_(auto|modeler_draft)(:|$)/.test(key || "")) collect(localStorage.getItem(key),reachable);
    }
  }
  if (typeof indexedDB!=="undefined") {
    // A failed scan aborts the collection. Retaining an orphan is preferable
    // to deleting exact geometry still referenced by a recovery/version root.
    const roots=await Promise.all([
      readStores(() => openDatabase("home3d_model_library"), "models", "assemblies", "drafts"),
      readStores(openLegacy, "projects"),
      readStores(openNamed, "projects", "local"),
      readStores(() => openDatabase("home3d_recovery"), "snapshots"),
    ]);
    roots.flat().forEach((root)=>collect(root,reachable));
  }
  const all=await listAttachmentIds(), removed=[];
  for (const id of all) if (!reachable.has(id)) { await deleteAttachment(id); removed.push(id); }
  return {reachable:reachable.size,removed};
}

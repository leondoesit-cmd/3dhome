/* Open a home that was read from this browser's last save. It counts as saved
   only while it is still the stored one and nobody has edited since it opened. */
import { t } from "../i18n.js";
import { flash } from "../ui.js";
import { getDirtyRevision, markSaved } from "../persist.js";
import { loadLocalProject } from "../core/project_store.js";
import { importProject } from "./project_import.js";

export async function openStored(raw, { wanted, installed } = {}) {
  const beforeInstall = wanted && (async () => await loadLocalProject() === raw);
  if (!await importProject(raw, { wanted, beforeInstall })) return false;
  installed?.();
  const revision = getDirtyRevision();
  flash(t("f_loaded"), "success");
  if (await loadLocalProject() === raw) markSaved(revision);
  return true;
}

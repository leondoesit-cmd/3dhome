/* "Merge" on a body mirror: a mirrored copy that meets its original becomes one
   body with it. Laid out like a merged pattern (see fusePatternInstances): the
   copy is stored on the original as a `merges3d` record of the mirror step, so
   drawing, export and mass read it, and relayCopies renews it after an edit. */
import { booleanBrep, disposeBrep, placeBrep, shapeSolidCount } from "../cad_kernel.js";
import { mirroredMerge } from "../core/layout_copies.js";
import { partPatternRotations, patternRotationTransform } from "../core/pattern_geometry.js";
import { E, refreshAll } from "../modeler.js";
import { exactBrepForPart, partSupportsExactMesh } from "../modeler_part_geometry.js";
import { t } from "../modeler_strings.js";
import { flash } from "./drawing_sheet_touch.js";
import { invalidatePartMeshAfterEdit, queueExactMesh } from "./prefs_snap.js";

/* Two halves that share a face are one solid when joined; two that only share
   an edge, or stand apart, are still two. */
async function joinsIntoOne(host, copy) {
  const made = [];
  const keep = async (promise) => { const brep = await promise; made.push(brep); return brep; };
  try {
    const [a, b] = [await keep(exactBrepForPart(host)), await keep(exactBrepForPart(copy))];
    const [left, right] = [await keep(placeBrep(a, turnOf(host))), await keep(placeBrep(b, turnOf(copy)))];
    const alone = await shapeSolidCount(left) + await shapeSolidCount(right);
    return await shapeSolidCount(await keep(booleanBrep("union", left, right))) < alone;
  } finally { for (const brep of made) disposeBrep(brep); }
}
const turnOf = (part) => patternRotationTransform(partPatternRotations(part));

export async function fuseMirroredCopy(host, copy, feature) {
  if (!partSupportsExactMesh(host) || !partSupportsExactMesh(copy)) return false;
  const def = E.def, standing = () => E.def === def && def.parts.includes(host) && def.parts.includes(copy);
  try {
    if (!await joinsIntoOne(host, copy) || !standing()) return false;
  } catch (error) {
    console.warn("Mirror merge failed:", error);
    if (E.def === def) flash(t("mirrorMergeFail"));
    return false;
  }
  (host.merges3d ||= []).push({ ...mirroredMerge(host, copy), featureId: feature.id, patternFeatureId: feature.id, patternSourceId: host.featureId });
  def.parts = def.parts.filter((part) => part !== copy);
  invalidatePartMeshAfterEdit(host);
  queueExactMesh(host);
  if (E.sel === copy) E.sel = host;
  refreshAll();
  return true;
}

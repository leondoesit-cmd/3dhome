/* Whether new pieces fit where a proposal puts them, asked before the user
   sees it. It is the check their placing ends with (validatePlacementRelations
   in layout_drag.js), so a preview that says yes can also be applied. */
import { itemVSpan } from "../furniture_api.js";
import { canonicalPlacementItem, piecesInTheWay, placementBatchFitsScene, requiresTabletop } from "../placement_resolver.js";

/** `entries`: previewed commands ({commandId, plan}). `scene`: the placement
 *  scene as it stands. `leaving`: ids of pieces moved in the same step whose
 *  new place is not known yet. */
export function newPiecesFit(entries, scene, leaving = []) {
  const away = new Set(leaving.map(String)), moved = new Map(), added = [];
  for (const { commandId, plan } of entries) {
    const p = plan?.params;
    if (commandId === "item.move" && p) moved.set(String(p.itemId), { x: p.to.x, z: p.to.z, ...(p.rotation != null && { rot: p.rotation }) });
    if (commandId === "item.place" && p) {
      const { type, x, z, rot, w, d, h, elev, on, embed, configuration, traits, cab } = p;
      // no id while its height is read: that would create a parametric definition
      const piece = canonicalPlacementItem({ type, x, z, rot, w, d, h, elev, on, embed, configuration, cab, variant: traits?.variant }, { itemVSpan });
      added.push({ ...piece, id: "new:" + added.length });
    }
  }
  if (!added.length) return { ok: true };
  if (added.some((piece) => requiresTabletop(piece.type) && piece.on == null)) return { ok: false, needs: "a table or another surface under it" };
  const items = (scene.items || []).filter((it) => !away.has(String(it.id)) || moved.has(String(it.id)))
    .map((it) => (moved.has(String(it.id)) ? { ...it, ...moved.get(String(it.id)) } : it)).concat(added);
  const final = { ...scene, items };
  if (placementBatchFitsScene(final, added.map((it) => ({ itemId: it.id, x: it.x, z: it.z, rot: it.rot })))) return { ok: true };
  return { ok: false, blockedBy: added.flatMap((piece) => piecesInTheWay(final, piece)).filter((it) => !String(it.itemId).startsWith("new:")) };
}

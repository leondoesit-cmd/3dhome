/* Planner paint requests and the index invalidation each operation needs. */
import { planIndex } from "../spatial_index.js";
import { isElevation } from "../elevation.js";
import { dragProxy, schedulePaint } from "../plan2d.js";
import { modelHoverUnchanged } from "./select_hover.js";
import { schedulePlanCommit } from "../plan_sync.js";

export function render2D({remote = false} = {}) {
  if (!remote) schedulePlanCommit();
  schedulePaint(dragProxy ? 1 : 2);
}
export function render2DViewport() {
  schedulePaint(2, true);
}
// Object moves leave walls, nodes and openings in the same world positions.
export function render2DObjectMove() {
  schedulePlanCommit();
  planIndex.invalidateObjects();
  schedulePaint(dragProxy ? 1 : 2, true);
}
// An item press changes its HUD highlight and temporary label positions.
// Other previous selections may have model highlights to clear immediately.
export function render2DItemSelection(previous, draggingIn3D) {
  const furnitureOnly = !previous || previous.kind === "item" || previous.kind === "items";
  const hudOnly = furnitureOnly && !isElevation() && (draggingIn3D || modelHoverUnchanged());
  schedulePaint(hudOnly ? 1 : 2, true);
}
// Historical name for the same thing: before the default was inverted this was
// the only coalescing entry point, and five call sites inside this file use it.
export function requestRender2D() {
  schedulePlanCommit();
  schedulePaint(dragProxy ? 1 : 2);
}
// A HUD-only frame for geometry edits drawn on the HUD, such as dragging an
// animated MEP run. Invalidate the spatial index at request time so the next
// pointer query sees the edit, even if the paint is coalesced with an earlier
// animation request.
export function requestRenderHUD() {
  schedulePlanCommit();
  schedulePaint(1);
}
// A HUD frame for visual changes that leave the spatial index valid, such as
// animation phases, drafting rubber bands, snap marks and the wall probe.
export function requestRenderHUDVisual() {
  schedulePaint(1, true);
}

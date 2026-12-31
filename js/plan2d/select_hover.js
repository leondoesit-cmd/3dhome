/* Hover inputs used by the model pass. Wall-end halves, warning glows,
   probes, marker/node cards and cursor measurements all live on the HUD. */
import { S } from "../state.js";
let painted = false, paintedWall, paintedConstraint;

function dimensionHoverWall() {
  const wall = S.showDims && S.hoverWall;
  return wall && wall.id != null ? wall.id : null;
}

export function rememberModelHover(ready) {
  painted = ready;
  paintedConstraint = S.conHover;
  paintedWall = dimensionHoverWall();
}

export function modelHoverUnchanged() {
  return painted && paintedConstraint === S.conHover && paintedWall === dimensionHoverWall();
}

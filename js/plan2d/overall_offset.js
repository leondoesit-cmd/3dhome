/* How far outside the building the overall size stands on its two sides: past
   the dimension chain, and past any door leaf that swings out over it. */
import { S } from "../state.js";
import { doorSwingPolys } from "../swing_clearance.js";

const CLEAR = 10; // px between a leaf's arc and the line

/** World cm the given outlines reach above and left of the building. */
export function reachBeyond(bb, polys) {
  let top = 0, left = 0;
  for (const poly of polys) for (const p of poly) {
    top = Math.max(top, bb.minz - p.z);
    left = Math.max(left, bb.minx - p.x);
  }
  return { top, left };
}
export const offsetPast = (reach, scale, least) => reach > 0 ? Math.max(least, reach * scale + CLEAR) : least;

/** The same for every door that is drawn; `hidden` are the walls that are not, by id. */
export function doorsReach(bb, hidden = {}, { walls, openings, nodes } = S) {
  const byId = new Map((walls || []).map(w => [w.id, w])), polys = [];
  for (const o of openings || []) {
    const wall = o.type === "door" && !hidden[o.wall] && byId.get(o.wall), a = wall && nodes[wall.a], b = wall && nodes[wall.b];
    if (!a || !b) continue;
    // a leaf reaches its own width at most: a door deep inside has no arc to work out
    const near = o.width + (wall.thickness || 0) + (wall.bulge || wall.curve || wall.geometry ? Infinity : 0);
    if (Math.min(a.z, b.z) - near < bb.minz || Math.min(a.x, b.x) - near < bb.minx) polys.push(...doorSwingPolys(o, [wall], nodes));
  }
  return reachBeyond(bb, polys);
}

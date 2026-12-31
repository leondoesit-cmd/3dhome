/* Where a door, window or passage settles along its wall. The numbers people
   read off a plan are the clear distances from the jamb to the corner, so
   those are what goes to the 5 cm grid (GRID, F9), from the nearer corner;
   the middle of the wall is an object snap (OSNAP, F3) and wins when close.
   Pure over plain planner state: placing, the ghosts and the drag share it. */
import { wallCurveGeom } from "./wall_curves.js";
import { wallLocationOffset } from "./wall_types.js";
import { openingSeparation } from "./commands/opening_place.js";

const GRID = 5; // js/state.js SNAP_GRID, as a literal (as js/commands/ keeps it)

/* How far the walls joined at a node reach along this one, i.e. where the
   corner's face stands. A wall that simply carries on has no face. */
function cornerReach(wall, node, u, state) {
  let reach = 0;
  for (const other of state.walls || []) {
    if (other === wall || (other.a !== node && other.b !== node)) continue;
    const a = state.nodes[other.a], b = state.nodes[other.b];
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const sin = (u.z * (b.x - a.x) - u.x * (b.z - a.z)) / length * (node === wall.a ? 1 : -1);
    if (Math.abs(sin) <= 0.25) continue;
    const half = (Number(other.thickness) || 0) / 2;
    const offset = wallLocationOffset(other, state);
    reach = Math.max(reach, (half + Math.sign(sin) * offset) / Math.abs(sin));
  }
  return reach;
}

/** The stations between the corner faces of a straight wall `L` long. */
export function clearWallSpan(wall, L, state) {
  const from = state.nodes[wall.a], to = state.nodes[wall.b];
  if (!from || !to) return { lo: 0, hi: L };
  const u = { x: (to.x - from.x) / L, z: (to.z - from.z) / L };
  return { lo: cornerReach(wall, wall.a, u, state), hi: L - cornerReach(wall, wall.b, u, state) };
}

/** The station (cm along the wall) an opening `width` wide asked for at `s`
 *  takes. `tol` is the reach of the middle-of-wall snap in cm. */
export function snapOpeningStation(wall, s, width, state, tol = 6, opening = {}, dragging = false) {
  const geom = wall && state && wallCurveGeom(wall, state.nodes);
  const fallback = dragging ? opening.s : s;
  if (!geom || !Number.isFinite(s)) return fallback;
  const straight = geom.kind === "line";
  const { lo, hi } = straight ? clearWallSpan(wall, geom.length, state) : { lo: 0, hi: geom.length };
  const margin = Math.max(1, Number(wall.thickness || 10) / 2);
  const left = Math.max(lo, margin) + width / 2, right = Math.min(hi, geom.length - margin) - width / 2;
  if (left > right) return fallback;
  let gaps = [[left, right]];
  for (const o of state.openings || []) {
    if (String(o.wall) !== String(wall.id) || (dragging && (o === opening || (o.id != null && o.id === opening.id)))) continue;
    const separation = openingSeparation(o, width, opening.sill || 0, opening.height ?? Infinity);
    if (!separation) continue;
    // Decimal stations can round the boundary back inside the command's strict clearance.
    let before = o.s - separation, after = o.s + separation;
    if (o.s - before < separation) before -= Number.EPSILON * Math.max(1, Math.abs(before));
    if (after - o.s < separation) after += Number.EPSILON * Math.max(1, Math.abs(after));
    gaps = gaps.flatMap(([a, b]) => {
      const parts = [];
      if (a <= before) parts.push([a, Math.min(b, before)]);
      if (b >= after) parts.push([Math.max(a, after), b]);
      return parts;
    });
  }
  if (!gaps.length) return fallback;
  const clamp = (x, [a, b]) => Math.max(a, Math.min(b, x));
  const distance = gap => Math.abs(s - clamp(s, gap));
  const gap = gaps.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  const at = clamp(s, gap);
  const reach = Math.max(state.osnap === false ? 0 : tol, state.gsnap === false ? 0 : GRID / 2);
  if (!dragging && distance(gap) > reach && at !== clamp(s, [left, right])) return s;
  if (!straight || (dragging && at !== s)) return at;
  const middle = (lo + hi) / 2;
  if (state.osnap !== false && Math.abs(s - middle) <= tol && clamp(middle, gap) === middle) return middle;
  if (state.gsnap === false) return at;
  const before = at - width / 2 - lo, after = hi - at - width / 2;
  const grid = gap => Math.max(0, Math.round(gap / GRID) * GRID);
  return clamp(before <= after ? lo + grid(before) + width / 2 : hi - grid(after) - width / 2, gap);
}

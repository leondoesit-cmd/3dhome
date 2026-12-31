import { S } from "../state.js";
import { itemVSpan } from "../furniture_api.js";
import { constrainItemElevation, constrainItemPosition, fitsSurfacePose } from "../item_surface_limits.js";
import { wallSnapSegments } from "../item_orient.js";

// Exact coordinates are a destination. Moving across a partition to a clear
// spot in another room is valid. Only constrain the final physical pose.
export function commandSurfacePose(item, x, z, state) {
  state ??= {};
  const target = { ...item, x, z };
  const span = state === S ? itemVSpan(target) : {
    lo: target.elev ?? 0, hi: (target.elev ?? 0) + (target.h ?? 0),
  };
  const opts = { state, height: span.hi - span.lo };
  const elev = constrainItemElevation(target, span.lo, x, z, opts);
  target.elev = elev;
  opts.walls = wallSnapSegments(target, state);
  const pos = constrainItemPosition(target, x, z, opts);
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z) || !Number.isFinite(elev)) return null;
  if (!fitsSurfacePose(target, pos.x, pos.z, opts)) return null;
  return { x: pos.x, z: pos.z, ...(elev !== span.lo && { elev }) };
}

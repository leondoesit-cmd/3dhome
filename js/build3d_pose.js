/* Where a library piece would stand if the plan were clicked here, worked out
   the way the click does it (js/ui.js placeFurnAt → item.place): the point
   snapped to 2 cm (js/commands/item_place.js), then item_orient.js
   seatNewPiece with the piece it would stand on as context (facing, the
   flush-to-wall nudge, the wall resolver). Nothing is
   created: the piece is a throwaway object that never enters S.items.

   The height comes from the measured-span cache only (knownVSpan), so a
   pointermove never builds a model; an unmeasured piece is queued and stands
   on the floor until it has been measured. */
import { FURN, knownVSpan, measureVSpanSoon } from "./furniture.js";
import { wallSnapSegments } from "./item_orient.js";
import { seatInRoom } from "./smart_place.js";
import { constrainItemElevation, fitsSurfacePose } from "./item_surface_limits.js";
import { tabletopPlacement } from "./placement_resolver.js";
import { designNewStairs } from "./stair_floors.js";
import { S } from "./state.js";
import { placePreset } from "./catalog/placing.js";
import { findSupport } from "./stack.js";

function snap2(v) { return Math.round(v / 2) * 2; }

function previewSpan(item) {
  const span = knownVSpan(item);
  if (span) return span;
  if (typeof window !== "undefined") measureVSpanSoon(item);
  const bottom = item.elev ?? (item.configuration?.ceilingTop != null ? item.configuration.ceilingTop - item.h : 0);
  return { lo: bottom, hi: bottom + item.h };
}

/** { x, z, rot, w, d, y0, y1 } for `type` dropped at (x, z), or null. */
export function placementPose(type, x, z) {
  var f = FURN[type];
  if (!f || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  var px = snap2(x), pz = snap2(z);
  var it = { type, x: px, z: pz, w: f.w || 60, d: f.d || 60, h: f.h || 80, rot: 0, embed: f.embed };
  Object.assign(it, placePreset(type)?.size);
  if (type === "stairs") designNewStairs(it);
  const surface = tabletopPlacement(it, S.items, false);
  if (surface && !surface.fits) return null;
  if (surface) {
    it.rot = surface.rot;
    it.elev = previewSpan(surface.host).hi;
  }
  const span = previewSpan(it);
  const height = span.hi - span.lo;
  const previewWalls = lo => wallSnapSegments(it, S, [{ lo, hi: lo + height }]);
  const initialY = constrainItemElevation(it, span.lo, px, pz, { height });
  const walls = previewWalls(initialY);
  if (!surface) {
    const host = findSupport(it, px, pz, undefined, item => previewSpan(item).hi);
    seatInRoom(it, px, pz, { host, walls });
  }
  const y0 = constrainItemElevation(it, surface ? span.lo : it.elev ?? span.lo, it.x, it.z, { height });
  if (surface && Math.abs(y0 - span.lo) > 1e-5) return null;
  it.elev = y0;
  if (!fitsSurfacePose(it, it.x, it.z, { height, walls: y0 === initialY ? walls : previewWalls(y0) })) return null;
  return { x: it.x, z: it.z, rot: Number(it.rot) || 0, w: it.w, d: it.d, y0, y1: y0 + height };
}

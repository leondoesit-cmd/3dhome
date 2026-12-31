import { partBoundsKey, TRACK_HEADS, TRACK_HEAD_TILT, trackHeadAngles } from "./item_adjustments.js";

// Maximum depth a finished surface may cover, in scene centimetres. A saved
// item may override any one surface in its own embed record. Unspecified
// surfaces inherit the catalogue rule, including in older projects.
const exposed = Object.freeze({ wall: "none", ceiling: "none", floor: "none" });
function recessed(surface, depth) {
  return Object.freeze({ ...exposed, [surface]: Object.freeze({ mode: "partial", depth }) });
}
const ceilingMounts = Object.freeze({
  acDucted: Object.freeze({ ...exposed, ceiling: "full" }),
  acDiffuser: recessed("ceiling", 6),   // 8 cm plenum and frame, 2 cm face exposed
  acReturn: recessed("ceiling", 4.5),   // 6 cm filter box with 1.5 cm frame
  acCassette: recessed("ceiling", 20),  // 24 cm case with 4 cm fascia
});
const wallMounts = Object.freeze({ acDiffuser: recessed("wall", 6), acReturn: recessed("wall", 4.5) });

export function catalogEmbedding(type, variant) {
  if (variant === "wall" && Object.hasOwn(wallMounts, type)) return wallMounts[type];
  return Object.hasOwn(ceilingMounts, type) ? ceilingMounts[type] : exposed;
}

export function embedDepth(item, surface, extent) {
  if (!Object.hasOwn(exposed, surface) || !Number.isFinite(extent) || extent <= 0) return 0;
  const rule = item?.embed?.[surface] ?? catalogEmbedding(item?.type, item?.variant)[surface];
  if (rule === "full") return extent;
  if (rule?.mode !== "partial" || !Number.isFinite(rule.depth) || rule.depth <= 0) return 0;
  return Math.min(rule.depth, extent);
}

// The three spot housings share this profile with their catalogue mesh.
// Their tilted rims extend behind the nominal rail footprint.
export { TRACK_HEAD_TILT };
// From the recessed centre out around the rim, then up the exterior.
export const TRACK_HEAD_PROFILE = [[0, -8.7], [2.5, -8.7], [2.6, -9], [3.3, -8.6], [3, -8], [3, -1], [2.4, 0], [0, 0]];

// Share shape measurements between matching catalogue pieces. Authored
// cabinets have independent doors, handles, pivots and trim at the same
// nominal size. Their editor explicitly invalidates measurements on edits.
export function itemBoundsKey(item) {
  let key = item.type + ":" + item.w + "x" + item.d + "x" + item.h + ":" + (item.variant || "") + (item.mirrored ? "~m" : "");
  if (item.definitionId && item.definitionId !== "builtin:" + item.type) key += ":def:" + item.definitionId;
  if (item.cab) key += ":cab:" + (item.id ?? JSON.stringify(item.cab)) + ":" + (item.cab.elev || 0) +
    ":" + (item.runtimeState?.cabinetOpen ?? item.cab.open ?? 0);
  if (item.configuration?.stair) key += ":stair:" + JSON.stringify(item.configuration.stair);
  if (item.configuration?.fittedKitchen) key += ":fitted-kitchen";
  const angles = partBoundsKey(item);
  if (angles) key += ":parts:" + angles;
  return key;
}

const measuredFootprints = new Map();
export function cachePlacementFootprint(key, footprint, replace) {
  if (!footprint || (!replace && measuredFootprints.has(key))) return;
  const { w, d, offsetX, offsetZ } = footprint;
  if (w > 0 && d > 0 && [w, d, offsetX, offsetZ].every(Number.isFinite))
    measuredFootprints.set(key, Object.freeze({ w, d, offsetX, offsetZ }));
}
export function clearPlacementFootprints(type) {
  if (type === undefined) return measuredFootprints.clear();
  for (const key of measuredFootprints.keys()) if (key.startsWith(type + ":")) measuredFootprints.delete(key);
}
export function invalidatePlacementFootprint(item) {
  measuredFootprints.delete(itemBoundsKey(item));
}

const counterUnits = new Set(["base", "cooktop", "oven", "dishwasher", "sink"]);

export function isKitchenRunUnit(type) {
  return type === "fridge" || counterUnits.has(type);
}

export function countertopSideOverhang(item) {
  return item.configuration?.fittedKitchen ? 0 : item.type === "sink" ? 1.5 : 0.5;
}

// A cabinet mesh can carry shared trim, equipment and the entire run's slab.
// Placement uses the individual carcass, even after a mesh or sprite probe.
export function placementBottom(item) {
  return item?.elev ?? item?.cab?.elev ?? 0;
}

export function placementFootprint(item) {
  const measured = item && !item.cab && measuredFootprints.get(itemBoundsKey(item));
  if (measured) return measured;
  const w = Math.max(0, Number(item?.w) || 0), d = Math.max(0, Number(item?.d) || 0);
  if (!item?.cab && counterUnits.has(item?.type)) {
    // Standalone worktops project at the sides. Fitted units meet at their
    // nominal edges and keep the same rear and front projections. The frontmost
    // surface is the 2.4 cm bar standoff plus its 0.62 cm radius.
    const sink = item.type === "sink", apron = sink && item.variant === "farmhouse";
    // On the apron variant the mixer's tilted lever reaches behind the slab.
    let back = sink ? 1.5 : 0;
    if (apron) back = 4.5 * Math.sin(0.5) + 0.9 * Math.cos(0.5) - 0.5;
    const front = apron ? 3 : item.type === "oven" ? 2.92 : 2.82;
    return { w: w + 2 * countertopSideOverhang(item), d: d + back + front, offsetX: 0, offsetZ: (front - back) / 2 };
  }
  if (item?.type !== "trackLight") return { w, d, offsetX: 0, offsetZ: 0 };
  // Include the nominal footprint for plan seating, even when resized.
  let back = Math.min(-d / 2, -2.4), front = Math.max(d / 2, 2.4);
  let left = -w / 2, right = Math.max(w / 2, left + 7);
  for (let i = 0; i < TRACK_HEADS; i++) {
    const [yaw, tilt] = trackHeadAngles(item, i);
    const x = trackHeadX(w, i);
    left = Math.min(left, x - 2.4);
    right = Math.max(right, x + 2.4);
    const dx = Math.sin(yaw) * Math.sin(tilt), dz = Math.cos(yaw) * Math.sin(tilt);
    for (const [radius, y] of [...TRACK_HEAD_PROFILE, [2.5, -9.05]]) {
      const rx = radius * Math.sqrt(Math.max(0, 1 - dx * dx));
      const rz = radius * Math.sqrt(Math.max(0, 1 - dz * dz));
      left = Math.min(left, x + y * dx - rx);
      right = Math.max(right, x + y * dx + rx);
      back = Math.min(back, y * dz - rz);
      front = Math.max(front, y * dz + rz);
    }
  }
  return { w: right - left, d: front - back, offsetX: (right + left) / 2, offsetZ: (front + back) / 2 };
}

export function trackHeadX(width, index) {
  return width * ((index + 0.5) / TRACK_HEADS - 0.5);
}

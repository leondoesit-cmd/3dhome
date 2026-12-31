import { canEditPlan } from "./state.js";
import { layerOf } from "./layers.js";

export function wallPermission(state) {
  if (!canEditPlan(state) || state.readOnly) return "viewOnly";
  if (state.structLocked || state.lockStruct || state.layers?.structure?.locked) return "layerLocked";
  return null;
}

export function wallObjectLocked(state, object) {
  return object.locked || state.layers?.[object.layer]?.locked ||
    (object.ulayer != null && state.workspace?.userLayers?.some(layer => layer.id === object.ulayer && layer.locked));
}

export function deliberateHold(wall) {
  return !!wall && (wall.lock === true || !!wall.dimUser);
}

export function wallLockReason(state, wall) {
  return wallPermission(state) || (wallObjectLocked(state, wall) ? "wallLocked" : null);
}

export function openingLayerLocked(state, opening, manualOnly = false) {
  const layer = state.layers?.[layerOf("opening")];
  return !!(layer?.locked && !(manualOnly && layer.autoLock)) ||
    (opening.ulayer != null && state.workspace?.userLayers?.some(l => l.id === opening.ulayer && l.locked));
}

export function openingLocked(state, opening) {
  return opening.locked || openingLayerLocked(state, opening);
}

function overlap(a, b) {
  if (!a || !b || a.wall !== b.wall) return false;
  const y = a.sill || 0, z = b.sill || 0;
  return Math.abs(a.s - b.s) < (a.width + b.width) / 2 - 1e-6 &&
    y < z + (b.height || 205) && z < y + (a.height || 205);
}

// Compare the two directed jamb positions in centimetres. Small host
// corrections must not freeze a whole shared floor.
export function openingMoved(a, b, width) {
  if (!a || !b) return a !== b;
  const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
  const tx = (b.tangent.x - a.tangent.x) * width / 2;
  const tz = (b.tangent.z - a.tangent.z) * width / 2;
  return Math.max(Math.hypot(dx + tx, dz + tz), Math.hypot(dx - tx, dz - tz)) >= 0.001;
}

export function lockedOpeningChanged(old, next, same, moved) {
  if (!next) return true;
  if (old === next) return moved(old, next);
  const {locked:was, ...before} = old;
  const {locked:now, ...after} = next;
  return !same(before, after) || moved(old, next);
}

// A local resize may slide an opening into bounds on its detached draft.
// Wire records and recognized dimensions must already fit their host.
export function* openingIssues(openings, lengthOf, {before, fit, locked, same = Object.is, tolerance = 0,
  moved = () => false, checkLocks = true} = {}) {
  const previous = new Map(Array.from(before || [], o => [o.id, o]));
  const hosts = new Map();
  for (const o of openings) {
    const old = previous.get(o.id);
    previous.delete(o.id);
    const length = lengthOf(o.wall);
    const half = o.width / 2;
    const valid = Number.isFinite(o.s) && Number.isFinite(o.width) && o.width > 0;
    if (valid && fit?.has(o.wall) && length >= o.width) {
      o.s = Math.max(half, Math.min(length - half, o.s));
    }
    if (checkLocks && old && (old.locked || locked?.(old)) && lockedOpeningChanged(old, o, same, moved)) {
      yield {id:o.id, reason:"lockedOpening"};
    }
    if (!valid || !Number.isFinite(length) || o.width > length + tolerance ||
        o.s < half - tolerance || o.s > length - half + tolerance) {
      yield {id:o.id, reason:"openingTooWide", detail:[o.wall,"outside"]};
    }
    if (!hosts.has(o.wall)) hosts.set(o.wall, []);
    const group = hosts.get(o.wall);
    for (const {opening:other, old:prior} of group) {
      if (!overlap(o, other) || overlap(old, prior)) continue;
      const [id, peer] = [o.id, other.id].sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      yield {id, reason:"openingOverlap", detail:[o.wall,"overlap",peer]};
    }
    group.push({opening:o, old});
  }
  for (const old of previous.values()) {
    if (checkLocks && (old.locked || locked?.(old))) yield {id:old.id, reason:"lockedOpening"};
  }
}

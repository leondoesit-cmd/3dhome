import { floorList } from "./floor_scene.js";
/* Stairs across storeys: the rise to the floor above, the jurisdiction's
   stair limits, a new flight's first design, and the stairwell voids bound to
   a flight (`stairsId`) that live in OTHER storeys' stored scenes.

   Stored scenes are interned by identity in the undo history, so every edit
   here goes through js/floors.js updateStairVoidsOnFloors (which clones the
   scene before touching it) or addSlabOpeningToFloor. */
import { boundToFlight, stairSourceFloor } from "./stair_links.js";
import { S } from "./state.js";
import { getLang } from "./i18n.js";
import { addSlabOpeningToFloor, floorAbove, updateStairVoidsOnFloors } from "./floors.js";
import { applyStairMoveTo, stairVoidFields } from "./slab_openings.js";
import { codeProfile, projectCodeProfileId, localized } from "./code_profiles.js";
import { applyStairConfig, autoStair, normalizeStair, stairPreset, stairRiserCount, stairRulesFrom, stairVariantShape } from "./stair_layout.js";

export var DEFAULT_STAIR_RISE = 300;
export var DEFAULT_STAIR_WIDTH = 100;

export function syncStairVoids(it, sourceId, state = S) {
  if (it?.type !== "stairs" || it.id == null) return false;
  let changed = applyStairMoveTo(state.slabOpenings, it, state.workspace?.activeFloor, sourceId, state);
  if (updateStairVoidsOnFloors(it, applyStairMoveTo, sourceId, state)) changed = true;
  if (changed) state.dirty3D = true;
  return changed;
}

function floorsOf(state) {
  return (state && state.workspace && Array.isArray(state.workspace.floors)) ? state.workspace.floors : [];
}
function activeFloor(state) {
  var ws = state && state.workspace;
  return floorsOf(state).find(function (f) { return f.id === (ws && ws.activeFloor); }) || null;
}

/* Floor-to-floor height up to the storey above the active one, or null. */
export function riseToFloorAbove(state) {
  state = state || S;
  var above = floorAbove(state.workspace), active = activeFloor(state);
  if (!above || !active) return null;
  var rise = (Number(above.elevation) || 0) - (Number(active.elevation) || 0);
  return rise > 20 ? rise : null;
}

/* The active jurisdiction (the code check's project setting) and its stair
   limits as plain numbers. */
export function activeStairCode(state) {
  state = state || S;
  var profile = codeProfile(projectCodeProfileId(state, getLang()));
  return { profile: profile, name: profile ? localized(profile.name, getLang()) : "", rules: stairRulesFrom(profile) };
}

/* A new flight's first design: fitted to the code for the rise to the floor
   above (300 cm with none), L-shaped for the L variant. The curved variant
   keeps its catalogue fan and gets none. */
export function designNewStairs(it, variant) {
  if (!it || it.type !== "stairs") return it;
  var shape = stairVariantShape(variant != null ? variant : it.variant);
  if (shape === "curved" || (it.configuration && it.configuration.stair)) return it;
  var above = riseToFloorAbove();
  var rise = above || DEFAULT_STAIR_RISE;
  var cfg = autoStair({ rise: rise, rules: activeStairCode().rules, preset: shape === "L" ? "L" : "straight", width: DEFAULT_STAIR_WIDTH, turn: "R", turnType: "landing", autoRise: !!above });
  applyStairConfig(it, cfg, rise);
  return it;
}

/* The variant of a flight changed: L applies the L preset, curved drops the
   design (the catalogue fan takes over), a finish-only variant keeps it. */
export function applyStairVariant(it, variant) {
  if (!it || it.type !== "stairs") return false;
  var shape = stairVariantShape(variant), cur = it.configuration && it.configuration.stair;
  if (shape === "curved") {
    if (!cur) return false;
    var rest = Object.assign({}, it.configuration);
    delete rest.stair;
    delete rest.shape;
    it.configuration = rest;
    return true;
  }
  if (shape === "L" && cur) {
    var c = normalizeStair(cur);
    var turn = (c.turns.find(function (t) { return t !== "S"; }) || "R");
    var next = stairPreset("L", { risers: stairRiserCount(c), width: c.width, going: c.going, turn: turn, turnType: c.turnType, autoSteps: c.autoSteps, autoRise: c.autoRise });
    if (c.autoSteps) next = autoStair({ rise: it.h, rules: activeStairCode().rules, preset: "L", width: c.width, turn: turn, turnType: c.turnType, autoRise: c.autoRise });
    applyStairConfig(it, next, it.h);
    return true;
  }
  if (!cur) {
    designNewStairs(it, variant);
    return !!(it.configuration && it.configuration.stair);
  }
  return false;
}

/* ---- voids bound to a flight, on any storey ---- */

/* The flight a void is bound to and the storey it stands on, or null. */
export function findStairsForVoid(o, state) {
  state = state || S;
  if (!o || o.stairsId == null) return null;
  const host = o.stairsFloorId == null && !(state.slabOpenings || []).includes(o)
    ? floorsOf(state).find(f => floorList(f.scene, "slabOpenings")?.includes(o)) : null;
  const source = stairSourceFloor(o, state, host?.id);
  const active = source === state.workspace?.activeFloor;
  const floor = floorsOf(state).find(f => f.id === source) || null;
  const items = active ? state.items || [] : floorList(floor?.scene, "instances") ?? [];
  const item = items.find(it => it?.type === "stairs" && it.id === o.stairsId);
  return item ? { item, floor, active } : null;
}

function dropBound(list, it, hostId, sourceId, state = S) {
  if (!Array.isArray(list)) return false;
  var before = list.length;
  for (var i = list.length - 1; i >= 0; i--) if (boundToFlight(list[i], it, state, hostId, sourceId)) list.splice(i, 1);
  return list.length !== before;
}

/* Remove every void bound to these flights, on this storey and the others.
   The caller has pushed history; returns true when something went. */
export function removeStairVoids(items, sourceId, state = S) {
  var changed = false;
  (items || []).forEach(function (it) {
    if (!it || it.type !== "stairs" || it.id == null) return;
    if (dropBound(state.slabOpenings, it, state.workspace?.activeFloor, sourceId, state)) changed = true;
    if (floorsOf(state).length && updateStairVoidsOnFloors(it, dropBound, sourceId, state)) changed = true;
  });
  if (changed) state.dirty3D = true;
  return changed;
}

/* Cut (or re-seat) the stairwell for a flight on the storey above. A second
   press re-seats the void it already has instead of stacking another. */
export function cutStairVoidAbove(it) {
  var above = floorAbove(S.workspace);
  if (!above || !it) return null;
  var has = (floorList(above.scene, "slabOpenings") ?? []).some(function (o) { return boundToFlight(o, it, S, above.id); });
  if (has) {
    updateStairVoidsOnFloors(it, applyStairMoveTo);
    return { floor: above, reseated: true };
  }
  addSlabOpeningToFloor(above.id, stairVoidFields(it, S.workspace.activeFloor));
  return { floor: above, reseated: false };
}

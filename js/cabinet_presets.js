// User cabinet presets belong to the spatial project so they travel with
// save/load, visits and history — not with this browser's localStorage.
// A one-time read of the old localStorage key seeds a project that has none.

import { S } from "./state.js";
import { MAX_CABINET_PRESETS, installSpatialProject, touchSpatialProject, repairPresetIds } from "./core/spatial_project.js";
import { markDirty } from "./persist.js";

export const LS_CAB_PRESETS = "home3d_cab_presets";
var MAX = MAX_CABINET_PRESETS;

function cloneList(list) {
  try {
    return JSON.parse(JSON.stringify(Array.isArray(list) ? list : []));
  } catch (e) {
    return [];
  }
}

function migrateLocalPresets() {
  try {
    if (typeof localStorage === "undefined") return [];
    return cloneList(JSON.parse(localStorage.getItem(LS_CAB_PRESETS) || "[]"));
  } catch (e) {
    return [];
  }
}

export function cabinetPresets(state) {
  var st = state || S;
  var spatial = installSpatialProject(st);
  if (!Array.isArray(spatial.cabinetPresets)) {
    spatial.cabinetPresets = migrateLocalPresets().slice(0, MAX);
  }
  repairPresetIds(spatial.cabinetPresets);
  return spatial.cabinetPresets;
}

export function setCabinetPresets(list, state) {
  var st = state || S;
  var spatial = installSpatialProject(st);
  if (list?.length > MAX) return null;
  spatial.cabinetPresets = cloneList(list);
  repairPresetIds(spatial.cabinetPresets);
  touchSpatialProject(st);
  markDirty();
  return spatial.cabinetPresets;
}

export function saveCabinetPreset(entry, state) {
  var list = cabinetPresets(state).slice();
  if (list.length >= MAX) return null;
  list.unshift({ ...entry, id: "u" + crypto.randomUUID() });
  return setCabinetPresets(list, state);
}

export function deleteCabinetPreset(id, state) {
  return deleteCabinetPresetAt(cabinetPresets(state).findIndex(p => p.id === id), state);
}

export function deleteCabinetPresetAt(index, state) {
  var list = cabinetPresets(state).slice();
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list;
  list.splice(index, 1);
  return setCabinetPresets(list, state);
}

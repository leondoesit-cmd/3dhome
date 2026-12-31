import { floorList } from "../floor_scene.js";
import { openLegacy, openNamed, storeRequest } from "./project_databases.js";
import { retireSavedHome, recoveryRevision, writeLocalProject, readLocalProject } from "../persist.js";
import { roomCyclesOf } from "../geometry.js";

// The caller owns this detached import. Use the spatial spelling throughout
// preparation, including scenes that will be opened on a later floor switch.
export function normalizeProjectScenes(data) {
  const scene = data?.spatial ?? data;
  if (!isRecord(scene)) return;
  if (scene.items != null) scene.instances = floorList(data, "instances");
  if (scene.roomMeta != null) scene.rooms = floorList(data, "rooms");
  delete scene.items;
  delete scene.roomMeta;
  function visit(option) {
    if (Array.isArray(option?.floors)) {
      for (const floor of option.floors) normalizeProjectScenes(floor?.scene);
    }
    if (Array.isArray(option?.designOptions)) {
      for (const child of option.designOptions) visit(child);
    }
  }
  visit(data.workspace);
}

// Reserve all authored IDs before allocating even the first missing one.
export function projectIdStart(data) {
  const scene = data.spatial ?? data;
  let next = Number.isSafeInteger(data.idc) && data.idc > 0 ? data.idc : 1000;
  for (const list of [scene.walls,floorList(data,"instances"),scene.openings,scene.markers,
    scene.annotations,scene.slabOpenings,scene.wallCons,scene.roomCons,scene.planVars]) {
    for (const row of list || []) {
      if (row?.id == null) continue;
      const key = String(row.id).replace(/^pv(?=\d+$)/, "");
      if (Number.isSafeInteger(Number(key))) next = Math.max(next, Number(key) + 1);
    }
  }
  for (const list of [data.mep?.nodes,data.mep?.runs,data.mep?.circuits,data.mep?.branches]) {
    for (const row of list || []) if (Number.isSafeInteger(row?.id)) next = Math.max(next, row.id + 1);
  }
  for (const node of scene.nodes || []) {
    const id = Number(/^v(\d+)$/.exec(node.vid)?.[1]);
    if (Number.isSafeInteger(id)) next = Math.max(next, id + 1);
  }
  return Number.isSafeInteger(next) ? next : null;
}

/* An earlier loader could hand out a number that was already taken. Such a home
   must still open: the first object keeps the number, and everything that
   refers to it, and a later one of the same kind gets a fresh number. Returns
   the next free number. */
export function repairDuplicateIds(scene, next) {
  const replacedWalls = new Map();
  for (const kind of ["walls", "items", "openings", "markers", "annotations", "slabOpenings", "wallCons", "roomCons", "planVars"]) {
    if (!Array.isArray(scene[kind])) continue;
    const seen = new Set();
    scene[kind] = scene[kind].map(row => {
      if (row?.id == null) return row;
      const key = String(row.id);
      if (seen.has(key)) {
        const id = kind === "planVars" ? "pv" + next++ : next++;
        if (kind === "walls") replacedWalls.set(String(id), row.id);
        return { ...row, id };
      }
      seen.add(key);
      return row;
    });
  }
  if (replacedWalls.size) repairRoomKeys(scene, replacedWalls);
  return next;
}

// Rebuild the original boundary of each repaired room. This also works
// for requirements saved without a name or a last known centroid.
function repairRoomKeys(scene, replaced) {
  const candidates = new Map();
  const meta = scene.roomMeta || {};
  const requirements = scene.roomCons || [];
  for (const room of roomCyclesOf(scene.walls, scene.nodes, scene)) {
    const old = room.key.split(",").map(id => replaced.get(id) ?? id).sort((a,b) => a-b).join(",");
    if (!candidates.has(old)) candidates.set(old, []);
    candidates.get(old).push(room.key);
  }
  for (const [old, keys] of candidates) {
    const related = requirements.filter(c => c.room === old);
    if (!meta[old] && !related.length) continue;
    if (keys.length > 1 || (keys[0] !== old && meta[keys[0]])) {
      if (meta[old]) meta[old] = {...meta[old], roomReview:true};
      for (const c of related) c.roomReview = true;
      continue;
    }
    const key = keys[0];
    if (key === old) continue;
    if (meta[old]) {
      meta[key] = meta[old];
      delete meta[old];
    }
    for (const c of related) c.room = key;
  }
}

// Project geometry belongs in IndexedDB, not the small localStorage quota.
// Legacy saves remain readable until the first database save succeeds.
// Both a saved empty plan and the older, flat scene format are valid.
export function isProjectFile(data, inactive = false) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  if (data.workspace != null && (typeof data.workspace !== "object" || Array.isArray(data.workspace))) return false;
  const scene = data.spatial ?? data;
  if (!scene || typeof scene !== "object" || Array.isArray(scene)) return false;
  if (data.blueprintTrace != null && !isRecord(data.blueprintTrace)) return false;
  if (inactive && ["nodes", "walls", "instances", "items", "openings", "markers", "wallTypes",
    "annotations", "slabOpenings", "wallCons", "roomCons", "planVars"].some(field => field in scene)) {
    if (!("nodes" in scene)) scene.nodes = [];
    if (!("walls" in scene)) scene.walls = [];
  }
  if (scene.wallTypes === null) scene.wallTypes = [];
  if (isRecord(scene.wallTypes)) {
    const entries = Object.entries(scene.wallTypes);
    if (!entries.every(([, value]) => isRecord(value))) return false;
    scene.wallTypes = entries.map(([id, value]) => ({id, ...value}));
  }
  if (data.smarthome != null && !validSmartHome(data.smarthome)) return false;
  if (!Array.isArray(scene.nodes) || !Array.isArray(scene.walls)) return false;
  if (!scene.nodes.every(n => Number.isFinite(n?.x) && Number.isFinite(n?.z))) return false;
  if (!scene.walls.every(w => Number.isInteger(w?.a) && Number.isInteger(w?.b) && scene.nodes[w.a] && scene.nodes[w.b])) return false;
  for (const field of ["openings", "items", "instances", "markers", "annotations", "slabOpenings", "wallCons", "roomCons", "planVars"]) {
    if (field in scene && (!Array.isArray(scene[field]) || !scene[field].every(isRecord))) return false;
  }
  if (!isFloorCollection(data.workspace ?? {}, inactive)) return false;
  if (data.mep != null && (!isRecord(data.mep) || !["nodes","runs","circuits","branches"].every(
    key => data.mep[key] == null || Array.isArray(data.mep[key])))) return false;
  for (const field of ["cabinetPresets","wallTypes","surveyFeatures"]) {
    if (field in scene && (!Array.isArray(scene[field]) || !scene[field].every(isRecord))) return false;
  }
  for (const row of [...(floorList(data,"instances") || []), ...(scene.cabinetPresets || [])]) {
    if (["parameterOverrides","materialOverrides","configuration","runtimeState","cab"].some(
      field => row[field] != null && !isRecord(row[field]))) return false;
    if (row.cab?.cols != null && (!Array.isArray(row.cab.cols) || !row.cab.cols.every(col =>
      isRecord(col) && (col.secs == null || Array.isArray(col.secs) && col.secs.every(isRecord))))) return false;
  }
  for (const key of ["customModels","meshModels","cabinetBoards"]) {
    if (data[key] != null && (!Array.isArray(data[key]) || !data[key].every(isRecord))) return false;
  }
  if (data.parametric != null && (!isRecord(data.parametric) || data.parametric.definitions != null &&
    (!isRecord(data.parametric.definitions) || !Object.values(data.parametric.definitions).every(isRecord)))) return false;
  for (const key of ["constraints","comments","baselines","drawings","cameraViews"]) {
    if (data.workspace?.[key] != null && !Array.isArray(data.workspace[key])) return false;
  }
  const option = data.workspace?.designOption;
  if (option != null && (!isRecord(option) || !Array.isArray(option.order) || !option.order.every(isRecord))) return false;
  return projectIdStart(data) != null;
}

function isRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function validSmartHome(hub) {
  if (!isRecord(hub)) return false;
  if (hub.bindings != null && (!isRecord(hub.bindings) || !Object.values(hub.bindings).every(isRecord))) return false;
  if (hub.scenes != null && (!Array.isArray(hub.scenes) || !hub.scenes.every(scene =>
    isRecord(scene) && scene.id != null &&
    (scene.rules == null || Array.isArray(scene.rules) && scene.rules.every(rule => isRecord(rule) && isRecord(rule.patch))) &&
    (scene.itemPatches == null || isRecord(scene.itemPatches) && Object.values(scene.itemPatches).every(isRecord))))) return false;
  return hub.automations == null || Array.isArray(hub.automations) && hub.automations.every(auto =>
    isRecord(auto) && auto.id != null && isRecord(auto.trigger) && isRecord(auto.action));
}

function isFloorCollection(value, inactive) {
  return isRecord(value) && (value.floors == null || Array.isArray(value.floors) &&
    value.floors.every(f => isRecord(f) && (f.scene == null || isProjectFile(f.scene,
      inactive || value.activeFloor == null || f.id !== value.activeFloor)))) &&
    (value.designOptions == null || Array.isArray(value.designOptions) &&
      value.designOptions.every(option => isRecord(option) && option.id != null && Array.isArray(option.floors) && isFloorCollection(option, true)));
}

async function localProject(mode, operation) {
  let db = await openLegacy();
  try {
    let store = "projects";
    if (!db.objectStoreNames.contains(store) ||
        db.transaction(store).objectStore(store).keyPath !== null) {
      db.close();
      db = await openNamed();
      store = "local";
    }
    return await storeRequest(db, store, mode, operation);
  } finally {
    db.close();
  }
}

const SAVED_AT = "home3d_saved_at";
/* The last explicit save and its time (null for a save older than this record). */
export async function savedHome() {
  const raw = await loadLocalProject();
  if (!raw) return null;
  let at = 0;
  try { at = Number(localStorage.getItem(SAVED_AT)); } catch {}
  return { raw, at: at || null };
}

export async function saveLocalProject(raw) {
  const cutoff = recoveryRevision();
  if (typeof indexedDB === "undefined") {
    writeLocalProject(raw, cutoff);
  } else {
    await localProject("readwrite", store => store.put(raw, "latest"));
  }
  try { localStorage.setItem(SAVED_AT, String(Date.now())); } catch {}
  await retireSavedHome(raw, cutoff);
}

export async function loadLocalProject() {
  const raw = typeof indexedDB === "undefined" ? undefined :
    await localProject("readonly", store => store.get("latest"));
  return typeof raw === "string" ? raw : readLocalProject();
}

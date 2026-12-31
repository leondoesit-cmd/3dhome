import { sceneLists, floorList } from "./floor_scene.js";
import { boundToFlight, stairSourceFloor } from "./stair_links.js";
import { S, cancelDraftGestures, allocatePlanId, canEditPlan } from "./state.js";
import { t } from "./i18n.js";

const clone = (value) => JSON.parse(JSON.stringify(value));
const makeId = () => "floor-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
let floorIO = null;
export const pendingRoomPrompts = new Set();
let floorSwitchGeneration = 0;
let pendingFloorApplication = Promise.resolve(true);

/* Keep the floor graph independent from the large browser-only ui.js module.
   The UI installs the scene codec, which activates a floor only when it can apply it;
   geometry-only consumers (including tests and reference-floor rendering) can
   import the helpers below without pulling THREE into Node. */
export function configureFloorIO(io) {
  if (!io || typeof io.sceneObject !== "function" || typeof io.applyData !== "function")
    throw new Error("Floor IO requires sceneObject and applyData");
  floorIO = io;
}

function sceneObject(includeWorkspace) {
  if (!floorIO) throw new Error("Floor IO is not configured");
  return floorIO.sceneObject(includeWorkspace);
}

function applyData(data, options) {
  if (!floorIO) throw new Error("Floor IO is not configured");
  return floorIO.applyData(data, options);
}

function workspaceOf(workspace) {
  return workspace && typeof workspace === "object" ? workspace : S.workspace;
}

function sceneWalls(scene) {
  return Array.isArray(scene) ? scene : floorList(scene, "walls") ?? [];
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/** Find a floor without changing the live scene. */
export function floorById(id, workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  return (Array.isArray(ws && ws.floors) ? ws.floors : []).find((floor) => floor && floor.id === id) || null;
}

/**
 * Return the scene selected for the translucent reference-floor overlay.
 * Hidden references remain selected but do not produce an overlay unless
 * includeHidden is explicitly requested (alignment uses that form).
 */
export function referenceFloorScene(workspace = S.workspace, includeHidden = false) {
  const ws = workspaceOf(workspace);
  if (!ws || (!includeHidden && !ws.showReferenceFloor)) return null;
  const floor = floorById(ws.referenceFloor, ws);
  return floor && floor.id !== ws.activeFloor ? (floor.scene || null) : null;
}

/** Select (or clear) the floor used as the plan reference overlay. */
export function setReferenceFloor(id, visible = true, workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  const floor = floorById(id, ws);
  if (!floor || floor.id === ws.activeFloor) {
    ws.referenceFloor = "";
    ws.showReferenceFloor = false;
    return null;
  }
  ws.referenceFloor = floor.id;
  ws.showReferenceFloor = visible !== false;
  return floor;
}

function wallGeometry(wall, nodes) {
  if (!wall || !Array.isArray(nodes)) return null;
  const a = nodes[wall.a], b = nodes[wall.b];
  if (!a || !b || !finite(a.x) || !finite(a.z) || !finite(b.x) || !finite(b.z)) return null;
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (length < 0.000001) return null;
  const ux = dx / length, uz = dz / length;
  return { a, b, length, ux, uz, nx: -uz, nz: ux };
}

function datumName(value) {
  const name = String(value || "center");
  if (name === "outside") return "outer";
  if (name === "inside") return "inner";
  return ["outer", "mainOutside", "center", "mainInside", "inner"].includes(name) ? name : "center";
}

function optionNumber(options, key) {
  const value = options && options[key];
  return finite(value) ? value : undefined;
}

function mainDatumOffset(wall, name, options) {
  const key = name === "mainOutside" ? "mainOffsetOutside" : "mainOffsetInside";
  const shortKey = name === "mainOutside" ? "mainOutside" : "mainInside";
  const candidates = [
    optionNumber(options, key),
    optionNumber(options, shortKey),
    optionNumber(wall, key),
    optionNumber(wall, shortKey),
    optionNumber(wall && wall.typeSnapshot, key),
    optionNumber(wall && wall.typeSnapshot, shortKey),
  ];
  const explicit = candidates.find((value) => finite(value));
  if (finite(explicit)) return explicit;

  // A floor snapshot can carry its own type catalogue. Derive the main-layer
  // faces locally when one is supplied, keeping this module decoupled from the
  // wall-type implementation and allowing each floor to use a different type.
  const wallTypes = options && options.wallTypes;
  const type = Array.isArray(wallTypes)
    ? wallTypes.find((candidate) => candidate && candidate.id === wall.wallTypeId)
    : wallTypes && typeof wallTypes === "object" ? wallTypes[wall.wallTypeId] : null;
  const layers = Array.isArray(wall && wall.layers) && wall.layers.length
    ? wall.layers
    : Array.isArray(wall && wall.typeSnapshot && wall.typeSnapshot.layers)
      ? wall.typeSnapshot.layers
      : type && Array.isArray(type.layers) ? type.layers : null;
  if (!layers || !layers.length) return undefined;
  const thicknesses = layers.map((layer) => Math.max(0, Number(layer && layer.thickness) || 0));
  const total = thicknesses.reduce((sum, thickness) => sum + thickness, 0);
  const mainIndex = layers.findIndex((layer) => layer && (layer.main || layer.isMain || layer.role === "core"));
  if (!total || mainIndex < 0) return undefined;
  let cursor = total / 2;
  for (let index = 0; index < mainIndex; index++) cursor -= thicknesses[index];
  return name === "mainOutside" ? cursor : cursor - thicknesses[mainIndex];
}

function wallDatumOffset(wall, rawDatum, options, role) {
  const datum = datumName(rawDatum);
  const roleOptions = options && options[role] && typeof options[role] === "object" ? options[role] : {};
  const callback = roleOptions.datumOffset || (options && options.datumOffset);
  if (typeof callback === "function") {
    const custom = callback(wall, datum, role);
    if (finite(custom)) return custom;
  }
  const thickness = finite(wall && wall.thickness) ? Math.max(0, wall.thickness) : 10;
  let offset = 0;
  if (datum === "outer") offset = thickness / 2;
  else if (datum === "inner") offset = -thickness / 2;
  else if (datum === "mainOutside" || datum === "mainInside") {
    const configured = mainDatumOffset(wall, datum, { ...(options || {}), ...roleOptions });
    offset = finite(configured) ? configured : (datum === "mainOutside" ? thickness / 2 : -thickness / 2);
  }
  return wall && (wall.flip || wall.layersReversed || wall.reverseLayers) ? -offset : offset;
}

/**
 * Translate a current-floor wall until its requested datum coincides with the
 * datum of a parallel wall on another floor. The wall length and direction are
 * preserved. opts.currentNodes and opts.referenceNodes make the operation
 * independent of global state; opts.mutate=false returns the proposed move.
 */
export function alignWallToFloor(currentWall, referencedWall, opts = {}) {
  const currentNodes = opts.currentNodes || opts.nodes || S.nodes;
  const referenceNodes = opts.referenceNodes || opts.refNodes || (floorList(opts.referenceScene, "nodes") ?? []);
  const current = wallGeometry(currentWall, currentNodes);
  const reference = wallGeometry(referencedWall, referenceNodes);
  if (!current || !reference) return null;

  const parallelError = Math.abs(current.ux * reference.uz - current.uz * reference.ux);
  const parallelTolerance = finite(opts.parallelTolerance) ? Math.max(0, opts.parallelTolerance) : 0.035;
  if (parallelError > parallelTolerance) return null;

  const currentDatum = datumName(opts.currentDatum || opts.datum || currentWall.datum);
  const referenceDatum = datumName(opts.referenceDatum || opts.datum || referencedWall.datum);
  const currentOffset = wallDatumOffset(currentWall, currentDatum, opts, "current");
  const referenceOffset = wallDatumOffset(referencedWall, referenceDatum, opts, "reference");
  const cmx = (current.a.x + current.b.x) / 2 + current.nx * currentOffset;
  const cmz = (current.a.z + current.b.z) / 2 + current.nz * currentOffset;
  const rpx = reference.a.x + reference.nx * referenceOffset;
  const rpz = reference.a.z + reference.nz * referenceOffset;
  const signedDistance = (rpx - cmx) * reference.nx + (rpz - cmz) * reference.nz;
  const dx = reference.nx * signedDistance, dz = reference.nz * signedDistance;
  const movedNodes = [currentWall.a, currentWall.b].filter((node, index, all) => all.indexOf(node) === index).map((node) => ({
    index: node,
    x: currentNodes[node].x + dx,
    z: currentNodes[node].z + dz,
  }));

  if (opts.mutate !== false) movedNodes.forEach((point) => {
    currentNodes[point.index].x = point.x;
    currentNodes[point.index].z = point.z;
  });
  return {
    wall: currentWall,
    referencedWall,
    dx,
    dz,
    distance: Math.hypot(dx, dz),
    currentDatum,
    referenceDatum,
    movedNodes,
  };
}

/** Find the closest parallel reference wall whose projected spans overlap. */
export function findOverlappingReferenceWall(currentWall, referenceScene, opts = {}) {
  const currentNodes = opts.currentNodes || opts.nodes || S.nodes;
  const referenceNodes = opts.referenceNodes || opts.refNodes || (floorList(referenceScene, "nodes") ?? []);
  const current = wallGeometry(currentWall, currentNodes);
  if (!current) return null;
  const parallelTolerance = finite(opts.parallelTolerance) ? Math.max(0, opts.parallelTolerance) : 0.035;
  const minOverlap = finite(opts.minOverlap) ? Math.max(0, opts.minOverlap) : 1;
  const maxDistance = finite(opts.maxDistance) ? Math.max(0, opts.maxDistance) : Infinity;
  let best = null;

  sceneWalls(referenceScene).forEach((wall) => {
    const geometry = wallGeometry(wall, referenceNodes);
    if (!geometry) return;
    const parallelError = Math.abs(current.ux * geometry.uz - current.uz * geometry.ux);
    if (parallelError > parallelTolerance) return;
    const start = (geometry.a.x - current.a.x) * current.ux + (geometry.a.z - current.a.z) * current.uz;
    const end = (geometry.b.x - current.a.x) * current.ux + (geometry.b.z - current.a.z) * current.uz;
    const overlap = Math.max(0, Math.min(current.length, Math.max(start, end)) - Math.max(0, Math.min(start, end)));
    if (overlap < minOverlap) return;
    const mx = (geometry.a.x + geometry.b.x) / 2, mz = (geometry.a.z + geometry.b.z) / 2;
    const distance = Math.abs((mx - (current.a.x + current.b.x) / 2) * current.nx + (mz - (current.a.z + current.b.z) / 2) * current.nz);
    if (distance > maxDistance) return;
    const score = distance + parallelError * 1000 - overlap * 0.001;
    if (!best || score < best.score) best = { wall, overlap, distance, parallelError, score };
  });
  return opts.details ? best : (best && best.wall) || null;
}

function adjacentFloor(workspace, active, direction) {
  if (!active || (direction !== "above" && direction !== "below")) return null;
  const elevation = finite(active.elevation) ? active.elevation : 0;
  return (workspace.floors || []).filter((floor) => floor && floor.id !== active.id && (
    direction === "above" ? Number(floor.elevation) > elevation : Number(floor.elevation) < elevation
  )).sort((a, b) => Math.abs(Number(a.elevation) - elevation) - Math.abs(Number(b.elevation) - elevation))[0] || null;
}

/** Align the single selected live wall to an overlapping wall above/below. */
export function alignSelectedWallToReference(state, direction, options = {}) {
  if (!state || !state.workspace || !state.sel || state.sel.kind !== "wall" || !state.sel.ref) return null;
  let opts = options;
  let requestedDirection = direction;
  if (direction && typeof direction === "object") {
    opts = direction;
    requestedDirection = opts.direction;
  }
  opts = opts || {};
  const workspace = state.workspace;
  const active = floorById(workspace.activeFloor, workspace);
  let referenceFloor = typeof opts.referenceFloor === "object" ? opts.referenceFloor : floorById(opts.referenceFloor, workspace);
  if (!referenceFloor && (requestedDirection === "above" || requestedDirection === "below"))
    referenceFloor = adjacentFloor(workspace, active, requestedDirection);
  if (!referenceFloor) referenceFloor = floorById(workspace.referenceFloor, workspace);
  if (!referenceFloor || referenceFloor.id === workspace.activeFloor || !referenceFloor.scene) return null;

  const wall = state.sel.ref;
  const referenceNodes = floorList(referenceFloor.scene, "nodes") ?? [];
  let referencedWall = opts.referenceWall;
  if (referencedWall != null && typeof referencedWall !== "object")
    referencedWall = sceneWalls(referenceFloor.scene).find((candidate) => candidate && candidate.id === referencedWall) || null;
  if (!referencedWall) referencedWall = findOverlappingReferenceWall(wall, referenceFloor.scene, {
    ...opts,
    currentNodes: state.nodes,
    referenceNodes,
  });
  if (!referencedWall) return null;
  const result = alignWallToFloor(wall, referencedWall, {
    ...opts,
    current: {
      ...(opts.current || {}),
      wallTypes: (opts.current && opts.current.wallTypes) || state.wallTypes || [],
    },
    reference: {
      ...(opts.reference || {}),
      wallTypes: (opts.reference && opts.reference.wallTypes) || (floorList(referenceFloor.scene, "wallTypes") ?? []),
    },
    currentNodes: state.nodes,
    referenceNodes,
  });
  if (!result) return null;
  if (opts.selectReference !== false) workspace.referenceFloor = referenceFloor.id;
  return { ...result, referenceFloor, direction: requestedDirection || null };
}

export function ensureFloors() {
  if (!Array.isArray(S.workspace.floors)) S.workspace.floors = [];
  if (typeof S.workspace.referenceFloor !== "string") S.workspace.referenceFloor = "";
  if (typeof S.workspace.showReferenceFloor !== "boolean") S.workspace.showReferenceFloor = false;
  if (!S.workspace.floors.length) {
    // the auto-created first floor is the one name the user did not choose, so
    // it should at least appear in their language rather than a hardcoded "Ground floor"
    S.workspace.floors.push({ id: "floor-1", name: t("floor_ground_name"), elevation: 0, scene: clone(sceneObject(false)) });
    S.workspace.activeFloor = "floor-1";
  }
  return S.workspace.floors;
}

export function captureFloor() {
  ensureFloors();
  const floor = S.workspace.floors.find((f) => f.id === S.workspace.activeFloor);
  if (floor) floor.scene = clone(sceneObject(false));
  return floor;
}

export function hasPlanFrameContent(scene = S) {
  const { walls, items, slabOpenings } = sceneLists(scene);
  return !!(walls.length || items.length || slabOpenings.length);
}

export function addFloor(name, elevation, duplicate) {
  if (!canEditPlan()) return null;
  captureFloor();
  const source = duplicate ? sceneObject(false) : { nodes: [], walls: [], openings: [], items: [], markers: [], slabOpenings: [], roomMeta: {}, idc: 1 };
  const floor = { id: makeId(), name: String(name || "New floor").slice(0, 60), elevation: Number(elevation) || 0, scene: clone(source) };
  if (duplicate) {
    const openings = sceneLists(floor.scene).slabOpenings;
    for (const o of openings) {
      if (o.stairsId == null) continue;
      const sourceId = stairSourceFloor(o, S);
      o.stairsFloorId = sourceId === S.workspace.activeFloor ? floor.id : sourceId;
    }
    if (openings.length) writeSlabOpenings(floor.scene, openings);
  }
  S.workspace.floors.push(floor);
  return switchFloor(floor.id);
}

export function switchFloor(id, { fromTab = false } = {}) {
  const workspace = S.workspace;
  const floor = floorById(id, workspace);
  if (!floor) return null;
  const generation = ++floorSwitchGeneration;
  if (id === workspace.activeFloor) {
    pendingFloorApplication = Promise.resolve(true);
    return floor;
  }
  let previous, previousReference, activated = false;
  // Custom-model loading may yield. Until the new scene commits, the live
  // geometry still belongs to the old storey and must be saved under its ID.
  const floorSwitch = {
    fromTab,
    current: () => generation === floorSwitchGeneration && S.workspace === workspace && workspace.floors.includes(floor),
    activate() {
      this.keepPlanView = fromTab && hasPlanFrameContent();
      this.previousPlanRot = S.planRot;
      pendingRoomPrompts.forEach(cancel => cancel());
      cancelDraftGestures();
      captureFloor();
      previous = workspace.activeFloor;
      previousReference = workspace.referenceFloor;
      workspace.activeFloor = id;
      if (workspace.referenceFloor === id) workspace.referenceFloor = previous;
      if (fromTab) followReferenceFloor(workspace);
      activated = true;
    },
  };
  const restore = () => {
    if (activated && floorSwitch.current()) {
      workspace.activeFloor = previous;
      workspace.referenceFloor = previousReference;
    }
    return false;
  };
  try {
    pendingFloorApplication = Promise.resolve(applyData(clone(floor.scene || {}), { floorSwitch }))
      .then(didApply => didApply || restore(), err => {
        if (floorSwitch.current() && typeof console !== "undefined" && console.error)
          console.error("floor switch could not apply its scene", err);
        return restore();
      });
  } catch (err) {
    restore();
    throw err;
  }
  return floor;
}

// Camera transitions wait for custom definitions before resuming movement.
export async function switchFloorAndWait(id, options) {
  const workspace = S.workspace;
  const floor = switchFloor(id, options);
  const generation = floorSwitchGeneration;
  if (!floor || !await pendingFloorApplication) return null;
  return generation === floorSwitchGeneration && S.workspace === workspace && workspace.activeFloor === id ? floor : null;
}

// An inactive scene may already have been copied for a pending switch.
// Commit only once that copy is applied or superseded by a newer request.
export async function applyAfterFloorSwitches(apply) {
  let pending;
  do {
    pending = pendingFloorApplication;
    await pending;
  } while (pending !== pendingFloorApplication);
  return apply();
}

/* The storey immediately above the active one, by elevation. A stairwell void
   cuts the slab it lands ON — the floor of the storey above — while the stairs
   themselves stay furniture on the storey below. Ties break on array order so
   two floors sharing an elevation still resolve. */
export function floorAbove(workspace = S.workspace) {
  const floors = Array.isArray(workspace && workspace.floors) ? workspace.floors : [];
  const activeIndex = floors.findIndex((f) => f.id === (workspace && workspace.activeFloor));
  if (activeIndex < 0) return null;
  const active = floors[activeIndex];
  const activeElev = Number(active.elevation) || 0;
  let best = null, bestElev = Infinity, bestIndex = Infinity;
  floors.forEach((f, i) => {
    if (f === active) return;
    const elev = Number(f.elevation) || 0;
    const higher = elev > activeElev || (elev === activeElev && i > activeIndex);
    if (!higher) return;
    if (elev < bestElev || (elev === bestElev && i < bestIndex)) {
      best = f; bestElev = elev; bestIndex = i;
    }
  });
  return best;
}

// The storey directly under the active one (the mirror of floorAbove), or null.
export function floorBelow(workspace = S.workspace) {
  const floors = Array.isArray(workspace && workspace.floors) ? workspace.floors : [];
  const activeIndex = floors.findIndex((f) => f.id === (workspace && workspace.activeFloor));
  if (activeIndex < 0) return null;
  const activeElev = Number(floors[activeIndex].elevation) || 0;
  let best = null, bestElev = -Infinity, bestIndex = -Infinity;
  floors.forEach((f, i) => {
    if (i === activeIndex) return;
    const elev = Number(f.elevation) || 0;
    const lower = elev < activeElev || (elev === activeElev && i < activeIndex);
    if (!lower) return;
    if (elev > bestElev || (elev === bestElev && i > bestIndex)) {
      best = f; bestElev = elev; bestIndex = i;
    }
  });
  return best;
}

/* Write a slab void into another storey's stored scene. The active storey is
   captured first, or the next captureFloor() would overwrite this edit. */
export function addSlabOpeningToFloor(floorId, opening) {
  if (!opening) return null;
  ensureFloors();
  captureFloor();
  const floor = floorById(floorId);
  if (!floor) return null;
  // History interns inactive scenes by identity. Never edit a pooled scene.
  const scene = floor.scene && typeof floor.scene === "object" ? clone(floor.scene) : {};
  /* Each storey counts its own ids. One taken from the open storey can name
     something else up there already, or be handed out there later. */
  if (opening.id == null || typeof opening.id === "number") {
    let next = Number.isSafeInteger(scene.idc) && scene.idc > 0 ? scene.idc : 1;
    function includeIds(data) {
      if (!data || typeof data !== "object") return;
      if (Number.isFinite(data.id)) next = Math.max(next, Math.floor(data.id) + 1);
      for (const key of Object.keys(data)) {
        if (key === "nodes" && (data === scene || data === scene.spatial)) continue;
        includeIds(data[key]);
      }
    }
    includeIds(scene);
    scene.idc = next;
    opening = { ...opening, id: allocatePlanId(scene,S) };
  }
  const openings = sceneLists(scene).slabOpenings;
  openings.push(clone(opening));
  writeSlabOpenings(scene, openings);
  floor.scene = scene;
  return floor;
}

// Some older snapshots mirror the spatial list at the top level.
function writeSlabOpenings(scene, openings) {
  if (scene.spatial) scene.spatial.slabOpenings = openings;
  if (!scene.spatial || Array.isArray(scene.slabOpenings)) scene.slabOpenings = openings;
}

/* A stairwell void usually lives on a different storey from its flight, so
   moving the stairs has to reach into the stored scenes as well as the active
   one. Floors are few, so a straight walk is fine. */
export function updateStairVoidsOnFloors(stairs, apply, sourceId, state = S) {
  if (stairs?.id == null) return false;
  const floors = Array.isArray(state.workspace?.floors) ? state.workspace.floors : [];
  let changed = false;
  floors.forEach((floor) => {
    if (!floor || floor.id === state.workspace.activeFloor || !floor.scene) return;
    const hasBoundVoid = list => Array.isArray(list) && list.some(o => boundToFlight(o, stairs, state, floor.id, sourceId));
    if (!hasBoundVoid(floorList(floor.scene, "slabOpenings"))) return;
    const scene = clone(floor.scene);
    const openings = floorList(scene, "slabOpenings");
    if (apply(openings, stairs, floor.id, sourceId, state)) {
      writeSlabOpenings(scene, openings);
      floor.scene = scene;
      changed = true;
    }
  });
  return changed;
}

export function removeFloor(id) {
  if (!canEditPlan()) return false;
  ensureFloors();
  if (S.workspace.floors.length <= 1) return false;
  const wasActive = id === S.workspace.activeFloor;
  S.workspace.floors = S.workspace.floors.filter((f) => f.id !== id);
  if (S.workspace.referenceFloor === id) {
    S.workspace.referenceFloor = "";
    S.workspace.showReferenceFloor = false;
  }
  if (wasActive) {
    S.workspace.activeFloor = "";
    switchFloor(S.workspace.floors[0].id);
  }
  return true;
}

/* ---- stacking storeys (js/planner_chrome.js addFloorFromUI) ----
   A new storey goes on top of the highest one: its elevation is that storey's
   elevation plus its height, and that height is the tallest wall on it plus a
   slab (never under 300 cm). The active storey is live in S, so its walls are
   read from `liveScene`; every other storey from its stored scene. */
export function storeyHeight(floor, workspace = S.workspace, liveScene = null) {
  if (!floor) return 300;
  const ws = workspaceOf(workspace);
  const scene = liveScene && ws && floor.id === ws.activeFloor ? liveScene : floor.scene;
  let tallest = 0;
  sceneWalls(scene).forEach((w) => {
    if (!w) return;
    const h = Number(w.height != null ? w.height : w.h);
    if (Number.isFinite(h) && h > tallest) tallest = h;
  });
  return Math.max(300, tallest + 20);
}

export function floorsByElevation(workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  const floors = Array.isArray(ws && ws.floors) ? ws.floors : [];
  return floors.map((floor, index) => ({ floor, index })).filter((e) => e.floor)
    .sort((a, b) => ((Number(a.floor.elevation) || 0) - (Number(b.floor.elevation) || 0)) || a.index - b.index)
    .map((e) => e.floor);
}

export function nextFloorElevation(workspace = S.workspace, liveScene = null) {
  const sorted = floorsByElevation(workspace);
  if (!sorted.length) return 0;
  const top = sorted[sorted.length - 1];
  return (Number(top.elevation) || 0) + storeyHeight(top, workspace, liveScene);
}

/* "Floor 1", "Floor 2"…: the number of storeys above the lowest once the new
   one is added, bumped past any name already taken. `format(n)` localizes. */
export function nextFloorName(workspace = S.workspace, format = (n) => "Floor " + n) {
  const ws = workspaceOf(workspace);
  const floors = Array.isArray(ws && ws.floors) ? ws.floors : [];
  const taken = new Set(floors.map((f) => f && String(f.name || "")));
  let n = Math.max(1, floors.length);
  while (taken.has(format(n)) && n < floors.length + 100) n++;
  return format(n);
}

/* Stairs on `scene` whose top lands within `tolerance` of the storey `rise`
   above them (catalogue stairs are 260 high, a storey 300). */
export function stairsReachingStorey(scene, rise, { tolerance = 45, defaultHeight = 260 } = {}) {
  if (!finite(Number(rise)) || Number(rise) <= 0) return [];
  return (floorList(scene, "instances") ?? []).filter((it) => {
    if (!it || it.type !== "stairs") return false;
    const h = Number(it.h != null ? it.h : defaultHeight);
    return Math.abs((Number(it.elev) || 0) + h - Number(rise)) <= tolerance;
  });
}

/* Cut a stairwell void into `openings` (the new storey's live list) for each of
   those stairs that has none yet, matched by stairsId — so it is idempotent.
   `makeVoid(stairs)` builds the void (js/slab_openings.js stairVoidFields).
   Returns how many it added. */
export function cutStairwellVoids(belowScene, rise, openings, makeVoid, options) {
  if (!Array.isArray(openings) || typeof makeVoid !== "function") return 0;
  let added = 0;
  stairsReachingStorey(belowScene, rise, options).forEach((it) => {
    if (openings.some(o => options?.stairsFloorId != null
      ? boundToFlight(o, it, S, S.workspace?.activeFloor, options.stairsFloorId)
      : o && o.stairsId === it.id)) return;
    const vo = makeVoid(it, options?.stairsFloorId);
    if (!vo) return;
    openings.push(vo);
    added++;
  });
  return added;
}

/* ---- the reference ("ghost") storey toggle ----
   One implementation for both controls that show it — the floor strip's
   button (js/planner_chrome.js) and the Layers row (js/ui_layers.js) — so the
   two cannot drift. Turned on from either, the reference FOLLOWS: switch
   storey and it moves to the new storey's floor below. */
export function referenceShown(workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  return !!(ws && ws.showReferenceFloor && ws.referenceFloor && ws.referenceFloor !== ws.activeFloor);
}

export function referenceTarget(workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  return floorBelow(ws) || floorAbove(ws);
}

/* Flip the overlay; returns true when anything changed. */
export function toggleReferenceFloor(workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  if (!ws) return false;
  if (referenceShown(ws)) {
    ws.showReferenceFloor = false;
    return true;
  }
  const target = referenceTarget(ws);
  if (!target) return false;
  setReferenceFloor(target.id, true, ws);
  ws.referenceFollows = true;
  return true;
}

/* After a storey switch, a following reference moves to the new floor below.
   Returns true when it moved. */
export function followReferenceFloor(workspace = S.workspace) {
  const ws = workspaceOf(workspace);
  if (!ws || !ws.showReferenceFloor || !ws.referenceFollows) return false;
  const want = referenceTarget(ws);
  if (!want || want.id === ws.referenceFloor) return false;
  setReferenceFloor(want.id, true, ws);
  return true;
}

/* Design options: named alternatives of the whole plan inside one project.

   The option being worked on is the live project: its storeys are
   S.workspace.floors, exactly as in a project without options. Every OTHER
   option is stored beside them:

     S.workspace.designOption  { active, main, order: [{ id, name }] }
     S.workspace.designOptions [{ id, floors, activeFloor, referenceFloor,
                                  showReferenceFloor }]     (not the active one)

   Switching puts the live storeys into the list and applies the other option
   through the same switch a storey tab uses (js/floors.js), so custom models,
   services and undo behave as they do there. The stored list is frozen and
   replaced whole: undo snapshots share it by identity (js/history.js). */
import { S, uid } from "./state.js";
import { hasSharedPlan, pauseStructureSync } from "./plan_sync.js";
import { captureFloor, ensureFloors, switchFloorAndWait } from "./floors.js";
import { detectRooms } from "./geometry.js";
import { activeFloorArea } from "./area_snapshot.js";
import { itemPrice } from "./furniture_meta.js";
import { mepBOM } from "./mep/clashes.js";
import { sceneLists } from "./floor_scene.js";

export const MAX_OPTIONS = 8;
const clone = (v) => JSON.parse(JSON.stringify(v));
const cleanName = (v, fallback) => String(v || "").trim().slice(0, 60) || fallback;

/* The options of a project, in order. A project that has none is one unnamed
   option: [] here, and createOption() names both. */
export function designOptions(workspace = S.workspace) {
  const o = workspace?.designOption;
  if (!o || !Array.isArray(o.order)) return [];
  const stored = new Set((workspace.designOptions || []).map((x) => x.id));
  return o.order.filter((x) => x && (x.id === o.active || stored.has(x.id)))
    .map((x) => ({ id: x.id, name: x.name, active: x.id === o.active, main: x.id === o.main }));
}

function store(list) {
  S.workspace.designOptions = Object.freeze(list);
}
function liveRecord(id) {
  captureFloor();
  const ws = S.workspace;
  return clone({ id, floors: ws.floors, activeFloor: ws.activeFloor, referenceFloor: ws.referenceFloor || "", showReferenceFloor: !!ws.showReferenceFloor });
}
// A deleted option can still have a pending review or a delayed request.
// Keep the reservation outside the document so Undo cannot rewind it.
const reservations = new Map();
// The single-plan UI hides the option list. Keep the survivor's identity for
// the next copy, including any in-progress review on its original floors.
const survivors = new WeakMap();
function reserveOptions(ws) {
  const key = ws.documentKey ?? ws.id;
  if (!reservations.has(key)) reservations.set(key,new Set());
  const sessionIds = reservations.get(key);
  for (const option of ws.designOption?.order || []) sessionIds.add(option.id);
  for (const option of ws.designOptions || []) sessionIds.add(option.id);
  return sessionIds;
}

function freshId() {
  const used = reserveOptions(S.workspace);
  // A delayed request may still refer to a deleted copy. Shared allocations
  // stay distinct across editors and never recycle a deleted option's id.
  if (hasSharedPlan()) {
    let id;
    do { id = "option-" + uid(); } while (used.has(id));
    used.add(id);
    return id;
  }
  let n = 1;
  while (used.has("option-" + n)) n++;
  const id = "option-" + n;
  used.add(id);
  return id;
}

/* Keep the plan as it stands and go on working in a copy of it. The caller has
   opened the undo step. `names(n)` words an unnamed option. */
export function createOption(name, names = (n) => "Option " + String.fromCharCode(64 + n)) {
  ensureFloors();
  const ws = S.workspace;
  const sessionIds = reserveOptions(ws);
  if (!designOptions().length) {
    const survivor = survivors.get(ws);
    const first = survivor?.id ?? (sessionIds.has("option-1") ? freshId() : "option-1");
    survivors.delete(ws);
    delete ws.designOption;
    sessionIds.add(first);
    ws.designOption = { active: first, main: first, order: [{ id: first, name: survivor?.name ?? names(1) }] };
    store([]);
  }
  const o = ws.designOption;
  if (o.order.length >= MAX_OPTIONS) return null;
  const id = freshId();
  store([...ws.designOptions, liveRecord(o.active)]);
  ws.designOption = { ...o, active: id, order: [...o.order, { id, name: cleanName(name, names(o.order.length + 1)) }] };
  return id;
}

export function renameOption(id, name) {
  const o = S.workspace.designOption, old = o?.order.find((x) => x.id === id);
  const next = old && cleanName(name, "");
  if (!next || next === old.name) return false;
  S.workspace.designOption = { ...o, order: o.order.map((x) => (x.id === id ? { ...x, name: next } : x)) };
  return true;
}

export function setMainOption(id) {
  const o = S.workspace.designOption;
  if (!o?.order.some((x) => x.id === id) || o.main === id) return false;
  S.workspace.designOption = { ...o, main: id };
  return true;
}

/* A stored option goes; the one being worked on has to be left first. Down to
   one, the project is an ordinary one again. */
export function deleteOption(id) {
  const ws = S.workspace, o = ws.designOption;
  if (!o || id === o.active || !o.order.some((x) => x.id === id)) return false;
  reserveOptions(ws);
  const order = o.order.filter((x) => x.id !== id);
  if (order.length < 2) {
    survivors.set(ws,order[0]);
    // Preserve the live review identity without serializing an option list.
    Object.defineProperty(ws,"designOption",{value:{active:order[0].id,order:[]},configurable:true,writable:true});
    delete ws.designOptions;
    return true;
  }
  store(ws.designOptions.filter((x) => x.id !== id));
  ws.designOption = { ...o, order, main: o.main === id ? o.active : o.main };
  return true;
}

/* Resolves true once the other option is the live plan, false (with everything
   as it was) when it could not be applied. */
export async function switchOption(id) {
  const ws = S.workspace, o = ws.designOption;
  const target = o && id !== o.active && (ws.designOptions || []).find((x) => x.id === id);
  if (!target || !target.floors?.length) return false;
  // Keep the old floor contents and the new option id out of the same batch.
  const resume = pauseStructureSync();
  try {
    return await activateOption(ws,o,target);
  } finally {
    resume();
  }
}

async function activateOption(ws,o,target) {
  const id = target.id;
  const before = { floors: ws.floors, activeFloor: ws.activeFloor, referenceFloor: ws.referenceFloor,
    showReferenceFloor: ws.showReferenceFloor, designOption: o, designOptions: ws.designOptions };
  const live = liveRecord(o.active), next = clone(target);
  const floor = next.floors.some((f) => f.id === next.activeFloor) ? next.activeFloor : next.floors[0].id;
  // no storey is "the active one" until the scene is really applied, so nothing
  // can write the old plan into the new option's storeys meanwhile
  Object.assign(ws, { floors: next.floors, activeFloor: "", referenceFloor: "", showReferenceFloor: next.showReferenceFloor });
  store(ws.designOptions.filter((x) => x.id !== id).concat(live));
  ws.designOption = { ...o, active: id };
  let done = null;
  try { done = await switchFloorAndWait(floor); } catch (_) { done = null; }
  if (!done) {
    if (S.workspace === ws) Object.assign(ws, before);
    return false;
  }
  ws.referenceFloor = next.referenceFloor || "";
  return true;
}

/* ---- comparison ----------------------------------------------------------- */

/* Read a stored storey with the planner's own room, area and cost code: they
   all read S, so the scene stands in for it during this synchronous call. */
function withScene(scene, read) {
  const spatial = S.spatial, mep = S.mep, l = sceneLists(scene);
  try {
    S.spatial = { ...spatial, nodes: l.nodes, walls: l.walls, wallTypes: l.wallTypes, openings: l.openings, instances: l.items,
      acceptedAngles: l.acceptedAngles, wallDefaults: l.wallDefaults,
      rooms: l.rooms, markers: l.markers, slabOpenings: l.slabOpenings, annotations: l.annotations, wallCons: l.wallCons };
    S.mep = { ...mep, nodes: l.mep.nodes || [], runs: l.mep.runs || [], circuits: l.mep.circuits || [], branches: l.mep.branches || [] };
    return read(l);
  } finally {
    S.spatial = spatial;
    S.mep = mep;
  }
}

function floorStats() {
  const rooms = detectRooms();
  let area = 0;
  const report = rooms.length ? activeFloorArea() : { entries: [] };
  const byKey = new Map(report.entries.map((e) => [e.key, e.area]));
  // a room against a curved wall has no resolved usable area: its outline then
  rooms.forEach((r) => { area += byKey.get(r.key) ?? (Number(r.area) || 0) / 10000; });
  let items = 0;
  S.items.forEach((it) => { items += itemPrice(it); });
  return { area, rooms: rooms.length, items: S.items.length, cost: items + mepBOM().total };
}

/* Totals over every storey, and a small drawing of the first shown one. */
export function optionStats(id) {
  const ws = S.workspace, active = !ws.designOption || id === ws.designOption.active;
  const record = active ? null : (ws.designOptions || []).find((x) => x.id === id);
  if (!active && !record) return null;
  const total = { floors: 0, area: 0, rooms: 0, items: 0, cost: 0, plan: null };
  const shown = active ? ws.activeFloor : record.activeFloor;
  for (const f of active ? ensureFloors() : record.floors) {
    const read = (l) => {
      const s = floorStats();
      total.floors++;
      for (const k of ["area", "rooms", "items", "cost"]) total[k] += s[k];
      if (!total.plan || f.id === shown) total.plan = miniPlan(l);
    };
    if (active && f.id === ws.activeFloor) read(sceneLists(S));
    else withScene(f.scene || {}, read);
  }
  return total;
}

function miniPlan(l) {
  const walls = l.walls.map((w) => {
    const a = l.nodes[w.a], b = l.nodes[w.b];
    if (!a || !b) return null;
    const bulge = Number(w.geometry?.bulge ?? w.curve?.bulge ?? w.bulge) || 0;
    return { a, b, t: Number(w.thickness) || 10, bulge };
  }).filter(Boolean);
  const items = l.items.map((it) => ({ x: it.x, z: it.z, w: it.w, d: it.d, rot: it.rot || 0 }));
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]).concat(items.map((i) => i.x)), zs = walls.flatMap((w) => [w.a.z, w.b.z]).concat(items.map((i) => i.z));
  if (!xs.length) return null;
  const pad = 30, x0 = Math.min(...xs) - pad, z0 = Math.min(...zs) - pad;
  return { walls, items, box: [x0, z0, Math.max(...xs) + pad - x0, Math.max(...zs) + pad - z0] };
}

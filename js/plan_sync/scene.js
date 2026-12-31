import { floorList } from "../floor_scene.js";
import { canonicalScene, kinds, rows, workspaceFields, mepKinds, mepFields, sceneFields, rowId, personal, shared } from "./changes.js";

function floorScene(scene) {
  const result = canonicalScene(scene) || {spatial:{},idc:1};
  const spatial = result.spatial || result;
  for (const key of shared.spatial) {
    if (key === "wallDefaults" || key === "acceptedAngles") continue;
    spatial[key] = floorList(result, key) ?? (key === "rooms" ? {} : []);
  }
  return result;
}

// Install stable corner ids before taking a baseline. A stored floor may be
// interned in the history pool, so detach it before its first write.
export function prepareCorners(state, allocate) {
  const ws = state.workspace;
  for (const floor of ws.floors || []) {
    const active = floor.id === ws.activeFloor;
    const source = active ? state : floor.scene;
    const nodes = floorList(source, "nodes") ?? [];
    if (!nodes.some(n => n && !n.vid)) continue;
    if (!active) floor.scene = structuredClone(source);
    const target = active ? state : floor.scene;
    const list = floorList(target, "nodes");
    const used = new Set(list.map(n => n?.vid));
    for (const node of list) {
      if (!node || node.vid) continue;
      do { node.vid = "v" + allocate(); } while (used.has(node.vid));
      used.add(node.vid);
    }
  }
}

function writeDocument(state, plan, changes) {
  const ws = state.workspace;
  const kinds = new Set(changes.map(c => c.kind));
  if (kinds.has("workspace")) {
    const data = rows(plan, null, "workspace").get("workspace");
    for (const field of workspaceFields) {
      if (field === "wallDefaults") {
        if (data[field] !== undefined || state.wallDefaults !== undefined)
          state.wallDefaults = structuredClone(data[field] || {});
        continue;
      }
      if (data[field] === undefined) delete ws[field];
      else ws[field] = structuredClone(data[field]);
    }
  }
  if (kinds.has("redesign")) ws.redesign = structuredClone(rows(plan, null, "redesign").get("redesign"));
  if (kinds.has("baseline")) ws.baselines = structuredClone([...rows(plan, null, "baseline").values()]);
  if (kinds.has("floor")) {
    const old = new Map(ws.floors.map(f => [f.id, f]));
    ws.floors = [...rows(plan, null, "floor")].map(([id, data]) =>
      ({...old.get(id), id, ...data, scene:floorScene(structuredClone(old.get(id)?.scene))}));
  }
}

function writeSettings(scene, data) {
  const settings = structuredClone(data || {});
  for (const field of sceneFields) {
    if (field === "acceptedAngles") {
      (scene.spatial || scene).acceptedAngles = settings[field] || {};
      continue;
    }
    if (field === "site" && settings.site) {
      for (const key of personal.site) if (scene.site?.[key] !== undefined) settings.site[key] = scene.site[key];
    }
    if (field === "blueprintTrace" && settings.blueprintTrace) {
      for (const key of personal.blueprintTrace) {
        if (scene.blueprintTrace?.[key] !== undefined) settings.blueprintTrace[key] = scene.blueprintTrace[key];
      }
    }
    if (field === "smarthome" && scene.smarthome?.status && settings.smarthome)
      settings.smarthome.status = scene.smarthome.status;
    if (settings[field] === undefined) delete scene[field];
    else scene[field] = settings[field];
  }
  for (const key of mepFields) {
    if (settings.mep?.[key] !== undefined) (scene.mep ||= {})[key] = settings.mep[key];
    else if (scene.mep) delete scene.mep[key];
  }
}

function materialize(kind, row, indices) {
  const copy = structuredClone(row);
  if (kind === "wall") {
    copy.a = indices.get(row.a);
    copy.b = indices.get(row.b);
    for (const spec of [copy,copy.geometry,copy.curve]) {
      for (const key of ["center","c"]) {
        if (indices.has(spec?.[key])) spec[key] = indices.get(spec[key]);
      }
    }
  }
  if (kind === "run") {
    const {first, last, bends, ...rest} = copy;
    return {...rest, pts:[first, ...bends, last]};
  }
  return copy;
}

function writeGroup(scene, plan, floor, kind, changes, indices) {
  const spatial = scene.spatial || scene;
  const target = mepKinds.includes(kind) ? (scene.mep ||= {}) :
    ["customModel","board"].includes(kind) ? scene : spatial;
  // Detached callers may supply a flat live state in place of S. A stored
  // floor has already gone through floorScene and has only canonical keys.
  const alias = kind === "item" ? "items" : kind === "room" ? "roomMeta" : null;
  const key = alias && alias in target && !(kinds[kind] in target) ? alias : kinds[kind];
  const records = rows(plan, floor, kind);
  if (kind === "settings") return writeSettings(scene,records.get("settings"));
  if (kind === "definition") {
    const definitions = (scene.parametric ||= {}).definitions ||= {};
    for (const {id} of changes) {
      if (!records.has(id)) delete definitions[id];
      else definitions[id] = structuredClone(records.get(id));
    }
    return;
  }
  if (kind === "room") {
    const rooms = target[key] ||= {};
    for (const {id} of changes) {
      if (!records.has(id)) delete rooms[id];
      else rooms[id] = structuredClone(records.get(id));
    }
    return;
  }
  const list = target[key] ||= [];
  const byId = new Map();
  for (const row of list) if (row) byId.set(rowId(kind,row), row);
  const touched = new Map();
  for (const c of changes) {
    if (!touched.has(c.id)) touched.set(c.id,[]);
    touched.get(c.id).push(c);
  }
  const membership = changes.some(c => c.field === undefined);
  const result = [];
  for (const [id, record] of records) {
    const old = byId.get(id);
    if (!old || touched.has(id) || kind === "wall" && indices) {
      const value = materialize(kind, record, indices);
      if (old && (kind === "wall" || touched.get(id)?.some(c=>c.field === undefined))) {
        for (const field of Object.keys(old)) if (!Object.hasOwn(value, field)) delete old[field];
        Object.assign(old, value);
      } else if (old) {
        for (const change of touched.get(id)) {
          const field = kind === "run" && ["first","last","bends"].includes(change.field) ? "pts" : change.field;
          if (Object.hasOwn(value,field)) old[field] = value[field];
          else delete old[field];
        }
      }
      if (Number.isSafeInteger(id)) scene.idc = Math.max(scene.idc || 1, id + 1);
      if (membership) result.push(old || value);
    } else if (membership) result.push(old);
  }
  if (membership) target[key] = result;
  if (kind === "preset") {
    const order = rows(plan,floor,"settings").get("settings")?.presetOrder || [];
    const byId = new Map(target[key].map(row=>[row.id,row]));
    const ordered = [];
    for (const {id} of order) {
      if (byId.has(id)) ordered.push(byId.get(id));
      byId.delete(id);
    }
    target[key] = [...ordered,...byId.values()];
  }
}

export function writePlan(state, plan, changes, activate) {
  const ws = state.workspace;
  const floors = new Map();
  for (const change of changes) {
    if (!floors.has(change.floor)) floors.set(change.floor, new Map());
    const groups = floors.get(change.floor);
    if (!groups.has(change.kind)) groups.set(change.kind, []);
    groups.get(change.kind).push(change);
  }
  if (floors.has(null)) {
    writeDocument(state, plan, [...floors.get(null).values()].flat());
    if (floors.get(null).has("meshModel")) state.meshModels = structuredClone([...rows(plan,null,"meshModel").values()]);
  }
  for (const [id, groups] of floors) {
    if (id === null) continue;
    const floor = ws.floors.find(f => f.id === id);
    if (!floor) continue;
    const active = id === ws.activeFloor;
    const scene = active ? state : floorScene(structuredClone(floor.scene || {}));
    if (groups.get("settings")?.some(c=>c.field === "presetOrder") && !groups.has("preset"))
      groups.set("preset",[]);
    const nodes = groups.get("node");
    if (nodes) writeGroup(scene, plan, id, "node", nodes);
    if (nodes?.some(c => c.field === undefined) && !groups.has("wall")) groups.set("wall", []);
    const indices = groups.has("wall") ? new Map((floorList(scene, "nodes") ?? []).map((n,i) => [n?.vid,i])) : null;
    for (const [kind, edits] of groups)
      if (kind !== "node") writeGroup(scene, plan, id, kind, edits, indices);
    if (!active) floor.scene = scene;
  }
  if (!ws.floors.some(f=>f.id === ws.activeFloor)) {
    const floor = ws.floors[0];
    if (ws.referenceFloor === floor.id || !ws.floors.some(f=>f.id === ws.referenceFloor)) {
      ws.referenceFloor = null;
      ws.showReferenceFloor = false;
    }
    if (activate) return activate(floor.id);
    ws.activeFloor = floor.id;
    const source = structuredClone(floor.scene || {});
    for (const [kind,key] of Object.entries(kinds)) {
      if (mepKinds.includes(kind) || ["settings","definition","customModel","board"].includes(kind)) continue;
      const alias = kind === "item" ? "items" : kind === "room" ? "roomMeta" : key;
      state[alias] = floorList(source, key) ?? (kind === "room" ? {} : []);
    }
    state.mep = floorList(source, "mep") || {nodes:[],runs:[]};
    state.parametric = source.parametric || {definitions:{}};
    state.customModels = source.customModels || [];
    state.cabinetBoards = source.cabinetBoards || [];
    writeSettings(state,rows(plan,floor.id,"settings").get("settings"));
    state.sel = null;
  }
}

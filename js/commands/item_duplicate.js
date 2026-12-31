// Duplicate one or more existing items from a fully serialized snapshot.
// Capturing the source fields in prepare makes delayed confirmation sensitive
// to source edits and lets command logs reproduce custom/cabinet instances.
import { layoutSetId, setLayoutSetId } from "../group_frame.js";
import { allocatePlanId } from "../state.js";
import { manualLayerLocked } from "../layers.js";

export const ITEM_DUPLICATE_CODES = Object.freeze([
  "locked",
  "INVALID_ITEM_SOURCE",
  "ITEM_SOURCE_NOT_FOUND",
  "INVALID_ITEM_POSITION",
  "ITEM_DUPLICATE_FAILED",
]);

function finite(value) { return typeof value === "number" && Number.isFinite(value); }
function fail(reason) { return { ok: false, reason: reason }; }

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function versionOf(env) {
  if (env && env.version && typeof env.version.current === "function") return env.version.current();
  return null;
}

export function prepareItemDuplicate(params, env) {
  params = params || {};
  var ids = Array.isArray(params.sourceIds) ? params.sourceIds.slice()
    : params.sourceId != null ? [params.sourceId] : [];
  if (!ids.length || new Set(ids.map(String)).size !== ids.length) return fail("INVALID_ITEM_SOURCE");
  var state = env && env.state, items = state && Array.isArray(state.items) ? state.items : [];
  var sources = ids.map(function(id) {
    return items.find(function(item) { return String(item.id) === String(id); });
  });
  if (sources.some(function(item) { return !item; })) return fail("ITEM_SOURCE_NOT_FOUND");
  if (sources.some(item=>manualLayerLocked(state,"item",item))) return fail("locked");
  // No offset at all is the UI's "duplicate" (a 30 cm diagonal step); naming one
  // axis means the other stays put, so "copy it 100 cm down" lands straight below.
  var noOffset = params.offsetX == null && params.offsetZ == null;
  var offsetX = params.offsetX == null ? (noOffset ? 30 : 0) : Number(params.offsetX);
  var offsetZ = params.offsetZ == null ? (noOffset ? 30 : 0) : Number(params.offsetZ);
  if (!finite(offsetX) || !finite(offsetZ) || sources.some(function(item) {
    return !finite(Number(item.x)) || !finite(Number(item.z));
  })) return fail("INVALID_ITEM_POSITION");
  var copies;
  // a copy keeps no distances: the original's keeps name it by id (a copy kept to it would cycle or double)
  try { copies = snapshot(sources); copies.forEach(function(copy) { delete copy.keep; }); }
  catch (_) { return fail("ITEM_DUPLICATE_FAILED"); }
  return { ok: true, plan: {
    command: "item.duplicate",
    expectedVersion: params.expectedVersion != null ? params.expectedVersion : versionOf(env),
    params: {
      sourceIds: ids,
      offsetX: offsetX,
      offsetZ: offsetZ,
      regroup: params.regroup !== false,
      items: copies,
    },
  } };
}

export function previewItemDuplicate(plan) {
  var params = plan && plan.params;
  if (!params) return null;
  return {
    kind: "items",
    items: params.items.map(function(item) {
      return { sourceId: item.id, type: item.type,
        center: { x: Number(item.x) + params.offsetX, z: Number(item.z) + params.offsetZ },
        width: item.w, depth: item.d, rotation: item.rot || 0 };
    }),
    style: "ghost-valid",
  };
}

export function applyItemDuplicate(plan, env) {
  var state = env && env.state, params = plan && plan.params;
  if (!state || !Array.isArray(state.items) || !finite(Number(state.idc)) || !params)
    return fail("ITEM_DUPLICATE_FAILED");
  if (params.items.some(item=>manualLayerLocked(state,"item",item))) return fail("locked");
  var grouped = params.regroup && params.items.some(function(item) { return item.groupId != null; });
  var created = [];
  var idMap = new Map();
  var layoutCopies = new Map();
  params.items.forEach(function(source) { idMap.set(source.id, allocatePlanId(state)); });
  var groupId = grouped ? allocatePlanId(state) : null;
  params.items.forEach(function(source) {
    var item = snapshot(source);
    item.id = idMap.get(source.id);
    if (source.on != null) {
      if (idMap.has(source.on)) item.on = idMap.get(source.on);
      else { delete item.on; delete item.elev; }
    }
    for (const relation of ["facesId", "supportId", "anchorId"]) {
      if (source[relation] == null) continue;
      if (idMap.has(source[relation])) item[relation] = idMap.get(source[relation]);
      else delete item[relation];
    }
    item.x = Number(source.x) + params.offsetX;
    item.z = Number(source.z) + params.offsetZ;
    delete item.locked;
    delete item.runtimeState;
    if (grouped && source.groupId != null) item.groupId = groupId;
    else delete item.groupId;
    const sourceSet = layoutSetId(source);
    if (sourceSet != null) {
      if (!layoutCopies.has(sourceSet)) {
        const hasPeer = params.regroup && params.items.some(other => other !== source && layoutSetId(other) === sourceSet);
        layoutCopies.set(sourceSet, hasPeer ? allocatePlanId(state) : null);
      }
      setLayoutSetId(item, layoutCopies.get(sourceSet));
    }
    state.items.push(item);
    created.push({ kind: "item", id: item.id });
  });
  return { ok: true, created: created, changed: [], effects: {
    dirty3D: true, refreshTree: true, refreshInspector: true, updateCost: true,
    events: created.map(function(entry) { return { type: "planner-item-created", entityId: entry.id }; }),
  } };
}

export const itemDuplicateCommand = Object.freeze({
  id: "item.duplicate",
  failureCodes: ITEM_DUPLICATE_CODES,
  prepare: prepareItemDuplicate,
  preview: previewItemDuplicate,
  apply: applyItemDuplicate,
});

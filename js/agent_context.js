import { boundaryWallIds } from "./geometry/room_boundary.js";
import { floorList } from "./floor_scene.js";
import { S, canEditPlan } from "./state.js";
import { historyTree, historyTargets, historyObjects, currentHistoryId } from "./history.js";
import { listCapabilities } from "./core/tool_registry.js";
import { plannerCommandManifest } from "./commands/index.js";
import { plannerTutorialProgress } from "./planner_tutorial.js";
import { getLang } from "./i18n.js";
import { FURN, flabel, flabels, itemVSpan } from "./furniture.js";
import { tutorAttention } from "./tutor/attention_tracker.js";
import { tutorProgressSnapshot } from "./tutor/progress.js";
import { itemPlanBounds, spatialDigest } from "./agent_prompt.js";
import { detectRooms, roomName, wallGeom, wallPointAt } from "./geometry.js";
import { roomTypeOf } from "./room_types.js";
import { normalizeWallKind } from "./wall_curves.js";
import { canonicalPlacementItem, canonicalPlacementWall } from "./placement_resolver.js";
import { partCode } from "./part_codes.js";
import { roomDisplayName } from "./generator/room_names.js";

function plain(value) {
  if (value == null) return null;
  try { return JSON.parse(JSON.stringify(value)); } catch (_) { return null; }
}
// Translate only the detached records sent to the agent, including saved floors.
function labelAgentRooms(rooms) {
  for (const meta of Object.values(rooms || {})) {
    if (meta?.sampleName) meta.name = roomDisplayName(meta);
  }
}
function selected(includeValue = true) {
  var sel = S.sel;
  if (!sel) return null;
  if (Array.isArray(sel.refs)) return {
    kind: sel.kind || "unknown",
    ids: sel.refs.map(function (entry) { return entry && entry.id != null ? entry.id : entry; }).filter(function (id) { return id != null; }),
  };
  var ref = sel.ref;
  return { kind: sel.kind || "unknown", id: ref && ref.id != null ? ref.id : ref, ...(includeValue ? { value: plain(ref) } : {}) };
}
// Filter and page before copying data. A one-wall request must not serialize
// every piece of custom furniture, even when called in a loop in run_program.
function entitySources() {
  return {
    nodes: S.nodes, walls: S.walls, openings: S.openings, items: S.items,
    markers: S.markers, slabOpenings: S.slabOpenings,
    wallConstraints: S.wallCons, roomConstraints: S.roomCons, planVariables: S.planVars,
    mepNodes: S.mep?.nodes, mepRuns: S.mep?.runs,
  };
}
function entityRecord(kind, entry, index, fields) {
  const pick = (row) => Object.fromEntries(fields.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
  const copy = () => plain(fields ? pick(entry) : entry);
  let record;
  if (kind === "rooms") {
    const { key, area, cx, cz, pts, ceilH } = entry;
    record = { id: key, name: roomName(key), type: roomTypeOf(S.roomMeta?.[key]), areaCm2: area,
      cx, cz, ceilH, pts, wallIds: boundaryWallIds(entry).filter(Boolean).map(Number) };
    return plain(fields ? pick(record) : record);
  }
  if (kind === "nodes") record = { id: index, ...copy() };
  else if (kind === "walls") {
    const w = entry, a = S.nodes?.[w.a], b = S.nodes?.[w.b];
    record = { type: w.wallTypeId || "generic", ...copy(),
      code: partCode("wall", w.id),
      from: a ? { x: a.x, z: a.z } : null, to: b ? { x: b.x, z: b.z } : null };
  } else if (kind === "openings") {
    const o = entry;
    record = Object.assign({ wallId: o.wall }, copy(), { code: partCode("opening", o.id, o) });
  } else if (kind === "items") {
    const it = entry, p = copy();
    if (!p) return null;
    p.label = flabel(it.type);
    p.code = partCode("item", it.id);
    p.bounds = itemPlanBounds(it);
    record = p;
  } else return copy();
  return fields ? pick(record) : record;
}
function limitedEntities(limit) {
  var lists = entitySources(), out = {}, truncated = {};
  Object.keys(lists).forEach(function (kind) {
    var entries = Array.isArray(lists[kind]) ? lists[kind] : [];
    out[kind] = entries.slice(0, limit).map((entry, index) => entityRecord(kind, entry, index));
    if (entries.length > limit) truncated[kind] = { total: entries.length, returned: limit };
  });
  return { values: out, truncated: truncated };
}
function capabilityProjection(entry) {
  return {
    id: entry.id, class: entry.capability, status: entry.status,
    target: entry.target || null, modelCommandId: entry.modelCommandId || null,
    label: entry.label || entry.title || null, help: entry.help || null,
    location: entry.location || "", prerequisites: entry.prerequisites || [],
    effects: entry.effects || [], reversible: entry.reversible,
    availableWhen: entry.availableWhen || "always",
    ...(entry.source === "cad-command-catalog" ? {
      keywords: entry.keywords, shortcut: entry.shortcut, featureType: entry.featureType, parameters: entry.parameters,
    } : {}),
  };
}
function counts() {
  return {
    nodes: (S.nodes || []).length, walls: (S.walls || []).length,
    openings: (S.openings || []).length, items: (S.items || []).length,
    markers: (S.markers || []).length, slabOpenings: (S.slabOpenings || []).length,
    wallConstraints: (S.wallCons || []).length, roomConstraints: (S.roomCons || []).length,
    planVariables: (S.planVars || []).length,
    mepNodes: S.mep && S.mep.nodes ? S.mep.nodes.length : 0,
    mepRuns: S.mep && S.mep.runs ? S.mep.runs.length : 0,
    floors: S.workspace && S.workspace.floors ? S.workspace.floors.length : 1,
  };
}

/* Complete execution snapshot for placement tools. Unlike projectAgentContext,
   this is never prompt-budgeted: a stable item id must resolve identically for
   the in-app agent, WebMCP and the external bridge. Curves are canonicalized to
   a fine polyline while the live geometry APIs are available; the resolver that
   consumes this object remains pure. */
export function livePlacementScene() {
  var wallGeometry = { wallGeom: wallGeom, wallPointAt: wallPointAt, normalizeWallKind: normalizeWallKind };
  var walls = (S.walls || []).map(function(wall) {
    return canonicalPlacementWall(wall, wallGeometry);
  }).filter(Boolean);
  var rooms = detectRooms().map(function(room) {
    return {
      key: room.key, area: Number(room.area) || 0, cx: Number(room.cx) || 0, cz: Number(room.cz) || 0,
      pts: plain(room.pts || []), wallIds: boundaryWallIds(room).filter(Boolean),
      ...(room.holes ? { holes: plain(room.holes) } : {}),
    };
  });
  return plain({
    schemaVersion: 1,
    floorId: S.workspace && S.workspace.activeFloor != null ? S.workspace.activeFloor : null,
    items: (S.items || []).map(function(item) {
      return canonicalPlacementItem(item, { itemVSpan: itemVSpan });
    }).filter(Boolean),
    walls: walls, rooms: rooms,
  });
}

/* kind and ids only: cheap enough to compare a few times a second */
export function agentSelection() {
  return selected(false);
}

export function projectAgentContext(options = {}) {
  var compact = options.compact === true, entityLimit = Math.max(1, Math.min(5000, options.entityLimit || 250));
  var tree = historyTree(), historyLimit = Math.max(1, Math.min(2000, options.historyLimit || 60));
  var context = {
    schemaVersion: 2, domain: "planner", documentVersion: currentHistoryId(),
    workspace: {
      id: S.workspace && S.workspace.id || null, name: S.workspace && S.workspace.name || "",
      role: canEditPlan() ? S.workspace?.role || "owner" : "viewer", activeFloor: S.workspace && S.workspace.activeFloor || null,
      floors: plain(S.workspace && S.workspace.floors || []),
    },
    locale: getLang(), units: "cm", activeTool: S.tool || "select", selection: selected(), counts: counts(),
    spatial: spatialDigest({ nodes: S.nodes, walls: S.walls, items: S.items }, {
      labelOf: function (it) { return flabel(it && it.type); }, limit: entityLimit,
    }),
    interaction: {
      viewAxis: S.viewAxis || "top", drawing: !!S.drawing, drawFrom: S.drawFrom,
      drawLanding: S.drawing && S.drawLanding ? { x: S.drawLanding.x, z: S.drawLanding.z } : null,
      placeType: S.placeType || null,
      wallProbe: S.wallProbe ? { wallId: S.wallProbe.wall && S.wallProbe.wall.id, x: S.wallProbe.x, z: S.wallProbe.z } : null,
      hover: S.hoverPt ? { x: S.hoverPt.x, z: S.hoverPt.z } : null,
      viewport: { scale: S.SC, offsetX: S.OX, offsetY: S.OY },
    },
    warnings: Object.keys(S.ignoredWarnings || {}), commands: plannerCommandManifest(),
    capabilities: listCapabilities().map(capabilityProjection).map(function(entry) {
      return options.capabilityDetail === false ? {
        id: entry.id, class: entry.class, status: entry.status,
        modelCommandId: entry.modelCommandId, label: entry.label,
      } : entry;
    }),
    projectSettings: {
      roomMeta: plain(S.roomMeta || {}), wallTypes: plain(S.wallTypes || []),
      snapping: { enabled: S.osnap !== false, kinds: plain(S.snapKinds || {}), strength: S.snapStrength },
      northAngle: S.northAngle, activeLevel: S.activeLevel,
    },
    budgets: { compact: compact, entityLimit: entityLimit, historyLimit: historyLimit,
      capabilityDetail: options.capabilityDetail !== false },
  };
  if (options.includeAttention !== false) {
    context.attention = tutorAttention.snapshot(S);
    context.mastery = tutorProgressSnapshot(S);
  }
  if (!compact && options.includeEntities !== false) {
    var entities = limitedEntities(entityLimit);
    context.entities = entities.values; context.entityTruncation = entities.truncated;
  }
  if (!compact && options.includeHistory !== false) {
    context.history = tree.slice(-historyLimit);
    context.historyTruncation = { total: tree.length, returned: Math.min(tree.length, historyLimit) };
  }
  if (options.includeTutorial !== false) context.tutorial = plannerTutorialProgress();
  labelAgentRooms(context.projectSettings.roomMeta);
  for (const floor of context.workspace.floors || []) {
    const scene = floor.scene;
    labelAgentRooms(floorList(scene, "rooms"));
  }
  return plain(context);
}

export function queryAgentObjects(args = {}) {
  const lists = entitySources(), kind = args?.kind, fields = args?.fields;
  if (typeof kind !== "string" || (kind !== "rooms" && !Object.hasOwn(lists, kind)))
    return { ok: false, reason: "UNKNOWN_ENTITY_KIND", kinds: [...Object.keys(lists), "rooms"] };
  if (fields !== undefined && (!Array.isArray(fields) || !fields.length || fields.length > 32 || fields.some((f) => typeof f !== "string")))
    return { ok: false, reason: "INVALID_FIELDS" };
  const source = kind === "rooms" ? detectRooms() : lists[kind] || [];
  const ids = Array.isArray(args.ids) ? new Set(args.ids.map(String)) : null;
  const limit = Math.max(1, Math.min(500, Math.floor(Number(args.limit) || 100)));
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
  const objects = [];
  let total = ids ? 0 : source.length;
  const end = ids ? source.length : Math.min(source.length, offset + limit);
  for (let index = ids ? 0 : offset; index < end; index++) {
    const entry = source[index];
    if (ids) {
      if (!ids.has(String(kind === "rooms" ? entry.key : entry?.id ?? index))) continue;
      if (total++ < offset || objects.length >= limit) continue;
    }
    objects.push(entityRecord(kind, entry, index, fields));
  }
  const next = offset + objects.length;
  return { ok: true, kind, documentVersion: currentHistoryId(), objects, total, offset,
    nextOffset: next < total ? next : null, truncated: next < total };
}

export function planSnapshot({ queries = [] } = {}) {
  if (!Array.isArray(queries) || queries.length > 8) return { ok: false, reason: "INVALID_QUERIES" };
  const results = queries.map(queryAgentObjects), failed = results.findIndex((r) => !r.ok);
  if (failed >= 0) return { ...results[failed], queryIndex: failed };
  const workspace = S.workspace || {};
  return { ok: true, documentVersion: currentHistoryId(), units: "cm",
    workspace: { id: workspace.id ?? null, name: workspace.name || "", role: canEditPlan() ? workspace.role || "owner" : "viewer", activeFloor: workspace.activeFloor ?? null },
    activeTool: S.tool || "select", selection: agentSelection(), counts: { ...counts(), rooms: detectRooms().length }, results };
}

export function searchAgentTools(args = {}) {
  var query = String(args.query || "").trim().toLowerCase(), limit = Math.max(1, Math.min(100, Number(args.limit) || 30));
  var entries = listCapabilities().map(capabilityProjection).filter(function (entry) {
    return !query || JSON.stringify(entry).toLowerCase().includes(query);
  });
  return { ok: true, tools: entries.slice(0, limit), total: entries.length, truncated: entries.length > limit };
}

export function getAgentHistorySummary(args = {}) {
  var tree = historyTree(), limit = Math.max(1, Math.min(200, Number(args.limit) || 40));
  var offset = Math.max(0, Number(args.offset) || 0), end = Math.max(0, tree.length - offset);
  var start = Math.max(0, end - limit);
  var nodes = tree.slice(start, end).map(function (node) {
    return { id: node.id, parent: node.parent, label: node.label || node.op || "", targets: historyTargets(node.id) };
  });
  return { ok: true, current: currentHistoryId(), nodes: nodes, total: tree.length,
    offset: offset, nextOffset: start > 0 ? offset + nodes.length : null, truncated: start > 0 };
}

export function getAgentObjectHistory(args = {}) {
  var objectId = args.objectId != null ? String(args.objectId) : "";
  if (objectId && !objectId.includes(":") && args.kind) objectId = String(args.kind) + ":" + objectId;
  if (!objectId) return { ok: false, reason: "OBJECT_ID_REQUIRED" };
  var tree = historyTree(), limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
  var offset = Math.max(0, Number(args.offset) || 0);
  var nodes = tree.filter(function (node) {
    return historyTargets(node.id).some(function (target) { return String(target.id || target) === objectId; });
  });
  var end = Math.max(0, nodes.length - offset), start = Math.max(0, end - limit);
  var page = nodes.slice(start, end);
  return { ok: true, objectId: objectId,
    object: historyObjects().find(function (entry) { return entry.id === objectId; }) || null,
    nodes: page, total: nodes.length, offset: offset,
    nextOffset: start > 0 ? offset + page.length : null, truncated: start > 0 };
}

export function compareAgentHistory(args = {}) {
  if (args.from == null || args.to == null) return { ok: false, reason: "HISTORY_NODES_REQUIRED" };
  var a = historyTargets(args.from), b = historyTargets(args.to), ids = new Set();
  a.concat(b).forEach(function (entry) { ids.add(String(entry.id || entry)); });
  return { ok: true, from: args.from, to: args.to, touchedObjects: Array.from(ids).sort(), fromTargets: a, toTargets: b };
}

// Capture shipped definitions before the app registers device-local models.
const builtins = Object.keys(FURN || {});
export function agentPieceNames(shippedOnly = false) {
  return (shippedOnly ? builtins : Object.keys(FURN || {})).map(function (id) { return id + " " + flabels(id); });
}
export function searchAgentCatalog(args = {}, shippedOnly = false) {
  var query = String(args.query || "").trim().toLowerCase(), limit = Math.max(1, Math.min(100, Number(args.limit) || 30));
  var entries = (shippedOnly ? builtins : Object.keys(FURN || {})).map(function (id) {
    var entry = FURN[id] || {};
    return { id: id, label: flabel(id), width: entry.w || entry.width, depth: entry.d || entry.depth, height: entry.h || entry.height };
  }).filter(function (entry) {
    return !query || entry.id.toLowerCase().includes(query) || String(entry.label || "").toLowerCase().includes(query);
  });
  return { ok: true, items: entries.slice(0, limit), total: entries.length, truncated: entries.length > limit };
}

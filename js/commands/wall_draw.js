// Pure command contract for one straight planner wall. Rich topology landing
// (split/weld/join) is injected by the planner; the fallback intentionally does
// only exact endpoint reuse so programmatic and Node clients stay predictable.

import { applyDefaultLayers, wallDefault } from "../wall_limits.js";
import { wallHeights } from "../wall_curves.js";
import { setWallDatum } from "../wall_types.js";
import { allocatePlanId } from "../state.js";
import { manualLayerLocked } from "../layers.js";
import { guardWallEdit } from "../wall_protection.js";
import { insertWallSegment, wallBetween } from "../room_graph.js";

export const WALL_DRAW_CODES = Object.freeze([
  "HOST_WALL_LOCKED",
  "INVALID_WALL_POINT",
  "ZERO_LENGTH_WALL",
  "INVALID_WALL_VALUE",
  "WALL_MATERIALIZATION_FAILED",
]);

const DEFAULTS = Object.freeze({
  type: "generic",
  kind: "normal",
  loc: "center",
  dimSide: 0,
  height: 270,
  thickness: 10,
});

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function point(value) {
  if (!value || !finite(Number(value.x)) || !finite(Number(value.z))) return null;
  return { x: Math.round(value.x * 1000) / 1000, z: Math.round(value.z * 1000) / 1000 }; // 0.01 mm: no pointer noise
}

function failure(reason) {
  return { ok: false, reason: reason };
}

function versionOf(env) {
  if (env && env.version && typeof env.version.current === "function")
    return env.version.current();
  if (env && env.version != null && typeof env.version !== "object") return env.version;
  return null;
}

// Headless clients have no pointer adapter. Use the graph builder to test
// their proposed segment, including the splits at through crossings.
function graphRefusal(params,env) {
  if (!env?.state || env.exactCorners || env.services?.materializeWall) return null;
  const state = env.state;
  const trial = guardWallEdit(state,()=>insertWallSegment(state,params.from,params.to,params,{tol:0.5}),
    "HOST_WALL_LOCKED",{preview:true});
  return trial?.reason === "HOST_WALL_LOCKED" ? trial : null;
}

export function prepareWallDraw(params, env) {
  params = params || {};
  if (manualLayerLocked(env?.state || {},"wall",params)) return failure("HOST_WALL_LOCKED");
  var from = point(params.from), to = point(params.to);
  if (!from || !to) return failure("INVALID_WALL_POINT");
  if (Math.hypot(to.x - from.x, to.z - from.z) <= 1e-9)
    return failure("ZERO_LENGTH_WALL");

  const project = params.type == null && params.thickness == null &&
    (!params.kind || params.kind === "normal") && wallDefault(env?.state || {}, params.wallClass || "interior");
  var type = params.type == null ? (project?.typeId || DEFAULTS.type) : String(params.type).trim();
  var kind = params.kind == null ? DEFAULTS.kind : String(params.kind).trim();
  var height = params.height == null ? DEFAULTS.height : Number(params.height);
  var thickness = params.thickness == null ? (project?.thickness ?? DEFAULTS.thickness) : Number(params.thickness);
  var loc = params.loc === "face" ? "face" : params.loc == null || params.loc === "center" ? "center" : "";
  var dimSide = params.dimSide == null ? (loc === "face" ? -1 : 0) : Number(params.dimSide);
  if (!type || !kind || !finite(height) || height <= 0 || !finite(thickness) || thickness <= 0 ||
      !loc || (dimSide !== -1 && dimSide !== 0 && dimSide !== 1))
    return failure("INVALID_WALL_VALUE");
  if (loc === "face" && dimSide === 0) dimSide = -1;
  if (dimSide === 0) loc = "center";

  var normalized = {
    from: from,
    to: to,
    type: type,
    kind: kind,
    loc: loc,
    dimSide: dimSide,
    ...wallHeights(params),
    height: height,
    thickness: thickness,
  };
  if (params.datum != null && String(params.datum).trim()) setWallDatum(normalized, String(params.datum).trim());
  if (params.thickness != null) normalized.thicknessGiven = true;
  if (params.layersReversed === true) normalized.layersReversed = true;
  if (params.ulayer != null) normalized.ulayer = params.ulayer;
  if (params.phase != null && String(params.phase).trim()) normalized.phase = String(params.phase).trim();
  const refusal = graphRefusal(normalized,env);
  if (refusal) return refusal;
  return {
    ok: true,
    plan: {
      command: "wall.draw",
      expectedVersion: params.expectedVersion != null ? params.expectedVersion : versionOf(env),
      params: normalized,
    },
  };
}

export function previewWallDraw(plan) {
  var params = plan && plan.params;
  if (!params) return null;
  return {
    kind: "wall",
    from: { x: params.from.x, z: params.from.z },
    to: { x: params.to.x, z: params.to.z },
    wallType: params.type,
    wallKind: params.kind,
    thickness: params.thickness,
    height: params.height,
    loc: params.loc,
    dimSide: params.dimSide,
    style: "ghost-valid",
  };
}

function exactNodeIndex(nodes, p) {
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    if (node && node.x === p.x && node.z === p.z) return i;
  }
  return -1;
}

export function materializeWallFallback(params, env) {
  var state = env && env.state;
  if (!state || !Array.isArray(state.nodes) || !Array.isArray(state.walls) ||
      !finite(Number(state.idc))) return failure("WALL_MATERIALIZATION_FAILED");
  var createdNodeIds = [];
  function nodeAt(p) {
    var index = exactNodeIndex(state.nodes, p);
    if (index >= 0) return index;
    index = state.nodes.length;
    state.nodes.push({ x: p.x, z: p.z });
    createdNodeIds.push(index);
    return index;
  }
  var a = nodeAt(params.from), b = nodeAt(params.to);
  if (a === b) return failure("ZERO_LENGTH_WALL");
  var wall = {
    id: null,
    a: a,
    b: b,
    thickness: params.thickness,
    ...wallHeights(params),
    wallTypeId: params.type,
    kind: params.kind,
    loc: params.loc,
    dimSide: params.dimSide,
  };
  if (params.datum) setWallDatum(wall, params.datum);
  if (params.layersReversed === true) wall.layersReversed = true;
  if (params.ulayer != null) wall.ulayer = params.ulayer;
  if (params.phase) wall.phase = params.phase;
  applyDefaultLayers(wall, state, params.thicknessGiven);
  const existing = wallBetween(state,a,b);
  if (existing) return {ok:true,wall:existing,reused:true,end:b};
  wall.id = allocatePlanId(state);
  state.walls.push(wall);
  return { ok: true, wall: wall, createdNodeIds: createdNodeIds, changedNodeIds: [] };
}

function semanticNodes(ids) {
  return (ids || []).map(function (id) { return { kind: "node", id: id }; });
}

export function applyWallDraw(plan, env) {
  if (!plan?.params || !env?.state) return failure("WALL_MATERIALIZATION_FAILED");
  const refusal = graphRefusal(plan.params,env);
  if (refusal) return refusal;
  return guardWallEdit(env.state,()=>applyWallDrawEdit(plan, env),"HOST_WALL_LOCKED");
}

function applyWallDrawEdit(plan, env) {
  var params = plan && plan.params;
  if (!params) return failure("WALL_MATERIALIZATION_FAILED");
  if (manualLayerLocked(env.state,"wall",params)) return failure("HOST_WALL_LOCKED");
  var service = env && env.services && env.services.materializeWall;
  var result;
  try {
    result = typeof service === "function"
      ? service(params, env)
      : materializeWallFallback(params, env);
  } catch (_) {
    return failure("WALL_MATERIALIZATION_FAILED");
  }
  if (!result || result.ok === false || !result.wall || result.wall.id == null)
    return failure(result && result.reason || "WALL_MATERIALIZATION_FAILED");
  if (result.reused) return {ok:true,created:[],changed:[],reusedEnd:result.end};
  var created = semanticNodes(result.createdNodeIds);
  created.push({ kind: "wall", id: result.wall.id });
  return {
    ok: true,
    created: created,
    changed: semanticNodes(result.changedNodeIds),
    effects: {
      dirty3D: true,
      refreshTree: true,
      refreshInspector: true,
      events: [{ type: "planner-wall-created", entityId: result.wall.id }],
    },
  };
}

export const wallDrawCommand = Object.freeze({
  id: "wall.draw",
  failureCodes: WALL_DRAW_CODES,
  prepare: prepareWallDraw,
  preview: previewWallDraw,
  apply: applyWallDraw,
});

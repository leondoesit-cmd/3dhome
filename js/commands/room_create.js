// Rectangular room authoring command. A room is derived from its closed wall
// loop, so this command materializes four wall plans inside the executor's one
// transaction rather than inventing a second stored room entity. A side that
// already has a wall on it (the neighbour's) is shared: only the missing part
// is drawn, since two walls on one line break the room graph and the areas.
import { WALL_HEIGHT_FIELDS } from "../wall_curves.js";
import { fmtLen, parseLen } from "../display_units.js";
import { applyWallDraw, prepareWallDraw } from "./wall_draw.js";
import { captureClear, captureLock } from "../constraint_engine.js";
import { withWallDocument } from "../wall_context.js";
import { deliberateHold } from "../wall_validation.js";
import { guardWallEdit, preserveWallLandings } from "../wall_protection.js";
import { wallLocationOffset } from "../wall_types.js";
import { sceneCycles } from "../geometry/room_cycles.js";
import { innerOutline, polygonArea } from "../quant/facts.js";
import { roomClearArea } from "../room_area.js";
import { pointInPolygon, resolveNode, splitWallAtNode } from "../room_graph.js";
import { hasFourRoomCorners } from "../room_cons.js";
import { measureRoom, roomMeasurements } from "../room_summary.js";
import {
  alignSides, builtCentreSize, cornersOf, missingSideParts, overlapsBody, standingBodies,
  wallsOnSide,
} from "./room_body.js";
export { missingSideParts };

export const ROOM_CREATE_CODES = Object.freeze([
  "HOST_WALL_LOCKED",
  "ROOM_LOCKED",
  "ROOM_RECT_HELD",
  "INVALID_ROOM_BOUNDS",
  "ROOM_TOO_SMALL",
  "ROOM_WALL_FAILED",
  "ROOM_EXISTS",
  "ROOM_SIZE_CHANGED",
  "ROOM_WALL_OVERLAP",
  "ROOM_WALL_CROSSED",
  "ROOM_GAP_TOO_SMALL",
  "ROOM_FACE_MISMATCH",
  "OPENING_BLOCKED",
  "SPLIT_RELATION",
]);

function finitePoint(value) {
  return value && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.z))
    ? { x: Math.round(value.x * 1000) / 1000, z: Math.round(value.z * 1000) / 1000 } // 0.01 mm: no pointer noise
    : null;
}

function fail(reason) {
  return { ok: false, reason: reason };
}

// Strip snap metadata, which may include live objects. The preview, HUD and
// executor must prepare the same serializable request.
export function roomRequest(from,to,defaults,inside,accepted) {
  return {
    ...defaults,
    ...(defaults?.typeId && {type:defaults.typeId}),
    from:{x:from.x,z:from.z,...(from.host!=null && {host:from.host})},
    to:{x:to.x,z:to.z},
    ...(inside && {inside,accepted:accepted ?? null}),
  };
}

export function prepareRoomCreate(params, env) {
  params = params || {};
  var a = finitePoint(params.from), b = finitePoint(params.to);
  if (!a || !b) return fail("INVALID_ROOM_BOUNDS");
  var x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  var z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  if (params.inside && ![params.inside.width,params.inside.depth].every(Number.isFinite))
    return fail("INVALID_ROOM_BOUNDS");
  if (x1===x0 || z1===z0 || params.inside && Math.min(params.inside.width,params.inside.depth)<20)
    return fail("ROOM_TOO_SMALL");
  var points = cornersOf({ x0: x0, z0: z0, x1: x1, z1: z1 });
  var shared = {};
  ["type", "kind", "loc", "dimSide", ...WALL_HEIGHT_FIELDS, "thickness", "datum", "layersReversed", "phase", "wallClass", "ulayer"].forEach(function (key) {
    if (params[key] != null) shared[key] = params[key];
  });
  var walls = [];
  for (var i = 0; i < 4; i++) {
    var prepared = prepareWallDraw(Object.assign({}, shared, {
      from: points[i], to: points[(i + 1) % 4], expectedVersion: params.expectedVersion,
    }), {...env,exactCorners:true});
    if (!prepared.ok) return fail(prepared.reason || "ROOM_WALL_FAILED");
    walls.push(prepared.plan.params);
  }
  const plan = {
    command: "room.create",
    expectedVersion: params.expectedVersion != null
      ? params.expectedVersion
      : env && env.version && typeof env.version.current === "function"
        ? env.version.current() : null,
    params: {
      bounds: { x0, z0, x1, z1 }, walls, start:{...a, ...(params.from.host != null && {host:params.from.host})},
      ...(params.inside && {inside:params.inside, accepted:params.accepted ?? null}),
      name: params.name == null ? "" : String(params.name).slice(0, 120),
      isCorridor: !!params.isCorridor,
    },
  };
  const trialEnv = env?.state ? env : {state:{walls:[],nodes:[],items:[],openings:[],idc:1}};
  const trial = runRoomEdit(plan,trialEnv,true);
  if (!trial?.ok) return trial || fail("INVALID_ROOM_BOUNDS");
  plan.params.previewBounds = trial.bounds;
  return {ok:true,plan};
}

export function previewRoomCreate(plan) {
  var bounds = plan?.params?.previewBounds || plan?.params?.bounds;
  if (!bounds) return null;
  return {
    kind: "room",
    outline: [
      { x: bounds.x0, z: bounds.z0 }, { x: bounds.x1, z: bounds.z0 },
      { x: bounds.x1, z: bounds.z1 }, { x: bounds.x0, z: bounds.z1 },
    ],
    style: "ghost-valid",
    ...(bounds.shared != null && {parts:bounds.parts,width:bounds.width,depth:bounds.depth}),
  };
}

// Every preview runs the command, including landing, locks and relation checks.
// The live pointer supplies a single checked result to all its renderers.
export function roomDraftBounds(state, from, to, defaults, inside = to?.roomInside, env) {
  if (!from || !to) return null;
  if (to.roomPending) return {pending:true};
  if (to.roomPreview) return to.roomPreview;
  // Lightweight views may omit the document ID allocator.
  env ??= {state:state?.idc != null ? state : {
    nodes:[],walls:[],openings:[],items:[],...state,
    idc:1+Math.max(0,...(state?.walls || []).map(w=>Number(w.id)||0)),
  }};
  const result = prepareRoomCreate(roomRequest(from,to,defaults,inside),env);
  return result.ok ? result.plan.params.previewBounds : result.bounds ?? result;
}

export function applyRoomCreate(plan, env) {
  if (!env?.state) return fail("INVALID_ROOM_BOUNDS");
  return runRoomEdit(plan,env,false);
}

function runRoomEdit(plan,env,preview) {
  const result = tryRoomEdit(plan,env,preview);
  if (!result?.candidate) return result;

  // The message quotes inside dimensions. Rebuild the typed draft from
  // the same start and direction, then preview the entire edit once.
  // A second gap is a refusal, never another untested suggestion.
  const {bounds,walls} = plan.params;
  const start = plan.params.start || walls[0].from;
  // Retry what the rooms fields will parse from the displayed dimensions,
  // including the rounded inches in a feet-and-inches readout.
  const typed = cm => parseLen(fmtLen(cm,{domain:"rooms",suffix:false}),"rooms");
  const inside = {width:typed(result.candidate.width),depth:typed(result.candidate.depth)};
  if (!(inside.width>=20 && inside.depth>=20)) return fail(result.reason);
  const offset = walls[0].thickness + 2*wallLocationOffset(walls[0],env.state);
  const x = start.x + (start.x===bounds.x0 ? 1 : -1)*(inside.width+offset);
  const z = start.z + (start.z===bounds.z0 ? 1 : -1)*(inside.depth+offset);
  const end = finitePoint({x,z});
  if (!end) return fail(result.reason);
  const retry = {x0:Math.min(start.x,end.x),x1:Math.max(start.x,end.x),
    z0:Math.min(start.z,end.z),z1:Math.max(start.z,end.z)};
  const points = cornersOf(retry);
  const params = {...plan.params,bounds:retry,inside,accepted:null,
    walls:walls.map((side,i)=>({...side,from:points[i],to:points[(i+1)%4]}))};
  const check = tryRoomEdit({...plan,params},env,true);
  // An inside span cannot be re-entered as a centre-to-centre distance.
  if (check?.ok) return plan.params.inside?.basis==="center"
    ? fail(result.reason) : {...fail(result.reason),available:inside};
  if (check?.candidate || check?.adjustment || !check) return fail(result.reason);
  return check;
}

function tryRoomEdit(plan,env,preview) {
  const state = env.state;
  return guardWallEdit(state,()=>{
    const build = ()=>materializeRoom(plan,env);
    if (!state.openings?.length) return build();
    const result = preserveWallLandings(state,build);
    return result?.reason==="LANDING_CHANGED" ? fail("OPENING_BLOCKED") : result;
  },"HOST_WALL_LOCKED",{force:true,preview});
}

// An exact split retains every original segment ID and adds the tails.
// Follow that boundary inside the same edit, before history observes it.
// The new loop cannot adopt a neighbour's name or room constraints.
function retainNeighbours(state, neighbours, rooms, newKey, divided) {
  const remaining = new Set(rooms.filter(r=>r.key!==newKey));
  for (const {room,measurement} of neighbours) {
    if (room.key===divided) continue;
    const same = rooms.find(r=>r.key===room.key);
    if (same) { remaining.delete(same); continue; }
    const ids = room.key.split(",");
    const candidates = [...remaining].filter(r=>{
      const boundary = new Set(r.key.split(","));
      return ids.every(id=>boundary.has(id));
    });
    // Replacing a demolition wall may intentionally remove the old cycle.
    if (candidates.length!==1) {
      if (measurement?.interior) return "ROOM_FACE_MISMATCH";
      continue;
    }
    const next = candidates[0];
    if (measurement?.interior) {
      const after = roomMeasurements(state,next)?.interior;
      if (!after || Math.abs(measurement.interior.width-after.width)>0.01 ||
          Math.abs(measurement.interior.depth-after.depth)>0.01) return "ROOM_FACE_MISMATCH";
    }
    remaining.delete(next);
    follow(room,next);
  }
  if (divided) {
    const old = neighbours.find(n=>n.room.key===divided).room;
    const label = {x:old.cx,z:old.cz};
    // The other neighbours and the requested rectangle have been accounted
    // for. Rank only the leftover pieces, before orphan reconciliation runs.
    if (!remaining.size) return "ROOM_FACE_MISMATCH";
    const area = room=>roomClearArea(state,room).area ??
      Math.abs(polygonArea(innerOutline(state,room).points))/10000;
    let keeper;
    for (const room of remaining) {
      if (!keeper) { keeper = room; continue; }
      const delta = area(room)-area(keeper);
      if (delta>1e-6 || Math.abs(delta)<=1e-6 && pointInPolygon(label,room.pts)) keeper = room;
    }
    const held = state.roomCons?.some(c=>c.room===divided && !c.off && c.type==="roomRect");
    if (held && (!hasFourRoomCorners(keeper) || !roomMeasurements(state,keeper)?.interior))
      return "ROOM_RECT_HELD";
    follow(old,keeper);
  }
  return null;

  function follow(room,next) {
    if (room.key===next.key) return;
    const meta = state.roomMeta;
    if (meta?.[room.key] && !meta[next.key]) {
      meta[next.key] = meta[room.key];
      delete meta[room.key];
    }
    // History identifies a room with no metadata by its boundary key.
    // Carry that identity through the first split, just as we carry an
    // existing hid. This also works before a batch's first tree refresh.
    if (meta) (meta[next.key] ??= {}).hid ||= room.key;
    for (const rule of state.roomCons || []) if (rule.room===room.key) rule.room = next.key;
  }
}

function materializeRoom(plan, env) {
  var params = plan && plan.params;
  if (!params || !Array.isArray(params.walls) || params.walls.length !== 4)
    return fail("INVALID_ROOM_BOUNDS");
  var state = env && env.state;
  var sides = params.walls;
  if (!params.bounds) return fail("INVALID_ROOM_BOUNDS");
  const start = params.start || sides[0].from;
  const bodies = standingBodies(state);
  const neighbours = sceneCycles(state)
    .map(room=>({room,measurement:roomMeasurements(state,room)}));
  const bounds = alignSides(state,bodies,params.bounds,sides,start,params.inside,neighbours);
  if (bounds.reason) return {ok:false,...bounds};
  const points = cornersOf(bounds);
  sides = sides.map((side,k)=>({...side,from:points[k],to:points[(k+1)%4]}));
  // the corners are final: a wall end must not be pulled over to something near
  env = Object.assign({}, env, { exactCorners: true });
  const oldEnds = new Map(state.walls.map(w=>[w.id,w.b]));
  // Split from the far end first so both stations on one host stay valid.
  for (const {id,end,station} of bounds.joins.sort((a,b)=>b.station-a.station)) {
    const host = bodies.get(id).wall;
    const result = env.services?.splitRoomHost
      ? env.services.splitRoomHost(host,station,end)
      : splitWallAtNode(state,host,end);
    if (result?.relation) return result;
    if (result==null || result.ok===false) return fail("HOST_WALL_LOCKED");
  }
  // Without the planner adapter the fallback only reuses exact nodes.
  // Resolve its corners on the graph in the same order as the four sides.
  if (!env.services?.materializeWall && state?.nodes && state?.walls) {
    for (const {from} of sides) {
      if (state.nodes.some(n=>n.x===from.x && n.z===from.z)) continue;
      const {index,created} = resolveNode(state,from,{tol:0.5});
      const node = state.nodes[index];
      if (Math.hypot(node.x-from.x,node.z-from.z)>1e-6) return fail("ROOM_FACE_MISMATCH");
      if (created) Object.assign(node,from); // eliminate projection roundoff before exact reuse
    }
  }
  var created = [], changed = [], wallIds = [];
  for (var i = 0; i < sides.length; i++) {
    var side = sides[i], parts = bounds.parts[i];
    for (var j = 0; j < parts.length; j++) {
      var result = applyWallDraw({ command: "wall.draw", params: Object.assign({}, side, parts[j]) }, env);
      if (!result.ok) return fail(result.reason || "ROOM_WALL_FAILED");
      created.push(...(result.created || []));
      changed.push(...(result.changed || []));
      (result.created || []).forEach(function (entry) {
        if (entry.kind === "wall") wallIds.push(entry.id);
      });
    }
  }
  const finished = standingBodies(state,bodies);
  const allBodies = [...finished.values()];
  for (const id of wallIds) {
    const wall = finished.get(id);
    if (wall && allBodies.some(other=>other!==wall && overlapsBody(wall,other)))
      return fail("ROOM_WALL_OVERLAP");
  }
  // The room is the whole loop, the neighbours' walls included.
  var loop = new Set(wallIds);
  sides.forEach(function (side) {
    wallsOnSide(finished, side.from, side.to).forEach(function (run) { loop.add(run.id); });
  });
  // The final junctions can shorten a split piece's clear face.
  withWallDocument({...state,openings:state.openings || []},()=>{
    for (const wall of state.walls) {
      if (!deliberateHold(wall) || oldEnds.get(wall.id) === wall.b) continue;
      captureLock(wall);
      captureClear(wall);
    }
  });
  var roomKey = Array.from(loop).sort(function (a, b) { return Number(a) - Number(b); }).join(",");
  {
    const rooms = sceneCycles(state);
    const failure = retainNeighbours(state,neighbours,rooms,roomKey,bounds.divided);
    if (failure) return fail(failure);
    const room = rooms.find(r => r.key === roomKey);
    const measured = room && measureRoom(state,room,undefined,{enclosure:true});
    const size = measured?.interior;
    const matches = (target,actual) => target && actual && Math.abs(target.width-actual.width)<=0.01 &&
      Math.abs(target.depth-actual.depth)<=0.01;
    const outside = {width:bounds.outsideWidth,depth:bounds.outsideDepth};
    if (!matches(bounds,size) || !matches(outside,measured.outside)) return fail("ROOM_FACE_MISMATCH");
    const entered = params.inside?.basis==="center" ? builtCentreSize(finished,sides,start) : size;
    if (!entered) return fail("ROOM_FACE_MISMATCH");
    const wall = bounds?.adjustedBy ?? [...loop].find(id => !wallIds.includes(id));
    if (params.inside && !matches(params.inside,entered) && !(matches(params.accepted,size) && params.accepted.wall === wall))
      return {...fail("ROOM_SIZE_CHANGED"), bounds, adjustment:{wall,...size}};
  }
  if (roomKey && env && env.state && env.state.roomMeta) {
    env.state.roomMeta[roomKey] = {
      name: params.name || "",
      isCorridor: !!params.isCorridor,
    };
  }
  return {
    ok: true,
    bounds,
    created: created,
    changed: changed,
    effects: {
      dirty3D: true,
      refreshTree: true,
      refreshInspector: true,
      events: [{ type: "planner-room-created", wallIds: wallIds, roomKey: roomKey }],
    },
  };
}

export const roomCreateCommand = Object.freeze({
  id: "room.create",
  failureCodes: ROOM_CREATE_CODES,
  prepare: prepareRoomCreate,
  preview: previewRoomCreate,
  apply: applyRoomCreate,
});

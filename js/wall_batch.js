import { boundaryWallIds, boundaryDirection } from "./geometry/room_boundary.js";
import { sceneLists } from "./floor_scene.js";
// Wall classification and batch edits. All planning runs on detached geometry.
import { S, beforeWallEdit, planPlace } from "./state.js";
import { deliberateHold, wallPermission as permission, wallLockReason, openingLocked, openingIssues } from "./wall_validation.js";
import { withWallDocument } from "./wall_context.js";
import { pinnedNodes, conSatisfied, rememberWallSolve } from "./wall_constraints.js";
import { roomConSatisfied } from "./room_cons.js";
import { heldItemPosition } from "./item_align.js";
import { captureClear, captureLock } from "./constraint_engine.js";
import { roomCyclesOf, wallAxisNodes, wallClearLength } from "./geometry.js";
import { roomAreaPass } from "./room_area.js";
import { measureRoom, roomInteriorCorners } from "./room_summary.js";
import { roomPreset } from "./room_presets.js";
import { wallCurveGeom, projectToWall, captureWallArcs, carryWallArc } from "./wall_curves.js";
import { ensureWallTypes, setWallType } from "./wall_types.js";
import { finishedWallFaces } from "./wall_gap.js";
import { isSafeRoom } from "./room_types.js";
import { resizeWallLayers, wallThicknessLimits, wallDefault } from "./wall_limits.js";

const classes = ["exterior", "interior", "mamad"];
const epsilon = 1e-6;

import { sceneCycles } from "./geometry/room_cycles.js";

function spacesOf(scene, rooms = sceneCycles(scene)) {
  return rooms.filter(room => room.closed !== false && room.area !== 0).map(room => {
    const meta = scene.roomMeta?.[room.key] || {};
    const { key, cx, cz } = room;
    const types = [meta.preset, meta.roomType, room.preset, room.roomType];
    const labels = [...types, meta.name, room.name];
    const mamad = isSafeRoom({
      roomType: meta.roomType || room.roomType, preset: meta.preset || room.preset,
      name: meta.name || room.name, spaceClass: meta.spaceClass });
    // a room typed "safe room" may still carry the preset it was stamped with
    const outside = !mamad && (meta.spaceClass === "outside" || types.some(value => roomPreset(value)?.kind === "outdoor"));
    const declined = !!(meta.noRoom || room.noRoom);
    return { room, space: { key, cx, cz }, outside, mamad, declined, unnamed: !labels.some(Boolean), locked: meta.locked };
  });
}

function floorScenes(state) {
  const active = state.workspace?.activeFloor;
  const scenes = [{ ...state, floorId: active ?? state.floorId }];
  for (const floor of state.workspace?.floors || []) {
    if (!floor.scene || floor.id === active) continue;
    const data = sceneLists(floor.scene);
    scenes.push({ ...data, floorId: floor.id, roomMeta: data.rooms });
  }
  return scenes;
}

// A room trace can use only a stretch of a longer, unsplit wall. Match an
// actual boundary segment, never a point contact at a corner or T-junction.
function traceSide(room, wall, scene) {
  if (!room.pts?.length || !scene.nodes) return 0;
  const nodes = wallAxisNodes(wall, scene.nodes, scene);
  const geom = wallCurveGeom(wall, nodes);
  if (!geom) return 0;
  function station(p) {
    const dx = p.x - geom.a.x, dz = p.z - geom.a.z;
    if (geom.kind === "line") {
      if (Math.abs(dx * geom.uz - dz * geom.ux) >= 0.01) return null;
      return dx * geom.ux + dz * geom.uz;
    }
    const hit = projectToWall(wall, p.x, p.z, nodes);
    return hit?.distance < 0.01 ? hit.s : null;
  }
  let winding = 0, side = 0;
  for (let i = 0; i < room.pts.length; i++) {
    const a = room.pts[i], b = room.pts[(i + 1) % room.pts.length];
    winding += a.x * b.z - a.z * b.x;
    const p = station(a), q = station(b);
    if (p != null && q != null && Math.min(geom.length, Math.max(p, q)) - Math.max(0, Math.min(p, q)) > 0.01)
      side = Math.sign(q - p);
  }
  return side * Math.sign(winding);
}

function boundarySide(room, wall, scene) {
  const ids = boundaryWallIds(room);
  if (!ids.includes(String(wall.id))) return traceSide(room, wall, scene);
  // A spur inside a room is walked in both directions by the cycle finder.
  if (ids.indexOf(String(wall.id)) !== ids.lastIndexOf(String(wall.id))) return 0;
  return boundaryDirection(room, wall) || traceSide(room, wall, scene) || null;
}

function borders(scene, wall, spaces) {
  const sides = new Set();
  const adjacent = [];
  let count = 0, unresolved = false;
  for (const entry of spaces) {
    const { room } = entry;
    const floorId = wall.floorId ?? scene.floorId;
    if (floorId != null && room.floorId != null && room.floorId !== floorId) continue;
    const side = boundarySide(room, wall, scene);
    if (side === 0) continue;
    adjacent.push(entry);
    if (entry.outside) continue;
    count++;
    if (side) sides.add(side);
    else unresolved = true;
  }
  const shared = sides.size === 2 || (count >= 2 && unresolved);
  const mamad = adjacent.some(entry => entry.mamad);
  const kind = mamad ? "mamad" : shared ? "interior" : adjacent.length ? "exterior" : "unknown";
  const uncertain = !mamad && adjacent.some(entry => entry.declined && !entry.outside);
  return { sides, adjacent, kind, basis: uncertain ? "unnamedSpace" : "rooms" };
}

function visitWalls(state, rooms, visit) {
  const seen = new Set();
  const scenes = floorScenes(state);
  for (const scene of scenes) {
    const list = rooms?.filter(room =>
      room.floorId == null ? scene === scenes[0] : scene.floorId == null || room.floorId === scene.floorId);
    const spaces = spacesOf(scene, list);
    for (const wall of scene.walls || []) {
      if (seen.has(wall.id)) continue;
      seen.add(wall.id);
      visit(wall, borders(scene, wall, spaces), scene);
    }
  }
}

export function classifyWalls(state, rooms, { details = false } = {}) {
  const result = new Map();
  visitWalls(state, rooms, (wall, { kind, basis, adjacent }) => {
    result.set(wall.id, details ? { kind, basis, spaces: adjacent.map(entry => entry.space) } : kind);
  });
  return result;
}

function mamadHints(boundaries) {
  const hints = [];
  for (const [entry, edges] of boundaries) {
    if (entry.locked || !entry.unnamed || entry.outside || entry.mamad) continue;
    if (!edges.every(({ wall, exterior }) => wall.thickness >= 20 || exterior)) continue;
    const minimum = Math.min(...edges.map(({ wall }) => wall.thickness));
    const neighbours = new Set(edges.flatMap(edge => edge.adjacent));
    neighbours.delete(entry);
    if (!neighbours.size || ![...neighbours].every(other =>
      boundaries.get(other).some(({ wall }) => wall.thickness < minimum))) continue;
    hints.push({ kind: "maybeMamad", space: entry.space, wallIds: edges.map(edge => edge.wall.id),
      why: "All boundary walls are at least 20 cm thick or exterior types, with thinner walls in neighbouring spaces." });
  }
  return hints;
}

const batchInputs = new WeakMap();
function batchKey(state) {
  const ws = state.workspace;
  return JSON.stringify([planPlace(state), ws?.userLayers, state.floorId,
    state.walls, state.nodes, state.wallTypes, state.roomMeta, state.wallCons, state.roomCons,
    state.openings, state.items, state.layers, state.interiorDims, permission(state)]);
}

export function wallBatchCurrent(state, grouped) {
  const input = batchInputs.get(grouped);
  return !!input && input.state === state && input.document === state.spatial && input.key === batchKey(state);
}

function activeWalls(state) {
  const floor = state.workspace?.activeFloor ?? state.floorId;
  return state.walls.filter(w => floor == null || w.floorId == null || w.floorId === floor);
}

export function groupWalls(state) {
  const groups = { exterior: [], interior: [], mamad: [], unknown: [] };
  const boundaries = new Map();
  const active = { ...state, workspace: { ...state.workspace, floors: [] }, walls: activeWalls(state) };
  visitWalls(active, null, (wall, { kind, adjacent }, scene) => {
    const typeId = wall.wallTypeId || "generic";
    let group = groups[kind].find(g => g.typeId === typeId && g.thickness === wall.thickness);
    if (!group) {
      group = { typeId, thickness: wall.thickness, count: 0, ids: [] };
      groups[kind].push(group);
    }
    group.ids.push(wall.id);
    group.count++;
    const exterior = typeId === "exterior" || Object.values(scene.wallTypes || state.wallTypes || {}).some(
      type => type.id === typeId && type.category === "exterior");
    for (const entry of adjacent) {
      if (!boundaries.has(entry)) boundaries.set(entry, []);
      boundaries.get(entry).push({ wall, exterior, adjacent });
    }
  });
  const result = { groups, hints: mamadHints(boundaries) };
  batchInputs.set(result, { state, document:state.spatial, key: batchKey(state) });
  return result;
}

export function setWallDefault(state, kind, spec, { history } = {}) {
  if (permission(state) || !classes.includes(kind)) return false;
  const defaults = { ...state.wallDefaults };
  if (spec == null) delete defaults[kind];
  else {
    defaults[kind] = { typeId: spec.typeId, thickness: spec.thickness };
    if (!wallDefault({ wallTypes: state.wallTypes, wallDefaults: defaults }, kind)) return false;
  }
  if (JSON.stringify(defaults) === JSON.stringify(state.wallDefaults || {})) return false;
  beforeWallEdit(state, history);
  state.wallDefaults = defaults;
  return true;
}

export function setSpaceClass(state, key, kind, { history } = {}) {
  if (permission(state) || ![null, "mamad", "outside"].includes(kind)) return false;
  const meta = state.roomMeta?.[key];
  if (meta?.locked || (meta?.spaceClass ?? null) === kind) return false;
  const entry = spacesOf(state).find(item => item.space.key === key);
  if (!entry?.unnamed) return false;
  beforeWallEdit(state, history);
  const { cx, cz } = entry.space;
  const next = { ...meta, cx, cz };
  if (kind === null) delete next.spaceClass;
  else next.spaceClass = kind;
  (state.roomMeta ||= {})[key] = next;
  return true;
}

function sideFor(anchor, wall, scene, rooms) {
  if (anchor === "center" || anchor === "centre" || anchor === 0) return 0;
  if (anchor === "a" || anchor === "left" || anchor === 1) return 1;
  if (anchor === "b" || anchor === "right" || anchor === -1) return -1;
  if (anchor === "face" || anchor === "auto" || anchor == null) return wall.dimSide || 0;
  if (anchor === "interior" || anchor === "exterior") {
    const { sides } = borders(scene, wall, rooms);
    if (sides.size !== 1) return null;
    return [...sides][0] * (anchor === "interior" ? 1 : -1);
  }
  return null;
}

function block(row, reason) {
  row.blocked = true;
  row.reason = reason;
  row.moves = [];
  return row;
}

function prepare(scene, id, wall, options, spaces) {
  const row = { id, from: null, to: null, blocked: false, reason: null, limits: null, moves: [] };
  if (!wall) return block(row, "missingWall");
  const from = row.from = { typeId: wall.wallTypeId || "generic", thickness: wall.thickness };
  const typeId = options.typeId ?? from.typeId;
  const changeType = options.typeId != null;
  const type = scene.wallTypes.find(t => t.id === typeId);
  const thickness = options.thickness ?? (changeType ? type?.thickness : from.thickness);
  row.to = { typeId, thickness };
  row.limits = wallThicknessLimits(wall, scene, changeType ? typeId : undefined);
  const denied = wallLockReason(scene, wall);
  if (denied) return block(row, denied);
  if (!type || !row.limits) return block(row, "unknownType");
  if (!Number.isFinite(thickness) || thickness < row.limits.min || thickness > row.limits.max)
    return block(row, "thickness");
  if (typeId === from.typeId && thickness === from.thickness) return row;
  const geom = wallCurveGeom(wall, scene.nodes);
  if (!geom) return block(row, "geometry");
  const side = sideFor(options.anchor, wall, scene, spaces);
  if (side == null) return block(row, "anchor");
  const next = structuredClone(wall);
  if (changeType) setWallType(next, typeId, scene);
  if (thickness !== next.thickness) resizeWallLayers(next, scene, thickness);
  next.thickness = thickness;
  const face = w => {
    const {offset, thickness} = finishedWallFaces(scene, w, geom);
    return offset + side * thickness / 2;
  };
  const shift = face(wall) - face(next);
  if (geom.kind !== "line" && Math.abs(shift) > epsilon) return block(row, "curvedAnchor");
  return { row, wall, next, shift, normal: { x: -geom.uz, z: geom.ux } };
}

// Intersect the displaced lines at each shared node. A parallel run must
// agree on its offset. For a single line use the shortest displacement.
function displacement(lines) {
  const { normal: a, shift: d } = lines[0];
  let x = a.x * d, z = a.z * d;
  for (const { normal: b, shift: e } of lines.slice(1)) {
    const det = a.x * b.z - a.z * b.x;
    if (Math.abs(det) < epsilon) continue;
    x = (d * b.z - e * a.z) / det;
    z = (e * a.x - d * b.x) / det;
    break;
  }
  if (lines.some(({ normal, shift }) => Math.abs(normal.x * x + normal.z * z - shift) > epsilon))
    return null;
  return { x, z };
}

function moveNodes(scene, edits) {
  const pins = withWallDocument(scene, pinnedNodes);
  const joints = new Map();
  for (const edit of edits) {
    for (const node of [edit.wall.a, edit.wall.b]) {
      if (!joints.has(node)) joints.set(node, []);
      joints.get(node).push(edit);
    }
  }
  const nodes = scene.nodes.slice();
  for (const [node, lines] of joints) {
    const delta = displacement(lines);
    if (!delta) {
      for (const { row } of lines) block(row, "incompatibleAnchors");
      continue;
    }
    if (Math.hypot(delta.x, delta.z) < epsilon) continue;
    const from = scene.nodes[node];
    if (pins[node]) {
      for (const { row } of lines) block(row, "nodeLocked");
      continue;
    }
    const to = { x: from.x + delta.x, z: from.z + delta.z };
    nodes[node] = { ...from, ...to };
    for (const { row } of lines) row.moves.push({ node, from: { x: from.x, z: from.z }, to });
  }
  return nodes;
}

function checkHosts(scene, nodes, edits, changed, arcs) {
  for (const wall of scene.walls) {
    const affected = edits.filter(edit => edit.wall === wall || edit.row.moves.some(
      move => move.node === wall.a || move.node === wall.b));
    if (!affected.length) continue;
    const next = changed.get(wall.id) || (arcs.has(wall.id) ? structuredClone(wall) : wall);
    const kept = carryWallArc(next,nodes,arcs.get(wall.id));
    const geom = wallCurveGeom(next, nodes);
    let reason = null;
    if (!kept) reason = "squareBlocked";
    else if (wallLockReason(scene, wall)) reason = "wallLocked";
    else if (!geom || geom.length < epsilon) reason = "geometry";
    else {
      const openings = (scene.openings || []).filter(o => o.wall === wall.id);
      if (openings.some(o => openingLocked(scene, o)) ||
          openingIssues(openings, () => geom.length, {before:openings, tolerance:epsilon}).next().value)
        reason = "opening";
    }
    if (reason) for (const { row } of affected) block(row, reason);
    else if (arcs.has(wall.id)) changed.set(wall.id,next);
  }
}

function checkLengths(scene, nodes, edits, changed, releases) {
  const walls = scene.walls.map(w => changed.get(w.id) || w);
  const before = withWallDocument(scene, () => scene.walls.map(w=>wallClearLength(w)));
  const next = {...scene, nodes, walls};
  withWallDocument(next, () => {
    for (const [i,wall] of walls.entries()) {
      const clear = wallClearLength(wall);
      if (Math.abs(clear - before[i]) <= epsilon) continue;
      const held = deliberateHold(scene.walls[i]);
      const affected = edits.filter(({wall:w}) => [w.a,w.b].some(n=>n===wall.a || n===wall.b));
      if (held && !releases?.includes(wall.id)) {
        for (const {row} of affected) {
          (row.holds ??= []).push({id:wall.id,from:before[i],to:clear});
          block(row,"wallLocked");
        }
        continue;
      }
      if (!held && wall.lock == null) {
        for (const {row} of affected) (row.follows ??= []).push(wall.id);
      }
      if (!held && wall.lock != null && wall.lockL == null && wall.lockClearL == null && wall.clearL == null) continue;
      const copy = structuredClone(wall);
      if (held) {
        copy.lock = false;
        delete copy.dimUser;
      }
      if (held || copy.lock == null || copy.lockL != null || copy.lockClearL != null) captureLock(copy);
      if (held || copy.lock == null || copy.clearL != null) captureClear(copy);
      changed.set(copy.id,copy);
    }
  });
}

function checkLockedRooms(scene, spaces, nodes, edits, changed) {
  const locked = spaces.filter(entry=>entry.locked);
  if (!locked.length) return;
  const next = {...scene,nodes,walls:scene.walls.map(w=>changed.get(w.id) || w)};
  const proposedRooms = new Map(roomCyclesOf(next.walls,nodes,next).map(room=>[room.key,room]));
  for (const {room} of locked) {
    const proposed = proposedRooms.get(room.key);
    const ids = new Set(room.key.split(","));
    const boundary = scene.walls.filter(w=>ids.has(String(w.id)));
    const moved = new Set(boundary.flatMap(w=>[w.a,w.b]).filter(i=>nodes[i]!==scene.nodes[i]));
    const before = roomInteriorCorners(measureRoom(scene,room));
    const after = proposed && roomInteriorCorners(measureRoom(next,proposed));
    const oldPoints = before || room.pts, newPoints = after || proposed?.pts;
    const sameShape = !!before === !!after && oldPoints.length===newPoints?.length &&
      oldPoints.every((p,i)=>Math.hypot(p.x-newPoints[i].x,p.z-newPoints[i].z)<=epsilon);
    if (!moved.size && sameShape) continue;
    for (const {wall,row} of edits) {
      if (!ids.has(String(wall.id)) && !moved.has(wall.a) && !moved.has(wall.b)) continue;
      row.roomName = scene.roomMeta[room.key].name || room.name || room.key;
      block(row,"roomLocked");
    }
  }
}

function checkConstraints(scene, nodes, edits, changed) {
  if (!edits.length || !(scene.wallCons?.length || scene.roomCons?.length || scene.items?.some(it => it.hold))) return;
  const next = { ...scene, nodes, walls: scene.walls.map(w => changed.get(w.id) || w) };
  const broken = withWallDocument(scene, () => {
    const dimensions = (scene.wallCons || []).filter(conSatisfied);
    const rooms = (scene.roomCons || []).filter(roomConSatisfied);
    return withWallDocument(next, () => dimensions.some(c => !conSatisfied(c)) ||
      rooms.some(c => !roomConSatisfied(c)));
  });
  const affected = new Set(scene.walls.filter(w => changed.has(w.id) ||
    nodes[w.a] !== scene.nodes[w.a] || nodes[w.b] !== scene.nodes[w.b]).map(w => w.id));
  const held = withWallDocument(next, () => (scene.items || []).some(it => {
    if (!affected.has(it.hold?.wall)) return false;
    const target = heldItemPosition(it);
    return !target || Math.hypot(target.x - it.x, target.z - it.z) > epsilon;
  }));
  if (broken || held) for (const { row } of edits) block(row, "wallLocked");
}

function plan(state, ids, options) {
  // Keep the authored thickness and type in the preview. Normalizing every
  // wall here could silently substitute generic for a missing assembly.
  const wallTypes = ensureWallTypes({ walls: [], wallTypes: structuredClone(state.wallTypes || []) });
  const scene = { ...state, openings:state.openings || [], walls: structuredClone(activeWalls(state)), wallTypes };
  const spaces = spacesOf(scene);
  const byId = new Map(scene.walls.map(wall => [wall.id, wall]));
  const prepared = [];
  for (const id of new Set(ids)) {
    const wall = byId.get(id);
    const typeId = wall?.wallTypeId || "generic";
    if (wall && options.onlyTypes && !options.onlyTypes.includes(typeId)) continue;
    if (wall && options.skipTypes?.includes(typeId)) continue;
    prepared.push(prepare(scene, id, wall, options, spaces));
  }
  const rows = prepared.map(entry => entry.row || entry);
  let edits = prepared.filter(entry => entry.row);
  const arcs = captureWallArcs(scene.walls,scene.nodes);
  let nodes, changed;
  // Recompute joint intersections after dropping a conflicting edit.
  while (true) {
    for (const { row } of edits) {
      row.moves = [];
      delete row.follows;
    }
    nodes = moveNodes(scene, edits);
    changed = new Map(edits.map(edit => [edit.wall.id, arcs.has(edit.wall.id) ? structuredClone(edit.next) : edit.next]));
    checkHosts(scene, nodes, edits, changed, arcs);
    if (!edits.some(edit => edit.row.blocked)) checkLockedRooms(scene, spaces, nodes, edits, changed);
    if (!edits.some(edit => edit.row.blocked)) checkLengths(scene, nodes, edits, changed, options.releases);
    if (!edits.some(edit => edit.row.blocked)) checkConstraints(scene, nodes, edits, changed);
    if (!edits.some(edit => edit.row.blocked)) break;
    edits = edits.filter(edit => !edit.row.blocked);
  }
  return { rows, edits, nodes, scene, spaces, changed };
}

export function planWallBatch(state, wallIds, options = {}) {
  return plan(state, wallIds, options).rows;
}

function clearSize(scene, room, area) {
  if (!room) return null;
  const { interior } = measureRoom(scene, room);
  return { width: interior?.width ?? null, depth: interior?.depth ?? null,
    area: area(room).area };
}

function changedRooms(scene, spaces, next) {
  const after = new Map(spacesOf(next).filter(entry => !entry.declined).map(({ room }) => [room.key, room]));
  const changes = [];
  const beforeArea = roomAreaPass(scene), afterArea = roomAreaPass(next);
  for (const { room, declined } of spaces) {
    if (declined) continue;
    const before = clearSize(scene, room, beforeArea);
    const size = clearSize(next, after.get(room.key), afterArea);
    if (!size || Object.keys(before).some(key => before[key] !== size[key] &&
      (before[key] == null || size[key] == null || Math.abs(before[key] - size[key]) > epsilon)))
      changes.push({ key: room.key, before, after: size });
  }
  return changes;
}

export function applyWallBatch(state, wallIds, options = {}) {
  const { rows, edits, nodes, scene, spaces, changed } = plan(state, wallIds, options);
  const result = { ok: false, rows, applied: [], rooms: [] };
  if (!edits.length && rows.every(row => !row.blocked)) return { ...result, ok: true, unchanged: true };
  if (!edits.length || (!options.skipBlocked && rows.some(row => row.blocked))) return result;
  const walls = scene.walls.map(w => changed.get(w.id) || w);
  result.rooms = changedRooms(scene, spaces, { ...scene, nodes, walls });
  beforeWallEdit(state, options.history);
  for (const [id,next] of changed) {
    const live = state.walls.find(w => w.id === id);
    if (!next.layers) delete live.layers;
    if (!next.dimUser) delete live.dimUser;
    Object.assign(live, next);
  }
  result.applied = edits.map(edit => edit.wall.id);
  nodes.forEach((node, i) => {
    if (node !== scene.nodes[i]) Object.assign(state.nodes[i], node);
  });
  state.dirty3D = true;
  if (state === S) rememberWallSolve();
  result.ok = true;
  return result;
}

import { roomDisplayName, roomLabel } from "../generator/room_names.js";
import { partCode } from "../part_codes.js";
import { anchorLabel, conLabelText, conUnit } from "../wall_constraints.js";
import { t } from "../i18n.js";
import { withWallDocument } from "../wall_context.js";
import { carryPieces, checkPieces, directions, layout, roomSize, sideOptions, translatedWalls } from "./room_slide.js";
import { compareResizes, matchesUpdates, probeResize, rankedResizes } from "./room_resize_holds.js";
import { isSafeRoom } from "../room_types.js";
import { roomClearFloor } from "../room_area.js";
import { canEditPlan } from "../state.js";
import { deliberateHold } from "../wall_validation.js";
import { captureWallLocks, guardWallEdit, wallLocksIntact } from "../wall_protection.js";
import { footprint } from "../layout_analysis.js";
import { canonicalPlacementItem, physicalCorners, polygonsOverlap, piecesInTheWay } from "../placement_resolver.js";
import { pointFromRoomFrame, pointToRoomFrame, roomInteriorCorners, roomMeasurements } from '../room_summary.js';
import { arcSectorsHitPolygon, wallArcSectors, wallCurveGeom } from '../wall_curves.js';
import { wallLayerBands, wallLocationOffset } from '../wall_types.js';

// Real heights of the pieces. js/furniture_api.js hands this in: importing it here
// would close a loop, since the furniture models are built on js/geometry.js.
let itemVSpan = null;
export function setPieceHeights(measure) { itemVSpan = measure; }

const fail = reason => ({ ok: false, reason });
const near = (a, b) => Math.abs(a - b) < 1e-6;
const blocked = (kind, object) => ({
  ok: false, reason: kind === 'opening' ? 'RESIZE_OPENING' : 'RESIZE_CONTENTS',
  blocker: { kind, id: object.id, name: object.name || object.label || object.product?.name,
    type: object.type, sys: object.sys, k: object.k },
});

function rectangle({ x0, x1, z0, z1 }) {
  return [{ x:x0, z:z0 }, { x:x1, z:z0 }, { x:x1, z:z1 }, { x:x0, z:z1 }];
}

// Work in room coordinates. An attachment keeps its world position along the
// wall and follows its normal displacement, even if one end also moves.
function edgeOf(wall, state, nodes, local, material) {
  const before = wallCurveGeom(wall, state.nodes), after = wallCurveGeom(wall, nodes);
  if (!after || after.length < 1e-6 || before.ux * after.ux + before.uz * after.uz < 0.999999) return null;
  const a = local(before.a), b = local(before.b), start = local(after.a), end = local(after.b);
  const axis = near(a.x, b.x) ? 'z' : 'x', normal = axis === 'x' ? 'z' : 'x';
  const shift = near(start[normal], a[normal]) ? 0 : start[normal] - a[normal];
  const direction = Math.sign(b[axis] - a[axis]);
  const station = s => s - (start[axis] - a[axis]) * direction;
  const span = (p, q) => {
    const low = Math.min(p[axis], q[axis]), high = Math.max(p[axis], q[axis]);
    return { low, high, face: p[normal] };
  };
  const old = span(a, b), next = span(start, end);
  const fits = (lo, hi) => Number.isFinite(lo) && Number.isFinite(hi) &&
    lo >= next.low - 1e-6 && hi <= next.high + 1e-6;
  const body = ({ low, high, face }) => {
    const offsets = material.map(d => d * (axis === 'x' ? direction : -direction));
    return { [axis+'0']:low, [axis+'1']:high, [normal+'0']:face + Math.min(...offsets),
      [normal+'1']:face + Math.max(...offsets) };
  };
  const previous = body(old), current = body(next);
  const swept = { ...current, [normal+'0']:Math.min(previous[normal+'0'], current[normal+'0']),
    [normal+'1']:Math.max(previous[normal+'1'], current[normal+'1']) };
  const coordinate = s => a[axis] + direction * s;
  return { wall, after, axis, normal, shift, station, coordinate, old, next, fits, previous, current, swept };
}

function attachment(edge, point) {
  return { ...point, [edge.normal]:point[edge.normal] + edge.shift };
}

function atWall(edge, p) {
  return near(p[edge.normal], edge.old.face) &&
    p[edge.axis] >= edge.old.low - 1e-6 && p[edge.axis] <= edge.old.high + 1e-6;
}

function contentMoves(state, edges, local, world) {
  const byId = new Map(edges.map(edge => [String(edge.wall.id), edge]));
  const items = [], devices = [], runs = [];
  const shifts = new Map();
  // Include riders of mounted furniture, regardless of their order in the file.
  const pieces = new Map((state.items || []).map(item => [String(item.id), item]));
  function hostOf(item) {
    const seen = new Set();
    while (item && !seen.has(item)) {
      seen.add(item);
      if (item.hold) return byId.get(String(item.hold.wall));
      item = item.on == null ? null : pieces.get(String(item.on));
    }
  }
  function obstructed(before, after, host) {
    for (const edge of edges) {
      if (edge === host) continue;
      const axis = edge.normal, low = axis+'0', high = axis+'1';
      if (host?.shift || edge.shift) {
        // A wall can pass completely over a piece, leaving no final overlap.
        const box = host ? edge.current : edge.swept;
        if (polygonsOverlap(after, rectangle(box), 1e-6) &&
            !polygonsOverlap(before, rectangle(edge.previous), 1e-6)) return true;
      }
      if (!edge.shift || host?.shift) continue;
      for (const { oldClear, clear } of edge.rooms) {
        const inside = before.every(p => p[axis] >= oldClear[low] - 1e-6 && p[axis] <= oldClear[high] + 1e-6);
        if (inside && polygonsOverlap(before, rectangle(oldClear), 1e-6) &&
            after.some(p => p[axis] < clear[low] - 1e-6 || p[axis] > clear[high] + 1e-6)) return true;
      }
    }
    return false;
  }
  for (const item of state.items || []) {
    if (![item.x, item.z, item.w, item.d].every(Number.isFinite)) return blocked('item', item);
    const host = hostOf(item);
    const before = physicalCorners(item, item.x, item.z, item.rot).map(local);
    const after = host ? before.map(p => attachment(host, p)) : before;
    if (host && !host.fits(Math.min(...after.map(p => p[host.axis])), Math.max(...after.map(p => p[host.axis]))))
      return blocked('item', item);
    if (obstructed(before, after, host)) return blocked('item', item);
    if (host?.shift) {
      if (item.locked || item.fixed || item.pinned) return blocked('item', item);
      const pos = world(attachment(host, local(item)));
      items.push({ id:item.id, x:pos.x, z:pos.z });
      shifts.set(String(item.id), host);
    }
  }
  // Compare final poses together, including riders, and preserve existing overlaps.
  const positions = new Map(items.map(move => [move.id, move]));
  const original = { items: (state.items || []).map(item => canonicalPlacementItem(item, { itemVSpan })) };
  const placed = { items: original.items.map(item =>
    positions.has(item.id) ? { ...item, ...positions.get(item.id) } : item) };
  for (const [index, item] of placed.items.entries()) {
    if (!positions.has(item.id) || item.blocksPlacement === false) continue;
    const hits = piecesInTheWay(placed, item);
    if (!hits.length) continue;
    const previous = piecesInTheWay(original, original.items[index]);
    const hit = hits.find(other => !previous.some(old => old.itemId === other.itemId));
    if (hit) return blocked('item', pieces.get(String(hit.itemId)));
  }
  for (const opening of state.slabOpenings || []) {
    const points = footprint(opening).map(local);
    if (obstructed(points, points)) return blocked('slab', opening);
  }
  const endpoints = new Map();
  for (const node of state.mep?.nodes || []) {
    const onWall = (node.layer == null || node.layer === 'wall') && node.wall != null;
    const host = onWall ? byId.get(String(node.wall)) : shifts.get(String(node.itemId));
    if (host && onWall) {
      const s = host.station(node.s);
      const { a, ux, uz, length } = host.after;
      if (!Number.isFinite(s) || s < -1e-6 || s > length + 1e-6) return blocked('mepNode', node);
      const pos = { x:a.x + ux*s, z:a.z + uz*s };
      const station = host.coordinate(node.s);
      if (!host.fits(station, station)) return blocked('mepNode', node);
      if (host.shift || !near(s, node.s)) {
        if (node.locked) return blocked('mepNode', node);
        devices.push({ id:node.id, s, ...pos });
        endpoints.set(String(node.id), local(pos));
      }
    } else if (host) {
      if (node.locked) return blocked('mepNode', node);
      const pos = attachment(host, local(node));
      devices.push({ id:node.id, ...world(pos) });
      endpoints.set(String(node.id), pos);
    } else if (!onWall) {
      const p = local(node);
      if (edges.some(e => e.shift && crossesBounds(p, p, e.swept, 0))) return blocked('mepNode', node);
    }
  }
  for (const run of state.mep?.runs || []) {
    const before = run.pts.map(local);
    const after = before.map((point, i) => {
      const link = i === 0 ? run.a : i === before.length - 1 ? run.b : null;
      if (link != null && endpoints.has(String(link))) return endpoints.get(String(link));
      let pos = point;
      if (run.layer === 'wall') {
        for (const edge of edges) if (atWall(edge, point)) pos = attachment(edge, pos);
      }
      return pos;
    });
    for (let i = 1; i < after.length; i++) {
      const a = after[i-1], b = after[i], p = before[i-1], q = before[i];
      for (const edge of edges) {
        if (run.layer === 'wall' && atWall(edge, p) && atWall(edge, q)) {
          if ([a,b].some(v => v[edge.axis] < edge.next.low - 1e-6 || v[edge.axis] > edge.next.high + 1e-6))
            return blocked('mepRun', run);
          continue;
        }
        const pad = (run.dia || 0) / 2 - 1e-6;
        const moved = a !== p || b !== q;
        if ((edge.shift || moved) && crossesBounds(a, b, moved ? edge.current : edge.swept, pad) &&
            !crossesBounds(p, q, edge.previous, pad)) return blocked('mepRun', run);
      }
    }
    if (after.some((p,i) => !near(p.x, before[i].x) || !near(p.z, before[i].z))) {
      if (run.locked) return blocked('mepRun', run);
      runs.push({ id:run.id, pts:after.map(p => ({ ...world(p) })) });
    }
  }
  return { ok:true, items, devices, runs };
}
function crossesBounds(a,b,bounds,pad){
  let lo=0,hi=1;
  for(const axis of ['x','z']){
    const lower=bounds[axis+'0']-pad,upper=bounds[axis+'1']+pad,d=b[axis]-a[axis];
    if(Math.abs(d)<1e-12){if(a[axis]<=lower||a[axis]>=upper)return false;continue;}
    const t0=(lower-a[axis])/d,t1=(upper-a[axis])/d;
    lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
    if(lo>=hi)return false;
  }
  return lo<hi;
}

function boundsOf(points) {
  return {
    x0: Math.min(...points.map(p => p.x)), x1: Math.max(...points.map(p => p.x)),
    z0: Math.min(...points.map(p => p.z)), z1: Math.max(...points.map(p => p.z)),
  };
}

function wallLine(context, axis, side) {
  const { state, own, local, bounds, delta, rooms } = context;
  const high = side === 'high', face = bounds[axis + (high ? '1' : '0')];
  const onLine = i => near(local(state.nodes[i])[axis], face);
  const nodes = new Set(), walls = new Set();
  const candidates = state.walls.filter(w => onLine(w.a) && onLine(w.b) &&
    wallCurveGeom(w, state.nodes)?.kind === 'line');
  // Start on the room's side and follow only connected, straight continuations.
  for (const wall of candidates) if (own.includes(wall)) {
    nodes.add(wall.a);
    nodes.add(wall.b);
  }
  for (const i of nodes) {
    for (const wall of candidates) if (wall.a === i || wall.b === i) {
      walls.add(wall);
      nodes.add(wall.a);
      nodes.add(wall.b);
    }
  }
  const free = !state.walls.some(w => !own.includes(w) && (nodes.has(w.a) || nodes.has(w.b)));
  const shift = high ? delta[axis] : -delta[axis];
  const changes = [], use = new Map();
  const lineIds = new Set([...walls].map(w => String(w.id)));
  for (const room of rooms) {
    const boundary = room.key.split(',').filter(id => lineIds.has(id));
    if (!boundary.length) continue;
    for (const id of boundary) use.set(id, (use.get(id) || 0) + 1);
    const points = room.pts.map(p => local(p)[axis]);
    const amount = near(Math.min(...points), face) ? -shift : near(Math.max(...points), face) ? shift : 0;
    changes.push({ key: room.key, name: roomDisplayName(state.roomMeta?.[room.key]), delta: amount });
  }
  const outside = [...walls].some(w => (use.get(String(w.id)) || 0) < 2);
  const point = i => ({x:state.nodes[i].x, z:state.nodes[i].z});
  const segments = [...walls].map(w => [point(w.a), point(w.b)]);
  return { axis, side, nodes, shift, free, choice: { axis, side, changes, outside, segments } };
}

function checkRoom(context, room, nodes, edges, reach) {
  const { state, local, world } = context;
  const ids = new Set(room.key.split(','));
  const walls = state.walls.filter(w => ids.has(String(w.id)));
  if (state.roomMeta?.[room.key]?.locked) return fail('ROOM_LOCKED');
  const measurement = roomMeasurements(state, room);
  if (!measurement?.interior) return { ...fail('RESIZE_SHAPE'), roomKey:room.key };
  // Each rotated room may have its own frame origin. Compare all its faces
  // with the moving line in the selected room's coordinates.
  const boundsAt = points => boundsOf(walls.flatMap(w => [local(points[w.a]), local(points[w.b])]));
  const old = boundsAt(state.nodes), bounds = boundsAt(nodes);
  const oldClear = boundsOf(roomInteriorCorners(measurement).map(local));
  const clear = {};
  for (const end of ['x0','x1','z0','z1']) clear[end] = oldClear[end] + bounds[end] - old[end];
  if (clear.x1 - clear.x0 < 20 - 1e-6 || clear.z1 - clear.z0 < 20 - 1e-6)
    return { ...fail('RESIZE_CLEARANCE'), roomKey:room.key };
  for (const wall of walls) {
    const edge = edges.get(wall);
    if (!edge) continue;
    edge.rooms.push({ oldClear, clear });
    const fits = edge.fits, low = edge.axis + '0', high = edge.axis + '1';
    edge.fits = (lo, hi) => fits(lo, hi) &&
      (near(oldClear[low], clear[low]) || lo >= clear[low] - 1e-6) &&
      (near(oldClear[high], clear[high]) || hi <= clear[high] + 1e-6);
  }
  const ownReach = Math.max(...walls.map(reach));
  const corners = new Set(walls.flatMap(w => [w.a,w.b]));
  for (const wall of state.walls) {
    if (ids.has(String(wall.id))) continue;
    const g = wallCurveGeom(wall, nodes);
    if (!g) return fail('RESIZE_NEIGHBOUR');
    const margin = reach(wall) + ownReach;
    if (g.kind !== 'line') {
      const sectors = wallArcSectors(g, -margin, margin);
      if (arcSectorsHitPolygon(sectors, rectangle(bounds).map(world))) return fail('RESIZE_CURVED_NEIGHBOUR');
      continue;
    }
    const pad = corners.has(wall.a) || corners.has(wall.b) ? -1e-6 : margin;
    if (crossesBounds(local(g.a), local(g.b), bounds, pad)) return fail('RESIZE_NEIGHBOUR');
  }
  return { ok:true };
}

function planResize(context, lines) {
  const { state, room, rooms, local, world, width, depth } = context;
  const moves = new Map();
  for (const line of lines) {
    if (!line.nodes.size) return fail('ROOM_NOT_RECT');
    for (const i of line.nodes) {
      if (state.nodes[i].locked || state.nodes[i].fixed || state.nodes[i].pinned) return fail('ROOM_LOCKED');
      if (!moves.has(i)) moves.set(i, { ...local(state.nodes[i]) });
      moves.get(i)[line.axis] += line.shift;
    }
  }
  const nodes = state.nodes.map((n, i) => moves.has(i) ? { ...n, ...world(moves.get(i)) } : n);
  const changedWalls = state.walls.filter(w => moves.has(w.a) || moves.has(w.b));
  const protection = captureWallLocks(state);
  if (!wallLocksIntact(protection,{...state,nodes})) {
    const wall = changedWalls.find(w=>protection.walls.has(w.id));
    return wall ? {...fail("ROOM_LOCKED"),blocker:{kind:"wall",id:wall.id,name:wall.name}} : fail("ROOM_LOCKED");
  }
  const catalog = JSON.parse(JSON.stringify({wallTypes:state.wallTypes || [],walls:[]}));
  const material = original => {
    const wall = JSON.parse(JSON.stringify(original));
    const bands = wallLayerBands(wall,catalog);
    const offset = wallLocationOffset(wall, catalog);
    return bands.flatMap(b => [offset+b.start, offset+b.end]);
  };
  const reach = wall => Math.max(...material(wall).map(Math.abs));
  const edges = new Map(), broken = [], releases = [];
  for (const wall of changedWalls) {
    if (wallCurveGeom(wall, state.nodes)?.kind !== 'line') return fail('RESIZE_CURVED_NEIGHBOUR');
    const edge = edgeOf(wall, state, nodes, local, material(wall));
    if (!edge || !near(local(nodes[wall.b])[edge.normal], edge.next.face)) return fail('RESIZE_SHAPE');
    if (deliberateHold(wall) && !near(edge.old.high-edge.old.low, edge.next.high-edge.next.low)) {
      if (context.releases?.some(h=>h.kind === "length" && h.id === wall.id)) releases.push(wall.id);
      else broken.push({kind:"length",id:wall.id,wall:wall.id});
    }
    edge.rooms = [];
    edges.set(wall, edge);
  }
  if (broken.length) return {...fail("ROOM_LOCKED"), broken, blocker:{kind:"wall",id:broken[0].id}};
  const changedIds = new Set(changedWalls.map(w => String(w.id)));
  const affected = rooms.filter(r => r.key.split(',').some(id => changedIds.has(id)));
  for (const neighbour of affected) {
    const result = checkRoom(context, neighbour, nodes, edges, reach);
    if (!result.ok) return result;
  }
  const contents = contentMoves(state, [...edges.values()], local, world);
  if (!contents.ok) return contents;
  const openings = [];
  for (const [wall, edge] of edges) {
    for (const opening of state.openings.filter(o => String(o.wall) === String(wall.id))) {
      const center = edge.coordinate(opening.s);
      if (opening.locked || opening.pair != null || opening.pairId != null ||
          !edge.fits(center - opening.width/2, center + opening.width/2)) return blocked('opening', opening);
      openings.push({ id:opening.id, s:edge.station(opening.s) });
    }
  }
  return { ok:true, plan:{ command:'room.resize_exact', params:{ roomKey:room.key, width, depth,
    nodes:[...moves.keys()].map(index => ({ index, x:nodes[index].x, z:nodes[index].z })), openings,
    items:contents.items, devices:contents.devices, runs:contents.runs,
    wallIds:changedWalls.map(w => w.id), roomKeys:affected.map(r => r.key),
    ...(releases.length && {releases}),
    ...Object.fromEntries(lines.map(line => [line.axis === 'x' ? 'sideX' : 'sideZ', line.side])) } } };
}

export const roomResizeCommand = Object.freeze({
  id: 'room.resize_exact',
  prepare(params, env) {
    const state = env.state;
    if (!canEditPlan(state)) return fail('READ_ONLY');
    const rooms = env.services.detectRooms();
    const room = rooms.find(r => r.key === params.roomKey);
    const measurement = roomMeasurements(state, room);
    if (!measurement?.interior) return fail('ROOM_NOT_RECT');
    const width = Number(params.width), depth = Number(params.depth);
    if (!Number.isFinite(width) || !Number.isFinite(depth) || width < 20 || depth < 20)
      return fail('INVALID_ROOM_SIZE');
    if (state.structLocked || state.layers?.structure?.locked || state.roomMeta?.[room.key]?.locked)
      return fail('ROOM_LOCKED');
    if (state.wallCons?.length || state.roomCons?.length || state.markers?.length)
      return fail('RESIZE_CONSTRAINTS');
    const ids = new Set(room.key.split(','));
    const own = state.walls.filter(w => ids.has(String(w.id)));
    const frame = measurement.interiorFrame;
    const local = p => pointToRoomFrame(p, frame);
    const world = p => pointFromRoomFrame(p, frame);
    const bounds = measurement.referenceBounds || boundsOf(room.pts.map(local));
    const delta = { x:width - measurement.interior.width, z:depth - measurement.interior.depth };
    const context = { state, rooms, room, own, local, world, bounds, delta, width, depth, releases:params.releases };
    const lines = [], undecided = [];
    for (const axis of ['x','z']) {
      if (Math.abs(delta[axis]) < 1e-8) continue;
      const side = axis === 'x' ? params.sideX : params.sideZ;
      if (side != null && !['high','low'].includes(side)) return fail('INVALID_ROOM_SIDE');
      const options = ['high','low'].map(s => wallLine(context, axis, s));
      const chosen = options.find(line => side ? line.side === side : line.free);
      if (chosen) lines.push(chosen);
      else undecided.push(options);
    }
    if (!undecided.length) return planResize(context, lines);
    // With two pending dimensions, offer a side if at least one completion works.
    const choices = undecided.flatMap(options => options.map(line => {
      const other = undecided.find(group => group !== options) || [null];
      const results = other.map(next => {
        const sides = [...lines, line, ...(next ? [next] : [])];
        const result = planResize(context, sides);
        if (!result.broken?.length) return result;
        return planResize({...context, releases:[...context.releases || [], ...result.broken]}, sides);
      });
      return { ...line.choice, obstruction:results.some(r => r.ok) ? null : results[0] };
    }));
    return { ...fail('ROOM_BOUNDARY_CHOICE'), axis:undecided.length > 1 ? 'both' : choices[0].axis, choices };
  },
  apply(plan, env) {
    return guardWallEdit(env.state,()=>resizeRoom(plan,env));
  },
});

function resizeRoom(plan,env) {
  const { state } = env, p = plan.params;
  for (const id of p.releases || []) {
    const wall = state.walls.find(w=>w.id === id);
    wall.lock = false;
    delete wall.dimUser;
  }
  p.nodes.forEach(n => Object.assign(state.nodes[n.index], { x:n.x, z:n.z }));
  p.openings.forEach(o => { state.openings.find(current => current.id === o.id).s = o.s; });
  for (const [collection, changes] of [[state.items,p.items], [state.mep?.nodes,p.devices], [state.mep?.runs,p.runs]]) {
    for (const change of changes) Object.assign(collection.find(object => object.id === change.id), change);
  }
  p.wallIds.forEach(id => env.services.captureLock?.(state.walls.find(w => w.id === id)));
  return { ok:true, changed:[...p.roomKeys.map(id=>({kind:'room',id})), ...p.wallIds.map(id=>({kind:'wall',id})),
    ...p.openings.map(o=>({kind:'opening',id:o.id})), ...p.items.map(o=>({kind:'item',id:o.id})),
    ...p.devices.map(o=>({kind:'mepNode',id:o.id})), ...p.runs.map(o=>({kind:'mepRun',id:o.id}))],
    effects:{dirty3D:true,refreshTree:true,refreshInspector:true} };
}
// Planner previews use the same slide transaction as a wall length edit.
const resizeReasons = {
  readOnly: "PERMISSION_DENIED", wallLocked: "HOST_WALL_LOCKED", layerLocked: "HOST_WALL_LOCKED",
  roomLocked: "ROOM_LOCKED", pinned: "RESIZE_PINNED", held: "RESIZE_HELD",
  incompatible: "RESIZE_REQUIRED", itemLocked: "ITEM_LOCKED", lockedOpening: "OPENING_BLOCKED",
  collapsedWall: "RESIZE_COLLAPSED", invalidMove: "RESIZE_COLLAPSED", lengthBlocked: "ROOM_SIZE_CHANGED",
  arc: "RESIZE_AMBIGUOUS", sharedCorner: "RESIZE_COLLAPSED",
};

function displayName(state, key) {
  const meta = state.roomMeta[key];
  return roomDisplayName(meta) || (meta?.type && roomLabel(meta.type)) ||
    [t("room"), ...key.split(",").map(id => partCode("wall", id))].join(" ");
}

function heldBlocker(edit, state) {
  const broken = edit.broken.find(b => b.kind === "offset") || edit.broken[0];
  const { id, kind } = broken;
  if (kind === "length") {
    const wall = state.walls.find(w => w.id === id);
    const value = wall.lockClearL ?? edit.moved.find(m => m.id === id)?.before;
    return { kind: "wall", id, name: partCode("wall", id), dimension: { type: kind, value } };
  }
  const rule = state.wallCons.find(c => c.id === id && c.type === kind);
  if (!rule) return { kind: "wall", id: broken.wall, name: partCode("wall", broken.wall) };
  return withWallDocument(state, () => {
    const name = kind === "offset" ? [rule.wall, rule.ref].map(w => partCode("wall", w)).join(" / ")
      : rule.a && rule.b ? [rule.a, rule.b].map(anchorLabel).join(" / ") : conLabelText(rule, t);
    const unit = conUnit(rule);
    const dimension = unit && Number.isFinite(rule.value) && { type: kind, value: Math.abs(rule.value), angle: unit === "deg" };
    return { kind: "dimension", id, name, ...(dimension && { dimension }) };
  });
}

function slideFailure(edit, state) {
  const broken = edit.broken?.find(b => b.kind === edit.reason) || edit.broken?.[0];
  const reason = resizeReasons[edit.reason] || (/opening/i.test(edit.reason) ? "OPENING_BLOCKED" : "RESIZE_BLOCKED");
  if (reason === "RESIZE_HELD" && broken)
    return { ...fail(reason), blocker: heldBlocker(edit, state), solverReason: edit.reason,
      broken: edit.broken, nodes: edit.nodes };
  const id = broken?.id;
  const kind = ({ ROOM_LOCKED: "room", ITEM_LOCKED: "item", OPENING_BLOCKED: "opening",
    RESIZE_PINNED: "node", RESIZE_REQUIRED: "dimension" })[reason] || "wall";
  const object = state[kind + "s"]?.find(it => it.id === id);
  const corner = kind === "node" && state.walls.find(w => w.a === id || w.b === id);
  const name = corner ? anchorLabel({ k:"node", wall:corner.id, end:corner.a === id ? "a" : "b" })
    : kind === "room" ? displayName(state, id) : broken?.room ? displayName(state, broken.room)
    : object?.name || object?.product?.name || partCode(kind, id, object);
  return { ...fail(reason), blocker: { kind, id, name, type: object?.type }, solverReason: edit.reason };
}

function resizeTargets(params, original) {
  const targets = {};
  for (const size of ["width", "depth"]) {
    const delta = "delta" + (size === "width" ? "Width" : "Depth");
    const absolute = Object.hasOwn(params, size), relative = Object.hasOwn(params, delta);
    if (!absolute && !relative) continue;
    if (absolute && relative || !Number.isFinite(params[absolute ? size : delta])) return null;
    targets[size] = absolute ? params[size] : original[size] + params[delta];
    if (!Number.isFinite(targets[size]) || targets[size] <= 0) return null;
  }
  return Object.keys(targets).length ? targets : null;
}

function roomChanges(state, before, after, key) {
  const changes = [];
  for (const room of before.rooms) {
    const next = after.rooms.find(r => r.key === room.key);
    if (!next) return null;
    const from = roomSize(state, room), to = roomSize(after.state, next);
    if (room.key !== key && near(room.area, next.area) && near(room.cx, next.cx) && near(room.cz, next.cz) &&
        JSON.stringify(from) === JSON.stringify(to)) continue;
    const name = displayName(state, room.key);
    changes.push({ roomKey: room.key, name, from, to });
  }
  return changes;
}

function tryResize(state, before, scene, key, targets, moves, { planWallEdit, commitWallEdit }, updateHolds = []) {
  let result;
  const edit = planWallEdit(state, { slide: moves[0].slide }, { updateHolds, afterSlide(draft) {
    if (moves.length === 2) {
      const second = planWallEdit(draft, { slide: moves[1].slide }, { updateHolds });
      if (!second.ok) return result = slideFailure(second, draft);
      if (!commitWallEdit(second)) return result = fail("RESIZE_BLOCKED");
    }
    const actual = translatedWalls(before, draft, moves);
    const carried = carryPieces(before, draft, scene, actual);
    if (!carried.ok) return result = carried;
    const after = layout(draft, itemVSpan);
    const changes = roomChanges(before, scene, { ...after, state: draft }, key);
    const room = changes?.find(r => r.roomKey === key);
    if (!room?.to || after.rooms.length !== scene.rooms.length ||
        Object.keys(targets).some(size => !Number.isFinite(room.to[size]) ||
          Math.abs(room.to[size] - targets[size]) > (updateHolds.length ? 1e-6 : 0.3)))
      return result = fail("ROOM_SIZE_CHANGED");
    const walls = [];
    for (const move of actual) {
      const { axis, distance, side, translated } = move;
      if (!move.walls.every(id => translated.includes(id))) return result = fail("RESIZE_AMBIGUOUS");
      for (const id of translated) {
        const shared = scene.rooms.filter(r => r.key.split(",").includes(String(id))).length > 1;
        const safe = scene.rooms.some(r => r.key.split(",").includes(String(id)) && isSafeRoom(before.roomMeta[r.key]));
        walls.push({ id, side, shared, outer: !shared, ...(safe && { safe }), dx: axis === "x" ? distance : 0, dz: axis === "z" ? distance : 0 });
      }
    }
    const fit = checkPieces(scene, after);
    if (!fit.ok) return result = fit;
    const resized = after.rooms.find(r => r.key === key);
    result = { ok: true, kind: "room", outline: resized.pts, area: roomClearFloor(draft, resized)?.area ?? null, room, walls, otherRooms: changes.filter(r => r !== room) };
    return result;
  }});
  if (!edit.ok) return result?.ok === false ? result : slideFailure(edit, before);
  return { ok: true, edit, preview: result, outer: moves.filter(m => !m.shared).length,
    safe: result.walls.some(w => w.safe) ? 1 : 0,
    niches: moves.filter(m => m.niche).length };
}

function resizePlan(params, state, solver) {
  if (!canEditPlan(state) || state.readOnly) return fail("PERMISSION_DENIED");
  const accepting = Object.hasOwn(params, "holdUpdates");
  if (accepting && typeof params.side !== "string") return fail("PREVIEW_INVALIDATED");
  const result = chooseResize(params, state, solver, accepting);
  return accepting && !result?.preview?.holds ? fail("PREVIEW_INVALIDATED") : result;
}

function chooseResize(params, state, solver, accepting) {
  const before = solver.wallEditSnapshot(state);
  const scene = layout(before, itemVSpan);
  const key = params.roomKey;
  const room = scene.rooms.find(r => r.key === key);
  if (!room) return fail("ROOM_NOT_FOUND");
  if (before.roomMeta[key]?.locked) return { ...fail("ROOM_LOCKED"), blocker: {
    kind: "room", id: key, name: displayName(before, key),
  }};
  const original = roomSize(before, room);
  if (!original || !Object.values(original).every(n => Number.isFinite(n) && n > 0)) return fail("RESIZE_AMBIGUOUS");
  const targets = resizeTargets(params, original);
  if (!targets) return fail("INVALID_ROOM_SIZE");
  const axes = Object.keys(targets).filter(size => !near(original[size], targets[size]));
  if (!axes.length) return fail("RESIZE_UNCHANGED");
  if (params.side != null && (!Object.hasOwn(directions, params.side) || !axes.includes(directions[params.side].size)))
    return fail("INVALID_ROOM_SIDE");
  const choices = withWallDocument(before, () => axes.map(size => sideOptions(before, scene.rooms, room, size,
    targets[size] - original[size], directions[params.side]?.size === size ? params.side : null)));
  if (choices.some(group => !group.length)) return fail("RESIZE_AMBIGUOUS");
  const pairs = choices[0].flatMap(first => choices[1]?.map(second => [first, second]) || [[first]]);
  const attempt = (moves, updates) => tryResize(state, before, scene, key, targets, moves, solver, updates);
  const held = [];
  let best, refused, refusalRank = Infinity;
  for (const moves of pairs) {
    const trial = attempt(moves);
    if (!trial.ok) {
      if (trial.reason === "RESIZE_HELD") held.push({ moves, trial });
      const rank = moves.filter(m => !m.shared).length;
      if (rank < refusalRank) {
        refused = trial;
        refusalRank = rank;
      }
      continue;
    }
    // a safe room's concrete is the last thing to move for another room
    if (!best || compareResizes(trial, best) < 0) best = trial;
    if (!best.niches && !best.safe && !best.outer && best.preview.otherRooms.length <= 1) break;
  }
  if (best || !accepting && refused.reason !== "RESIZE_HELD") return best || refused;
  // Several arms can produce the identical slide. Once that geometry passed
  // every check, another arm cannot improve its cost or change its holds.
  const checked = new Set(), offers = [];
  for (const { moves, trial } of held) {
    const geometry = moves.length === 1 && JSON.stringify([moves[0].side, trial.nodes]);
    if (geometry && checked.has(geometry)) continue;
    const offer = probeResize(before, moves, params.side, trial, attempt);
    if (!offer) continue;
    if (geometry) checked.add(geometry);
    offers.push(offer);
  }
  const choicesWithHolds = rankedResizes(offers);
  if (accepting) return choicesWithHolds.find(t => matchesUpdates(t.holds, params.holdUpdates));
  const { broken, nodes, ...failure } = refused;
  failure.offers = choicesWithHolds.map(({ side, holds, preview }) => ({ side, holds, preview }));
  return failure;
}

const floorOf = state => state.workspace?.activeFloor ?? null;

// Layout workers also load this file. Only planner clients need the wall solver.
export function createPlannerRoomResizeCommand(solver) {
  return Object.freeze({
    id: "room.resize",
    failureCodes: [...new Set([...Object.values(resizeReasons), "RESIZE_BLOCKED", "RESIZE_UNCHANGED",
      "INVALID_ROOM_SIDE", "INVALID_ROOM_SIZE", "ROOM_NOT_FOUND", "RESIZE_ITEM_BLOCKED",
      "RESIZE_ITEM_OUTSIDE", "RESIZE_ITEM_IN_WALL", "RESIZE_ITEM_IN_DOORWAY", "RESIZE_ITEM_OVERLAP", "PREVIEW_INVALIDATED"])],
    prepare(params, env) {
      const result = resizePlan(params, env.state, solver);
      if (!result.ok) return result;
      return { ok: true, plan: { command: "room.resize", expectedVersion: params.expectedVersion ?? env.version?.current?.() ?? null,
        params: { roomKey: params.roomKey, floorId: floorOf(env.state), request: params, preview: result.preview } } };
    },
    preview(plan) { return plan.params.preview; },
    apply(plan, env) {
      // a copied floor has the same walls: the preview belongs to the floor it was made on
      if (plan.params.floorId !== floorOf(env.state)) return fail("PREVIEW_INVALIDATED");
      const result = resizePlan(plan.params.request, env.state, solver);
      if (!result.ok) return result;
      if (JSON.stringify(result.preview) !== JSON.stringify(plan.params.preview) || !solver.commitWallEdit(result.edit))
        return fail("PREVIEW_INVALIDATED");
      const { room, otherRooms, walls } = result.preview;
      const changed = [room, ...otherRooms].map(r => ({ kind: "room", id: r.roomKey }));
      for (const kind of ["wall", "opening", "item"])
        for (const record of result.edit[kind + "s"]) changed.push({ kind, id: record.id });
      for (const hold of result.preview.holds || [])
        if (hold.kind === "dimension") changed.push({ kind: hold.kind, id: hold.id });
      return { ok: true, changed, room, otherRooms, walls, effects: { dirty3D: true, refreshTree: true, refreshInspector: true } };
    },
  });
}

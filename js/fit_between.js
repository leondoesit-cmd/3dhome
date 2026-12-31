// A face-to-face fit uses the same plan axes as the cabinet area tool.
// Geometry is a preview. Cabinet specs and part IDs are allocated only on apply.
import { manuallyLocked } from "./layers.js";
import { allocatePlanId, planPlace } from "./state.js";
import { gapAt, gapBetween, gapSegments, wallFaceSegments } from "./wall_gap.js";
import { FIT_DEFAULTS } from "./fit_cabinet.js";
import { wallPoseFits } from "./item_wall_snap.js";
import { itemCorners, physicalCorners, polygonsOverlap } from "./placement_resolver.js";
import { placementBottom } from "./item_embedding.js";
import { doorSwingBand, doorSwingPolys, polysIntersect } from "./swing_clearance.js";
import { makeBlankSpec, normalizeSpec } from "./cabinet.js";
import { CAB_LIMITS, syncCabinetDefinition } from "./parametric_cabinet.js";
import { executeCommand } from "./commands/executor.js";
import { itemFitsSurfaceHeight } from "./item_surface_limits.js";

const EPS = 1e-6;
const minFitDepth = 15;
const same = (a, b) => String(a?.id ?? a) === String(b?.id ?? b);
const failure = (reason, preview = {}) => ({
  gap: null, wallIds: [], back: null, conflicts: [], ...preview, ok: false, reason,
});
const within = (n, range) => Number.isFinite(n) && n >= range.min && n <= range.max;
const acrossLimit = Math.cos(5 * Math.PI / 180);
const backLimit = Math.cos(Math.PI / 180);

function selectGap(walls, point, wallA, wallB) {
  const explicit = wallA != null || wallB != null;
  const pair = explicit && gapBetween({ walls }, point, wallA, wallB);
  if (pair?.ok) return pair;
  if (explicit && pair.reason !== "parallel") {
    return { ...pair, wallIds: [wallA, wallB].filter(id => id != null) };
  }
  const candidates = explicit ? walls.filter(w => same(w, wallA) || same(w, wallB)) : walls;
  let best = pair || failure("missing");
  let skew = null;
  for (const wall of candidates) {
    const hit = gapAt({ walls: candidates }, point, { x: wall.nx, z: wall.nz });
    if (!hit.ok) {
      if (!best.ok && !best.wallIds.length) best = hit;
      continue;
    }
    const [a, b] = hit.faces.map(face => face.wall);
    if (Math.abs(a.ux * b.ux + a.uz * b.uz) < acrossLimit - 1e-12) {
      if (!skew || hit.gap < skew.gap) skew = { ...hit, ok: false, reason: "parallel" };
    } else if (!best.ok || hit.gap < best.gap) {
      best = hit;
    }
  }
  return best.ok ? best : skew ?? best;
}

// Bisect the inward normals, with a stable orientation under endpoint reversal.
function meanFront(faces, point) {
  const [a, b] = faces;
  function normal({ wall, side }) {
    if (!wall.curve) return { x: side * wall.nx, z: side * wall.nz };
    const dx = point.x - wall.curve.center.x, dz = point.z - wall.curve.center.z;
    const scale = -side * Math.sign(wall.curve.sweep) / Math.hypot(dx,dz);
    return { x: dx * scale, z: dz * scale };
  }
  const first = normal(a), second = normal(b);
  const x = first.x - second.x, z = first.z - second.z;
  const sign = (Math.abs(x) >= Math.abs(z) ? x : z) < 0 ? -1 : 1;
  const length = Math.hypot(x, z);
  return { x: -sign * z / length, z: sign * x / length };
}

// A back must cover the whole width and face the pick. An explicit id selects
// a particular back, false leaves the box centred, and omission picks the closest.
function findBack(walls, pair, point, front, back, depth, clearance) {
  if (back === false) return null;
  let best = null;
  for (const wall of walls) {
    if (pair.wallIds.some(id => same(id, wall))) continue;
    if (back != null && back !== true && !same(back, wall)) continue;
    // On a taper a back can be square to either side, or to the bisector.
    const aligned = Math.abs(wall.nx * front.x + wall.nz * front.z) >= backLimit - 1e-12 ||
      pair.faces.some(({ wall: side }) => Math.abs(wall.nx * side.ux + wall.nz * side.uz) >= backLimit - 1e-12);
    if (!aligned) continue;
    const dx = point.x - wall.ax, dz = point.z - wall.az;
    const offset = dx * wall.nx + dz * wall.nz;
    const distance = Math.abs(offset) - wall.t / 2;
    if (distance < -EPS || distance > FIT_DEFAULTS.reach || (best && distance >= best.support.distance)) continue;
    const side = offset < 0 ? -1 : 1;
    const support = { wall: wall.id, side, distance, nx: wall.nx * side, nz: wall.nz * side };
    const shift = depth / 2 - distance;
    const center = { x: point.x + support.nx * shift, z: point.z + support.nz * shift };
    const box = fitRectangle(pair, center, { x: support.nx, z: support.nz }, depth, clearance);
    const s = (box.x - wall.ax) * wall.ux + (box.z - wall.az) * wall.uz;
    if (s < box.w / 2 - EPS || s > wall.L - box.w / 2 + EPS) continue;
    best = { support, box };
  }
  return best;
}

// Project a continuous arc onto the cabinet axes. The tightest clearance
// occurs at a depth edge or at the circle's lateral extremum between them.
function arcLimit(wall, side, point, across, front, depth) {
  const { curve, run } = wall;
  const dx = curve.center.x - point.x, dz = curve.center.z - point.z;
  const cx = dx * across.x + dz * across.z, cy = dx * front.x + dz * front.z;
  const radius = wall.radius - Math.sign(curve.sweep) * side * wall.thickness / 2;
  const sign = Math.sign(-cx);
  function along(s) {
    const angle = curve.startAngle + curve.sweep * s / curve.L;
    return cy + radius * (Math.cos(angle) * front.x + Math.sin(angle) * front.z);
  }
  const start = along(run.start), stop = along(run.end);
  const usableDepth = 2 * Math.max(0, Math.min(Math.max(start,stop), -Math.min(start,stop), radius-Math.abs(cy)));
  const at = y => cx + sign * Math.sqrt(Math.max(0, radius ** 2 - (y - cy) ** 2));
  const left = side * (wall.nx * across.x + wall.nz * across.z) > 0;
  const back = at(-depth/2), end = at(depth/2);
  const middle = at(Math.max(-depth/2, Math.min(depth/2, cy)));
  const station = Math.abs(start) <= Math.abs(stop) ? run.start : run.end;
  const angle = curve.startAngle + curve.sweep * station / curve.L;
  const height = station === run.start ? run.heightStart : run.heightEnd;
  const limitPoint = {wall:wall.id, ...(height && {height:true}), x:curve.center.x + radius * Math.cos(angle),
    z:curve.center.z + radius * Math.sin(angle)};
  return { id:wall.id, left, back, front:end, usableDepth, limitPoint,
    limit: left ? Math.max(back,end,middle) : Math.min(back,end,middle) };
}

function faceEnd(wall, side, station) {
  const s = station <= wall.L / 2 ? 0 : wall.L;
  const height = s === 0 ? wall.heightStart : wall.heightEnd;
  return { wall:wall.id, ...(height && {height:true}), x:wall.ax + s * wall.ux + side * wall.t/2 * wall.nx,
    z:wall.az + s * wall.uz + side * wall.t/2 * wall.nz };
}

// In cabinet coordinates each straight finished face is a line in (width, depth).
// Intersect the two allowable width intervals at the back and front edges.
function fitRectangle(pair, point, front, depth, clearance) {
  const across = { x: front.z, z: -front.x };
  const limits = pair.faces.map(({ wall, side }) => {
    if (wall.curve) return arcLimit(wall, side, point, across, front, depth);
    const dx = point.x - wall.ax, dz = point.z - wall.az;
    const normal = wall.nx * across.x + wall.nz * across.z;
    const center = (side * wall.t / 2 - dx * wall.nx - dz * wall.nz) / normal;
    const slope = -(wall.nx * front.x + wall.nz * front.z) / normal;
    const back = center - slope * depth / 2, end = center + slope * depth / 2;
    const station = (width, along) =>
      (dx + width * across.x + along * front.x) * wall.ux +
      (dz + width * across.z + along * front.z) * wall.uz;
    const s = station(center, 0);
    const rate = Math.abs(station(center + slope, 1) - s);
    const usableDepth = 2 * Math.max(0, Math.min(s,wall.L-s)) / rate;
    const left = side * normal > 0;
    return { back, front: end, usableDepth, left, id: wall.id, limitPoint:faceEnd(wall,side,s),
      limit: left ? Math.max(back,end) : Math.min(back,end) };
  });
  if (!limits[0].left) limits.reverse();
  const [left, right] = limits;
  const back = right.back - left.back, end = right.front - left.front;
  const lo = left.limit, hi = right.limit;
  const gap = { back, front: end, narrow: Math.min(back, end, hi-lo), wide: Math.max(back, end, hi-lo) };
  const short = left.usableDepth <= right.usableDepth ? left : right;
  const w = hi - lo - 2 * clearance;
  const center = (lo + hi) / 2;
  const filler = {
    left: { back: lo + clearance - left.back, front: lo + clearance - left.front },
    right: { back: right.back - hi + clearance, front: right.front - hi + clearance },
  };
  const rot = (Math.atan2(-front.x, front.z) * 180 / Math.PI + 360) % 360;
  return {
    x: point.x + across.x * center, z: point.z + across.z * center, rot, w, gap, filler,
    wallIds: [left.id, right.id], short: short.usableDepth < depth - EPS,
    ...(short.usableDepth < depth - EPS && {
      shortWall:short.id, usableDepth:short.usableDepth, limit:short.limitPoint,
    }),
  };
}

// Project each uninterrupted finished face onto the depth axis. A centre
// must be half a cabinet depth inside both ends of both runs.
function depthInterval(wall, side, front, half) {
  const along = (x,z) => x * front.x + z * front.z;
  let a, b, lo = -Infinity, hi = Infinity;
  if (wall.curve) {
    const {curve, run} = wall;
    const center = along(curve.center.x,curve.center.z);
    const radius = wall.radius - Math.sign(curve.sweep) * side * wall.thickness / 2;
    const project = s => {
      const angle = curve.startAngle + curve.sweep * s / curve.L;
      return center + radius * along(Math.cos(angle), Math.sin(angle));
    };
    a = project(run.start);
    b = project(run.end);
    lo = center - radius;
    hi = center + radius;
  } else {
    a = along(wall.ax + side * wall.nx * wall.t/2, wall.az + side * wall.nz * wall.t/2);
    b = a + wall.L * along(wall.ux,wall.uz);
  }
  return {lo:Math.max(lo,Math.min(a,b)) + half, hi:Math.min(hi,Math.max(a,b)) - half};
}

function wallTarget(wall, side, front, center) {
  const {curve} = wall;
  if (curve) {
    const {x,z} = curve.center;
    const radius = wall.radius - Math.sign(curve.sweep) * side * wall.thickness / 2;
    const y = (center - x * front.x - z * front.z) / radius;
    const sign = Math.sign((wall.ax-x)*front.z - (wall.az-z)*front.x);
    const across = sign * Math.sqrt(Math.max(0,1-y*y));
    return {x:x + wall.radius*(y*front.x + across*front.z),
      z:z + wall.radius*(y*front.z - across*front.x)};
  }
  const offset = side * wall.t/2;
  const start = (wall.ax + offset*wall.nx)*front.x + (wall.az + offset*wall.nz)*front.z;
  const s = (center - start) / (wall.ux*front.x + wall.uz*front.z);
  return {x:wall.ax + s*wall.ux, z:wall.az + s*wall.uz};
}

// Project the part of a footprint inside the gap. A rotated item or a
// swinging door can extend much farther along the wall outside the cabinet.
function occupiedSpan(poly, front, left, right) {
  let lo = Infinity, hi = -Infinity;
  const across = p => p.x*front.z - p.z*front.x;
  const along = p => p.x*front.x + p.z*front.z;
  function include(s) {
    lo = Math.min(lo,s);
    hi = Math.max(hi,s);
  }
  let a = poly.at(-1);
  for (const b of poly) {
    const x = across(a), y = across(b);
    if (y >= left && y <= right) include(along(b));
    for (const edge of [left,right]) {
      if ((x < edge) !== (y < edge)) {
        include(along(a) + (along(b)-along(a)) * (edge-x)/(y-x));
      }
    }
    a = b;
  }
  return {lo,hi};
}

function spanProbes(context, pose, front, span, origin, probes) {
  const {lo,hi,at,wall,peer} = span;
  const add = station => {
    if (station >= lo-EPS && station <= hi+EPS)
      probes.push({station,at,distance:Math.abs(station-origin)});
  };
  const parallel = [wall,peer].every(w => !w.curve &&
    Math.abs(w.ux*front.z - w.uz*front.x) < 1e-10);
  const across = w => w.ax*front.z - w.az*front.x;
  const inset = pose.clearance;
  const left = Math.min(across(wall)+wall.t/2,across(peer)+peer.t/2) + inset;
  const right = Math.max(across(wall)-wall.t/2,across(peer)-peer.t/2) - inset;
  const blocked = [];
  for (const obstacle of context.obstacles) {
    const range = occupiedSpan(obstacle.poly,front,parallel ? left : -Infinity,parallel ? right : Infinity);
    const pad = pose.d/2 + (obstacle.kind === "door" ? 0.001 : 0);
    if (range.lo <= range.hi) blocked.push({lo:range.lo-pad,hi:range.hi+pad});
  }
  for (const w of context.walls) {
    if (same(w,wall) || same(w,peer)) continue;
    const x = across(w);
    const y = x + w.L*(w.ux*front.z - w.uz*front.x);
    const half = w.t/2*Math.abs(w.nx*front.z - w.nz*front.x);
    if (parallel && (Math.max(x,y)+half <= left+EPS || Math.min(x,y)-half >= right-EPS)) continue;
    const start = w.ax*front.x + w.az*front.z;
    const end = start + w.L*(w.ux*front.x + w.uz*front.z);
    const pad = pose.d/2 + w.t/2*Math.abs(w.nx*front.x + w.nz*front.z);
    add(Math.min(start,end)-pad);
    add(Math.max(start,end)+pad);
  }
  const center = Math.max(lo,Math.min(hi,origin));
  if (!parallel || context.options.back !== false) {
    add(center);
    add(lo);
    add(hi);
    for (const range of blocked) {
      add(range.lo);
      add(range.hi);
    }
    return;
  }
  // With a constant width and no back, only the edges of the union of
  // blocked intervals can be the nearest free position.
  blocked.sort((a,b) => a.lo-b.lo);
  let start = lo;
  for (const range of blocked) {
    if (range.lo > hi) break;
    if (range.lo >= start) add(Math.max(start,Math.min(range.lo,center)));
    start = Math.max(start,range.hi);
  }
  if (start <= hi) add(Math.max(start,center));
}

// Intersect the two usable runs along the cabinet's depth axis. Keep the
// pointer inside the gap, since a point on the wall axis fails the face pick.
function spanTarget(context, pose, point, front) {
  if (pose.shortWall == null) return;
  const {walls, options} = context;
  const other = pose.wallIds.find(id => !same(id,pose.shortWall));
  const runs = id => walls.filter(w => same(w,id) && (!w.curve || w.station === w.run.start));
  const side = w => Math.sign((point.x-w.ax)*w.nx + (point.z-w.az)*w.nz);
  const project = p => p.x*front.x + p.z*front.z;
  const origin = project(options.point);
  const probes = [];
  for (const wall of runs(pose.shortWall)) {
    const face = side(wall);
    const a = depthInterval(wall,face,front,pose.d/2);
    for (const peer of runs(other)) {
      const b = depthInterval(peer,side(peer),front,pose.d/2);
      const lo = Math.max(a.lo,b.lo), hi = Math.min(a.hi,b.hi);
      if (lo > hi + EPS) continue;
      const at = center => {
        const target = wallTarget(wall,face,front,center);
        const peerTarget = wallTarget(peer,side(peer),front,center);
        return {x:(target.x+peerTarget.x)/2, z:(target.z+peerTarget.z)/2};
      };
      spanProbes(context,pose,front,{lo,hi,at,wall,peer},origin,probes);
    }
  }
  probes.sort((a,b) => a.distance-b.distance);
  for (const {station,at} of probes) {
    const target = at(station);
    if (measureFit(context,target).ok) {
      pose.toward = target;
      return;
    }
  }
}

function fitObstacles(state, pose, item) {
  const obstacles = [];
  const overlapsHeight = (lo, hi) => lo < pose.elev + pose.h - EPS && hi > pose.elev + EPS;
  for (const other of state.items || []) {
    if (item != null && same(other, item)) continue;
    const lo = placementBottom(other);
    if (overlapsHeight(lo, lo + other.h)) {
      obstacles.push({kind:"item", id:other.id, poly:physicalCorners(other, other.x, other.z, other.rot)});
    }
  }
  for (const door of state.openings || []) {
    if (door.type !== "door") continue;
    const band = doorSwingBand(door);
    if (!overlapsHeight(band.lo, band.hi)) continue;
    for (const poly of doorSwingPolys(door, state.walls, state.nodes || [])) {
      obstacles.push({kind:"door", id:door.id, poly});
    }
  }
  return obstacles;
}

function conflictsAt(obstacles, pose, firstOnly) {
  const conflicts = [];
  const box = itemCorners(pose, pose.x, pose.z, pose.rot);
  for (const {kind,id,poly} of obstacles) {
    if (kind === "door" ? polysIntersect(box, poly) : polygonsOverlap(box, poly, EPS)) {
      if (!conflicts.some(c => c.kind === kind && c.id === id)) conflicts.push({kind,id});
      if (firstOnly) break;
    }
  }
  return conflicts;
}

const fitInputs = new WeakMap();
function fitKey(state) {
  return JSON.stringify([planPlace(state), state.floorId,
    state.nodes, state.walls, state.wallTypes, state.openings, state.items, state.layers,
    state.workspace?.userLayers, state.rooms, state.roomMeta, state.slabOpenings]);
}

export function fitBetweenCurrent(state, plan) {
  const input = fitInputs.get(plan);
  return !!input && input.state === state && input.document === state.spatial && input.key === fitKey(state);
}

export function planFitBetween(state, options = {}) {
  const context = {state,options};
  const plan = measureFit(context, options.point, true);
  if (plan.reason === "span" && plan.usableDepth > 0) {
    let depth = Math.min(Math.floor(plan.usableDepth + EPS), Math.ceil(plan.d) - 1);
    while (depth >= minFitDepth && !measureFit({...context,options:{...options,depth}},options.point).ok) {
      depth--;
    }
    plan.usableDepth = depth >= minFitDepth ? depth : 0;
  }
  fitInputs.set(plan, { state, document:state.spatial, key:fitKey(state) });
  return plan;
}

function measureFit(context, point, suggest = false) {
  const {state,options} = context;
  const { item, wallA, wallB, back, clearance = 0 } = options;
  const original = item == null ? null : state.items?.find(it => same(it, item));
  const target = {type:"cabsys",ulayer:original?.ulayer ?? options.ulayer};
  const locked = manuallyLocked(state,"item",original) || manuallyLocked(state,"item",target);
  if (locked && !original) return failure("locked");
  const { height = original?.h ?? 50, depth = original?.d ?? 45,
    elevation = original ? placementBottom(original) : 210 } = options;
  if (locked && !suggest) return failure("locked");
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.z)) return failure(locked ? "locked" : "point");
  if (!within(height, CAB_LIMITS.height) || !Number.isFinite(depth) || depth < minFitDepth || depth > CAB_LIMITS.depth.max ||
      !Number.isFinite(elevation) || elevation < 0 || !Number.isFinite(clearance) || clearance < 0)
    return failure(locked ? "locked" : "dimensions");
  const spans = [{ lo: elevation, hi: elevation + height }];
  const strips = context.strips ??= wallFaceSegments(state, spans).filter(w => w.physical);
  const walls = context.walls ??= gapSegments({ walls: strips });
  const pair = selectGap(walls, point, wallA, wallB);
  const dimensions = { d: depth, h: height, elev: elevation, clearance };
  if (!locked) context.obstacles ??= fitObstacles(state, dimensions, item);
  if (!pair.faces) {
    if (locked) return failure("locked");
    const preview = { ...dimensions, wallIds: pair.wallIds };
    if (pair.reason === "span") {
      const missing = pair.wallIds.find(id => !walls.some(w => {
        if (!same(w,id)) return false;
        const s = (point.x-w.ax)*w.ux + (point.z-w.az)*w.uz;
        return s >= -EPS && s <= w.L + EPS;
      }));
      const runs = walls.filter(w => same(w,missing));
      const station = w => (point.x-w.ax)*w.ux + (point.z-w.az)*w.uz;
      const distance = w => Math.max(-station(w),station(w)-w.L,0);
      const short = runs.sort((a,b) => distance(a)-distance(b))[0];
      if (short) {
        const side = Math.sign((point.x-short.ax)*short.nx + (point.z-short.az)*short.nz);
        Object.assign(preview,{ shortWall:missing, usableDepth:0, limit:faceEnd(short,side,station(short)) });
        if (suggest) spanTarget(context,preview,point,{x:short.ux,z:short.uz});
      }
    }
    return failure(pair.reason, preview);
  }
  const mean = meanFront(pair.faces, point);
  // With no wall behind it, a piece keeps facing the way it did.
  const turn = original ? original.rot * Math.PI / 180 : 0;
  if (original && -Math.sin(turn) * mean.x + Math.cos(turn) * mean.z < -EPS) { mean.x = -mean.x; mean.z = -mean.z; }
  const matched = pair.ok && findBack(walls, pair, point, mean, back, depth, clearance);
  const support = matched?.support ?? null;
  const { short, ...rectangle } = matched?.box ?? fitRectangle(pair, point, mean, depth, clearance);
  const pose = { ...dimensions, ...rectangle, back: support, conflicts: [] };
  if (locked) return failure("locked", { ...pose, ...(short && {usableDepth:0}) });
  if (!pair.ok) return failure(pair.reason, pose);
  if (!support && back != null && typeof back !== "boolean") return failure("back", pose);
  if (!within(pose.w, CAB_LIMITS.width)) return failure("width", pose);
  pose.conflicts = conflictsAt(context.obstacles, pose, !suggest);
  if (!suggest && pose.conflicts.length) return failure("conflict", pose);
  if (short) {
    const front = support ? {x:support.nx,z:support.nz} : mean;
    if (suggest) spanTarget(context,pose,pose,front);
    return failure("span", pose);
  }
  // The chosen arcs were checked exactly above. Their conservative chord
  // strips include extra material and would reject a flush contact.
  const obstacles = strips.filter(w => !w.curve || !pair.faces.some(f => f.wall.run === w.run));
  if (!wallPoseFits(pose, pose.x, pose.z, obstacles)) return failure("wall", pose);
  if (pose.conflicts.length) return failure("conflict", pose);
  if (item != null && !original) return failure("missing", pose);
  if (original && state.items.some(it => it.on != null && same(it.on, original)))
    return failure("support", pose);
  // The exact face checks above include flush arc contacts. A second pass
  // against the drag solver's expanded chords would reject those contacts.
  const cabinet = { ...pose, type:"cabsys", cab:{} };
  if (!itemFitsSurfaceHeight(cabinet,pose.x,pose.z,elevation,{state,height})) return failure("surface",pose);
  return { ...pose, ok: true, reason: null };
}

// The candidate carries the blocked drag's centre. Exclude its stored instance
// from collision checks even if the drag solver has reverted its position.
export function suggestFit(state, item) {
  if (!item) return null;
  const original = state.items?.find(it => same(it, item));
  const plan = planFitBetween(state, {
    point: item, item: original, depth: item.d, height: item.h, elevation: placementBottom(item),
  });
  return plan.gap ? plan : null;
}

function fittedItem(plan, original, open) {
  const { x, z, rot, w, d, h, elev, back } = plan;
  const cab = original?.cab ? normalizeSpec(structuredClone(original.cab), w, h, d)
    : makeBlankSpec("kitchenUpper", w, h, d);
  if (!original && open === false) cab.cols[0].door.t = "hinged";
  if (original?.cab && open === true) {
    for (const column of cab.cols) column.door = { t: "none", leaves: null, hinge: "L" };
    cab.auto = false;
    cab.open = 0;
  }
  cab.elev = elev;
  const item = { type: "cabsys", x, z, rot, w, d, h, elev, rotUser: true, cab };
  if (back) {
    item.fit = { wall: back.wall, nx: back.nx, nz: back.nz };
    item.hold = { wall: back.wall, side: back.side, gap: 0, onWall: 1 };
  }
  return item;
}

function updateExisting(original, item) {
  delete original.on;
  delete original.fit;
  delete original.hold;
  Object.assign(original, item);
  return { ok: true, changed: [{ kind: "item", id: original.id }], created: [],
    effects: { dirty3D: true, refreshTree: true, refreshInspector: true, updateCost: true,
      events: [{ type: "planner-item-changed", entityId: original.id }] } };
}

// Both paths use the exact, elevated pose checked by measureFit. Generic
// placement starts at floor level and can snap to a different surface.
export function applyFitBetween(state, options, env = {}) {
  const plan = planFitBetween(state, options);
  if (!plan.ok) return plan;
  const original = options.item == null ? null : state.items.find(it => same(it, options.item));
  if (original && env.services?.canPlaceItem?.(original) === false) return failure("locked", plan);
  if (!env.history) return failure("history", plan);
  const item = fittedItem(plan, original, options.open);
  if (!original && options.ulayer != null) item.ulayer = options.ulayer;
  const context = { ...env, state };
  const command = {
    id: "item.fitBetween",
    prepare: () => ({ ok: true, plan: { command: "item.fitBetween", params: { itemId: original?.id ?? null } } }),
    apply: () => {
      if (original) return updateExisting(original,item);
      const made = env.services?.createItem
        ? env.services.createItem("cabsys", item.x, item.z, item.rot) : { id: allocatePlanId(state) };
      if (made?.id == null) return failure("ITEM_CREATE_FAILED");
      Object.assign(made,item);
      if (manuallyLocked(state,"item",made)) return failure("locked");
      state.items.push(made);
      return { ok:true, created:[{kind:"item",id:made.id}], changed:[],
        effects:{ dirty3D:true, refreshTree:true, refreshInspector:true, updateCost:true,
          events:[{type:"planner-item-created",entityId:made.id}] } };
    },
  };
  const params = { type: "cabsys", x: item.x, z: item.z, rot: item.rot, exactPosition: true };
  const result = executeCommand(command, params, context, {
    label: env.fitLabel?.(plan.w),
    postValidate: ({ created }) => {
      const fitted = original ?? state.items.find(it => it.id === created[0]?.id);
      if (!fitted || fitted.elev !== plan.elev) return failure("surface");
      syncCabinetDefinition(state, fitted, { scope: "instance" });
      return { ok: true };
    },
  });
  return { ...plan, ...result };
}

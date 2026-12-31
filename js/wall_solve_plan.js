// Wall edits are transactions on the spatial document. The public preview
// contains measurements only. Keep its exact write set private, including
// the source fingerprint, so editing the preview cannot change the commit.
import { S as live, planPlace, canEditPlan, previewPlanIds, claimPlanIds, wallSharing, beforeWallEdit } from "./state.js";
import { S, withWallDocument } from "./wall_context.js";
import { wallById, wallGeom, wallClearLength, wallCuts, detectRooms, reconcileRoomMeta, jointInfo, wallPointAt, wallTangentAt } from "./geometry.js";
import { deliberateHold, wallLockReason, openingLocked, openingIssues, openingMoved } from "./wall_validation.js";
import { captureClear, captureLock, fitWallClearLength, LOCK_TOL_L, LOCK_TOL_A } from "./constraint_engine.js";
import { angleConflicts, conNodes, conSatisfied, consForWall, pinnedNodes, refreshReports, rememberWallSolve, anchorNode,
  addAxisAlignment, addCoincident, nodeAnchor, setConValue, setJointAngleTarget, solveWallCons, prepareStableAnchors, rehomeAnchorOwner,
  addOffset, setConFaces, conCurrent, conError, stabilizeOpeningCornerRefs } from "./wall_constraints.js";
import { roomConSatisfied } from "./room_cons.js";
import { resolvePlanParams } from "./plan_params.js";
import { reseatHeldItems } from "./item_align.js";
import { carryChildren } from "./stack.js";
import { manuallyLocked } from "./layers.js";
import { splitWallAtNode } from "./room_graph.js";
import { captureWallLocks, wallLocksIntact } from "./wall_protection.js";
import { applyWallInput } from "./wall_edit_geometry.js";
import { between, placeSquareArm, squarableArm } from "./joint_square.js";
import { roomAreaPass } from "./room_area.js";
import { captureWallArcs, carryWallArcs } from "./wall_curves.js";

const pending = new WeakMap();
const records = ["nodes", "walls", "openings", "items", "wallCons", "roomCons"];
const fields = [...records, "roomMeta", "wallTypes", "markers", "mep", "planVars", "slabOpenings",
  "interiorDims", "idc", "layers", "structLocked", "lockStruct", "phaseView", "ignoredWarnings"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const point = n => n && { x: n.x, z: n.z };
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const changed = (a, b) => !a || !b || a.x !== b.x || a.z !== b.z;
const touches = (w, nodes) => nodes.has(w.a) || nodes.has(w.b);

function input(state) {
  const data = {};
  for (const key of fields) data[key] = state[key];
  data.workspace = { documentKey: state.workspace?.documentKey, activeFloor: state.workspace?.activeFloor,
    userLayers: state.workspace?.userLayers };
  return data;
}

export function wallEditSnapshot(state) {
  const copy = structuredClone(input(state));
  for (const key of records) copy[key] ??= [];
  copy.roomMeta ??= {};
  copy.markers ??= [];
  copy.idc ??= 1;
  return copy;
}

// The structure revision counts saves, also of an unchanged plan: ending the
// drag that made the offer raises it. Only the content decides.
export function wallEditFingerprint(state) {
  const { revision, ...spatial } = state.spatial || {};
  return JSON.stringify([input(state), spatial, planPlace(state)]);
}

function measurements() {
  const walls = new Map(), rooms = new Map();
  for (const w of S.walls) {
    const g = wallGeom(w);
    walls.set(w.id, { length: g.L, clear:wallClearLength(w), angle: g.ang * 180 / Math.PI,
      a: point(g.a), b: point(g.b) });
  }
  const clear = roomAreaPass(S);
  for (const room of detectRooms()) {
    const area = clear(room).area;
    rooms.set(room.key, { nodes: room.nidx, boundary: room.pts,
      name: S.roomMeta[room.key]?.name || room.key, area: area == null ? null : area * 10000 });
  }
  const unresolved = S.wallCons.filter(c => !conSatisfied(c)).map(c => ({id:c.id, kind:"wall", type:c.type}));
  for (const c of S.roomCons) {
    if (!roomConSatisfied(c)) unresolved.push({id:c.id, kind:"room", type:c.type, room:c.room});
  }
  const openings = new Map();
  for (const o of S.openings) {
    const w = wallById(o.wall);
    if (!w) continue;
    const position = wallPointAt(w, o.s);
    const tangent = wallTangentAt(w, o.s);
    const g = wallGeom(w);
    const gaps = [o.s - o.width / 2, g.L - o.s - o.width / 2];
    if (position && tangent) openings.set(o.id, {position, tangent, gaps});
  }
  return { walls, rooms, unresolved, openings };
}

function recordChanges(before, after) {
  const old = new Map(before.map(o => [o.id, o]));
  return after.filter(o => !same(old.get(o.id), o))
    .map(o => ({ id: o.id, from: old.get(o.id), to: o }));
}

export function reportUnresolved(plan, before, after) {
  const ids = list => list.map(c => c.id);
  plan.unresolvedRequirements = {before,after};
  plan.unresolved = {before:ids(before), after:ids(after)};
  plan.newlyUnresolvedRequirements = after.filter(c =>
    !before.some(old => old.kind === c.kind && old.id === c.id));
  plan.newlyUnresolved = ids(plan.newlyUnresolvedRequirements);
}

function describe(plan, before, after, first, last) {
  for (const [index, n] of after.nodes.entries()) {
    const old = before.nodes[index];
    if (!changed(old, n)) continue;
    plan.nodes.push({ index, from: point(old) ?? null, to: point(n) });
    if (old) plan.maxMove = Math.max(plan.maxMove, distance(old, n));
  }
  for (const w of after.walls) {
    let a = first.walls.get(w.id);
    const b = last.walls.get(w.id);
    const split = plan.splitJoints.find(s => s.wall === w.id || s.newWall === w.id);
    if (split) {
      const old = first.walls.get(split.wall), ratio = split.at / old.length;
      const cutPoint = { x: old.a.x + ratio * (old.b.x - old.a.x), z: old.a.z + ratio * (old.b.z - old.a.z) };
      a = split.wall === w.id ? { ...old, b: cutPoint, length: split.at }
        : { ...old, a: cutPoint, length: old.length - split.at };
    }
    const moved = a ? Math.max(distance(a.a, b.a), distance(a.b, b.b)) : 0;
    const old = before.walls.find(o => o.id === w.id);
    const follows = !!old && old.lock == null && !deliberateHold(old) && !w.dimUser &&
      Math.abs(a.clear - b.clear) > 1e-7;
    if (follows && plan.ok && (old.lockL != null || old.clearL != null)) {
      captureLock(w);
      captureClear(w);
    }
    if (!moved && same(w, old) && !follows) continue;
    // The centre of an imported arc can move with its endpoints. Keep the
    // proposed wall detached from the private write set used by commit.
    plan.walls.push({ id: w.id, to: structuredClone(w), moved, lengthFrom: a?.length ?? null, lengthTo: b.length,
      clearFrom:a?.clear ?? null, clearTo:b.clear, follows,
      angleFrom: a?.angle ?? null, angleTo: b.angle });
    plan.maxMove = Math.max(plan.maxMove, moved);
  }
  for (const key of new Set([...first.rooms.keys(), ...last.rooms.keys()])) {
    const a = first.rooms.get(key), b = last.rooms.get(key);
    if (a?.area !== b?.area) plan.rooms.push({ name: a?.name ?? b.name, areaFrom: a?.area ?? null, areaTo: b?.area ?? null });
  }
  const previous = new Map(before.openings.map(o => [o.id, o]));
  for (const to of after.openings) {
    const from = previous.get(to.id);
    const a = first.openings.get(to.id), b = last.openings.get(to.id);
    const moved = a && b ? distance(a.position, b.position) : 0;
    const turned = !!(a && b && distance(a.tangent, b.tangent) > 1e-9);
    const gapChanged = a && b && a.gaps.some((gap,i) => Math.abs(gap-b.gaps[i]) > 1e-9);
    if (moved > 1e-9 || turned || gapChanged || !same(from, to)) plan.openings.push({id:to.id, from, to, moved, turned,
      gapsFrom:a?.gaps, gapsTo:b?.gaps});
  }
  plan.items = recordChanges(before.items, after.items);
  plan.dimensions = recordChanges(before.wallCons, after.wallCons);
  reportUnresolved(plan,first.unresolved,last.unresolved);
  plan.conflicts = angleConflicts();
  plan.reasons = last.unresolved.map(({kind,id}) => ({ kind, id, reason: kind === "wall" && plan.conflicts.some(c => c.ids.includes(id))
    ? "angleConflict" : plan.mode === "whole" ? "incompatible" : "anchored" }));
}

function fail(plan, reason) {
  plan.ok = false;
  plan.reason = reason;
  return plan;
}

function splitRelation(rules, wall) {
  return rules.find(c=>!c.off && !c.report &&
    (c.wall===wall || c.ref===wall || c.w1===wall || c.w2===wall || c.walls?.includes(wall)));
}

// A deliberate cut keeps the two pieces joined. Reject cuts through a hole,
// and attachments whose ownership would be ambiguous after the cut.
function cut(plan, split, moves, active) {
  const w = wallById(split.wall), g = w && wallGeom(w), s = split.at;
  if (!g || g.curve || !(s > 1 && s < g.L - 1)) return false;
  if (S.openings.some(o => o.wall === w.id && Math.abs(o.s - s) <= o.width / 2) ||
      splitRelation(S.wallCons,w.id)) return false;
  if (split.exact) stabilizeOpeningCornerRefs(w);
  prepareStableAnchors();
  const end = w.b, index = S.nodes.length;
  const start = S.nodes[w.a];
  S.nodes.push({ x: start.x + g.ux * s, z: start.z + g.uz * s });
  const other = splitWallAtNode(S, w, index);
  if (!other || other.ok === false) {
    if (other?.relation) plan.relation = other.relation;
    return false;
  }
  rehomeAnchorOwner(end, w.id, other.id, "b");
  const part = split.part === "b" ? other : w;
  active.add(part.id);
  plan.splitJoints.push({ wall: w.id, newWall: other.id, index, at: s, part: part.id, exact: !!split.exact });
  if (!split.exact) for (const node of [part.a, part.b])
    moves.push({ node, x: S.nodes[node].x + split.dx, z: S.nodes[node].z + split.dz });
  return true;
}

function component(seeds) {
  const nodes = new Set(seeds);
  let size;
  do {
    size = nodes.size;
    for (const w of S.walls) if (touches(w, nodes)) { nodes.add(w.a); nodes.add(w.b); }
    for (const c of S.wallCons) {
      if (c.off || c.report) continue;
      const related = conNodes(c);
      if (related.some(i => nodes.has(i))) for (const i of related) nodes.add(i);
    }
  } while (nodes.size !== size);
  return nodes;
}

function solve(plan, edit, held, anchors, active, excluded) {
  const targetId = edit.dimension?.id ?? edit.constraintId;
  if (plan.mode !== "whole" && targetId == null) return;
  const target = S.wallCons.find(c => c.id === targetId);
  if (target?.type?.startsWith("open")) {
    for (const w of S.walls) if (consForWall(w).includes(target)) active.add(w.id);
  }
  const seeds = new Set(held);
  if (target) for (const i of conNodes(target)) seeds.add(i);
  if (!seeds.size && targetId == null) S.nodes.forEach((n, i) => seeds.add(i));
  const scope = component(seeds);
  const constraints = target ? [target] : S.wallCons.filter(c =>
    !excluded.has(c.id) && conNodes(c).some(i => scope.has(i)));
  const movable = S.walls.filter(w => touches(w, scope) && !anchors.has(w.id) &&
    (plan.mode === "whole" || active.has(w.id)));
  const free = [...scope].filter(i => (!held.has(i) || (plan.mode === "whole" && !edit.corner)) && !S.walls.some(w =>
    (w.a === i || w.b === i) && anchors.has(w.id)));
  return solveWallCons({ preview: true, nodes: free, walls: movable.map(w => w.id), constraints });
}

function fitOpenings(plan, affected, before, first) {
  const lengths = new Map();
  for (const w of affected) {
    const reason = wallLockReason(before, before.walls.find(old => old.id === w.id) || w);
    if (reason) {
      plan.broken = [{kind:reason,id:w.id,wall:w.id}];
      return fail(plan, reason);
    }
    const length = wallGeom(w).L;
    if (!Number.isFinite(length) || length < 0.01) return fail(plan, "collapsedWall");
    lengths.set(w.id, length);
  }
  const fit = plan.end ? null : new Set(lengths.keys());
  for (const {to} of recordChanges(before.openings, S.openings)) {
    if (lengths.has(to.wall)) continue;
    const host = wallById(to.wall);
    if (!host) return fail(plan, "openingTooWide");
    const reason = wallLockReason(before, host);
    if (reason) return fail(plan, reason);
    lengths.set(to.wall, wallGeom(host).L);
  }
  const openings = S.openings.filter(o => lengths.has(o.wall));
  if (plan.offsetValue != null) {
    for (const o of openings) {
      const g = wallGeom(wallById(o.wall)), old = first.openings.get(o.id);
      if (!old || g.curve) continue;
      const prior = first.walls.get(o.wall);
      if (Math.abs(g.L-prior.length)<1e-9) continue;
      const station = (old.position.x - g.a.x) * g.ux + (old.position.z - g.a.z) * g.uz;
      if (Math.abs(station - o.s) > 1e-9) o.s = station;
    }
  }
  const moved = (old, o) => {
    const wall = wallById(o.wall);
    const pose = {position:wallPointAt(wall,o.s), tangent:wallTangentAt(wall,o.s)};
    return openingMoved(first.openings.get(old.id), pose, old.width);
  };
  const issues = openingIssues(openings, id => lengths.get(id), {
    before:before.openings.filter(o => lengths.has(o.wall)), fit, same, moved,
    locked:o => openingLocked(before, o),
  });
  const issue = issues.next().value;
  if (issue && (plan.end || issue.reason === "lockedOpening")) {
    const opening = openings.find(o => o.id === issue.id);
    plan.broken ??= [];
    plan.broken.push({kind:issue.reason,id:issue.id,wall:opening?.wall});
  }
  return issue ? fail(plan, issue.reason) : plan;
}

function breaksHeldMeasure(old, initial, wall) {
  const g = wallGeom(wall);
  const length = old.lockL ?? initial.length;
  const angle = (old.lockAng ?? initial.angle) * Math.PI / 180;
  const angleError = a => Math.abs(Math.sin((a-angle)/2));
  const limit = Math.sin(LOCK_TOL_A/2);
  return (Math.abs(initial.length-length) < LOCK_TOL_L && Math.abs(g.L-length) >= LOCK_TOL_L) ||
    (angleError(initial.angle*Math.PI/180) < limit && angleError(g.ang) >= limit) ||
    (Math.abs(initial.clear-old.lockClearL) < LOCK_TOL_L &&
      Math.abs(wallClearLength(wall)-old.lockClearL) >= LOCK_TOL_L);
}

// `own` is the wall whose length is being typed: that is the user's own word on
// it, so its hold moves to the new length unasked; a distance across it does the
// same unless it was locked on purpose. A break leaves the whole as
// long as it was. A rigid shift can carry a held wall without changing it.
function checkHeldWalls(plan, before, first, offset, targetId, own, updates) {
  const broken = plan.broken = [];
  for (const old of before.walls) {
    const w = wallById(old.id), initial = first.walls.get(old.id);
    const moved = Math.max(distance(before.nodes[old.a], S.nodes[w.a]), distance(before.nodes[old.b], S.nodes[w.b]));
    const after = wallClearLength(w);
    const resized = Math.abs(after - initial.clear) > 1e-7;
    if (offset && (moved || resized)) plan.moved.push({ id:w.id, before:initial.clear, after, moved });
    if (!moved && !resized) continue;
    const locked = wallLockReason(before, old);
    const stretched = Math.abs(wallGeom(w).L-initial.length) > 1e-7;
    const changedLength = (resized || stretched) && offset;
    const said = old.id === own || plan.splitJoints.some(s => s.exact && s.wall === old.id);
    if (!locked && updates && deliberateHold(old) && changedLength &&
        updates.some(h => h.kind === "length" && h.id === w.id) &&
        !old.expr && Math.abs(wallGeom(w).ang - initial.angle * Math.PI / 180) < 1e-9) continue;
    if (locked || (!said && deliberateHold(old) && (changedLength || breaksHeldMeasure(old, initial, w))))
      broken.push({ kind:locked || "length", id:w.id, wall:w.id });
  }
  for (const c of before.wallCons) {
    if (c.id === targetId || c.off || c.report) continue;
    if (offset && !plan.end && c.type === "dist") {
      const a = anchorNode(c.a), b = anchorNode(c.b);
      const span = S.walls.find(w => (w.a === a && w.b === b) || (w.a === b && w.b === a));
      if (span && plan.moved.some(m => m.id === span.id && Math.abs(m.after - m.before) > 1e-7)) {
        broken.push({kind:c.type, id:c.id, wall:span.id});
        continue;
      }
    }
    const prior = withWallDocument(before, () => conError(c));
    const error = conError(c);
    if (prior != null && (error == null || error > prior + 1e-7)) {
      if (updates?.some(h => h.kind === c.type && h.id === c.id) &&
          withWallDocument(before, () => conSatisfied(c)) && updateSlideDimension(c)) continue;
      broken.push({ kind:c.type, id:c.id, wall:c.wall });
    }
  }
  if (broken.length) fail(plan, broken.find(b => b.kind === "wallLocked" || b.kind === "layerLocked")?.kind ?? "held");
  return plan;
}

// Only the room resize probe opts in. Read the same faces and signed basis
// as the constraint, never a caller-supplied target or the room's overall span.
function updateSlideDimension(c) {
  if (c.type !== "offset" || c.expr || c.locked) return false;
  const to = conCurrent(c);
  if (!Number.isFinite(to) || !(to * c.value > 0)) return false;
  const g = wallGeom(wallById(c.wall)), r = wallGeom(wallById(c.ref));
  if (Math.abs(g.ux*r.uz - g.uz*r.ux) > 1e-7) return false;
  S.wallCons.find(rule => rule.id === c.id).value = to;
  return true;
}

function placeOffset(plan, spec, before, first) {
  plan.moved = [];
  plan.broken = [];
  const c = spec.id == null ? addOffset(spec.wall, spec.ref, null) : S.wallCons.find(q => q.id === spec.id);
  if (c?.type !== "offset" || c.off || c.report) return fail(plan, "invalidDimension");
  const w = wallById(c.wall), ref = wallById(c.ref);
  if (!w || !ref || wallGeom(w).curve || wallGeom(ref).curve) return fail(plan, "invalidDimension");
  const g = wallGeom(w), r = wallGeom(ref);
  if (!(g.L > 0 && r.L > 0) || Math.abs(g.ux*r.uz - g.uz*r.ux) > 1e-7)
    return fail(plan, "notParallel");
  if (spec.id == null || spec.wallFace != null || spec.refFace != null ||
      (spec.value >= 0 && !c.offsetSign))
    setConFaces(c.id, spec.wallFace ?? c.wallFace, spec.refFace ?? c.refFace);
  const gap = conCurrent(c);
  const value = spec.value ?? gap;
  if (!Number.isFinite(value) || (c.offsetSign && value < 0)) return fail(plan, "invalidDimension");
  plan.offsetValue = value;
  if (Math.abs(value - gap) <= 1e-9) {
    c.value = gap;
    return plan;
  }
  // A parallel pair needs only a translation. Keep the reference and every
  // unrelated corner in place, even if the plan has other unresolved rules.
  c.value = value;
  const shift = (value - gap) * (c.offsetSign || 1);
  const arcs = captureWallArcs(S.walls, S.nodes);
  for (const node of [w.a, w.b]) {
    if (node === ref.a || node === ref.b) return fail(plan, "sharedCorner");
    S.nodes[node].x -= r.uz * shift;
    S.nodes[node].z += r.ux * shift;
  }
  if (!carryWallArcs(S.walls,S.nodes,arcs)) return fail(plan, "squareBlocked");
  checkHeldWalls(plan, before, first, true, c.id);
  for (const node of [w.a, w.b]) {
    const n = S.nodes[node];
    if (n.locked || n.fixed || n.pinned) {
      plan.broken.push({kind:"pinned", id:node, wall:w.id});
      fail(plan, "pinned");
    }
  }
  if (!plan.ok) return plan;
  if (Math.abs(conCurrent(c) - value) > 1e-7) return fail(plan, "incompatible");
  const affected = S.walls.filter(wall => plan.moved.some(m => m.id === wall.id));
  if (!fitOpenings(plan, affected, before, first).ok) return plan;
  for (const wall of affected) {
    captureLock(wall);
    captureClear(wall);
  }
  const ids = new Set(affected.map(wall => wall.id));
  const locked = S.items.find(item => ids.has(item.hold?.wall) && manuallyLocked(S,"item",item) &&
    plan.moved.some(w=>w.id === item.hold.wall && w.moved > 1e-9));
  if (locked) {
    plan.broken.push({kind:"itemLocked",id:locked.id,wall:locked.hold.wall});
    return fail(plan,"itemLocked");
  }
  reseatHeldItems(ids);
  refreshReports(c => conNodes(c).some(i => i === w.a || i === w.b));
  return plan;
}

// A detached preview, in cm. Use the same spec with planWallEdit for a commit.
export function previewParallelOffset(state, spec) {
  const {ok, reason, moved = [], broken = []} = planWallEdit(state, {offset:spec});
  return {ok, reason:reason ?? null, moved, broken};
}

// Propagate translation across rigid arms. A parallel run absorbs the
// displacement at its near end unless another path reaches its far end.
function slideNodes(plan, wall, direction, anchors, spec) {
  const fixed = spec.face ? null : wall[plan.end === "a" ? "b" : "a"];
  // A room face may have disconnected runs. Seed all their ends in the
  // same slide so the usual pin, hold, opening and room checks cover the lot.
  const nodes = new Set(spec.face ? spec.face.flatMap(id => {
    const run = wallById(id);
    return [run.a, run.b];
  }) : [wall[plan.end]]);
  const pins = pinnedNodes();
  for (const node of nodes) {
    if (node === fixed) plan.broken.push({kind:"sharedCorner",id:node,wall:wall.id});
    if (pins[node]) plan.broken.push({kind:"pinned",id:node});
    for (const arm of S.walls) {
      if (arm.a !== node && arm.b !== node) continue;
      const g = wallGeom(arm);
      if (g.curve) plan.broken.push({kind:"arc",id:arm.id,wall:arm.id});
      else if (anchors.has(arm.id)) plan.broken.push({kind:"wallLocked",id:arm.id,wall:arm.id});
      else if (!spec.stretch?.includes(arm.id) && Math.abs(g.ux*direction.uz-g.uz*direction.ux) > 1e-8)
        nodes.add(arm.a === node ? arm.b : arm.a);
    }
  }
  return nodes;
}

function checkRoomLocks(plan, before, first, last) {
  const moved = new Set(plan.nodes.filter(n => n.from).map(n => n.index));
  for (const [key, room] of first.rooms) {
    if (!before.roomMeta[key]?.locked) continue;
    const next = last.rooms.get(key);
    // A curved boundary can change even when both end nodes stay put.
    const changedShape = next ? !same(room.boundary, next.boundary) : !plan.splitJoints.length;
    if (!changedShape && !room.nodes.some(i => moved.has(i))) continue;
    plan.broken ??= [];
    plan.broken.push({kind:"roomLocked",id:key, name:room.name});
    if (plan.ok) fail(plan,"roomLocked");
  }
}

function placeSlide(plan, spec, before, first, anchors, updates) {
  plan.end = spec.end;
  plan.moved = [];
  plan.broken = [];
  const wall = wallById(spec.id);
  if (!wall || !["a","b"].includes(spec.end) ||
      (spec.face ? !Number.isFinite(spec.shift) : !Number.isFinite(spec.length) || spec.length <= 0))
    return fail(plan,"invalidMove");
  const g = wallGeom(wall);
  const delta = spec.face ? spec.shift : spec.length-first.walls.get(wall.id).clear;
  if (Math.abs(delta) < 1e-7) return plan;
  const direction = spec.face ? { ux:-g.uz, uz:g.ux } : g;
  const nodes = slideNodes(plan,wall,direction,anchors,spec);
  if (plan.broken.length) return fail(plan,plan.broken[0].kind);
  const distance = spec.end === "b" ? delta : -delta;
  const dx = direction.ux*distance, dz = direction.uz*distance;
  for (const i of nodes) {
    S.nodes[i].x += dx;
    S.nodes[i].z += dz;
  }
  checkHeldWalls(plan,before,first,true,undefined,spec.preserveHolds ? undefined : wall.id,updates);
  const affected = S.walls.filter(w => plan.moved.some(m => m.id === w.id));
  for (const w of affected) {
    const next = wallGeom(w);
    if (Math.cos(next.ang-first.walls.get(w.id).angle*Math.PI/180) <= 0 || next.L < 0.01)
      plan.broken.push({kind:"collapsedWall",id:w.id,wall:w.id});
  }
  if (plan.broken.length) return fail(plan,plan.reason ?? "collapsedWall");
  if (!spec.face && Math.abs(wallClearLength(wall)-spec.length) > 1e-6) return fail(plan,"lengthBlocked");
  if (!fitOpenings(plan,affected,before,first).ok) return plan;
  if (!spec.preserveHolds) wall.dimUser = 1;
  for (const w of affected) {
    // A rigid translation must not recapture an unrelated kept target.
    if (updates && deliberateHold(w)) {
      if (!updates.some(h => h.kind === "length" && h.id === w.id)) continue;
      const bearing = w.lockAng;
      captureLock(w);
      if (bearing != null) w.lockAng = bearing;
      captureClear(w);
      continue;
    }
    captureLock(w);
    captureClear(w);
  }
  const carried = new Set();
  for (const item of S.items) {
    const host = affected.find(w=>w.id === item.hold?.wall);
    if (!host || !nodes.has(host.a) || !nodes.has(host.b)) continue;
    if (manuallyLocked(S,"item",item)) {
      plan.broken.push({kind:"itemLocked",id:item.id,wall:host.id});
      return fail(plan,"itemLocked");
    }
    if (carried.has(item)) continue;
    carried.add(item);
    item.x += dx;
    item.z += dz;
    carryChildren(item,dx,dz,carried);
  }
  reseatHeldItems(new Set(affected.map(w=>w.id)));
  refreshReports(c=>conNodes(c).some(i=>nodes.has(i)));
  return plan;
}

export function previewWallSlide(state, spec) {
  const {ok,reason,end,moved=[],broken=[]} = planWallEdit(state,{slide:spec});
  return {ok,reason:reason ?? null,end:end ?? spec.end,moved,broken};
}

function place(plan, edit, before, active, anchors, first, excluded, updates) {
  if (edit.slide) return placeSlide(plan,edit.slide,before,first,anchors,updates);
  const targetId = edit.dimension?.id ?? edit.constraintId;
  const target = S.wallCons.find(c => c.id === targetId);
  if (edit.offset || target?.type === "offset")
    return placeOffset(plan, edit.offset ?? {id:targetId, value:edit.dimension?.value ?? target.value}, before, first);
  const resize = edit.input?.length != null ? edit.input : edit.fit;
  if (resize && !wallById(resize.id)) return fail(plan, "invalidMove");
  if (resize && wallLockReason(before,wallById(resize.id))) {
    if (Math.abs(first.walls.get(resize.id).clear - resize.length) <= 0.05) return plan;
    const locked = wallLockReason(before,wallById(resize.id));
    plan.broken = [{kind:locked, id:resize.id, wall:resize.id}];
    return fail(plan, locked);
  }
  const arcs = captureWallArcs(before.walls,before.nodes);
  const moves = [...(edit.move || [])], pins = pinnedNodes(), held = new Set();
  let square;
  if (edit.split && !edit.split.exact && deliberateHold(wallById(edit.split.wall))) {
    plan.broken = [{kind:"length", id:edit.split.wall, wall:edit.split.wall}];
    return fail(plan,"held");
  }
  if (edit.split && !cut(plan, edit.split, moves, active)) return fail(plan, "splitBlocked");
  if (edit.square) {
    const { node, walls } = edit.square;
    const pick = squarableArm(jointInfo(node), walls);
    if (!pick || !placeSquareArm(node, pick, pins)) return fail(plan, "squareBlocked");
    square = [pick.move.wall.id, pick.keep.wall.id];
    plan.angleFrom = between(pick.move.ang, pick.keep.ang);
    active.add(pick.move.wall.id);
    held.add(pick.move.other);
  }
  if (edit.wall) {
    const w = wallById(edit.wall.id);
    if (!w || anchors.has(w.id)) return fail(plan, "anchored");
    if (["id", "a", "b"].some(k => Object.hasOwn(edit.wall.fields, k))) return fail(plan, "topology");
    Object.assign(w, structuredClone(edit.wall.fields));
    active.add(w.id);
  }
  for (const m of moves) {
    const n = S.nodes[m.node];
    if (!n || !Number.isFinite(m.x) || !Number.isFinite(m.z)) return fail(plan, "invalidMove");
    if (held.has(m.node) && changed(n, m)) return fail(plan, "conflictingMove");
    held.add(m.node);
    n.x = m.x;
    n.z = m.z;
  }
  if (!carryWallArcs(S.walls,S.nodes,arcs)) return fail(plan,"squareBlocked");
  if (edit.input) {
    active.add(edit.input.id);
    const result = applyWallInput(edit.input);
    if (result !== true) return fail(plan, result || "lengthBlocked");
  }
  if (edit.corner) {
    const { type, keep, drive } = edit.corner;
    const a = nodeAnchor(keep), b = nodeAnchor(drive);
    const c = type === "coincident" ? addCoincident(a, b, "a") : addAxisAlignment(type, a, b);
    if (!c) return fail(plan, "invalidDimension");
    edit = { ...edit, constraintId: c.id };
    held.add(keep);
  }
  if (edit.jointAngle) {
    const { sector, value, allowLengthChange } = edit.jointAngle;
    const c = setJointAngleTarget(structuredClone(sector), value, allowLengthChange);
    if (!c) return fail(plan, "invalidDimension");
    edit = { ...edit, dimension: { id: c.id, value } };
  }
  if (edit.fit) {
    const w = wallById(edit.fit.id);
    if (!w) return fail(plan, "invalidMove");
    if (fitWallClearLength(w,edit.fit.length,edit.fit.end) === false) return fail(plan,"squareBlocked");
    if (Math.abs(wallClearLength(w) - edit.fit.length) > 0.3) return fail(plan, "lengthBlocked");
  }
  if (edit.dimension && !setConValue(edit.dimension.id, edit.dimension.value)) return fail(plan, "invalidDimension");
  for (const [i, n] of S.nodes.entries()) {
    if (!changed(n, before.nodes[i])) continue;
    if (pins[i] || n.locked || n.pinned || n.fixed) return fail(plan, "pinned");
    held.add(i);
    if (active.size && !S.walls.some(w => active.has(w.id) && (w.a === i || w.b === i)))
      return fail(plan, "outsideEdit");
  }
  if (S.nodes.length !== before.nodes.length + plan.splitJoints.length ||
      S.walls.length !== before.walls.length + plan.splitJoints.length) return fail(plan, "topology");
  const anchoredWall = S.walls.find(w => anchors.has(w.id) && (touches(w, held) || active.has(w.id)));
  if (anchoredWall) {
    plan.broken = [{kind:"wallLocked", id:anchoredWall.id, wall:anchoredWall.id}];
    return fail(plan, "anchored");
  }
  if (!carryWallArcs(S.walls,S.nodes,arcs)) return fail(plan,"squareBlocked");
  if (plan.mode !== "none" && solve(plan, edit, held, anchors, active, excluded)?.reason)
    return fail(plan,"squareBlocked");
  if (!carryWallArcs(S.walls,S.nodes,arcs)) return fail(plan,"squareBlocked");
  if (square) {
    const arms = jointInfo(edit.square.node).arms.filter(arm => square.includes(arm.wall.id));
    if (arms.length !== 2) return fail(plan, "squareBlocked");
    plan.angleTo = between(arms[0].ang, arms[1].ang);
    if (!(Math.abs(plan.angleTo - 90) < 1e-7)) return fail(plan, "squareBlocked");
  }
  if (edit.input?.length != null || edit.fit || target?.type === "dist") {
    const ends = target?.type === "dist" && [anchorNode(target.a), anchorNode(target.b)];
    const own = resize?.id ?? S.walls.find(w => ends && w.lock !== true && ends.includes(w.a) && ends.includes(w.b))?.id;
    checkHeldWalls(plan, before, first, false, targetId, own);
    if (target?.type === "dist" && !conSatisfied(target)) {
      const node = anchorNode(target[target.hold === "b" ? "a" : "b"]);
      for (const wall of before.walls) {
        if (anchors.has(wall.id) && (wall.a === node || wall.b === node))
          plan.broken.push({kind:"wallLocked", id:wall.id, wall:wall.id});
      }
    }
    if (plan.broken.length && plan.ok) return fail(plan, "anchored");
    if (!plan.ok) return plan;
    if (resize && Math.abs(wallClearLength(wallById(resize.id)) - resize.length) > 0.3)
      return fail(plan, "lengthBlocked");
  }
  if ((edit.dimension || edit.corner) && !conSatisfied(S.wallCons.find(c => c.id === (edit.dimension?.id ?? edit.constraintId))))
    return fail(plan, "incompatible");
  const moved = new Set(S.nodes.flatMap((n, i) => changed(n, before.nodes[i]) ? [i] : []));
  const affected = S.walls.filter(w => touches(w, moved) || !same(w, before.walls.find(o => o.id === w.id)));
  if (!fitOpenings(plan, affected, before, first).ok) return plan;
  const dimension = S.wallCons.find(c => c.id === edit.dimension?.id);
  for (const w of affected) {
    const ownLength = dimension?.type === "dist" &&
      [anchorNode(dimension.a), anchorNode(dimension.b)].every(i => i === w.a || i === w.b);
    if ((w.id === edit.input?.id && edit.input.length != null) || w.id === edit.fit?.id || ownLength ||
        plan.splitJoints.some(s => s.wall === w.id || s.newWall === w.id)) {
      captureLock(w);
      captureClear(w);
      continue;
    }
    const old = before.walls.find(o => o.id === w.id);
    if (w.id === edit.input?.id && !deliberateHold(old)) {
      if (edit.input.angle != null) w.lockAng = wallGeom(w).ang * 180 / Math.PI;
      continue;
    }
    if (!deliberateHold(old)) {
      if (old?.lock == null && old?.lockL == null && old?.clearL == null) continue;
      captureLock(w);
      captureClear(w);
      continue;
    }
    if (breaksHeldMeasure(old,first.walls.get(w.id),w)) {
      plan.broken ??= [];
      plan.broken.push({kind:"length",id:w.id,wall:w.id});
      return fail(plan, "anchored");
    }
    if (Object.hasOwn(old,"lockAng")) w.lockAng = old.lockAng;
  }
  const ids = new Set(affected.map(w => w.id));
  reseatHeldItems(ids);
  const changedNodes = new Set(affected.flatMap(w => [w.a, w.b]));
  refreshReports(c => conNodes(c).some(i => changedNodes.has(i)));
  return plan;
}

// Measure from the visible face, then split at the corresponding axis station.
// Commit the returned plan with commitWallEdit(plan), once.
export function planWallBreak(state, {wall, end, distance:clear}, {releases = []} = {}) {
  const blocked = reason => ({ok:false, reason});
  if (!["a","b"].includes(end) || !Number.isFinite(clear) || clear <= 0) return blocked("invalidDistance");
  const snapshot = wallEditSnapshot(state);
  return withWallDocument(snapshot, () => {
    const w = wallById(wall);
    if (!w || wallGeom(w).curve) return blocked("splitBlocked");
    const g = wallGeom(w), cuts = wallCuts(w);
    const at = end === "a" ? cuts.a + clear : g.L - cuts.b - clear;
    if (at < w.thickness || g.L - at < w.thickness) return blocked("tooClose");
    if (snapshot.openings.some(o => o.wall === wall && Math.abs(o.s - at) <= o.width / 2))
      return blocked("insideOpening");
    const relation = splitRelation(snapshot.wallCons,wall);
    if (relation) return {ok:false,reason:"splitBlocked",relation};
    if (snapshot.mep?.nodes?.some(n => n.wall === wall && n.s > at) ||
        snapshot.markers.some(m => m.wall === wall &&
          (m.x-g.a.x)*g.ux + (m.z-g.a.z)*g.uz > at)) return blocked("splitBlocked");
    const plan = planWallEdit(state, {split:{wall, at, part:end, exact:true}}, {mode:"none", releases});
    if (!plan.ok) return plan;
    const {part} = plan.splitJoints[0];
    const after = pending.get(plan).after;
    const actual = withWallDocument(after, () => wallClearLength(wallById(part)));
    if (Math.abs(actual - clear) > 1e-6 || plan.openings.some(o => o.moved > 1e-6 || o.turned) ||
        plan.newlyUnresolved.length) return fail(plan, "splitBlocked");
    pending.get(plan).recordBreak = true;
    return plan;
  });
}

// Releases belong to a single preview. The original remains the baseline for
// stale checks, history and the write set, even when a rule was removed.
function releaseHolds(draft, releases) {
  for (const {kind, id} of releases) {
    if (kind === "length" || kind === "wallLocked") {
      const wall = draft.walls.find(w => w.id === id);
      if (!wall) continue;
      if (kind === "wallLocked") wall.locked = false;
      else {
        wall.lock = false;
        delete wall.dimUser;
      }
    } else if (kind === "roomLocked") {
      if (draft.roomMeta[id]) draft.roomMeta[id].locked = false;
    } else if (kind === "lockedOpening") {
      const opening = draft.openings.find(o => o.id === id);
      if (opening) opening.locked = false;
    } else if (kind === "itemLocked") {
      const item = draft.items.find(i => i.id === id);
      if (item) item.locked = false;
    } else {
      const rules = kind === "room" ? draft.roomCons : draft.wallCons;
      const index = rules.findIndex(c => c.id === id && (kind === "wall" || kind === "room" || c.type === kind));
      if (index >= 0) rules.splice(index, 1);
    }
  }
}

export function planWallEdit(state, edit = {}, { mode = "local", anchored = [], repair = false, unmet, releases = [], afterSlide, updateHolds } = {}) {
  if (edit.slide && edit.slide.end == null) {
    const tryEnd = end => planWallEdit(state,{slide:{...edit.slide,end}},{mode,anchored,repair,unmet,releases,afterSlide,updateHolds});
    const a = tryEnd("a"), b = tryEnd("b");
    if (!b.ok) return a;
    if (!a.ok || b.moved.length < a.moved.length ||
        (b.moved.length === a.moved.length && b.nodes.length < a.nodes.length)) return b;
    return a;
  }
  const plan = { ok: true, mode, nodes: [], walls: [], openings: [], rooms: [], items: [],
    splitJoints: [], unresolved: { before: [], after: [] }, unresolvedRequirements: {before:[],after:[]},
    newlyUnresolved: [], newlyUnresolvedRequirements: [], maxMove: 0 };
  if (!canEditPlan(state) || state.readOnly) return fail(plan, "readOnly");
  if (!["local", "whole", "none"].includes(mode)) return fail(plan, "invalidMode");
  const original = wallEditSnapshot(state);
  const before = releases.length ? structuredClone(original) : original;
  releaseHolds(before, releases);
  const after = structuredClone(before);
  const protection = captureWallLocks(before);
  previewPlanIds(after, state);
  const first = withWallDocument(before, measurements);
  const ignored = repair ? [] : unmet ?? first.unresolved;
  const excluded = new Set(ignored.filter(c => c.kind === "wall").map(c => c.id));
  const active = new Set(edit.activeWalls || []), anchors = new Set(anchored);
  for (const w of before.walls) if (w.locked) anchors.add(w.id);
  return withWallDocument(after, () => {
    if (mode === "whole" && !edit.slide && !edit.offset && !after.wallCons.some(c =>
      c.type === "offset" && c.id === (edit.dimension?.id ?? edit.constraintId))) resolvePlanParams();
    place(plan, edit, before, active, anchors, first, excluded, updateHolds);
    // A room edit can finish a second slide and carry furniture on this private draft.
    if (plan.ok && edit.slide && afterSlide) {
      const result = afterSlide(after);
      if (!result.ok) fail(plan, result.reason);
    }
    for (const split of plan.splitJoints) {
      if (!split.exact) continue;
      for (const rule of after.roomCons) {
        const ids = rule.room.split(",");
        if (ids.includes(String(split.wall))) rule.room = [...ids,split.newWall].sort((a,b)=>a-b).join(",");
      }
    }
    const last = measurements();
    describe(plan, before, after, first, last);
    checkRoomLocks(plan, before, first, last);
    if (plan.newlyUnresolved.length) {
      plan.broken ??= [];
      for (const req of plan.newlyUnresolvedRequirements) {
        if (!plan.broken.some(b => b.id === req.id && (b.kind === req.kind || b.kind === req.type)))
          plan.broken.push(req);
      }
      if (plan.ok) fail(plan, "incompatible");
    }
    if (plan.ok && !wallLocksIntact(protection,after)) fail(plan,"wallLocked");
    pending.set(plan, { state, key: wallEditFingerprint(state), before: original, after: plan.ok ? after : null });
    return plan;
  });
}

export function wallEditCurrent(plan) {
  const data = pending.get(plan);
  return !!data && canEditPlan(data.state) && !data.state.readOnly && data.key === wallEditFingerprint(data.state);
}

export function commitWallEdit(plan) {
  if (!plan?.ok || !wallEditCurrent(plan) || !pending.get(plan).after) return false;
  const { state, before, after } = pending.get(plan);
  if (pending.get(plan).recordBreak) beforeWallEdit(state);
  if (!claimPlanIds(after)) return false;
  pending.delete(plan);
  for (const key of records) {
    if (same(before[key], after[key])) continue;
    const list = state[key] ??= [];
    for (const [i, value] of after[key].entries()) {
      if (same(before[key][i], value)) continue;
      if (!list[i]) list[i] = value;
      else {
        for (const k of Object.keys(list[i])) if (!Object.hasOwn(value, k)) delete list[i][k];
        Object.assign(list[i], value);
      }
    }
    list.length = after[key].length;
  }
  for (const [key, meta] of Object.entries(after.roomMeta)) {
    if (before.roomMeta[key]?.locked && !meta.locked && state.roomMeta[key]) state.roomMeta[key].locked = false;
  }
  if (state.sel?.kind === "con" && !state.wallCons.includes(state.sel.ref)) state.sel = null;
  if (before.idc !== after.idc) state.idc = after.idc;
  state.wallEditProposal = null;
  if (state === live) {
    if (plan.splitJoints.length) {
      const selected = state.sel?.kind === "room" && state.roomMeta[state.sel.ref];
      reconcileRoomMeta();
      if (selected) state.sel.ref = Object.keys(state.roomMeta).find(key => state.roomMeta[key] === selected);
    }
    rememberWallSolve();
    state.dirty3D = true;
    wallSharing?.publish();
  }
  return true;
}

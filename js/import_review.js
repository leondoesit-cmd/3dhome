/* After a plan is read from a drawing some wall ends meet nothing. For each
   one: the sensible way to close it, worked out from the walls around it, and
   the edit that does it. Pure over a planner document (S.nodes, S.walls). */
import { canEditPlan } from "./state.js";
import { captureWallLocks, guardWallEdit, protectedOpening, wallLocksIntact } from "./wall_protection.js";
import { insertWallSegment, pointOnSegment, resolveNode, segmentCross } from "./room_graph.js";
import { wallAxisNodes } from "./geometry.js";
import { pointAtWall } from "./wall_curves.js";
import { prepareOpeningPlace } from "./commands/opening_place.js";

const REACH = 400;     // cm a wall end looks ahead for what it should meet
const TOUCHING = 5;
const SHORT = 45;      // a loose piece shorter than this is usually a stray line
const OFF_LINE = 3;    // cm a join may leave the line of the wall: more would slant it
const DOORWAY = [60, 260]; // a gap this wide in one line reads as an opening

const sub = (p, q) => ({ x: p.x - q.x, z: p.z - q.z });
const cross = (p, q) => p.x * q.z - p.z * q.x;

export function openEnd(state, wallId, node) {
  const wall = state.walls.find(w => w.id === wallId);
  if (!wall || (wall.a !== node && wall.b !== node)) return null;
  const at = state.nodes[node], from = state.nodes[wall.a === node ? wall.b : wall.a];
  if (!at || !from || state.walls.some(w => w !== wall && (w.a === node || w.b === node))) return null;
  const v = sub(at, from), length = Math.hypot(v.x, v.z);
  return length > 1e-6 ? { wall, node, at, length, dir: { x: v.x / length, z: v.z / length } } : null;
}

const curved = w => w.curve || w.geometry?.type === "arc" || Math.abs(w.bulge || 0) > 1e-6;

const inOpening = (state, wall, a, p) => (state.openings || []).some(o =>
  o.wall === wall.id && Math.abs(o.s - Math.hypot(p.x - a.x, p.z - a.z)) < o.width / 2);

/* The nearest thing straight ahead: a wall it runs into or another end in line. */
function ahead(state, end) {
  let best = null;
  for (const wall of state.walls) {
    if (wall === end.wall || curved(wall)) continue;
    const a = state.nodes[wall.a], b = state.nodes[wall.b], e = sub(b, a), toA = sub(a, end.at), den = cross(end.dir, e);
    let hit = null;
    if (Math.abs(den) > 1e-6 * Math.hypot(e.x, e.z)) {
      const gap = cross(toA, e) / den, u = cross(toA, end.dir) / den, slack = OFF_LINE / Math.hypot(e.x, e.z);
      if (gap >= -20 && u >= -slack && u <= 1 + slack) {
        const along = Math.max(0, Math.min(1, u));
        hit = { gap, to: { x: a.x + e.x * along, z: a.z + e.z * along } };
      }
    } else for (const p of [a, b]) {
      const v = sub(p, end.at), gap = v.x * end.dir.x + v.z * end.dir.z;
      if (gap > 0 && Math.abs(cross(end.dir, v)) <= OFF_LINE) if (!hit || gap < hit.gap) hit = { gap, to: { x: p.x, z: p.z }, inLine: true };
    }
    if (hit && hit.gap <= REACH && (!best || Math.abs(hit.gap) < Math.abs(best.gap))) best = { ...hit, wall };
  }
  if (best && !best.inLine && inOpening(state, best.wall, state.nodes[best.wall.a], best.to)) return null;
  return best;
}

/* The wall this one lies on: the two faces of one wall read as two walls. */
function doubles(state, { wall, at, dir, length }) {
  if ((state.openings || []).some(o => o.wall === wall.id)) return false;
  const from = { x: at.x - dir.x * length, z: at.z - dir.z * length };
  return state.walls.some(other => {
    if (other === wall || curved(other)) return false;
    const a = state.nodes[other.a], e = sub(state.nodes[other.b], a), L = Math.hypot(e.x, e.z);
    if (L < length || Math.abs(cross(dir, e)) > 0.05 * L) return false;
    return [at, from].every(p => {
      const v = sub(p, a), along = (v.x * e.x + v.z * e.z) / L;
      return along >= -OFF_LINE && along <= L + OFF_LINE && Math.abs(cross(e, v)) / L < (wall.thickness + other.thickness) / 2;
    });
  });
}

const locked = (state, wall, options) => !canEditPlan(state) ||
  state.structLocked || state.layers?.structure?.locked || options?.locked?.(wall);

// Plan all writes before the splitter or the wall can change the scene.
function serviceChanges(state, end, to, length) {
  const {wall,node} = end;
  const delta = wall.a === node ? length - end.length : 0;
  const nodes = state.nodes.slice();
  nodes[node] = to;
  const before = wallAxisNodes(wall,state.nodes);
  const after = wallAxisNodes(wall,nodes);
  const changes = [];
  for (const device of state.mep?.nodes || []) {
    if (device.wall !== wall.id || !Number.isFinite(device.s) ||
        (device.layer != null && device.layer !== "wall")) continue;
    const s = device.s + delta;
    if (s < -1e-6 || s > length + 1e-6) return null;
    const {x,z} = pointAtWall(wall,s,after);
    const old = pointAtWall(wall,device.s,before);
    const moved = Math.hypot(x-old.x,z-old.z) > 1e-6;
    if (device.locked && (moved || delta)) return {locked:true};
    if (moved || delta) changes.push([device,{s,x,z}]);
    for (const run of state.mep.runs || []) {
      if (run.a !== device.id && run.b !== device.id) continue;
      if (!Array.isArray(run.pts) || run.pts.length < 2) return null;
      if (run.layer === "wall" && length < end.length && run.pts.some(p => {
        const onWall = pointOnSegment(p,before[wall.a],before[wall.b],1e-6);
        if (!onWall) return false;
        const station = onWall.t * end.length + delta;
        return station < -1e-6 || station > length + 1e-6;
      })) return null;
      if (!moved && !delta) continue;
      for (const index of [0,run.pts.length-1]) {
        if ((index ? run.b : run.a) !== device.id) continue;
        const p = run.pts[index];
        if (!Number.isFinite(p?.x) || !Number.isFinite(p?.z)) return null;
        if (Math.hypot(p.x-x,p.z-z) <= 1e-6) continue;
        if (run.locked) return {locked:true};
        changes.push([p,{x,z}]);
      }
    }
  }
  return {changes};
}

/* Check the actual landing, including other walls sharing a corner. */
function landing(state, end, to, options) {
  const { wall, node } = end;
  const other = wall.a === node ? wall.b : wall.a;
  const v = sub(to, state.nodes[other]);
  const length = Math.hypot(v.x, v.z);
  const straight = Math.abs(cross(end.dir, v)) <= 1 && v.x * end.dir.x + v.z * end.dir.z > 1;
  if (locked(state, wall, options)) return { locked: true };
  if (options?.imported && !options.imported.has(wall.id)) return null;
  for (const o of state.openings || []) {
    if (o.wall !== wall.id) continue;
    const s = o.s + (wall.a === node ? length - end.length : 0);
    if (straight && (s < o.width / 2 - 1e-6 || s + o.width / 2 > length + 1e-6)) return null;
    if (o.locked && wall.a === node && straight) return { locked: true };
  }
  const services = straight ? serviceChanges(state,end,to,length) : {changes:[]};
  if (!services || services.locked) return services;
  for (const w of state.walls) {
    if (w === wall) continue;
    const a = state.nodes[w.a], b = state.nodes[w.b];
    if (!straight && segmentCross(end.at, to, a, b, 0)) return null;
    const at = [w.a, w.b].find(i => Math.hypot(state.nodes[i].x - to.x, state.nodes[i].z - to.z) <= 1);
    const cut = at == null && !curved(w) && pointOnSegment(to, a, b, 1);
    if (at == null && !cut) continue;
    if (locked(state, w, options)) return { locked: true };
    if (at != null && (at === other || w.a === other || w.b === other)) return null;
    if (cut && inOpening(state, w, a, cut)) return null;
    if (cut) {
      const station = Math.hypot(cut.x-a.x,cut.z-a.z);
      if (state.mep?.nodes?.some(n => n.wall === w.id && n.s > station && n.locked)) return {locked:true};
    }
    if (options?.imported && !options.imported.has(w.id)) return null;
  }
  return services;
}

function trialJoin(state, end, to) {
  const { nodes, walls, openings, idc, mep } = state;
  const trial = JSON.parse(JSON.stringify({ nodes, walls, openings, idc, mep }));
  const protection = captureWallLocks(state);
  const source = openEnd(trial, end.wall.id, end.node);
  const made = extend(trial, source, to);
  if (!made || openEnd(trial, end.wall.id, end.node)) return null;
  if (!wallLocksIntact(protection,trial)) return {locked:true};
  if (made.wall !== source.wall && openEnd(trial, made.wall.id, made.wall.b)) return null;
  return { trial, wall: made.wall };
}

export function endChoices(state, wallId, node, options) {
  const end = openEnd(state, wallId, node);
  if (!end) return null;
  const doubled = doubles(state, end);
  const hit = doubled || curved(end.wall) ? null : ahead(state, end);
  const sourceLocked = locked(state, end.wall, options) ||
    (state.openings || []).some(o=>o.wall===end.wall.id && protectedOpening(state,o));
  const target = hit && landing(state, end, hit.to, options);
  const trial = target && !target.locked && trialJoin(state, end, hit.to);
  const can = trial && !trial.locked;
  const choices = {
    join: can ? { to: hit.to, gap: hit.gap, wallId: hit.wall.id,
      doorway: !!hit.inLine && hit.gap >= DOORWAY[0] && hit.gap <= DOORWAY[1] } : null,
    remove: !sourceLocked && (end.length <= SHORT || doubled),
    doubled,
  };
  if (sourceLocked || target?.locked || trial?.locked) choices.locked = true;
  return choices;
}

/* Automatic joins must stay within the imported walls. */
export function joinTouching(state, ends, options = {}) {
  let joined = 0;
  for (const [wallId, node] of ends) {
    const to = endChoices(state, wallId, node, options)?.join;
    if (!to || Math.abs(to.gap) > TOUCHING) continue;
    options.beforeJoin?.();
    const end = openEnd(state, wallId, node);
    const side = end.wall.a === node ? "a" : "b";
    const made = joinEnd(state, wallId, node, to.to, options);
    if (made) {
      options.imported?.add(made.wall.id);
      options.onJoin?.(wallId, side);
      joined++;
    }
  }
  return joined;
}

export function joinEnd(state, wallId, node, to, options) {
  const end = openEnd(state, wallId, node);
  const target = end && landing(state, end, to, options);
  if (!target || target.locked) return null;
  const trial = trialJoin(state, end, to);
  if (!trial || trial.locked) return null;
  const result = guardWallEdit(state,()=>extend(state,end,to,options,target.changes));
  return result?.ok === false ? null : result;
}

/* Validate the exact opening on the joined geometry before touching history.
   Refuse a clamped station as well as a rejected width or overlap. */
export function prepareGapOpening(state, wallId, node, join, type) {
  const end = openEnd(state, wallId, node);
  if (!end || !join?.doorway) return null;
  const made = trialJoin(state, end, join.to);
  if (!made || made.locked) return null;
  const { trial, wall } = made;
  const a = trial.nodes[wall.a];
  const middle = { x: (end.at.x + join.to.x) / 2, z: (end.at.z + join.to.z) / 2 };
  const s = Math.hypot(middle.x - a.x, middle.z - a.z);
  const b = trial.nodes[wall.b];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const margin = Math.max(1, Number(wall.thickness || 10) / 2);
  const width = Math.min(join.gap, 2 * (Math.min(s, length - s) - margin));
  const ready = prepareOpeningPlace({ wallId: wall.id, type, s, width }, { state: trial });
  return ready.ok && Math.abs(ready.plan.params.s - s) < 1e-6 ? ready.plan.params : null;
}

function extend(state, end, to, options, changes = []) {
  const { node, wall } = end;
  const seat = state.walls.indexOf(wall);
  // the wall itself is not what it meets, even when it runs a little past
  state.walls.splice(seat, 1);
  const target = resolveNode(state, to, { ...options, tol: 1e-6 }).index;
  state.walls.splice(seat, 0, wall);
  const other = wall.a === node ? wall.b : wall.a, v = sub(state.nodes[target], state.nodes[other]);
  const straight = Math.abs(cross(end.dir, v)) <= 1 && v.x * end.dir.x + v.z * end.dir.z > 1;
  if (other === target || state.walls.some(w => w !== wall && [w.a, w.b].includes(other) && [w.a, w.b].includes(target))) return null;
  if (!straight) {
    const spec = { ...JSON.parse(JSON.stringify(wall)) };
    for (const key of ["id", "a", "b", "finishZones", "locked", "layerOverrides"]) delete spec[key];
    const result = insertWallSegment(state, end.at, state.nodes[target], spec, { ...options, tol: 1 });
    if (result.ok === false) return null;
    const made = result.created;
    return made.length === 1 ? { wall: state.walls.find(w => w.id === made[0]) } : null;
  }
  if (wall.a === node) {
    const grown = Math.hypot(v.x, v.z) - end.length;
    wall.a = target; // stations run from a: what hangs on the wall stays where it is
    for (const o of state.openings || []) if (o.wall === wall.id) o.s += grown;
  } else wall.b = target;
  for (const [object,pose] of changes) Object.assign(object,pose);
  return { wall };
}

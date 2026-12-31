// Measured joint sectors. The cache holds geometry only, including square
// sectors so an accepted angle can report a subsequent move back to square.
import { S, canEditPlan, beforeWallEdit } from "./state.js";
import { addJointAngle } from "./wall_constraints.js";

function warningClass(angle) {
  return Math.min(Math.abs(angle - 90), 180 - angle) <= 5 + 1e-9 ? "offSquare" : "oblique";
}

export function angleEntry(p, q, delta, node, point, tolerance) {
  const angle = Math.abs(delta);
  const distance = Math.min(Math.abs(angle - 90), 180 - angle);
  const walls = delta < 0 ? [q.w.id, p.w.id] : [p.w.id, q.w.id];
  return {
    key: "ang:" + walls.slice().sort((a, b) => a - b).join("-"),
    kind: "angle", angle, node, walls, x: point.x, z: point.z,
    class: warningClass(angle),
    square: distance <= tolerance + 1e-9,
  };
}

function direction(wall, from) {
  const a = S.nodes[from], b = S.nodes[wall.a === from ? wall.b : wall.a];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
}

export function markChamfers(list, arms, tolerance) {
  const byEnd = new Map();
  for (const entry of list) {
    if (entry.class === "oblique" && arms[entry.node].length === 2)
      byEnd.set(entry.node, entry);
  }
  for (const wall of S.walls) {
    const first = byEnd.get(wall.a), last = byEnd.get(wall.b);
    if (!first || !last || wall.geometry || wall.curve || wall.bulge) continue;
    const dx = last.x - first.x, dz = last.z - first.z;
    if (Math.hypot(dx, dz) > 200) continue;
    const other = entry => arms[entry.node].find(arm => arm.w !== wall).w;
    const a = other(first), b = other(last);
    if (a === b || [a, b].some(w => w.geometry || w.curve || w.bulge)) continue;
    const u = direction(a, wall.a), v = direction(b, wall.b);
    // Both outer walls must extend backwards to the missing corner.
    if (Math.abs(u.x * v.x + u.z * v.z) > Math.sin(tolerance * Math.PI / 180)) continue;
    if (dx * u.x + dz * u.z >= 0 || dx * v.x + dz * v.z <= 0) continue;
    first.chamferId = last.chamferId = "chamfer:" + wall.id;
  }
}

export function visibleJoints(list, tolerance, ignored) {
  const result = [];
  const reviewed = new Map();
  for (const c of S.wallCons || []) {
    if (c.report && !c.off && c.measuredJoint && Number.isFinite(c.reviewedAngle))
      reviewed.set("ang:" + [c.w1,c.w2].sort((a,b) => a-b).join("-"), c.reviewedAngle);
  }
  for (const entry of list) {
    const from = S.acceptedAngles?.[entry.key];
    const measured = reviewed.get(entry.key);
    const sameClass = warningClass(measured) === entry.class;
    if (entry.kind === "angle" && sameClass && Math.abs(measured - entry.angle) <= tolerance + 1e-9) {
      result.push({ ...entry, reviewed:true, ignored:ignored(entry.key) });
      continue;
    }
    if (entry.kind === "angle" && Number.isFinite(from)) {
      if (Math.abs(from - entry.angle) <= tolerance + 1e-9) continue;
      result.push({ ...entry, from, to: entry.angle, ignored: ignored(entry.key) });
    } else if (!entry.square) {
      result.push({ ...entry, ignored: ignored(entry.key) });
    }
  }
  return result;
}

function selectedAngles(keys, warnings) {
  if (!canEditPlan(S) || S.readOnly) return [];
  const selected = new Set(keys);
  return warnings.filter(entry => entry.kind === "angle" && selected.has(entry.key));
}

export function recordAngles(keys, warnings, history) {
  const entries = selectedAngles(keys, warnings);
  if (!entries.length) return [];
  beforeWallEdit(S, history);
  S.acceptedAngles = { ...S.acceptedAngles };
  for (const entry of entries) S.acceptedAngles[entry.key] = entry.angle;
  return entries.map(entry => entry.key);
}

export function dimensionAngles(keys, warnings, history) {
  if (S.layers?.annotations?.locked) return [];
  const existing = entry => S.wallCons?.find(c => c?.type === "angle" && c.w1 !== c.w2 &&
    entry.walls.includes(c.w1) && entry.walls.includes(c.w2));
  const entries = selectedAngles(keys, warnings).filter(entry => {
    const dimension = existing(entry);
    return !dimension || (dimension.report && !dimension.off && dimension.measuredJoint && !entry.reviewed);
  });
  if (!entries.length) return [];
  beforeWallEdit(S, history);
  return entries.map(entry => {
    const [w1, w2] = entry.walls;
    const wall = S.walls.find(w => w.id === w1);
    const joint = { k: "wall", id: w1, end: wall.a === entry.node ? "a" : "b" };
    const dimension = existing(entry) || addJointAngle(joint, w1, w2, entry.angle);
    if (dimension) {
      dimension.value = entry.angle;
      dimension.report = true;
      dimension.measuredJoint = true;
      dimension.reviewedAngle = entry.angle;
    }
    return dimension;
  }).filter(Boolean);
}

/* A small drawing of walls for a dialog: the whole plan to pick from
   (js/ui_wall_batch.js), or the walls an edit moves, before and after
   (js/ui/wall_edit_actions.js). */
import { carryWallArc, mayCurve, pointAtWall, wallCurveGeom } from "./wall_curves.js";

const SVG = "http://www.w3.org/2000/svg";

export function wallLine(a, b, width, cls = "") {
  const line = document.createElementNS(SVG, "line");
  for (const [k, v] of Object.entries({ x1: a.x, y1: a.z, x2: b.x, y2: b.z, "stroke-width": width, class: cls })) line.setAttribute(k, v);
  return line;
}

/* A wall as it runs: a straight line, or one line along its curve. */
export function wallRun(w, nodes, width, cls = "") {
  const points = wallPoints(w, nodes);
  if (points.length === 2) return wallLine(...points, width, cls);
  const line = document.createElementNS(SVG, "polyline");
  for (const [k, v] of Object.entries({ points: points.map(p => p.x + "," + p.z).join(" "), fill: "none", "stroke-width": width, class: cls }))
    line.setAttribute(k, v);
  return line;
}

/* The points that line goes through: its two ends, and more along a curve. */
export function wallPoints(w, nodes) {
  const a = nodes[w.a], b = nodes[w.b];
  const arc = mayCurve(w) && wallCurveGeom(w, nodes);
  if (arc?.kind !== "arc") return [a, b];
  const steps = Math.max(6, Math.ceil(Math.abs(arc.sweep) / 0.12));
  return Array.from({ length: steps + 1 }, (_, i) => pointAtWall(w, (arc.L * i) / steps, nodes));
}

// Resolve by id at click time. A redraw or undo can replace a wall object.
export function wallMapTarget(state, id) {
  const wall = state.walls.find(w => w.id === id);
  if (!wall || !state.nodes[wall.a] || !state.nodes[wall.b]) return null;
  const points = wallPoints(wall, state.nodes);
  const x = points.map(p=>p.x), z = points.map(p=>p.z);
  return { selection:{kind:"wall",ref:wall}, bounds:{
    minx:Math.min(...x), maxx:Math.max(...x), minz:Math.min(...z), maxz:Math.max(...z),
  }};
}

/* The inside of a room, filled. */
export function roomShape(points, cls) {
  const shape = document.createElementNS(SVG, "polygon");
  shape.setAttribute("points", points.map(p => p.x + "," + p.z).join(" "));
  shape.setAttribute("class", cls);
  return shape;
}

export function wallFrame(points, label, pad = 40) {
  const map = document.createElementNS(SVG, "svg"), xs = points.map(p => p.x), zs = points.map(p => p.z);
  const x0 = Math.min(...xs) - pad, z0 = Math.min(...zs) - pad;
  map.setAttribute("viewBox", [x0, z0, Math.max(...xs) + pad - x0, Math.max(...zs) + pad - z0].join(" "));
  map.setAttribute("class", "wb-map");
  map.setAttribute("aria-label", label);
  return map;
}

/* The moved walls and those joined to them: pale where they stand, dashed
   where they would go, an arrow on one that moves without turning. Turned as
   the plan on screen is. */
export function movedWallsMap(shownState, plan, walls, label) {
  const angle = (shownState.planRot || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const turn = n => ({ ...n, x: n.x * cos - n.z * sin, z: n.x * sin + n.z * cos });
  const state = angle ? { ...shownState, nodes: shownState.nodes.map(turn) } : shownState;
  if (angle) plan = { ...plan, nodes: plan.nodes.map(n => ({ ...n, to: turn(n.to) })) };
  const to = new Map(plan.nodes.map(n => [n.index, n.to])), moved = new Set([...walls, ...plan.walls.map(w => w.id)]);
  const next = state.nodes.map((n, i) => to.get(i) || n);
  // An arc keeps its sweep when an end moves, as it does when the edit is applied.
  const solved = new Map(plan.walls.map(w => [w.id, w.to]));
  const after = w => {
    if (solved.get(w.id)) return solved.get(w.id);
    const arc = mayCurve(w) && wallCurveGeom(w, state.nodes), copy = arc?.kind === "arc" ? structuredClone(w) : w;
    if (copy !== w) carryWallArc(copy, next, arc);
    return copy;
  };
  const core = state.walls.filter(w => moved.has(w.id)), ends = new Set(core.flatMap(w => [w.a, w.b]));
  const near = state.walls.filter(w => ends.has(w.a) || ends.has(w.b));
  const map = wallFrame(core.flatMap(w => [...wallPoints(w, state.nodes), ...wallPoints(after(w), next)]), label, 60);
  map.setAttribute("role", "img");
  for (const w of near) map.append(wallRun(w, state.nodes, w.thickness, moved.has(w.id) ? "wb-exterior" : ""));
  for (const w of near) if (to.has(w.a) || to.has(w.b))
    map.append(wallRun(after(w), next, w.thickness / 2, "wb-next"));
  for (const w of core) {
    const shift = wallShift(w, state.nodes, next);
    if (!shift) continue;
    // Beside the middle, where the wall's name has its line.
    const size = Math.max(map.viewBox.baseVal.width, map.viewBox.baseVal.height * 2) / 60;
    const p = state.nodes[w.a], q = state.nodes[w.b], f = .5 + Math.min(.25, size * 3 / (Math.hypot(q.x - p.x, q.z - p.z) || 1));
    const beside = nodes => ({ x: nodes[w.a].x + (nodes[w.b].x - nodes[w.a].x) * f, z: nodes[w.a].z + (nodes[w.b].z - nodes[w.a].z) * f });
    map.append(arrow(beside(state.nodes), beside(next), size));
  }
  // Names stand away from the corner, each tied to its wall by a thin line.
  const box = map.viewBox.baseVal, size = Math.max(box.width, box.height * 2) / 34;
  const at = i => to.get(i) || state.nodes[i], mids = core.map(w => {
    const run = wallPoints(after(w), next), n = run.length >> 1, p = run.length > 2 ? run[n] : { x: (run[0].x + run[1].x) / 2, z: (run[0].z + run[1].z) / 2 };
    return { w, a: at(w.a), b: at(w.b), x: p.x, z: p.z };
  });
  const placed = [];
  for (const m of mids) {
    const L = Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z) || 1, nx = -(m.b.z - m.a.z) / L, nz = (m.b.x - m.a.x) / L;
    const spots = [2.2, 3.2, 4.4, 6].flatMap(k => [1, -1].map(side => ({ x: m.x + nx * side * size * k, z: m.z + nz * side * size * k })));
    const roomy = p => p.x > box.x + size * 1.6 && p.x < box.x + box.width - size * 1.6 && p.z > box.y + size && p.z < box.y + box.height - size;
    // Room for the letters: half a name wide, one line high, off walls and names.
    const clear = p => placed.every(q => Math.abs(p.x - q.x) > size * 3 || Math.abs(p.z - q.z) > size * 1.4) &&
      near.every(w => [state.nodes, null].every(nodes => Array.from({ length: 21 }, (_, n) => n / 20).every(f => {
        const a = nodes ? nodes[w.a] : at(w.a), b = nodes ? nodes[w.b] : at(w.b), reach = w.thickness / 2;
        return Math.abs(a.x + (b.x - a.x) * f - p.x) > size * 1.4 + reach || Math.abs(a.z + (b.z - a.z) * f - p.z) > size * .7 + reach;
      })));
    const spot = spots.find(p => roomy(p) && clear(p)) || spots.find(roomy) || spots[0], name = document.createElementNS(SVG, "text");
    placed.push(spot);
    map.append(wallLine(m, spot, 1.5, "wb-lead"));
    name.setAttribute("x", spot.x);
    name.setAttribute("y", spot.z + size / 3);
    name.setAttribute("font-size", size);
    name.textContent = "W" + m.w.id;
    map.append(name);
  }
  return map;
}

/** How far a wall moves without turning or changing length; null when it does either. */
export function wallShift(w, before, after) {
  const x = after[w.a].x - before[w.a].x, z = after[w.a].z - before[w.a].z;
  const same = Math.hypot(after[w.b].x - before[w.b].x - x, after[w.b].z - before[w.b].z - z) < 0.05;
  return same && Math.hypot(x, z) > 1e-9 ? { x, z } : null;
}

function arrow(a, b, size) {
  const g = document.createElementNS(SVG, "g"), L = Math.hypot(b.x - a.x, b.z - a.z), ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
  const head = document.createElementNS(SVG, "polygon"), reach = Math.min(size * 1.4, L);
  const back = { x: b.x - ux * reach, z: b.z - uz * reach };
  head.setAttribute("points", [[b.x, b.z], [back.x - uz * size * .7, back.z + ux * size * .7], [back.x + uz * size * .7, back.z - ux * size * .7]].join(" "));
  g.setAttribute("class", "wb-arrow");
  g.append(wallLine(a, back, size / 3), head);
  return g;
}

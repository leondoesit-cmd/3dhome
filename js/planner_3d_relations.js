// The plan's dimensions and relations as the 3D view draws them: which ones
// belong on screen, and each as lines on the floor with its labels. Pure: the
// painter (js/planner_3d.js) projects and draws the result. The shapes follow
// the plan's own (drawWallCons in js/plan2d/items.js).
import { S } from "./state.js";
import { jointBearing, wallGeom, wallPointAt } from "./geometry.js";
import { anchorNode, anchorPos, conCurrent, consForWall, sectorAngle } from "./wall_constraints.js";

const FLOOR = 2; // cm: just above the floor, where a tape would lie
const TURN = Math.PI * 2, RAD = Math.PI / 180;
const GLYPH = { parallel: "∥", perpendicular: "⊥", collinear: "—", equalLength: "=L", horizontal: "H", vertical: "V" };
const same = (a, b) => a != null && b != null && String(a) === String(b);
const degrees = v => (v == null ? "" : Math.round(v * 10) / 10 + "°");
const middle = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const wallMiddle = w => wallPointAt(w, wallGeom(w).L / 2);

function openingsOf(con) {
  return con.type === "openAlign" ? [con.a, con.b] : [con.opening, ...(con.openings || [])].filter(id => id != null);
}
/* An angle belongs to the two walls it lies between; every other relation to
   the walls the inspector lists it under. */
function wallRelations(ref) {
  const wall = ref && typeof ref === "object" ? ref : S.walls.find(w => same(w.id, ref));
  return consForWall(wall).filter(con => con.type !== "angle" || same(con.w1, wall.id) || same(con.w2, wall.id));
}

/* The model stays clear of drafting marks: a relation shows with the wall or
   opening it holds, or when it is itself selected or pointed at. */
export function shownRelations(sel = S.sel, hover = S.conHover) {
  const picked = con => same(hover, con.id) || sel?.kind === "con" && same(sel.ref?.id, con.id);
  const held = new Set(sel?.kind === "wall" ? wallRelations(sel.ref)
    : sel?.kind === "walls" ? (sel.refs || []).flatMap(wallRelations) : []);
  return (S.wallCons || []).filter(con => picked(con) || !con.off && (held.has(con) ||
    sel?.kind === "opening" && openingsOf(con).some(id => same(id, sel.ref?.id))));
}

// The point on a wall's face (or centreline) square across from `p`.
function footOn(wall, face, p) {
  const g = wallGeom(wall), along = (p.x - g.a.x) * g.ux + (p.z - g.a.z) * g.uz;
  const out = face === 1 || face === -1 ? face * (wall.thickness || 0) / 2 : 0;
  return { x: g.a.x + g.ux * along - g.uz * out, z: g.a.z + g.uz * along + g.ux * out };
}
const curved = w => !!(w.geometry || w.curve || w.bulge);
function wallSpan(w, from, to) {
  const n = curved(w) ? 16 : 1;
  return Array.from({ length: n + 1 }, (_, i) => wallPointAt(w, from + (to - from) * i / n));
}
const wallTrace = w => wallSpan(w, 0, wallGeom(w).L);
/* From an opening back to the finished face it is measured from: as long as
   the solver measures it, also after its wall was split at a new corner. */
function openingRun(con, o, host) {
  const run = Math.abs(conCurrent(con) ?? con.value), end = con.end === "b" ? 1 : -1, corner = S.nodes[con.cornerNode];
  if (curved(host)) {
    // the named corner decides: reversing a wall swaps its end letters
    const L = wallGeom(host).L, from = corner ? { [host.a]: 0, [host.b]: L }[con.cornerNode] : end > 0 ? L : 0;
    return wallSpan(host, from ?? o.s + end * run, o.s);
  }
  const p = wallPointAt(host, o.s), away = corner ? Math.hypot(corner.x - p.x, corner.z - p.z) : 0;
  if (!(away > 1e-6)) return wallSpan(host, o.s + end * run, o.s);
  return [{ x: p.x + (corner.x - p.x) / away * run, z: p.z + (corner.z - p.z) / away * run }, p];
}
function arc(p, from, sweep, radius) {
  const at = (t, r) => ({ x: p.x + Math.cos(from + sweep * t) * r, z: p.z + Math.sin(from + sweep * t) * r });
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / 0.15));
  return { line: Array.from({ length: steps + 1 }, (_, i) => at(i / steps, radius)), at: at(0.5, radius) };
}
// A corner's angle, through the side it measures, from wall to wall as built.
function sectorArc(sector, find, reach = 45) {
  const ni = sector && anchorNode(sector.joint), walls = [find.wall(sector?.w1), find.wall(sector?.w2)];
  const now = sectorAngle(sector);
  if (ni == null || now == null || !walls[0] || !walls[1]) return null;
  const [from, to] = walls.map(w => jointBearing(w, ni));
  const ccw = (((to - from) % TURN) + TURN) % TURN, named = now * RAD;
  const sweep = Math.abs(ccw - named) <= Math.abs(TURN - ccw - named) ? ccw : ccw - TURN;
  return arc(S.nodes[ni], from, sweep, Math.max(12, Math.min(reach, ...walls.map(w => wallGeom(w).L * 0.6))));
}

function shape(con, find, length) {
  const lines = [], tags = [], tag = (at, text) => tags.push({ at, text });
  const wall = find.wall(con.wall), ref = find.wall(con.ref);
  const a = con.a?.k ? anchorPos(con.a) : null, b = con.b?.k ? anchorPos(con.b) : null, value = Math.abs(con.value); // the sign is only the side
  switch (con.type) {
    case "offset": {
      if (!wall || !ref) break;
      const g = wallGeom(ref), m = middle(wallGeom(wall).a, wallGeom(wall).b), out = con.wallFace === 1 || con.wallFace === -1 ? con.wallFace * (wall.thickness || 0) / 2 : 0;
      const from = footOn(ref, con.refFace, m), to = { x: m.x - g.uz * out, z: m.z + g.ux * out };
      lines.push([from, to]); tag(middle(from, to), length(value));
      break;
    }
    case "pointWallDist": {
      const p = anchorPos(con.point);
      if (!p || !ref) break;
      const foot = footOn(ref, con.refFace, p);
      lines.push([p, foot]); tag(middle(p, foot), length(value));
      break;
    }
    case "angle": case "equalAngle": {
      const sectors = con.type === "angle" ? [con] : [con.referenceAngle, con.drivenAngle];
      sectors.forEach((sector, i) => {
        const mark = sectorArc(sector, find, 45 + i * 10);
        if (mark) { lines.push(mark.line); tag(mark.at, con.type === "angle" ? degrees(con.value) : con.report ? degrees(sectorAngle(sector)) : "="); }
      });
      break;
    }
    case "wallAngle": {
      if (!wall || !ref) break;
      // a short ray along the reference wall, and the turn from it to this one
      const p = wallMiddle(wall), from = wallGeom(ref).ang, mark = arc(p, from, con.value * RAD, 45);
      lines.push([p, { x: p.x + Math.cos(from) * 60, z: p.z + Math.sin(from) * 60 }], mark.line); tag(mark.at, degrees(con.value));
      break;
    }
    case "axisDistX": case "axisDistZ": {
      if (!a || !b) break;
      const x = con.type === "axisDistX", turn = x ? { x: b.x, z: a.z } : { x: a.x, z: b.z };
      lines.push([a, turn, b]); tag(middle(a, turn), (x ? "ΔX " : "ΔZ ") + length(value));
      break;
    }
    case "dist": case "alignX": case "alignZ": case "coincident": case "symmetric": {
      if (!a || !b) break;
      lines.push([a, b]);
      tag(middle(a, b), { dist: length(value), alignX: "X=", alignZ: "Z=", coincident: "⊙", symmetric: "⇄" }[con.type]);
      const axis = con.type === "symmetric" && find.wall(con.axis?.id);
      if (axis) {
        const g = wallGeom(axis), m = middle(g.a, g.b), half = Math.max(g.L, 120) / 2, perp = con.axis.k === "perp";
        const dx = (perp ? -g.uz : g.ux) * half, dz = (perp ? g.ux : g.uz) * half;
        lines.push([{ x: m.x - dx, z: m.z - dz }, { x: m.x + dx, z: m.z + dz }]);
      }
      break;
    }
    case "fixed":
      if (a) { lines.push(arc(a, 0, TURN, 10).line); tag(a, "●"); }
      break;
    case "midpoint": case "pointOnLine": {
      const p = anchorPos(con.point);
      if (p && ref) { lines.push(wallTrace(ref)); tag(p, con.type === "midpoint" ? "△" : "─○"); }
      break;
    }
    case "openCentre": case "openDist": {
      const o = find.opening(con.opening), host = o && find.wall(o.wall);
      if (!host) break;
      if (con.type === "openCentre") { lines.push(wallTrace(host)); tag(wallPointAt(host, o.s), "C"); break; }
      const line = openingRun(con, o, host);
      lines.push(line); tag(line.length > 2 ? line[line.length >> 1] : middle(line[0], line[1]), length(value));
      break;
    }
    case "openAlign": case "openSpacing": {
      const at = openingsOf(con).map(id => {
        const o = find.opening(id), host = o && find.wall(o.wall);
        return host && wallPointAt(host, o.s);
      }).filter(Boolean);
      if (at.length < 2) break;
      lines.push(at);
      if (con.type === "openAlign") tag(middle(at[0], at[1]), con.axis === "z" ? "Z=" : "X=");
      else tag(at[at.length >> 1], "= =");
      break;
    }
    case "equalSpacing": case "equalLengthSet": {
      const walls = (con.walls || []).map(find.wall).filter(Boolean), at = walls.map(wallMiddle);
      if (!at.length) break;
      if (con.type === "equalSpacing") { lines.push(at); tag(at[at.length >> 1], "= ="); }
      else walls.forEach((w, i) => { lines.push(wallTrace(w)); tag(at[i], "=L"); });
      break;
    }
    default: // two walls held to each other, or one to the plan's axes
      for (const w of [wall, ref]) if (w) lines.push(wallTrace(w));
      if (wall) tag(wallMiddle(wall), GLYPH[con.type] || "↔");
  }
  return { lines, tags };
}

/* { lines: [[point]], tags: [{ at, text }] } or null, all on the floor. `find`
   looks up walls and openings by id; `length` writes a length with its unit. */
export function relationMark(con, find, length) {
  const { lines, tags } = shape(con, find, length), down = p => ({ x: p.x, y: FLOOR, z: p.z });
  if (!tags.length) return null;
  return { lines: lines.map(line => line.map(down)), tags: tags.map(t => ({ at: down(t.at), text: t.text })) };
}

/* The label under (x, y): the one painted there, else the nearest within a
   finger's reach. `hits` are drawn boxes { x, y, w }, centred, 22 px high. */
export function tagAt(hits, x, y) {
  let best = null, least = Infinity;
  for (const h of hits) {
    const dx = Math.max(0, Math.abs(h.x - x) - h.w / 2), dy = Math.max(0, Math.abs(h.y - y) - 11);
    if (Math.abs(h.x - x) > Math.max(14, h.w / 2 + 2) || dy > 3) continue;
    const gap = Math.hypot(dx, dy) * 1000 + Math.hypot(h.x - x, h.y - y);
    if (gap < least) { least = gap; best = h; }
  }
  return best;
}

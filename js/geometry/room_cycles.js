/* Room boundaries and half-edge traversal, split out of js/geometry.js. It
   shares the editor's state through live imports from ../geometry.js. */
import { WALL_H, WALL_T } from "../state.js";
import { S } from "../wall_context.js";
import { arcIncludesAngle, mayCurve, pointAtWall, wallCurveGeom } from "../wall_curves.js";
import { wallPhase } from "../wall_types.js";
import { wallAxisNodes } from "../geometry.js";
import { polygonDifferenceArea } from "../polygon_area.js";

// Older projects can identify a room by the other wall of a parallel pair.
// Preserve that exact boundary when the remaining walls identify one face.
function preserveSavedBoundaries(rooms, saved, pool, nodes, state) {
  const known = new Set(saved);
  const walls = new Map(pool.map(w => [String(w.id), w]));
  const pairs = new Map();
  for (const w of pool) {
    const pair = Math.min(w.a,w.b) + "_" + Math.max(w.a,w.b);
    if (!pairs.has(pair)) pairs.set(pair, []);
    pairs.get(pair).push(w);
  }
  for (const group of pairs.values()) {
    if (group.length < 2 || !group.some(mayCurve)) continue;
    for (const [i, room] of rooms.entries()) {
      if (known.has(room.key)) continue;
      const ids = room.key.split(",");
      const from = group.find(w => ids.includes(String(w.id)));
      if (!from) continue;
      for (const other of group) {
        if (other === from) continue;
        // The older two-wall rule also covers an arc beside a straight
        // wall. With more than two, only equivalent arcs may substitute.
        if (group.length > 2 && !sameArc(from, other, nodes)) continue;
        const alternate = ids.map(id => id === String(from.id) ? other.id : id).sort((a,b) => a-b).join(",");
        if (!known.has(alternate) || rooms.some(r => r.key === alternate)) continue;
        const boundary = alternate.split(",").map(id => walls.get(id));
        const exact = roomCyclesOf(boundary, nodes, state).find(r => r.key === alternate);
        if (exact) {
          rooms[i] = exact;
          break;
        }
      }
    }
  }
}

/* Where a face-located wall meets the next one, their two axes pass the shared
   node on different sides. The corner of the room is where the axes cross, not
   the short diagonal between their ends. Null where there is nothing to do:
   both on the centreline, a curve, or walls in one line (a real step). */
function faceCorners(edges, nodes, state) {
  function line(e) {
    var axis = wallAxisNodes(e.w, nodes, state), g = axis && wallCurveGeom(e.w, axis);
    return g && g.kind !== "arc" ? { off: axis !== nodes, x: g.a.x, z: g.a.z, ux: g.ux, uz: g.uz } : null;
  }
  var lines = edges.map(line);
  return lines.map(function (q, i) {
    var p = lines[(i + lines.length - 1) % lines.length], node = nodes[edges[i].f];
    if (!p || !q || !(p.off || q.off)) return null;
    var cross = p.ux * q.uz - p.uz * q.ux;
    if (Math.abs(cross) < 0.05) return null;
    var t = ((q.x - p.x) * q.uz - (q.z - p.z) * q.ux) / cross, x = p.x + p.ux * t, z = p.z + p.uz * t;
    var most = 3 * Math.max(edges[i].w.thickness || 0, WALL_T); // a needle corner keeps its cap
    return Math.hypot(x - node.x, z - node.z) <= most ? { x: x, z: z } : null;
  });
}

// An unsplit crossing can put the same two arms in opposite orders at
// their ends. Preserve the saved chord topology for that crossing alone.
function crossesJoinedArm(arc, edge, arm, nodes) {
  if (arm.turn || edge.t === arm.t) return false;
  const a = nodes[edge.f], b = nodes[arm.t];
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = 2 * ((arc.center.x - a.x) * dx + (arc.center.z - a.z) * dz) / (dx * dx + dz * dz);
  if (!(t > 1e-8 && t < 1 - 1e-8)) return false;
  return arcIncludesAngle(arc, Math.atan2(a.z + t * dz - arc.center.z, a.x + t * dx - arc.center.x));
}

function arcTurn(wall, nodes) {
  const curve = mayCurve(wall) && wallCurveGeom(wall, nodes);
  return curve?.kind === "arc" ? curve.sweep * (wall.a < wall.b ? 1 : -1) : 0;
}

function sameArc(a, b, nodes) {
  const sweep = arcTurn(a,nodes);
  // Centre-based and bulge-based descriptions can differ by a few ulps.
  return sweep !== 0 && Math.abs(sweep - arcTurn(b,nodes)) <= 8 * Number.EPSILON;
}

// Use the reference lines, just as the face walk does. A shared endpoint
// alone is a junction, even when the two walls lie on the same line.
function overlap(w, other, nodes) {
  const a = nodes[w.a], b = nodes[w.b];
  if (!a || !b || arcTurn(w,nodes) || arcTurn(other,nodes)) return false;
  const length = Math.hypot(b.x-a.x,b.z-a.z);
  if (!length) return false;
  const ux = (b.x-a.x)/length, uz = (b.z-a.z)/length;
  const ends = [nodes[other.a], nodes[other.b]];
  if (ends.some(p => !p || Math.abs((p.x-a.x)*uz-(p.z-a.z)*ux)>0.5)) return false;
  const [lo,hi] = ends.map(p => (p.x-a.x)*ux+(p.z-a.z)*uz).sort((x,y)=>x-y);
  return Math.min(length,hi)-Math.max(0,lo)>0.5;
}

export function hasStandingOverlap(w, walls, nodes) {
  return walls.some(other => other !== w && wallPhase(other) !== "demolition" && overlap(w,other,nodes));
}

// Cut both lines at the same existing corners. Only the uncovered pieces of
// the demolition wall enter the walk. Each piece retains its saved wall ID.
function roomEdges(walls, nodes) {
  const old = walls.filter(w => wallPhase(w) === "demolition");
  if (!old.length) return walls;
  const standing = walls.filter(w => wallPhase(w) !== "demolition");
  const cuts = new Map(), covered = new Map();
  function station(w, i) {
    const a = nodes[w.a], b = nodes[w.b], p = nodes[i];
    return ((p.x-a.x)*(b.x-a.x)+(p.z-a.z)*(b.z-a.z))/Math.hypot(b.x-a.x,b.z-a.z);
  }
  function divide(w, other) {
    if (!cuts.has(w)) cuts.set(w,new Set([w.a,w.b]));
    const length = station(w,w.b);
    const ends = [other.a,other.b].map(i => {
      const s = station(w,i);
      if (s>0.5 && s<length-0.5) cuts.get(w).add(i);
      return s;
    });
    return [Math.min(...ends),Math.max(...ends)];
  }
  for (const w of old) {
    for (const other of standing) {
      if (!overlap(w,other,nodes)) continue;
      if (!covered.has(w)) covered.set(w,[]);
      covered.get(w).push(divide(w,other));
      divide(other,w);
    }
  }
  if (!cuts.size) return walls;
  return walls.flatMap(w => {
    if (!cuts.has(w)) return [w];
    const points = [...cuts.get(w)].sort((a,b)=>station(w,a)-station(w,b));
    const pieces = [];
    for (let i=1; i<points.length; i++) {
      const a = points[i-1], b = points[i];
      const start = station(w,a), end = station(w,b);
      if (end-start<=0.5) continue;
      const middle = (start+end)/2;
      if (covered.get(w)?.some(([lo,hi])=>lo<=middle && middle<=hi)) continue;
      pieces.push({...w,a,b});
    }
    return pieces;
  });
}

// The reverse walk around a disconnected component outlines its outside,
// even when partitions divide it into several rooms. Only its immediate
// container loses this floor. Keep the saved boundary, key and centroid.
function attachFloorHoles(rooms, outside) {
  if (rooms.length < 2) return rooms;
  const boxes = rooms.map(({pts}) => {
    const x = pts.map(p=>p.x), z = pts.map(p=>p.z);
    return [Math.min(...x),Math.max(...x),Math.min(...z),Math.max(...z)];
  });
  for (const {pts,area,indices,ids} of outside) {
    let owner;
    for (const [i,room] of rooms.entries()) {
      if (room.area <= area || owner && owner.area <= room.area) continue;
      const [l,r,t,b] = boxes[i];
      if (pts.some(p=>p.x<=l || p.x>=r || p.z<=t || p.z>=b)) continue;
      if (polygonDifferenceArea([pts],[room.pts]) === 0) owner = room;
    }
    if (owner) {
      (owner.holes ||= []).push(pts);
      (owner.holeNodes ||= []).push(indices);
      (owner.holeWallIds ||= []).push(ids);
    }
  }
  return rooms;
}

export function roomCyclesOf(walls, nodes = S.nodes, state = S, savedKeys = []) {
  var he = [], boundaries = new Map();
  const edges = roomEdges(walls, nodes);
  const saved = edges === walls ? null : new Set(walls);
  edges.forEach(function (w) {
    // A coincident straight wall encloses no extra space. Keep the first
    // boundary ID, but allow distinct arcs between the same two nodes.
    if (w.a === w.b) return;
    const pair = w.a < w.b ? w.a + "_" + w.b : w.b + "_" + w.a;
    const sweep = arcTurn(w,nodes);
    const shapes = boundaries.get(pair) || [];
    if (shapes.some(value => value === sweep ||
      (value && sweep && Math.abs(value - sweep) <= 8 * Number.EPSILON))) return;
    shapes.push(sweep);
    boundaries.set(pair,shapes);
    // A circular arc turns through half its sweep between the initial
    // tangent and the chord. Traversing it backwards reverses the sweep.
    const turn = (w.a < w.b ? sweep : -sweep) / 2;
    he.push({ f: w.a, t: w.b, w: w, turn });
    he.push({ f: w.b, t: w.a, w: w, turn: -turn });
  });
  var out = {};
  he.forEach(function (e, i) {
    const key = e.f;
    (out[key] = out[key] || []).push(i);
  });
  for (const edge of he) {
    if (!edge.turn) continue;
    const arms = out[edge.f];
    if (arms.some(i => he[i] !== edge && he[i].t === edge.t)) continue;
    const arc = wallCurveGeom(edge.w, nodes);
    if (arms.some(i => crossesJoinedArm(arc, edge, he[i], nodes))) edge.turn = 0;
  }
  function ang(i) {
    var e = he[i],
      a = nodes[e.f],
      b = nodes[e.t];
    const chord = Math.atan2(b.z - a.z, b.x - a.x);
    const tangent = chord - e.turn;
    return Math.atan2(Math.sin(tangent), Math.cos(tangent));
  }
  for (var v in out)
    out[v].sort(function (p, q) {
      return ang(p) - ang(q) || he[p].turn - he[q].turn || he[p].t - he[q].t ||
        String(he[p].w.id).localeCompare(String(he[q].w.id));
    });
  function nxt(i) {
    // Each forward edge is immediately followed by its own reverse.
    var e = he[i], tw = i ^ 1;
    var arr = out[e.t],
      k = arr.indexOf(tw);
    return arr[(k - 1 + arr.length) % arr.length];
  }
  const outside = [];
  var seen = new Array(he.length).fill(false),
    rooms = [];
  for (var s = 0; s < he.length; s++) {
    if (seen[s]) continue;
    var cyc = [],
      i = s;
    while (!seen[i]) {
      seen[i] = true;
      cyc.push(i);
      i = nxt(i);
      if (i === s) break;
    }
    if (i !== s || cyc.length < 3) continue;
    // A tree walks back along every arm. Offset faces can leave a small
    // polygon at its corners even though no boundary closes.
    const walked = new Set(cyc);
    if (cyc.every(k=>walked.has(k^1))) continue;
    var pts = [], corners = faceCorners(cyc.map(function (k) { return he[k]; }), nodes, state);
    cyc.forEach(function (k, at) {
      var edge = he[k], axis = wallAxisNodes(edge.w, nodes, state), g = wallCurveGeom(edge.w, axis);
      if (!g) return;
      var steps = g.kind === "arc"
        ? Math.max(4, Math.ceil(Math.abs(g.sweep) / (Math.PI / 18)))
        : 1;
      /* Both ends of every edge, not just the one it starts at: consecutive
         walls share a NODE, but a wall hung on its face has its own line half a
         thickness off that node, so the two lines meet in a small step rather
         than a point. Sampling only the start point cut every such corner off
         the room. On the centreline the two samples are the same corner twice,
         which the shoelace and the point-in-polygon test both ignore. */
      for (var si = 0; si <= steps; si++) {
        var t = si / steps,
          ss = edge.f === edge.w.a ? g.L * t : g.L * (1 - t),
          // the wall's OWN line, so a room bounded by face-located walls is the
          // room those walls actually enclose (area, floor, cost all follow)
          p = pointAtWall(edge.w, ss, axis);
        if (!p) continue;
        p = (si === 0 && corners[at]) || (si === steps && corners[(at + 1) % cyc.length]) || p;
        // ...so the duplicate has to be dropped, or a plain rectangle would
        // report eight corners and everything counting them (roomRect, the
        // fillet tools) would stop recognising it
        var last = pts[pts.length - 1];
        if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.z - p.z) < 0.01)
          continue;
        pts.push({ x: p.x, z: p.z });
      }
    });
    // the cycle closes on itself, so the last sample repeats the first
    while (pts.length > 2) {
      var f = pts[0], l = pts[pts.length - 1];
      if (Math.abs(f.x - l.x) > 0.01 || Math.abs(f.z - l.z) > 0.01) break;
      pts.pop();
    }
    var A2 = 0,
      j;
    for (j = 0; j < pts.length; j++) {
      var p = pts[j],
        q = pts[(j + 1) % pts.length];
      A2 += p.x * q.z - q.x * p.z;
    }
    if (A2 < -50) outside.push({pts,area:-A2/2,indices:cyc.map(k=>he[k].f),ids:cyc.map(k=>String(he[k].w.id))});
    if (A2 > 50) {
      var A = A2 / 2,
        cx = 0,
        cz = 0,
        ch = 0,
        wids = [],
        nidx = cyc.map(function (k) {
          return he[k].f;
        });
      // A walk can use several virtual pieces of the same wall. Count
      // each direction once across those pieces, retaining both on a spur.
      const directions = new Map();
      cyc.forEach(function (k) {
        const {w,f} = he[k];
        ch = Math.max(ch, w.height);
        if (saved && !saved.has(w)) {
          const direction = f === w.a ? 1 : 2;
          const seen = directions.get(w.id) || 0;
          if (seen & direction) return;
          directions.set(w.id, seen | direction);
        }
        wids.push(w.id);
      });
      for (j = 0; j < pts.length; j++) {
        var p = pts[j],
          q = pts[(j + 1) % pts.length],
          cr = p.x * q.z - q.x * p.z;
        cx += (p.x + q.x) * cr;
        cz += (p.z + q.z) * cr;
      }
      cx /= 6 * A;
      cz /= 6 * A;
      var key = wids
        .sort(function (a, b) {
          return a - b;
        })
        .join(",");
      rooms.push({
        pts: pts,
        area: A,
        cx: cx,
        cz: cz,
        ceilH: ch || WALL_H,
        key: key,
        nidx: nidx,
        edgeIds: cyc.map(k => String(he[k].w.id)),
      });
    }
  }
  if (savedKeys.length) preserveSavedBoundaries(rooms, savedKeys, walls, nodes, state);
  return attachFloorHoles(rooms, outside);
}

export function savedRoomKeys(scene) {
  const keys = Object.keys(scene.roomMeta || {});
  for (const c of scene.roomCons || []) if (!c.roomReview) keys.push(c.room);
  return keys;
}

export function sceneCycles(scene, walls = scene.walls) {
  return roomCyclesOf(walls, scene.nodes, scene, savedRoomKeys(scene));
}

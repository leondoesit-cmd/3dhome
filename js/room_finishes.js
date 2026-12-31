import { boundaryWallAt, roomBoundaries } from "./geometry/room_boundary.js";
/* Skirting boards and cornices, per room: the settings (S.roomMeta[key]
   .skirting / .cornice), the wall faces a room actually shows, the runs left
   between the openings, and the moulding swept along them with mitred corners.
   Plain data in and out (arrays, no three.js), so Node tests can check it;
   js/view3d/room_finishes3d.js turns the result into meshes.

   A room without settings keeps the plain automatic baseboard the wall builder
   has always drawn. A face with settings suppresses it and brings its own. */
import { S, WALL_H } from "./state.js";
import { detectRooms, wallById, wallGeom, wallPointAt, wallTangentAt } from "./geometry.js";
import { normalizeWallKind, normalizeWallProfile, verticalSegments } from "./wall_curves.js";
import { wallLayerBands, wallTypeById } from "./wall_types.js";
import { frameSpec } from "./view3d/backdrop.js";
import { CORNICE_PROFILES, SKIRTING_PROFILES, cornicePath, profileDepth, skirtingPath } from "./room_trim_profiles.js";
import { ceilingEdgeDrop } from "./room_ceiling.js";
import { faceHasPaper, faceSheen } from "./wall_face_finish.js";

const num = (v, fallback, lo, hi) => {
  const n = v == null || v === "" ? NaN : Number(v);
  return Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : fallback));
};
const finish = src => ({
  color: Number.isInteger(src.color) ? src.color : null,
  tex: typeof src.tex === "string" && src.tex ? src.tex : null,
  scale: num(src.scale, 0, 0, 1000) || null,
});

/* null: the automatic baseboard. {on:false}: bare walls. */
export function skirtingOf(meta) {
  const src = meta?.skirting;
  if (!src || typeof src !== "object") return null;
  const profile = SKIRTING_PROFILES[src.profile] ? src.profile : "square";
  return { on: src.on !== false, profile, height: num(src.height, SKIRTING_PROFILES[profile].height, 3, 60), ...finish(src) };
}
export function corniceOf(meta) {
  const src = meta?.cornice;
  if (!src || typeof src !== "object") return null;
  const profile = CORNICE_PROFILES[src.profile] ? src.profile : "cove";
  return { on: src.on !== false, profile, height: num(src.height, CORNICE_PROFILES[profile].height, 2, 40), ...finish(src) };
}

/* Which side of the wall line is its +1 face: (-uz, ux) of a→b. */
export function faceOffset(w, side) {
  const bands = wallLayerBands(w, S);
  if (!bands.length) return side * (w.thickness || 0) / 2;
  return side > 0 ? Math.max(...bands.map(b => b.end)) : Math.min(...bands.map(b => b.start));
}

const wallsOfRooms = new WeakMap(); // detectRooms() list → wall id → [{room, index}]
function roomWallIndex(rooms) {
  let index = wallsOfRooms.get(rooms);
  if (index) return index;
  index = new Map();
  const byId = new Map(S.walls.map(w => [String(w.id), w]));
  rooms.forEach(room => {
    for (const loop of roomBoundaries(room)) {
      loop.nidx?.forEach((from, k) => {
        const w = boundaryWallAt(loop, k, id => byId.get(id));
        if (!w) return;
        if (!index.has(w.id)) index.set(w.id, []);
        index.get(w.id).push({ room, index: k, forward: w.a === from, loop });
      });
    }
  });
  wallsOfRooms.set(rooms, index);
  return index;
}

/* The rooms on a wall's two faces: [{room, index, forward, side}]. */
export function wallRoomFaces(w, rooms = detectRooms()) {
  // interior lies along (-uz, ux) of the direction the outline is walked in
  return (roomWallIndex(rooms).get(w.id) || []).map(f => ({ ...f, side: f.forward ? 1 : -1 }));
}

function rawEdge(room, k, loop) {
  const from = loop.nidx[k];
  const w = boundaryWallAt(loop, k, wallById);
  const g = w && wallGeom(w);
  if (!g || !(g.L > 0.5)) return null;
  const forward = w.a === from, side = forward ? 1 : -1, off = faceOffset(w, side);
  const steps = g.kind === "arc" ? Math.max(4, Math.ceil(Math.abs(g.curve.sweep) / (Math.PI / 24))) : 1;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const s = g.L * (forward ? i : steps - i) / steps;
    const p = g.kind === "arc" ? wallPointAt(w, s) : { x: g.a.x + g.ux * s, z: g.a.z + g.uz * s };
    const t = g.kind === "arc" ? wallTangentAt(w, s) : { x: g.ux, z: g.uz };
    if (!p || !t) return null;
    const q = side;
    pts.push({ s, x: p.x - t.z * off, z: p.z + t.x * off, tx: t.x * q, tz: t.z * q, nx: -t.z * q, nz: t.x * q });
  }
  return { room, wall: w, side, forward, curved: g.kind === "arc", length: g.L, pts };
}

/* Corner of two faces and the direction a point at depth 1 off both sits in. */
function corner(e, f) {
  const p = e.pts.at(-1), q = f.pts[0], cross = p.tx * q.tz - p.tz * q.tx;
  if (Math.abs(cross) < 0.03) return null; // straight on: each keeps its own end
  const k = ((q.x - p.x) * q.tz - (q.z - p.z) * q.tx) / cross;
  const x = p.x + p.tx * k, z = p.z + p.tz * k;
  // m·n1 = 1 and m·n2 = 1
  const mx = (q.nz - p.nz) / (p.nx * q.nz - p.nz * q.nx), mz = (p.nx - q.nx) / (p.nx * q.nz - p.nz * q.nx);
  if (Math.hypot(mx, mz) > 6 || Math.abs(k) > 4 * Math.max(10, Math.abs(faceOffset(e.wall, e.side)) + Math.abs(faceOffset(f.wall, f.side)))) return null;
  return { x, z, mx, mz };
}

/* One wall face of a room, end to end between its corners. pts run the way the
   room outline runs; each has the wall station s, the inward normal and the
   mitre vector (mx, mz). A point d off the face there is p + m·d. */
export function roomEdge(room, k, loop = roomBoundaries(room)[0]) {
  const n = loop.nidx.length, e = rawEdge(room, k, loop);
  if (!e) return null;
  const pts = e.pts.map(p => ({ ...p, mx: p.nx, mz: p.nz }));
  for (const [at, other, make] of [[0, rawEdge(room, (k + n - 1) % n, loop), o => corner(o, e)], [pts.length - 1, rawEdge(room, (k + 1) % n, loop), o => corner(e, o)]]) {
    const c = other && other.wall !== e.wall && make(other);
    if (!c) continue;
    const p = pts[at], move = (c.x - p.x) * p.tx + (c.z - p.z) * p.tz;
    pts[at] = { ...p, ...c, s: p.s + move * e.side };
  }
  return { ...e, pts };
}

export function roomEdges(room) {
  return (room.nidx || []).map((_, k) => roomEdge(room, k)).filter(Boolean);
}

/* The room's clear outline, face to face. */
export function roomInnerOutline(room) {
  const out = [];
  roomEdges(room).forEach(e => e.pts.forEach(p => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.05) out.push({ x: p.x, z: p.z });
  }));
  while (out.length > 2 && Math.hypot(out[0].x - out.at(-1).x, out[0].z - out.at(-1).z) <= 0.05) out.pop();
  return out;
}

const mix = (a, b, t) => {
  const r = {};
  for (const key of ["s", "x", "z", "tx", "tz", "nx", "nz"]) r[key] = a[key] + (b[key] - a[key]) * t;
  r.mx = r.nx; r.mz = r.nz;
  return r;
};

/* Pieces of a face left once the station intervals `cuts` are taken out. A cut
   end is square; an end left whole keeps its mitre. */
export function edgeRuns(edge, cuts) {
  const up = edge.pts[0].s <= edge.pts.at(-1).s, dir = up ? 1 : -1;
  const lo = Math.min(edge.pts[0].s, edge.pts.at(-1).s), hi = Math.max(edge.pts[0].s, edge.pts.at(-1).s);
  const free = [];
  let at = lo;
  cuts.map(c => [Math.max(lo, c[0]), Math.min(hi, c[1])]).filter(c => c[1] > c[0]).sort((a, b) => a[0] - b[0]).forEach(c => {
    if (c[0] - at > 0.2) free.push([at, c[0]]);
    at = Math.max(at, c[1]);
  });
  if (hi - at > 0.2) free.push([at, hi]);
  if (!up) free.reverse();
  return free.map(([a, b]) => {
    const from = up ? a : b, to = up ? b : a, run = [];
    for (let i = 0; i + 1 < edge.pts.length; i++) {
      const p = edge.pts[i], q = edge.pts[i + 1], span = (q.s - p.s) * dir;
      if (!(span > 1e-9)) continue;
      const t0 = Math.max(0, (from - p.s) * dir / span), t1 = Math.min(1, (to - p.s) * dir / span);
      if (t1 - t0 < 1e-9) continue;
      if (!run.length) run.push(t0 < 1e-6 ? p : mix(p, q, t0));
      run.push(t1 > 1 - 1e-6 ? q : mix(p, q, t1));
    }
    return run;
  }).filter(r => r.length > 1);
}

/* Station intervals the openings of a wall take between two heights. */
export function openingCuts(w, y0, y1, openings = S.openings) {
  const L = wallGeom(w).L, out = [];
  openings.forEach(o => {
    if (o.wall !== w.id) return;
    const sill = o.type === "window" ? o.sill || 0 : 0;
    if (sill >= y1 - 0.01 || sill + o.height <= y0 + 0.01) return;
    const s = Math.max(o.width / 2, Math.min(L - o.width / 2, o.s)), half = o.width / 2 + frameSpec(o).jamb;
    out.push([s - half, s + half]);
  });
  return out;
}

/* ---- meshes as growing arrays ---- */
export const newBuffer = () => ({ pos: [], nrm: [], uv: [] });

export function pushQuad(buf, a, b, c, d, na, nd, uvs) {
  // wind it to face its normal, whichever way the path was walked
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
  let x = uy * wz - uz * wy + wy * vz - wz * vy, y = uz * wx - ux * wz + wz * vx - wx * vz, z = ux * wy - uy * wx + wx * vy - wy * vx;
  const flip = x * na[0] + y * na[1] + z * na[2] < 0;
  const p = [a, b, c, d], n = [na, na, nd, nd];
  for (const i of flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) {
    buf.pos.push(...p[i]); buf.nrm.push(...n[i]); buf.uv.push(...uvs[i]);
  }
}

/* Face normals of a profile path, the outside on its right; neighbouring
   facets of one curve share theirs, a real edge keeps two. */
function pathNormals(path) {
  const flat = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const dd = path[i + 1].d - path[i].d, dy = path[i + 1].y - path[i].y, l = Math.hypot(dd, dy) || 1;
    flat.push([dy / l, -dd / l]);
  }
  const blend = (a, b) => {
    if (!a || !b || a[0] * b[0] + a[1] * b[1] < 0.8) return null;
    const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y);
    return [x / l, y / l];
  };
  return flat.map((n, i) => [blend(flat[i - 1], n) || n, blend(n, flat[i + 1]) || n]);
}

/* Sweep a profile along a run. y0: what profile height 0 stands on. */
export function sweepRun(buf, run, path, y0, { caps = true, closed = false } = {}) {
  const normals = pathNormals(path), lengths = [0];
  for (let j = 1; j < path.length; j++) lengths.push(lengths[j - 1] + Math.hypot(path[j].d - path[j - 1].d, path[j].y - path[j - 1].y));
  const at = (p, q) => [p.x + p.mx * q.d, y0 + q.y, p.z + p.mz * q.d];
  let along = 0;
  const n = closed ? run.length : run.length - 1;
  for (let i = 0; i < n; i++) {
    const p = run[i], q = run[(i + 1) % run.length], len = Math.hypot(q.x - p.x, q.z - p.z);
    if (len < 1e-6) continue;
    const ux = (q.x - p.x) / len, uz = (q.z - p.z) / len, nx = -uz, nz = ux;
    // texture along the run is measured on the piece itself, so mitres match
    const u = (r, d) => along + (r.x + r.mx * d - p.x) * ux + (r.z + r.mz * d - p.z) * uz;
    for (let j = 0; j + 1 < path.length; j++) {
      const a = path[j], b = path[j + 1];
      if (Math.hypot(a.d - b.d, a.y - b.y) < 1e-6) continue;
      const [lo, hi] = normals[j];
      pushQuad(buf, at(p, a), at(q, a), at(q, b), at(p, b), [nx * lo[0], lo[1], nz * lo[0]], [nx * hi[0], hi[1], nz * hi[0]],
        [[u(p, a.d), lengths[j]], [u(q, a.d), lengths[j]], [u(q, b.d), lengths[j + 1]], [u(p, b.d), lengths[j + 1]]]);
    }
    along += len;
  }
  if (caps && !closed) for (const [p, r] of [[run[0], run[1]], [run.at(-1), run.at(-2)]]) {
    const len = Math.hypot(r.x - p.x, r.z - p.z) || 1, out = [(p.x - r.x) / len, 0, (p.z - r.z) / len];
    for (let j = 0; j + 1 < path.length; j++) {
      const a = path[j], b = path[j + 1];
      if (b.y - a.y < 1e-6) continue;
      pushQuad(buf, at(p, { d: 0, y: a.y }), at(p, a), at(p, b), at(p, { d: 0, y: b.y }), out, out, [[0, a.y], [a.d, a.y], [b.d, b.y], [0, b.y]]);
    }
  }
}

const runLength = run => run.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - run[i - 1].x, p.z - run[i - 1].z) : 0, 0);

/* A wall with a sloped top or no full-height body has no level line for a
   cornice, and a railing has nothing to fix a board to. */
function takesTrim(w, kind, ceilH) {
  const type = normalizeWallKind(w);
  if (type === "roomDivider" || type === "railing" || ["demolition", "demolish"].includes(w.phase)) return false;
  const solid = verticalSegments(w, id => wallTypeById(S, id)).filter(p => p.solid);
  if (kind === "skirting") return solid.some(p => p.bottom <= 0.01);
  return type === "normal" && !normalizeWallProfile(w).length && w.height >= ceilH - 1;
}

/* What a wall carries for the rooms on its faces: the moulding runs, and which
   faces no longer want the automatic baseboard. */
export function wallTrims(w, rooms = detectRooms()) {
  const out = { trims: [], own: { 1: false, "-1": false } };
  for (const face of wallRoomFaces(w, rooms)) {
    const meta = S.roomMeta?.[face.room.key], skirting = skirtingOf(meta), cornice = corniceOf(meta);
    if (skirting) out.own[face.side] = true;
    if (!skirting?.on && !cornice?.on) continue;
    const ceilH = face.room.ceilH || WALL_H, edge = roomEdge(face.room, face.index, face.loop);
    if (!edge) continue;
    if (skirting?.on && takesTrim(w, "skirting", ceilH)) {
      const path = skirtingPath(skirting.profile, skirting.height);
      out.trims.push({ kind: "skirting", room: face.room.key, side: face.side, spec: skirting, path, y: 0,
        runs: edgeRuns(edge, openingCuts(w, 0, skirting.height)) });
    }
    if (cornice?.on && takesTrim(w, "cornice", ceilH)) {
      const y = ceilH - ceilingEdgeDrop(meta, face.room), path = cornicePath(cornice.profile, cornice.height);
      out.trims.push({ kind: "cornice", room: face.room.key, side: face.side, spec: cornice, path, y,
        runs: edgeRuns(edge, openingCuts(w, y - cornice.height, y)) });
    }
  }
  return out;
}

/* The faces of a wall whose room is painted another colour than the wall is
   built in, as zones for resolvedZones: a wall between two painted rooms shows
   each its own. colour(roomKey) -> the room's paint. */
export function paintCoats(w, base, colour, rooms = detectRooms()) {
  // Whole-wall textures are already on the body. Only a different sheen
  // needs a second material, on that face alone.
  const texture = side => ({ id: "paint:texture", side, kind: "full", tex: w.tex,
    scale: w.texScale, bump: w.texBump, ...(w.faceSheenSide || w.sheen ? { sheen: faceSheen(w,side) } : {}) });
  if (w.tex && !w.texSide) return w.faceSheenSide ? [texture(w.faceSheenSide)] : [];
  const coats = wallRoomFaces(w, rooms).flatMap(face => {
    if (faceHasPaper(w,face.side)) return [];
    const own = colour(face.room.key), sheen = w.faceSheenSide === face.side ? w.faceSheen : null;
    const edge = (own !== base || sheen) && roomEdge(face.room, face.index, face.loop);
    if (!edge) return [];
    const s = edge.pts.map(p => p.s);
    return [{ id: "paint:" + face.room.key, side: face.side, kind: "rect", color: own, s0: Math.min(...s), s1: Math.max(...s), y0: 0, y1: 1e5, ...(sheen ? { sheen } : {}) }];
  });
  if (w.tex && w.texSide) coats.push(texture(w.texSide));
  return coats;
}

export function trimBuffer(trim, buf = newBuffer()) {
  trim.runs.forEach(run => sweepRun(buf, run, trim.path, trim.y));
  return buf;
}

/* Lengths to buy, per room and product: [{roomKey, kind, profile, height,
   depth, color, tex, length}], in cm. Rooms left on automatic are not listed. */
export function trimQuantities(rooms = detectRooms()) {
  const rows = new Map();
  S.walls.forEach(w => wallTrims(w, rooms).trims.forEach(trim => {
    const key = trim.room + "|" + trim.kind;
    if (!rows.has(key)) rows.set(key, { roomKey: trim.room, kind: trim.kind, profile: trim.spec.profile, height: trim.spec.height,
      depth: profileDepth(trim.path), color: trim.spec.color, tex: trim.spec.tex, length: 0 });
    rows.get(key).length += trim.runs.reduce((sum, run) => sum + runLength(run), 0);
  }));
  return [...rows.values()];
}

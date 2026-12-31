/* From a parsed model file to a compact catalogue mesh: orientation, normals,
   merging, simplification, the plan silhouette and the stored form. Plain
   arrays in and out; no three, no DOM. */

/* ---- orientation ----------------------------------------------------------
   The planner's frame is Y up with a piece's front toward +Z. `up` names the
   file's up axis; `turn` is a number of quarter turns about the upright. */
const UP = {
  "+y": (x, y, z) => [x, y, z], "-y": (x, y, z) => [x, -y, -z],
  "+z": (x, y, z) => [x, z, -y], "-z": (x, y, z) => [x, -z, y],
  "+x": (x, y, z) => [-y, x, z], "-x": (x, y, z) => [y, -x, z],
};
export const UP_AXES = Object.keys(UP);
export function orient(parts, up = "+y", turn = 0) {
  const lift = UP[up] || UP["+y"], q = ((Math.round(turn) % 4) + 4) % 4;
  const spin = [(p) => p, ([x, y, z]) => [z, y, -x], ([x, y, z]) => [-x, y, -z], ([x, y, z]) => [-z, y, x]][q];
  const map = (src) => {
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) out.set(spin(lift(src[i], src[i + 1], src[i + 2])), i);
    return out;
  };
  return parts.map((p) => ({ ...p, position: map(p.position), normal: p.normal && map(p.normal) }));
}

export function meshBounds(parts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    // only what a triangle uses: stray vertices would make the box too big
    const n = p.index ? p.index.length : p.position.length / 3;
    for (let i = 0; i < n; i++) {
      const v = (p.index ? p.index[i] : i) * 3;
      for (let k = 0; k < 3; k++) { const c = p.position[v + k]; if (c < min[k]) min[k] = c; if (c > max[k]) max[k] = c; }
    }
  }
  return { min, max, size: max.map((v, i) => v - min[i]) };
}
export const triangleCount = (parts) => parts.reduce((n, p) => n + Math.floor((p.index ? p.index.length : p.position.length / 3) / 3), 0);

/* The unit a file was most likely drawn in, from how big the thing would be. */
export const UNIT_CM = { m: 100, cm: 1, mm: 0.1, in: 2.54, ft: 30.48 };
export function guessUnit(size, kind) {
  if (kind === "gltf") return "m";
  const D = Math.max(...size);
  return D <= 8 ? "m" : D <= 400 ? "cm" : "mm";
}

/* ---- normals --------------------------------------------------------------
   A part without normals gets smooth ones across edges flatter than 40°. */
const CREASE = Math.cos(40 * Math.PI / 180);
/* A model beside the size its maker lists (0 or null = not listed): the listed
   sides win, the others keep the file's proportions. `spread` says how much
   more one side has to be stretched than another; `off` when that is visible. */
export function sizedLike(size, listed) {
  const k = [0, 1, 2].filter((i) => listed[i] > 0 && size[i] > 0).map((i) => listed[i] / size[i]).sort((a, b) => a - b);
  if (!k.length) return { size, spread: 1, off: false };
  const mid = k[k.length >> 1], spread = k[k.length - 1] / k[0];
  return { size: size.map((v, i) => (listed[i] > 0 ? listed[i] : Math.round(v * mid * 100) / 100)), spread, off: spread > 1.2 };
}

export function withNormals(part) {
  if (part.normal && part.normal.length === part.position.length) return part;
  const n = part.index ? part.index.length : part.position.length / 3, tris = Math.floor(n / 3);
  const position = new Float32Array(tris * 9), uv = part.uv && new Float32Array(tris * 6), face = new Float32Array(tris * 3);
  for (let i = 0; i < tris * 3; i++) {
    const v = part.index ? part.index[i] : i;
    for (let k = 0; k < 3; k++) position[i * 3 + k] = part.position[v * 3 + k];
    if (uv) { uv[i * 2] = part.uv[v * 2]; uv[i * 2 + 1] = part.uv[v * 2 + 1]; }
  }
  const at = new Map(), keys = new Int32Array(tris * 3);
  const extent = meshBounds([{ position }]).size, eps = Math.max(...extent, 1e-9) * 1e-5;
  for (let t = 0; t < tris; t++) {
    const o = t * 9, p = position;
    const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
    const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
    face[t * 3] = ay * bz - az * by; face[t * 3 + 1] = az * bx - ax * bz; face[t * 3 + 2] = ax * by - ay * bx;
    for (let c = 0; c < 3; c++) {
      const key = Math.round(p[o + c * 3] / eps) + "," + Math.round(p[o + c * 3 + 1] / eps) + "," + Math.round(p[o + c * 3 + 2] / eps);
      let list = at.get(key);
      if (!list) at.set(key, list = { id: at.size, faces: [] });
      list.faces.push(t);
      keys[t * 3 + c] = list.id;
    }
  }
  const lists = [...at.values()], normal = new Float32Array(tris * 9);
  const len = (t) => Math.hypot(face[t * 3], face[t * 3 + 1], face[t * 3 + 2]) || 1e-30;
  for (let t = 0; t < tris; t++) {
    const L = len(t), nx = face[t * 3] / L, ny = face[t * 3 + 1] / L, nz = face[t * 3 + 2] / L;
    for (let c = 0; c < 3; c++) {
      let x = 0, y = 0, z = 0;
      for (const f of lists[keys[t * 3 + c]].faces) {
        const F = len(f), d = (face[f * 3] * nx + face[f * 3 + 1] * ny + face[f * 3 + 2] * nz) / F;
        if (d >= CREASE) { x += face[f * 3]; y += face[f * 3 + 1]; z += face[f * 3 + 2]; }
      }
      const S = Math.hypot(x, y, z);
      normal.set(S > 1e-30 ? [x / S, y / S, z / S] : [nx, ny || (nx || nz ? 0 : 1), nz], t * 9 + c * 3);
    }
  }
  return { ...part, position, normal, uv, index: null };
}

/* ---- merging and simplification ------------------------------------------ */
const materialKey = (m) => [m.color.map((c) => c.toFixed(3)), m.metal.toFixed(2), m.rough.toFixed(2), m.opacity.toFixed(2)].join("|");
export function mergeParts(parts) {
  const groups = new Map(), images = new Map();
  for (const p of parts) {
    if (p.material.image && !images.has(p.material.image)) images.set(p.material.image, images.size + 1);
    const key = materialKey(p.material) + "|" + (images.get(p.material.image) || 0) + "|" + (p.uv ? 1 : 0);
    (groups.get(key) || groups.set(key, []).get(key)).push(p);
  }
  return [...groups.values()].map((list) => {
    const verts = list.reduce((n, p) => n + p.position.length / 3, 0);
    const count = list.reduce((n, p) => n + (p.index ? p.index.length : p.position.length / 3), 0);
    const out = { position: new Float32Array(verts * 3), normal: new Float32Array(verts * 3), uv: list[0].uv ? new Float32Array(verts * 2) : null,
      index: new Uint32Array(count), material: list[0].material };
    let v = 0, at = 0;
    for (const p of list) {
      const n = p.position.length / 3;
      out.position.set(p.position, v * 3); out.normal.set(p.normal, v * 3);
      if (out.uv) out.uv.set(p.uv, v * 2);
      const len = p.index ? p.index.length : n;
      for (let i = 0; i < len; i++) out.index[at++] = v + (p.index ? p.index[i] : i);
      v += n;
    }
    return out;
  });
}

/* Vertex clustering on a grid of `cell`: every cell keeps one vertex per face
   direction and texture patch, the one nearest the middle of the vertices it
   stands for. `cell` 0 only welds equal vertices. */
export function cluster(part, cell, origin) {
  const { position: P, normal: N, uv: T } = part, count = P.length / 3;
  const ids = new Map(), of = new Int32Array(count), sums = [];
  const q = cell > 0 ? 1 / cell : 0;
  for (let i = 0; i < count; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    let key;
    if (q) {
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      const side = ax >= ay && ax >= az ? (nx > 0 ? 0 : 1) : ay >= az ? (ny > 0 ? 2 : 3) : nz > 0 ? 4 : 5;
      key = Math.floor((x - origin[0]) * q) + "," + Math.floor((y - origin[1]) * q) + "," + Math.floor((z - origin[2]) * q) + "," + side +
        (T ? "," + Math.round(T[i * 2] * 6) + "," + Math.round(T[i * 2 + 1] * 6) : "");
    } else key = x + "," + y + "," + z + "," + nx.toFixed(2) + "," + ny.toFixed(2) + "," + nz.toFixed(2) + (T ? "," + T[i * 2].toFixed(4) + "," + T[i * 2 + 1].toFixed(4) : "");
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, id = ids.size); sums.push([0, 0, 0, 0, 0, 0, 0]); }
    of[i] = id;
    const s = sums[id];
    s[0] += x; s[1] += y; s[2] += z; s[3] += nx; s[4] += ny; s[5] += nz; s[6]++;
  }
  const n = ids.size, pick = new Int32Array(n).fill(-1), best = new Float64Array(n).fill(Infinity);
  for (let i = 0; i < count; i++) {
    const s = sums[of[i]], d = (P[i * 3] - s[0] / s[6]) ** 2 + (P[i * 3 + 1] - s[1] / s[6]) ** 2 + (P[i * 3 + 2] - s[2] / s[6]) ** 2;
    if (d < best[of[i]]) { best[of[i]] = d; pick[of[i]] = i; }
  }
  const index = [], seen = new Set();
  const src = part.index, len = src ? src.length : count;
  const same = (a, b) => P[pick[a] * 3] === P[pick[b] * 3] && P[pick[a] * 3 + 1] === P[pick[b] * 3 + 1] && P[pick[a] * 3 + 2] === P[pick[b] * 3 + 2];
  for (let i = 0; i + 2 < len; i += 3) {
    const a = of[src ? src[i] : i], b = of[src ? src[i + 1] : i + 1], c = of[src ? src[i + 2] : i + 2];
    if (a === b || b === c || a === c || same(a, b) || same(b, c) || same(a, c)) continue;
    if (q) {
      const lo = Math.min(a, b, c), key = a === lo ? a + "," + b + "," + c : b === lo ? b + "," + c + "," + a : c + "," + a + "," + b;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    index.push(a, b, c);
  }
  // only the vertices that are still used
  const to = new Int32Array(n).fill(-1);
  let used = 0;
  for (const i of index) if (to[i] < 0) to[i] = used++;
  const position = new Float32Array(used * 3), normal = new Float32Array(used * 3), uv = T ? new Float32Array(used * 2) : null;
  for (let id = 0; id < n; id++) {
    const o = to[id];
    if (o < 0) continue;
    const v = pick[id], s = sums[id], L = Math.hypot(s[3], s[4], s[5]);
    for (let k = 0; k < 3; k++) { position[o * 3 + k] = P[v * 3 + k]; normal[o * 3 + k] = L > 1e-9 ? s[3 + k] / L : N[v * 3 + k]; }
    if (uv) { uv[o * 2] = T[v * 2]; uv[o * 2 + 1] = T[v * 2 + 1]; }
  }
  return { ...part, position, normal, uv, index: Uint32Array.from(index, (i) => to[i]) };
}

/* Weld, then coarsen only as far as `target` triangles needs. */
export function simplify(parts, target) {
  const box = meshBounds(parts), span = Math.max(...box.size) || 1;
  let out = parts.map((p) => cluster(p, 0, box.min)).filter((p) => p.index.length);
  if (triangleCount(out) <= target) return out;
  const welded = out;
  let lo = 8, hi = 1024;
  out = null;
  for (let step = 0; step < 9; step++) {
    const res = Math.sqrt(lo * hi), next = welded.map((p) => cluster(p, span / res, box.min)).filter((p) => p.index.length);
    if (triangleCount(next) <= target) { out = next; lo = res; } else hi = res;
    if (hi / lo < 1.04) break;
  }
  return out && out.length ? out : welded.map((p) => cluster(p, span / 8, box.min)).filter((p) => p.index.length);
}

/* ---- plan silhouette ------------------------------------------------------
   Loops around what the model covers seen from above, in shares of its box
   (-0.5..0.5 across the width and the depth). */
export function silhouette(parts, box, cells = 96) {
  const [w, , d] = box.size, span = Math.max(w, d) || 1;
  const nx = Math.max(2, Math.round(cells * w / span)), nz = Math.max(2, Math.round(cells * d / span));
  const W = nx + 2, grid = new Uint8Array(W * (nz + 2));
  const gx = (x) => (x - box.min[0]) / (w || 1) * nx, gz = (z) => (z - box.min[2]) / (d || 1) * nz;
  for (const p of parts) for (let i = 0, n = p.index ? p.index.length : p.position.length / 3; i + 2 < n; i += 3) {
    const v = [0, 1, 2].map((k) => (p.index ? p.index[i + k] : i + k) * 3);
    const [ax, bx, cx] = v.map((o) => gx(p.position[o])), [az, bz, cz] = v.map((o) => gz(p.position[o + 2]));
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    // the cells its edges cross, so a thin leg or an upright panel still shows
    for (const [px, pz, qx, qz] of [[ax, az, bx, bz], [bx, bz, cx, cz], [cx, cz, ax, az]]) {
      const steps = Math.ceil(Math.max(Math.abs(qx - px), Math.abs(qz - pz)) * 1.5) || 1;
      for (let s = 0; s <= steps; s++) {
        const x = Math.min(nx - 1, Math.max(0, Math.floor(px + (qx - px) * s / steps))), z = Math.min(nz - 1, Math.max(0, Math.floor(pz + (qz - pz) * s / steps)));
        grid[(z + 1) * W + x + 1] = 1;
      }
    }
    if (Math.abs(area) < 1e-6) continue;
    const z0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), z1 = Math.min(nz - 1, Math.ceil(Math.max(az, bz, cz)));
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(nx - 1, Math.ceil(Math.max(ax, bx, cx)));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const X = x + 0.5, Z = z + 0.5;
      const u = ((bx - ax) * (Z - az) - (X - ax) * (bz - az)) / area, t = ((X - ax) * (cz - az) - (cx - ax) * (Z - az)) / area;
      if (u >= 0 && t >= 0 && u + t <= 1) grid[(z + 1) * W + x + 1] = 1;
    }
  }
  // cell edges with the covered side on the right, chained into loops
  const next = new Map(), key = (x, z) => z * (W + 1) + x;
  const edge = (a, b) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  for (let z = 1; z <= nz; z++) for (let x = 1; x <= nx; x++) {
    if (!grid[z * W + x]) continue;
    if (!grid[(z - 1) * W + x]) edge(key(x, z), key(x + 1, z));
    if (!grid[z * W + x + 1]) edge(key(x + 1, z), key(x + 1, z + 1));
    if (!grid[(z + 1) * W + x]) edge(key(x + 1, z + 1), key(x, z + 1));
    if (!grid[z * W + x - 1]) edge(key(x, z + 1), key(x, z));
  }
  const loops = [];
  while (next.size) {
    const start = next.keys().next().value, loop = [];
    let at = start;
    do {
      const l = next.get(at), to = l.pop();
      if (!l.length) next.delete(at);
      loop.push([at % (W + 1) - 1, Math.floor(at / (W + 1)) - 1]);
      at = to;
    } while (at !== start && next.has(at));
    loops.push(loop);
  }
  const area = (l) => Math.abs(l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  return loops.map((l) => ({ l, a: area(l) })).filter((e) => e.a >= 6 || loops.length === 1).sort((p, q) => q.a - p.a).slice(0, 12)
    .map(({ l }) => thin(l, 1.05).map(([x, z]) => [round3(x / nx - 0.5), round3(z / nz - 0.5)])).filter((l) => l.length > 2);
}
const round3 = (v) => Math.round(v * 1000) / 1000;
/* Douglas-Peucker on a closed loop, split at its two farthest points. */
function thin(loop, tolerance) {
  let far = 0, best = -1;
  loop.forEach((p, i) => { const d = (p[0] - loop[0][0]) ** 2 + (p[1] - loop[0][1]) ** 2; if (d > best) { best = d; far = i; } });
  const run = (a, b) => {
    let worst = tolerance, at = -1;
    const p = loop[a % loop.length], q = loop[b % loop.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    for (let i = a + 1; i < b; i++) {
      const r = loop[i % loop.length], d = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / L;
      if (d > worst) { worst = d; at = i; }
    }
    return at < 0 ? [p] : [...run(a, at), ...run(at, b)];
  };
  return [...run(0, far), ...run(far, loop.length)];
}

/* ---- the stored form ------------------------------------------------------
   Coordinates as shares of the box in 16 bits, normals in 8, base64. */
export function toBase64(typed) {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export function fromBase64(text, Type) {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Type(bytes.buffer, 0, Math.floor(bytes.length / Type.BYTES_PER_ELEMENT));
}
const hex = (c) => "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");

/* `image` on a part's material is a data: URL by now (js/ui_import_model.js
   shrinks the file's pictures). */
export function encodeMesh(parts, box) {
  const size = box.size.map((v) => v || 1);
  return parts.map((p) => {
    const count = p.position.length / 3, pos = new Uint16Array(count * 3), nrm = new Int8Array(count * 3);
    for (let i = 0; i < pos.length; i++) {
      pos[i] = Math.round(Math.min(1, Math.max(0, (p.position[i] - box.min[i % 3]) / size[i % 3])) * 65535);
      nrm[i] = Math.round(p.normal[i] * 127);
    }
    const m = p.material, textured = p.uv && typeof m.image === "string";
    const out = { pos: toBase64(pos), nrm: toBase64(nrm), idx: toBase64(count > 65535 ? p.index : Uint16Array.from(p.index)), wide: count > 65535 || undefined,
      color: hex(m.color), metal: +m.metal.toFixed(2), rough: +m.rough.toFixed(2), opacity: m.opacity < 1 ? +m.opacity.toFixed(2) : undefined };
    if (textured) {
      let lo = Infinity, hi = -Infinity;
      for (const v of p.uv) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const uv = Uint16Array.from(p.uv, (v) => Math.round((v - lo) / (hi - lo || 1) * 65535));
      Object.assign(out, { uv: toBase64(uv), uvLo: lo, uvHi: hi, image: m.image });
    }
    return out;
  });
}
export function decodePart(p) {
  const pos = fromBase64(p.pos, Uint16Array), nrm = fromBase64(p.nrm, Int8Array), idx = fromBase64(p.idx, p.wide ? Uint32Array : Uint16Array);
  const uvq = p.uv ? fromBase64(p.uv, Uint16Array) : null, uv = uvq && Float32Array.from(uvq, (v) => p.uvLo + v / 65535 * (p.uvHi - p.uvLo));
  const count = Math.floor(pos.length / 3);
  if (!count || nrm.length < count * 3 || (uv && uv.length < count * 2) || !idx.length || idx.length % 3 || idx.some((i) => i >= count)) return null;
  return { pos, nrm, idx, uv, count };
}

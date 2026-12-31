// A reference mesh: imported triangles kept beside the document's solids, never
// inside def.parts. Rebuilds, booleans, mass properties, BOMs and exact exports
// therefore cannot mistake a scan or a downloaded STL for a solid.
//
//   document.referenceMeshes = [{ id, name, format, unit, upAxis, visible, color,
//     transform:{x,y,z,rx,ry,rz,scale}, triangleCount, vertexCount, closed,
//     meshPayload:{ version, encoding, step, origin, vertexCount, triangleCount, data } }]
//
// The payload is an indexed mesh: welded vertices on an integer grid, stored as
// zigzag varint deltas, then deflated.
//
// `data` is a base64 binary payload like an imported STEP body's, so Save moves
// it to the attachment store and leaves a content-addressed reference; undo
// snapshots pool `meshPayload` by key, so history states share one copy.
import { decodeBinaryPayload, encodeBinaryPayload } from "./binary_payload.js";
import { inflateRaw, MAX_REFERENCE_TRIANGLES } from "./mesh_formats.js";

export { MAX_REFERENCE_TRIANGLES };
export const MIN_STEP_CM = 1e-6;

/* Weld a soup on a grid and drop triangles that collapse. The step is one part
   in 2^26 of the largest side: finer than the float32 coordinates in the file. */
export function weldMesh(positions) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { const v = positions[i], k = i % 3; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const step = Math.max(MIN_STEP_CM, Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 ** 26);
  const count = positions.length / 3, slots = 1 << Math.ceil(Math.log2(Math.max(16, count * 2)));
  const table = new Int32Array(slots).fill(-1), grid = [], indices = [];
  const corner = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const x = Math.round((positions[i * 3] - lo[0]) / step), y = Math.round((positions[i * 3 + 1] - lo[1]) / step), z = Math.round((positions[i * 3 + 2] - lo[2]) / step);
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0 & slots - 1, id;
    while ((id = table[slot]) >= 0 && (grid[id * 3] !== x || grid[id * 3 + 1] !== y || grid[id * 3 + 2] !== z)) slot = slot + 1 & slots - 1;
    if (id < 0) { id = grid.length / 3; table[slot] = id; grid.push(x, y, z); }
    corner[i % 3] = id;
    if (i % 3 === 2 && corner[0] !== corner[1] && corner[1] !== corner[2] && corner[0] !== corner[2]) indices.push(...corner);
  }
  return { origin: lo, step, grid, indices };
}

function varints() {
  let bytes = new Uint8Array(1 << 16), length = 0;
  return {
    push(value) {
      let n = value >= 0 ? value * 2 : -value * 2 - 1;     // may pass 2^31: no bit operators
      if (length + 8 > bytes.length) { const next = new Uint8Array(bytes.length * 2); next.set(bytes); bytes = next; }
      while (n > 127) { bytes[length++] = n % 128 | 128; n = Math.floor(n / 128); }
      bytes[length++] = n;
    },
    bytes: () => bytes.subarray(0, length),
  };
}

export async function encodeMeshPayload(positions) {
  const { origin, step, grid, indices } = weldMesh(positions), out = varints();
  if (!indices.length) throw new Error("empty");
  for (let k = 0; k < 3; k++) for (let i = k, last = 0; i < grid.length; i += 3) { out.push(grid[i] - last); last = grid[i]; }
  // Vertices are numbered in first-use order, so most indices sit near the high-water mark.
  let high = 0;
  for (const index of indices) { out.push(high - index); if (index >= high) high = index + 1; }
  const stream = new Blob([out.bytes()]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  return { version: 1, encoding: "delta-varint-deflate", origin, step, vertexCount: grid.length / 3, triangleCount: indices.length / 3, data: encodeBinaryPayload(packed, { format: "refmesh" }) };
}

export async function decodeMeshPayload(payload) {
  if (payload?.version !== 1 || payload.encoding !== "delta-varint-deflate") throw new Error("Unsupported reference mesh payload");
  const { vertexCount, triangleCount, origin, step } = payload;
  if (!(vertexCount > 0) || !(triangleCount > 0) || triangleCount > MAX_REFERENCE_TRIANGLES || vertexCount > triangleCount * 3) throw new Error("Invalid reference mesh payload");
  // A varint here takes 8 bytes at most.
  const bytes = await inflateRaw(decodeBinaryPayload(payload.data), (vertexCount + triangleCount) * 24);
  let at = 0;
  const next = () => {
    let value = 0, scale = 1, byte;
    do { if (at >= bytes.length) throw new Error("Truncated reference mesh payload"); byte = bytes[at++]; value += (byte & 127) * scale; scale *= 128; } while (byte & 128);
    return value % 2 ? -(value + 1) / 2 : value / 2;
  };
  const vertices = new Float64Array(vertexCount * 3), indices = new Uint32Array(triangleCount * 3);
  for (let k = 0; k < 3; k++) for (let i = k, last = 0; i < vertices.length; i += 3) { last += next(); vertices[i] = origin[k] + last * step; }
  for (let i = 0, high = 0; i < indices.length; i++) {
    const index = high - next();
    if (index < 0 || index >= vertexCount) throw new Error("Invalid reference mesh index");
    indices[i] = index; if (index >= high) high = index + 1;
  }
  return { vertices, indices };
}

/* File axes and units to the editor's: centimetres, Y up. Z-up files map the
   way the print exporters write them, so an exported part comes back in place. */
export function toEditorPositions(positions, { unitCm = 0.1, upAxis = "z" } = {}) {
  const out = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] * unitCm, y = positions[i + 1] * unitCm, z = positions[i + 2] * unitCm;
    out[i] = x; out[i + 1] = upAxis === "z" ? z : y; out[i + 2] = upAxis === "z" ? -y : z;
  }
  return out;
}

/* Edges worth drawing and snapping to (creases and open borders), coplanar face
   groups for face picks, and whether the surface is watertight. */
export function meshFeatures(vertices, indices, creaseDegrees = 25) {
  const count = indices.length / 3, normals = new Float64Array(count * 3), edges = new Map();
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [indices[t * 3] * 3, indices[t * 3 + 1] * 3, indices[t * 3 + 2] * 3];
    const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2];
    const vx = vertices[c] - vertices[a], vy = vertices[c + 1] - vertices[a + 1], vz = vertices[c + 2] - vertices[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz) || 1;
    normals[t * 3] = nx / length; normals[t * 3 + 1] = ny / length; normals[t * 3 + 2] = nz / length;
  }
  const size = vertices.length / 3;
  let closed = true;
  for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) {
    const a = indices[t * 3 + k], b = indices[t * 3 + (k + 1) % 3], key = Math.min(a, b) * size + Math.max(a, b);
    const edge = edges.get(key);
    if (edge) edge.push(t, a < b ? 1 : -1); else edges.set(key, [t, a < b ? 1 : -1]);
  }
  const crease = Math.cos(creaseDegrees * Math.PI / 180), flat = Math.cos(0.1 * Math.PI / 180), lines = [];
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (const [key, use] of edges) {
    if (use.length !== 4 || use[1] + use[3] !== 0) closed = false;
    const p = use[0] * 3, q = use[2] * 3;
    const dot = use.length === 4 ? normals[p] * normals[q] + normals[p + 1] * normals[q + 1] + normals[p + 2] * normals[q + 2] : -1;
    if (dot < crease) lines.push(Math.floor(key / size), key % size);
    else if (dot > flat) parent[find(use[0])] = find(use[2]);
  }
  const groups = new Int32Array(count);
  for (let t = 0; t < count; t++) groups[t] = find(t);
  return { normals, lines: Uint32Array.from(lines), groups, closed };
}

export function normalizeReferenceTransform(value = {}) {
  const number = (v, fallback) => Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : fallback;
  const scale = number(value.scale, 1);
  return { x: number(value.x, 0), y: number(value.y, 0), z: number(value.z, 0), rx: number(value.rx, 0), ry: number(value.ry, 0), rz: number(value.rz, 0), scale: scale > 0 ? scale : 1 };
}

// Row-major 3×4, rotation order X then Y then Z in three.js' Euler "XYZ" sense.
export function referenceMatrix(value) {
  const t = normalizeReferenceTransform(value), r = Math.PI / 180;
  const a = Math.cos(t.rx * r), b = Math.sin(t.rx * r), c = Math.cos(t.ry * r), d = Math.sin(t.ry * r), e = Math.cos(t.rz * r), f = Math.sin(t.rz * r), s = t.scale;
  return [s * c * e, -s * c * f, s * d, t.x, s * (a * f + b * e * d), s * (a * e - b * f * d), -s * b * c, t.y, s * (b * f - a * e * d), s * (b * e + a * f * d), s * a * c, t.z];
}

export function transformVertices(vertices, matrix) {
  const out = new Float64Array(vertices.length), m = matrix;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3]; out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7]; out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

export function verticesBounds(vertices) {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  for (let i = 0; i < vertices.length; i += 3) {
    b.x0 = Math.min(b.x0, vertices[i]); b.x1 = Math.max(b.x1, vertices[i]);
    b.y0 = Math.min(b.y0, vertices[i + 1]); b.y1 = Math.max(b.y1, vertices[i + 1]);
    b.z0 = Math.min(b.z0, vertices[i + 2]); b.z1 = Math.max(b.z1, vertices[i + 2]);
  }
  return b;
}

/* What a measuring click means on a mesh, in the mesh's world space: the
   nearest vertex of the struck triangle inside the snap radius, else the
   nearest point of a crease edge, else the point itself. `lines` are feature
   edges as vertex index pairs. */
export function snapMeshPoint(point, triangle, lines, vertices, radius) {
  let best = null, distance = radius;
  for (const id of triangle) {
    const p = [vertices[id * 3], vertices[id * 3 + 1], vertices[id * 3 + 2]], d = Math.hypot(p[0] - point[0], p[1] - point[1], p[2] - point[2]);
    if (d <= distance) { distance = d; best = { point: p, kind: "vertex" }; }
  }
  if (best) return best;
  distance = radius * 0.6;
  for (let i = 0; i < lines.length; i += 2) {
    const a = lines[i] * 3, b = lines[i + 1] * 3;
    const d = [vertices[b] - vertices[a], vertices[b + 1] - vertices[a + 1], vertices[b + 2] - vertices[a + 2]];
    const t = Math.max(0, Math.min(1, ((point[0] - vertices[a]) * d[0] + (point[1] - vertices[a + 1]) * d[1] + (point[2] - vertices[a + 2]) * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1)));
    const p = [vertices[a] + d[0] * t, vertices[a + 1] + d[1] * t, vertices[a + 2] + d[2] * t], away = Math.hypot(p[0] - point[0], p[1] - point[1], p[2] - point[2]);
    if (away < distance) { distance = away; best = { point: p, kind: "edge", length: Math.hypot(...d) }; }
  }
  return best || { point, kind: "face" };
}

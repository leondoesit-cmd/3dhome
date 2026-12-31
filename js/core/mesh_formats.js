// Readers for mesh files a user brings in as reference bodies: STL (binary and
// ASCII), 3MF (core package, components, production-extension paths) and OBJ.
// Every reader answers the same thing: a flat triangle soup in the file's own
// axes and units, plus the unit the file declares (STL and OBJ declare none).
// No three.js and no DOM, so the analysis worker and Node tests can run it.
//
// The long loops are generators: the worker steps them and can stop between
// steps; the plain functions run them to the end. Limits are checked while
// reading, before memory is spent on what the file claims or expands to.

export const MESH_UNITS = { micron: 0.0001, millimeter: 0.1, centimeter: 1, inch: 2.54, foot: 30.48, meter: 100 };

export class MeshFormatError extends Error {
  constructor(code, detail = "") { super(code + (detail ? ": " + detail : "")); this.name = "MeshFormatError"; this.code = code; this.detail = detail; }
}

export const MAX_REFERENCE_TRIANGLES = 750000;
export const MAX_POLYGON_CORNERS = 5000;
const MAX_COMPONENT_VISITS = 100000, STRIDE = 4096;
const finish = (steps) => { for (;;) { const step = steps.next(); if (step.done) return step.value; } };
const withinBudget = (triangles, limit = MAX_REFERENCE_TRIANGLES) => { if (triangles > limit) throw new MeshFormatError("too-many-triangles"); };

const bytesOf = (data) => data instanceof Uint8Array ? data : new Uint8Array(data);

function finiteSoup(positions) {
  if (!positions.length) throw new MeshFormatError("empty");
  for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) throw new MeshFormatError("nonfinite");
  return positions;
}

/* A binary STL may legally start with the word "solid", so the record count is
   the test, and the text only when the count does not describe the file. */
export const parseStl = (data) => finish(stlSteps(data));
function* stlSteps(data) {
  const bytes = bytesOf(data);
  if (bytes.length >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    const text = /^\s*solid/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 32)))
      && /facet|endsolid/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 2048)));
    if (84 + count * 50 === bytes.length || (!text && count > 0 && 84 + count * 50 < bytes.length)) {
      withinBudget(count);
      const positions = new Float64Array(count * 9);
      for (let i = 0, at = 84, out = 0; i < count; i++, at += 50) {
        if (i % STRIDE === 0) yield;
        for (let k = 0; k < 9; k++) positions[out++] = view.getFloat32(at + 12 + k * 4, true);
      }
      return { format: "stl", unit: null, positions: finiteSoup(positions) };
    }
    if (!text) throw new MeshFormatError("truncated");
  }
  const source = new TextDecoder().decode(bytes);
  const vertex = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi, out = [];
  let match;
  while ((match = vertex.exec(source))) {
    out.push(Number(match[1]), Number(match[2]), Number(match[3]));
    if (out.length % (STRIDE * 9) === 0) { withinBudget(out.length / 9); yield; }
  }
  withinBudget(out.length / 9);
  // A file cut between two facets still has whole triangles; only the closing
  // line says that all of them arrived.
  const closed = source.toLowerCase().lastIndexOf("endsolid"), last = source.toLowerCase().lastIndexOf("vertex");
  if (out.length % 9 || out.length && closed < last) throw new MeshFormatError("truncated");
  return { format: "stl", unit: null, positions: finiteSoup(Float64Array.from(out)) };
}

/* Ear clipping on the polygon's own plane: OBJ faces may be concave n-gons and
   a fan would put triangles outside them. */
function* triangulatePolygon(points) {
  if (points.length === 3) return [[0, 1, 2]];
  if (points.length > MAX_POLYGON_CORNERS) throw new MeshFormatError("polygon");
  let nx = 0, ny = 0, nz = 0;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
  });
  const cross = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  };
  const left = points.map((_, i) => i), triangles = [];
  while (left.length > 3) {
    yield;
    const at = left.findIndex((b, i) => {
      const a = left[(i + left.length - 1) % left.length], c = left[(i + 1) % left.length];
      return cross(points[a], points[b], points[c]) > 0 && left.every((p) => p === a || p === b || p === c
        || !(cross(points[a], points[b], points[p]) >= 0 && cross(points[b], points[c], points[p]) >= 0 && cross(points[c], points[a], points[p]) >= 0));
    });
    const i = at < 0 ? 1 : at;               // a degenerate outline still yields its triangles
    triangles.push([left[(i + left.length - 1) % left.length], left[i], left[(i + 1) % left.length]]);
    left.splice(i, 1);
  }
  triangles.push(left);
  return triangles;
}

export const parseObj = (data) => finish(objSteps(data));
function* objSteps(data) {
  const text = typeof data === "string" ? data : new TextDecoder().decode(bytesOf(data));
  const vertices = [], out = []; let lines = 0;
  for (const raw of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    if (lines++ % STRIDE === 0) yield;
    const line = raw.trim();
    if (line.startsWith("v ") || line.startsWith("v\t")) {
      const p = line.split(/\s+/); vertices.push([Number(p[1]), Number(p[2]), Number(p[3])]);
    } else if (line.startsWith("f ") || line.startsWith("f\t")) {
      const corners = line.split(/\s+/).slice(1).map((token) => {
        const index = parseInt(token, 10), vertex = vertices[index < 0 ? vertices.length + index : index - 1];
        if (!vertex) throw new MeshFormatError("bad-index", token);
        return vertex;
      });
      if (corners.length < 3) continue;
      withinBudget(out.length / 9 + corners.length - 2);
      for (const triangle of yield* triangulatePolygon(corners)) for (const corner of triangle) out.push(...corners[corner]);
    }
  }
  return { format: "obj", unit: null, positions: finiteSoup(Float64Array.from(out)) };
}

/* ---- zip ---- */
/* `maxBytes` counts what really comes out: the size a file states may be a lie. */
export async function inflateRaw(bytes, maxBytes = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new MeshFormatError("too-large"); }
    chunks.push(value);
  }
  const out = new Uint8Array(total); let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

async function zipEntry(bytes, view, { name, method, packed, size, offset }) {
  const broken = () => new MeshFormatError("bad-zip", name);
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) throw broken();
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  if (start + packed > bytes.length || method !== 0 && method !== 8) throw broken();
  const body = bytes.subarray(start, start + packed);
  const out = method === 0 ? body : await inflateRaw(body, size).catch(() => { throw broken(); });
  if (out.length !== size) throw broken();
  return out;
}

export async function readZip(data, wanted = () => true, { maxBytes = 512 * 1024 * 1024 } = {}) {
  const bytes = bytesOf(data), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65558 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new MeshFormatError("not-zip");
  const files = new Map(), names = new TextDecoder();
  let at = view.getUint32(end + 16, true), total = 0;
  for (let i = 0, n = view.getUint16(end + 10, true); i < n; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new MeshFormatError("bad-zip");
    const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), offset = view.getUint32(at + 42, true);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength)).replace(/^\/+/, "");
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!wanted(name)) continue;
    total += size;
    if (total > maxBytes) throw new MeshFormatError("too-large");
    files.set(name, await zipEntry(bytes, view, { name, method, packed, size, offset }));
  }
  return files;
}

/* ---- 3MF ---- */
const attribute = (tag, name) => { const m = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*[\"']([^\"']*)[\"']").exec(tag); return m ? m[1] : null; };
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function transformOf(text) {
  if (!text) return IDENTITY;
  const m = text.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || !m.every(Number.isFinite)) throw new MeshFormatError("bad-transform");
  return m;
}

// 3MF row vectors: p' = p · M, so a nested transform applies inner first.
function multiply(inner, outer) {
  const out = new Array(12);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
    out[row * 3 + col] = inner[row * 3] * outer[col] + inner[row * 3 + 1] * outer[3 + col] + inner[row * 3 + 2] * outer[6 + col] + (row === 3 ? outer[9 + col] : 0);
  }
  return out;
}

/* `read` counts the triangles of every object in the package, used or not. */
function* modelXmlSteps(source, read) {
  const xml = source.replace(/<!--[\s\S]*?-->/g, "").replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");
  const header = /<model\b([^>]*)>/.exec(xml);
  if (!header) throw new MeshFormatError("bad-3mf");
  const objects = new Map();
  for (const match of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const body = match[2], vertices = [], triangles = [], components = [];
    yield;
    for (const v of body.matchAll(/<vertex\b([^>]*)>/g)) {
      vertices.push(Number(attribute(v[1], "x")), Number(attribute(v[1], "y")), Number(attribute(v[1], "z")));
      if (vertices.length % (STRIDE * 3) === 0) yield;
    }
    for (const t of body.matchAll(/<triangle\b([^>]*)>/g)) {
      withinBudget(++read.triangles, MAX_REFERENCE_TRIANGLES * 4);
      triangles.push(Number(attribute(t[1], "v1")), Number(attribute(t[1], "v2")), Number(attribute(t[1], "v3")));
      if (read.triangles % STRIDE === 0) yield;
    }
    for (const c of body.matchAll(/<component\b([^>]*)>/g)) components.push({ id: attribute(c[1], "objectid"), path: attribute(c[1], "(?:[\\w.-]+:)?path"), transform: transformOf(attribute(c[1], "transform")) });
    objects.set(attribute(match[1], "id"), { type: attribute(match[1], "type") || "model", name: attribute(match[1], "name") || "", vertices, triangles, components });
  }
  const build = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(xml);
  const items = build ? [...build[1].matchAll(/<item\b([^>]*)>/g)].map((m) => ({ id: attribute(m[1], "objectid"), path: attribute(m[1], "(?:[\\w.-]+:)?path"), transform: transformOf(attribute(m[1], "transform")) })) : [];
  return { unit: attribute(header[1], "unit") || "millimeter", objects, items };
}

export async function parse3mf(data, run = finish) {
  return run(package3mfSteps(await readZip(data, (name) => /\.model$/i.test(name) || /^_rels\/\.rels$/i.test(name))));
}

function* package3mfSteps(files) {
  const text = (name) => new TextDecoder().decode(files.get(name));
  let root = null;
  const rels = [...files.keys()].find((name) => /\.rels$/i.test(name));
  if (rels) for (const m of text(rels).matchAll(/<Relationship\b([^>]*)>/g))
    if (/3dmodel$/i.test(attribute(m[1], "Type") || "")) root = (attribute(m[1], "Target") || "").replace(/^\/+/, "");
  if (!files.has(root)) root = [...files.keys()].find((name) => /\.model$/i.test(name));
  if (!root) throw new MeshFormatError("bad-3mf");
  const models = new Map(), read = { triangles: 0 }, model = function* (name) {
    const key = name.replace(/^\/+/, "");
    if (!files.has(key)) throw new MeshFormatError("missing-part", key);
    if (!models.has(key)) models.set(key, yield* modelXmlSteps(text(key), read));
    return models.get(key);
  };
  const main = yield* model(root), out = [], names = [];
  let visits = 0;
  // Components may repeat each other level by level, so a few lines of XML can
  // ask for billions of triangles: both counts stop before anything is added.
  const emit = function* (path, id, transform, depth) {
    const object = (yield* model(path)).objects.get(id);
    if (++visits > MAX_COMPONENT_VISITS) throw new MeshFormatError("too-large");
    if (visits % 64 === 0) yield;
    if (!object) throw new MeshFormatError("bad-index", String(id));
    if (depth > 32) throw new MeshFormatError("bad-3mf", "component cycle");
    // Support material and "other" objects are not the part being referenced.
    if (object.type === "support" || object.type === "other") return;
    const m = transform, mirrored = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
    if (object.name && object.triangles.length) names.push(object.name);
    withinBudget((out.length + object.triangles.length * 3) / 9);
    for (let i = 0; i + 2 < object.triangles.length; i += 3) for (const k of mirrored ? [0, 2, 1] : [0, 1, 2]) {
      const v = object.triangles[i + k] * 3, x = object.vertices[v], y = object.vertices[v + 1], z = object.vertices[v + 2];
      if (z === undefined) throw new MeshFormatError("bad-index", String(object.triangles[i + k]));
      out.push(x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]);
    }
    for (const c of object.components) yield* emit(c.path || path, c.id, multiply(c.transform, transform), depth + 1);
  };
  const items = main.items.length ? main.items : [...main.objects.keys()].map((id) => ({ id, transform: IDENTITY }));
  for (const item of items) yield* emit(item.path || root, item.id, item.transform, 0);
  if (!(main.unit in MESH_UNITS)) throw new MeshFormatError("bad-unit", main.unit);
  return { format: "3mf", unit: main.unit, positions: finiteSoup(Float64Array.from(out)), names };
}

/* `run` drives the reading steps; the worker's can wait and stop between them. */
export async function parseMeshFile(name, data, run = finish) {
  const kind = String(name).toLowerCase().split(".").pop();
  if (kind === "stl") return run(stlSteps(data));
  if (kind === "obj") return run(objSteps(data));
  if (kind === "3mf") return parse3mf(data, run);
  throw new MeshFormatError("unsupported", kind);
}

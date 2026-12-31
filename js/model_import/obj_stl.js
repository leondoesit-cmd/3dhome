/* Wavefront OBJ (+ MTL) and STL readers. Same result shape as gltf.js. */
import { ModelFileError } from "./gltf.js";
const fail = (code, detail) => { throw new ModelFileError(code, detail); };
const base = (path) => String(path).trim().replace(/^.*[\\/]/, "");

export function parseMTL(text) {
  const out = new Map();
  let m = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(), at = line.search(/\s/);
    if (at < 0 || line[0] === "#") continue;
    const key = line.slice(0, at).toLowerCase(), rest = line.slice(at).trim();
    if (key === "newmtl") out.set(rest, m = { name: rest.slice(0, 60), color: [0.8, 0.8, 0.8], metal: 0, rough: 0.7, opacity: 1, map: null });
    else if (!m) continue;
    else if (key === "kd") { const c = rest.split(/\s+/).map(Number); if (c.length >= 3 && c.every(Number.isFinite)) m.color = c.slice(0, 3).map((v) => Math.min(1, Math.max(0, v))); }
    else if (key === "ns") { const n = Number(rest); if (n >= 0) m.rough = Math.min(1, Math.max(0.08, Math.sqrt(2 / (n + 2)))); }
    else if (key === "pr") { const n = Number(rest); if (n >= 0) m.rough = Math.min(1, n); }
    else if (key === "pm") { const n = Number(rest); if (n >= 0) m.metal = Math.min(1, n); }
    else if (key === "d") { const n = Number(rest.split(/\s+/).pop()); if (n > 0) m.opacity = Math.min(1, n); }
    else if (key === "tr") { const n = Number(rest); if (n > 0 && n < 1) m.opacity = 1 - n; }
    // options such as "-s 1 1 1" may come before the file name
    else if (key === "map_kd") m.map = base(rest.replace(/^(-\w+(\s+[-\d.]+|\s+on|\s+off)*\s+)+/i, ""));
  }
  return out;
}

export function parseOBJ(bytes, files = () => null) {
  const text = new TextDecoder().decode(bytes);
  const V = [], N = [], T = [], notes = new Set();
  const materials = new Map(), groups = new Map();
  let group = null;
  const use = (name) => {
    group = groups.get(name);
    if (!group) groups.set(name, group = { name, position: [], normal: [], uv: [], index: [], seen: new Map(), hasN: true, hasT: true });
  };
  use("");
  const corner = (token) => {
    const known = group.seen.get(token);
    if (known !== undefined) return known;
    const [v, t, n] = token.split("/").map((s) => (s ? parseInt(s, 10) : 0));
    const at = (i, list, size) => (i > 0 ? i - 1 : i < 0 ? list.length / size + i : -1);
    const vi = at(v, V, 3), ti = at(t, T, 2), ni = at(n, N, 3);
    if (!(vi >= 0) || vi * 3 + 2 >= V.length) fail("broken");
    group.position.push(V[vi * 3], V[vi * 3 + 1], V[vi * 3 + 2]);
    if (ni >= 0 && ni * 3 + 2 < N.length) group.normal.push(N[ni * 3], N[ni * 3 + 1], N[ni * 3 + 2]);
    else { group.normal.push(0, 0, 0); group.hasN = false; }
    // OBJ counts v from the bottom of the picture, glTF (and the rest here) from the top
    if (ti >= 0 && ti * 2 + 1 < T.length) group.uv.push(T[ti * 2], 1 - T[ti * 2 + 1]);
    else { group.uv.push(0, 0); group.hasT = false; }
    const id = group.position.length / 3 - 1;
    group.seen.set(token, id);
    return id;
  };
  for (const raw of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const p = raw.trim().split(/\s+/);
    switch (p[0]) {
      case "v": V.push(+p[1], +p[2], +p[3]); break;
      case "vn": N.push(+p[1], +p[2], +p[3]); break;
      case "vt": T.push(+p[1], +p[2] || 0); break;
      case "f": {
        const ids = p.slice(1).map(corner);
        for (let i = 1; i + 1 < ids.length; i++) group.index.push(ids[0], ids[i], ids[i + 1]);
        break;
      }
      case "usemtl": use(raw.trim().slice(6).trim()); break;
      case "mtllib": {
        const name = raw.trim().slice(6).trim(), got = files(base(name));
        if (got) parseMTL(new TextDecoder().decode(got)).forEach((m, key) => materials.set(key, m));
        else notes.add("mtl");
        break;
      }
      case "l": case "p": notes.add("lines"); break;
    }
  }
  if (V.some((v) => !Number.isFinite(v))) fail("broken");
  const parts = [];
  for (const g of groups.values()) {
    if (!g.index.length) continue;
    const m = materials.get(g.name) || { name: g.name.slice(0, 60), color: [0.8, 0.8, 0.8], metal: 0, rough: 0.7, opacity: 1, map: null };
    const pic = m.map && files(m.map);
    if (m.map && !pic) notes.add("texture");
    parts.push({ position: new Float32Array(g.position), normal: g.hasN ? new Float32Array(g.normal) : null,
      uv: pic && g.hasT ? new Float32Array(g.uv) : null, index: new Uint32Array(g.index),
      material: { name: m.name, color: m.color, metal: m.metal, rough: m.rough, opacity: m.opacity, image: pic ? { bytes: pic, mime: "" } : null } });
  }
  if (!parts.length) fail("empty");
  return { parts, notes: [...notes] };
}

export function parseSTL(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  let position;
  // a binary file may well start with "solid": its length is what tells
  if (count >= 0 && bytes.length === 84 + count * 50) {
    position = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) position[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
  } else {
    const list = [], re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, text = new TextDecoder().decode(bytes);
    if (!/^\s*solid/i.test(text)) fail("broken");
    for (let m; (m = re.exec(text));) list.push(+m[1], +m[2], +m[3]);
    position = new Float32Array(list.slice(0, list.length - list.length % 9));
  }
  if (!position.length) fail("empty");
  if (position.some((v) => !Number.isFinite(v))) fail("broken");
  return { parts: [{ position, normal: null, uv: null, index: null,
    material: { name: "", color: [0.78, 0.78, 0.76], metal: 0, rough: 0.7, opacity: 1, image: null } }], notes: [] };
}

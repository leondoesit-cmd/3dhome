/* Imported 3D models as catalogue pieces.

   A definition is plain JSON: { key, name, w, d, h, tris, price?, outline, parts }
   with the parts in the compact form of js/model_import/mesh.js encodeMesh().
   Registering one makes a FURN entry (`meshModel` holds the definition), and
   from there it is placed, moved, drawn, lit, costed and exported like any
   other piece.

   Where they live: this browser's library (IndexedDB, "My Models"), and inside
   every project that uses them (`meshModels`, once per project whatever the
   number of storeys or design options), so a project file opens anywhere. */
import { FURN } from "./furniture_models.js";
import { PRICE } from "./furniture_meta.js";
import { THREE } from "./three_lazy.js";
import { decodePart } from "./model_import/mesh.js";
import { applyTextureToMaterial, limitPaintReflectance, loadCustomBitmap, usePendingBitmap, worldUVs } from "./primitives.js";
import { floorList } from "./floor_scene.js";

export const MAX_PARTS = 64;
export const MAX_TRIANGLES = 60000;
export const MAX_IMAGE_CHARS = 1_500_000;
export const MAX_MODEL_CHARS = 8_000_000;
const KEY = /^mesh_[a-z0-9]{6,24}$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const share = (v) => Number.isFinite(v) && v >= -0.5 && v <= 0.5;
const unit = (v, fallback) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

/* A definition from a file or the library, checked field by field, or null.
   Buffers are decoded once here so a broken one is refused, not built. */
const decoded = new WeakMap();
export function cleanMeshModel(raw) {
  if (!raw || typeof raw !== "object" || !KEY.test(raw.key)) return null;
  const size = [raw.w, raw.d, raw.h];
  if (!size.every((v) => Number.isFinite(v) && v >= 0.5 && v <= 2000)) return null;
  if (!Array.isArray(raw.parts) || !raw.parts.length || raw.parts.length > MAX_PARTS) return null;
  let chars = 0, tris = 0;
  const parts = [], buffers = [];
  for (const p of raw.parts) {
    if (!p || ![p.pos, p.nrm, p.idx].every((v) => typeof v === "string" && B64.test(v))) return null;
    const textured = typeof p.uv === "string" && B64.test(p.uv) && Number.isFinite(p.uvLo) && Number.isFinite(p.uvHi) &&
      typeof p.image === "string" && p.image.length <= MAX_IMAGE_CHARS && IMAGE.test(p.image);
    const part = { pos: p.pos, nrm: p.nrm, idx: p.idx, ...(p.wide ? { wide: true } : {}),
      color: HEX.test(p.color) ? p.color.toLowerCase() : "#b8b8b4", metal: unit(p.metal, 0), rough: unit(p.rough, 0.7),
      ...(p.opacity < 1 ? { opacity: Math.max(0.05, unit(p.opacity, 1)) } : {}),
      ...(textured ? { uv: p.uv, uvLo: p.uvLo, uvHi: p.uvHi, image: p.image } : {}) };
    chars += p.pos.length + p.nrm.length + p.idx.length + (textured ? p.uv.length + p.image.length : 0);
    if (chars > MAX_MODEL_CHARS) return null;
    let buffer = null;
    try { buffer = decodePart(part); } catch (_) { buffer = null; }
    if (!buffer) return null;
    tris += buffer.idx.length / 3;
    parts.push(part); buffers.push(buffer);
  }
  if (tris > MAX_TRIANGLES) return null;
  const outline = (Array.isArray(raw.outline) ? raw.outline : []).slice(0, 12)
    .filter((l) => Array.isArray(l) && l.length > 2 && l.length < 400 && l.every((q) => Array.isArray(q) && share(q[0]) && share(q[1])))
    .map((l) => l.map(([x, z]) => [x, z]));
  const def = { key: raw.key, name: String(raw.name || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60) || "3D model",
    w: raw.w, d: raw.d, h: raw.h, tris, ...(raw.price > 0 && raw.price < 1e7 ? { price: Math.round(raw.price) } : {}), ...(HEX.test(raw.col) ? { col: raw.col } : {}), outline, parts };
  decoded.set(def, buffers);
  return def;
}

/* The key names the content, so the same model imported twice is one entry. */
export function meshModelKey(def) {
  const text = JSON.stringify([def.w, def.d, def.h, def.name, def.price || 0, def.parts]);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619) >>> 0; b = (Math.imul(b, 33) + c) >>> 0; }
  return "mesh_" + a.toString(36) + b.toString(36);
}

/* Pictures are shared by every copy of a piece; a build that comes before its
   picture is noted, and is made again when it lands (js/primitives.js). */
const textures = new Map();
function texture(url) {
  let tx = textures.get(url);
  if (!tx) {
    tx = loadCustomBitmap(new THREE.TextureLoader(), url);
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    tx.flipY = false; // v runs down the picture, as in glTF
    if (THREE.SRGBColorSpace) tx.colorSpace = THREE.SRGBColorSpace;
    textures.set(url, tx);
  }
  if (tx.image) return tx;
  usePendingBitmap(tx);
  return null;
}

function buildMesh(def, group, it) {
  const w = it?.w || def.w, h = it?.h || def.h, d = it?.d || def.d;
  def.parts.forEach((p, i) => {
    const b = decoded.get(def)[i], n = b.count * 3;
    const position = new Float32Array(n), normal = new Float32Array(n), size = [w, h, d], low = [-w / 2, 0, -d / 2];
    // a stretched piece keeps true normals: divide by the stretch of each axis
    const k = [def.w / w, def.h / h, def.d / d];
    for (let v = 0; v < n; v += 3) {
      const x = b.nrm[v] * k[0], y = b.nrm[v + 1] * k[1], z = b.nrm[v + 2] * k[2], L = Math.hypot(x, y, z) || 1;
      normal[v] = x / L; normal[v + 1] = y / L; normal[v + 2] = z / L;
      for (let a = 0; a < 3; a++) position[v + a] = low[a] + b.pos[v + a] / 65535 * size[a];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(b.uv ? b.uv.slice() : new Float32Array(b.count * 2), 2));
    g.setIndex(new THREE.BufferAttribute(b.idx.slice(), 1));
    const clear = p.opacity < 1;
    const m = new THREE.MeshStandardMaterial({ color: it?.finishColor && !clear ? it.finishColor : p.color, metalness: p.metal, roughness: p.rough,
      transparent: clear, opacity: clear ? p.opacity : 1, depthWrite: !clear });
    // files are careless about which way a thin panel faces
    m.side = THREE.DoubleSide;
    if (p.image && b.uv) { const map = texture(p.image); if (map) m.map = map; }
    if (it?.tex && !clear) {
      worldUVs(g, 100);
      applyTextureToMaterial(m, {}, 100, 100, 100);
    }
    limitPaintReflectance(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = !clear;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
}

const hidden = new Set(); // removed from the library, still needed by a project
/* Returns the catalogue key, or null when the definition is not usable. */
export function registerMeshModel(raw) {
  const known = raw && FURN[raw.key]?.meshModel;
  if (known) return raw.key;
  const def = cleanMeshModel(raw);
  if (!def || FURN[def.key]) return null;
  const main = def.parts.reduce((best, p, i) => {
    const n = decoded.get(def)[i].idx.length;
    return n > best.n ? { n, color: p.color } : best;
  }, { n: 0, color: "#c9bfae" });
  FURN[def.key] = { label: def.name, w: def.w, d: def.d, h: def.h, col: def.col || main.color, meshModel: def, build: (g, it) => buildMesh(def, g, it) };
  if (def.price) PRICE[def.key] = def.price;
  return def.key;
}
export const inLibrary = (key) => !!FURN[key]?.meshModel && !hidden.has(key);
export const setInLibrary = (key, on) => { if (on) hidden.delete(key); else hidden.add(key); };
export const libraryMeshModels = () => Object.keys(FURN).filter(inLibrary).map((k) => FURN[k].meshModel);
export function meshOutline(type) {
  return FURN[type]?.meshModel?.outline || null;
}

/* ---- in a project --------------------------------------------------------- */
export function usedMeshModels(state) {
  const ws = state.workspace || {}, used = new Set();
  const add = (scene) => (floorList(scene, "instances") ?? []).forEach((it) => { if (FURN[it.type]?.meshModel) used.add(it.type); });
  add(state);
  (ws.floors || []).forEach((f) => { if (f.id !== ws.activeFloor && f.scene) add(f.scene); });
  (ws.designOptions || []).forEach((o) => (o.floors || []).forEach((f) => f.scene && add(f.scene)));
  (ws.baselines || []).forEach((b) => b.scene && add(b.scene));
  return [...used].map((key) => FURN[key].meshModel);
}
/* Onto a project being saved: each model once, for all storeys and options. */
export function attachMeshModels(data, state) {
  const used = usedMeshModels(state);
  if (used.length) data.meshModels = used;
}
/* Registered before a project's pieces are read, or they would be dropped as
   unknown. A model that only came with a project is not added to the library. */
export function registerProjectMeshModels(list) {
  let added = 0;
  for (const raw of Array.isArray(list) ? list.slice(0, 200) : []) {
    if (FURN[raw?.key]) continue;
    const key = registerMeshModel(raw);
    if (key) { hidden.add(key); added++; }
  }
  return added;
}

/* ---- this browser's library ------------------------------------------------ */
const DB = "modelforge-mesh-models", STORE = "models";
function database() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store(mode, run) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("write failed"));
    });
  } finally { db.close(); }
}
export const saveMeshModel = (def) => store("readwrite", (s) => s.put(def));
export const removeMeshModel = (key) => store("readwrite", (s) => s.delete(key));
export async function loadMeshLibrary() {
  const all = await store("readonly", (s) => s.getAll());
  let added = 0;
  (all || []).forEach((raw) => { const key = registerMeshModel(raw); if (key) { setInLibrary(key, true); added++; } });
  return added;
}

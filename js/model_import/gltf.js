/* glTF 2.0 / GLB reader: what a furniture model needs and nothing else (no
   three, no DOM). Returns the shared mesh shape of js/model_import/mesh.js:

     { parts: [{ position, normal|null, uv|null, index|null, material }], notes }
     material: { name, color:[r,g,b] sRGB 0..1, metal, rough, opacity, image|null }
     image:    { bytes, mime }

   Positions come out in the file's own units with every node transform applied
   and the winding of mirrored nodes corrected. Animation, skins and morph
   targets are read in their rest pose. */
export class ModelFileError extends Error {
  constructor(code, detail) { super(code + (detail ? ": " + detail : "")); this.code = code; this.detail = detail || ""; }
}
const fail = (code, detail) => { throw new ModelFileError(code, detail); };

const COMPONENT = { 5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 0], 5126: [Float32Array, 0] };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const KNOWN_REQUIRED = new Set(["KHR_materials_unlit", "KHR_materials_pbrSpecularGlossiness", "KHR_texture_transform",
  "KHR_mesh_quantization", "KHR_materials_transmission", "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_clearcoat",
  "KHR_materials_sheen", "KHR_materials_volume", "KHR_materials_emissive_strength", "KHR_lights_punctual", "KHR_materials_variants"]);

export const isGLB = (bytes) => bytes.length > 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;

function readGLB(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== 2) fail("version", String(view.getUint32(4, true)));
  let at = 12, json = null, bin = null;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at, true), type = view.getUint32(at + 4, true);
    if (at + 8 + length > bytes.length) fail("broken");
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (type === 0x4e4f534a && !json) json = new TextDecoder().decode(chunk);
    else if (type === 0x004e4942 && !bin) bin = chunk;
    at += 8 + length + ((4 - length % 4) % 4);
  }
  return { json, bin };
}
function dataUri(uri) {
  const m = /^data:([^;,]*)(;base64)?,/.exec(uri);
  if (!m) return null;
  const body = uri.slice(m[0].length);
  const text = m[2] ? atob(body.replace(/\s/g, "")) : decodeURIComponent(body);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return { bytes, mime: m[1] };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function nodeMatrix(n) {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix.map(Number);
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
const srgb = (v) => { const c = Math.min(1, Math.max(0, v)); return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055; };

/* `files(name)` gives the bytes of a side file the user also chose (.bin,
   textures), or null. */
export function parseGLTF(bytes, files = () => null) {
  const glb = isGLB(bytes);
  const { json, bin } = glb ? readGLB(bytes) : { json: new TextDecoder().decode(bytes), bin: null };
  let doc;
  try { doc = JSON.parse(json); } catch (_) { fail("broken"); }
  if (!doc || typeof doc !== "object" || !String(doc.asset?.version || "").startsWith("2")) fail("version", String(doc?.asset?.version || "?"));
  const required = doc.extensionsRequired || [], used = doc.extensionsUsed || [];
  if (required.concat(used).includes("KHR_draco_mesh_compression") &&
    (required.includes("KHR_draco_mesh_compression") || (doc.meshes || []).some((m) => m.primitives?.some((p) => p.extensions?.KHR_draco_mesh_compression)))) fail("draco");
  if (required.includes("EXT_meshopt_compression") || (doc.bufferViews || []).some((v) => v.extensions?.EXT_meshopt_compression)) fail("meshopt");
  const unknown = required.find((x) => !KNOWN_REQUIRED.has(x));
  if (unknown) fail("extension", unknown);

  const notes = new Set();
  const buffers = (doc.buffers || []).map((b, i) => {
    if (b.uri == null) { if (i === 0 && bin) return bin; fail("broken"); }
    const inline = dataUri(b.uri);
    const got = inline ? inline.bytes : files(decodeURIComponent(b.uri));
    if (!got) fail("missing", decodeURIComponent(b.uri));
    return got;
  });
  const slice = (viewIndex) => {
    const v = doc.bufferViews?.[viewIndex], b = v && buffers[v.buffer];
    if (!b || (v.byteOffset || 0) + v.byteLength > b.length) fail("broken");
    return { bytes: b.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), stride: v.byteStride || 0 };
  };
  function read(accessorIndex, wantFloat) {
    const a = doc.accessors?.[accessorIndex];
    const type = a && COMPONENT[a.componentType], n = a && SIZE[a.type];
    if (!type || !n || !(a.count >= 0)) fail("broken");
    const [Type, max] = type, size = Type.BYTES_PER_ELEMENT;
    const Out = wantFloat ? Float32Array : Uint32Array, out = new Out(a.count * n);
    const fill = (view, byteOffset, count, into) => {
      const { bytes: src, stride } = slice(view), step = stride || size * n;
      if (count && byteOffset + step * (count - 1) + size * n > src.length) fail("broken");
      const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
      const get = { 5120: "getInt8", 5121: "getUint8", 5122: "getInt16", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" }[a.componentType];
      const scale = wantFloat && a.normalized && max ? 1 / max : 1;
      for (let i = 0; i < count; i++) {
        const to = into(i) * n;
        for (let k = 0; k < n; k++) out[to + k] = dv[get](byteOffset + i * step + k * size, true) * scale;
      }
    };
    if (a.bufferView != null) fill(a.bufferView, a.byteOffset || 0, a.count, (i) => i);
    if (a.sparse) {
      const s = a.sparse, ix = s.indices, iv = slice(ix.bufferView), dv = new DataView(iv.bytes.buffer, iv.bytes.byteOffset, iv.bytes.byteLength);
      const size2 = ix.componentType === 5125 ? 4 : ix.componentType === 5123 ? 2 : 1;
      const at = (i) => { const o = (ix.byteOffset || 0) + i * size2; return size2 === 4 ? dv.getUint32(o, true) : size2 === 2 ? dv.getUint16(o, true) : dv.getUint8(o); };
      fill(s.values.bufferView, s.values.byteOffset || 0, s.count, at);
    }
    return out;
  }

  const imageCache = new Map();
  function image(textureIndex) {
    const tex = doc.textures?.[textureIndex];
    const src = tex && (tex.source ?? tex.extensions?.EXT_texture_webp?.source);
    if (src == null) { if (tex) notes.add("texture"); return null; }
    if (imageCache.has(src)) return imageCache.get(src);
    const img = doc.images?.[src];
    let out = null;
    if (img?.bufferView != null) out = { bytes: slice(img.bufferView).bytes, mime: img.mimeType || "" };
    else if (img?.uri) {
      const inline = dataUri(img.uri), name = inline ? "" : decodeURIComponent(img.uri);
      const got = inline ? inline.bytes : files(name);
      if (got) out = { bytes: got, mime: inline?.mime || img.mimeType || "" };
      else notes.add("texture");
    }
    imageCache.set(src, out);
    return out;
  }
  const plain = { name: "", color: [0.8, 0.8, 0.8], metal: 0, rough: 0.7, opacity: 1, image: null };
  const materials = (doc.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness || {}, sg = m.extensions?.KHR_materials_pbrSpecularGlossiness;
    const c = (sg ? sg.diffuseFactor : p.baseColorFactor) || [1, 1, 1, 1], tex = sg ? sg.diffuseTexture : p.baseColorTexture;
    const glass = Number(m.extensions?.KHR_materials_transmission?.transmissionFactor) || 0;
    return {
      name: String(m.name || "").slice(0, 60), color: [srgb(c[0]), srgb(c[1]), srgb(c[2])],
      metal: sg ? 0 : p.metallicRoughnessTexture ? Math.min(p.metallicFactor ?? 1, 0.4) : p.metallicFactor ?? 1,
      rough: sg ? 1 - (sg.glossinessFactor ?? 1) : p.roughnessFactor ?? 1,
      opacity: m.alphaMode === "BLEND" ? c[3] ?? 1 : glass > 0.5 ? 0.35 : 1,
      image: tex ? image(tex.index) : null, texCoord: tex?.texCoord || 0,
    };
  });

  const parts = [];
  function addMesh(meshIndex, m) {
    const mirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;
    for (const p of doc.meshes?.[meshIndex]?.primitives || []) {
      const mode = p.mode ?? 4;
      if (mode < 4 || p.attributes?.POSITION == null) { notes.add("lines"); continue; }
      const material = materials[p.material] || plain;
      const position = read(p.attributes.POSITION, true);
      const normal = p.attributes.NORMAL != null ? read(p.attributes.NORMAL, true) : null;
      const uvAt = p.attributes["TEXCOORD_" + (material.texCoord || 0)];
      const uv = uvAt != null && material.image ? read(uvAt, true) : null;
      let index = p.indices != null ? read(p.indices, false) : null;
      const count = position.length / 3;
      if (mode !== 4) index = unroll(index, count, mode);
      for (let i = 0; i < position.length; i += 3) {
        const x = position[i], y = position[i + 1], z = position[i + 2];
        position[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
        position[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        position[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      }
      if (normal) transformNormals(normal, m);
      if (mirrored) {
        if (!index) { index = new Uint32Array(count - count % 3); for (let i = 0; i < index.length; i++) index[i] = i; }
        for (let i = 0; i + 2 < index.length; i += 3) { const t = index[i + 1]; index[i + 1] = index[i + 2]; index[i + 2] = t; }
      }
      parts.push({ position, normal, uv, index, material });
    }
  }
  const seen = new Set();
  function visit(i, parent) {
    const n = doc.nodes?.[i];
    if (!n || seen.has(i)) return; // a node has one parent; a loop is a broken file
    seen.add(i);
    const world = multiply(parent, nodeMatrix(n));
    if (n.mesh != null) addMesh(n.mesh, world);
    (n.children || []).forEach((c) => visit(c, world));
  }
  const scene = doc.scenes?.[doc.scene ?? 0];
  const children = new Set((doc.nodes || []).flatMap((n) => n.children || []));
  (scene?.nodes || (doc.nodes || []).map((_, i) => i).filter((i) => !children.has(i))).forEach((i) => visit(i, IDENTITY));
  if (!parts.length) fail("empty");
  return { parts, notes: [...notes] };
}

function unroll(index, count, mode) {
  const at = index ? (i) => index[i] : (i) => i, n = index ? index.length : count, out = [];
  for (let i = 0; i + 2 < n; i++) {
    if (mode === 6) out.push(at(0), at(i + 1), at(i + 2));
    else if (i % 2) out.push(at(i + 1), at(i), at(i + 2));
    else out.push(at(i), at(i + 1), at(i + 2));
  }
  return new Uint32Array(out);
}
// by the cofactor matrix, so an unevenly scaled node keeps true normals
function transformNormals(n, m) {
  const c = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
    m[9] * m[2] - m[10] * m[1], m[10] * m[0] - m[8] * m[2], m[8] * m[1] - m[9] * m[0],
    m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];
  const s = m[0] * c[0] + m[1] * c[3] + m[2] * c[6] < 0 ? -1 : 1;
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i], y = n[i + 1], z = n[i + 2];
    const X = c[0] * x + c[1] * y + c[2] * z, Y = c[3] * x + c[4] * y + c[5] * z, Z = c[6] * x + c[7] * y + c[8] * z;
    const L = s * (Math.hypot(X, Y, Z) || 1);
    n[i] = X / L; n[i + 1] = Y / L; n[i + 2] = Z / L;
  }
}

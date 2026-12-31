// Importing furniture from GLB / OBJ / STL files.
import test from "node:test";
import assert from "node:assert/strict";
import { readModelFiles } from "../js/model_import/read.js";
import { decodePart, encodeMesh, guessUnit, meshBounds, mergeParts, orient, silhouette, simplify, triangleCount, withNormals } from "../js/model_import/mesh.js";
import { cleanMeshModel, meshModelKey, registerMeshModel, usedMeshModels } from "../js/mesh_models.js";

const text = (s) => new TextEncoder().encode(s);
const BOX = { v: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  f: [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]] };
const tris = BOX.f.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]);
function glb(doc, bin) {
  const pad = (b, fill) => { const o = new Uint8Array(Math.ceil(b.length / 4) * 4).fill(fill); o.set(b); return o; };
  const j = pad(text(JSON.stringify(doc)), 32), b = pad(bin, 0), out = new Uint8Array(28 + j.length + b.length), v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true);
  v.setUint32(12, j.length, true); v.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  v.setUint32(20 + j.length, b.length, true); v.setUint32(24 + j.length, 0x004e4942, true); out.set(b, 28 + j.length);
  return out;
}
function boxGLB(extra = {}, node = {}) {
  const bin = new Uint8Array(96 + 72);
  new Float32Array(bin.buffer, 0, 24).set(BOX.v.flat()); new Uint16Array(bin.buffer, 96, 36).set(tris);
  return glb({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ children: [1], scale: [2, 1, 1] }, { mesh: 0, translation: [1, 0, 0], ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2140411, 0, 0, 1], metallicFactor: 0, roughnessFactor: 0.4 } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: "VEC3" }, { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR" }],
    bufferViews: [{ buffer: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }], buffers: [{ byteLength: 168 }], ...extra }, bin);
}
const near = (a, b, e = 1e-5) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} vs ${b}`));
// outward volume: positive only when every face still winds outward
function volume(parts) {
  let s = 0;
  for (const p of parts) for (let i = 0; i < (p.index ? p.index.length : p.position.length / 3); i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const v = (p.index ? p.index[i + k] : i + k) * 3; return [...p.position.subarray(v, v + 3)]; });
    s += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return s;
}

test("GLB: node transforms, colour and mirrored nodes", () => {
  const got = readModelFiles([{ name: "My_chair.glb", bytes: boxGLB() }]);
  assert.equal(got.name, "My chair"); assert.equal(got.kind, "gltf");
  const b = meshBounds(got.parts);
  near(b.min, [2, 0, 0]); near(b.size, [2, 1, 1]);
  near(got.parts[0].material.color, [0.5, 0, 0], 1e-3);
  assert.ok(Math.abs(volume(got.parts) - 2) < 1e-5);
  const mirrored = readModelFiles([{ name: "a.glb", bytes: boxGLB({}, { scale: [-1, 1, 1] }) }]);
  assert.ok(volume(mirrored.parts) > 1.9, "a mirrored node is not inside out");
});

test("compressed and broken files are named, not half read", () => {
  const code = (files) => { try { readModelFiles(files); } catch (e) { return e.code; } return null; };
  assert.equal(code([{ name: "a.glb", bytes: boxGLB({ extensionsUsed: ["KHR_draco_mesh_compression"], extensionsRequired: ["KHR_draco_mesh_compression"] }) }]), "draco");
  assert.equal(code([{ name: "a.glb", bytes: boxGLB().slice(0, 300) }]), "broken");
  assert.equal(code([{ name: "a.glb", bytes: boxGLB({ bufferViews: [{ buffer: 0, byteLength: 9999 }, { buffer: 0, byteLength: 72 }] }) }]), "broken");
  assert.equal(code([{ name: "a.gltf", bytes: text(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "chair.bin", byteLength: 1 }] })) }]), "missing");
  assert.equal(code([{ name: "a.obj", bytes: text("v 0 0 0\nf 1 2 3\n") }]), "broken");
  assert.equal(code([{ name: "a.fbx", bytes: text("x") }]), "type");
});

test("OBJ with materials, quads and negative indices; STL in both forms", () => {
  const obj = ["mtllib box.mtl", ...BOX.v.map((v) => "v " + v.join(" ")), "usemtl red", ...BOX.f.slice(0, 3).map((f) => "f " + f.map((i) => i + 1).join(" ")),
    "usemtl blue", ...BOX.f.slice(3).map((f) => "f " + f.map((i) => i - 8).join(" "))].join("\n");
  const got = readModelFiles([{ name: "box.obj", bytes: text(obj) }, { name: "box.mtl", bytes: text("newmtl red\nKd 1 0 0\nnewmtl blue\nKd 0 0 1\nd 0.5\n") }]);
  assert.deepEqual(got.parts.map((p) => [p.material.color, p.material.opacity]), [[[1, 0, 0], 1], [[0, 0, 1], 0.5]]);
  assert.equal(triangleCount(got.parts), 12);
  assert.ok(Math.abs(volume(got.parts) - 1) < 1e-6);
  const stl = new Uint8Array(84 + 50 * 12), dv = new DataView(stl.buffer); stl.set(text("solid but binary")); dv.setUint32(80, 12, true);
  tris.forEach((v, i) => BOX.v[v].forEach((c, k) => dv.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + k * 4, c, true)));
  const ascii = "solid x\n" + tris.map((v) => "vertex " + BOX.v[v].join(" ")).join("\n") + "\nendsolid";
  for (const bytes of [stl, text(ascii)]) assert.ok(Math.abs(volume(readModelFiles([{ name: "b.stl", bytes }]).parts) - 1) < 1e-6);
});

test("turning keeps the model right way out and moves the front where asked", () => {
  const { parts } = readModelFiles([{ name: "a.glb", bytes: boxGLB() }]);
  for (const up of ["+y", "-y", "+z", "-z", "+x", "-x"]) for (const turn of [0, 1, 2, 3]) assert.ok(volume(orient(parts, up, turn)) > 1.99, up + turn);
  const point = [{ position: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), normal: null, index: null }];
  near([...orient(point, "+z")[0].position.subarray(0, 3)], [0, 1, 0]);
  near([...orient(point, "+y", 1)[0].position.subarray(0, 3)], [1, 0, 0]);
  assert.deepEqual([guessUnit([0.8, 1, 0.7]), guessUnit([80, 90, 70]), guessUnit([800, 900, 700]), guessUnit([800, 1, 1], "gltf")], ["m", "cm", "mm", "m"]);
});

function sphere(n) {
  const position = [], index = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const a = Math.PI * i / n, b = 2 * Math.PI * j / n; position.push(Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)); }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const v = i * (n + 1) + j; index.push(v, v + 1, v + n + 1, v + 1, v + n + 2, v + n + 1); }
  return { position: new Float32Array(position), normal: null, uv: null, index: new Uint32Array(index), material: { color: [1, 1, 1], metal: 0, rough: 1, opacity: 1, image: null } };
}
test("a dense model is thinned to the limit without losing its shape", () => {
  const parts = mergeParts([withNormals(sphere(160))]), out = simplify(parts, 5000), n = triangleCount(out);
  assert.ok(n <= 5000 && n > 2500, String(n));
  near(meshBounds(out).size, [2, 2, 2], 0.06);
  assert.ok(Math.abs(Math.abs(volume(out)) - 4.19) < 0.2, String(volume(out)));
});

test("silhouette, compact storage and what a project carries", () => {
  // an L seen from above: two boxes
  const block = (x, z, w, d) => { const p = readModelFiles([{ name: "a.stl", bytes: text("solid\n" + tris.map((v) => { const [a, b, c] = BOX.v[v]; return `vertex ${x + a * w} ${b} ${z + c * d}`; }).join("\n")) }]).parts[0]; return p; };
  const parts = simplify(mergeParts([block(0, 0, 200, 60), block(0, 60, 60, 100)].map(withNormals)), 1000), box = meshBounds(parts);
  const loops = silhouette(parts, box);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 6, JSON.stringify(loops));
  const area = Math.abs(loops[0].reduce((s, p, i, l) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  assert.ok(Math.abs(area - 18000 / 32000) < 0.03, String(area));
  const def = { name: "L", w: box.size[0], h: box.size[1], d: box.size[2], outline: loops, parts: encodeMesh(parts, box) };
  def.key = meshModelKey(def);
  const back = decodePart(def.parts[0]);
  assert.equal(back.idx.length / 3, triangleCount(parts));
  assert.ok(cleanMeshModel(JSON.parse(JSON.stringify(def))));
  assert.equal(cleanMeshModel({ ...def, key: "sofa" }), null, "a file cannot replace a built-in piece");
  assert.equal(cleanMeshModel({ ...def, parts: [{ ...def.parts[0], idx: def.parts[0].pos }] }), null, "indices outside the mesh are refused");
  assert.equal(registerMeshModel(def), def.key);
  const item = { type: def.key }, scene = { items: [item] };
  assert.deepEqual(usedMeshModels({ items: [], workspace: { activeFloor: "a", floors: [{ id: "b", scene }] } }).map((m) => m.key), [def.key]);
  assert.equal(usedMeshModels({ items: [item], workspace: { designOptions: [{ floors: [{ scene }] }] } }).length, 1);
  assert.equal(usedMeshModels({ items: [{ type: "sofa" }], workspace: {} }).length, 0);
});

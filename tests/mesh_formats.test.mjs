import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { MESH_UNITS, parseMeshFile, parseObj, parseStl } from "../js/core/mesh_formats.js";
import { decodeMeshPayload, encodeMeshPayload, meshFeatures, referenceMatrix, snapMeshPoint, toEditorPositions, transformVertices, verticesBounds } from "../js/core/reference_mesh.js";

const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
const corners = (a, b, c) => [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
const boxSoup = (a, b, c) => faces.flatMap((f) => [f[0], f[1], f[2], f[0], f[2], f[3]].flatMap((i) => corners(a, b, c)[i]));

function binaryStl(soup, header = "solid lies about being ascii") {
  const bytes = new Uint8Array(84 + soup.length / 9 * 50), view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode(header)); view.setUint32(80, soup.length / 9, true);
  soup.forEach((v, i) => view.setFloat32(84 + Math.floor(i / 9) * 50 + 12 + i % 9 * 4, v, true));
  return bytes;
}

function zip(entries) {
  const chunks = [], directory = []; let at = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text), body = deflateRawSync(raw), label = Buffer.from(name), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(label.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(label.length, 28); central.writeUInt32LE(at, 42);
    chunks.push(local, label, body); directory.push(central, label); at += 30 + label.length + body.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...chunks, central, end]));
}

test("binary STL whose header says 'solid' and ASCII STL read the same box", () => {
  const soup = boxSoup(10, 20, 30), binary = parseStl(binaryStl(soup));
  assert.deepEqual([...binary.positions], soup);
  let text = "solid box\n";
  for (let i = 0; i < soup.length; i += 9) text += `facet normal 0 0 0\nouter loop\n${[0, 3, 6].map((k) => `vertex ${soup[i + k]} ${soup[i + k + 1]} ${soup[i + k + 2]}e0`).join("\n")}\nendloop\nendfacet\n`;
  assert.deepEqual([...parseStl(new TextEncoder().encode(text + "endsolid")).positions], soup);
  assert.throws(() => parseStl(binaryStl(soup, "x").subarray(0, 300)), /truncated/);
});

test("OBJ: negative indices, texture refs and a concave face", () => {
  const mesh = parseObj("v 0 0 0\nv 4 0 0\nv 4 4 0\nv 2 1 0\nv 0 4 0\nf -5/1 2//3 3/2/1 4 5\n");
  assert.equal(mesh.positions.length, 27);
  let area = 0; const p = mesh.positions;
  for (let i = 0; i < 27; i += 9) { const a = ((p[i + 3] - p[i]) * (p[i + 7] - p[i + 1]) - (p[i + 6] - p[i]) * (p[i + 4] - p[i + 1])) / 2; assert.ok(a > 0); area += a; }
  assert.equal(area, 10);                                  // the notch is not filled
});

test("3MF: units, nested component transforms and production-extension paths", async () => {
  const [a, b, c] = [1, 1, 1], vertices = corners(a, b, c).map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("");
  const triangles = faces.flatMap((f) => [[f[0], f[1], f[2]], [f[0], f[2], f[3]]]).map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join("");
  const file = zip([
    ["_rels/.rels", `<Relationships><Relationship Target="/3D/main.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`],
    ["3D/main.model", `<?xml version="1.0"?><model unit="inch" xmlns:p="x"><resources><object id="2" type="model"><components><component p:path="/3D/part.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></components></object></resources><build><item objectid="2" transform="0 1 0 -1 0 0 0 0 1 0 0 7"/></build></model>`],
    ["3D/part.model", `<model unit="inch"><resources><object id="1" name="cube"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources></model>`],
  ]);
  const mesh = await parseMeshFile("thing.3MF", file), bounds = verticesBounds(mesh.positions);
  assert.equal(mesh.unit, "inch"); assert.equal(MESH_UNITS.inch, 2.54); assert.deepEqual(mesh.names, ["cube"]);
  // x+5, then a quarter turn about Z, then z+7.
  assert.deepEqual(bounds, { x0: -1, x1: 0, y0: 5, y1: 6, z0: 7, z1: 8 });
  await assert.rejects(parseMeshFile("a.3mf", new Uint8Array(40)), /not-zip/);
});

test("the document payload is compact and gives the same mesh back after JSON", async () => {
  const soup = [];
  const at = (i, j) => { const u = i / 80 * Math.PI, v = j / 160 * 2 * Math.PI; return [5 * Math.sin(u) * Math.cos(v), 5 * Math.cos(u), 5 * Math.sin(u) * Math.sin(v)]; };
  for (let i = 0; i < 80; i++) for (let j = 0; j < 160; j++) { soup.push(...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i, j + 1)); }
  const payload = JSON.parse(JSON.stringify(await encodeMeshPayload(Float64Array.from(soup)))), mesh = await decodeMeshPayload(payload);
  assert.ok(payload.data.data.length < payload.triangleCount * 50 / 3, "under a third of the binary STL, was " + payload.data.data.length + " for " + payload.triangleCount);
  assert.equal(payload.triangleCount, 80 * 160 * 2 - 320);
  let worst = 0; for (let i = 0; i < mesh.vertices.length; i += 3) worst = Math.max(worst, Math.abs(Math.hypot(mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]) - 5));
  assert.ok(worst < 1e-6, String(worst));
  assert.equal(meshFeatures(mesh.vertices, mesh.indices).closed, true);
});

test("Z-up millimetres land in Y-up centimetres; picks snap to vertex, edge, face", async () => {
  const positions = toEditorPositions(boxSoup(10, 20, 30), { unitCm: 0.1, upAxis: "z" });
  const mesh = await decodeMeshPayload(await encodeMeshPayload(positions)), b = verticesBounds(mesh.vertices);
  [b.x1, b.y1, b.z0].forEach((v, i) => assert.ok(Math.abs(v - [1, 3, -2][i]) < 1e-6));
  const features = meshFeatures(mesh.vertices, mesh.indices);
  assert.equal(features.closed, true); assert.equal(features.lines.length, 24); assert.equal(new Set(features.groups).size, 6);
  const moved = transformVertices(mesh.vertices, referenceMatrix({ x: 10, rz: 90, scale: 2 })), m = verticesBounds(moved);
  [m.x0, m.x1, m.y0, m.y1].forEach((v, i) => assert.ok(Math.abs(v - [4, 10, 0, 2][i]) < 1e-6, i + ":" + v));
  const triangle = [...mesh.indices.subarray(0, 3)], corner = [0, 1, 2].map((k) => mesh.vertices[triangle[0] * 3 + k]);
  assert.equal(snapMeshPoint(corner.map((v) => v + 0.01), triangle, features.lines, mesh.vertices, 0.1).kind, "vertex");
  assert.deepEqual([snapMeshPoint([0.5, 0.01, 0], triangle, features.lines, mesh.vertices, 0.1)].map((s) => [s.kind, s.length.toFixed(3)]), [["edge", "1.000"]]);
  assert.equal(snapMeshPoint([0.5, 0, -1], triangle, features.lines, mesh.vertices, 0.1).kind, "face");
});

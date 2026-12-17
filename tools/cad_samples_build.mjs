#!/usr/bin/env node
/* Builds the CAD editor's welcome-screen samples (js/core/cad_samples.js):
   for each sample it strips a tutorial-reproduction fixture down to design
   intent (assets/cad-samples/<id>.json), rebuilds it through the same Node
   OpenCascade path the tests use, and renders the solid into a small shaded
   thumbnail (assets/cad-samples/<id>.png) with a z-buffered software
   rasterizer, so no GPU or browser is needed.

   node tools/cad_samples_build.mjs [--only id,id] [--check]
   --check rebuilds without writing and fails on any kernel error. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CAD_SAMPLES, CAD_SAMPLE_DIR, shippedCadSample } from "../js/core/cad_samples.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { shapeToMeshData } from "../js/cad_kernel.js";
import { encodePNG } from "./png.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/* Which tutorial-reproduction fixture each sample ships. */
export const CAD_SAMPLE_FIXTURES = {
  "soap-case": "planchard_soap_7_6_browser_recipe.json",
  "bracket": "section-detail-tapered-bracket.json",
  "stepped-tube": "broken-out-stepped-tube.json",
  "o-ring": "oring_configured_native_source.json",
};
/* Twice the tile glyph's 88x62 CSS box, for sharp high-DPI thumbnails. */
const WIDTH = 176, HEIGHT = 124, SUPERSAMPLE = 3;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/* A front-right-above view with Y up, the editor's default isometric feel. */
function viewBasis() {
  const az = 35 * Math.PI / 180, el = 28 * Math.PI / 180;
  const toCamera = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
  const right = unit(cross([0, 1, 0], toCamera));
  return { toCamera, right, up: cross(toCamera, right) };
}

/* Per-corner normals averaged over the triangles that share the corner's
   position and bend less than ~35 degrees from it: curved faces shade smooth,
   real edges stay crisp, whatever normals the mesher returned. */
function smoothNormals(P) {
  const triangles = P.length / 9, faces = [], shared = new Map();
  const keyOf = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].map((v) => Math.round(v * 1e4)).join(",");
  for (let t = 0; t < triangles; t++) {
    const a = [P[t * 9], P[t * 9 + 1], P[t * 9 + 2]], b = [P[t * 9 + 3], P[t * 9 + 4], P[t * 9 + 5]], c = [P[t * 9 + 6], P[t * 9 + 7], P[t * 9 + 8]];
    const n = cross(sub(b, a), sub(c, a));
    faces.push({ weighted: n, normal: unit(n) });
    for (let k = 0; k < 3; k++) {
      const key = keyOf(t * 3 + k);
      if (!shared.has(key)) shared.set(key, []);
      shared.get(key).push(t);
    }
  }
  const out = new Float64Array(P.length), crease = Math.cos(35 * Math.PI / 180);
  for (let t = 0; t < triangles; t++) for (let k = 0; k < 3; k++) {
    const own = faces[t].normal, sum = [0, 0, 0];
    for (const other of shared.get(keyOf(t * 3 + k))) {
      if (dot(faces[other].normal, own) < crease) continue;
      for (let d = 0; d < 3; d++) sum[d] += faces[other].weighted[d];
    }
    const n = unit(sum);
    out.set(n, (t * 3 + k) * 3);
  }
  return out;
}

export function renderThumbnail(mesh, width = WIDTH, height = HEIGHT, ss = SUPERSAMPLE) {
  const P = mesh.positions, N = smoothNormals(P);
  const { toCamera, right, up } = viewBasis();
  const light = unit([-0.35, 0.8, 0.55]);
  const count = P.length / 3, sx = new Float64Array(count), sy = new Float64Array(count), sz = new Float64Array(count);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    sx[i] = dot(p, right); sy[i] = dot(p, up); sz[i] = dot(p, toCamera);
    minX = Math.min(minX, sx[i]); maxX = Math.max(maxX, sx[i]); minY = Math.min(minY, sy[i]); maxY = Math.max(maxY, sy[i]);
  }
  const W = width * ss, H = height * ss, margin = 0.08;
  const scale = Math.min(W * (1 - 2 * margin) / (maxX - minX || 1), H * (1 - 2 * margin) / (maxY - minY || 1));
  const ox = W / 2 - (minX + maxX) / 2 * scale, oy = H / 2 + (minY + maxY) / 2 * scale;
  const depth = new Float64Array(W * H).fill(-Infinity), shade = new Float32Array(W * H);
  for (let t = 0; t < count; t += 3) {
    const xs = [0, 1, 2].map((k) => ox + sx[t + k] * scale), ys = [0, 1, 2].map((k) => oy - sy[t + k] * scale);
    const area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0]);
    if (!area) continue;
    const a = [P[t * 3], P[t * 3 + 1], P[t * 3 + 2]], b = [P[t * 3 + 3], P[t * 3 + 4], P[t * 3 + 5]], c = [P[t * 3 + 6], P[t * 3 + 7], P[t * 3 + 8]];
    const flat = unit(cross(sub(b, a), sub(c, a)));
    const normals = [0, 1, 2].map((k) => N ? [N[(t + k) * 3], N[(t + k) * 3 + 1], N[(t + k) * 3 + 2]] : flat);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((xs[1] - px) * (ys[2] - py) - (xs[2] - px) * (ys[1] - py)) / area;
      const w1 = ((xs[2] - px) * (ys[0] - py) - (xs[0] - px) * (ys[2] - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * sz[t] + w1 * sz[t + 1] + w2 * sz[t + 2], at = y * W + x;
      if (z <= depth[at]) continue;
      depth[at] = z;
      let n = unit([0, 1, 2].reduce((sum, k) => [sum[0] + normals[k][0] * [w0, w1, w2][k], sum[1] + normals[k][1] * [w0, w1, w2][k], sum[2] + normals[k][2] * [w0, w1, w2][k]], [0, 0, 0]));
      if (dot(n, toCamera) < 0) n = [-n[0], -n[1], -n[2]];
      const diffuse = Math.max(0, dot(n, light)), rim = Math.pow(1 - Math.max(0, dot(n, toCamera)), 2);
      shade[at] = Math.min(1, 0.42 + 0.5 * diffuse + 0.12 * dot(n, toCamera) - 0.12 * rim);
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const tint = [246, 248, 252];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let cover = 0, lit = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const at = (y * ss + j) * W + x * ss + i;
      if (depth[at] === -Infinity) continue;
      cover++; lit += shade[at];
    }
    const o = (y * width + x) * 4;
    if (!cover) continue;
    const s = lit / cover;
    for (let k = 0; k < 3; k++) data[o + k] = Math.round(tint[k] * s);
    data[o + 3] = Math.round(255 * cover / (ss * ss));
  }
  return { width, height, data };
}

/* Rebuilds one shipped sample document; returns the run (caller releases). */
export async function rebuildCadSample(document) {
  const compiled = compileKernelFeatureTree(document);
  if (!compiled.ok) throw new Error((compiled.issues[0] && compiled.issues[0].message) || "feature history does not compile");
  return regenerateFeatures({ ...compiled.document, features: compiled.features });
}

async function main() {
  const args = process.argv.slice(2), check = args.includes("--check");
  const onlyAt = args.indexOf("--only"), only = onlyAt >= 0 ? new Set(args[onlyAt + 1].split(",")) : null;
  mkdirSync(ROOT + CAD_SAMPLE_DIR, { recursive: true });
  let failed = false;
  for (const sample of CAD_SAMPLES) {
    if (only && !only.has(sample.id)) continue;
    const fixture = JSON.parse(readFileSync(ROOT + "tests/fixtures/" + CAD_SAMPLE_FIXTURES[sample.id], "utf8"));
    const shipped = shippedCadSample(fixture);
    const run = await rebuildCadSample(shipped);
    try {
      const errors = run.issues.filter((issue) => issue.severity === "error");
      if (!run.ok || errors.length || !run.finalShape) { failed = true; console.error(sample.id + ": " + JSON.stringify(errors)); continue; }
      if (check) { console.log(sample.id + ": ok"); continue; }
      writeFileSync(ROOT + CAD_SAMPLE_DIR + sample.id + ".json", JSON.stringify(shipped, null, 1) + "\n");
      const png = encodePNG(renderThumbnail(await shapeToMeshData(run.finalShape)));
      writeFileSync(ROOT + CAD_SAMPLE_DIR + sample.id + ".png", png);
      console.log(sample.id + ": wrote json + png (" + png.length + " bytes)");
    } finally { releaseRegeneration(run); }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

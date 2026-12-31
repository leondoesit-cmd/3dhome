import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as core from "../vendor/three/three.webgpu.js";
import { coveFalloff, distanceToLoop } from "../js/room_ceiling.js";
import { toneMapRows } from "../js/photomode/tone_map.js";

const read = file => readFileSync(new URL("../js/" + file, import.meta.url), "utf8");
function tracer() {
  const worker = vm.createContext({});
  for (const file of ["pt-scene.js", "pt-worker.js"]) vm.runInContext(read(file), worker);
  return worker;
}
const camera = { pos: [0, 0, 0], fwd: [0, 0, 1], up: [0, 1, 0], fov: 60 };
const flat = v => ({ zenith: [v, v, v], horizon: [v, v, v], ground: [v, v, v] });
const paint = more => ({ color: [0.8, 0.8, 0.8], rough: 1, metal: 0, opacity: 1, ...more });
let state = 7;
const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;

// quad with corners a, a+u, a+u+v, a+v as one mesh primitive
function quad(m, a, u, v) {
  const at = (i, j) => a.map((c, k) => c + i * u[k] + j * v[k]);
  return { t: "m", m, p: Float32Array.from([at(0, 0), at(1, 0), at(1, 1), at(0, 0), at(1, 1), at(0, 1)].flat()) };
}

test("the search tree returns the same hits and shadows as testing every triangle", () => {
  const w = tracer(), p = new Float32Array(600 * 9);
  for (let i = 0; i < 600; i++) {
    const c = [0, 1, 2].map(() => (random() - 0.5) * 400), size = i % 50 ? 12 : 300;
    for (let k = 0; k < 9; k++) p[i * 9 + k] = c[k % 3] + (random() - 0.5) * size;
  }
  w.initScene({ camera, sky: flat(0), materials: [paint(), paint({ opacity: 0.4 })],
    prims: [{ t: "m", m: 0, p: p.slice(0, 2700) }, { t: "m", m: 1, p: p.slice(2700) }] });
  assert.equal(w.NP, 600);
  assert.deepEqual([...w.PRIM_ORDER].sort((a, b) => a - b), Array.from({ length: 600 }, (_, i) => i));
  let hits = 0;
  for (let r = 0; r < 400; r++) {
    const o = [0, 1, 2].map(() => (random() - 0.5) * 500), d = o.map(c => (random() - 0.5) * 300 - c);
    const l = Math.hypot(...d), dir = d.map(c => c / l);
    w.hT = 1e30;
    w.hMat = -1;
    for (let i = 0; i < w.NP; i++) w.isect(...o, ...dir, i);
    const expected = w.hMat < 0 ? null : w.hT;
    let light = 1;
    for (let i = 0; i < w.NP; i++) {
      w.hT = 300;
      w.hMat = -1;
      w.isect(...o, ...dir, i);
      const cos = Math.abs(dir[0] * w.hNx + dir[1] * w.hNy + dir[2] * w.hNz);
      // a pane: what Fresnel leaves, through 40% of a 0.8 tint
      if (w.hMat >= 0) light *= w.hMat ? (1 - 0.06 - 0.94 * (1 - cos) ** 5) * (1 - 0.2 * 0.4) * (1 - 0.4 / 4) : 0;
    }
    assert.equal(w.trace(...o, ...dir, 1e30) ? w.hT : null, expected);
    assert.ok(Math.abs(w.shadowTrace(...o, ...dir, 300) - (light < 0.05 ? 0 : light)) < 1e-6); // opacity is stored in 32 bits
    if (expected) hits++;
  }
  assert.ok(hits > 100);
});

test("a cove's lit ceiling fades smoothly away from its strip, as the live view's does", () => {
  const w = tracer(), glow = { loop: [-100, -100, 100, -100, 100, 100, -100, 100], height: 25 };
  const scene = { camera: { pos: [0, 0, 0], fwd: [0, 1, 0], up: [0, 0, 1], fov: 90 }, sky: flat(0),
    materials: [paint({ color: [0, 0, 0], emissive: [1, 1, 1], emissiveI: 1, glow })], prims: [quad(0, [-200, 100, -200], [400, 0, 0], [0, 0, 400])] };
  const W = 40, out = w.renderRows(scene, W, W, 0, W, 3, 16), row = Array.from({ length: W }, (_, i) => out[(W / 2 * W + i) * 3]);
  const at = x => coveFalloff(distanceToLoop(x, 0, [[-100, -100], [100, -100], [100, 100], [-100, 100]].map(([x, z]) => ({ x, z }))), 25);
  const lit = Math.max(...row), half = row.slice(0, W / 2), dark = half.at(-1);
  assert.ok(Math.abs(dark / lit - at(0) / at(98)) < 0.03);
  for (let i = 1; i < half.length; i++) assert.ok(half[i] < half[i - 1], "no flat step and no jump back at " + i);
});

test("a packed scene renders the same pixels as the scene it came from", () => {
  const scene = { camera, sky: flat(1), materials: [paint()], prims: [quad(0, [-50, -50, 100], [100, 0, 0], [0, 100, 0])] };
  const first = tracer(), second = tracer();
  const expected = first.renderRows(scene, 8, 6, 0, 6, 3, 2);
  second.initScene({ ...scene, prims: [] }, first.packScene());
  const acc = new Float64Array(8 * 6 * 3);
  for (let pass = 1; pass <= 2; pass++) second.renderPass(8, 6, 0, 1, 6, 3, pass, acc);
  assert.deepEqual(Float32Array.from(acc, v => v / 2), Float32Array.from(expected));
});

test("aiming at a window changes the noise of a room, not its brightness", () => {
  // a closed 400 cm box with one 120 cm hole in the far wall
  const W = 200, wall = [
    quad(0, [-W, -W, -W], [400, 0, 0], [0, 0, 400]), quad(0, [-W, W, -W], [400, 0, 0], [0, 0, 400]),
    quad(0, [-W, -W, -W], [0, 400, 0], [0, 0, 400]), quad(0, [W, -W, -W], [0, 400, 0], [0, 0, 400]),
    quad(0, [-W, -W, -W], [400, 0, 0], [0, 400, 0]),
    quad(0, [-W, -W, W], [400, 0, 0], [0, 140, 0]), quad(0, [-W, 60, W], [400, 0, 0], [0, 140, 0]),
    quad(0, [-W, -60, W], [140, 0, 0], [0, 120, 0]), quad(0, [60, -60, W], [140, 0, 0], [0, 120, 0]),
  ];
  const scene = { camera: { ...camera, fwd: [0, 0, -1] }, sky: flat(1), materials: [paint()], prims: wall };
  const blind = tracer().renderRows(scene, 16, 12, 0, 12, 5, 400);
  const aimed = tracer().renderRows({ ...scene, portals: [{ p: [0, 0, W], n: [0, -1], w: 120, h: 120 }] }, 16, 12, 0, 12, 5, 400);
  assert.ok(mean(blind) > 0.02);
  assert.ok(Math.abs(mean(aimed) / mean(blind) - 1) < 0.04, mean(aimed) + " against " + mean(blind));
});

test("a lit bulb is counted once by the surfaces its sampled light reaches", () => {
  const bulb = { t: "s", m: 1, inv: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 40], r: 3, aabb: [-3, -3, -43, 3, 3, -37] };
  const scene = lamp => ({ camera, sky: flat(0),
    materials: [paint(), paint({ emissive: [1, 1, 1], emissiveI: 200, lamp })],
    prims: [quad(0, [-300, -300, 100], [600, 0, 0], [0, 600, 0]), bulb],
    lights: [{ p: [0, 0, -40], r: 3, color: [1, 1, 1], power: 0.02 }] });
  const once = mean(tracer().renderRows(scene(true), 16, 12, 0, 12, 5, 64));
  const alone = mean(tracer().renderRows({ ...scene(true), prims: scene(true).prims.slice(0, 1) }, 16, 12, 0, 12, 5, 64));
  assert.ok(once > 0 && Math.abs(once / alone - 1) < 0.02, once + " against " + alone);
});

test("the noise filter calms the light but keeps the surface pattern sharp", () => {
  let out;
  const self = { postMessage(frame) { out = frame; } };
  vm.runInNewContext(read("photo_denoise.js"), { self });
  const W = 48, H = 48, n = W * H;
  const hdr = new Float32Array(n * 3), alb = new Float32Array(n * 3), nrm = new Float32Array(n * 3), vr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const stripe = (i % W) % 4 < 2 ? 0.8 : 0.2, light = 0.5 + (random() - 0.5) * 0.6;
    for (let c = 0; c < 3; c++) {
      alb[i * 3 + c] = stripe;
      hdr[i * 3 + c] = stripe * light;
    }
    nrm[i * 3 + 1] = 1;
    vr[i] = stripe * stripe * 0.03;
  }
  self.onmessage({ data: { W, H, hdr, alb, nrm, vr, amount: 1, glow: 0 } });
  const spread = (frame, stripe) => {
    const v = [];
    for (let i = 0; i < n; i++) if (Math.abs(alb[i * 3] - stripe) < 0.01) v.push(frame[i * 3]);
    const m = mean(v);
    return { m, sd: Math.sqrt(mean(v.map(x => (x - m) ** 2))) };
  };
  for (const stripe of [0.2, 0.8]) {
    assert.ok(Math.abs(spread(out, stripe).m - stripe * 0.5) < stripe * 0.05);
    assert.ok(spread(out, stripe).sd < spread(hdr, stripe).sd / 4);
  }
  assert.ok(out.every(Number.isFinite));
});

test("lens glow spreads a highlight without adding light", () => {
  let out;
  const self = { postMessage(frame) { out = frame; } };
  vm.runInNewContext(read("photo_denoise.js"), { self });
  const W = 64, H = 64, hdr = new Float32Array(W * H * 3).fill(0.1);
  hdr.fill(6, (32 * W + 32) * 3, (32 * W + 34) * 3);
  const before = mean(hdr);
  self.onmessage({ data: { W, H, hdr, amount: 0, glow: 0.05 } });
  assert.ok(out[(32 * W + 36) * 3] > 0.1);
  assert.ok(Math.abs(mean(out) / before - 1) < 0.01);
});

test("the 3D-view look follows three's own ACES curve and every look stays monotonic", () => {
  const { TSL } = core, tone = new core.StandardNodeLibrary().getToneMappingFunction(core.ACESFilmicToneMapping);
  assert.ok(tone && TSL);
  // grey is a fixed point of both matrices up to their row sums, so the scalar curve is enough
  const grey = x => {
    const v = x / 0.6, f = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
    return Math.max(0, Math.min(1, f));
  };
  const levels = [0, 0.02, 0.05, 0.18, 0.4, 1, 3, 20];
  const src = Float32Array.from(levels.flatMap(v => [v, v, v]));
  for (const look of ["view", "natural"]) {
    const data = new Uint8ClampedArray(levels.length * 4);
    toneMapRows(src, data, levels.length, 0, 1, 1, look);
    for (let i = 0; i < levels.length; i++) {
      assert.equal(data[i * 4 + 3], 255);
      assert.ok(Math.max(...data.slice(i * 4, i * 4 + 3)) - Math.min(...data.slice(i * 4, i * 4 + 3)) <= 2, look + " tints grey");
      if (i) assert.ok(data[i * 4] >= data[i * 4 - 4]);
      if (look === "view")
        assert.ok(Math.abs(data[i * 4] - 255 * new core.Color().setScalar(grey(levels[i])).convertLinearToSRGB().r) <= 2);
    }
    assert.ok(data[(levels.length - 1) * 4] > 235);
  }
});

const average = (scene, spp = 48) => mean(tracer().renderRows(scene, 24, 16, 0, 16, 5, spp));
// a floor under the camera, tilted so it is seen from steep to grazing
const floorAt = angle => ({ pos: [0, 100, 0], fwd: [0, -Math.sin(angle), Math.cos(angle)], up: [0, Math.cos(angle), Math.sin(angle)], fov: 10 });

test("white furnace: no finish returns more light than a uniform surrounding gives it", () => {
  const sky = flat(1 / 1.35), floor = m => [quad(m, [-9000, 0, -9000], [18000, 0, 0], [0, 0, 18000])];
  for (const finish of [{}, { rough: 0.3 }, { rough: 0.1 }, { rough: 0.35, coat: 0.45, coatRough: 0.06 }, { rough: 0.4, metal: 1 }, { rough: 0.5, metal: 0.5 }])
    for (const angle of [1.4, 0.12]) {
      const got = average({ camera: floorAt(angle), sky, materials: [paint({ ...finish, color: [1, 1, 1] })], prims: floor(0) });
      assert.ok(got <= 1.01 && got > (finish.metal ? 0.45 : 0.9), JSON.stringify(finish) + " at " + angle + ": " + got);
    }
});

test("lights sampled directly give what the bounce would have found, coated and grazing alike", () => {
  // the open side of a black box, once as a sampled window and once left to the bounces
  const z = 300, black = paint({ color: [0, 0, 0] });
  const scene = (finish, angle, portals) => ({ camera: floorAt(angle), sky: flat(1), materials: [paint(finish), black], portals,
    prims: [quad(0, [-150, 0, -50], [300, 0, 0], [0, 0, 350]), quad(1, [-150, 250, -50], [300, 0, 0], [0, 0, 350]),
      quad(1, [-150, 0, -50], [0, 250, 0], [0, 0, 350]), quad(1, [150, 0, -50], [0, 250, 0], [0, 0, 350]), quad(1, [-150, 0, -50], [300, 0, 0], [0, 250, 0])] });
  const open = [{ p: [0, 125, z], n: [0, -1], w: 300, h: 250 }];
  for (const finish of [{ rough: 0.3 }, { rough: 0.35, coat: 0.45, coatRough: 0.06 }]) for (const angle of [1.2, 0.45]) {
    const aimed = average(scene(finish, angle, open), 64), free = average(scene(finish, angle, []), 128);
    assert.ok(Math.abs(aimed / free - 1) < 0.08, JSON.stringify(finish) + " at " + angle + ": " + aimed + " against " + free);
  }
});

test("a sill beyond its window's plane keeps the light of its bounces", () => {
  const scene = portals => ({ camera: { pos: [0, 40, 0], fwd: [0, -1, 0], up: [0, 0, 1], fov: 20 }, sky: flat(1), materials: [paint()],
    prims: [quad(0, [-60, 0, -10], [120, 0, 0], [0, 0, 20])], portals });
  const plain = average(scene([])), sill = average(scene([{ p: [0, 40, -14], n: [0, -1], w: 100, h: 80 }]));
  assert.ok(Math.abs(sill / plain - 1) < 0.02, sill + " against " + plain);
});

test("sun and lamps light a matte wall as three.js does", () => {
  // irradiance E on albedo 0.8 shows radiance 0.96 * 0.8 * E / pi (4% is mirrored)
  const wall = { camera: { ...camera, fov: 2 }, sky: flat(0), materials: [paint()], prims: [quad(0, [-500, -500, 200], [1000, 0, 0], [0, 1000, 0])] };
  const sun = average({ ...wall, sun: { dir: [0, 0, 1], color: [1, 1, 1], intensity: 2 / 3, angRad: 0.001 } });
  assert.ok(Math.abs(sun / (0.96 * 0.8 * 2 / Math.PI) - 1) < 0.04, sun);
  const candela = 1e5, lamp = average({ ...wall, lights: [{ p: [0, 0, 0], r: 1, color: [1, 1, 1], power: 4 * Math.PI * candela / (4 * Math.PI * 70000) }] });
  assert.ok(Math.abs(lamp / (0.96 * 0.8 * candela / 200 ** 2 / Math.PI) - 1) < 0.06, lamp);
});

test("more than 256 lamps all give their light", () => {
  const lamps = n => Array.from({ length: n }, () => ({ p: [0, 200, 0], r: 3, color: [1, 1, 1], power: 0.02 / n }));
  const scene = n => ({ camera: floorAt(1.2), sky: flat(0), materials: [paint()], prims: [quad(0, [-500, 0, -500], [1000, 0, 0], [0, 0, 1000])], lights: lamps(n) });
  const one = average(scene(1)), many = average(scene(400));
  assert.ok(one > 0 && Math.abs(many / one - 1) < 0.03, many + " against " + one);
});

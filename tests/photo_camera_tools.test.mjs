import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import vm from "node:vm";
import { addView, cameraViews, editView, freshViewName, removeView } from "../js/camera_views.js";
import { kelvinHex, lampWhite, planckRGB } from "../js/color_temperature.js";
import { BULB_PRESETS, bulbKelvin, bulbPreset, bulbSettings } from "../js/item_adjustments.js";
import { plannerLampIntensity } from "../js/gpu.js";
import { photoStringKeys, photoStringPair } from "../js/photo_strings.js";
import { renderViews } from "../js/photomode/batch.js";
import { frameLight, meterFrame, uncover, whiteGains } from "../js/photomode/develop.js";
import { encodePng16, photoFileName, storedZip } from "../js/photomode/files.js";
import { toneMap16, toneMapRows } from "../js/photomode/tone_map.js";
import { clockToUtc, guessZone, placedSun, sunAt, sunTimes } from "../js/sun_position.js";
import { solarState } from "../js/view3d/backdrop.js";
import { apertureRadius, mmToFov, normalizeLens } from "../js/view3d/view_lens.js";

const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what || "value"}: ${a} against ${b}`);
const telAviv = { lat: 32.0853, lon: 34.7818, zone: "Asia/Jerusalem" };

test("the sun follows published sunrise, sunset and noon heights", () => {
  const summer = sunTimes({ ...telAviv, date: "2026-06-21" }), winter = sunTimes({ ...telAviv, date: "2026-12-21" });
  near(summer.rise, 5 + 34 / 60, 0.05); // almanac: 05:34, 19:50
  near(summer.set, 19 + 50 / 60, 0.05);
  near(winter.rise, 6 + 37 / 60, 0.05); // 06:37, 16:40
  near(winter.set, 16 + 40 / 60, 0.05);
  const noon = sunAt({ ...telAviv, date: "2026-06-21" }, 12.717);
  near(noon.elevation, 90 - 32.0853 + 23.44, 0.1);
  near(noon.azimuth, 180, 2);
  const sydney = sunAt({ lat: -33.8688, lon: 151.2093, zone: "Australia/Sydney", date: "2026-06-21" }, 12);
  assert.ok(sydney.azimuth < 10 || sydney.azimuth > 350, "the southern noon sun stands in the north");
  assert.deepEqual(sunTimes({ lat: 78, lon: 15, zone: "Europe/Oslo", date: "2026-06-21" }), { rise: null, set: null });
  // a clock change moves the wall clock, not the sun
  assert.equal(clockToUtc("2026-01-10", 12, "Asia/Jerusalem"), Date.UTC(2026, 0, 10, 10));
  assert.equal(clockToUtc("2026-07-10", 12, "Asia/Jerusalem"), Date.UTC(2026, 6, 10, 9));
  assert.equal(guessZone(139.65, "2026-01-01", "Asia/Jerusalem"), "Etc/GMT-9");
});

test("only a project that asks for it leaves the stylised sun", () => {
  const site = { lat: 32.0853, lon: 34.7818 };
  assert.equal(placedSun({ workspace: {}, site }), null);
  assert.equal(placedSun({ workspace: { sun: { on: true, date: "2026-06-21" } }, site: {} }), null);
  assert.equal(placedSun({ workspace: { sun: { on: true, date: "2026-02-31" } }, site }), null);
  const placed = placedSun({ workspace: { sun: { on: true, date: "2026-12-21", zone: "Asia/Jerusalem" } }, site });
  assert.equal(placed.fromSite, true);
  assert.deepEqual(solarState(15, 30, null), solarState(15, 30));
  const real = sunAt(placed, 15), drawn = solarState(15, 30, placed);
  near(drawn.elevation * 180 / Math.PI, real.elevation, 1e-9);
  near(drawn.azimuth * 180 / Math.PI, real.azimuth + 30, 1e-9); // the plan's north turns with it
  assert.equal(solarState(20, 0, placed).day, 0);
});

test("views survive a save, reject broken records and never alias a history snapshot", () => {
  const workspace = {}, pose = { nav: { walk: true, position: { x: 1, y: 0, z: 2 }, yaw: 1, pitch: 0.2, orbit: { theta: 1, phi: 1, radius: 900, target: { x: 3, y: 4, z: 5 } } },
    lens: { fov: mmToFov(24), aperture: 2.8, focus: 240 }, hour: 18.5, floor: "floor-2" };
  const kitchen = addView(workspace, { ...pose, name: "  Kitchen \n view " }), before = workspace.cameraViews;
  assert.equal(kitchen.name, "Kitchen view");
  addView(workspace, { ...pose, name: "Hall" });
  editView(workspace, kitchen.id, { name: "" });
  editView(workspace, kitchen.id, { hour: 9 });
  assert.equal(before.length, 1);
  assert.equal(before[0].hour, 18.5);
  const loaded = cameraViews(JSON.parse(JSON.stringify(workspace)));
  assert.deepEqual(loaded, workspace.cameraViews);
  assert.deepEqual(loaded.map(v => [v.name, v.hour]), [["Kitchen view", 9], ["Hall", 18.5]]);
  assert.equal(removeView(workspace, kitchen.id), true);
  assert.equal(removeView(workspace, kitchen.id), false);
  const next = addView(workspace, { ...pose, name: "x" });
  assert.equal(new Set(workspace.cameraViews.map(v => v.id)).size, 2, "ids stay unique after a delete");
  assert.ok(next);
  const broken = cameraViews({ cameraViews: [null, { nav: 3 }, { id: "a", nav: { yaw: "x", position: { x: Infinity } }, hour: 99, lens: { fov: -4, aperture: 3 } }] });
  assert.deepEqual([broken.length, broken[0].nav.yaw, broken[0].nav.position.x, broken[0].hour, broken[0].lens.aperture], [1, 0, 0, 24, 0]);
  assert.equal(freshViewName([{ name: "View 2" }], n => "View " + n), "View 3");
});

test("kelvin white balance makes a lamp of that temperature neutral, auto reads the light and not the floor", () => {
  const lamp = lampWhite(2700), gains = whiteGains("kelvin", 2700);
  const balanced = lamp.map((v, i) => v * gains[i]);
  near(Math.max(...balanced), Math.min(...balanced), 1e-9);
  near(balanced[1], 1, 1e-9, "brightness is kept");
  assert.ok(planckRGB(2700)[2] < planckRGB(4000)[2] && planckRGB(4000)[2] < planckRGB(6500)[2]);
  assert.equal(kelvinHex(6500) >> 16, 255);
  const n = 300, alb = new Float32Array(n * 3), src = alb.slice(), nrm = alb.slice(), oak = [0.5, 0.3, 0.12];
  for (let i = 0; i < n * 3; i++) {
    alb[i] = oak[i % 3];
    nrm[i] = i % 3 === 1 ? 1 : 0;
    src[i] = oak[i % 3] * 0.7; // white light on an oak floor
  }
  whiteGains("auto", 0, { src, alb, nrm }).forEach(g => near(g, 1, 1e-6));
  for (let i = 0; i < n * 3; i++) src[i] *= lamp[i % 3];
  frameLight(src, alb, nrm).forEach((v, i) => near(v, 0.7 * lamp[i], 1e-5));
  const auto = whiteGains("auto", 0, { src, alb, nrm });
  assert.ok(auto[2] > 1.2 && auto[2] < gains[2], "auto keeps a hint of the lamp");
  assert.deepEqual(whiteGains("scene", 0, null), [1, 1, 1]);
});

test("an entered rating sets the flux of its own bulb only", () => {
  const lamp = { lumens: 2400 }, chandelier = { type: "chandelier", configuration: { bulbs: { 2: { type: "white", kelvin: 2200, lumens: 470 } } } };
  const flux = i => plannerLampIntensity(chandelier, lamp, bulbSettings(chandelier, i).lumens * 6);
  near(flux(2) / flux(0), 470 / 400, 1e-9);
  assert.equal(flux(0), plannerLampIntensity({ type: "chandelier" }, lamp));
  near(plannerLampIntensity({ type: "pendant", lightI: 0.5 }, lamp, 1200), plannerLampIntensity({ type: "pendant" }, lamp) / 4, 1e-6);
  assert.deepEqual([bulbKelvin(chandelier, 2), bulbKelvin(chandelier, 0)], [2200, null]);
  assert.equal(bulbPreset({ type: "white", ...BULB_PRESETS[3] })?.id, BULB_PRESETS[3].id);
});

function tracer() {
  const worker = vm.createContext({});
  for (const file of ["pt-scene.js", "pt-worker.js"]) vm.runInContext(readFileSync(new URL("../js/" + file, import.meta.url), "utf8"), worker);
  return worker;
}
const wall = (m, x0, x1, z) => ({ t: "m", m, p: Float32Array.from([x0, -400, z, x1, -400, z, x1, 400, z, x0, -400, z, x1, 400, z, x0, 400, z]) });
const glow = (r, g, b) => ({ color: [r, g, b], rough: 1, metal: 0, opacity: 1 });
const sky = { zenith: [0.5, 0.5, 0.5], horizon: [0.5, 0.5, 0.5], ground: [0.5, 0.5, 0.5] };

test("an open lens is sharp at its focus, blurs the rest, and its guides blur alike", () => {
  const W = 64, H = 64, camera = { pos: [0, 0, 0], fwd: [0, 0, 1], up: [0, 1, 0], fov: 30 };
  // a wall edge at x = 0, 200 cm away, before open sky
  const shoot = lens => {
    const w = tracer(), n = W * H, acc = new Float64Array(n * 3), sq = new Float64Array(n), guide = new Float64Array(n * 7), passes = 64;
    w.initScene({ camera: { ...camera, ...lens }, sky, materials: [glow(0.8, 0.1, 0.1)], prims: [wall(0, -400, 0, 200)] });
    for (let p = 1; p <= passes; p++) w.renderPass(W, H, 0, 1, H, 5, p, acc, sq, guide);
    const g = w.lensGuides(guide, passes);
    // columns that are neither all wall nor all sky
    let mixed = 0;
    for (let x = 0; x < W; x++) {
      const hit = Math.hypot(g.nrm[x * 3], g.nrm[x * 3 + 1], g.nrm[x * 3 + 2]);
      if (hit > 0.02 && hit < 0.98) mixed++;
      near(g.alb[x * 3 + 1], hit * 0.1 + (1 - hit), 1e-5, "albedo is averaged over the same rays");
    }
    return mixed;
  };
  const sharp = shoot({}), focused = shoot({ lensRadius: 4, focus: 200 }), far = shoot({ lensRadius: 4, focus: 2000 });
  assert.ok(sharp <= 1 && focused <= 1, "in focus: " + focused);
  // blur circle at 200 cm: 2·4·|1 − 200/2000| = 7.2 cm, in a frame 107 cm wide
  near(far, 7.2 / (2 * 200 * Math.tan(Math.PI / 12)) * W, 1.5, "blur width in pixels");
  near(apertureRadius({ fov: mmToFov(50), aperture: 2 }), 1.25, 1e-9);
  assert.equal(normalizeLens({ aperture: 3 }).aperture, 0);
});

test("a transparent background carries only the model's light", () => {
  const W = 24, H = 4, n = W * H, w = tracer();
  w.initScene({ camera: { pos: [0, 0, 0], fwd: [0, 0, 1], up: [0, 1, 0], fov: 30 }, sky, transparent: true,
    materials: [glow(0.5, 0.5, 0.5)], prims: [wall(0, -400, 0, 200)] });
  const acc = new Float64Array(n * 3), cover = new Float64Array(n);
  for (let p = 1; p <= 16; p++) w.renderPass(W, H, 0, 1, H, 3, p, acc, null, null, cover);
  const sides = [0, 1].map(s => [cover[s * (W - 1)] / 16, acc[s * (W - 1) * 3]]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(sides[0], [0, 0]);
  console.log(sides, [...cover].slice(0,32).join());
  assert.ok(sides[1][0] === 1 && sides[1][1] > 0);
  assert.deepEqual([...uncover(Float32Array.of(0.2, 0.1, 0, 9, 9, 9), Float32Array.of(0.5, 0))].map(v => +v.toFixed(5)), [0.4, 0.2, 0, 0, 0, 0]);
  const lit = Float32Array.of(0.3, 0.3, 0.3, 0, 0, 0);
  near(meterFrame(lit, Float32Array.of(1, 0)), 1, 0.01, "the empty part is not metered");
});

test("the 16-bit file agrees with the picture on screen and decodes to the same samples", async () => {
  const W = 40, H = 37, src = new Float32Array(W * H * 3), cover = new Float32Array(W * H);
  for (let i = 0; i < src.length; i++) src[i] = ((i * 7919) % 1000) / 700;
  for (let i = 0; i < cover.length; i++) cover[i] = (i % 5) / 4;
  for (const look of ["view", "natural"]) {
    const wide = toneMap16(src, 1.2, look, [1.1, 1, 0.8]), bytes = new Uint8ClampedArray(W * H * 4);
    toneMapRows(src, bytes, W, 0, H, 1.2, look, [1.1, 1, 0.8]);
    for (let p = 0; p < W * H; p++) for (let c = 0; c < 3; c++) near(wide[p * 3 + c] / 257, bytes[p * 4 + c], 1.6, look);
  }
  const samples = toneMap16(src, 1, "view", undefined, cover);
  const png = Buffer.from(await (await encodePng16(W, H, samples)).arrayBuffer());
  const parts = {};
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    parts[png.toString("latin1", at + 4, at + 8)] = png.subarray(at + 8, at + 8 + size);
    at += size + 12;
  }
  assert.deepEqual([parts.IHDR.readUInt32BE(0), parts.IHDR.readUInt32BE(4), parts.IHDR[8], parts.IHDR[9]], [W, H, 16, 6]);
  const raw = inflateSync(parts.IDAT), bpp = 8, stride = W * bpp, out = Buffer.alloc(stride * H);
  for (let y = 0; y < H; y++) for (let i = 0; i < stride; i++) {
    const a = i >= bpp ? out[y * stride + i - bpp] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = y && i >= bpp ? out[(y - 1) * stride + i - bpp] : 0;
    const p = a + b - c, [pa, pb, pc] = [a, b, c].map(v => Math.abs(p - v)), kind = raw[y * (stride + 1)];
    const guess = kind === 1 ? a : kind === 2 ? b : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    out[y * stride + i] = raw[y * (stride + 1) + 1 + i] + guess;
  }
  samples.forEach((v, i) => { if (out.readUInt16BE(i * 2) !== v) assert.fail("sample " + i); });
});

test("a batch keeps going past a failed view and stops when told", async () => {
  const views = ["a", "b", "c", "d"].map(name => ({ name })), seen = [];
  const job = stopAt => ({
    stopped: () => seen.length >= stopAt, report() {}, name: (v, i, n) => photoFileName(v.name, i, n),
    recall: async v => { seen.push(v.name); return v.name !== "b"; }, render: async () => true, file: async () => new Blob(["x"]),
  });
  const warn = console.warn;
  console.warn = () => {};
  const all = await renderViews(views, job(99));
  assert.deepEqual([all.files.map(f => f.name), all.bad], [["1 a.png", "3 c.png", "4 d.png"], 1]);
  seen.length = 0;
  const some = await renderViews(views, job(3));
  console.warn = warn;
  assert.deepEqual(some.files.map(f => f.name), ["1 a.png"]);
  assert.equal(photoFileName("a/b: מטבח?", 3, 12), "03 a b מטבח.png");
  const zip = Buffer.from(await (await storedZip(all.files)).arrayBuffer());
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt32LE(zip.readUInt32LE(zip.length - 6)), 0x02014b50);
});

test("every string exists in English and Hebrew with the same variables", () => {
  for (const key of photoStringKeys()) {
    const [en, he] = photoStringPair(key), vars = s => (s.match(/\{\w+\}/g) || []).sort().join();
    assert.ok(en && he, key);
    assert.equal(vars(en), vars(he), key);
  }
});

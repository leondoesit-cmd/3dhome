import { readFileSync } from "node:fs";
import { getLang, setLang } from "../js/i18n.js";
import { finishText } from "../js/room_finishes_strings.js";
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { detectRooms } from "../js/geometry.js";
import { corniceOf, edgeRuns, paintCoats, roomEdge, skirtingOf, trimBuffer, trimQuantities, wallRoomFaces, wallTrims } from "../js/room_finishes.js";
import { CORNICE_PROFILES, SKIRTING_PROFILES, cornicePath, skirtingPath } from "../js/room_trim_profiles.js";
import { CEILING_TYPES, MAX_STOREY_COVE_LIGHTS, bufferArea, ceilingDropAt, ceilingEdgeDrop, ceilingGeometry, ceilingOf, coveFalloff, limitCoveLights } from "../js/room_ceiling.js";
import { addZone, dragZone, removeZone, resolvedZones, subtractRects, zoneArea, zoneBuffer, zoneQuantities } from "../js/wall_finish_zones.js";
import { joinedZones, savedZones, zonesOfSpan, zonesOnto } from "../js/zone_spans.js";
import { savedWallFinish } from "../js/item_finishes.js";
import { splitWallAtNode } from "../js/room_graph.js";
import { planIsometry, transformScene } from "../js/plan_transform.js";
import { storeyFinishes, finishTrade } from "../js/quant/room_finishes.js";
import { roomQuantities } from "../js/quant/finishes.js";
import { estimateProject } from "../js/quant/estimate.js";
import { estimateSettings } from "../js/quant/settings.js";
import { roomFacts } from "../js/quant/facts.js";
import { triangulatePolygon } from "../js/core/part_tessellate.js";

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const triangles = (pts) => triangulatePolygon(pts.map((p, i) => ({ u: p.x, v: p.z, i }))).map((t) => t.map((p) => p.i));

/* 4 × 5 m on the centrelines with 20 cm walls: 3.8 × 4.8 m clear. A window in
   the first wall, a door in the third. */
function home(meta) {
  S.nodes = [[0, 0], [400, 0], [400, 500], [0, 500]].map(([x, z]) => ({ x, z }));
  S.walls = [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 20, height: 270 }));
  S.openings = [{ id: 9, wall: 1, type: "window", s: 200, width: 150, height: 130, sill: 90 }, { id: 10, wall: 3, type: "door", s: 200, width: 90, height: 205, sill: 0 }];
  S.items = [];
  S.roomMeta = {};
  const room = detectRooms()[0];
  if (meta) S.roomMeta[room.key] = meta;
  return room;
}

test("a room without settings has no trims, no design and keeps the automatic board", () => {
  home();
  assert.equal(skirtingOf(undefined), null);
  assert.equal(corniceOf({}), null);
  assert.equal(ceilingOf({}), null);
  S.walls.forEach((w) => assert.deepEqual(wallTrims(w), { trims: [], own: { 1: false, "-1": false } }));
  assert.deepEqual(trimQuantities(), []);
});

test("every profile is a closed-able path of its own height", () => {
  assert.ok(Object.keys(SKIRTING_PROFILES).length >= 5);
  assert.ok(Object.keys(CORNICE_PROFILES).length >= 4);
  const rises = (path) => path.every((p, i) => !i || p.y >= path[i - 1].y - 1e-9) && path.every((p) => p.d >= -1e-9 && Number.isFinite(p.d + p.y));
  for (const id of Object.keys(SKIRTING_PROFILES)) for (const h of [3, 7, 12, 30, 60]) {
    const path = skirtingPath(id, h);
    assert.ok(rises(path), `${id} ${h}`);
    near(path[0].y, 0); near(path.at(-1).y, h, 0.01); near(path.at(-1).d, 0);
  }
  for (const id of Object.keys(CORNICE_PROFILES)) for (const h of [2, 10, 40]) {
    const path = cornicePath(id, h);
    assert.ok(rises(path), `${id} ${h}`);
    near(path[0].y, -h); near(path[0].d, 0); near(path.at(-1).y, 0);
  }
});

test("skirting is mitred at the corners and stops at the door, not under the window", () => {
  const room = home({ skirting: { profile: "square", height: 10 } });
  const runs = S.walls.map((w) => wallTrims(w).trims[0].runs);
  assert.deepEqual(runs.map((r) => r.length), [1, 1, 2, 1]);
  const total = trimQuantities()[0].length, opening = 1720 - total;
  assert.ok(opening >= 90 && opening < 110, "the door and its frame: " + opening);
  // an inside corner: the front of the moulding ends its own depth short, on both boards
  const edges = [0, 1, 2, 3].map((k) => roomEdge(room, k));
  edges.forEach((e, i) => {
    const p = e.pts.at(-1), q = edges[(i + 1) % 4].pts[0], d = 1.3;
    near(p.x + p.mx * d, q.x + q.mx * d); near(p.z + p.mz * d, q.z + q.mz * d);
    near((p.x + p.mx * d - p.x) * p.nx + (p.z + p.mz * d - p.z) * p.nz, d);
  });
  const buf = trimBuffer(wallTrims(S.walls[0]).trims[0]);
  assert.ok(buf.pos.length && buf.pos.every(Number.isFinite) && buf.nrm.every(Number.isFinite));
  assert.ok(Math.max(...buf.pos.filter((_, i) => i % 3 === 1)) <= 10 + 1e-9);
});

test("off means bare walls, and a cornice hangs from the dropped ceiling", () => {
  home({ skirting: { on: false }, cornice: { profile: "cove", height: 10 }, ceiling: { type: "tray", drop: 20 } });
  const t = wallTrims(S.walls[0]);
  assert.deepEqual(Object.values(t.own).sort(), [false, true]);
  assert.deepEqual(t.trims.map((x) => [x.kind, x.y]), [["cornice", 250]]);
  assert.equal(ceilingEdgeDrop({ ceiling: { type: "tray", drop: 20 } }, detectRooms()[0]), 20);
  near(trimQuantities()[0].length, 1720);
});

test("a cut face gives runs in the room's own direction", () => {
  const e = roomEdge(home(), 0), runs = edgeRuns(e, [[100, 150]]);
  assert.equal(runs.length, 2);
  near(runs.reduce((s, r) => s + Math.hypot(r.at(-1).x - r[0].x, r.at(-1).z - r[0].z), 0), 330);
});

test("every ceiling design stays inside the room and under the slab", () => {
  for (const type of CEILING_TYPES) for (const place of ["perimeter", "centre"]) {
    const room = home({ ceiling: { type, place, color: 0xffffff } }), { parts, cove } = ceilingGeometry(room, ceilingOf(S.roomMeta[room.key]), triangles);
    assert.ok(parts.length, type);
    assert.equal(!!cove, type === "cove");
    for (const { buf } of parts) buf.pos.forEach((v, i) => {
      assert.ok(Number.isFinite(v));
      if (i % 3 === 0) assert.ok(v > 9.9 && v < 390.1, type + " x " + v);
      if (i % 3 === 1) assert.ok(v <= 270.001 && v >= 200, type + " y " + v);
      if (i % 3 === 2) assert.ok(v > 9.9 && v < 490.1, type + " z " + v);
    });
  }
});

test("a tray's soffit is the ring between the walls and its edge", () => {
  const room = home({ ceiling: { type: "tray", drop: 12, margin: 45 } }), { parts } = ceilingGeometry(room, ceilingOf(S.roomMeta[room.key]), triangles);
  near(bufferArea(parts[0].buf, (y) => y < -0.7), 380 * 480 - 290 * 390, 1);
  near(bufferArea(parts[0].buf, (y) => Math.abs(y) < 0.7), 2 * (290 + 390) * 12, 1);
  near(ceilingDropAt(room, ceilingOf(S.roomMeta[room.key]), 20, 20), 12);
  near(ceilingDropAt(room, ceilingOf(S.roomMeta[room.key]), 200, 250), 0);
});

test("a cove's light: brightest over the strip, one flux however many lights carry it", () => {
  const make = () => { const room = home({ ceiling: { type: "cove" } }); return ceilingGeometry(room, ceilingOf(S.roomMeta[room.key]), triangles).cove; };
  const cove = make();
  assert.ok(cove.lights.length >= 1 && cove.lights.length <= 4);
  cove.lights.forEach((l) => assert.ok(l.y < 270 && l.y > 265));
  assert.ok(coveFalloff(0, 10) === 1 && coveFalloff(10, 10) === 0.5);
});

test("many coves share the storey's light budget and none goes dark", () => {
  const cove = (n, area) => ({ area, y: 270, hole: null, panel: [], loop: [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 300, z: 300 }, { x: 0, z: 300 }], lights: Array.from({ length: n }, () => ({})) });
  const count = (list) => { limitCoveLights(list); return list.map((c) => c.lights.length); };
  assert.deepEqual(count([cove(4, 9), cove(2, 5)]), [4, 2]);
  const many = count([cove(4, 100), cove(4, 50), cove(4, 80), cove(4, 60), cove(1, 10)]);
  assert.equal(many.reduce((a, b) => a + b, 0), MAX_STOREY_COVE_LIGHTS);
  assert.ok(many[0] >= many[1] && many.every((n) => n >= 1));
  assert.deepEqual(count(Array.from({ length: 15 }, () => cove(1, 9))), Array(15).fill(1));
});

test("zones are cut by openings and by later zones, and the areas add up", () => {
  home();
  const w = S.walls[0], side = wallRoomFaces(w)[0].side;
  const full = addZone(w, { side, kind: "full", color: 1 });
  const whole = resolvedZones(w), net = 380 * 270 - zoneArea(w, whole[0]);
  assert.ok(net >= 150 * 130 && net < 165 * 145, "the window and its frame: " + net);
  const band = addZone(w, { side, kind: "band", y0: 0, y1: 100, tex: "mat:subway_white" });
  const [a, b] = zoneQuantities([w]);
  near(a.area + b.area, 380 * 270 - net, 0.5);
  assert.equal(b.scale, 180);
  removeZone(w, full.id); removeZone(w, band.id);
  assert.equal("finishZones" in w, false);
  assert.deepEqual(subtractRects({ s0: 0, s1: 10, y0: 0, y1: 10 }, [{ s0: 4, s1: 6, y0: -1, y1: 5 }]).reduce((s, r) => s + (r.s1 - r.s0) * (r.y1 - r.y0), 0), 90);
});

test("the pattern is laid in centimetres from the zone's left edge as you face it", () => {
  home();
  for (const w of S.walls) for (const side of [1, -1]) {
    w.finishZones = undefined;
    addZone(w, { side, kind: "rect", s0: 40, s1: 100, y0: 20, y1: 80, tex: "mat:subway_white", scale: 30 });
    const buf = zoneBuffer(w, resolvedZones(w, [])[0]), us = buf.uv.filter((_, i) => i % 2 === 0), vs = buf.uv.filter((_, i) => i % 2 === 1);
    near(Math.min(...us), 0); near(Math.max(...us), 60); near(Math.max(...vs), 60);
    // u grows to the viewer's right: up × outward normal
    const at = (i) => ({ x: buf.pos[i * 3], z: buf.pos[i * 3 + 2], u: buf.uv[i * 2] }), n = { x: buf.nrm[0], z: buf.nrm[2] };
    const l = at(us.indexOf(Math.min(...us))), r = at(us.indexOf(Math.max(...us)));
    near((r.x - l.x) * n.z + (r.z - l.z) * -n.x, 60);
  }
});

test("dragging a zone keeps it on the face", () => {
  home();
  const w = S.walls[0], z = addZone(w, { side: 1, kind: "rect", s0: 100, s1: 200, y0: 50, y1: 100 }), start = { s0: 100, s1: 200, y0: 50, y1: 100 };
  dragZone(w, z, start, "move", 1000, 1000);
  near(z.s1, 390); near(z.s1 - z.s0, 100); near(z.y1, 270); near(z.y1 - z.y0, 50);
  dragZone(w, z, start, "r", -500, 0);
  assert.ok(z.s1 > z.s0);
});

test("zones survive a save, a split, a join and a mirror", () => {
  const rect = { id: 1, side: 1, kind: "rect", s0: 50, s1: 150, y0: 0, y1: 90, tex: "mat:subway_white", color: null, scale: null }, band = { id: 2, side: -1, kind: "band", y0: 0, y1: 110, tex: null, color: 255, scale: null };
  assert.deepEqual(savedWallFinish({ finishZones: [rect, band] }).finishZones, [rect, band]);
  assert.equal(savedZones([{ id: 3, kind: "blob" }, null, 7]), undefined);
  assert.equal(savedZones([{ ...rect, tex: 'x") red url("y' }])[0].tex, null);
  const parts = [zonesOfSpan([rect, band], 0, 100), zonesOfSpan([rect, band], 100, 300)];
  assert.deepEqual(parts.map((p) => p.map((z) => [z.kind, z.s0, z.s1])), [[["rect", 50, 100], ["band", undefined, undefined]], [["rect", 0, 50], ["band", undefined, undefined]]]);
  const again = joinedZones({ zones: parts[0], length: 100, from: 0, to: 100 }, { zones: parts[1], length: 200, from: 100, to: 300 });
  assert.equal(again.filter((z) => z.kind === "band").length, 1);
  // a wall that ran the other way: same place, same room
  assert.deepEqual(zonesOnto([rect], 300, 300, 0).map((z) => [z.side, z.s0, z.s1]), [[-1, 150, 250]]);
  const lone = joinedZones({ zones: [band], length: 100, from: 0, to: 100 }, { zones: [], length: 200, from: 100, to: 300 });
  assert.deepEqual(lone.map((z) => [z.kind, z.s0, z.s1, z.y1]), [["rect", 0, 100, 110]]);
});

test("mirroring the plan keeps a zone in the room it was laid in", () => {
  const room = home(), w = S.walls[0], side = wallRoomFaces(w)[0].side;
  addZone(w, { side, kind: "band", y0: 0, y1: 100, color: 1 });
  assert.equal(storeyFinishes(S, S).rooms.get(room.key).zones.length, 1);
  transformScene(S, planIsometry("flipH", { x0: 0, z0: 0, x1: 400, z1: 500 }), { north: false });
  const own = storeyFinishes(S, S);
  assert.equal([...own.rooms.values()][0].zones.length, 1);
  assert.equal(own.outside.length, 0);
});

test("a wall cut by a new room keeps its texture scale, sheen and zones on both halves", () => {
  const state = { idc: 5, nodes: [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 100, z: 0 }], openings: [],
    walls: [{ id: 1, a: 0, b: 1, thickness: 10, height: 270, tex: "mat:x", texScale: 90, texBump: 2, sheen: "satin", finishZones: [{ id: 1, side: 1, kind: "rect", s0: 50, s1: 150, y0: 0, y1: 9 }] }] };
  const half = splitWallAtNode(state, state.walls[0], 2);
  assert.deepEqual([half.tex, half.texScale, half.texBump, half.sheen], ["mat:x", 90, 2, "satin"]);
  assert.deepEqual([state.walls[0], half].map((w) => w.finishZones.map((z) => [z.s0, z.s1])), [[[50, 100]], [[0, 50]]]);
});

test("the finishes feed the quantities and the estimate", () => {
  const settings = estimateSettings({}), figures = (meta, zones) => {
    const room = home(meta);
    if (zones) S.walls[1].finishZones = zones.map((z, id) => ({ id, side: wallRoomFaces(S.walls[1])[0].side, ...z }));
    const own = storeyFinishes(S, S), facts = roomFacts(S)[0], storey = { scene: S, rooms: [{ ...facts, finishes: own.rooms.get(room.key) }], outside: own.outside };
    return { n: roomQuantities(storey.rooms[0], settings), e: estimateProject({ storeys: [storey], settings, priceOf: () => 0, labelOf: () => "" }), plain: roomQuantities(facts, settings) };
  };
  const auto = figures();
  assert.deepEqual(auto.n, auto.plain);
  assert.equal(figures({ skirting: { on: false } }).n.skirtingM, 0);
  const trims = figures({ skirting: { profile: "ogee" }, cornice: { profile: "classic" } }).n;
  assert.ok(trims.skirtingM > 16 && trims.skirtingM < 16.4);
  near(trims.corniceM, 17.2);
  // 4.8 m × 1 m of tiles and 4.8 × 0.5 of panels come off the painted wall
  const zoned = figures(undefined, [{ kind: "band", y0: 0, y1: 100, tex: "mat:subway_white" }, { kind: "band", y0: 100, y1: 150, tex: "mat:venetian_plaster_white" }]);
  near(zoned.n.wallTileNet, 4.8); near(zoned.n.claddingWithWaste, 2.4 * 1.1);
  near(zoned.plain.paintArea - zoned.n.paintArea, 7.2);
  assert.ok(zoned.e.lines.some((l) => l.category === "wallTile" && l.rate === settings.rates.cladding));
  const cove = figures({ ceiling: { type: "cove", drop: 18, margin: 35 } });
  assert.ok(cove.n.dropCeiling > 5.5 && cove.n.ledM > 13, JSON.stringify(cove.n));
  assert.ok(cove.e.totals.ceiling > 0);
  assert.ok(figures({ ceiling: { type: "beams" } }).n.beamsM > 3.5);
  near(figures({ ceiling: { type: "slats" } }).n.slats, 18.24);
  near(figures({ ceiling: { type: "flat", tex: "mat:veneer_oak" } }).n.ceilingFinish, 18.24);
  assert.deepEqual(["mat:subway_white", null, "mat:venetian_plaster_white"].map(finishTrade), ["tile", "paint", "cladding"]);
});

test("another storey is measured without touching the live one", () => {
  home({ cornice: { profile: "cove" } });
  const stored = JSON.parse(JSON.stringify({ nodes: S.nodes, walls: S.walls, openings: [], items: [], roomMeta: S.roomMeta, wallTypes: [] }));
  S.roomMeta = {};
  const own = [...storeyFinishes(S, stored).rooms.values()][0];
  near(own.cornice.m, 17.2);
  assert.deepEqual(S.roomMeta, {});
  assert.equal([...storeyFinishes(S, S).rooms.values()][0].cornice, undefined);
});

test("a figure with its unit stays in one piece inside a Hebrew line", async () => {
  const before = getLang(), page = globalThis.document;
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  await setLang("he");
  assert.match(finishText("area", { v: "3.59 m²" }), /\u20683\.59 m²\u2069/);
  await setLang("en");
  assert.equal(finishText("area", { v: "3.59 m²" }).includes("\u2068"), false);
  await setLang(before);
  globalThis.document = page;
});

test("the room finish sections are shown although a sub-panel starts hidden", () => {
  const css = readFileSync(new URL("../css/feature_room_finishes.css", import.meta.url), "utf8");
  assert.match(css, /\.sub-panel\.rf-section \{ display: block; \}/);
  assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /css\/feature_room_finishes\.css/);
});

test("a wall between two painted rooms gets a coat on the face that differs", () => {
  S.nodes = [[0, 0], [400, 0], [800, 0], [800, 300], [400, 300], [0, 300]].map(([x, z]) => ({ x, z }));
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4]].map(([a, b], i) => ({ id: i + 1, a, b, thickness: 10, height: 270 }));
  S.openings = [{ id: 20, wall: 7, type: "door", s: 150, width: 90, height: 205, sill: 0 }];
  S.items = [];
  S.roomMeta = {};
  const rooms = detectRooms(), shared = S.walls[6];
  const [left, right] = [...rooms].sort((a, b) => Math.min(...a.pts.map((p) => p.x)) - Math.min(...b.pts.map((p) => p.x)));
  const paint = { [left.key]: 0xaa0000, [right.key]: 0x0000bb }, colour = (key) => paint[key];
  const coats = paintCoats(shared, paint[right.key], colour);
  assert.deepEqual(coats.map((c) => [c.color, c.id]), [[0xaa0000, "paint:" + left.key]]);
  // on the face that looks into the left room
  const [piece] = resolvedZones(shared, S.openings, coats);
  const at = zoneBuffer(shared, piece);
  assert.ok(at.pos.filter((_, i) => i % 3 === 0).every((x) => x < 400));
  // the door is left out of the coat, and nothing is coated where the colours agree
  assert.ok(zoneArea(shared, piece) < 290 * 270 - 80 * 200);
  assert.deepEqual(paintCoats(shared, 0xaa0000, () => 0xaa0000), []);
  assert.equal(shared.finishZones, undefined);
});

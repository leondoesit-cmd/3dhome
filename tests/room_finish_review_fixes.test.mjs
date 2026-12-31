import test from "node:test";
import assert from "node:assert/strict";
import { S, planPlace } from "../js/state.js";
import { detectRooms, wallGeom } from "../js/geometry.js";
import { ceilingDropAt, ceilingEdgeDrop, ceilingGeometry, ceilingOf, insetOutline, outlineArea } from "../js/room_ceiling.js";
import { wallRoomFaces } from "../js/room_finishes.js";
import { bareArea, resolvedZones, zoneBuffer } from "../js/wall_finish_zones.js";
import { sampledWallBreaks } from "../js/wall_curves.js";
import { joinedZones, zonesOfSpan } from "../js/zone_spans.js";
import { turnOpening } from "../js/opening_turn.js";
import { storeyFinishes } from "../js/quant/room_finishes.js";
import { roomQuantities } from "../js/quant/finishes.js";
import { roomFacts } from "../js/quant/facts.js";
import { estimateSettings } from "../js/quant/settings.js";
import { triangulatePolygon } from "../js/core/part_tessellate.js";

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const triangles = (pts) => triangulatePolygon(pts.map((p, i) => ({ u: p.x, v: p.z, i }))).map((t) => t.map((p) => p.i));
function home(w = 400, d = 500, height = 270) {
  S.nodes = [[0, 0], [w, 0], [w, d], [0, d]].map(([x, z]) => ({ x, z }));
  S.walls = [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 20, height }));
  S.openings = []; S.items = []; S.roomMeta = {};
  return detectRooms()[0];
}
const figures = (room) => {
  const own = storeyFinishes(S, S), facts = roomFacts(S)[0];
  return { zoned: roomQuantities({ ...facts, finishes: own.rooms.get(room.key) }, estimateSettings({})), plain: roomQuantities(facts, estimateSettings({})) };
};

test("a cove whose lit ring is thinner than the light grid still has a light", () => {
  const room = home(1200, 1200), { cove } = ceilingGeometry(room, ceilingOf({ ceiling: { type: "cove", place: "centre", margin: 0 } }), triangles);
  assert.ok(cove.lights.length >= 1 && cove.lights.length <= 4);
  cove.lights.forEach((l) => assert.ok(Number.isFinite(l.x + l.y + l.z)));
});

test("a rectangle split with its wall is one rectangle again after a join", () => {
  const rect = { id: 1, side: 1, kind: "rect", s0: 50, s1: 150, y0: 0, y1: 90, tex: "mat:a", color: null, scale: null };
  const join = (x, y) => joinedZones({ zones: x, length: 100, from: 0, to: 100 }, { zones: y, length: 200, from: 100, to: 300 });
  assert.deepEqual(join(zonesOfSpan([rect], 0, 100), zonesOfSpan([rect], 100, 300)).map((z) => [z.s0, z.s1]), [[50, 150]]);
  // two that do not touch both stay, under ids of their own
  const apart = join([{ ...rect, s1: 80 }], [{ ...rect, s0: 60, s1: 90 }]);
  assert.deepEqual(apart.map((z) => [z.s0, z.s1]), [[50, 80], [160, 190]]);
  assert.equal(new Set(apart.map((z) => z.id)).size, 2);
});

test("a door keeps its hinge and swing when its wall is turned round", () => {
  const door = { type: "door", width: 100, swingDir: "R_IN", isDouble: true, leafA: 30, leafB: 70 };
  turnOpening(door);
  assert.deepEqual([door.swingDir, door.leafA, door.leafB], ["L_OUT", 70, 30]);
  turnOpening(door);
  assert.deepEqual([door.swingDir, door.leafA, door.leafB], ["R_IN", 30, 70]);
  assert.equal(turnOpening({ type: "door", isSliding: true, slideDir: "1" }).slideDir, "-1");
  assert.deepEqual(turnOpening({ type: "window" }), { type: "window" });
});

test("an inset stops before a narrow neck closes on itself", () => {
  // two 300 cm squares joined by a neck 60 cm wide
  const pts = [[0, 0], [300, 0], [300, 120], [500, 120], [500, 0], [800, 0], [800, 300], [500, 300], [500, 180], [300, 180], [300, 300], [0, 300]].map(([x, z]) => ({ x, z }));
  const { d, pts: inner } = insetOutline(pts, 45);
  assert.ok(d > 20 && d < 30, "inset " + d);
  assert.ok(outlineArea(inner) < outlineArea(pts));
  near(insetOutline(pts, 10).d, 10);
});

test("a low room's cornice and lamps follow the drop that is built", () => {
  const room = home(400, 500, 200), meta = { ceiling: { type: "tray", drop: 100, margin: 45 } };
  const { parts } = ceilingGeometry(room, ceilingOf(meta), triangles), low = Math.min(...parts[0].buf.pos.filter((_, i) => i % 3 === 1));
  near(ceilingEdgeDrop(meta, room), room.ceilH - low, 1e-3);
  near(ceilingDropAt(room, ceilingOf(meta), 20, 20), room.ceilH - low, 1e-3);
  assert.equal(ceilingEdgeDrop({ ceiling: { type: "tray", drop: 20, margin: 0 } }, room), 0);
});

test("a wall wholly under zones shows none of its own finish, sloped or with a door", () => {
  const room = home(), w = S.walls[0], side = wallRoomFaces(w)[0].side;
  S.openings = [{ id: 9, wall: 1, type: "door", s: 200, width: 90, height: 205, sill: 0 }];
  w.heightProfile = [{ s: 0, height: 270 }, { s: 400, height: 150 }];
  const before = figures(room);
  w.finishZones = [{ id: 1, side, kind: "full", tex: "mat:subway_white" }];
  near(bareArea(w, side), 0, 1e-6);
  const after = figures(room), others = (2 * 480 + 380) * 270 / 1e4;
  near(after.zoned.paintArea - before.plain.paintArea, others - before.plain.wallNet, 0.01);
  // a zone on another wall leaves this one's figures alone
  assert.ok(before.plain.wallNet < others + 3.8 * 2.7 - 0.9 * 2.05 - 1.5);
});

test("a zone lies on the chords of a curved wall, never behind them", () => {
  home();
  const w = S.walls[0];
  w.curve = { bulge: 0.6 };
  const g = wallGeom(w);
  if (g.kind !== "arc") { w.curve = undefined; w.geometry = { kind: "arc", bulge: 0.6 }; }
  const geom = wallGeom(w);
  assert.equal(geom.kind, "arc");
  w.finishZones = [{ id: 1, side: 1, kind: "full", color: 1 }];
  const buf = zoneBuffer(w, resolvedZones(w)[0]), xs = new Set();
  for (let i = 0; i < buf.pos.length; i += 3) xs.add(buf.pos[i].toFixed(2) + "," + buf.pos[i + 2].toFixed(2));
  assert.equal(xs.size, sampledWallBreaks(w, geom, []).length);
});

test("a lamp under a beam hangs from the beam, one between beams from the slab", () => {
  const room = home(), spec = ceilingOf({ ceiling: { type: "beams", depth: 18, width: 14, gap: 100 } }), drops = [];
  const { parts } = ceilingGeometry(room, spec, triangles), xs = parts[0].buf.pos.filter((_, i) => i % 3 === 0);
  for (let x = 12; x < 388; x += 2) drops.push(ceilingDropAt(room, spec, x, 250));
  assert.deepEqual([...new Set(drops)].sort((a, b) => a - b), [0, 18]);
  const edge = Math.min(...xs);
  assert.equal(ceilingDropAt(room, spec, edge + 1, 250), 18);
  assert.equal(ceilingDropAt(room, spec, edge - 3, 250), 0);
  assert.equal(ceilingDropAt(room, spec, edge - 3, 250, 15), 18);
});

import { readFileSync } from "node:fs";

test("room picker follows language, cancels stale requests and returns keyboard focus", async () => {
  const events = {}, chosen = [];
  const S = {workspace: {activeFloor: "a", documentKey: "one"}, tool: "select"};
  const document = {createElement: tag => ({
    tag, children: [], isConnected: true,
    setAttribute(k, v) { this[k] = v; },
    append(child) { this.children.push(child); },
    replaceChildren(child) { this.children = [child]; },
    querySelectorAll(tag) { return this.children.filter(c => c.tag === tag); },
    querySelector(tag) { return this.querySelectorAll(tag)[0]; },
    contains(child) { return this.children.includes(child); },
    focus() { document.activeElement = this; },
    click() { this.onclick(); },
    remove() { this.isConnected = false; },
  })};
  const opener = document.createElement("button");
  opener.focus();
  document.body = document.createElement("body");
  const deps = {S, planPlace, document, window: {addEventListener: (key, fn) => events[key] = fn},
    render2D() {}, setTool() {}, onLangChange: fn => events.lang = fn,
    detectRooms: () => [{key: "a"}, {key: "b"}], roomName: key => key, roomHidden: () => false,
    roomAreaPass: () => () => ({}), roomAreaLabel: () => "12 m²"};
  const source = readFileSync("js/room_pick.js", "utf8").replace(/^import .*$/gm, "").replaceAll("export ", "");
  const picker = Function(...Object.keys(deps), source + ";return {pickRoom, roomPickText, cancelRoomPick}")(...Object.values(deps));
  let hint = "Choose";
  const start = () => picker.pickRoom(() => hint, key => chosen.push(key));
  const key = key => events.keydown({key, target: document.activeElement, preventDefault() {}, stopPropagation() {}});
  start();
  const panel = document.body.children.at(-1);
  assert.equal(panel.children[0].role, "status");
  hint = "בחרו";
  events.lang();
  assert.equal(picker.roomPickText(), hint);
  assert.equal(panel.children[0].textContent, hint);
  key("ArrowDown");
  assert.equal(document.activeElement.textContent, "b · 12 m²");
  key("Enter");
  assert.deepEqual(chosen, ["b"]);
  assert.equal(document.activeElement, opener);
  for (const change of [() => S.workspace.activeFloor = "b", () => S.workspace = {...S.workspace},
    () => S.workspace.documentKey = "two", () => picker.cancelRoomPick(), () => key("Escape")]) {
    start();
    const stale = document.activeElement.onclick;
    change();
    stale();
    assert.equal(picker.roomPickText(), "");
    assert.equal(document.activeElement, opener);
  }
  assert.deepEqual(chosen, ["b"]);
});

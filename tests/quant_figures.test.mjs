import test from "node:test";
import assert from "node:assert/strict";
import { roomFacts, projectStoreys } from "../js/quant/facts.js";
import { estimateSettings, withCurrency } from "../js/quant/settings.js";
import { roomQuantities } from "../js/quant/finishes.js";
import { estimateProject, estimateCSV } from "../js/quant/estimate.js";
import { roomAcoustics } from "../js/quant/acoustics.js";
import { roomDaylight, skyComponent, obstructionAngle } from "../js/quant/daylight.js";
import { sheetRoomSchedule } from "../js/quant/sheet_rooms.js";
import { roomClearArea } from "../js/room_area.js";
import { sceneRooms } from "../js/quant/facts.js";
import { draftingStandard, draftingStandardIds } from "../js/drafting_standards.js";

/* 4 × 5 m on the centrelines, 20 cm walls: 3.8 × 4.8 m clear. */
function scene(extra = {}) {
  return {
    nodes: [[0, 0], [400, 0], [400, 500], [0, 500]].map(([x, z]) => ({ x, z })),
    walls: [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 20, height: 270 })),
    openings: [{ id: 9, wall: 1, type: "window", s: 200, width: 150, height: 130, sill: 90 },
      { id: 10, wall: 3, type: "door", s: 200, width: 90, height: 205, sill: 0 }],
    items: [], roomMeta: {}, wallTypes: [], slabOpenings: [], floorTex: "wood", ...extra,
  };
}
const settings = estimateSettings({});

test("room figures are the app's clear area and the faces of its walls", () => {
  const s = scene(), [room] = roomFacts(s);
  assert.equal(room.areaM2, roomClearArea(s, sceneRooms(s)[0]).area);
  assert.equal(room.areaM2, 18.24);
  assert.equal(room.perimeterCm, 1720);
  const n = roomQuantities(room, settings);
  const faces = 17.2 * 2.7 - 1.5 * 1.3 - 0.9 * 2.05;
  assert.ok(Math.abs(n.wallNet - faces) < 1e-9);
  assert.ok(Math.abs(n.paintLitres - (faces + 18.24) * 2 / 10) < 1e-9);
  assert.ok(Math.abs(n.floorWithWaste - 18.24 * 1.07) < 1e-9);
  assert.ok(Math.abs(n.skirtingM - (17.2 - 0.9)) < 1e-9);
});

test("an L-shaped room keeps its inner perimeter, and tiled walls take no paint or skirting", () => {
  const nodes = [[0, 0], [600, 0], [600, 300], [300, 300], [300, 600], [0, 600]].map(([x, z]) => ({ x, z }));
  const walls = nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 6, thickness: 10, height: 250 }));
  const [room] = roomFacts(scene({ nodes, walls, openings: [], floorTex: "tiles" }));
  assert.ok(Math.abs(room.perimeterCm - (2400 - 40)) < 1e-6);
  assert.ok(Math.abs(room.areaM2 - (5.9 * 2.9 + 2.9 * 3)) < 1e-6);
  const n = roomQuantities({ ...room, wallFinish: "tile" }, settings);
  assert.equal(n.skirtingM, 0);
  assert.ok(Math.abs(n.paintArea - room.areaM2) < 1e-9);
  assert.equal(n.tiles, Math.ceil(room.areaM2 * 1.1 / 0.36));
});

test("the estimate adds rounded lines, prices new walls only and follows the currency", () => {
  const s = scene({ items: [{ id: 30, type: "chair", x: 100, z: 100 }, { id: 31, type: "chair", x: 200, z: 100 }] });
  s.walls[1].phase = "existing";
  const storeys = [{ scene: s, rooms: roomFacts(s) }];
  const run = (cfg) => estimateProject({ storeys, settings: cfg, priceOf: () => 50.4, labelOf: () => "Chair",
    infra: [{ label: "Pipe", qty: 2.26, unit: "m", rate: 14, cost: 31.64 }] });
  const estimate = run(settings);
  assert.equal(estimate.total, estimate.lines.reduce((sum, line) => sum + line.cost, 0));
  const line = (category) => estimate.lines.filter((l) => l.category === category);
  assert.equal(line("furniture")[0].cost, 101);
  assert.equal(line("infra")[0].cost, 32);
  assert.equal(line("openings").length, 2);
  // walls 1, 3, 4 are new: (4 + 4 + 5) m × 2.7 m less the window and door
  assert.ok(Math.abs(line("walls")[0].qty - (13 * 2.7 - 1.95 - 1.845)) < 0.01);
  const csv = estimateCSV(estimate).split("\r\n");
  assert.match(csv[0], /Total \(ILS\)/);
  assert.match(csv.at(-1), new RegExp(`"${estimate.total}"$`));
  const usd = run(withCurrency(settings, "USD"));
  assert.ok(usd.total < estimate.total * 0.3 && usd.total > estimate.total * 0.24);
});

test("settings saved on the project override the defaults and bad values do not", () => {
  const saved = estimateSettings({ workspace: { estimate: { coats: 3, coverage: -1, rates: { door: 2500, window: "x" }, waste: { wood: 0 } } } });
  assert.deepEqual([saved.coats, saved.coverage, saved.rates.door, saved.rates.window, saved.waste.wood], [3, 10, 2500, 900, 0]);
});

test("Sabine: soft furnishing shortens the reverberation", () => {
  const [bare] = roomFacts(scene());
  const before = roomAcoustics(bare);
  assert.ok(Math.abs(before.rt60 - 0.161 * before.volume / before.absorption) < 1e-12);
  const [full] = roomFacts(scene({ items: [{ id: 1, type: "sofa", x: 100, z: 100, w: 220, d: 95, h: 80 }, { id: 2, type: "rug", x: 200, z: 250, w: 250, d: 200, h: 2 }] }));
  const after = roomAcoustics(full);
  assert.ok(after.rt60 < before.rt60);
  assert.ok(before.extraNeeded > 0 && before.verdict === "echoey");
});

test("daylight falls with depth, with obstruction, and is zero without a window", () => {
  const s = scene(), [room] = roomFacts(s);
  const lit = roomDaylight(s, room, settings);
  const at = (z) => lit.cells.filter((c) => Math.abs(c.x - 200) < 20).sort((a, b) => Math.abs(a.z - z) - Math.abs(b.z - z))[0].df;
  assert.ok(at(60) > at(250) && at(250) > at(450) && at(450) > 0);
  assert.ok(Math.abs(lit.wfr - 1.95 / 18.24) < 1e-9);
  const blocked = roomDaylight(s, room, estimateSettings({ workspace: { estimate: { daylight: { outsideAngle: 40 } } } }));
  assert.ok(blocked.average < lit.average);
  assert.equal(roomDaylight(s, { ...room, openings: [] }, settings).average, 0);
  // behind the window plane nothing is received
  assert.equal(skyComponent({ x: 200, z: -100 }, [{ ...room.openings[0], obstruction: 0 }]), 0);
  // a building 3 m outside the window shows up as an obstruction angle
  const across = { ...s, nodes: [...s.nodes, { x: -100, z: -300 }, { x: 500, z: -300 }], walls: [...s.walls, { id: 50, a: 4, b: 5, thickness: 20, height: 600 }] };
  assert.ok(Math.abs(obstructionAngle(across, room.openings[0]) - Math.atan((600 - 155) / 300) * 180 / Math.PI) < 1e-9);
});

test("the sheet's room schedule lists every room, and other storeys come from their stored scenes", () => {
  const std = draftingStandard(draftingStandardIds()[0]);
  const table = sheetRoomSchedule(scene({ roomMeta: { "1,2,3,4": { name: "Den <1>" } } }), std, "en");
  assert.match(table.svg, /ROOM SCHEDULE/);
  assert.match(table.svg, /Den &lt;1&gt;/);
  const live = { ...scene(), workspace: { activeFloor: "a", floors: [{ id: "a", elevation: 0 }, { id: "b", elevation: 300, scene: { spatial: { ...scene(), instances: [], rooms: {} } } }] } };
  assert.deepEqual(projectStoreys(live).map((f) => roomFacts(f.scene)[0].areaM2), [18.24, 18.24]);
});

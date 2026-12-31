import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { drawingSnapshot, sheetSnapshot } from "../js/drawing_snapshot.js";
import { sheetBounds } from "../js/drawing_sheet.js";
import { PENS } from "../js/drawing_sheet/pens.js";
import { demolitionRing } from "../js/drawing_sheet/hatches.js";
import { toConstructionSVG } from "../js/exports_pro.js";
import { detectRooms, roomsTopologyKey } from "../js/geometry.js";
import { getLang, setLang } from "../js/i18n.js";
import { effectivePhaseView, isRenovation } from "../js/phase_view.js";
import { S } from "../js/state.js";
import { resetAllUnitSettings, saveUnitSettings } from "../js/unit_settings.js";
import { doorSwingPolys } from "../js/swing_clearance.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const outerWalls = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const demolition = 11, proposed = 12, existing = 13;

beforeEach(() => {
  S.nodes = [0, 400].flatMap(z => [0, 300, 600, 900, 1200].map(x => ({ x, z })));
  const outer = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 9], [9, 8], [8, 7], [7, 6], [6, 5], [5, 0]];
  S.walls = [...outer, [1, 6], [2, 7], [3, 8]].map(([a, b], index) => {
    const id = index + 1;
    return { id, a, b, phase: id === demolition ? "demolition" : id === proposed ? "new" : "existing", thickness: 20, height: 270 };
  });
  S.wallTypes = [];
  S.openings = [
    { id: "demolition-door", wall: demolition, type: "door", s: 200, width: 80, height: 210, sill: 0 },
    { id: "outer-window", wall: 2, type: "window", s: 150, width: 100, height: 120, sill: 90 },
    { id: "new-door", wall: proposed, type: "door", s: 180, width: 90, height: 210, sill: 0, swingDir: "L_OUT", isDouble: true },
  ];
  S.roomMeta = {};
  for (const room of detectRooms()) {
    if (room.cx === 150) S.roomMeta[room.key] = { name: "Study" };
    if (room.cx === 1050) S.roomMeta[room.key] = { name: "Declined", noRoom: true };
  }
  S.items = [];
  S.slabOpenings = [];
  S.surveyFeatures = [];
  S.workspace = { activeFloor: "upper", floors: [{ id: "ground", elevation: 0 }, { id: "upper", name: "Upper", elevation: 280 }] };
  S.phaseView = "new";
});

function geometryDigest(snapshot) {
  const json = JSON.stringify(snapshot, (key, value) => typeof value === "number" ? Number(value.toFixed(9)) : value);
  return createHash("sha256").update(json).digest("hex");
}

test("the default and explicit all views preserve the pre-R4 fixture snapshots", () => {
  const drawing = drawingSnapshot({ phase: "all" }), sheet = sheetSnapshot({ phase: "all" });
  assert.deepEqual(drawingSnapshot(), drawing);
  assert.deepEqual(sheetSnapshot(), sheet);
  assert.deepEqual(sheetSnapshot({ phase: "invalid" }), sheet);
  // The digests were captured before R4 and round sub-nanometre coordinate differences.
  const legacySheet = { ...sheet, walls: sheet.walls.map(({ phase, demolish, ...wall }) => wall) };
  assert.equal(geometryDigest(drawing), "0dddb1ee8f3967347f36ee12317fd8ac4fa9b5cbce99cd0eb35ffeeaedf46efa");
  assert.equal(geometryDigest(legacySheet), "14b0fa70f6cdf98882e64407adcfbb2258ef0ac2534f7ebdd047f6f724dc24e8");
});

test("wall geometry, hosted openings, and swings follow the requested phase", () => {
  const walls = {
    all: [...outerWalls, demolition, proposed, existing],
    existing: [...outerWalls, demolition, existing],
    demolition: [...outerWalls, demolition, existing],
    new: [...outerWalls, proposed, existing],
  };
  const openings = {
    all: ["demolition-door", "outer-window", "new-door"],
    existing: ["demolition-door", "outer-window"],
    demolition: ["demolition-door", "outer-window"],
    new: ["outer-window", "new-door"],
  };
  for (const phase of Object.keys(walls)) {
    const sheet = sheetSnapshot({ phase }), drawing = drawingSnapshot({ phase });
    assert.deepEqual(sheet.walls.map(wall => wall.id), walls[phase], phase);
    assert.deepEqual(sheet.walls.map(wall => wall.phase), walls[phase].map(id => S.walls[id - 1].phase), phase);
    assert.deepEqual(sheet.walls.filter(wall => wall.demolish).map(wall => wall.id),
      phase === "all" || phase === "demolition" ? [demolition] : [], phase);
    assert.equal(sheet.wallPolys.length, walls[phase].length, phase);
    assert.deepEqual(drawing.walls, sheet.wallPolys, phase);
    assert.deepEqual(sheet.openings.map(opening => opening.id), openings[phase], phase);
    assert.deepEqual(drawing.openings, sheet.openings.map(opening => opening.poly), phase);
    const visibleOpenings = S.openings.filter(opening => openings[phase].includes(opening.id));
    assert.deepEqual(sheet.swings, visibleOpenings.flatMap(opening => doorSwingPolys(opening)), phase);
    assert.deepEqual(drawing.swings, sheet.swings, phase);
  }
});

test("opening geometry follows the host across ID types and missing walls", () => {
  const door = S.openings[0];
  S.openings.unshift({ ...door, id: "orphan", wall: -1 });
  door.wall = String(door.wall);
  const { openings, swings } = sheetSnapshot({ phase: "existing" });
  assert.deepEqual(openings.map(opening => opening.id), ["demolition-door", "outer-window"]);
  assert.deepEqual(openings[0].poly.map(p => p.z), [160, 240, 240, 160]);
  assert.deepEqual(openings[1].poly.map(p => p.x), [400, 500, 500, 400]);
  assert.deepEqual(swings, doorSwingPolys(door));
});

test("phase rooms use their own boundaries, clear areas and exact metadata keys", () => {
  const expected = {
    all: [[150, "Study", 12], [450, "", 12], [750, "", 10.64]],
    existing: [[150, "Study", 10.64, 280], [600, "", 22.04, 580, true]],
    demolition: [[150, "Study", 10.64, 280], [600, "", 22.04, 580, true]],
    new: [[300, "", 22.04, 580, true], [750, "", 10.64, 280]],
  };
  const living = { all: 36, existing: 32.84, demolition: 32.84, new: 32.86 };
  // A room that appears only in the New view can have a stale name at its key.
  S.roomMeta["1,2,8,9,10,12"] = { name: "Old name" };
  const declinedKey = Object.keys(S.roomMeta).find(key => S.roomMeta[key].noRoom);
  for (const phase of Object.keys(expected)) {
    const sheet = sheetSnapshot({ phase });
    const actual = sheet.rooms.map(({ cx, name, area, width, phaseOnly }) => {
      if (phase === "all") return [cx, name, area];
      return phaseOnly ? [cx, name, area, width, phaseOnly] : [cx, name, area, width];
    });
    assert.deepEqual(actual, expected[phase], phase);
    assert.ok(Math.abs(sheet.area.m2 - living[phase]) < 1e-8, phase);
    assert.ok(sheet.rooms.every(room => room.key !== declinedKey), phase);
    assert.deepEqual(drawingSnapshot({ phase }).rooms.map(room => room.phaseOnly), sheet.rooms.map(room => room.phaseOnly), phase);
  }
});

test("plan and sheet use physical faces and derive the joined name without editing metadata", async () => {
  const {planLabelRooms} = await import("../js/renovation.js");
  const {roomAreaPass} = await import("../js/room_area.js");
  const live = detectRooms();
  S.roomMeta[live.find(r => r.cx === 450).key] = { name:"Kitchen" };
  const before = structuredClone(S.roomMeta);
  S.phaseView = "demolition";
  const today = planLabelRooms(live);
  const area = roomAreaPass(S, today.wallPool);
  assert.equal(area(today.rooms.find(r => r.cx === 150)).area, 10.64);
  S.phaseView = "new";
  const after = planLabelRooms(live);
  const merged = after.rooms.find(r => r.cx === 300);
  assert.equal(merged.displayName, "Study + Kitchen");
  assert.equal(roomAreaPass(S, after.wallPool)(merged).area, 22.04);
  assert.equal(sheetSnapshot({phase:"new"}).rooms.find(r => r.cx === 300).name, merged.displayName);
  assert.deepEqual(S.roomMeta, before);
});

test("alternating views leaves the live room cache and plan untouched", () => {
  const { walls, openings } = S;
  const savedWalls = structuredClone(walls), savedOpenings = structuredClone(openings);
  const liveRooms = detectRooms(), topologyKey = roomsTopologyKey();
  const drawing = drawingSnapshot(), sheet = sheetSnapshot();
  sheetSnapshot({ phase: "new" });
  drawingSnapshot({ phase: "new" });
  assert.strictEqual(detectRooms(), liveRooms);
  assert.equal(roomsTopologyKey(), topologyKey);
  assert.deepEqual(sheetSnapshot({ phase: "all" }), sheet);
  assert.deepEqual(drawingSnapshot({ phase: "all" }), drawing);
  assert.strictEqual(S.walls, walls);
  assert.strictEqual(S.openings, openings);
  assert.deepEqual(walls, savedWalls);
  assert.deepEqual(openings, savedOpenings);
});

test("a hidden angled arm cannot extend a sheet wall, its ink or its dimension polygon", () => {
  S.nodes = [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 450, z: 200 }];
  S.walls = [
    { id: 1, a: 0, b: 1, phase: "existing", thickness: 20, height: 270,
      layers: [{ thickness: 16, material: "concrete-block", role: "core", main: true }, { thickness: 4, material: "plaster", role: "finish" }] },
    { id: 2, a: 1, b: 2, phase: "new", thickness: 20, height: 270 },
  ];
  S.openings = [];
  const full = sheetSnapshot();
  const filtered = sheetSnapshot({ phase: "existing" });
  assert.notDeepEqual(filtered.wallPolys, full.wallPolys.slice(0, 2));
  assert.notDeepEqual(filtered.walls[0].ink, full.walls[0].ink);
  S.walls = S.walls.slice(0, 1);
  const withoutArm = sheetSnapshot();
  assert.deepEqual(filtered.wallPolys, withoutArm.wallPolys);
  assert.deepEqual(filtered.walls, withoutArm.walls);
});

test("construction export forwards the phase to the sheet geometry", () => {
  const options = { standard: "il", scale: 100 };
  assert.match(toConstructionSVG(options), /data-sel="opening:demolition-door"/);
  const svg = toConstructionSVG({ ...options, phase: "new" });
  assert.doesNotMatch(svg, /data-sel="opening:demolition-door"/);
  assert.match(svg, /data-sel="opening:new-door"/);
});

test("demolition walls use the wall pen and an unfilled paper-sized dash on both sheets", () => {
  S.walls[demolition - 1].layers = [
    { thickness: 15, material: "concrete-block", role: "core", main: true },
    { thickness: 5, material: "rigid-insulation", role: "insulation" },
  ];
  const snap = sheetSnapshot({ phase: "demolition" });
  const wall = snap.walls.find(({ id }) => id === demolition);
  const openings = (svg) => svg.match(/<g id="openings"[^>]*>[\s\S]*?<\/g>/)[0];
  for (const scale of [50, 100]) {
    const k = scale / 10, { minx, minz } = sheetBounds(snap, k);
    const round = (value) => Math.round(value * 100) / 100;
    // the dashed ring sits on the wall's material (its layer strips), not its centreline outline
    const points = demolitionRing(wall).map(({ x, z }) => `${round(x - minx)},${round(z - minz)}`).join(" ");
    for (const standard of ["il", null]) {
      // The plain sheet chooses its scale to fit the paper.
      const options = { standard, paper: !standard && scale === 100 ? "A4" : "A3", scale };
      const svg = toConstructionSVG({ ...options, phase: "demolition" });
      const retained = toConstructionSVG({ ...options, phase: "existing" });
      const weight = standard ? ` stroke-width="${round((wall.exterior ? PENS.cutOuter : PENS.cutInner) * k)}"` : "";
      const outline = `<polygon points="${points}"${weight} fill="none" stroke-dasharray="${2 * k} ${k}"/>`;
      assert.ok(svg.includes(outline), `${standard} at 1:${scale}`);
      assert.equal(svg.split(`stroke-dasharray="${2 * k} ${k}"`).length - 1, 1);
      assert.doesNotMatch(retained, /stroke-dasharray/);
      assert.equal(openings(svg), openings(retained));
      assert.match(openings(svg), /<path /);
      if (standard) {
        assert.match(retained, /fill="url\(#h-batt-/);
        assert.doesNotMatch(svg, /h-batt-/);
      } else {
        assert.match(svg, new RegExp(`id="walls"[^>]*stroke-width="${round(0.25 * k)}"`));
        const walls = svg.match(/<g id="walls"[^>]*>([\s\S]*?)<\/g>/)[1];
        assert.equal([...walls.matchAll(/<polygon /g)].length, snap.walls.length);
      }
    }
  }
});

test("the regional legend lists the renovation walls drawn on the sheet", () => {
  const labels = ["Existing wall", "To demolish (dashed)", "New wall"];
  const legend = (options) => {
    const svg = toConstructionSVG({ standard: "il", scale: 100, ...options });
    return labels.filter((label) => svg.includes(`>${label}</text>`));
  };
  for (const paper of ["A4", "A3"]) {
    assert.deepEqual(legend({ paper }), labels);
    assert.deepEqual(legend({ paper, phase: "all" }), labels);
    assert.deepEqual(legend({ paper, phase: "demolition" }), labels.slice(0, 2));
    assert.deepEqual(legend({ paper, phase: "existing" }), []);
    assert.deepEqual(legend({ paper, phase: "new" }), []);
  }
  assert.match(toConstructionSVG({ standard: "il", phase: "all", paper: "A4", scale: 100 }), /<rect [^>]*stroke-dasharray="2 1"/);
  S.walls[proposed - 1].phase = "existing";
  assert.deepEqual(legend({ phase: "all" }), labels.slice(0, 2));
  S.walls[demolition - 1].phase = "existing";
  assert.deepEqual(legend({ phase: "all" }), []);
  assert.deepEqual(legend({ phase: "demolition" }), []);
});

test("sheet titles identify the renovation view in English and Hebrew", async () => {
  const previousLang = getLang(), previousDocument = globalThis.document;
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  S.workspace.name = "House";
  S.workspace.sheetInfo = { title: "Kitchen plan" };
  try {
    const suffixes = { en: ["Proposed", "Existing", "Demolition"], he: ["מוצע", "מצב קיים", "הריסה"] };
    for (const [lang, words] of Object.entries(suffixes)) {
      await setLang(lang);
      const phases = ["new", "existing", "demolition"];
      const sheet = (standard, phase) => toConstructionSVG({ standard, phase, paper: "A3", scale: 100 });
      for (const [i, phase] of phases.entries()) {
        assert.ok(sheet("il", phase).includes(`Kitchen plan — ${words[i]}`));
        assert.ok(sheet(null, phase).includes(` — ${words[i]}`));
        assert.ok(!sheet("il", "all").includes(`Kitchen plan — ${words[i]}`));
      }
    }
  } finally {
    await setLang(previousLang);
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("non-renovation sheets match the exact pre-R5 SVG fixture", (t) => {
  // Units auto-detect from the time zone and locale: a UTC/en-US CI runner
  // picks imperial and draws a different sheet than the centimetre one the
  // fixture was taken from. Pin the centimetre plan convention.
  saveUnitSettings({ preset: "metric_arch" });
  t.after(resetAllUnitSettings);
  for (const wall of S.walls) delete wall.phase;
  const fixtures = [
    ["il", "70fb627c104cf7571fac72ecaebfb6b6d796b8b20215df0624905b1ad1bf435c"],
    [null, "39584eda7ae0655d07c0bc5c7c434fc3550a7651bae2a1e56f9810e793da9344"],
  ];
  for (const [standard, digest] of fixtures) {
    const options = { standard, paper: "A3", scale: 100, date: "2025-01-02" };
    const svg = toConstructionSVG({ ...options, phase: "all" });
    assert.equal(createHash("sha256").update(svg).digest("hex"), digest);
    assert.equal(toConstructionSVG({ ...options, phase: "new" }), svg);
  }
});

test("Drawing defaults to the planner view and keeps a separate phase choice", () => {
  const pane = moduleSource("js/ui_pro_drawing.js");
  // Evaluate the pure function without loading the browser-only Drawing view.
  const choice = runInNewContext(`(${sourceFunctionText(pane, "drawingPhaseChoice").replace("export ", "")})`,
    { effectivePhaseView, isRenovation });
  assert.deepEqual({ ...choice(null, S.phaseView, S.walls) }, { phase: "new", visible: true });
  assert.deepEqual({ ...choice("demolition", S.phaseView, S.walls) }, { phase: "demolition", visible: true });
  assert.equal(S.phaseView, "new");
  for (const wall of S.walls) wall.phase = "new";
  assert.deepEqual({ ...choice("demolition", S.phaseView, S.walls) }, { phase: "all", visible: false });
});

test("phase-only room hits are skipped when picking on the sheet", () => {
  const phaseOnly = sheetSnapshot({ phase: "new" }).rooms.find(room => room.phaseOnly);
  const node = sel => ({ getAttribute: () => sel, closest() { return this; } });
  const phaseHit = node("room:" + phaseOnly.key), openingHit = node("opening:new-door");
  const hits = [phaseHit, openingHit], V = {};
  let picked;
  const source = sourceFunctionText(moduleSource("js/ui_pro_drawing.js"), "pickAt");
  const pick = runInNewContext("(" + source + ")", {
    S, V, detectRooms, document: { elementsFromPoint: () => hits },
    select: value => { picked = value; }, markPicked() {},
  });
  pick(0, 0);
  assert.equal(picked.ref, S.openings[2]);
  assert.equal(V.picked, "opening:new-door");
  hits.pop();
  pick(0, 0);
  assert.equal(picked, null);
  assert.equal(V.picked, null);
});

test("a demolition wall drawn from one face is dashed around its material, not its centreline", () => {
  const wall = S.walls[demolition - 1];
  wall.datum = "side-a";
  const rec = sheetSnapshot({ phase: "demolition" }).walls.find(({ id }) => id === demolition);
  const ring = demolitionRing(rec), band = rec.bands.flatMap(b => b.poly);
  const span = (pts, key) => [Math.min(...pts.map(p => p[key])), Math.max(...pts.map(p => p[key]))];
  // the [1,6] partition runs along z at x = 300: compare the across-wall (x) span
  const across = "x";
  assert.deepEqual(span(ring, across).map(v => Math.round(v * 100) / 100), span(band, across).map(v => Math.round(v * 100) / 100));
  const centred = span(rec.outline, across);
  assert.notDeepEqual(span(ring, across).map(Math.round), centred.map(Math.round), "a side-a wall is offset from its centred outline");
});

// Derived finishes, part finishes and style palettes: the colour maths, what
// is saved, and what a style changes (js/material_finishes.js,
// js/item_finishes.js, js/style_palettes.js).
import test from "node:test";
import assert from "node:assert/strict";
import { FINISHES, PAINT_COLLECTIONS, baseMean, finishTint, srgbToLinear, linearToSrgb, paintRoughness } from "../js/material_finishes.js";
import { MATERIALS, materialById, materialUrl, isMaterialRef } from "../js/material_library.js";
import { FINISH_ROLES, cleanFinishes, finishSwaps, rolesForColors, savedItemFinish, savedWallFinish } from "../js/item_finishes.js";
import { STYLES, applyStyle, styleFinishes, styleById } from "../js/style_palettes.js";
import { shadeBall } from "../js/material_swatch.js";
import { floorImageFor, recolour } from "../js/plan_material_fill.js";
import { FABRIC, WOOD, STEEL } from "../js/state.js";
import { FINISH } from "../js/cabinet.js";

test("every finish borrows a baked set, has both names and never shadows a baked id", () => {
  const baked = new Set(MATERIALS.map((m) => m.id));
  assert.ok(FINISHES.length >= 100);
  assert.equal(new Set(FINISHES.map((f) => f.id)).size, FINISHES.length);
  for (const f of FINISHES) {
    assert.ok(baked.has(f.base) && !baked.has(f.id), f.id);
    assert.ok(f.name.he && f.name.en && f.name.he !== f.name.en, f.id);
    assert.equal(materialUrl(f.id, "orm", "2k"), `assets/materials/${f.base}/orm_1k.webp`);
  }
  for (const group of PAINT_COLLECTIONS) assert.ok(group.colors.length >= 6 && group.he && group.en);
});

test("a recoloured map averages to the chip's colour, and whites stop at interior white", () => {
  for (const f of FINISHES) {
    const mean = baseMean(f.base).map((v) => srgbToLinear(v / 255)), grey = mean[0] * 0.2126 + mean[1] * 0.7152 + mean[2] * 0.0722;
    const tint = finishTint(f.color, f.base, f.keep, f.metal);
    const out = mean.map((m, i) => (grey + (m - grey) * f.keep) * tint[i]);
    const want = [16, 8, 0].map((s) => srgbToLinear(((f.color >> s) & 255) / 255)), peak = Math.max(...want);
    const k = f.metal || peak <= 0.85 ? 1 : 0.85 / peak;
    out.forEach((v, i) => assert.ok(Math.abs(linearToSrgb(v) - linearToSrgb(want[i] * k)) < 0.002, f.id));
  }
  assert.ok(paintRoughness("matt") > paintRoughness("eggshell") && paintRoughness("satin") > paintRoughness("gloss"));
});

test("a part finish swaps every source colour of its part and nothing else", () => {
  const swap = finishSwaps({ fabric: "mat:fx_leather_tan", wood: "mat:no_such", nonsense: "mat:fx_linen_oat" });
  assert.equal(swap[FABRIC].tex, "mat:fx_leather_tan");
  assert.equal(swap[FABRIC].col, materialById("fx_leather_tan").color);
  assert.equal(swap[WOOD], undefined);
  assert.equal(finishSwaps({}), null);
  assert.deepEqual(rolesForColors([WOOD, STEEL]).map((r) => r.id), ["wood", "casing"]);
  const owner = new Map();
  for (const r of FINISH_ROLES) for (const c of r.sources) { assert.ok(!owner.has(c), c.toString(16)); owner.set(c, r.id); }
});

test("texture fields of items and walls survive the loader's field list", () => {
  assert.deepEqual(savedItemFinish({ tex: "mat:oak_natural", texScale: 90, texBump: 0, texTint: "#aabbcc", texParts: { doors: "mat:fx_lacquer_sage", evil: 1 } }),
    { tex: "mat:oak_natural", texScale: 90, texBump: 0, texTint: "#aabbcc", texParts: { doors: "mat:fx_lacquer_sage" } });
  assert.deepEqual(savedItemFinish({ tex: 5, texScale: "x", texTint: null, texParts: [] }), {});
  assert.deepEqual(savedWallFinish({ texScale: 120, sheen: "satin" }), { texScale: 120, sheen: "satin" });
  assert.deepEqual(savedWallFinish({ texScale: -1, sheen: "shiny" }), {});
  assert.equal(cleanFinishes([]), undefined);
});

const room = (key, x) => ({ key, pts: [{ x, z: 0 }, { x: x + 300, z: 0 }, { x: x + 300, z: 300 }, { x, z: 300 }] });
function home() {
  return {
    wallColor: 1, roomMeta: { "1,2": { roomType: "living", name: "Salon", floorScale: 50 }, "3,4": { roomType: "bathroom" }, "5,6": { roomType: "bedroom", locked: true } },
    items: [{ id: 1, type: "sofa", x: 100, z: 100, tex: "mat:grey_wool" }, { id: 2, type: "armchair", x: 200, z: 100, variant: "wing" },
      { id: 3, type: "table", x: 150, z: 150, locked: true, materialOverrides: { wood: "mat:fx_veneer_teak" } }, { id: 4, type: "vanity", x: 450, z: 100 }, { id: 5, type: "man", x: 120, z: 90 }],
  };
}
const rooms = [room("1,2", 0), room("3,4", 400), room("5,6", 800)];

test("styles name real materials for every part they set", () => {
  assert.ok(STYLES.length >= 7);
  for (const s of STYLES) {
    for (const type of ["sofa", "armchair", "curtain", "base", "wardrobe"])
      for (const [role, ref] of Object.entries(styleFinishes(s, type))) assert.ok(isMaterialRef(ref) && FINISH_ROLES.some((r) => r.id === role), s.id + " " + role);
    assert.ok(materialById(s.floors.dry[1]) && materialById(s.floors.wet[1]), s.id);
  }
});

test("a style on one room leaves the others, locked pieces and people alone", () => {
  const state = home(), before = JSON.stringify([state.items[3], state.items[2], state.items[4], state.roomMeta["3,4"]]);
  const done = applyStyle(state, styleById("japandi"), { rooms: [rooms[0]] });
  assert.deepEqual(done, { rooms: 1, items: 2, locked: 1 });
  assert.equal(JSON.stringify([state.items[3], state.items[2], state.items[4], state.roomMeta["3,4"]]), before);
  assert.equal(state.wallColor, 1);
  const [sofa, chair] = state.items;
  assert.equal(sofa.tex, undefined);
  assert.notEqual(sofa.materialOverrides.fabric, chair.materialOverrides.fabric);
  assert.equal(chair.variant, "wing");
  assert.equal(state.roomMeta["1,2"].name, "Salon");
  assert.equal(state.roomMeta["1,2"].floorScale, undefined);
});

test("the whole home: wet rooms get the wet floor, only roles a piece has are written, parts can be left out", () => {
  const state = home(), style = styleById("mediterranean");
  const done = applyStyle(state, style, { rooms, whole: true, rolesOf: () => ["wood"] });
  assert.equal(done.locked, 2);
  assert.equal(state.wallColor, style.walls.main);
  assert.equal(state.roomMeta["3,4"].floorTex, "mat:" + style.floors.wet[1]);
  assert.equal(state.roomMeta["5,6"].wall, undefined);
  assert.deepEqual(Object.keys(state.items[0].materialOverrides), ["wood"]);
  const walls = home();
  applyStyle(walls, style, { rooms, whole: true, floors: false, furniture: false });
  assert.equal(walls.roomMeta["1,2"].floorTex, undefined);
  assert.equal(walls.items[0].materialOverrides, undefined);
});

test("the drawn chip shows the finish colour: lit side brighter, outside transparent", () => {
  const size = 40, data = new Uint8ClampedArray(size * size * 4);
  shadeBall(data, size, materialById("fx_lacquer_forest"), null);
  const at = (x, y) => [...data.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
  assert.equal(at(0, 0)[3], 0);
  const lit = at(13, 12), dark = at(30, 32);
  assert.ok(lit[1] > dark[1] && lit[1] > lit[0] && lit[3] === 255);
});

test("the plan paints a recoloured floor in its own colour", () => {
  const smoked = materialById("fx_plank_smoked"), image = floorImageFor("mat:fx_plank_smoked");
  assert.equal(image.url, "assets/materials/floor_wood/color_1k.webp#fx_plank_smoked");
  assert.equal(image.tileCm, 200);
  const px = Uint8ClampedArray.from([...baseMean("floor_wood"), 255]);
  recolour(px, smoked);
  [16, 8, 0].forEach((s, i) => assert.ok(Math.abs(px[i] - ((smoked.color >> s) & 255)) <= 1));
  assert.equal(px[3], 255);
});

test("designed cabinets keep their colours unless asked, then take the style's cabinet colours", () => {
  const cabinet = () => ({ id: 90, type: "cabsys", x: 100, z: 100, cab: { finFront: "navy", finCarcass: "auto", cols: [] } });
  const kept = home();
  kept.items.push(cabinet());
  applyStyle(kept, styleById("farmhouse"), { rooms, whole: true });
  assert.equal(kept.items.at(-1).cab.finFront, "navy");
  const taken = home();
  taken.items.push(cabinet());
  const done = applyStyle(taken, styleById("farmhouse"), { rooms, whole: true, cabinets: true, furniture: false });
  assert.deepEqual([taken.items.at(-1).cab.finFront, taken.items.at(-1).cab.finCarcass, done.items], ["sage", "oak", 1]);
  assert.equal(taken.items[0].materialOverrides, undefined);
  const known = Object.keys(FINISH);
  for (const style of STYLES) {
    const state = { items: [cabinet()], roomMeta: {} };
    applyStyle(state, style, { rooms: [], whole: true, cabinets: true });
    assert.ok(known.includes(state.items[0].cab.finFront) && known.includes(state.items[0].cab.finCarcass), style.id);
  }
});

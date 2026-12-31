// Editing several selected pieces at once.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { mkItem } from "../js/furniture_api.js";
import { applyBulk, bulkFields } from "../js/items_bulk.js";
import { finishSkin } from "../js/item_look.js";
import { FURN } from "../js/furniture.js";

function select(...types) {
  S.nodes = []; S.walls = [];
  S.items = types.map((t, i) => mkItem(t, i * 400, 0, 0));
  return S.items;
}

test("shared values show, different ones are mixed, and only common fields appear", () => {
  const f = bulkFields(select("chair", "chair"));
  assert.equal(f.w.mixed, false); assert.equal(f.w.value, FURN.chair.w); assert.equal(f.lamps, undefined);
  assert.ok(f.variant.options.length > 1);
  const g = bulkFields(select("chair", "sofa", "floorLamp"));
  assert.equal(g.w.mixed, true); assert.equal(g.variant, undefined); assert.equal(g.lamps.count, 1);
  assert.equal(bulkFields(select("chair")), null);
});

test("a size, a height, a finish and a colour reach every piece except the locked one", () => {
  const items = select("chair", "chair", "chair");
  items[2].locked = true;
  const w = items[2].w;
  assert.deepEqual(applyBulk(items, "w", 52), { changed: 2, of: 3 });
  assert.deepEqual(items.map((i) => i.w), [52, 52, w]);
  applyBulk(items, "elev", 40);
  assert.deepEqual(items.map((i) => i.elev), [40, 40, undefined]);
  const id = bulkFields(items).variant.options[1].id;
  applyBulk(items, "variant", id); applyBulk(items, "color", "#336699");
  assert.deepEqual(items.map((i) => [i.variant, i.finishColor]), [[id, "#336699"], [id, "#336699"], [undefined, undefined]]);
  assert.equal(bulkFields(items).color.mixed, true);
  applyBulk(items, "color", null);
  assert.equal("finishColor" in items[0], false);
});

test("lamp settings touch only the lamps", () => {
  const items = select("floorLamp", "sofa", "tableLamp");
  assert.deepEqual(applyBulk(items, "lampLevel", 0.4), { changed: 2, of: 2 });
  applyBulk(items, "lampOn", false); applyBulk(items, "lampColor", "#ffcc88");
  assert.equal(items[1].lightI, undefined); assert.equal(items[1].lightOn, undefined);
  assert.deepEqual([items[0].lightI, items[2].lightOn, items[2].lightColor], [0.4, false, 0xffcc88]);
});

test("a colour repaints what the model's finishes repaint and keeps their gloss", () => {
  const v = FURN.sofa.variants.find((x) => x.id === "leather"), skin = finishSkin(v, FURN.sofa, "#112233");
  const key = Object.keys(v.swap)[0];
  assert.equal(skin.swap[key].col, 0x112233);
  assert.equal(skin.swap[key].rough, v.swap[key].rough);
  assert.equal(v.swap[key].col !== 0x112233, true, "the catalogue's own finish is untouched");
});

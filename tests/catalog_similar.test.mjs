import test from "node:test";
import assert from "node:assert/strict";
import { itemReplaceCommand } from "../js/commands/item_replace.js";
import { rememberPreset } from "../js/catalog/placing.js";
import { alikePieces, similarProducts, swapFields } from "../js/catalog/similar.js";

const sofa = { type: "sofa", w: 200, d: 90, h: 80, colour: "#1f3350" };
const p = (id, type, w, d, h, more) => ({ id, type, w, d, h, ...more });
const ids = (rows) => rows.map((r) => r.product.id);

test("the closest size comes first, too large after too small, other kinds and spare parts never", () => {
  const catalogs = [{ products: [p("big", "sofa", 220, 90, 80), p("small", "sofa", 180, 90, 80), p("near", "sofa", 202, 91, 80), p("lamp", "lamp", 200, 90, 80), p("cover", "sofa", 200, 90, 80, { issues: ["part"] }), p("old", "sofa", 200, 90, 80, { gone: true }), p("unknown", "sofa")] }];
  const rows = similarProducts(sofa, catalogs);
  assert.deepEqual(ids(rows), ["near", "small", "big", "unknown"]);
  assert.deepEqual(rows[2].over, ["w"]);
  assert.deepEqual(rows[0].over, []);
});

test("colour and price break ties, and a round table may stand for a table", () => {
  const catalogs = [{ products: [p("red", "sofa", 200, 90, 80, { color: "#cc2222" }), p("dear", "sofa", 200, 90, 80, { color: "#1f3350", price: 900 }), p("cheap", "sofa", 200, 90, 80, { color: "#1f3350", price: 500 }), p("round", "roundTable", 120, 120, 75), p("long", "table", 125, 120, 75)] }];
  assert.deepEqual(ids(similarProducts(sofa, catalogs)), ["cheap", "dear", "red"]);
  assert.deepEqual(ids(similarProducts({ type: "table", w: 120, d: 120, h: 75 }, catalogs)), ["long", "round"]);
});

test("a deeper product keeps its back where the old piece had it, whichever way it faces", () => {
  // local front (+Z) is (-sin a, cos a): js/placement_resolver.js itemCorners
  for (const rot of [0, 90, 180, 270, 30]) {
    const item = { type: "sofa", x: 100, z: 50, w: 200, d: 90, h: 80, rot }, a = (rot * Math.PI) / 180;
    const next = swapFields(item, { type: "sofa", size: { d: 110 } });
    const back = (it) => [it.x + Math.sin(a) * it.d / 2, it.z - Math.cos(a) * it.d / 2];
    back(next).forEach((v, i) => assert.ok(Math.abs(v - back(item)[i]) < 1e-9, "rot " + rot));
    assert.deepEqual([next.w, next.d, next.h], [200, 110, 80]);
  }
});

test("item.replace: an agent swaps a piece for a product it found, and is refused in words it can act on", () => {
  rememberPreset("p_oslo", { type: "sofa", size: { w: 180, d: 100, h: 85 }, traits: { product: { id: "p_oslo", name: "Oslo" } } });
  const item = { id: 7, type: "sofa", x: 0, z: 0, w: 200, d: 90, h: 80, rot: 0 }, replaced = [];
  const env = { state: { items: [item, { ...item, id: 8, locked: true }, { ...item, id: 9, cab: {} }] }, itemCatalog: { sofa: {} }, services: { replaceItem: (it, preset) => replaced.push([it.id, preset.type]) } };
  const prepare = (params) => itemReplaceCommand.prepare(params, env);
  assert.deepEqual([{}, { itemId: 1, productId: "p_oslo" }, { itemId: 8, productId: "p_oslo" }, { itemId: 9, productId: "p_oslo" }, { itemId: 7 }, { itemId: 7, productId: "p_none" }].map((p) => prepare(p).reason),
    ["AMBIGUOUS_ITEM_TARGET", "ITEM_SOURCE_NOT_FOUND", "ITEM_LOCKED", "ITEM_NOT_REPLACEABLE", "PRODUCT_NOT_FOUND", "PRODUCT_NOT_FOUND"]);
  const { plan } = prepare({ itemId: 7, productId: "p_oslo" });
  assert.deepEqual([plan.params.to, plan.params.width, plan.params.depth, plan.params.productName], [{ x: 0, z: 5 }, 180, 100, "Oslo"]);
  assert.equal(itemReplaceCommand.preview(plan, env).width, 180);
  assert.equal(itemReplaceCommand.apply(plan, env).ok, true);
  assert.deepEqual(replaced, [[7, "sofa"]]);
});

test("four equal chairs are one line to buy, a wider one is another", () => {
  const chair = (id, w) => ({ id, type: "chair", w, d: 50, h: 80 });
  assert.deepEqual(alikePieces([chair(9, 60), chair(1, 45), chair(2, 45), chair(3, 45.2)]).map((g) => g.map((it) => it.id)), [[1, 2, 3], [9]]);
});

test("for the whole plan a product twice as wide is no match", () => {
  const list = [{ id: "c", products: [{ id: "big", type: "sofa", w: 400, d: 95, h: 80 }, { id: "tiny", type: "sofa", w: 90, d: 80, h: 80 }] }], piece = { type: "sofa", w: 200, d: 90, h: 80 };
  assert.deepEqual(similarProducts(piece, list, { near: true }), []);
  assert.equal(similarProducts(piece, list).length, 2, "still offered when one piece is looked up");
  assert.equal(similarProducts(piece, [{ id: "c", products: [{ id: "ok", type: "sofa", w: 230, d: 98, h: 80 }] }], { near: true }).length, 1);
});

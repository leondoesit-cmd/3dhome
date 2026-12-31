import test from "node:test";
import assert from "node:assert/strict";
import { itemPlaceCommand } from "../js/commands/item_place.js";
import { itemPrice, PRICE } from "../js/furniture_meta.js";
import { armPreset, changedSides, cleanProduct, placePreset, presetFor, rememberPreset, savedProduct } from "../js/catalog/placing.js";
import { jsonProducts } from "../js/catalog/products.js";
import { mergeProducts, searchProducts } from "../js/catalog/store.js";
import { applyProductNews } from "../js/catalog/product_news.js";
import { buyLink, priceNews, shoppingCSV, shoppingList } from "../js/catalog/shopping.js";
import { placeNamer } from "../js/catalog/plan_products.js";
import { sceneRooms } from "../js/quant/facts.js";
import { behind } from "../tools/catalog_shops.mjs";
import { fetchCatalog, robotsAllow } from "../server/catalog_fetch.mjs";

const catalog = { sofa: { w: 200, d: 90, h: 80 } };
const [sofa] = jsonProducts([{ sku: "S-1", brand: "Nord", name: "Sofa Oslo", width: "231 cm", depth: "97 cm", height: "83 cm", color: "Navy", price: "1000", currency: "EUR", url: "https://nord.example/s1" }]);
function place(params) {
  const state = { items: [], walls: [], nodes: [], openings: [], idc: 1 }, env = { state, itemCatalog: catalog };
  const prepared = itemPlaceCommand.prepare({ type: "sofa", x: 0, z: 0, ...params }, env);
  if (!prepared.ok) return prepared;
  assert.equal(itemPlaceCommand.apply(prepared.plan, env).ok, true);
  return state.items[0];
}

test("a product stands at its own size and remembers where to buy it", () => {
  const { type, ...preset } = presetFor(sofa), it = place(preset);
  assert.equal(type, "sofa");
  assert.deepEqual([it.w, it.d, it.h, it.finishColor], [231, 97, 83, "#1f3350"]);
  assert.deepEqual([it.product.sku, it.product.url, it.product.price, it.product.currency], ["S-1", "https://nord.example/s1", 1000, "EUR"]);
  assert.equal(itemPrice(it), 4000, "EUR 1000 at 0.25 is 4000 shekels");
  assert.equal(itemPrice({ type: "sofa" }), PRICE.sofa);
  assert.deepEqual(changedSides({ ...it, w: 200 }), ["w"]);
});

test("an agent places a product by its id", () => {
  assert.equal(place({ productId: sofa.id }).reason, "PRODUCT_NOT_FOUND");
  rememberPreset(sofa.id, presetFor(sofa));
  assert.deepEqual([place({ productId: sofa.id }).w, place({ productId: sofa.id }).product.sku], [231, "S-1"]);
});

test("a missing side keeps the piece's own, and nonsense is refused or dropped", () => {
  assert.deepEqual([place({ size: { w: 180 } }).d, place({}).w], [90, 200]);
  assert.equal(place({ size: { w: -4 } }).reason, "INVALID_ITEM_DIMENSIONS");
  assert.equal(place({ traits: { product: { id: "x" }, finishColor: "red", evil: 1 } }).product, undefined);
  assert.equal(cleanProduct({ id: "p_1", name: "A", url: "javascript:alert(1)" }).url, undefined);
});

test("a reopened project keeps the product and the looked-up size", () => {
  const it = place(presetFor(sofa)), spec = { title: "Sofa X", url: "https://x.example/", w: 200, d: 90, h: 80, evil: {} };
  assert.deepEqual(savedProduct(JSON.parse(JSON.stringify(it))).product, it.product);
  assert.equal(savedProduct({ spec }).spec.w, 200);
  assert.equal(savedProduct({ spec }).spec.evil, undefined);
  assert.deepEqual(savedProduct({ product: { id: "bad" } }), {});
});

test("an armed product only counts for its own type", () => {
  armPreset({ type: "sofa", size: { w: 1 } });
  assert.equal(placePreset("bed"), null);
  assert.ok(placePreset("sofa"));
  armPreset(null);
  assert.equal(placePreset("sofa"), null);
});

test("importing again follows the new prices and keeps what the user set", () => {
  const old = [{ id: "a", type: "sofa", price: 10, own: { type: "daybed" } }, { id: "b", price: 5 }];
  const r = mergeProducts(old, [{ id: "a", type: "sofa", price: 12 }, { id: "c", price: 1 }]);
  assert.deepEqual([r.added, r.changed, r.gone, r.products.length], [1, 1, 1, 3]);
  assert.deepEqual([r.products[0].type, r.products[0].price, r.products[2].gone], ["daybed", 12, true]);
  assert.equal(searchProducts([{ name: "N", products: [sofa] }], "oslo 231").total, 1);
  assert.equal(searchProducts([{ name: "N", products: [sofa] }], "oslo 200").total, 0);
});

test("shopping estimates group unchosen pieces across floors and include converted catalogue prices", () => {
  const bed = { type: "bed" };
  const floors = [{ name: "Ground", items: [bed, bed] }, { name: "Upper", items: [bed, { type: "chair" }] }];
  const list = shoppingList(floors);
  assert.equal(list.lines.length, 0);
  assert.equal(list.estimates.length, 2);
  assert.deepEqual(list.estimates[0], { type: "bed", qty: 3, total: 3 * itemPrice(bed),
    unit: itemPrice(bed), places: ["Ground", "Upper"] });
  assert.equal(list.estimateILS, 3 * itemPrice(bed) + itemPrice({ type: "chair" }));
  const product = place(presetFor(sofa));
  floors[0].items.push(product);
  assert.equal(shoppingList(floors).estimateILS, list.estimateILS + itemPrice(product));
  assert.ok(shoppingCSV(list, ["Name"], "No product chosen yet").includes('"No product chosen yet","3",'));
});

test("the shopping list counts, totals per currency and links to the shop", () => {
  const it = place(presetFor(sofa)), list = shoppingList([{ name: "Ground", items: [it, structuredClone(it), { type: "bed" }] }, { name: "Upper", items: [{ ...it, w: 200 }] }]);
  assert.deepEqual([list.lines.length, list.lines[0].qty, list.lines[0].total, list.lines[0].resized, list.unlinked], [1, 3, 3000, 1, 1]);
  assert.deepEqual(list.lines[0].places, ["Ground", "Upper"]);
  assert.deepEqual(list.totals, [{ currency: "EUR", total: 3000 }]);
  assert.deepEqual(buyLink(it.product), { url: "https://nord.example/s1", search: false });
  assert.equal(buyLink({ name: "Sofa", brand: "Nord" }).search, true);
  assert.match(shoppingCSV(list, ["Name"]), /nord\.example\/s1/);
});

test("robots.txt: the longest rule wins and an own group replaces the general one", () => {
  const text = "User-agent: *\nDisallow: /cart\nDisallow: /*?sort=\nAllow: /cart/help\n\nUser-agent: ModelForgeCatalog\nDisallow: /private\n";
  assert.equal(robotsAllow(text, "/cart"), true);
  assert.equal(robotsAllow(text, "/private/a"), false);
  const general = text.split("\n\n")[0];
  assert.deepEqual(["/cart/x", "/cart/help", "/p?sort=1", "/p"].map((p) => robotsAllow(general, p)), [false, true, false, true]);
  assert.equal(robotsAllow("User-agent: *\nDisallow:", "/x"), true);
});

test("a Shopify shop is read through its product list; robots.txt can refuse", async () => {
  const asked = [], bytes = (s) => new TextEncoder().encode(s);
  const site = { "/robots.txt": "", "/": '<html><script src="https://cdn.shopify.com/x.js"></script>Shopify.currency = {"active":"ILS","rate":"1.0"}</html>',
    "/products.json?limit=250&page=1": JSON.stringify({ products: [{ title: "Desk Uno", handle: "uno", variants: [{ id: 1, title: "Default Title", price: "900", sku: "U1" }], body_html: "120 x 60 x 75 cm" }] }) };
  const get = async (url) => { const u = new URL(url), body = site[u.pathname + u.search]; asked.push(u.pathname + u.search); return body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, url, bytes: bytes(body) }; };
  const out = await fetchCatalog("https://desks.example/", { get, pause: async () => {} });
  assert.deepEqual([out.products[0].type, out.products[0].w, out.products[0].currency, out.products[0].url], ["desk", 120, "ILS", "https://desks.example/products/uno"]);
  assert.equal(asked.length, 3);
  site["/robots.txt"] = "User-agent: *\nDisallow: /";
  assert.equal((await fetchCatalog("https://desks.example/", { get })).error, "robots");
  assert.equal((await fetchCatalog("file:///etc/passwd", { get })).status, 400);
});

test("a shop without a product list is read through its sitemap, a dozen pages at a time", async () => {
  const bytes = (s) => new TextEncoder().encode(s), pages = Array.from({ length: 15 }, (_, i) => "https://sofas.example/product/sofa-" + i);
  const loc = (urls) => urls.map((u) => `<url><loc>${u}</loc></url>`).join("");
  const site = { "/robots.txt": "User-agent: *\nDisallow: /product/sofa-1$\nSitemap: https://sofas.example/maps.xml", "/": "<html><a href='/about'>About</a></html>",
    "/maps.xml": `<sitemapindex>${loc(["https://sofas.example/product-sitemap.xml", "https://sofas.example/post-sitemap.xml", "https://other.example/product-sitemap.xml"])}</sitemapindex>`,
    "/product-sitemap.xml": `<urlset>${loc(["https://sofas.example/", ...pages])}</urlset>` };
  pages.forEach((u, i) => { site[new URL(u).pathname] = `<html><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Sofa " + i + " 200x90x80 cm", sku: "S" + i, offers: { price: 1000 + i, priceCurrency: "ILS" } })}</script></html>`; });
  const asked = [], get = async (url) => { const u = new URL(url), body = site[u.pathname]; asked.push(u.pathname); return body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, url, bytes: bytes(body) }; };
  const first = await fetchCatalog("https://sofas.example/", { get, pause: async () => {} });
  assert.deepEqual([first.products.length, first.next, first.total], [11, 12, 15], "one of the first twelve is refused by robots.txt");
  assert.deepEqual([first.products[0].type, first.products[0].w, first.products[0].price], ["sofa", 200, 1000]);
  assert.ok(!asked.includes("/post-sitemap.xml") && !asked.includes("/product/sofa-1"));
  const rest = await fetchCatalog("https://sofas.example/", { get, pause: async () => {}, from: first.next });
  assert.deepEqual([rest.products.length, rest.next], [3, undefined]);
});

test("a shop that asks for a rest is left alone, and the next step starts where it stopped", async () => {
  const bytes = (s) => new TextEncoder().encode(s), links = [1, 2, 3].map((n) => `<a href="/product/sofa-${n}">x</a>`).join("");
  let rest = false;
  const get = async (url) => { const path = new URL(url).pathname; if (path === "/shelf") return { ok: true, url, bytes: bytes("<html>" + links) }; if (rest && path !== "/robots.txt") return { ok: false, status: 429 };
    if (path === "/product/sofa-2") { rest = true; return { ok: false, status: 429 }; }
    return path.startsWith("/product/") ? { ok: true, url, bytes: bytes('<html><h1>Sofa One</h1>Width 200 cm Depth 90 cm Height 80 cm</html>') } : { ok: false, status: 404 }; };
  const first = await fetchCatalog("https://busy.example/shelf", { get, pause: async () => {} });
  assert.deepEqual([first.products.length, first.next, first.total], [1, 1, 3]);
  assert.equal((await fetchCatalog("https://busy.example/shelf", { get, pause: async () => {}, from: 1 })).error, "rate limit");
});

test("a shop in many languages is read in one, its map of products before the others", async () => {
  const bytes = (s) => new TextEncoder().encode(s), asked = [], map = (tag, list) => `<?xml version="1.0"?><${tag}>` + list.map((x) => `<loc>https://many.example${x}</loc>`).join("") + `</${tag}>`;
  const get = async (url) => { const path = new URL(url).pathname; asked.push(path);
    const body = path === "/" ? "<html><h1>Home</h1></html>" : path === "/robots.txt" ? "User-agent: *\nDisallow: /product/\nSitemap: https://many.example/index.xml" : path === "/index.xml" ? map("sitemapindex", ["/news.xml", "/a.xml", "/b.xml", "/c.xml", "/product.xml"])
      : path === "/product.xml" ? map("urlset", [...Array.from({ length: 12 }, (_, i) => "/product/closed-sofa-" + i), "/fr-FR/produit/canape", "/de-DE/produkt/sofa", "/en-GB/product/sofa", "/en-US/product/sofa"]) : path.endsWith(".xml") ? map("urlset", []) : '<html><h1>Sofa One</h1>Width 200 cm Depth 90 cm Height 80 cm</html>';
    return { ok: true, status: 200, url, bytes: bytes(body) }; };
  const read = await fetchCatalog("https://many.example/", { get, pause: async () => {} });
  assert.deepEqual(read.products.map((p) => p.url), ["https://many.example/en-GB/product/sofa"]);
  assert.ok(asked.indexOf("/product.xml") < asked.indexOf("/news.xml") || !asked.includes("/news.xml"));
});

test("a page with a long script before its html tag is still a page", async () => {
  const bytes = (s) => new TextEncoder().encode(s);
  const get = async (url) => { const path = new URL(url).pathname; return path === "/robots.txt" ? { ok: false, status: 404 } : { ok: true, status: 200, url, bytes: bytes(path === "/shelf" ? "<!DOCTYPE html><script>" + "x".repeat(20000) + '</script><html><a href="/products/fly">Fly</a></html>' : "<html><h1>Fly Sofa</h1>Width 200 cm Depth 90 cm Height 80 cm</html>") }; };
  assert.equal((await fetchCatalog("https://script.example/shelf", { get, pause: async () => {} })).products.length, 1);
});

test("the live shop check calls a shop worse only when it reads clearly less", () => {
  assert.deepEqual([behind([12, 10, 12], [12, 12, 12]), behind([12, 0, 12], [12, 10, 12]), behind([3, 0, 0], undefined)], [false, true, false]);
});

test("a product that sold out at the same price is news; one that is still there is not", () => {
  const p = { price: 100, currency: "EUR" };
  assert.deepEqual(priceNews(p, { price: 100, stock: "out" }, 5), { now: { price: 100, currency: "EUR", at: 5, stock: "out" }, changed: true });
  assert.equal(priceNews(p, { price: 100, stock: "in" }, 5).changed, false);
  assert.equal(priceNews({ ...p, stock: "out" }, { price: 100, stock: "in" }, 5).changed, true);
  assert.equal(priceNews({ ...p, stock: "out" }, { price: 100 }, 5).changed, false, "a page that says nothing about stock changes nothing");
  assert.equal(priceNews(p, { price: 90 }, 5).changed, true);
});

test("new prices reach every storey, and a stored storey's scene is replaced, not edited", () => {
  const piece = (id, product) => ({ id, product: { id: product, price: 100 } });
  const stored = { spatial: { instances: [piece(2, "p_b"), piece(3, "p_c")] } }, untouched = { spatial: { instances: [piece(4, "p_c")] } }, own = { spatial: { instances: [piece(1, "p_b")] } };
  const state = { items: [piece(1, "p_b")], workspace: { activeFloor: "a", floors: [{ id: "a", scene: own }, { id: "b", scene: stored }, { id: "c", scene: untouched }] } };
  const before = structuredClone(stored);
  applyProductNews(state, new Map([["p_b", { price: 150 }]]));
  const [a, b, c] = state.workspace.floors;
  assert.deepEqual([state.items[0].product.price, b.scene.spatial.instances.map((it) => it.product.price)], [150, [150, 100]]);
  assert.deepEqual(stored, before);
  assert.ok(b.scene !== stored && c.scene === untouched && a.scene === own);
});

test("the shopping list says which room, and the floor only when there are several", () => {
  const nodes = { a: { x: 0, z: 0 }, b: { x: 400, z: 0 }, c: { x: 400, z: 300 }, d: { x: 0, z: 300 } };
  const walls = [["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"]].map(([a, b], i) => ({ id: "w" + i, a, b, thickness: 10 }));
  const scene = { nodes, walls, openings: [], items: [], roomMeta: {} };
  const [room] = sceneRooms(scene);
  scene.roomMeta[room.key] = { name: "Bedroom" };
  const bed = { type: "bed", x: 200, z: 150 }, outside = { type: "bed", x: 900, z: 900 };
  const one = placeNamer(scene, "Ground", false), two = placeNamer(scene, "Ground", true);
  assert.deepEqual([one(bed), one(outside), two(bed)], ["Bedroom", "Ground", "Bedroom (Ground)"]);
  assert.deepEqual(shoppingList([{ name: "Ground", items: [bed, bed], placeOf: one }]).estimates[0].places, ["Bedroom"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { decodeText, parseDelimited } from "../js/catalog/tables.js";
import { readColor, readHeader, readLength, readPrice, pageSize, readSizeText } from "../js/catalog/fields.js";
import { MATCHED_TYPES, matchType, matchVariant } from "../js/catalog/match.js";
import { distinct, furnitureFirst, jsonProducts, makeProduct, pageProducts, readCatalog, tableProducts, webUrl, withoutShelves, xmlProducts } from "../js/catalog/products.js";
import { FURN } from "../js/furniture.js";
import { fetchCatalog, fetchModel } from "../server/catalog_fetch.mjs";
import { sizedLike } from "../js/model_import/mesh.js";
import { mergeProducts } from "../js/catalog/store.js";

const bytes = (s) => new TextEncoder().encode(s);
const size = (p) => [p.w, p.d, p.h];

test("named WooCommerce and schema images use only their addresses", () => {
  const base = "https://shpitzer.co.il/";
  const name = "Oak chair", src = "/images/chair.jpg";
  const woo = { name, permalink: base, prices: { price: "2000" }, images: [{ name, src }] };
  const schema = image => ({ "@type": "Product", name, image });
  const images = [woo, schema({ name, contentUrl: src, url: "/page" }), schema({ name, url: src }),
    schema(src), schema([{ name }, { name, src }]), schema({ name })].map(row => jsonProducts([row], { base })[0].image);
  assert.deepEqual(images, [...Array(5).fill(base + "images/chair.jpg"), ""]);
});

test("Italian seat counts distinguish Divano sofas from armchairs before length and width are folded", () => {
  for (const [seats, length, type] of [["3 posti", 228, "sofa"], ["2 posti", 178, "sofa"], ["1 posto", 100, "armchair"]]) {
    const name = "Divano " + seats + " Intreccio";
    for (const dims of [{ w: length, d: 91 }, { l: length, w: 91 }]) {
      const p = makeProduct({ name, ...dims, h: 73 });
      assert.deepEqual([p.type, ...size(p)], [type, length, 91, 73]);
    }
  }
});

test("a shop reading keeps one Vipp437 per distinct colour, size and price across pages", async () => {
  const base = "https://vipp.test/catalog/tables";
  const row = { "@type": "Product", name: "Vipp437 Swivel table, medium, light oak", sku: "43761",
    width: 250, depth: 110, height: 74, color: "light oak", offers: { price: 2695, priceCurrency: "EUR" } };
  const rows = [row, row, { ...row, color: "dark oak" }, { ...row, width: 230 }, { ...row, offers: { ...row.offers, price: 2495 } }];
  const get = async url => {
    const html = url === base ? "<html>" + rows.map((_, i) => '<a href="/products/' + i + '">Table</a>').join("") + "</html>"
      : url.endsWith("robots.txt") ? "" : '<html><script type="application/ld+json">' + JSON.stringify(rows[Number(url.at(-1))]) + "</script></html>";
    return { ok: true, status: 200, url, bytes: bytes(html) };
  };
  const { products } = await fetchCatalog(base, { get, pause: async () => {} });
  assert.deepEqual(products.map(p => [p.colorName, p.w, p.price]), [
    ["light oak", 250, 2695], ["dark oak", 250, 2695], ["light oak", 230, 2695], ["light oak", 250, 2495],
  ]);
  assert.equal(new Set(products.map(p => p.id)).size, 4);
  assert.equal(jsonProducts(rows).length, 4);
});

const chair = { sku: "S1", brand: "Nord", seller: "Shop", name: "Chair", w: 50, d: 55, h: 80, price: 100 };

test("a replacement GTIN cannot inherit a correction on a reused SKU", () => {
  const row = (gtin, w) => makeProduct({ ...chair, gtin, w });
  const old = distinct([row("12345670", 50), row("12345687", 60)]);
  old[0] = { ...old[0], w: 53, own: { w: 53 } };
  const fresh = distinct([row("12345687", 60), row("12345694", 70)]);
  const result = mergeProducts(old, fresh);
  assert.deepEqual(result.products.map(p => [p.w, !!p.gone]), [[60, false], [70, false], [53, true]]);
  assert.notEqual(result.products[1].id, old[0].id);
  const twins = distinct([row("12345670", 50), row("12345694", 50)]);
  assert.equal(new Set(twins.map(p => p.id)).size, 2);
});

test("a replacement photo keeps the saved ID and corrected width", () => {
  const row = image => makeProduct({ ...chair, image: "https://shop.test/" + image });
  const saved = { ...row("first.jpg"), w: 53, own: { w: 53 } };
  const result = mergeProducts([saved], distinct([row("new.jpg")]));
  assert.deepEqual(result.products.map(p => [p.id, p.w, p.image]), [[saved.id, 53, "https://shop.test/new.jpg"]]);
});

test("reordering variants keeps IDs and corrections, including for a saved SKU-first catalog", () => {
  const red = makeProduct({ ...chair, color: "red" }), blue = makeProduct({ ...chair, color: "blue" });
  const first = distinct([red, blue]), reversed = distinct([blue, red]);
  assert.deepEqual(first.map(p => p.id), reversed.map(p => p.id).reverse());
  const saved = { ...red, w: 53, own: { w: 53 } };
  for (const old of [[saved, { ...blue, id: "p_legacy" }], [{ ...saved, id: first[0].id }, first[1]]]) {
    const result = mergeProducts(old, reversed);
    assert.deepEqual([result.added, result.gone], [0, 0]);
    assert.deepEqual(result.products.map(p => [p.id, p.colorName, p.w]), [
      [old[1].id, "blue", 50], [old[0].id, "red", 53],
    ]);
  }
});

test("a seller or maker sharing an item number keeps its own row", () => {
  const rows = [chair, { ...chair, brand: "South", name: "Seat" }, { ...chair, seller: "Outlet" }];
  const products = distinct(rows.map(p => makeProduct(p)));
  assert.equal(products.length, 3);
  assert.equal(new Set(products.map(p => p.id)).size, 3);
});

test("a removed legacy variant cannot lend its ID or correction to a different colour", () => {
  const red = makeProduct({ ...chair, color: "red" }), blue = makeProduct({ ...chair, color: "blue" });
  const result = mergeProducts([{ ...red, own: { w: 53 }, w: 53 }], distinct([blue]));
  assert.equal(result.added, 1);
  assert.equal(result.gone, 1);
  assert.equal(result.products[0].w, 50);
  assert.notEqual(result.products[0].id, red.id);
});

test("translated page addresses and a shared picture still describe one product", () => {
  const rows = ["en/chair", "it/sedia", "es/silla"].map(path => makeProduct({
    ...chair, name: path, image: "https://shop.test/1.jpg", url: "https://shop.test/" + path,
  }));
  assert.equal(distinct(rows).length, 1);
  assert.equal(distinct(rows, true)[0].name, rows[0].name);
  assert.equal(distinct(rows.map(p => ({ ...p, image: "" }))).length, 1);
});

test("a new supplier size and price follow a unique item with an existing correction", () => {
  const original = makeProduct(chair);
  const fresh = distinct([makeProduct({ ...chair, d: 57, price: 110 })]);
  const result = mergeProducts([{ ...original, own: { type: "officeChair" }, type: "officeChair" }], fresh);
  assert.deepEqual([result.added, result.gone, result.changed], [0, 0, 1]);
  assert.deepEqual([result.products[0].id, result.products[0].type, result.products[0].d], [original.id, "officeChair", 57]);
});

test("the language chosen for display cannot change the ID beside another same-number product", () => {
  const rows = [
    { name: "Chair one", url: "https://shop.test/en/chair", image: "https://shop.test/1.jpg" },
    { name: "Sedia", url: "https://shop.test/it/sedia", image: "https://shop.test/1.jpg" },
    { name: "Chair two", url: "https://shop.test/en/second", image: "https://shop.test/2.jpg" },
  ].map(p => makeProduct({ ...chair, ...p }));
  const ids = list => distinct(list).map(p => p.id).sort();
  assert.equal(ids(rows).length, 2);
  assert.deepEqual(ids(rows), ids([...rows].reverse()));
});

test("a row with no picture cannot hide two pictured products when it comes between them", () => {
  const rows = ["a.jpg", "", "b.jpg"].map(image => makeProduct({ ...chair, image: image && "https://shop.test/" + image }));
  const ids = list => distinct(list).map(p => p.id).sort();
  assert.equal(ids(rows).length, 2);
  assert.deepEqual(ids(rows), ids([rows[1], rows[2], rows[0]]));
});

test("a corrected size variant is identified by its original size when the other row moves first", () => {
  const small = makeProduct(chair), large = makeProduct({ ...chair, w: 60 });
  const old = [{ ...small, w: 53, own: { w: 53 } }, { ...large, id: "p_legacy" }];
  const result = mergeProducts(old, distinct([large, small]));
  assert.deepEqual(result.products.map(p => [p.id, p.w]), [["p_legacy", 60], [small.id, 53]]);
});

test("shared numbers can be distinguished by page, image or matched kind", () => {
  for (const [a, b] of [
    [{ url: "https://shop.test/a", name: "Chair Alpha" }, { url: "https://shop.test/b", name: "Chair Beta" }],
    [{ image: "https://shop.test/a.jpg" }, { image: "https://shop.test/b.jpg" }],
    [{ name: "Chair" }, { name: "Dining table" }],
  ]) {
    const rows = [a, b].map(p => makeProduct({ ...chair, ...p }));
    assert.equal(distinct(rows).length, 2);
    assert.deepEqual(distinct(rows).map(p => p.id), distinct(rows.reverse()).map(p => p.id).reverse());
  }
});

test("one item number under its names in several languages is one product", () => {
  const row = { sku: "1371", w: 100, d: 91, h: 73, price: 900, currency: "EUR" };
  const spanish = makeProduct({ ...row, name: "Sofa de 1 plaza" }), italian = makeProduct({ ...row, name: "Divano 1 posto" });
  assert.deepEqual(distinct([spanish, italian]).map((p) => p.name), ["Divano 1 posto"]);
  // reading on keeps the row the user already sees
  assert.deepEqual(distinct([spanish, italian], true).map((p) => p.name), ["Sofa de 1 plaza"]);
  const plain = [makeProduct({ name: "Oak bench" }), makeProduct({ name: "Pine bench" })];
  assert.equal(distinct(plain).length, 2);
});

test("every type the matcher can answer exists in the app", () => {
  for (const type of MATCHED_TYPES) assert.ok(FURN[type], type);
});

test("headers, lengths, prices and sizes as shops write them", () => {
  assert.deepEqual(readHeader("Width (mm)"), { field: "w", unit: "mm" });
  assert.equal(readHeader('רוחב בס"מ').field, "w");
  assert.equal(readHeader("מק״ט").field, "sku");
  assert.equal(readHeader("Seat height"), null, "a seat's height is not the height");
  assert.equal(readLength("1,200", "mm"), 120);
  assert.equal(readLength('55 1/8"'), 140);
  assert.equal(readLength("140/200 cm"), 140, "an extending table is drawn closed");
  assert.deepEqual(["1,299.00 ₪", "1.299,00 €", "2 490", "1.299", "12,5"].map(readPrice), [1299, 1299, 2490, 1299, 12.5]);
  assert.deepEqual(readSizeText("80x28x202 cm"), { w: 80, d: 28, h: 202 });
  assert.deepEqual(readSizeText("2000x900x850"), { w: 200, d: 90, h: 85 });
  assert.deepEqual(readSizeText("Ø90 x 75 cm"), { dia: 90, h: 75 });
  assert.deepEqual(readSizeText('BILLY, white, 31 1/2x11x79 1/2 "'), { w: 80, d: 27.9, h: 201.9 });
  assert.deepEqual(readSizeText('One Panel - 18" w x 67" l x 15" h'), { w: 45.7, l: 170.2, h: 38.1 });
  assert.deepEqual(readSizeText('84"W x 36"D x 33"H'), { w: 213.4, d: 91.4, h: 83.8 });
  assert.deepEqual(readSizeText("200/90/85"), { w: 200, d: 90, h: 85 });
  assert.equal(readLength('11 ¾ "'), 29.8);
  assert.equal(readColor("RAL 7016"), "#383e42");
  assert.notEqual(readColor("Light grey"), readColor("grey"));
});

test("a product's name decides the piece, its size corrects it", () => {
  const type = (name, sizes, category) => matchType({ name, category }, sizes).type;
  for (const [name, want] of [["Wardrobe with 2 mirror doors", "wardrobe"], ["TV bench, black-brown", "tvunit"], ["Bedside table oak", "nightstand"], ["Table lamp brass", "tableLamp"], ["Couchtisch Eiche", "coffee"], ["Desk chair, black", "officeChair"], ["Sofa bed with chaise", "sofa"],
    ["ספה תלת מושבית אפורה", "sofa"], ["ארון הזזה עם מראה", "wardrobe"], ["כיסא בר מתכת", "barstool"], ["שידת לילה לבנה", "nightstand"]]) assert.equal(type(name), want, name);
  assert.equal(type("Oslo", {}, "Living > Coffee tables"), "coffee");
  assert.equal(type("Table Nora", { w: 110, d: 60, h: 42 }), "coffee");
  assert.equal(type("Table Nora", { dia: 120, h: 75 }), "roundTable");
  assert.equal(type("Sofa Uno, 1 seat", { w: 92 }), "armchair");
  assert.equal(matchType({ name: "Sofa cover" }).part, true);
  assert.equal(type("Sink Down Left End", {}, "Sectionals"), "sofa");
  assert.equal(matchType({ name: "Lumbar Pillow", note: "made of plant leather" }).type, null);
  assert.equal(matchVariant("sofa", { name: "Corner sofa, right" }, ["classic", "sectionalR", "sectionalL"]), "sectionalR");
  assert.equal(matchVariant("desk", { name: "Desk", color: "Walnut" }, ["oak", "walnut"]), "walnut");
});

test("a Hebrew price list in millimetres, with a title row, semicolons and quotes", async () => {
  const csv = 'מחירון ריהוט 2026;;;;;;\nמק"ט;שם מוצר;רוחב;עומק;גובה;מחיר לצרכן;צבע\n101;ספה "נועה" תלת;2200;950;820;"4,990 ₪";אפור\nשולחנות;;;;;;\n102;שולחן אוכל;1800;900;750;2,490 ₪;אלון\n';
  const { kind, tables } = await readCatalog(bytes(csv));
  assert.equal(kind, "table");
  assert.equal(tables[0].table.unit, "mm");
  const [sofa, table] = tableProducts(tables[0].table, { brand: "Noa" });
  assert.deepEqual([sofa.type, ...size(sofa), sofa.price, sofa.currency, sofa.sku], ["sofa", 220, 95, 82, 4990, "ILS", "101"]);
  assert.deepEqual([table.type, table.category, table.color, table.brand], ["table", "שולחנות", "#c4a57b", "Noa"]);
  assert.deepEqual(sofa.issues, ["url"]);
});

test("old Hebrew Windows files and inch marks inside cells", () => {
  const old = Uint8Array.from([0xf9, 0xe5, 0xec, 0xe7, 0xef, 0x2c, 0xeb, 0xe9, 0xf1, 0xe0, 0x2c, 0xf1, 0xf4, 0xe4, 0x2c, 0xee, 0xe9, 0xe8, 0xe4]);
  assert.equal(decodeText(old), "שולחן,כיסא,ספה,מיטה");
  assert.deepEqual(parseDelimited('a,b\n80" wide,"x, ""y"""'), [["a", "b"], ['80" wide', 'x, "y"']]);
});

function zip(files) { // a minimal .xlsx
  const parts = [], central = [];
  let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(body), packed = deflateRawSync(raw), head = Buffer.alloc(30), dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, n, packed); central.push(dir, n); at += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}
test("an Excel file: shared strings, a merged series, a link behind a cell, a hidden sheet", async () => {
  const cell = (ref, v) => (typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`);
  const file = zip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Tables" sheetId="1" r:id="rId1"/><sheet name="Old" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>Dining </t></si><si><r><t>Coffee </t></r><r><t>table</t></r></si></sst>",
    "xl/worksheets/_rels/sheet1.xml.rels": '<Relationships><Relationship Id="h1" Target="https://shop.example/t1" TargetMode="External"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="2">${cell("A2", "Series")}${cell("B2", "Article")}${cell("C2", "W x D x H (cm)")}${cell("D2", "Price €")}</row>
      <row r="3">${cell("A3", "Nord")}<c r="B3" t="s"><v>1</v></c>${cell("C3", "110x60x42")}${cell("D3", 249.5)}</row><row r="4">${cell("B4", "Side table")}${cell("C4", "45x45x55")}${cell("D4", 99)}</row></sheetData>
      <mergeCells><mergeCell ref="A3:A4"/></mergeCells><hyperlinks><hyperlink ref="B3" r:id="h1"/></hyperlinks></worksheet>`,
  });
  const { tables } = await readCatalog(file);
  assert.equal(tables.length, 1);
  const table = tables[0].table;
  const list = tableProducts(table, { fields: table.titles.map((t) => ({ Series: "series", Article: "name", "Price €": "price" }[t] || "size")) });
  assert.deepEqual([list[0].name, list[0].type, ...size(list[0]), list[0].price, list[0].currency, list[0].url], ["Coffee table", "coffee", 110, 60, 42, 249.5, "EUR", "https://shop.example/t1"]);
  assert.equal(list[1].series, "Nord");
});

test("shop feeds: Google Merchant, Shopify, WooCommerce, any JSON", () => {
  const feed = xmlProducts('<?xml version="1.0"?><rss xmlns:g="x"><channel><title>Shop</title><item><g:id>A1</g:id><title><![CDATA[Oak desk & drawer]]></title><g:price>1299.00 ILS</g:price><g:sale_price>999.00 ILS</g:sale_price><link>https://s.example/a1</link><g:product_width>140 cm</g:product_width><g:product_length>60 cm</g:product_length><g:product_height>75 cm</g:product_height><g:availability>out of stock</g:availability></item></channel></rss>');
  assert.deepEqual([feed[0].name, feed[0].type, ...size(feed[0]), feed[0].price, feed[0].currency, feed[0].stock], ["Oak desk & drawer", "desk", 140, 60, 75, 999, "ILS", "out"]);
  const shopify = jsonProducts({ products: [{ title: "Mila Armchair", handle: "mila", vendor: "Mila Co", product_type: "Armchairs", body_html: "<p>Width: 78 cm</p><p>Depth: 82 cm</p><p>Height: 76 cm</p>", options: [{ name: "Color" }], images: [{ src: "https://c.example/m.jpg" }],
    variants: [{ id: 1, title: "Green", option1: "Green", sku: "M-G", price: "1890.00", available: true }, { id: 2, title: "Navy", option1: "Navy", sku: "M-N", price: "1890.00", available: false }] }] }, { base: "https://mila.example/products.json", currency: "ILS" });
  assert.equal(shopify.length, 2);
  assert.deepEqual([shopify[0].type, ...size(shopify[0]), shopify[0].url, shopify[0].stock, shopify[0].currency], ["armchair", 78, 82, 76, "https://mila.example/products/mila?variant=1", "in", "ILS"]);
  assert.notEqual(shopify[0].color, shopify[1].color);
  const woo = jsonProducts([{ id: 5, name: "Bed Luna", permalink: "https://w.example/luna", prices: { price: "259900", currency_code: "ILS", currency_minor_unit: 2 }, dimensions: { length: "210", width: "170", height: "105" }, images: [], categories: [{ name: "Beds" }] }]);
  assert.deepEqual([woo[0].type, ...size(woo[0]), woo[0].price], ["bed", 170, 210, 105, 2599]);
  const own = jsonProducts([{ itemCode: 7, title: "Bookcase", dimensions: { width_mm: 800, depth_mm: 300, height_mm: 2020 } }]);
  assert.deepEqual([own[0].type, ...size(own[0])], ["bookshelf", 80, 30, 202]);
});

test("a product page: structured data first, its words for the rest", () => {
  const html = `<html><head><script type="application/ld+json">{"@type":"Product","name":"Tall Bookcase","brand":{"name":"Nord"},"sku":"N1","width":{"value":80,"unitCode":"CMT"},"offers":{"price":"499","priceCurrency":"EUR","availability":"https://schema.org/InStock"},"subjectOf":{"@type":"3DModel","encoding":{"contentUrl":"https://n.example/n1.glb"}}}</script></head><body><li>Width: 80 cm</li><li>Depth: 28 cm</li><li>Height: 202 cm</li></body></html>`;
  const [p] = pageProducts(html, { base: "https://n.example/n1" });
  assert.deepEqual([p.type, ...size(p), p.brand, p.price, p.currency, p.model, p.url, p.issues.length], ["bookshelf", 80, 28, 202, "Nord", 499, "EUR", "https://n.example/n1.glb", "https://n.example/n1", 0]);
  assert.deepEqual(pageProducts("<html><body>Hello</body></html>"), []);
});

test("a member's price is not the price, and small numbers in the words are not the size", () => {
  const ld = { "@type": "Product", name: "BILLY, Bookcase", url: "https://i.example/p/billy-white-20522046/", image: [{ "@type": "ImageObject", contentUrl: "https://i.example/b.jpg" }], offers: { priceSpecification: [{ price: 65, priceCurrency: "USD", validForMemberTier: {} }, { price: 79, priceCurrency: "USD" }] } };
  const [p] = jsonProducts([ld]);
  assert.deepEqual([p.price, p.currency, p.sku, p.image], [79, "USD", "20522046", "https://i.example/b.jpg"]);
  assert.equal(jsonProducts([{ title: "Armchair", description: "legs 2.5 x 4 cm" }])[0].w, null);
});

test("only web addresses are kept, and the same product keeps its id", () => {
  assert.equal(webUrl("javascript:alert(1)"), "");
  assert.equal(webUrl("https://user:pw@x.example/"), "");
  const one = (price) => jsonProducts([{ sku: "S1", brand: "B", name: "Sofa", width: 200, price }])[0];
  assert.equal(one(10).id, one(20).id);
});

test("files that cannot be read say why", async () => {
  await assert.rejects(readCatalog(bytes("hello world")), { code: "no-header" });
  await assert.rejects(readCatalog(bytes("{ broken")), { code: "bad-json" });
  await assert.rejects(readCatalog(bytes("%PDF-1.7")), { code: "pdf" });
  await assert.rejects(readCatalog(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])), { code: "old-xls" });
});

test("what a home shop sells besides furniture is not taken for furniture", () => {
  for (const [name, category] of [['מברשת אסלה ALIN אפור', "מברשות אסלה"], ['צלחת 20 ס"מ עם פס כסף', "צלחות וקערות"], ["סט מיטה זוגית 160*200", "סט מצעים"], ["ברז פרח קצר", "ברזים לכיור אמבטיה"], ["Toilet seat soft close", ""], ["Bed sheets cotton", "Bedding"]])
    assert.equal(matchType({ name, category }).type, null, name);
  for (const [name, category, want] of [["תנור חימום 4 גופים", "תנורים ומקרני חום", "radiator"], ["דגם יסמין", "שולחנות סלון", "coffee"], ["דגם מיכל", "כוורות וכונניות ספרים", "bookshelf"], ["קוברה", "שטיחי סלון", "rug"], ["מראה עם מדף", "מראות תלייה", "wallMirror"], ["קונסולה לכניסה", "שולחנות אוכל", "console"]])
    assert.equal(matchType({ name, category }).type, want, name);
  assert.equal(matchType({ name: "Opal", category: "Kitchen knives", note: "a mirror finish" }).type, null, "the text does not overrule the shop's shelf");
});

test("a list page without product data is read through its product links", async () => {
  const enc = new TextEncoder(), asked = [];
  const pages = { "https://shop.test/robots.txt": "User-agent: *\nDisallow: /products/3", "https://shop.test/catalog/sofas": '<html><a href="/products/1">a</a><a href="/products/2">b</a><a href="/products/3">c</a><a href="https://other.test/products/9">d</a><a href="/about">e</a></html>' };
  for (const n of [1, 2]) pages["https://shop.test/products/" + n] = `<html><script type="application/ld+json">{"@type":"Product","name":"Sofa ${n}","width":"200 cm","depth":"90 cm","height":"80 cm"}</script></html>`;
  const get = async (url) => { asked.push(url); return { ok: url in pages, status: 200, url, bytes: enc.encode(pages[url] || ""), truncated: false }; };
  const out = await fetchCatalog("https://shop.test/catalog/sofas", { get, pause: async () => {} });
  assert.deepEqual(out.products.map((p) => [p.name, p.w, p.type]), [["Sofa 1", 200, "sofa"], ["Sofa 2", 200, "sofa"]]);
  assert.ok(!asked.some((u) => /products\/3|other\.test/.test(u)), "robots.txt and other sites are respected");
});

test("a maker's 3D file is found on the page, fetched only when it is one, and sized like the product", async () => {
  const page = '<html><script type="application/ld+json">{"@type":"Product","name":"Oak chair","width":"45 cm"}</script><script>{"src":"https:\\/\\/cdn.shop.test\\/m\\/chair.glb?v=2"}</script></html>';
  assert.equal(pageProducts(page, { base: "https://shop.test/products/chair" })[0].model, "https://cdn.shop.test/m/chair.glb?v=2");
  const glb = new Uint8Array(20); glb.set([0x67, 0x6c, 0x54, 0x46, 2]);
  const files = { "https://a.test/ok.glb": glb, "https://a.test/page.glb": new TextEncoder().encode("<html>not a model</html>"), "https://a.test/robots.txt": new TextEncoder().encode("User-agent: *\nDisallow: /private") };
  const get = async (url) => ({ ok: url in files, status: 200, url, bytes: files[url] || new Uint8Array(), truncated: false });
  assert.equal((await fetchModel("https://a.test/ok.glb", { get })).bytes, glb);
  assert.equal((await fetchModel("https://a.test/page.glb", { get })).status, 415);
  assert.equal((await fetchModel("https://a.test/private/x.glb", { get })).error, "robots");
  assert.deepEqual(sizedLike([2.2, 0.8, 0.9], [220, 0, 90]), { size: [220, 80, 90], spread: 90 / 0.9 / (220 / 2.2), off: false });
  assert.equal(sizedLike([1, 1, 2], [200, 100, 100]).off, true, "drawn sideways");
});

test("sizes by the first letter of the side, as Israeli shops write them", () => {
  assert.deepEqual(readSizeText(`מידות חיצוניות בס"מ · ר' 109, ע' 54, ג' 183 ·`), { w: 109, d: 54, h: 183 });
  assert.deepEqual(readSizeText("ר׳: 1200 מ\"מ, ג׳: 750 מ\"מ"), { w: 120, h: 75 });
  assert.deepEqual(readSizeText("160 (ר') x 90 (ע') x 75 (ג') ס\"מ"), { w: 160, d: 90, h: 75 });
  assert.deepEqual(readSizeText(`מידות חיצוניות בס"מר' 109, ע' 54, ג' 183`), { w: 109, d: 54, h: 183 }, "a line break the shop lost");
  assert.deepEqual(readSizeText("כיתה ג' 12 תלמידים"), {});
  assert.equal(matchType({ name: "Sofa BRUND chaise longue pale khaki fabric" }).type, "sofa");
  assert.equal(matchType({ name: "Chaise en bois" }).type, "chair");
});

test("a chaise is part of a sofa in English and a chair in French", () => {
  const type = (name) => matchType({ name }).type;
  assert.deepEqual(["JÄTTEBO, 3.5-seat mod sofa w chaise, armrests Samsala", "Sectional Chaise 180", "Left/Right chaise module", "Neo 3 Seater", "Chaise de salle à manger", "6 Seater Dining Table"].map(type),
    ["sofa", "sofa", "sofa", "sofa", "chair", "table"]);
});

test("the size among the words of a shop's page: the whole piece, not its seat or legs", () => {
  const page = (words, names = ["Nomad Sofa", "Nomad Sofa - Clay"]) => pageProducts("<html><body>" + names.map((name) => '<script type="application/ld+json">' + JSON.stringify({ "@type": "Product", name, sku: name, offers: { price: 10, priceCurrency: "USD" } }) + "</script>").join("") + words + "</body></html>", { base: "https://shop.example/p/1" }).map((p) => [p.w, p.d, p.h]);
  assert.deepEqual(page('<div>Overall</div><span>102&quot;w</span> <span>40&quot;d</span> <span>30&quot;h</span><span>259cm w</span>'), [[259.1, 101.6, 76.2], [259.1, 101.6, 76.2]]);
  assert.deepEqual(page("<table><tr><td>Product Dimensions</td></tr><tr><td>Seat Height</td><td>17\"</td></tr><tr><td>General Dimensions</td><td>85\" L x 35\" D x 33\" H</td></tr></table>")[0], [215.9, 88.9, 83.8]);
  assert.deepEqual(page("<p>Overall 102&quot;w 40&quot;d 30&quot;h</p>", ["Nomad Sofa", "Range Sofa"])[0], [null, null, null], "two products on the page: whose size is it?");
});

test("letters before the numbers, in inches with decimals", () => {
  assert.deepEqual(readSizeText('W118.9" x D94.1" x H27.6"'), { w: 302, d: 239, h: 70.1 });
  assert.deepEqual(readSizeText("Size assembled Width 228 cm, Height 80 cm, Depth 80/154 cm"), { w: 228, d: 154, h: 80 }, "a corner sofa stands on its long side");
  assert.deepEqual(readSizeText("W 780 D 820 H 900 mm"), { w: 78, d: 82, h: 90 });
});

test("one size in a name is the front of a table or a sofa, never the height of a stool", () => {
  const size = (name) => { const p = makeProduct({ name }); return [p.w, p.d, p.h]; };
  assert.deepEqual(size('Strut 56" Dining Table'), [142.2, null, null]);
  assert.deepEqual(size('Round Dining Table 42"'), [106.7, 106.7, null]);
  assert.deepEqual(size("Pauline Bar Stool 75 cm"), [null, null, null]);
  assert.deepEqual(size('Extendable Dining Table (59" to 79")'), [null, null, null], "two sizes: not guessed");
});

test("Hebrew product pages: the height of the back, not of the legs; the depth of the sofa, not of its mattress", () => {
  assert.deepEqual(readSizeText('מידות: רוחב: 162 ס"מ | עומק: 102 ס"מ | גובה משענת: 94 ס"מ | גובה מושב: 44 ס"מ · רגלי מתכת: גובה 10 ס"מ'), { w: 162, d: 102, h: 94 });
  const p = makeProduct({ name: "ספה מיטה Lima", size: "140X190", note: 'עומק הספה כ-95 ס"מ · אורך הספה כשהמיטה פתוחה כ-204 ס"מ · גובה הספה כ-76 ס"מ · גובה המזרן כ-16 ס"מ' });
  assert.deepEqual([p.w, p.d, p.h], [null, 95, 76]);
});

test("a sofa bed's mattress size is not the size of the sofa; a youth sofa lies along its wall", () => {
  const read = (name) => { const p = makeProduct({ name }); return [p.type, p.w, p.d]; };
  assert.deepEqual(read("ספה מיטה Portofino · 160X200"), ["sofa", null, null]);
  assert.deepEqual(read("ספת נוער קליק | Click · 80/190 / טבעי בהיר"), ["daybed", 190, 80]);
  assert.deepEqual(read("מיטה זוגית מדלן · 160/200"), ["bed", 160, 200]);
  assert.deepEqual(read("ספה פינתית 300x200"), ["sofa", 300, 200]);
  assert.equal(read("כסא מנהל דגם מרקוס")[0], "officeChair");
});

test("a round table's two numbers are its diameter and height", () => {
  const read = (name) => { const p = makeProduct({ name }); return [p.w, p.d, p.h]; };
  assert.deepEqual(read("שולחן קפה עגול 80/45"), [80, 80, 45]);
  assert.deepEqual(read("Round coffee table 47/50 cm"), [47, 47, 50]);
  assert.deepEqual(read("סט שולחנות סלון עגולים 80/60"), [80, 80, null], "two diameters, no height");
  assert.deepEqual(read("שולחן קפה 120/60"), [120, 60, null], "not round: width and depth");
});

test("a maker's page without marked data is a product when its address and a stated size say so", async () => {
  const html = '<html><head><title>Fly SC5 | Maker</title><meta property="og:title" content="Product"></head><body><h1>Fly <b>Sofa</b></h1><p>Height: 70 cm Width: 238 cm Depth: 80 cm</p></body></html>';
  const read = async (base, page = html) => (await readCatalog(new TextEncoder().encode(page), { base }).catch(() => ({ products: [] }))).products.map((p) => [p.name, p.type, p.w, p.d, p.h, p.url]);
  assert.deepEqual(await read("https://maker.test/products/fly-sc5"), [["Fly Sofa", "sofa", 238, 80, 70, "https://maker.test/products/fly-sc5"]]);
  assert.deepEqual(await read("https://maker.test/journal/fly"), [], "an article about a sofa is not one");
  assert.deepEqual(await read("https://maker.test/products/care", html.replace(/<p>.*<\/p>/, "")), [], "no size, no product");
});

test("labels and values in separate cells, with the box's size after them", () => {
  assert.deepEqual(readSizeText("Height: · 74,00 cm / 29.13 in · · Width: · 90,50 cm / 35.6 in · · Length: · 220,00 cm · · Packaging Height: · 0,15 m · Packaging width: · 1,10 m"), { l: 220, w: 90.5, h: 74 });
  assert.deepEqual(readSizeText("Packaging Height: 15 cm Packaging width: 50 cm Packaging length: 53 cm"), {});
});

test("a round table that opens is as wide as it stands closed; a sofa bed's page may name only its mattress", () => {
  const p = makeProduct({ name: "שולחן אוכל עגול נפתח לונה 110/210" });
  assert.deepEqual([p.type, p.w, p.d, p.h], ["roundTable", 110, 110, null]);
  const page = (name) => pageProducts(`<html><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name })}</script><p>יותר קפיצים במזרן (במידה 140×190 ס"מ)</p></html>`, { base: "https://x.test/products/a" }).map((x) => [x.type, x.w, x.d, x.h])[0];
  assert.deepEqual(page("ספת אירוח קארמה"), ["sofa", null, null, null]);
  assert.deepEqual(page("מיטה וחצי עלמה"), ["bed", 140, 190, null]);
});

test("a sofa bed described per mattress width: closed depth, and the block of its own width", () => {
  const block = (n, w) => `קארמה (${n}): · רוחב ${w} | עומק סגור 97 | עומק פתוח 189 | גובה 92 · מושב: רוחב ${n} | עומק 59 | גובה 49 · גובה משענת יד: 64`;
  assert.deepEqual(readSizeText(block(90, 116)), { w: 116, d: 97, h: 92 });
  const read = (size) => { const p = makeProduct({ name: "ספת אירוח קארמה", size, note: "מפרט · " + block(90, 116) + " · " + block(140, 161) }); return [p.w, p.d, p.h]; };
  assert.deepEqual([read("140x190"), read("90x190")], [[161, 97, 92], [116, 97, 92]]);
});

test("a shelf page is not a product, and is left out of a shop's pages", async () => {
  const html = '<html><h1>Sofas</h1><a href="/products/sofas/one">One</a><a href="/products/sofas/two">Two</a><p>Height: 70 cm Width: 238 cm Depth: 80 cm</p></html>';
  assert.deepEqual(pageProducts(html, { base: "https://maker.test/products/sofas" }), []);
  assert.equal(pageProducts(html, { base: "https://maker.test/products/fly" }).length, 1);
  const at = "https://maker.test/products/";
  assert.deepEqual(withoutShelves([at + "sofas/", at + "sofas/one", at + "sofas/two", at + "fly", at + "fly/blue"]), [at + "sofas/one", at + "sofas/two", at + "fly", at + "fly/blue"]);
});

test("a swatch is not three metres wide; an unmarked page needs sides with names", () => {
  const read = (name) => { const p = makeProduct({ name }); return [p.w, p.d]; };
  assert.deepEqual([read("3x3 Solana Tusk"), read("Rug Atlas 2x3")], [[null, null], [200, 300]]);
  const page = (body) => pageProducts("<html><h1>Fly sofa</h1><p>" + body + "</p></html>", { base: "https://maker.test/products/fly" }).length;
  assert.deepEqual([page("Picture 201.6 x 67.9 cm"), page("W: 200 cm · D: 90 cm"), page("רוחב 200 · עומק 90")], [0, 1, 1]);
});

test("a shop's furniture is read before its parts, its products before its shelves", () => {
  const at = "https://maker.test/", pages = ["products/seating/sofa", "product/mounting-kit", "product/rest-sofa", "product/oslo-chair"].map((x) => at + x);
  assert.deepEqual(furnitureFirst(pages).map((x) => x.slice(at.length)), ["product/rest-sofa", "product/oslo-chair", "products/seating/sofa", "product/mounting-kit"]);
});

test("the order of the sides is the one the page states", () => {
  assert.deepEqual(readSizeText("Dimensions · L x W x H: 250 x 110 x 74 cm | 98.4 x 43.3 x 29.1 in"), { l: 250, w: 110, h: 74 });
  assert.deepEqual(readSizeText("H x W x D: 80 x 120 x 45 cm"), { h: 80, w: 120, d: 45 });
  assert.deepEqual(readSizeText("Dimensions (W/H/D) 1200/800/450 mm"), { w: 120, h: 80, d: 45 });
  assert.deepEqual(readSizeText('ג×ר×ע: 80×120×45 ס"מ'), { h: 80, w: 120, d: 45 });
  assert.deepEqual(readSizeText("מידות (אורך x רוחב x גובה): 200x90x75"), { l: 200, w: 90, h: 75 });
  const p = makeProduct({ name: "Swivel Table", note: "Dimensions L x W x H: 250 x 110 x 74 cm" }), r = makeProduct({ name: "Round side table", note: "D50 x H45 cm" });
  assert.deepEqual([[p.w, p.d, p.h], [r.w, r.d, r.h]], [[250, 110, 74], [50, 50, 45]]);
});

test("a product group's variants take the size the page states, with a note when they differ in size", () => {
  const page = (names) => pageProducts(`<html><script type="application/ld+json">${JSON.stringify({ "@type": "ProductGroup", name: "Swivel Table", hasVariant: names.map((name, i) => ({ "@type": "Product", name, sku: "V" + i })) })}</script><p>Dimensions · L x W x H: 250 x 110 x 74 cm</p></html>`, { base: "https://maker.test/products/swivel" }).map((p) => [p.name, p.w, p.d, p.h, p.sizeFrom]);
  assert.deepEqual(page(["V437 table, light oak", "V438 table, dark oak"]), [["V437 table, light oak", 250, 110, 74, undefined], ["V438 table, dark oak", 250, 110, 74, undefined]]);
  assert.equal(page(["V437 table, medium", "V436 table, small"])[0][4], "several");
});

test("a mirror is thin from front to back; a table top is not the height of the table", () => {
  const size = (text, name = "Lager mirror") => pageProducts(`<html><script type="application/ld+json">{"@type":"Product","name":"${name}"}</script><p>${text}</p></html>`, { base: "https://maker.test/products/lager" }).map((p) => [p.w, p.d, p.h])[0];
  assert.deepEqual(size("Size: W: 45 x H: 104 x D: 5 cm · Weight: 10.2 kg"), [45, 5, 104]);
  assert.deepEqual(size("Top dimensions: 180 x 90 x 4 cm", "Dining table Nora"), [180, 90, null]);
});

test("a label and its value in cells of their own; a runner is not a bed", () => {
  assert.deepEqual(readSizeText("Dimensions · · · Height · 37,8 cm · · Width · 120 cm · · Depth · 45 cm · · Specifications"), { h: 37.8, w: 120, d: 45 });
  assert.deepEqual(readSizeText('גובה · 80 ס"מ · רוחב · 200 ס"מ'), { h: 80, w: 200 });
  assert.deepEqual(["Sofi Bed Runner", "Admiral Portable Lamp", "Runner rug Atlas", "Mags Sofa"].map((name) => makeProduct({ name }).type || null), [null, "tableLamp", "rug", "sofa"]);
});

test("a table called Four is no oven; an unmarked page takes the shelf from its address", () => {
  const page = (h1, path) => pageProducts(`<html><h1>${h1}</h1><p>A design with four legs. Height · 74 cm · Width · 160 cm · Depth · 90 cm</p></html>`, { base: "https://maker.test" + path }).map((p) => p.type)[0];
  assert.deepEqual([page("Four", "/collections/tables/four/"), page("Click", "/collections/chairs/click/"), page("Click", "/products/click")], ["table", "chair", null]);
  assert.equal(makeProduct({ name: "Four encastrable Bosch" }).type, "oven");
});

test("a size right after the product's name is its own; a neighbour's is not", () => {
  const page = (text) => pageProducts(`<html><script type="application/ld+json">{"@type":"Product","name":"astrolab | Dining table (black)"}</script><p>${text}</p></html>`, { base: "https://maker.test/product/astrolab" }).map((p) => [p.w, p.d, p.h])[0];
  assert.deepEqual(page("Dining table (black) W. 200 x H. 75.6 x D. 100 cm · Other dimensions · · Description"), [200, 100, 75.6]);
  assert.deepEqual(page("A table for ten. · You may also like · Amor lamp W. 30 x H. 32 x D. 30 cm"), [null, null, null]);
});

test("sides in the makers' languages, and never the seat's", () => {
  const same = { w: 200, d: 90, h: 75 };
  for (const text of ["Breite: 200 cm, Tiefe: 90 cm, Höhe: 75 cm, Sitzhöhe: 44 cm", "Largeur 200 cm · Profondeur 90 cm · Hauteur 75 cm · Hauteur d'assise : 44 cm", "Larghezza 200 cm, Profondità 90 cm, Altezza 75 cm", "Ancho: 200 cm Fondo: 90 cm Alto: 75 cm", "Bredde: 200 cm · Dybde: 90 cm · Højde: 75 cm · Siddehøjde: 44 cm", "Breedte: 200 cm Diepte: 90 cm Hoogte: 75 cm"]) assert.deepEqual(readSizeText(text), same, text);
  assert.deepEqual(readSizeText("un alto tavolo, 4 posti"), {});
});

test("French sides by letter; a list of bed widths is no size", () => {
  for (const text of ["L121 x P60 x H77 cm", "Dimensions totales · L. 121 x P. 60 x H. 77 cm", "L x P x H : 121 x 60 x 77 cm", "H77 x L121 x P60 cm"]) assert.deepEqual(readSizeText(text), { w: 121, d: 60, h: 77 }, text);
  assert.deepEqual(readSizeText("L 200 x W 90 x H 75 cm"), { l: 200, w: 90, h: 75 });
  assert.deepEqual(readSizeText('לבחירה: 160/180/200 ס"מ'), {});
  assert.deepEqual(readSizeText("160/200"), readSizeText("160x200"));
  assert.deepEqual(readSizeText("Dimensions W/D/H 120/140/80"), { w: 120, d: 140, h: 80 });
});

test("a price marked in the page's own tags belongs to its one product", () => {
  const page = (n) => pageProducts("<html>" + Array.from({ length: n }, (_, i) => `<script type="application/ld+json">{"@type":"Product","name":"Desk ${i}"}</script>`).join("") + '<meta itemprop="priceCurrency" content="EUR" /><meta itemprop="price" content="419.99" /></html>', { base: "https://maker.test/p/desk" }).map((p) => [p.price, p.currency]);
  assert.deepEqual(page(1), [[419.99, "EUR"]]);
  assert.deepEqual(page(2).map((x) => x[0]), [null, null]);
});

test("the size of a drawer or of the space beneath is not a second size of the piece", () => {
  const said = (text) => pageSize(text);
  assert.deepEqual(said("Dimensions totales · L121 x P60 x H77 cm · Dimensions espace sous plateau · L74 x P54.5 x H12 cm · Dimensions intérieures du tiroir · L38.5 x P34 x H10.5 cm · Dimensions du rangement · L39.5 x P56 x H35 cm"), { size: { w: 121, d: 60, h: 77 }, several: false });
  assert.deepEqual(said("Dimensions 121 x 60 x 77 cm · Dimensions 141 x 60 x 77 cm").several, true);
  assert.deepEqual(said("Dimensions 20 x 30 x 40 cm · Overall W 200 x D 90 x H 80 cm").size, { w: 200, d: 90, h: 80 });
});

test("a chair or a bookcase whose height stands first is turned upright", () => {
  const read = (name, size) => { const p = makeProduct({ name, size }); return [p.w, p.d, p.h]; };
  assert.deepEqual(read("Dining chair", "86 x 57.5 x 52 cm"), [57.5, 52, 86]);
  assert.deepEqual(read("Bookcase Voss", "200 x 80 x 35 cm"), [80, 35, 200]);
  assert.deepEqual(read("Dining chair", "49 x 54 x 83 cm"), [49, 54, 83]);
  assert.deepEqual(read("Low bookcase", "160 x 35 x 60 cm"), [160, 35, 60]);
});

test("a cart that says 'you may also like' above the product does not hide its size", () => {
  const p = pageProducts('<html><p>Your cart is empty. You may also like · Lager Mirror</p><script type="application/ld+json">{"@type":"Product","name":"Lager Mirror"}</script><p>Item no.: 110 · Size: W: 45 x H: 104 x D: 5 cm</p></html>', { base: "https://maker.test/products/lager" })[0];
  assert.deepEqual([p.w, p.d, p.h], [45, 5, 104]);
});

test("named characters are read, and the shop's own name is not part of the product's", () => {
  const page = (title, site) => pageProducts('<html><head><meta property="og:type" content="product"><meta property="og:site_name" content="' + site + '"><meta property="og:title" content="' + title + '"></head><body><h1>x</h1><p>Width: 23&frac12;" Depth: 40" Height: 15"</p></body></html>', { base: "https://shop.example/products/x" })[0];
  const table = page("Caf&eacute; table &ndash; Northern", "Northern");
  assert.deepEqual([table.name, table.brand, table.w], ["Caf\u00e9 table", "Northern", 59.7]);
  assert.equal(page("Table &ndash; Oak", "Northern").name, "Table \u2013 Oak");
  assert.equal(page("M&ouml;bel &Oslash; table", "M&oslash;bler").name, "M\u00f6bel \u00d8 table");
});

test("a placeholder price is no price, and structured data loses the shop's name too", () => {
  assert.equal(makeProduct({ name: "Daybed", price: 0.01 }).price, null);
  assert.equal(makeProduct({ name: "Hook", price: 1.5 }).price, 1.5);
  const ld = JSON.stringify({ "@type": "Product", name: "Snowball lamp   &ndash; Northern", offers: { price: 189, priceCurrency: "EUR" } });
  assert.equal(pageProducts('<meta property="og:site_name" content="Northern"><script type="application/ld+json">' + ld + "</script>", { base: "https://shop.example/products/x" })[0].name, "Snowball lamp");
});

test("a shop whose list says 'too many requests' is asked again later, not read worse through its pages", async () => {
  const asked = [], get = async (url) => {
    asked.push(url);
    if (/robots\.txt/.test(url)) return { ok: false, status: 404, url, bytes: new Uint8Array() };
    if (/products\.json/.test(url)) return { ok: false, status: 429, url, bytes: new Uint8Array() };
    return { ok: true, status: 200, url, bytes: new TextEncoder().encode('<!doctype html><html><script src="https://cdn.shopify.com/x.js"></script><a href="/products/sofa">Sofa</a></html>') };
  };
  assert.equal((await fetchCatalog("https://shop.example/", { get })).error, "rate limit");
  assert.ok(!asked.some((url) => url.endsWith("/products/sofa")));
});

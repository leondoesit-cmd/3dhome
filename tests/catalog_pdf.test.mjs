import test from "node:test";
import assert from "node:assert/strict";
import { layoutProducts, pageCells, pdfTables, readPdf, specSheets, statedUnit } from "../js/catalog/pdf.js";
import { contentFromBlocks } from "../js/catalog/ocr.js";
import { readCatalog, readTable, tableProducts } from "../js/catalog/products.js";

/* text as pdf.js hands it over: [text, x, y from the top, font size] */
const H = 800;
const content = (items) => ({ items: items.map(([str, x, y, size = 10]) => ({ str, width: str.length * size * 0.5, transform: [size, 0, 0, size, x, H - y] })) });
const cells = (items) => pageCells(content(items), H);
const pdf = (...pages) => async () => ({ numPages: pages.length, getPage: async (i) => ({ getViewport: () => ({ height: H }), getTextContent: async () => content(pages[i - 1]) }), destroy: async () => {} });
const bytes = new TextEncoder().encode("%PDF-1.7");

test("a price table in a PDF: empty cells, names on two lines, headings and the next page", () => {
  const head = [["Item no.", 40, 100], ["Description", 100, 100], ["Width (cm)", 260, 100], ["Height (cm)", 340, 100], ["Colour", 420, 100], ["Price EUR", 500, 100]];
  const { tables, rest } = pdfTables([
    cells([["Price list", 40, 60, 18], ...head, ["10021", 40, 126], ["Dining table Nora with", 100, 120], ["extension leaf", 100, 132], ["180", 260, 126], ["75", 340, 126], ["890.00", 500, 126],
      ["Bedroom", 40, 160], ["20001", 40, 180], ["Bed Siri", 100, 180], ["168", 260, 180], ["95", 340, 180], ["White", 420, 180], ["640.00", 500, 180], ["1", 300, 780]]),
    cells([["20002", 40, 60], ["Nightstand Siri", 100, 60], ["45", 260, 60], ["50", 340, 60], ["129.00", 500, 60]]),
  ]);
  const products = tableProducts(readTable(tables[0].rows));
  assert.deepEqual(products.map((p) => [p.sku, p.name, p.category, p.w, p.h, p.colorName, p.price, p.currency]), [
    ["10021", "Dining table Nora with extension leaf", "", 180, 75, "", 890, "EUR"], ["20001", "Bed Siri", "Bedroom", 168, 95, "White", 640, "EUR"], ["20002", "Nightstand Siri", "Bedroom", 45, 50, "", 129, "EUR"]]);
  assert.deepEqual(rest[0].map((c) => c.text), ["Price list", "1"]);
});

test("a designed page: each name with the size, number and price under it", () => {
  const got = layoutProducts(cells([
    ["Lund sofa", 40, 200, 16], ["Art. no. LU-2203", 40, 216], ["2200 x 950 x 820", 40, 230], ["€ 1.299,00", 40, 244],
    ["Bergen armchair", 320, 200, 16], ["W 780 D 820 H 900 mm", 320, 216], ["€ 549,00", 320, 230],
    ["Molde table", 40, 400, 16], ["Round 800 x 800 x 420   MO-80   € 249,00", 40, 416], ["Oval 1200 x 650 x 420   MO-120   € 319,00", 40, 430],
  ]), { unit: "mm" });
  const named = Object.fromEntries(got.map((p) => [p.name, p]));
  assert.deepEqual([named["Lund sofa"].dims, named["Lund sofa"].sku, named["Lund sofa"].price], [{ w: 220, d: 95, h: 82 }, "LU-2203", "€ 1.299,00"]);
  assert.deepEqual(named["Bergen armchair"].dims, { w: 78, d: 82, h: 90 });
  const molde = got.filter((p) => /^Molde/.test(p.name));
  assert.deepEqual(molde.map((p) => [p.dims.w, p.price]), [[80, "€ 249,00"], [120, "€ 319,00"]]);
  assert.notEqual(molde[0].name, molde[1].name);
});

test("Hebrew in a PDF reads from the right, its sizes from the left", () => {
  assert.equal(cells([['ס"מ', 40, 50], ["78 x 84 x 96", 62, 50], ["מידות:", 126, 50]])[0].text, 'מידות: 78 x 84 x 96 ס"מ');
  assert.equal(cells([['ס"מ', 40, 50], ["x 84 x 96", 62, 50], ["78", 110, 50], ["מידות:", 124, 50]])[0].text, 'מידות: 78 x 84 x 96 ס"מ');
  assert.equal(statedUnit("All dimensions in mm."), "mm");
  assert.equal(statedUnit('המידות בס"מ'), "cm");
  assert.equal(statedUnit("Dimensions of comfort"), "");
});

test("a PDF becomes products, and one without text or behind a password says so", async () => {
  const read = await readCatalog(bytes, { openPdf: pdf([["All sizes in mm", 40, 40], ["Voss bookshelf", 40, 200, 16], ["Width: 900 mm", 40, 216], ["Depth: 320 mm", 40, 230], ["Height: 1980 mm", 40, 244], ["€ 399", 40, 258]]) });
  assert.deepEqual(read.products.map((p) => [p.name, p.type, p.w, p.d, p.h, p.price, p.currency]), [["Voss bookshelf", "bookshelf", 90, 32, 198, 399, "EUR"]]);
  assert.equal((await readPdf(bytes, { open: pdf([]) })).scanned, true);
  await assert.rejects(readCatalog(bytes, { openPdf: pdf([]) }), { code: "pdf-scan" });
  await assert.rejects(readCatalog(bytes, { openPdf: async () => { throw Object.assign(new Error("x"), { name: "PasswordException" }); } }), { code: "pdf-locked" });
});

test("a spec sheet: one priced article per finish, the size from its own rows, never the box", () => {
  const { raws } = specSheets(cells([
    ["Tray Table - Model 50", 50, 60, 14], ["DKK ex. VAT", 330, 300, 7], ["DKK incl. VAT", 414, 300, 7], ["#Reference", 502, 300, 7],
    ["Beech, Oiled", 87, 320, 8], ["3.996", 340, 320, 8], ["4.995", 424, 320, 8], ["BB01-BOL", 502, 320, 8], ["Oak, Oiled", 87, 340, 8], ["4.400", 340, 340, 8], ["5.500", 424, 340, 8], ["BB01-OOL", 502, 340, 8],
    ["Dimensions", 330, 415, 8], ["Diameter", 330, 437, 8], ["Ø500 mm", 503, 437, 8], ["Height", 330, 459, 8], ["550 mm", 511, 459, 8], ["Tray Height", 330, 481, 8], ["30 mm", 516, 481, 8], ["Box", 330, 503, 8], ["790 x 130 x 580 mm", 430, 503, 8],
  ]));
  assert.deepEqual(raws.map((r) => [r.name, r.sku, r.price, r.currency, r.dims]), [
    ["Tray Table - Model 50 · Beech, Oiled", "BB01-BOL", "4.995", "DKK", { dia: 50, h: 55 }], ["Tray Table - Model 50 · Oak, Oiled", "BB01-OOL", "5.500", "DKK", { dia: 50, h: 55 }]]);
});

test("a price list with packing sizes and a drawing: the size comes from the drawing and says so", async () => {
  const page = [["Canyon Sofa 250", 45, 85, 13], ["Packaging Dimensions and Weight", 307, 85, 9], ["Product item", 307, 104, 8], ['Box size (L"x W"x H")', 425, 104, 8], ["Canyon Sofa 250", 307, 116, 8], ["96 x 37 x 22", 425, 116, 8],
    ['211cm / 83"', 86, 175, 7], ['90cm / 35½"', 205, 175, 7], ['70cm / 27½"', 199, 191, 7], ["38cm", 168, 213, 7], ["CAN250IT", 46, 308, 10], ["Canyon Sofa 250", 119, 308, 10], ["4000", 240, 308, 10], ["4150", 290, 308, 10], ["All prices are listed in USD", 300, 780, 8]];
  const { products } = await readCatalog(bytes, { openPdf: pdf(page) });
  assert.deepEqual(products.map((p) => [p.name, p.sku, p.type, p.w, p.d, p.h, p.price, p.currency, p.sizeFrom]), [["Canyon Sofa 250", "CAN250IT", "sofa", 211, 90, 70, 4000, "USD", "drawing"]]);
});

test("a scanned price list: its pages are read as pictures, and the reader is closed", async () => {
  const word = (text, x0, x1, y0 = 0, y1 = 24, confidence = 90) => ({ text, confidence, bbox: { x0, x1, y0, y1 } });
  const line = (y, words) => ({ bbox: { x0: 0, x1: 2000, y0: y, y1: y + 24 }, words: words.map(([t, x, c]) => word(t, x, x + t.length * 12, y, y + 24, c)) });
  const row = (y, sku, name, w, d, h, price) => line(y, [[sku, 80], [name, 260], [w, 700], [d, 900], [h, 1100], [price, 1300], ["~", 1500], ["Xq", 1700, 12]]);
  const blocks = [{ paragraphs: [{ lines: [line(200, [["Code", 80], ["Description", 260], ["Width", 700], ["Depth", 900], ["Height", 1100], ["Price", 1300]]), row(260, "1001", "Sofa", "200", "90", "80", "1200"), row(320, "1002", "Armchair", "80", "85", "82", "640")] }] }];
  let closed = 0, asked = 0;
  const openPages = async () => ({ read: async () => { asked++; return contentFromBlocks(blocks, 2, H); }, close: async () => { closed++; } });
  const read = await readCatalog(bytes, { openPdf: pdf([]), openPages });
  assert.deepEqual([asked, closed, read.seen], [1, 1, { pages: 1, of: 1 }]);
  assert.deepEqual(tableProducts(read.tables[0].table, {}).map((p) => [p.sku, p.type, p.w, p.d, p.h, p.price]), [["1001", "sofa", 200, 90, 80, 1200], ["1002", "armchair", 80, 85, 82, 640]]);
  await assert.rejects(readCatalog(bytes, { openPdf: pdf([]), openPages: async () => ({ read: async () => ({ items: [] }), close: async () => { closed++; } }) }), { code: "pdf-scan" });
  assert.equal(closed, 2);
  await readCatalog(bytes, { openPdf: pdf([["All sizes in mm", 40, 40], ["Voss bookshelf", 40, 200, 16], ["Width: 900 mm", 40, 216], ["Depth: 320 mm", 40, 230], ["Height: 1980 mm", 40, 244], ["€ 399", 40, 258]]), openPages: () => assert.fail("text needs no reading of pictures") });
});

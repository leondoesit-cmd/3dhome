import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shelfDeflection, sagFixes, BOARD_MATERIALS } from "../js/cabinet/shelf_sag.js";
import { sheetCuts, replayCuts, cutSequence } from "../js/cabinet/saw_cuts.js";
import { reedSolomon, formatBits, qrMatrix } from "../js/qr_code.js";
import { drawerBox } from "../js/cabinet/drawer_box.js";
import { hangingLoad } from "../js/cabinet/wall_hanging.js";
import { checkDelivery } from "../js/cabinet/delivery.js";
import { parseCSVRows, parsePriceCSV, importPrices, clearPrices } from "../js/cabinet/hardware_prices.js";
import { xlsxBytes, orderSheets } from "../js/cabinet/order_workbook.js";
import { labelPayload, partLabelsHTML } from "../js/cabinet/part_labels.js";
import { assemblyModel, assemblyHTML } from "../js/cabinet/assembly_sheet.js";
import { makeSpec, defaultPreset, layoutCab, normalizeSpec, drillPlan, checkCab, cutList } from "../js/cabinet.js";
import { hardwareList } from "../js/cabinet/pricing.js";
import { nest, quote, supplierPlan, purchaseOrders, cutCSV } from "../js/nest.js";
import { TXT } from "../js/ui_cabinet_ctx.js";

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const unit = (secs, w = 200, extra = {}) => {
  const it = { id: 7, type: "cabsys", x: 0, y: 0, w, d: 60, h: 220, rot: 0, cab: makeSpec(defaultPreset("wardrobe"), w, 220, 60) };
  if (secs) it.cab.cols = [{ w: w - 4, secs, door: { t: "none" } }];
  Object.assign(it.cab, extra);
  normalizeSpec(it.cab, w, 220, 60);
  return it;
};

test("shelf deflection equals 5wL^4/384EI, with creep, and suggests working fixes", () => {
  const o = { span: 90, depth: 56, t: 1.8, material: "chipboard", load: 50, selfWeight: false };
  const q = 50 * 9.81 * 0.56 / 1000, I = 560 * 18 ** 3 / 12, E = BOARD_MATERIALS.chipboard.E;
  const r = shelfDeflection(o);
  near(r.instant, 5 * q * 900 ** 4 / (384 * E * I));
  near(r.final, r.instant * (1 + 0.8 * BOARD_MATERIALS.chipboard.kdef));
  near(r.limit, 4.5);
  assert.equal(r.ok, false);
  const fixes = sagFixes(o);
  assert.deepEqual(fixes.map(f => f.kind), ["thicker", "support", "stiffener"]);
  assert.ok(fixes.every(f => f.ok));
  assert.ok(shelfDeflection({ ...o, support: "fixed" }).instant < r.instant / 4);
});

test("checkCab warns with the computed sag, following the cabinet's load class", () => {
  const sagging = it => checkCab(it).filter(c => /sag/i.test(c.msg) || c.msg.includes("שקיעת"));
  const narrow = unit([{ t: "shelves", n: 3, h: 210 }], 60);
  assert.equal(sagging(narrow).length, 0);
  const wide = unit([{ t: "shelves", n: 3, h: 210 }], 130);
  assert.ok(sagging(wide).length);
  assert.match(sagging(wide)[0].msg, /\d+\.\d/);
});

test("every guillotine nesting becomes a physically valid cut sequence", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let blocked = 0;
  for (let run = 0; run < 25; run++) {
    const panels = Array.from({ length: 4 + Math.floor(rnd() * 20) }, (_, i) => ({ id: "p" + i, sheetId: "mel_white_18",
      gl: 5 + Math.floor(rnd() * 900) / 10, gw: 5 + Math.floor(rnd() * 600) / 10, band: 0 }));
    for (const algorithm of ["guillotine", "router-rectangular"]) {
      const result = nest(panels, { algorithm, useStock: false, trim: run % 2 });
      for (const g of result.groups) for (const sh of g.sheets) {
        const seq = sheetCuts(sh, result.opt);
        if (!seq.ok) { assert.equal(algorithm, "router-rectangular"); blocked++; continue; }
        assert.deepEqual(replayCuts(seq, { w: sh.sheet.w, l: sh.sheet.l }, result.opt.kerf), []);
      }
    }
  }
  assert.ok(blocked > 0, "non-guillotine layouts are reported");
});

test("a pinwheel layout is reported as not guillotine-cuttable", () => {
  const b = (x, y, w, h) => ({ p: { id: x + ":" + y }, x, y, w, h });
  const sheet = { sheet: { w: 30, l: 30 }, place: [b(0, 0, 20, 10), b(20, 0, 10, 20), b(10, 20, 20, 10), b(0, 10, 10, 20)] };
  assert.equal(sheetCuts(sheet, { kerf: 0, trim: 0 }).ok, false);
});

test("QR encoder matches the published Reed-Solomon and format vectors", () => {
  assert.deepEqual(reedSolomon([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10),
    [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  assert.equal(formatBits(0).toString(2), "101010000010010");
  assert.equal(qrMatrix("A").length, 21);
  assert.throws(() => qrMatrix("x".repeat(700)));
});

test("drawer runner families size the boxes and feed the cut list and drilling", () => {
  const under = drawerBox({ family: "under", width: 564, height: 200, depth: 560 });
  assert.equal(under.nominal, 500);
  assert.equal(under.inner, 522);
  assert.equal(under.length, 490);
  const side = drawerBox({ family: "side", width: 564, height: 200, depth: 560 });
  near(side.outer, 564 - 25.4);
  const secs = [{ t: "drawers", n: 2, h: 60 }, { t: "shelves", n: 2, h: 150 }];
  const plain = unit(structuredClone(secs), 70), fitted = unit(structuredClone(secs), 70, { drawerBox: { family: "side", params: {} } });
  const boxWidths = it => layoutCab(it).parts.filter(p => p.role === "drawerBox").length;
  assert.equal(boxWidths(plain), 6);
  assert.equal(boxWidths(fitted), 8);
  assert.ok(cutList(fitted).some(r => r.role === "drawerBottom"));
  // 16 mm box sides must reach the cut plan beside an 18 mm carcass
  assert.deepEqual(quote([fitted], { useStock: false }).productionIssues.filter(i => i.code === "stock-thickness-mismatch"), []);
  const holes = drillPlan(fitted).flatMap(p => p.holes).filter(h => h.kind === "runner");
  assert.deepEqual([...new Set(holes.map(h => h.y))].sort((a, b) => a - b), [37, 261, 485].filter(x => x <= layoutCab(fitted).cols[0].secs[0].drawers[0].runner.nominal - 20));
});

test("hanging load and delivery figures", () => {
  const hung = hangingLoad({ boards: 30, shelfArea: 0.5, load: 50, height: 70, depth: 35, wall: "drywall" });
  near(hung.total, 55);
  assert.ok(hung.count >= Math.ceil(55 * 2 / 10));
  assert.ok(hangingLoad({ boards: 30, wall: "concrete", height: 70, depth: 35 }).count === 2);
  const wardrobe = { w: 200, h: 240, d: 60, plinth: 8, columns: [66, 66, 66], sections: [100, 132] };
  const tight = checkDelivery(wardrobe, { ceiling: 245, doorW: 80, doorH: 200 });
  near(tight.diagonal, Math.hypot(240, 60));
  assert.ok(tight.issues.some(i => i.code === "tilt"));
  assert.ok(tight.options.some(o => o.kind === "columns" || o.kind === "tiers"));
  for (const o of tight.options) for (const box of o.boxes) assert.ok(Math.hypot(box.h, Math.min(box.w, box.d)) <= 243);
  assert.equal(checkDelivery({ w: 60, h: 90, d: 60 }, { ceiling: 250, doorW: 80, doorH: 200 }).ok, true);
});

test("price CSV import and its effect on hardware", () => {
  const { prices, errors } = parsePriceCSV('article,price,currency,date\nhinge.soft,"9,50",ILS,01/03/2026\nleg,abc,ILS,\n');
  assert.deepEqual(prices["hinge.soft"], { price: 9.5, currency: "ILS", date: "2026-03-01" });
  assert.deepEqual(errors, [{ line: 3, code: "price" }]);
  assert.ok(hardwareList(unit()).every(r => r.key));
});

test("Hebrew cabinet searches and preset labels use the same term as the tasks", () => {
  assert.equal(TXT.presets[0], "תבניות");
  assert.equal(TXT.opPreset[0], "תבנית");
  assert.equal(TXT.presetName[0], "שם התבנית");
  assert.equal(TXT.myPresets[0], "התבניות שלי");
  assert.equal(TXT.g_mine[0], TXT.myPresets[0]);
  assert.match(TXT.keysSearch[0], /תבנית/);
  assert.match(TXT.searchPh[0], /תבנית/);
});

test("wardrobe charges round half an agora up and reconcile across exports", () => {
  const vat = quote([unit(undefined, 186.8)], { useStock: false });
  const margin = quote([unit(undefined, 204)], { useStock: false });
  assert.deepEqual([vat.subtotal, vat.vat, vat.total], [5081.75, 914.72, 5996.47]);
  assert.deepEqual([margin.net, margin.margin, margin.total], [4678.90, 701.84, 6349.27]);
  for (const q of [vat, margin]) {
    const csv = parseCSVRows(cutCSV(q, true));
    const amounts = csv.slice(csv.findIndex(r => r[0] === "QUOTE") + 1).map(r => Number(r.at(-1)));
    const sheet = orderSheets(q).find(s => s.name === "Quote");
    assert.deepEqual(sheet.rows.slice(1).map(r => r.at(-1)), amounts);
    assert.deepEqual(amounts.slice(-3), [q.margin,q.vat,q.total]);
    assert.equal(amounts.slice(0,-1).reduce((sum,n) => sum + Math.round(n*100),0), Math.round(q.total*100));
  }
});

test("wardrobe orders and the Suppliers sheet reconcile with the quote", () => {
  const q = quote([unit(undefined, 240)], { useStock: false });
  near(q.hardwareCost, 896.31);
  const expected = q.material + q.band + q.hardwareCost;
  const orders = purchaseOrders(q, true);
  const plan = supplierPlan(q);
  const rows = orderSheets(q).at(-1).rows.slice(1);
  near(plan.reduce((sum, s) => sum + s.cost, 0), expected);
  near(orders.reduce((sum, o) => sum + o.total, 0), expected);
  near(rows.reduce((sum, row) => sum + row[4], 0), expected);
  for (const order of orders) {
    const csv = parseCSVRows(order.csv);
    const lines = csv.slice(2, -1);
    near(+csv.at(-1)[4], order.total);
    assert.ok(lines.every(row => !/\.\d{3}/.test(row[4])), "money uses agorot");
    near(lines.reduce((sum, row) => sum + Number(row[4]), 0), order.total);
    assert.deepEqual(rows.filter(row => row[0] === order.name).map(row => [row[1], row[2], row[4]]),
      lines.map(row => [row[0], parseFloat(row[1]), Number(row[4])]));
  }
  const hardware = orders.find(o => o.sup === "hardware");
  assert.equal(hardware.name, "Hardware - no supplier chosen");
  assert.deepEqual(parseCSVRows(hardware.csv).slice(2, -1).map(r => [r[2], r[0], +r[1], +r[3], +r[4]]),
    q.hardware.map(r => [r.key, r.en, r.qty, r.unit, r.total]));
  const rail = q.hardware.find(r=>r.key.startsWith("rail."));
  assert.deepEqual([rail.qty,rail.unit,rail.total],[3.104,28,86.91]);
  const quoteRows = parseCSVRows(cutCSV(q,true));
  const billed = quoteRows.slice(quoteRows.findIndex(row=>row[0]==="QUOTE")+1);
  near(billed.slice(0,-1).reduce((sum,row)=>sum+Number(row[12]),0),Number(billed.at(-1)[12]));
  near(q.bandBilledM,q.bandLines.reduce((sum,line)=>sum+line.meters,0));
  assert.equal(q.labor.find(line=>line.key==="bandPerM").qty,q.bandBilledM);
  assert.ok(quoteRows.some(row=>row[1]===rail.en && +row[2]===rail.qty && +row[12]===rail.total));
  for (const band of q.bandLines) {
    assert.equal(band.meters,band.exactMeters);
    assert.ok(quoteRows.some(row=>row[1]===band.band.en && parseFloat(row[2])===band.meters && +row[12]===band.cost));
    assert.ok(rows.some(row=>row[1]===band.band.en && row[2]===band.meters && row[4]===band.cost));
  }
  const he = purchaseOrders(q, false).find(o => o.sup === "hardware");
  assert.equal(he.name, "פרזול - לא נבחר ספק");
  assert.ok(he.csv.includes("ציר סמוי בלימה"));
});

test("imported suppliers override item suppliers and shared articles stay separate", t => {
  t.after(clearPrices);
  importPrices(parsePriceCSV("article,price,currency,date,supplier\nhinge.soft,9.5,ILS,,Parts Ltd").prices);
  const a = { ...unit(), id: 113, supplier: "Shop A" };
  const b = { ...unit(), id: 114, supplier: "Shop B" };
  const q = quote([a, b], { useStock: false });
  const orders = purchaseOrders(q, true);
  assert.equal(orders.some(o => o.sup === "hardware"), false);
  const hinges = q.hardware.filter(r => r.key === "hinge.soft");
  assert.equal(hinges.length, 1);
  assert.equal(hinges[0].sup, "Parts Ltd");
  assert.equal(hinges[0].unit, 9.5);
  for (const item of [a, b]) {
    const order = orders.find(o => o.name === item.supplier);
    assert.ok(order.csv.includes("handle.bar"));
    assert.ok(!order.csv.includes("hinge.soft"));
  }
});

test("two cabinets keep their names and part codes through cuts, labels and CSV", () => {
  const a = { ...unit(undefined, 240), id: 113 };
  const b = { ...unit(), id: 114, name: "Guest room" };
  const q = quote([a, b], { useStock: false });
  const cuts = orderSheets(q)[0].rows.slice(1);
  const labels = partLabelsHTML(q.nest.panels);
  const csv = parseCSVRows(cutCSV(q, true));
  for (const name of ["Wardrobe 2400 · F113", "Guest room · F114"]) {
    assert.ok(cuts.some(row => row[1].includes(name)));
    assert.ok(labels.includes(name));
    assert.ok(csv.some(row => row[4]?.includes(name)));
  }
});

test("order workbook is a valid xlsx with number cells; labels and assembly render", () => {
  const items = [unit()], q = quote(items, { useStock: false });
  const file = join(mkdtempSync(join(tmpdir(), "order-")), "order.xlsx");
  writeFileSync(file, xlsxBytes(orderSheets(q)));
  let openpyxl = true;
  try { execFileSync("python3", ["-c", "import openpyxl"], { stdio: "ignore" }); } catch { openpyxl = false; }
  if (openpyxl) {
    const out = execFileSync("python3", ["-I", "-c",
      "import sys,openpyxl\nw=openpyxl.load_workbook(sys.argv[1])\nprint(len(w.sheetnames), type(w.worksheets[0]['F2'].value).__name__ in ('int','float'))", file]).toString().trim();
    assert.equal(out, "5 True");
  }
  const panel = q.nest.panels[0];
  assert.match(labelPayload(panel), /^MF1\|cab=7\|part=.+\|no=\d+\|size=.+\|band=/);
  assert.equal(partLabelsHTML(q.nest.panels).split('class="label"').length - 1, q.nest.panels.length);
  const numbers = new Map(q.nest.panels.map(p => [p.partId, p.no]));
  const model = assemblyModel(items[0], items, numbers, 2);
  assert.ok(model.steps.some(s => s.key === "stepCarcass") && model.steps.some(s => s.key === "stepDoors"));
  assert.ok(model.parts.filter(p => p.no !== "–").length > model.parts.length / 2);
  assert.match(assemblyHTML([model], () => "W"), /<svg/);
  assert.equal(cutSequence(q.nest).ok, true);
});

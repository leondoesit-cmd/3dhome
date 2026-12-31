/* What leaves for the workshop from a finished kitchen: drilling a board can
   really take, and openings drawn where the slab has to be cut. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { S32, cabRun, cutList, drillPlan, layoutCab, makeSpec, normalizeSpec } from "../js/cabinet.js";
import { hangingInputs } from "../js/cabinet/shop_checks.js";
import { cutCSV, nestDXF, purchaseOrders, quote } from "../js/nest.js";
import { cabinetManufacturingReport } from "../js/cabinet_manufacturing.js";
import { S } from "../js/state.js";
import { matchTools } from "../js/pro_catalog.js";
import { loadProjectBoards } from "../js/cabinet/custom_boards.js";
import { orderSheets } from "../js/cabinet/order_workbook.js";
import { drawerBoxForSlide } from "../js/cabinet/drawer_box.js";
import { hobCutout } from "../js/cabinet/appliances.js";
import { onSheet } from "../js/cabinet/shapes.js";
import { runSliceParts } from "../js/cabinet/run_parts.js";

let next = 0;
function unit(preset, w, h, d, extra = {}, x = 0) {
  const it = { id: "s" + ++next, type: "cabsys", x, z: 0, rot: 0, w, h, d, cab: makeSpec(preset, w, h, d) };
  Object.assign(it.cab, extra);
  normalizeSpec(it.cab, w, h, d);
  return it;
}

test("shelves or runners on both sides of a divider share one through hole", () => {
  for (const [preset, kind] of [["k_upper", "pin"], ["k_base_drawers", "runner"]]) {
    const it = unit(preset, 120, preset === "k_upper" ? 72 : 82, 56);
    const report = cabinetManufacturingReport([it]);
    assert.deepEqual(report.issues.filter((i) => i.code === "hole-intersection"), [], preset);
    const divider = report.items[0].panels.find((p) => p.role === "divider");
    const shared = divider.holes.filter((h) => h.kind === kind);
    const through = shared.filter((h) => h.through);
    assert.ok(through.length >= 2 && through.every((h) => h.depth === 0), preset + " " + through.length);
    assert.ok(shared.every((h) => h.through || h.depth === 13));
    assert.equal(new Set(shared.map((h) => h.x + ":" + h.y)).size, shared.length, "no spot twice");
    // the outer sides are drilled from one face only, and stay blind
    for (const side of report.items[0].panels.filter((p) => p.role === "side"))
      assert.ok(side.holes.filter((h) => h.kind === kind).every((h) => !h.through && h.depth === 13));
  }
  // a 30 mm divider has room for both holes
  const thick = unit("k_upper", 120, 72, 35, { panel: 3, shelf: 3 });
  const divider = drillPlan(thick).find((p) => p.role === "divider");
  assert.ok(divider.holes.every((h) => !h.through && h.depth === 13));
  assert.ok(divider.holes.some((h) => h.face === "A") && divider.holes.some((h) => h.face === "B"));
});

test("hinges are drawn and drilled at one height, clear of runner screws", () => {
  let even = true;
  for (const w of [60, 90, 180]) for (let h = 130; h <= 240; h += 10) for (const slope of [null, { side: "left", low: 120, run: 80 }]) {
    const it = unit("wardrobe", w, h, 58, { slope }), layout = layoutCab(it), plan = drillPlan(it, layout), name = w + "x" + h + (slope ? " slope" : "");
    const report = cabinetManufacturingReport([it]);
    assert.deepEqual(report.issues.filter((i) => i.code === "hole-intersection"), [], name);
    const drawn = layout.parts.filter((p) => p.role === "hinge").map((p) => p.y * 10);
    const plates = plan.filter((p) => p.role === "side" || p.role === "divider").flatMap((p) => p.holes.map((x) => x.x + layout.parts[p.partIndex].y0 * 10));
    for (const door of plan.filter((p) => p.unit)) {
      const at = door.holes.filter((x) => x.kind === "cup").map((x) => x.x).sort((a, b) => a - b);
      if (at.some((x, i) => i > 1 && Math.abs(x - 2 * at[i - 1] + at[i - 2]) > 1)) even = false; // the layout spreads them evenly
    }
    for (const door of plan.filter((p) => p.unit)) for (const cup of door.holes.filter((x) => x.kind === "cup")) {
      const y = door.front.y0 * 10 + cup.x;
      assert.ok(cup.x >= 50 && cup.x <= door.l - 50, name);
      assert.ok(drawn.some((at) => Math.abs(at - y) < 0.2), name + " drawn where it is drilled");
      for (const by of [-S32.plateSpread / 2, S32.plateSpread / 2]) assert.ok(plates.some((at) => Math.abs(at - y - by) < 0.3), name + " plate beside its cup");
    }
  }
  assert.equal(even, false, "some of these cabinets needed a move");
});

/* The closed loops of one DXF layer, as bounds. */
function loops(dxf, layer) {
  const lines = dxf.split("\n"), segs = [];
  for (let i = 0; i < lines.length; i++) if (lines[i] === "LINE" && lines[i + 2] === layer)
    segs.push({ x1: +lines[i + 4], y1: +lines[i + 6], x2: +lines[i + 10], y2: +lines[i + 12] });
  const out = [];
  for (let i = 0; i + 3 < segs.length; i += 4) {
    const s = segs.slice(i, i + 4), xs = s.flatMap((l) => [l.x1, l.x2]), ys = s.flatMap((l) => [l.y1, l.y2]);
    out.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  return out;
}

test("hob and sink openings are drawn inside the worktop blank of the nesting DXF", () => {
  const it = unit("k_base_drawers", 90, 82, 58), L = layoutCab(it);
  const hob = hobCutout("hob60", L);
  it.cab.worktopCutouts = [hob];
  const q = quote([it], { useStock: false });
  const holes = loops(nestDXF(q), "CUTOUT");
  assert.equal(holes.length, 1);
  const top = q.nest.groups.flatMap((g) => g.sheets).flatMap((s) => s.place).find((pl) => pl.p.role === "worktop");
  const sizes = [holes[0].x1 - holes[0].x0, holes[0].y1 - holes[0].y0].sort((a, b) => a - b);
  assert.ok(Math.abs(sizes[1] - (hob.x1 - hob.x0) * 10) < 0.05 && Math.abs(sizes[0] - (hob.z1 - hob.z0) * 10) < 0.05, "560 × 490 " + sizes);
  // measured from the slab's own end: 15 mm overhang plus the run position
  const a = onSheet(top, { along: 15 + hob.x0 * 10, across: (hob.z0 + 29 + 1.5) * 10 });
  const b = onSheet(top, { along: 15 + hob.x1 * 10, across: (hob.z1 + 29 + 1.5) * 10 });
  const ox = holes[0].x0 - Math.min(a.x, b.x);
  assert.ok(ox >= -1e-6 && Math.abs(ox % 1) < 1e-6, "the sheet's own offset " + ox);
  assert.ok(Math.abs(holes[0].y0 - Math.min(a.y, b.y)) < 0.05 && Math.abs(holes[0].y1 - Math.max(a.y, b.y)) < 0.05);
  // and the order says the slab has an opening
  assert.ok(cutCSV(q, true).includes("1 opening to cut out"));
  assert.equal(cutList(it).find((r) => r.role === "worktop").holes, 1);
});

test("a job with no shaped board keeps its cut CSV columns", () => {
  const csv = cutCSV(quote([unit("k_base_door", 60, 82, 58)], { useStock: false }), true).split("\r\n");
  const head = csv.find((l) => l.startsWith('"Part #"'));
  assert.equal(head.split('","').length, 15);
});

test("each unit of a kitchen run can show its own stretch of the worktop", () => {
  const run = [unit("k_base_drawers", 60, 82, 58, {}, 0), unit("k_base_door", 90, 82, 58, {}, 75), unit("k_base_door", 60, 82, 58, {}, 150)];
  const sink = { kind: "sink", x0: 75, x1: 135, z0: -20, z1: 20 };
  for (const u of run) u.cab.worktopCutouts = [sink];
  const [start] = runSliceParts(run[0], run).filter((p) => p.role === "worktop");
  assert.ok(Math.abs(start.x0 + 31.5) < 1e-6 && Math.abs(start.x1 - 30) < 1e-6, "the first keeps the left overhang only " + start.x0 + " " + start.x1);
  assert.deepEqual(runSliceParts(unit("k_base_door", 60, 82, 58), []), [], "a unit on its own is drawn as it is");
  const tops = run.map((u) => runSliceParts(u, run).filter((p) => p.role === "worktop"));
  // unit 2: exactly its own 90 cm, with the sink opening in the middle of it
  const [mid] = tops[1];
  assert.ok(Math.abs(mid.x0 + 45) < 1e-6 && Math.abs(mid.x1 - 45) < 1e-6, mid.x0 + " " + mid.x1);
  assert.equal(mid.cutouts.length, 1);
  assert.ok(Math.abs(mid.cutouts[0].x0 + 30) < 1e-6 && Math.abs(mid.cutouts[0].x1 - 30) < 1e-6);
  // the last one keeps the 15 mm overhang of the run's end
  const [end] = tops[2];
  assert.ok(Math.abs(end.x0 + 30) < 1e-6 && Math.abs(end.x1 - 31.5) < 1e-6, end.x0 + " " + end.x1);
  assert.equal(end.cutouts.length, 0);
  assert.equal(end.y1, 82);
});

test("a hung unit carries only its own stretch of the run's worktop", () => {
  const solo = unit("k_base_door", 60, 82, 50, { elev: 30, plinth: 0, top: 4 });
  const run = [0, 60, 120].map((x) => unit("k_base_door", 60, 82, 50, { elev: 30, plinth: 0, top: 4 }, x + 500));
  const weigh = (it, items) => hangingInputs(it, layoutCab(it, cabRun(it, items)), []).boards;
  const alone = weigh(solo, [solo]), each = run.map((u) => weigh(u, run));
  assert.ok(Math.abs(each[1] - alone) < 0.5, "middle " + each[1] + " alone " + alone);
  assert.ok(Math.abs(each[0] - each[1]) < 1.5, "the first unit no longer weighs the whole slab " + each);
});

test("one cabinet's cut plan lists the boards its own parts list does", () => {
  const run = [unit("k_base_drawers", 60, 82, 58, {}, 900), unit("k_base_door", 90, 82, 58, {}, 975), unit("k_base_door", 60, 82, 58, {}, 1050)];
  S.items = run;
  try {
    let slabs = [];
    for (const u of run) {
      const q = quote([u], { useStock: false });
      assert.equal(q.panelCount, cutList(u).reduce((n, r) => n + r.qty, 0), u.id);
      slabs = slabs.concat(q.nest.panels.filter((p) => p.role === "worktop").map((p) => p.l));
      assert.deepEqual(cabinetManufacturingReport([u]).items[0].recipeDraft, cabinetManufacturingReport(run).items.find((e) => e.id === u.id).recipeDraft && { ...cabinetManufacturingReport(run).items.find((e) => e.id === u.id).recipeDraft, itemIndex: 1 });
    }
    assert.deepEqual(slabs, [213], "one slab for the run, once");
  } finally { S.items = []; }
});

test("command search finds the workshop tabs and the quote by their own names", () => {
  for (const q of ["workshop tools", "שקיעה", "ארגזי מגירות", "hardware prices", "מחירי פרזול"])
    assert.equal(matchTools(q, ["cab"])[0]?.label, "Workshop tools", q);
  for (const q of ["quote", "תמחור"]) assert.equal(matchTools(q, ["cab"])[0]?.label, "Cut plan & production", q);
});

test("an order lists the user's own board, with or without a supplier's name", () => {
  loadProjectBoards([{ id: "cb_noname01", name: "Oak X", price: 777, t: 1.8 }, { id: "cb_named002", name: "Ash Y", supplier: "Yossi Wood", price: 500, t: 1.8 }]);
  for (const [id, shown] of [["cb_noname01", "No supplier named"], ["cb_named002", "Yossi Wood"]]) {
    const u = unit("k_base_door", 60, 82, 58, { finFront: id, stock: { front: id } });
    const q = quote([u], { useStock: false });
    const board = q.sheets.find((s) => s.sheet.id === id);
    const po = purchaseOrders(q, true).find((o) => o.name === shown);
    assert.ok(po && po.csv.includes(board.sheet.en), shown + " purchase order");
    const rows = orderSheets(q).at(-1).rows;
    assert.ok(rows.some((r) => r[1] === board.sheet.en), shown + " workbook supplier rows");
  }
});

test("picking another runner type resizes the drawer boxes for it", () => {
  const under = { family: "under", params: { rearClearance: 20 } };
  assert.deepEqual(drawerBoxForSlide(under, "ball"), { family: "side", params: {} });
  assert.deepEqual(drawerBoxForSlide({ family: "side", params: {} }, "tandem"), { family: "under", params: {} });
  assert.equal(drawerBoxForSlide(under, "tandem"), under, "the same family keeps its own clearances");
  assert.equal(drawerBoxForSlide(under, "softFull"), under, "a runner that could be either leaves it");
  assert.equal(drawerBoxForSlide(undefined, "ball"), undefined);
});

/* The twelve findings of the review of the cabinet design tools, each as the
   behaviour that was wrong. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cabQuote, checkCab, cutList, drillPlan, layoutCab, makeSpec, normalizeSpec, cabRun } from "../js/cabinet.js";
import { autoFitNiche, hobCutout } from "../js/cabinet/appliances.js";
import { clientPageOf, keepClientPage, shareableClientPage, withoutClientPage } from "../js/cabinet/client_page_owner.js";
import { clientPageHTML, cleanClientPage, priceComplete } from "../js/cabinet/client_page.js";
import { forgetBoard, saveBoard } from "../js/cabinet/custom_boards.js";
import { copyFirst, resolvePicks } from "../js/cabinet/multi_edit.js";
import { splitGrainSets } from "../js/cabinet/grain_match.js";
import { onSheet } from "../js/cabinet/shapes.js";
import { cutoutsTouch, editCutouts, slabEdges } from "../js/cabinet/worktop_cut.js";
import { cabinetProductionParts } from "../js/cabinet_production_parts.js";
import { syncCabinetDefinition } from "../js/parametric_cabinet.js";
import { quote, nestDXF } from "../js/nest.js";

const near = (a, b, tol = 0.06, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why} ${a} ≠ ${b}`);
let next = 0;
function unit(preset, w, h, d, extra = {}, x = 0) {
  const it = { id: "r" + ++next, type: "cabsys", x, z: 0, rot: 0, w, h, d, cab: makeSpec(preset, w, h, d) };
  Object.assign(it.cab, extra);
  normalizeSpec(it.cab, w, h, d);
  return it;
}
const kitchen = (n, w) => Array.from({ length: n }, (_, i) => unit("k_base_door", w, 90, 60, { top: 4 }, i * w));
const layouts = (items) => items.map((it) => layoutCab(it, cabRun(it, items)));
const overlap = (a, b) => ["x", "y", "z"].every((k) => Math.min(a[k + "1"], b[k + "1"]) - Math.max(a[k + "0"], b[k + "0"]) > 0.05);
const box = (p) => (p.k === "cyl" ? { x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.hgt / 2, y1: p.y + p.hgt / 2, z0: p.z - p.r, z1: p.z + p.r } : p);

test("1: a client page stays with its cabinet; only an explicit copy shares the name and layout", () => {
  const a = unit("w_classic", 120, 220, 60), b = unit("w_classic", 120, 220, 60);
  a.cab.clientPage = { ...cleanClientPage({ title: "Hall", client: "Dana", note: "pays late", price: true, sizes: false, scope: "unit" }), owner: a.id };
  assert.equal(clientPageOf(a).client, "Dana");
  assert.equal(clientPageOf(b), null);
  // every way a spec is copied: pasted, propagated, preset, definition
  assert.equal(clientPageOf({ ...JSON.parse(JSON.stringify(a)), id: "pasted" }), null);
  assert.equal(withoutClientPage(a.cab).clientPage, undefined);
  b.cab.clientPage = { client: "Noa", note: "other", owner: b.id };
  assert.equal(keepClientPage(b, a.cab).clientPage.client, "Noa");
  const state = { items: [a, b] };
  delete b.cab.clientPage;
  syncCabinetDefinition(state, a, {});
  b.definitionId = a.definitionId;
  const def = syncCabinetDefinition(state, a, { propagate: true });
  assert.ok(!JSON.stringify([b.cab, def]).includes("pays late"));
  assert.equal(clientPageOf(a).note, "pays late", "the cabinet's own page survives");
  const taken = cleanClientPage(shareableClientPage(clientPageOf(a)));
  assert.deepEqual([taken.title, taken.client, taken.scope, taken.sizes, taken.note, taken.price], ["Hall", "Dana", "unit", false, "", false]);
});

test("2: nothing of the base runs through a floor-standing machine, and it is not paid for", () => {
  for (const plinthType of ["recessed", "flush", "legs"]) for (const cols of [1, 2]) {
    const it = unit("k_base_door", cols === 1 ? 64 : 130, 90, 60, { plinthType, plinth: 14 });
    it.cab.cols = Array.from({ length: cols }, () => ({ w: 60.4, secs: [{ t: "shelves", h: 60 }] }));
    normalizeSpec(it.cab, it.w, it.h, it.d);
    const before = cutList(it).reduce((s, r) => s + r.area, 0);
    assert.ok(autoFitNiche(layoutCab(it), 0, 0, "dish60").ok);
    normalizeSpec(it.cab, it.w, it.h, it.d);
    const L = layoutCab(it), machine = L.parts.find((p) => p.role === "appliance");
    const inside = L.parts.filter((p) => ["plinth", "leg", "bottom", "side", "divider"].includes(p.role) && overlap(box(p), machine));
    assert.deepEqual(inside.map((p) => p.role), [], plinthType + " " + cols);
    // the uprights beside the bay still stand on something
    for (const p of L.parts.filter((q) => ["side", "divider"].includes(q.role)))
      assert.ok(L.parts.some((q) => ["plinth", "leg", "bottom"].includes(q.role) && box(q).x0 < p.x1 + 0.1 && box(q).x1 > p.x0 - 0.1), "carried");
    assert.ok(cutList(it).reduce((s, r) => s + r.area, 0) < before);
  }
});

test("2: a base with no machine in it is what it was", () => {
  const it = unit("k_base_door", 80, 90, 60, { plinthType: "recessed", plinth: 14 }), L = layoutCab(it);
  assert.deepEqual(L.parts.filter((p) => p.role === "plinth").map((p) => [p.x0, p.x1, p.z1]), [[-40, 40, L.zc - 5], [-40, -40 + L.t, L.zc - 5 - L.t], [40 - L.t, 40, L.zc - 5 - L.t]]);
});

test("3: a hob opens the board under the worktop, down to the cut list; a plain unit keeps its top", () => {
  const it = unit("k_base_door", 60, 90, 60, { top: 4 }), plain = cutList(it), L0 = layoutCab(it);
  assert.equal(L0.parts.filter((p) => p.role === "top").length, 1);
  it.cab.worktopCutouts = [hobCutout("hob60", L0)];
  const L = layoutCab(it), body = L.parts.find((p) => p.role === "applBody"), rails = L.parts.filter((p) => p.role === "top");
  near(body.y1 - body.y0, 5.5);
  assert.equal(rails.length, 2);
  assert.deepEqual(L.parts.filter((p) => ["top", "side", "divider"].includes(p.role) && overlap(p, body)), []);
  const area = (rows) => rows.filter((r) => r.role === "top").reduce((s, r) => s + r.area, 0);
  assert.ok(area(cutList(it)) < area(plain) / 2);
  // the slab itself keeps its opening
  assert.equal(L.parts.find((p) => p.role === "worktop").cutouts.length, 1);
});

test("3: a hob over the cabinet's sides is an error, not a hint", () => {
  const it = unit("k_base_door", 60, 90, 60, { top: 4 });
  it.cab.worktopCutouts = [hobCutout("hob80", layoutCab(it))];
  assert.ok(checkCab(it).some((c) => c.level === "err"));
});

test("4: a contour turned on the sheet is rotated, never mirrored", () => {
  const shape = [{ along: 0, across: 0 }, { along: 800, across: 0 }, { along: 500, across: 300 }, { along: 0, across: 300 }];
  const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
  const flat = shape.map((q) => onSheet({ x: 10, y: 20, w: 30, h: 80, rot: 0 }, q)), turned = shape.map((q) => onSheet({ x: 10, y: 20, w: 80, h: 30, rot: 1 }, q));
  near(area(flat), area(turned), 1e-6);
  assert.ok(turned.every((p) => p.x >= 100 && p.x <= 900 && p.y >= 200 && p.y <= 500));
  // and the file itself: every contour has the hand its board has
  const it = unit("w_classic", 200, 240, 60, { slope: { side: "left", low: 120, run: 110 } });
  const q = quote([it], { useStock: false, grainLock: false }), shaped = q.nest.groups.flatMap((g) => g.sheets.flatMap((s) => s.place)).filter((p) => p.p.production.outlineMm);
  assert.ok(shaped.length);
  const dxf = nestDXF(q).split(/\r?\n/), segs = [];
  for (let i = 0; i < dxf.length; i++) if (dxf[i] === "CONTOUR") segs.push([+dxf[i + 2], +dxf[i + 4], +dxf[i + 8], +dxf[i + 10]]);
  let at = 0;
  for (const pl of shaped) {
    const pts = pl.p.production.outlineMm, mine = segs.slice(at, at += pts.length);
    const got = mine.reduce((s, [a, b, c, d]) => s + a * d - c * b, 0) / 2, want = area(pts.map((p) => ({ x: p.across, y: p.along })));
    near(got, want, 1, pl.p.role + " rot " + pl.rot);
  }
});

test("4: a grain-matched set turned on the sheet keeps its order and stays in its blank", () => {
  const m = (id, x) => ({ p: { id, gl: 70, gw: 40 }, x, y: 0 });
  const sheets = [{ place: [{ p: { id: "set", members: [m("a", 0), m("b", 40.4)] }, x: 5, y: 7, w: 70, h: 80.4, rot: 1 }] }];
  splitGrainSets(sheets, []);
  const [a, b] = sheets[0].place;
  near(a.y, 47.4); near(b.y, 7);
  assert.deepEqual([a.x, b.x, a.w, a.h], [5, 5, 70, 40]);
});

test("5: a control that holds the hardware still writes to the live cabinet after a layout", () => {
  const it = unit("k_base_drawers", 60, 86, 60), hw = it.cab.hw, stockKeys = Object.keys(hw);
  const holes = () => drillPlan(it).flatMap((p) => p.holes.filter((h) => h.kind === "handle").map((h) => h.x + ":" + h.y)).join();
  hw.place = { cc: 9.6 };
  const before = holes();
  layoutCab(it); normalizeSpec(it.cab, it.w, it.h, it.d); layoutCab(it);
  assert.equal(it.cab.hw, hw);
  assert.deepEqual(Object.keys(hw).filter((k) => k !== "place"), stockKeys);
  hw.place = { cc: 16 };
  assert.notEqual(holes(), before);
});

test("6: a worktop joint moves clear of an opening and every record stays on its slab", () => {
  const items = kitchen(5, 70), mid = layouts(items)[2], hole = hobCutout("hob60", mid);
  const joints = () => layouts(items)[0].parts.filter((p) => p.role === "worktop");
  const before = joints();
  near(before[0].x1 - before[0].x0, before[1].x1 - before[1].x0);
  items.forEach((it) => { it.cab.worktopCutouts = [{ ...hole }]; });
  const after = joints(), first = after[0];
  assert.equal(after.length, 2);
  assert.equal(after.reduce((n, p) => n + p.cutouts.length, 0), 1);
  const cut = after.flatMap((p) => p.cutouts)[0];
  assert.ok(first.x1 <= cut.x0 - 4.99 || first.x1 >= cut.x1 + 4.99);
  near(after.reduce((s, p) => s + p.x1 - p.x0, 0), before.reduce((s, p) => s + p.x1 - p.x0, 0));
  const parts = cabinetProductionParts(items).parts.filter((p) => p.role === "worktop");
  for (const p of parts) for (const c of p.cutoutsMm) assert.ok(c.x0 >= 0 && c.x1 <= p.finished.length);
});

test("6: when no joint can be clear the arrangement is a blocking check", () => {
  const holes = [{ x0: 20, x1: 335 }];
  assert.ok(slabEdges(0, 360, holes, 300).clash);
  assert.ok(!slabEdges(0, 360, [], 300).clash);
  const items = kitchen(6, 60);
  items.forEach((it) => { it.cab.worktopCutouts = [{ kind: "sink", x0: 20, x1: 335, z0: -20, z1: 20 }]; });
  const report = cabinetProductionParts(items);
  assert.ok(report.issues.some((i) => i.code === "worktop-joint-in-cutout"));
  for (const p of report.parts) for (const c of p.cutoutsMm) assert.ok(c.x0 >= 0 && c.x1 <= p.finished.length);
});

test("7: a price that leaves boards out is not complete", () => {
  const { board } = saveBoard({ name: "Thin", l: 280, w: 207, t: 1.6, price: 300 }, { personal: false });
  const it = unit("w_classic", 120, 220, 60);
  assert.ok(priceComplete(quote([it], { useStock: false })));
  it.cab.stock.front = board.id;
  assert.ok(!priceComplete(quote([it], { useStock: false })));
  forgetBoard(board.id);
});

test("8: the worktop dialog changes the opening it shows and leaves the rest alone", () => {
  const hob = { kind: "hob", appl: "hob60", x0: 72, x1: 128, z0: -24.5, z1: 24.5 }, other = { ...hob, x0: 200, x1: 256 }, sink = { kind: "sink", x0: 10, x1: 60, z0: -20, z1: 25 };
  const old = [hob, other, sink], shown = { centre: 100, width: 56, depth: 49 };
  assert.deepEqual(editCutouts(old, { kind: "hob", ...shown }, shown), old, "a new edge profile alone");
  const moved = editCutouts(old, { kind: "hob", ...shown, centre: 110 }, shown);
  assert.deepEqual(moved[0], { ...hob, x0: 82, x1: 138 });
  assert.deepEqual(moved.slice(1), [other, sink]);
  assert.equal(editCutouts(old, { kind: "hob", ...shown, width: 60 }, shown)[0].appl, undefined, "typed over: no longer that class");
  assert.equal(editCutouts([hob], { kind: "sink", centre: 200, width: 50, depth: 45 }, null).length, 2);
  assert.deepEqual(editCutouts(old, { kind: "none", ...shown }, shown), []);
  assert.ok(cutoutsTouch([hob, sink, { ...sink, x0: 61, x1: 70 }], 3));
});

test("9: the client page names the user's worktop, not its supplier or code", () => {
  const { board } = saveBoard({ name: "Smoked oak", supplier: "Secret Mill", code: "SM-77", l: 280, w: 207, t: 4, price: 300, use: ["top"] }, { personal: false });
  const it = unit("k_base_door", 60, 90, 60, { top: 4 });
  it.cab.stock.top = board.id;
  const html = clientPageHTML({ list: [it], items: [it], settings: {}, date: "" });
  assert.ok(html.includes("Smoked oak"));
  assert.ok(!/Secret Mill|SM-77/.test(html));
  forgetBoard(board.id);
});

test("10: under a slope, pins and rail length are what is really there", () => {
  for (const side of ["left", "right", "back"]) {
    const it = unit("w_classic", 200, 240, 60), flat = layoutCab(it).hw;
    it.cab.slope = { side, low: 90, run: side === "back" ? 50 : 150 };
    const L = layoutCab(it), pins = drillPlan(it).flatMap((p) => p.holes.filter((h) => h.kind === "pin")).length;
    assert.equal(L.hw.pins, pins, side + " pins");
    const rails = L.parts.filter((p) => p.role === "rail" && p.r === 1.5);
    assert.equal(L.hw.rails, rails.length, side);
    near(L.hw.railLen, rails.reduce((s, p) => s + p.hgt + 1, 0) / 100, 0.02, side + " rail");
    assert.equal(L.hw.hinges, L.parts.filter((p) => p.role === "hinge").length, side + " hinges");
    assert.ok(L.hw.pins < flat.pins || L.hw.railLen < flat.railLen);
  }
  const plain = unit("w_classic", 200, 240, 60), L = layoutCab(plain);
  assert.equal(L.hw.pins, L.cols.flatMap((c) => c.secs).reduce((s, c) => s + (c.shelves || 0) * 4, 0));
});

test("11: the first compartment picked is the one that is copied", () => {
  const sp = { cols: [{ secs: [{ hid: "s", t: "shelves", n: 2, h: 60 }] }, { secs: [{ hid: "d", t: "drawers", n: 3, h: 60 }] }] };
  const list = resolvePicks(sp, ["d", "s"]);
  assert.deepEqual(list.map((p) => p.s.hid), ["d", "s"]);
  copyFirst(list);
  assert.deepEqual([sp.cols[0].secs[0].t, sp.cols[0].secs[0].n, sp.cols[1].secs[0].t], ["drawers", 3, "drawers"]);
});

test("12: a straight cornice is banded along its length and that is in the price", () => {
  const it = unit("w_classic", 140, 220, 60), base = cabQuote(it);
  it.cab.trim = { cornice: 8, out: 2, pelmet: 0, returns: "none" };
  const row = cutList(it).find((r) => r.role === "cornice"), q = cabQuote(it);
  near(row.band, layoutCab(it).parts.filter((p) => p.role === "cornice").reduce((s, p) => s + p.board.gl, 0) / 100, 0.01);
  assert.ok(q.bandM > base.bandM + 1.3);
  it.cab.trim.returns = "both";
  const strips = layoutCab(it).parts.filter((p) => p.role === "cornice");
  near(cutList(it).filter((r) => r.role === "cornice").reduce((s, r) => s + r.band, 0), strips.reduce((s, p) => s + p.board.gl, 0) / 100, 0.01);
});

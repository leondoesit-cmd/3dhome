/* Every design tool that changes a part must reach the cut list, the drilling,
   the nesting and the price. Each test measures those before and after. */
import "./helpers/israel_region.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cabPrice, checkCab, cutList, drillPlan, hardwareList, layoutCab, makeSpec, normalizeSpec, cabRun } from "../js/cabinet.js";
import { quote } from "../js/nest.js";
import { setHandleRule } from "../js/cabinet/handles.js";
import { APPLIANCES, autoFitNiche, hobCutout, nicheIssues, nicheOf } from "../js/cabinet/appliances.js";
import { customFinish, forgetBoard, loadProjectBoards, projectBoards, saveBoard } from "../js/cabinet/custom_boards.js";
import { trimSchedule } from "../js/cabinet/trim.js";
import { wallFitOf } from "../js/cabinet/plumb.js";

const near = (a, b, tol = 0.06, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why} ${a} ≠ ${b}`);
let next = 0;
function unit(preset, w, h, d, extra = {}, x = 0) {
  const it = { id: "u" + ++next, type: "cabsys", x, z: 0, rot: 0, w, h, d, cab: makeSpec(preset, w, h, d) };
  Object.assign(it.cab, extra);
  normalizeSpec(it.cab, w, h, d);
  return it;
}
const boards = (it, role) => layoutCab(it).parts.filter((p) => p.role === role);
const facts = (it) => {
  const q = quote([it], { useStock: false });
  return { price: cabPrice(it), total: q.total, sheets: q.nest.sheetCount, panels: q.nest.panels.length, area: cutList(it).reduce((s, r) => s + r.area, 0), drill: drillPlan(it), unplaced: (q.nest.unplaced || []).length, q };
};
const handleHoles = (it) => drillPlan(it).filter((p) => p.front).map((p) => ({ key: p.front.key, role: p.front.role, front: p.front, holes: p.holes.filter((h) => h.kind === "handle") })).filter((p) => p.holes.length);

test("a handle rule moves the drilled holes, and nothing else", () => {
  const plain = unit("k_base_drawers", 60, 82, 58), ruled = unit("k_base_drawers", 60, 82, 58);
  const a = facts(plain);
  setHandleRule(ruled.cab, "drawer", { from: "top", dist: 4 });
  ruled.cab.hw.place.cc = 16;
  const b = facts(ruled);
  const before = handleHoles(plain), after = handleHoles(ruled);
  assert.ok(after.length >= 2 && after.length === before.length);
  for (const f of after) {
    assert.equal(f.holes.length, 2);
    // drilled 40 mm below the top edge of every drawer front, 160 mm apart
    const top = (f.front.y1 - f.front.y0) * 10;
    for (const h of f.holes) near(top - h.x, 40, 0.11, "from the top");
    near(Math.abs(f.holes[0].y - f.holes[1].y), 160, 0.11, "spacing");
  }
  assert.notDeepEqual(after.map((f) => f.holes.map((h) => [h.x, h.y])), before.map((f) => f.holes.map((h) => [h.x, h.y])));
  assert.equal(b.price, a.price);
  assert.equal(b.sheets, a.sheets);
  near(b.area, a.area, 1e-9);
});

test("one front can have its own handle position, and it survives a resize", () => {
  const it = unit("k_base_drawers", 60, 82, 58), key = handleHoles(it)[0].key;
  setHandleRule(it.cab, key, { from: "bottom", dist: 5 });
  const check = () => { const f = handleHoles(it).find((p) => p.key === key); for (const h of f.holes) near(h.x, 50, 0.11); };
  check();
  it.w = 80; normalizeSpec(it.cab, 80, 82, 58);
  check();
});

test("an oven class sizes its opening and its air gap shortens the shelves beside it", () => {
  const it = unit("k_tall", 60, 210, 58), a = facts(it), L = layoutCab(it);
  const si = Math.min(1, it.cab.cols[0].secs.length - 1), r = autoFitNiche(L, 0, si, "oven60");
  assert.equal(r.ok, true, JSON.stringify(r));
  normalizeSpec(it.cab, 60, 210, 58);
  const L2 = layoutCab(it), col = L2.cols[0], cell = col.secs[si], n = nicheOf(L2, col, cell), oven = APPLIANCES.oven60;
  assert.ok(n.h >= oven.niche.h[0] - 0.05 && n.h <= oven.niche.h[1] + 0.05, "opening height " + n.h);
  assert.deepEqual(nicheIssues(oven, n).filter((i) => i.level === "err"), []);
  // the board under the oven stops 2 cm short of the back; the cut list says so
  const under = L2.parts.filter((p) => p.role === "fixedShelf").find((p) => Math.abs(p.y1 - cell.y0) < 0.05);
  near(under.z0 - L2.zb, oven.vent.rear);
  const cut = cutList(it).filter((row) => row.role === "fixedShelf").map((row) => Math.min(row.l, row.w));
  assert.ok(cut.some((w) => Math.abs(w - (under.z1 - under.z0)) < 0.06), "cut depth " + cut);
  const b = facts(it), grille = hardwareList(it).find((row) => row.key === "ventGrille");
  assert.equal(grille.qty, 1);
  assert.notEqual(b.price, a.price);
  assert.equal(b.unplaced, 0);
});

test("an appliance that cannot fit is an error in the checks, not a silent drawing", () => {
  const it = unit("k_tall", 45, 210, 58);
  it.cab.cols[0].secs[0].t = "appl"; it.cab.cols[0].secs[0].appl = "oven60";
  assert.ok(checkCab(it).some((c) => c.level === "err" && /56/.test(c.msg)));
  assert.ok(autoFitNiche(layoutCab(it), 0, 0, "oven60").needW > 59);
});

test("a floor-standing dishwasher takes the bottom board out of its bay", () => {
  const it = unit("k_base_door", 64, 88, 60), before = boards(it, "bottom").length;
  assert.ok(before >= 1);
  const fit = autoFitNiche(layoutCab(it), 0, 0, "dish60");
  if (!fit.ok) { it.cab.cols[0].secs = [{ t: "appl", appl: "dish60", h: it.cab.cols[0].secs[0].h }]; }
  normalizeSpec(it.cab, 64, 88, 60);
  assert.equal(boards(it, "bottom").length, before - 1);
  assert.ok(!cutList(it).some((r) => r.role === "bottom"));
});

test("a hob cut-out is measured on the run's worktop and warned about at the end", () => {
  const it = unit("k_base_drawers", 80, 86, 60), L = layoutCab(it);
  it.cab.worktopCutouts = [hobCutout("hob60", L)];
  assert.ok(checkCab(it).every((c) => c.level !== "err"));
  const narrow = unit("k_base_drawers", 60, 86, 60);
  narrow.cab.worktopCutouts = [hobCutout("hob60", layoutCab(narrow))];
  assert.ok(checkCab(narrow).some((c) => c.level === "err"), "2 cm of worktop beside the hob is not enough");
});

test("walls out of plumb become scribed fillers with their own cut size", () => {
  const plain = unit("w_classic", 200, 240, 60), it = unit("w_classic", 200, 240, 60, { wallFit: { min: 2, spare: 1, rows: [{ y: 0, w: 206, left: 0 }, { y: 240, w: 208, left: 1 }] } });
  const a = facts(plain), b = facts(it), f = wallFitOf(layoutCab(it));
  const fillers = boards(it, "filler").filter((p) => p.scribe);
  assert.equal(fillers.length, 2);
  // the tightest height is 206: 200 of cabinet leaves 6 to share
  near(f.sides.left.min + f.sides.right.min, 6, 0.06);
  const cut = cutList(it).filter((r) => r.role === "filler").map((r) => Math.min(r.l, r.w)).sort((x, y) => x - y);
  const want = [f.sides.left.board, f.sides.right.board].sort((x, y) => x - y);
  cut.forEach((w, i) => near(w, want[i], 0.06, "board width with the scribing allowance"));
  assert.equal(b.panels, a.panels + 2);
  assert.ok(b.price > a.price);
  assert.deepEqual(b.drill.map((p) => p.holes.length), a.drill.map((p) => p.holes.length));
});

test("a run too wide for the measured opening is an error", () => {
  const it = unit("w_classic", 200, 240, 60, { wallFit: { rows: [{ y: 0, w: 199, left: 0 }, { y: 240, w: 204, left: 0 }] } });
  assert.ok(checkCab(it).some((c) => c.level === "err"));
  assert.equal(boards(it, "filler").filter((p) => p.scribe).length, 0);
});

test("a sloped ceiling shortens the side, cuts the doors and keeps every hole on its board", () => {
  const plain = unit("w_classic", 200, 240, 60), it = unit("w_classic", 200, 240, 60, { slope: { side: "left", low: 120, run: 100 } });
  const a = facts(plain), b = facts(it), sides = boards(it, "side").sort((p, q) => p.x0 - q.x0);
  near(sides[0].y1, 120 + 1.8 * 1.2, 0.06, "the low side reaches the slope at its inner face");
  near(sides.at(-1).y1 - sides.at(-1).y0, boards(plain, "side")[0].y1 - boards(plain, "side")[0].y0, 0.06, "the tall side");
  const low = cutList(it).filter((r) => r.role === "side").map((r) => Math.max(r.l, r.w));
  assert.ok(Math.min(...low) < 126 && Math.max(...low) > 200, "cut lengths " + low);
  assert.ok(boards(it, "door").some((p) => p.k === "poly"));
  for (const p of b.drill) {
    assert.deepEqual(p.rejectedHoles, [], p.role);
    for (const h of p.holes) assert.ok(h.x <= p.l + 0.01 && h.y <= p.w + 0.01, p.role + " hole on the board");
  }
  assert.ok(b.area < a.area);
  assert.notEqual(b.price, a.price);
  assert.equal(b.unplaced, 0);
});

test("a back slope cuts both sides alike and leaves the doors whole", () => {
  const it = unit("w_classic", 200, 240, 60, { slope: { side: "back", low: 200, run: 30 } }), plain = unit("w_classic", 200, 240, 60);
  const sides = boards(it, "side");
  assert.ok(sides.every((p) => p.k === "poly" && p.axis === "x"));
  assert.deepEqual(boards(it, "door").map((p) => p.k), boards(plain, "door").map((p) => p.k));
  assert.ok(facts(it).drill.every((p) => !p.rejectedHoles.length));
});

test("cornice, light rail and end panels are cut, nested and priced once per run", () => {
  const trim = { cornice: 6, out: 2, pelmet: 4, endL: true, endR: true, returns: "both" };
  const a1 = unit("k_upper", 80, 72, 35, {}, 0), a2 = unit("k_upper", 60, 72, 35, {}, 70), items = [a1, a2];
  assert.equal(cabRun(a1, items).n, 2);
  const before = quote(items, { useStock: false });
  a1.cab.trim = trim;
  const after = quote(items, { useStock: false }), L1 = layoutCab(a1, cabRun(a1, items)), L2 = layoutCab(a2, cabRun(a2, items));
  assert.equal(L1.parts.filter((p) => p.role === "endPanel").length, 1);
  assert.equal(L2.parts.filter((p) => p.role === "endPanel").length, 1);
  assert.equal(L2.parts.filter((p) => p.role === "cornice").length, 0, "the first unit carries the strip");
  const front = trimSchedule(L1).find((r) => r.role === "cornice" && r.mitres === 2);
  near(front.len, 140 + 2 * 1.8 + 2 * 2, 0.06, "over both units, both end panels and the overhang");
  const added = after.nest.panels.length - before.nest.panels.length;
  assert.equal(added, 2 + 3 + 3);
  assert.ok(after.total > before.total);
  assert.equal((after.nest.unplaced || []).length, 0);
});

test("the user's own board is what gets nested and paid for", () => {
  const it = unit("w_classic", 200, 240, 60), a = facts(it);
  const { board } = saveBoard({ name: "Test oak", supplier: "S", code: "T-1", l: 280, w: 207, t: 1.8, price: 2000, grain: true, col: 0x123456, use: ["front"] });
  it.cab.finFront = board.id; it.cab.stock = { ...it.cab.stock, front: board.id };
  normalizeSpec(it.cab, 200, 240, 60);
  const b = facts(it), line = b.q.sheets.find((l) => l.sheet.id === board.id);
  assert.ok(line.qty >= 1);
  assert.equal(line.cost, line.qty * 2000);
  assert.ok(b.price > a.price);
  assert.equal(customFinish(board.id).col, 0x123456);
  // it travels with the project file and comes back on a machine without it
  assert.equal(saveBoard({ name: "<img src=x>\"A" }).board.name, "img src=x\u2033A", "a name cannot carry markup");
  const file = JSON.parse(JSON.stringify(projectBoards([it])));
  assert.equal(file[0].price, 2000);
  forgetBoard(board.id, []);
  assert.equal(customFinish(board.id), null);
  assert.ok(checkCab(it).some((c) => c.level === "err"), "a missing board is reported");
  loadProjectBoards(file);
  assert.equal(customFinish(board.id).col, 0x123456);
  assert.equal(projectBoards([unit("w_classic", 200, 240, 60)]), undefined, "a project without own boards carries nothing");
});

test("a thicker carcass board changes the cut sizes, not just the label", () => {
  const { board } = saveBoard({ name: "Thick", l: 280, w: 207, t: 2.5, price: 700, use: ["carcass"] });
  const a = unit("k_base_door", 60, 82, 58), b = unit("k_base_door", 60, 82, 58, { panel: 2.5, shelf: 2.5 });
  b.cab.stock = { ...b.cab.stock, carcass: board.id };
  normalizeSpec(b.cab, 60, 82, 58);
  const w = (it) => { const p = boards(it, "bottom")[0], len = p.x1 - p.x0; assert.ok(cutList(it).some((r) => r.role === "bottom" && [r.l, r.w].some((v) => Math.abs(v - len) < 0.06))); return len; };
  near(w(a) - w(b), 2 * (2.5 - a.cab.panel), 0.06);
});

test("grain-matched fronts are cut side by side in the order they hang", () => {
  const it = unit("k_base_drawers", 60, 82, 58), a = facts(it);
  it.cab.stock.front = quote([it], {}).sheets.find((l) => l.sheet.grain)?.sheet.id || it.cab.stock.front;
  it.cab.grainMatch = true;
  const b = facts(it), sets = new Map();
  for (const sh of b.q.nest.groups.flatMap((g) => g.sheets)) for (const q of sh.place) if (q.set) (sets.get(q.set) || sets.set(q.set, []).get(q.set)).push({ ...q, sheet: sh });
  assert.ok(sets.size >= 1);
  for (const list of sets.values()) {
    assert.ok(list.length >= 2);
    assert.equal(new Set(list.map((q) => q.sheet)).size, 1, "one sheet");
    const along = list[0].rot ? "x" : "y", size = along === "x" ? "w" : "h";
    list.sort((p, q) => p.p.grainRow - q.p.grainRow);
    for (let i = 1; i < list.length; i++) near(list[i][along] - (list[i - 1][along] + list[i - 1][size]), b.q.nest.opt.kerf, 0.02, "one saw cut apart");
  }
  assert.equal(b.panels, a.panels);
  near(b.area, a.area, 1e-9);
});

test("an untouched cabinet is exactly what it was", () => {
  const it = unit("w_classic", 200, 240, 60), keys = ["trim", "wallFit", "slope", "grainMatch", "runRules", "clientPage"];
  for (const k of keys) assert.equal(k in it.cab, false, k);
  assert.equal(it.cab.hw.place, undefined);
  assert.ok(layoutCab(it).parts.every((p) => p.k !== "poly"));
});

test("a resize that re-plans the cabinet keeps what was set on it as a whole", () => {
  const prev = makeSpec("w_classic", 200, 240, 60);
  Object.assign(prev, { trim: { cornice: 6 }, wallFit: { rows: [] }, slope: { side: "left", low: 100, run: 50 }, grainMatch: true, runRules: ["gap"], drawerBox: { family: "x" }, gap: 0.4 });
  const sp = makeSpec("w_classic", 220, 240, 60, prev);
  for (const k of ["trim", "wallFit", "slope", "grainMatch", "runRules", "drawerBox", "gap"]) assert.deepEqual(sp[k], prev[k], k);
});

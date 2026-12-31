/* Several compartments at once, run rules, undo across the run, and the two
   documents: behaviour of the pure modules. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { drillPlan, layoutCab, makeSpec, normalizeSpec } from "../js/cabinet.js";
import { copyFirst, evenHeights, removePicked, resolvePicks, setCount, setHeights, setType, togglePick } from "../js/cabinet/multi_edit.js";
import { applyRunRules, jointsOf, rulesOf, runMismatches, setRunRules, setRunSetting } from "../js/cabinet/run_rules.js";
import { setHandleRule } from "../js/cabinet/handles.js";
import { captureCabinetSession, restoreCabinetSession } from "../js/cabinet_session.js";
import { clientPageHTML, cleanClientPage, scopeItems } from "../js/cabinet/client_page.js";
import { installHTML, installModel } from "../js/cabinet/install_drawing.js";
import { hobCutout } from "../js/cabinet/appliances.js";
import { desKeys, desT } from "../js/cabinet_design_strings.js";
import { readFileSync } from "node:fs";

function unit(id, preset, w, h, d, x = 0) {
  const it = { id, type: "cabsys", x, z: 0, rot: 0, w, h, d, cab: makeSpec(preset, w, h, d) };
  normalizeSpec(it.cab, w, h, d);
  return it;
}
const shelfSpec = () => {
  const sp = makeSpec("w_classic", 180, 240, 60);
  sp.cols = [0, 1].map(() => ({ w: 85, door: { t: "hinged", leaves: null, hinge: "R" }, secs: [{ t: "shelves", h: 60 }, { t: "shelves", h: 70 }, { t: "shelves", h: 90 }] }));
  sp.auto = false;
  normalizeSpec(sp, 180, 240, 60);
  return sp;
};
const total = (c) => c.secs.reduce((s, x) => s + x.h, 0);

test("picks add, drop and take a whole column", () => {
  const sp = shelfSpec();
  let p = togglePick(sp, [], 0, 1);
  p = togglePick(sp, p, 1, 0);
  assert.deepEqual(resolvePicks(sp, p).map((x) => [x.col, x.sec]), [[0, 1], [1, 0]]);
  p = togglePick(sp, p, 0, 1);
  assert.equal(p.length, 1);
  p = togglePick(sp, p, 0, null);
  assert.equal(resolvePicks(sp, p).filter((x) => x.col === 0).length, 3);
});

test("one edit changes every picked compartment and no other", () => {
  const sp = shelfSpec(), before = sp.cols.map(total), list = resolvePicks(sp, [sp.cols[0].secs[0].hid, sp.cols[1].secs[0].hid]);
  assert.deepEqual(setType(list, "drawers"), { changed: 2, skipped: 0 });
  assert.deepEqual(setCount(list, 3), { changed: 2, skipped: 0 });
  assert.equal(setHeights(list, 48).changed, 2);
  normalizeSpec(sp, 180, 240, 60);
  sp.cols.forEach((c, i) => {
    assert.equal(c.secs[0].t, "drawers"); assert.equal(c.secs[0].n, 3);
    assert.ok(Math.abs(c.secs[0].h - 48) < 0.06, "kept through the re-fit: " + c.secs[0].h);
    assert.equal(c.secs[1].t, "shelves");
    assert.ok(Math.abs(total(c) - before[i]) < 0.1);
  });
  const it = { id: "m", w: 180, h: 240, d: 60, x: 0, z: 0, rot: 0, type: "cabsys", cab: sp };
  assert.equal(layoutCab(it).parts.filter((p) => p.role === "drawerFront").length >= 6, true);
});

test("a height that does not fit leaves the column alone and says so", () => {
  const sp = shelfSpec(), list = resolvePicks(sp, [sp.cols[0].secs[0].hid]), before = JSON.stringify(sp);
  assert.deepEqual(setHeights(list, 230), { changed: 0, skipped: 1 });
  assert.equal(JSON.stringify(sp), before);
});

test("even heights, copy and delete", () => {
  const sp = shelfSpec(), c = sp.cols[0], sum = c.secs[0].h + c.secs[1].h;
  evenHeights(resolvePicks(sp, [c.secs[0].hid, c.secs[1].hid]));
  assert.ok(Math.abs(c.secs[0].h - sum / 2) < 0.06 && Math.abs(c.secs[1].h - sum / 2) < 0.06);
  c.secs[0].t = "drawers"; c.secs[0].n = 4;
  copyFirst(resolvePicks(sp, [c.secs[0].hid, sp.cols[1].secs[2].hid]));
  assert.deepEqual([sp.cols[1].secs[2].t, sp.cols[1].secs[2].n], ["drawers", 4]);
  const r = removePicked(resolvePicks(sp, c.secs.map((s) => s.hid)));
  assert.deepEqual(r, { changed: 2, skipped: 1 }, "the last compartment stays");
});

function run() {
  const a = unit("a", "k_base_drawers", 60, 86, 60, 0), b = unit("b", "k_base_drawers", 80, 86, 60, 70);
  return [a, b];
}
test("run rules bring the neighbour into line, down to its drilling", () => {
  const items = run(), [a, b] = items;
  a.cab.plinth = 10; a.cab.gap = 0.4;
  setHandleRule(a.cab, "drawer", { from: "top", dist: 5 });
  normalizeSpec(a.cab, a.w, a.h, a.d);
  const off = runMismatches(a, items).map((m) => m.rule);
  assert.ok(off.includes("plinth") && off.includes("gap") && off.includes("handles"));
  const holes = () => drillPlan(b).filter((p) => p.front).flatMap((p) => p.holes.filter((h) => h.kind === "handle").map((h) => Math.round((p.front.y1 - p.front.y0) * 10 - h.x)));
  const before = holes();
  setRunRules(a, items, ["plinth", "gap", "handles", "lines"]);
  assert.deepEqual(rulesOf(b, items), ["plinth", "gap", "handles", "lines"]);
  assert.deepEqual(applyRunRules(a, items, rulesOf(a, items)), [b]);
  assert.equal(b.cab.plinth, 10); assert.equal(b.cab.gap, 0.4);
  assert.notDeepEqual(holes(), before);
  assert.ok(holes().every((v) => v === 50), String(holes()));
  assert.deepEqual(runMismatches(a, items, rulesOf(a, items)), []);
  assert.equal(b.w, 80, "the rules never touch the size");
});
test("compartment lines that nearly meet are made to meet; far ones are left", () => {
  const items = [unit("a", "k_base_door", 60, 86, 60, 0), unit("b", "k_base_door", 60, 86, 60, 60)], [a, b] = items;
  for (const [it, h] of [[a, 20], [b, 23]]) { it.cab.cols = [{ w: 56, door: { t: "none" }, secs: [{ t: "shelves", h: 40 - h / 4 }, { t: "shelves", h }] }]; it.cab.cols[0].secs[0].fixed = true; it.cab.auto = false; normalizeSpec(it.cab, 60, 86, 60); }
  const gap = Math.abs(jointsOf(a.cab)[0] - jointsOf(b.cab)[0]);
  assert.ok(gap > 0.1 && gap < 8, "starts apart by " + gap);
  applyRunRules(a, items, ["lines"]);
  assert.ok(Math.abs(jointsOf(a.cab)[0] - jointsOf(b.cab)[0]) < 0.11);
});

test("undo in the designer puts the neighbours back too", () => {
  const items = run(), [a, b] = items, state = { items };
  const shot = JSON.stringify(captureCabinetSession(state, a)), was = JSON.stringify(b.cab.gap ?? null);
  a.cab.gap = 0.6;
  applyRunRules(a, items, ["gap"]);
  setRunSetting(a, items, "trim", { endR: true });
  assert.equal(b.cab.gap, 0.6);
  restoreCabinetSession(state, a, JSON.parse(shot));
  assert.equal(JSON.stringify(b.cab.gap ?? null), was);
  assert.equal(a.cab.trim, undefined);
});

test("the installation drawing lists heights from the floor, fillers, trim and openings", () => {
  const items = run(), [a, b] = items;
  setRunSetting(a, items, "wallFit", { rows: [{ y: 0, w: 146, left: 0 }, { y: 86, w: 147, left: 0.5 }] });
  setRunSetting(a, items, "trim", { endR: true });
  const hob = hobCutout("hob60", layoutCab(b));
  for (const u of items) u.cab.worktopCutouts = [{ ...hob, x0: hob.x0 + 60, x1: hob.x1 + 60 }];
  const m = installModel(items, items);
  assert.deepEqual(m.rows.map((r) => [r.n, r.x, r.w, r.bottom, r.top]), [[1, 0, 60, 0, 86], [2, 60, 80, 0, 86]]);
  assert.equal(m.fillers.length, 2);
  assert.ok(m.trim.some((t) => t.role === "endPanel" && t.qty === 1));
  assert.deepEqual(m.appliances.map((x) => [x.id, x.unit]), [["hob60", 2]]);
  const html = installHTML(items, items);
  assert.match(html, /<svg[\s\S]*<svg/);
  assert.ok(!/NaN|undefined|Infinity/.test(html));
});

test("the client page shows no workshop data, escapes text and hides the price by default", () => {
  const items = run(), base = { list: items, items, date: "1/1/2027", price: 12345 };
  const html = clientPageHTML({ ...base, settings: { title: "<b>Kitchen</b>", client: "A & B" }, picture: "data:text/html;base64,AAAA" });
  assert.ok(html.includes("&lt;b&gt;Kitchen&lt;/b&gt;") && html.includes("A &amp; B"));
  assert.ok(!html.includes("12,345") && !html.includes("data:text/html"));
  assert.ok(!/NaN|undefined|Infinity/.test(html));
  const priced = clientPageHTML({ ...base, settings: { price: true, sizes: false }, picture: "data:image/png;base64,AAAA" });
  assert.ok(priced.includes("₪12,345") && priced.includes('src="data:image/png;base64,AAAA"'));
  assert.deepEqual(scopeItems("run", items[1], items), items);
  assert.deepEqual(scopeItems("unit", items[1], items), [items[1]]);
  assert.equal(cleanClientPage(JSON.parse(JSON.stringify(cleanClientPage({ note: "x", scope: "all" })))).scope, "all");
});

test("every string exists in both languages and fills its variables", () => {
  const src = readFileSync(new URL("../js/cabinet_design_strings.js", import.meta.url), "utf8");
  const pairs = [...src.matchAll(/(\w+): \["((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"\]/g)], vars = (v) => (v.match(/\{\w+\}/g) || []).sort();
  assert.equal(pairs.length, desKeys().length);
  for (const [, k, en, he] of pairs) { assert.ok(en.trim() && /[א-ת]/.test(he), k); assert.deepEqual(vars(he), vars(en), k); }
  assert.ok(!/\{/.test(desT("picked", { n: 3 })));
});

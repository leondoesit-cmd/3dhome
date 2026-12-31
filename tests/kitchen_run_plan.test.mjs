import test from "node:test";
import assert from "node:assert/strict";
import { planKitchenRun } from "../js/kitchen_run_plan.js";
import { kitchenItems, placeKitchenItems, resizeKitchenRun } from "../js/kitchen_run_items.js";
import { runSpace } from "../js/kitchen_run_fit.js";
import { checkCab, cabRun, planCab, layoutCab, cutList } from "../js/cabinet.js";
import { runSliceParts } from "../js/cabinet/run_parts.js";
import { clientModel } from "../js/cabinet/client_page.js";
import { installModel, installSection } from "../js/cabinet/install_drawing.js";
import { designChecks } from "../js/cabinet/design_checks.js";
import { cutoutLoops } from "../js/cabinet/worktop_cut.js";
import { quote, quoteHTML, panelsOf } from "../js/nest.js";
import { createHistory } from "../js/edit_history.js";
import { DIALOG_TEXT } from "../js/pro_dialog_strings.js";
import { readField } from "../js/pro_dialog.js";
import { S } from "../js/state.js";

const ticks = { sink: true, hob: true, dish: true, fridge: true, upper: true };
const pose = { x: 0, z: 0, rot: 0, depth: 60, height: 90 };

test("standard units, appliance spacing, window clearance and clean cabinet checks on either wall face", () => {
  for (const length of [240, 300, 360, 420, 500]) {
    for (const side of [1, -1]) {
      for (const center of [null, 90, length - 90, length / 2]) {
        const openings = [{ wall: 1, type: "door", s: -40, width: 80 }];
        if (center) openings.push({ wall: 1, type: "window", s: center, width: 80, sill: 105 });
        const space = runSpace({ openings }, { id: 1 }, { from: -80, to: length + 40, side }, 0, length, 90);
        const plan = planKitchenRun({ ...space, length, ticks: { ...ticks, fridge: length >= 300 } });
        const { units, uppers } = plan;
        const find = kind => units.find(u => u.kind === kind);
        const sink = find("sink"), hob = find("hob"), fridge = find("fridge");
        assert.equal(Math.abs(sink.x - find("dish").x), 60);
        if (center) assert.ok(Math.abs(sink.x + 30 - (side === 1 ? center : length - center)) <= 40);
        if (hob) {
          assert.ok(Math.abs(sink.x - hob.x) >= 120);
          assert.ok(hob.x > 0 || space.free.left);
          assert.ok(hob.x + 60 < length || space.free.right);
        } else assert.ok(plan.omitted.some(o => o.key === "hob"));
        if (length >= 300) assert.ok(fridge);
        if (fridge) {
          assert.ok(fridge === units[0] || fridge === units.at(-1));
          const otherEnd = length - 60 - fridge.x;
          if (hob && space.windows.every(a => a.from >= otherEnd + 60 || a.to <= otherEnd)) {
            assert.ok(Math.abs(fridge.x - hob.x) >= Math.abs(otherEnd - hob.x));
          }
        }
        if (!center) assert.ok(Math.abs(sink.x + 30 - length / 3) <= 30);
        for (const u of [...uppers, hob, fridge].filter(Boolean)) {
          assert.ok(space.windows.every(a => u.x + u.w <= a.from || u.x >= a.to));
        }
        assert.ok(!uppers.includes(hob));
        let at = 0;
        for (const u of units) {
          assert.equal(u.x, at);
          assert.ok([30,40,45,50,60,80,90].includes(u.w));
          at += u.w;
        }
        assert.equal(at + plan.filler, length);
        S.items = kitchenItems(plan, { ...pose, rot: side === 1 ? 0 : 180 });
        for (const item of S.items) {
          if (item.cab.fam === "kitchenUpper") assert.equal(item.cab.elev, 144);
          if (item.cab.fam === "kitchenTall") assert.equal(item.cab.top, 0);
          assert.deepEqual(checkCab(item, 270).filter(c => c.level !== "info"), []);
        }
      }
    }
  }
});

test("every dialog length and equipment selection builds a run and accounts for every tick", () => {
  const keys = Object.keys(ticks);
  for (let length = 30; length <= 700; length++) {
    for (let mask = 0; mask < 32; mask++) {
      const selected = Object.fromEntries(keys.map((key, i) => [key, !!(mask & (1 << i))]));
      const plan = planKitchenRun({ length, ticks: selected });
      const items = kitchenItems(plan, pose);
      assert.ok(items.length && plan.filler < 10, `${length} cm, mask ${mask}`);
      assert.equal(plan.units.reduce((sum, u) => sum + u.w, plan.filler), length);
      for (const key of keys) {
        const placed = key === "upper" ? plan.uppers.length : plan.units.some(u => u.kind === key);
        const omitted = plan.omitted.find(o => o.key === key);
        assert.equal(Number(!!placed) + Number(!!omitted?.why), Number(selected[key]));
      }
    }
  }
});

test("a 60 cm run fits a fridge alone", () => {
  const plan = planKitchenRun({ length: 60, ticks: { fridge: true } });
  assert.deepEqual(plan.units, [{ kind: "fridge", x: 0, w: 60 }]);
  assert.deepEqual(plan.omitted, []);
});

test("a short or shallow run reports every omitted choice, including a dishwasher without a sink", () => {
  const plan = planKitchenRun({ length: 127, ticks, depth: 40 });
  assert.deepEqual(plan.omitted.map(o => o.key).sort(), ["dish", "fridge", "hob", "sink"]);
  assert.equal(plan.filler, 2);
  assert.equal(planKitchenRun({ length: 240, ticks: { dish: true } }).omitted[0].why, "needsSink");
});

test("the equipment group uses plain English and Hebrew and reads unchecked values", () => {
  assert.deepEqual(["runInIt","sink","hob","dish","fridge","upper"].map(k => DIALOG_TEXT[k]), [
    ["In it","מה בשורה"], ["Sink","כיור"], ["Hob with oven under it","כיריים עם תנור מתחתיהן"],
    ["Dishwasher","מדיח כלים"], ["Fridge","מקרר"], ["Upper cabinets","ארונות עליונים"],
  ]);
  for (const value of [true, false]) assert.equal(readField({ boolean: true }, value).value, value);
});

test("one undo restores the previous home and a failed placement rolls back", () => {
  const items = kitchenItems(planKitchenRun({ length: 360, ticks }), pose);
  S.items = [];
  const history = createHistory({ get: () => JSON.stringify(S.items), set: json => { S.items = JSON.parse(json); } });
  history.seed();
  const adapter = { beginHistoryTransaction: history.begin, commitHistoryTransaction: history.commit, abortHistoryTransaction: () => history.abort() };
  assert.ok(placeKitchenItems(items, "Kitchen", list => S.items.push(...list), adapter));
  assert.equal(S.items.length, items.length);
  history.undo();
  assert.deepEqual(S.items, []);
  assert.equal(history.canUndo(), false);
  assert.equal(placeKitchenItems(items, "Kitchen", list => {
    S.items.push(list[0]);
    throw new Error("Blocked");
  }, adapter), false);
  assert.deepEqual(S.items, []);
});

test("the full kitchen has one shared worktop run, two cutouts and no appliance prices", () => {
  S.items = kitchenItems(planKitchenRun({ length: 423, ticks }), pose);
  const bases = S.items.filter(i => i.cab.top);
  assert.equal(cabRun(bases[0]).span, 360);
  const appliances = S.items.flatMap(i => i.cab.cols.flatMap(c => c.secs.map(s => s.appl).filter(Boolean)));
  assert.deepEqual(appliances.sort(), ["dish45", "fridgeInt178", "oven60"]);
  const q = quote(S.items);
  assert.ok(q.total > 0);
  assert.match(quoteHTML(q, { en: true }), /Appliances, sinks, taps/);
  assert.match(quoteHTML(q, { en: false }), /מוצרי חשמל, כיורים/);
  assert.ok([...q.sheets, ...q.hardware].every(l => !appliances.includes(l.id)));
  const panels = panelsOf(S.items);
  assert.ok(panels.some(p => p.role === "filler"));
  const holes = panels.flatMap(p => cutoutLoops(p.production));
  assert.deepEqual(holes.map(h => h.kind).sort(), ["hob", "sink"]);
});

test("the inset sink follows its opening in the room and designer, outside the cut list and quote", () => {
  S.items = kitchenItems(planKitchenRun({ length: 387, ticks }), pose);
  const bases = S.items.filter(i => i.cab.top);
  const first = bases[0], sink = bases.find(i => planCab(i).cutouts.some(h => h.kind === "sink"));
  const hole = first.cab.worktopCutouts.find(h => h.kind === "sink");
  Object.assign(hole, { x0: hole.x0 + 2, x1: hole.x1 + 2, z0: -16, z1: 18 });
  for (const item of bases) item.cab.worktopCutouts = structuredClone(first.cab.worktopCutouts);
  const layouts = bases.map(item => layoutCab(item));
  const parts = layouts.flatMap(l => l.parts);
  const basin = parts.filter(p => p.role === "applBasin");
  const tap = parts.filter(p => p.role === "applTap");
  assert.ok(basin.length >= 5 && tap.length >= 3);
  const bottom = basin.find(p => p.y0 === first.h - 18);
  assert.equal((bottom.x0 + bottom.x1) / 2, (hole.x0 + hole.x1) / 2 - first.w / 2);
  assert.equal((bottom.z0 + bottom.z1) / 2, 1);
  assert.ok(basin.every(p => p.x0 >= hole.x0 - first.w / 2 && p.x1 <= hole.x1 - first.w / 2));
  assert.ok(tap.every(p => p.y > first.h && p.x === (bottom.x0 + bottom.x1) / 2));
  assert.ok(tap.some(p => p.z < hole.z0) && tap.some(p => p.z > hole.z0));
  const slice = runSliceParts(sink, S.items);
  assert.equal(slice.filter(p => p.role === "applBasin").length, basin.length);
  assert.equal(slice.filter(p => p.role === "applTap").length, tap.length);
  assert.equal(slice.find(p => p.role === "applTap").x, 2);
  const q = quote(S.items, { useStock: false });
  assert.ok([...bases.flatMap(i => cutList(i)), ...q.nest.panels].every(p => !p.role.startsWith("appl")));
  assert.equal(q.nest.panels.flatMap(p => cutoutLoops(p.production)).filter(h => h.kind === "sink").length, 1);
  const install = installModel(bases, S.items);
  assert.deepEqual(install.appliances.filter(a => a.id === "sink").map(a => [a.unit, a.w, a.d]), [[bases.indexOf(sink) + 1, 50, 34]]);
  assert.match(installSection(install), /sink|כיור/i);
  assert.equal(clientModel(bases, S.items).appliances.filter(a => /sink|כיור/i.test(a)).length, 1);
});

test("a shelf intersecting the basin is a design error on the unit beneath the opening", () => {
  S.items = kitchenItems(planKitchenRun({ length: 387, ticks }), pose);
  const sink = S.items.find(i => planCab(i).cutouts.some(h => h.kind === "sink"));
  const clashes = () => designChecks(layoutCab(sink)).filter(c => c.level === "err" && /sink|כיור/i.test(c.msg));
  assert.deepEqual(clashes(), []);
  sink.cab.cols[0].secs[0].n = 5;
  assert.equal(clashes().length, 1);
  assert.equal(clashes()[0].col, 0);
});

test("a shared opening stored only on the slab owner still checks the shelf beneath it", () => {
  S.items = kitchenItems(planKitchenRun({ length: 387, ticks }), pose);
  const bases = S.items.filter(i => i.cab.top);
  const sink = bases.find(i => planCab(i).cutouts.some(h => h.kind === "sink"));
  for (const item of bases.slice(1)) delete item.cab.worktopCutouts;
  sink.cab.cols[0].secs[0].n = 5;
  assert.ok(designChecks(layoutCab(sink)).some(c => c.level === "err" && /sink|כיור/i.test(c.msg)));
  assert.equal(installModel(bases, S.items).appliances.filter(a => a.id === "sink").length, 1);
});

test("editing a mixed run retains the appliance bays and local plan symbols", () => {
  S.items = kitchenItems(planKitchenRun({ length: 360, ticks }), pose);
  const group = S.items.filter(i => i.cab.top);
  const options = { count: group.length, width: group[0].w, height: 90, depth: 62 };
  const specs = resizeKitchenRun(group, options);
  assert.deepEqual(specs.map(s => s.w), group.map(i => i.w));
  assert.equal(resizeKitchenRun(group, { ...options, count: 1 }), null);
  assert.equal(resizeKitchenRun(group, { ...options, depth: 40 }), null);
  for (const [i, spec] of specs.entries()) {
    group[i].cab = spec.cab;
    group[i].d = options.depth;
  }
  const symbols = group.flatMap(i => planCab(i).cutouts);
  assert.deepEqual(symbols.map(s => s.kind).sort(), ["hob", "sink"]);
  for (const s of symbols) assert.equal(s.x0 + s.x1, 0);
  assert.deepEqual(group.flatMap(i => i.cab.cols.flatMap(c => c.secs.map(s => s.appl).filter(Boolean))), ["dish45", "oven60"]);
});

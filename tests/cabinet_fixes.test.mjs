import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { NET } from "../js/net.js";
import { checkCab, cutList, cabPrice, layoutCab, makeBlankSpec, normalizeSpec } from "../js/cabinet.js";
import { sagWarnings } from "../js/cabinet/shop_checks.js";
import { registerBoard, projectBoards, loadProjectBoards } from "../js/cabinet/custom_boards.js";
import { cabinetProductionParts } from "../js/cabinet_production_parts.js";
import { syncCabinetDefinition } from "../js/parametric_cabinet.js";
import { exportParametricProject, importParametricProject, rebuildProject } from "../js/core/project.js";
import { cabinetRuntimeMeshKey } from "../js/core/cabinet_mesh_reuse.js";
import { createHistory } from "../js/edit_history.js";
import { captureCabinetSession, restoreCabinetSession } from "../js/cabinet_session.js";
import { planCabinetFix, applyCabinetFix } from "../js/cabinet/fixes.js";
import { setLang } from "../js/i18n.js";

function unit(w = 85) {
  const cab = makeBlankSpec("kitchenUpper", w, 72, 35);
  Object.assign(cab.cols[0].secs[0], { t: "shelves", n: 2 });
  const item = { id: 1, type: "cabsys", x: 0, z: 0, rot: 0, w, h: 72, d: 35, cab };
  S.items = [item];
  S.parametric = {};
  return item;
}

function stock(item) {
  const board = { name: "White shelf board", supplier: "Shop", use: ["carcass"] };
  item.cab.stock.carcass = registerBoard({ ...board, id: "cb_white18", t: 1.8, price: 300 }).id;
  registerBoard({ ...board, id: "cb_white22", t: 2.2, price: 510 });
}

const fixes = item => checkCab(item).flatMap(w => w.fixes || []);
const preview = (item, scope) => planCabinetFix(item, fixes(item)[0], { scope });
const write = (label, action) => action();

test("78 to 85 cm, stocked 22 mm shelf, detached preview, single history step and round trip", () => {
  const item = unit(78);
  stock(item);
  assert.deepEqual(sagWarnings(layoutCab(item)), []);
  item.w = 85;
  syncCabinetDefinition(S, item);
  const warning = checkCab(item).find(w => w.fixes?.length);
  assert.match(warning.msg, /4\.2.*4\.1.*22/);
  assert.equal(warning.fixes.length, 1);
  const [fix] = warning.fixes;
  assert.equal(fix.kind, "thicker");
  assert.equal(fix.scope, "shelves of this cabinet");
  assert.equal(fix.before.t, 1.8);
  assert.ok(fix.before.final > fix.before.limit);
  assert.ok(fix.after.final < fix.after.limit);
  assert.deepEqual(fix.patch, { shelf: 2.2, stock: { shelf: "cb_white22" } });

  const save = () => JSON.stringify({ items: S.items, parametric: exportParametricProject(S), boards: projectBoards(S.items) });
  const restore = json => {
    const data = JSON.parse(json);
    S.items = data.items;
    loadProjectBoards(data.boards);
    importParametricProject(S, data.parametric);
    rebuildProject(S);
  };
  // Import adds the legacy definitionId alias and rebuilds the timestamped
  // cache. Compare every persisted design field independently of this cache.
  const design = json => {
    const data = JSON.parse(json);
    for (const def of Object.values(data.parametric.definitions)) {
      assert.equal(def.definitionId ?? def.id, def.id);
      delete def.definitionId;
      delete def.lastRebuild;
    }
    return data;
  };
  const history = createHistory({ get: save, set: restore }).seed();
  const before = save();
  const mesh = cabinetRuntimeMeshKey(item, layoutCab(item));
  const plan = planCabinetFix(item, fix);
  assert.ok(plan.ok, plan.reason);
  assert.equal(save(), before);
  assert.notEqual(plan.item.cab, item.cab);
  assert.deepEqual(plan.changes.find(c => c.field === "shelf"), { field: "shelf", from: 1.8, to: 2.2 });
  assert.equal(plan.partsChanged.filter(p => p.kind === "shelf").length, 2);
  assert.ok(plan.price.to > plan.price.from);
  assert.ok(plan.weight.to > plan.weight.from);
  assert.ok(plan.fitChanges.some(c => c.kind === "shelfPitch" && c.to.clear < c.from.clear));
  assert.deepEqual(plan.newWarnings, []);
  assert.ok(applyCabinetFix(item, plan, (label, action) => { history.push(label); action(); }).ok);
  assert.deepEqual(item, plan.item);
  const after = save();
  assert.ok(history.undo());
  assert.deepEqual(design(save()), design(before));
  assert.equal(history.undo(), false);
  assert.ok(history.redo());
  assert.deepEqual(design(save()), design(after));
  assert.equal(history.redo(), false);

  restore(after);
  const [loaded] = S.items;
  assert.equal(loaded.cab.shelf, 2.2);
  assert.deepEqual(checkCab(loaded), plan.warningsAfter);
  assert.equal(cabPrice(loaded), plan.price.to);
  assert.equal(S.parametric.definitions[loaded.definitionId].parameters.shelfThickness.value, 2.2);
  assert.deepEqual(cutList(loaded).filter(p => p.role === "shelf").map(p => [p.t, p.sheet, p.qty]), [[2.2, "cb_white22", 2]]);
  assert.ok(cutList(loaded).filter(p => p.role === "side").every(p => p.sheet === "cb_white18"));
  const parts = cabinetProductionParts([loaded]).parts.filter(p => p.role === "shelf");
  assert.equal(parts.length, 2);
  assert.ok(parts.every(p => p.finished.thickness === 22 && p.sheetId === "cb_white22"));
  const layout = layoutCab(loaded);
  assert.notEqual(cabinetRuntimeMeshKey(loaded, layout), mesh);
  assert.ok(layout.parts.filter(p => p.role === "shelf").every(p => Math.abs(p.y1 - p.y0 - 2.2) < 1e-8));
});

test("only the selected stock family qualifies, and unsupported work stays in the text", () => {
  const item = unit();
  assert.equal(fixes(item)[0].patch.shelf, 2.5);
  for (const id of ["mdf_raw_18", "mel_oak_18", "glass_clear_6", "missing"]) {
    item.cab.stock.carcass = id;
    const [warning] = sagWarnings(layoutCab(item));
    assert.deepEqual(warning.fixes, []);
    assert.match(warning.msg, /support.*stiffener/);
  }
  assert.equal(planCabinetFix(item, { id: "support", kind: "support" }).ok, false);
  const layout = layoutCab(unit(200));
  for (const part of layout.parts) if (part.role === "shelf") part.mat = "glass";
  layout.sp.sag = { load: "heavy", limit: 500 };
  const [warning] = sagWarnings(layout);
  assert.deepEqual(warning.fixes, []);
  assert.doesNotMatch(warning.msg, /mm board/);
});

test("a wide column changes every shelf, including the narrow column and fixed dividers", () => {
  const item = unit(140);
  const col = item.cab.cols[0];
  col.w = 81.4;
  col.secs[0].h = 33;
  item.h = 115;
  col.secs.push({ t: "drawers", h: 33, n: 1 }, { t: "shelves", h: 40, n: 1 });
  item.cab.cols.push({ w: 53.2, door: { t: "none" }, secs: [{ t: "shelves", h: 68, n: 1 }] });
  normalizeSpec(item.cab, item.w, item.h, item.d);
  const plan = preview(item);
  assert.ok(plan.ok, plan.reason);
  assert.equal(plan.partsChanged.filter(p => p.kind === "shelf").length, 4);
  assert.ok(plan.fitChanges.some(p => p.kind === "drawer"));
  assert.ok(plan.partsChanged.some(p => p.kind === "fixedShelf"));
  assert.ok(plan.fitChanges.some(p => p.kind === "clearHeight"));
  assert.ok(plan.fitChanges.some(p => p.kind === "shelfPitch" && p.to.col === 1));
  assert.ok(applyCabinetFix(item, plan, write).ok);
  assert.deepEqual(sagWarnings(layoutCab(item)), []);
});

test("stale, tampered, viewer, shared and locked edits cannot consume history", () => {
  const item = unit();
  const plan = preview(item);
  let steps = 0;
  const commit = () => steps++;
  item.w++;
  assert.equal(applyCabinetFix(item, plan, commit).ok, false);
  item.w--;
  item.locked = true;
  assert.equal(applyCabinetFix(item, plan, commit).ok, false);
  delete item.locked;
  S.workspace.role = "viewer";
  assert.equal(applyCabinetFix(item, plan, commit).ok, false);
  S.workspace.role = "owner";
  NET.connected = true;
  assert.equal(applyCabinetFix(item, plan, commit).ok, false);
  NET.connected = false;
  plan.item.cab.shelf = 3.8;
  assert.equal(applyCabinetFix(item, plan, commit).ok, false);
  assert.equal(steps, 0);
  assert.equal(item.cab.shelf, 1.8);
});

test("a stock change after preview invalidates the quoted edit", () => {
  const item = unit();
  stock(item);
  const plan = preview(item);
  registerBoard({ id: "cb_white22", name: "White shelf board", supplier: "Shop", t: 2.2, price: 850 });
  assert.equal(applyCabinetFix(item, plan, write).ok, false);
  assert.equal(item.cab.shelf, 1.8);
});

test("a thicker fixed shelf can introduce an envelope error, blocking the edit", () => {
  const item = unit();
  item.h = 45.4;
  item.cab.cols[0].secs.push({ t: "drawers", h: 15, n: 1 });
  normalizeSpec(item.cab, item.w, item.h, item.d);
  const plan = preview(item);
  assert.equal(plan.ok, false);
  assert.ok(plan.newWarnings.some(w => w.level === "err"));
  assert.equal(applyCabinetFix(item, plan, write).ok, false);
  assert.equal(item.cab.shelf, 1.8);
});

test("instance forks, linked edits refit each copy, designer Undo and Redo restore exact session data", () => {
  const item = unit();
  syncCabinetDefinition(S, item);
  importParametricProject(S, exportParametricProject(S));
  const copy = { ...structuredClone(item), id: 2, x: 400, w: 70 };
  S.items.push(copy);
  normalizeSpec(copy.cab, copy.w, copy.h, copy.d);
  const saved = structuredClone(copy);
  const fork = preview(item);
  assert.equal(fork.copies.length, 0);
  assert.ok(applyCabinetFix(item, fork, write).ok);
  assert.deepEqual(copy, saved);
  assert.notEqual(item.definitionId, copy.definitionId);
  importParametricProject(S, exportParametricProject(S));
  assert.ok(S.parametric.definitions[item.definitionId]);
  assert.ok(S.parametric.definitions[copy.definitionId]);

  item.definitionId = copy.definitionId;
  item.cab = structuredClone(copy.cab);
  syncCabinetDefinition(S, item);
  const session = () => JSON.stringify(captureCabinetSession(S, item));
  const history = createHistory({ get: session, key: json => json, set: json => restoreCabinetSession(S, item, JSON.parse(json)) }).seed();
  const before = session();
  const linked = preview(item, "linked");
  assert.equal(linked.copies.length, 1);
  assert.equal(linked.copies[0].item.w, 70);
  copy.locked = true;
  assert.equal(applyCabinetFix(item, linked, write).ok, false);
  delete copy.locked;
  assert.ok(applyCabinetFix(item, linked, (label, action) => { action(); history.observe(label); }).ok);
  assert.equal(copy.cab.shelf, 2.5);
  assert.equal(copy.cab.cols[0].w, 66.4);
  const after = session();
  assert.ok(history.undo());
  assert.equal(session(), before);
  assert.ok(history.redo());
  assert.equal(session(), after);
});

test("the plinth and door pair warnings use the same checked edit path", () => {
  const item = unit(85);
  Object.assign(item.cab, { elev: 20, plinth: 8, plinthType: "recessed" });
  item.cab.cols[0].door = { t: "hinged", leaves: 1, hinge: "L" };
  for (const kind of ["removePlinth", "doorPair"]) {
    const fix = fixes(item).find(f => f.kind === kind);
    const plan = planCabinetFix(item, fix);
    assert.ok(plan.ok, plan.reason);
    assert.ok(applyCabinetFix(item, plan, write).ok);
    assert.ok(!fixes(item).some(f => f.kind === kind));
    if (kind === "doorPair") assert.ok(plan.fitChanges.some(f => f.kind === "door"));
  }
  assert.equal(item.cab.plinth, 0);
  assert.equal(layoutCab(item).cols[0].doorLeaves, 2);
});

test("Hebrew sag advice and refusal text", async () => {
  const item = unit();
  globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
  try {
    await setLang("he");
  } finally {
    delete globalThis.document;
  }
  assert.match(checkCab(item)[0].msg, /שקיעת.*בנגרייה בלבד/);
  assert.match(planCabinetFix(item, {}).reason, /תיקון/);
});

test("the fix preview says in one line each what changes, and which way", async () => {
  const { fixLabel, fixLines } = await import("../js/cabinet/fix_card.js");
  const fix = { kind: "thicker", before: { t: 1.8, final: 4.2, limit: 4.1 }, after: { t: 2.2, final: 2.31, limit: 4.1 } };
  const lines = fixLines({ fix, price: { from: 500, to: 540 }, weight: { from: 20, to: 22.5 }, newWarnings: [] });
  assert.equal(lines.length, 4);
  assert.match(lines[0], /18.*22/);
  assert.match(lines[1], /4\.2.*2\.3.*4\.1/);
  assert.match(lines[2], /\+₪40/);
  assert.match(fixLabel(fix), /22/);
  assert.equal(fixLines({ fix, price: { from: 5, to: 5 }, weight: { from: 2, to: 2 }, newWarnings: [{ msg: "x" }] }).length, 3);
});

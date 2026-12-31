import { floorList } from "../floor_scene.js";
/* Preview a checked edit on detached items. Only a live, unchanged preview
   can be committed. The planner and the open designer own different histories. */
import { S, planPlace, touchItem3D } from "../state.js";
import { NET } from "../net.js";
import { isLayerLocked, layerOf } from "../layers.js";
import { refLocked } from "../user_layers.js";
import { inLockedStack } from "../stack.js";
import { ceilingHeight } from "../elevation.js";
import { cloneDomain } from "../core/schema.js";
import { ensureParametricProject } from "../core/project.js";
import { semanticCabinetPanelIds } from "../core/cabinet_parts.js";
import { syncCabinetDefinition } from "../parametric_cabinet.js";
import { cabPrice, checkCab, cutList, hardwareList, layoutCab } from "../cabinet.js";
import { hangingInputs } from "./shop_checks.js";
import { boardsRevision } from "./custom_boards.js";
import { shopT } from "../cabinet_shop_strings.js";

const previews = new WeakMap();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = key => ({ ok: false, reason: shopT(key) });

function inspect(item) {
  const layout = layoutCab(item);
  const warnings = checkCab(item, ceilingHeight(), layout);
  const { boards, hardware } = hangingInputs(item, layout, hardwareList(item, layout));
  return { layout, warnings, price: cabPrice(item, layout), weight: boards + hardware };
}

function differences(from, to, field = "") {
  if (same(from, to)) return [];
  if (from && to && typeof from === "object" && typeof to === "object") {
    const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
    return [...keys].flatMap(k => differences(from[k], to[k], field ? field + "." + k : k));
  }
  return [{ field, from, to }];
}

function partsOf(layout) {
  const ids = semanticCabinetPanelIds(layout);
  return new Map(layout.parts.map((part, i) => [ids[i], part]));
}

function fitOf(layout) {
  const fit = new Map();
  for (const p of layout.fronts || []) {
    if (p.role !== "door") continue;
    fit.set("door:" + p.key, { kind: "door", width: p.x1 - p.x0, height: p.y1 - p.y0, bottom: p.y0 });
  }
  for (const col of layout.cols) {
    for (const cell of col.secs) {
      const id = col.i + "." + cell.i;
      const height = cell.y1 - cell.y0 - (cell.floatShelf ? layout.st : 0);
      fit.set("height:" + id, { kind: "clearHeight", col: col.i, sec: cell.i, height });
      for (const [index, drawer] of (cell.drawers || []).entries()) {
        fit.set("drawer:" + id + "." + index, { kind: "drawer", col: col.i, sec: cell.i,
          index, height: drawer.y1 - drawer.y0, bottom: drawer.y0 });
      }
      if (cell.shelves) {
        const pitch = height / (cell.shelves + 1);
        fit.set("shelf:" + id, { kind: "shelfPitch", col: col.i, sec: cell.i,
          count: cell.shelves, pitch, clear: pitch - layout.st });
      }
    }
  }
  return fit;
}

function changedEntries(before, after) {
  const ids = new Set([...before.keys(), ...after.keys()]);
  const changes = [];
  for (const id of ids) {
    const from = before.get(id) ?? null, to = after.get(id) ?? null;
    if (!same(from, to)) changes.push({ id, kind: (to || from).kind || (to || from).role, from, to });
  }
  return changes;
}

function report(before, after) {
  const old = new Set(before.warnings.map(w => JSON.stringify([w.level, w.col, w.msg])));
  const delta = key => ({ from: before[key], to: after[key] });
  return {
    item: after.layout.it,
    changes: differences(before.layout.sp, after.layout.sp),
    partsChanged: changedEntries(partsOf(before.layout), partsOf(after.layout)),
    price: delta("price"), weight: delta("weight"),
    warningsAfter: after.warnings,
    newWarnings: after.warnings.filter(w => !old.has(JSON.stringify([w.level, w.col, w.msg]))),
    fitChanges: changedEntries(fitOf(before.layout), fitOf(after.layout)),
  };
}

function patchSpec(sp, fix) {
  const patch = fix.patch;
  if (fix.kind === "thicker") {
    sp.shelf = patch.shelf;
    sp.stock.shelf = patch.stock.shelf;
  } else if (fix.kind === "doorPair") {
    sp.cols[patch.col].door.leaves = patch.door.leaves;
  } else if (fix.kind === "removePlinth") {
    Object.assign(sp, patch);
  }
}

function targets(item, scope) {
  const linked = item.definitionId ? S.items.filter(o => o !== item && o.definitionId === item.definitionId) : [];
  const otherFloor = item.definitionId && S.workspace?.floors?.some(f =>
    f.id !== S.workspace.activeFloor && floorList(f.scene, "instances")?.some(o => o.definitionId === item.definitionId));
  if (scope === "linked" && (otherFloor || linked.some(o => !o.cab))) return null;
  return { items: scope === "linked" ? [item, ...linked] : [item], split: !!otherFloor || linked.length > 0 };
}

function fingerprint(items) {
  return JSON.stringify([planPlace(S), boardsRevision(),
    items.map(o => [o, S.parametric?.definitions?.[o.definitionId]])]);
}

function validShelf(layout, fix) {
  const rows = cutList(layout.it, layout).filter(p => p.role === "shelf" || p.role === "fixedShelf");
  return rows.length && rows.every(p => p.t === fix.patch.shelf && p.sheet === fix.patch.stock.shelf);
}

function checkInputs(inspections) {
  return JSON.stringify(inspections.map(b => [b.warnings, b.price, b.weight]));
}

export function planCabinetFix(item, fix, { scope = "instance" } = {}) {
  if (!item?.cab || !fix?.id || !["linked", "instance"].includes(scope)) return fail("fixUnavailable");
  const group = targets(item, scope);
  if (!group) return fail("fixUnavailable");
  const before = group.items.map(o => inspect(cloneDomain(o)));
  const offered = before[0].warnings.flatMap(w => w.fixes || []).find(f => f.id === fix.id);
  if (!offered || !same(offered, fix)) return fail("fixUnavailable");

  // Rebuild the canonical definition and each instance in a private project.
  // Keep the old definition available when an instance needs to be forked.
  const items = before.map(b => cloneDomain(b.layout.it));
  const previous = S.parametric?.definitions?.[item.definitionId];
  const state = { items, parametric: { definitions: previous ? { [previous.id]: cloneDomain(previous) } : {} } };
  if (scope === "instance" && group.split) items.push({ definitionId: item.definitionId });
  patchSpec(items[0].cab, offered);
  const definition = syncCabinetDefinition(state, items[0], { scope, propagate: scope === "linked" });
  const after = before.map((_, i) => inspect(items[i]));
  const results = before.map((b, i) => report(b, after[i]));
  const plan = { ok: true, reason: "", ...results[0], scope, fix: offered, copies: results.slice(1) };
  const invalid = results.some((result, i) => result.newWarnings.some(w => w.level === "err") ||
    (offered.kind === "thicker" && !validShelf(after[i].layout, offered)));
  if (invalid || plan.warningsAfter.some(w => w.fixes?.some(f => f.id === offered.id))) {
    return { ...plan, ...fail("fixInvalid") };
  }
  previews.set(plan, {
    group, definition, state, source: fingerprint(group.items),
    preview: JSON.stringify(plan), before: checkInputs(before), after: checkInputs(after),
  });
  return plan;
}

// commit(label, write) owns one history step. The editor supplies its own
// callback while open, and the planner uses its normal document history.
export function applyCabinetFix(item, plan, commit) {
  if (S.workspace?.role === "viewer") return fail("fixViewer");
  if (NET.connected || NET.joined) return fail("fixShared");
  const saved = previews.get(plan);
  if (!saved || !plan.ok || !S.items.includes(item) || saved.group.items[0] !== item ||
      saved.preview !== JSON.stringify(plan)) return fail("fixStale");
  const group = targets(item, plan.scope);
  if (!group || group.split !== saved.group.split || group.items.length !== saved.group.items.length ||
      group.items.some((o, i) => o !== saved.group.items[i]) || saved.source !== fingerprint(group.items)) {
    return fail("fixStale");
  }
  // Same rule as the size fields: a lock refuses, working on another layer does not.
  if (isLayerLocked(layerOf("item")) || group.items.some(o => refLocked(o) || inLockedStack(o))) return fail("fixLocked");
  const checks = items => checkInputs(items.map(o => inspect(cloneDomain(o))));
  if (saved.before !== checks(group.items) || saved.after !== checks([plan.item, ...plan.copies.map(c => c.item)])) {
    return fail("fixStale");
  }
  if (typeof commit !== "function") return fail("fixHistory");
  const { state, definition } = saved;
  const project = state.parametric;
  if (definition.id !== item.definitionId && S.parametric?.definitions?.[definition.id]) return fail("fixStale");
  commit(shopT("fixEdit"), () => {
    if (!previews.delete(plan)) return;
    const live = ensureParametricProject(S);
    live.definitions[definition.id] = definition;
    group.items.forEach((o, i) => {
      Object.assign(o, cloneDomain(state.items[i]));
      live.derived[o.id] = project.derived[o.id];
      live.runtime[o.id] = project.runtime[o.id];
      touchItem3D(o, "build");
    });
  });
  if (previews.has(plan)) return fail("fixHistory");
  return { ok: true, reason: "", items: group.items };
}

import { layoutCab, makeSpec, normalizeSpec } from "./cabinet.js";
import { hobCutout } from "./cabinet/appliances.js";
import { designChecks } from "./cabinet/design_checks.js";
import { itemVSpan, mkItem } from "./furniture_api.js";
import { canonicalPlacementItem, piecesInTheWay } from "./placement_resolver.js";
import { WORKTOP_OVERHANG } from "./cabinet/layout.js";

export function kitchenBlockers(items, existing) {
  if (!existing.length) return [];
  // A furniture probe with an id can register a definition during preview.
  const measured = item => canonicalPlacementItem(item, { itemVSpan: piece => itemVSpan({ ...piece, id: undefined }) });
  const scene = { items: existing.map(measured) };
  const hits = new Set(items.flatMap(item => piecesInTheWay(scene, measured(item)).map(hit => hit.itemId)));
  return existing.filter(item => hits.has(item.id));
}

export function placeKitchenItems(items, label, commit, history) {
  const token = history.beginHistoryTransaction(label);
  try {
    commit(items);
    history.commitHistoryTransaction(token, label);
    return true;
  } catch (error) {
    history.abortHistoryTransaction(token);
    if (!["INVALID_ITEM_POSITION", "PLACEMENT_GEOMETRY_CHANGED"].includes(error?.reason)) console.error(error);
    return false;
  }
}

// Keep each opening centred on its original cabinet when earlier widths change.
export function resizeKitchenRun(group, { count, width, height, depth }) {
  const first = group[0];
  const mixed = group.some(item => item.w !== first.w);
  const widths = Array.from({ length: count }, (_, i) => mixed && width === first.w && group[i] ? group[i].w : width);
  const holes = [];
  let before = 0, after = 0;
  const old = group.find(item => item.cab.worktopCutouts?.length)?.cab.worktopCutouts || [];
  for (const [i, item] of group.entries()) {
    if (i >= count && item.cab.cols.some(c => c.secs.some(s => s.t === "appl"))) return null;
    for (const hole of old) {
      const mid = (hole.x0 + hole.x1) / 2;
      if (mid < before || mid >= before + item.w) continue;
      if (i >= count) return null;
      const shift = after - before + (widths[i] - item.w) / 2;
      holes.push({ ...hole, x0: hole.x0 + shift, x1: hole.x1 + shift });
    }
    before += item.w;
    after += widths[i] || 0;
  }
  const span = widths.reduce((sum, w) => sum + w, 0);
  if (holes.some(h => h.x0 < 3 || h.x1 > span - 3 || h.z0 < -depth / 2 + 3 || h.z1 > depth / 2 - 3)) return null;
  const specs = [];
  before = 0;
  for (const [i, w] of widths.entries()) {
    const original = group[i]?.cab;
    const equipped = original?.cols.some(c => c.secs.some(s => s.t === "appl"));
    const prev = original || first.cab;
    const cab = equipped ? structuredClone(original) : makeSpec(prev.preset || "k_base_drawers", w, height, depth, prev);
    cab.top = prev.top ?? cab.top;
    cab.worktopCutouts = holes.map(h => ({ ...h }));
    if (equipped) {
      cab.dim = { w, h: height, d: depth };
      normalizeSpec(cab, w, height, depth);
      const layout = layoutCab({ cab, w, h: height, d: depth }, { before, span, first: !i, last: i === count - 1, n: count, i });
      if (designChecks(layout).some(c => c.level === "err" || c.level === "warn")) return null;
    }
    specs.push({ cab, w, before });
    before += w;
  }
  return specs;
}

function equip(item, kind) {
  const { cab: sp, w, d, h } = item;
  const col = sp.cols[0];
  if (kind === "sink") {
    col.secs = [{ t: "shelves", h: 70, n: 1 }];
  } else if (kind === "dish") {
    // A 45 cm floor bay needs room for both side panels and a divider.
    col.w = 45;
    col.fixed = true;
    col.door = { t: "none" };
    col.secs = [{ t: "appl", appl: "dish45", h: 70 }];
    sp.cols.push({ kind: "filler", w: w - 45 - 3 * sp.panel, door: { t: "none" }, secs: [{ t: "open", h: 70 }] });
  } else if (kind === "hob") {
    const full = h >= 90;
    sp.plinth = full ? Math.min(14, h - 84) : 10;
    col.door = { t: "none" };
    col.secs = [
      { t: "open", h: h - sp.plinth - sp.top - 3 * sp.panel - (full ? 59 : 45) },
      { t: "appl", appl: full ? "oven60" : "oven45", h: full ? 59 : 45, fixed: true },
    ];
  } else if (kind === "fridge") {
    sp.plinth = 14;
    col.secs = [{ t: "appl", appl: "fridgeInt178", h: 178 }];
  } else return;
  sp.auto = false;
  normalizeSpec(sp, w, h, d);
}

export function kitchenItems(plan, { x, z, rot, depth, height, wallFit = false }) {
  const angle = rot * Math.PI / 180;
  const ux = Math.cos(angle), uz = Math.sin(angle);
  const bases = [], holes = [], items = [];
  const fridge = plan.units.find(unit => unit.kind === "fridge");
  const start = plan.units.find(unit => unit.kind !== "fridge")?.x ?? 0;
  function create(unit, upper) {
    const { kind, w } = unit;
    const along = unit.x + w / 2;
    const back = upper ? (depth - 35) / 2 + (wallFit ? WORKTOP_OVERHANG : 0) : 0;
    const item = mkItem("cabsys", x + ux * along + uz * back, z + uz * along - ux * back, rot);
    item.w = w;
    item.d = upper ? 35 : depth;
    item.h = upper ? 72 : kind === "fridge" ? 196 : height;
    const preset = upper ? "k_upper" : kind === "fridge" ? "k_tall" : kind === "storage" ? "k_base_drawers" : "k_base_door";
    item.cab = makeSpec(preset, w, item.h, item.d);
    if (upper) {
      item.cab.elev = height + 54;
      const cols = item.cab.cols;
      if (fridge && fridge.x + fridge.w === unit.x) cols[0].door.hinge = "R";
      if (fridge && unit.x + w === fridge.x) cols.at(-1).door.hinge = "L";
    } else equip(item, kind);
    return item;
  }
  for (const unit of plan.units) {
    const item = create(unit, false);
    if (unit.kind !== "fridge") bases.push(item);
    const before = unit.x - start;
    if (unit.kind === "hob") holes.push(hobCutout("hob60", { run: { before }, w: unit.w, d: depth }));
    if (unit.kind === "sink") holes.push({ kind: "sink", x0: before + 5, x1: before + 55, z0: -20, z1: 20 });
    items.push(item);
  }
  for (const item of bases) item.cab.worktopCutouts = holes.map(h => ({ ...h }));
  if (plan.filler > 0 && plan.units.length) {
    const last = items.at(-1);
    const span = last.cab.top ? bases.reduce((sum, it) => sum + it.w, 0) : last.w;
    const w = span + plan.filler;
    last.cab.wallFit = { left: false, right: true, min: 0, spare: 0, rows: [{ y: 0, w }, { y: last.h, w }] };
  }
  return [...items, ...plan.uppers.map(u => create(u, true))];
}

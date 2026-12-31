/* The workshop checks fed from a built cabinet: shelf sag warnings, what a
   unit weighs for hanging, and its shape for delivery. The maths lives in
   shelf_sag.js, wall_hanging.js and delivery.js. */
import { shopT } from "../cabinet_shop_strings.js";
import { fmtLen, hebrewUnits } from "../display_units.js";
import { boardWeight, cutList, partSheet, sheetFor, stockRole } from "./hardware.js";
import { customBoard } from "./custom_boards.js";
import { LOAD_CLASSES, layoutSag, sagSettings } from "./shelf_sag.js";
import { sheetById, sheetsFor } from "../stock.js";

export const mm1 = v => (Math.round(v * 10) / 10).toFixed(1);

export function sagFixText(fix) {
  if (fix.kind === "thicker") return shopT("fixThicker", { t: fix.t * 10, d: mm1(fix.final) });
  if (fix.kind === "support") return shopT("fixSupport", { d: mm1(fix.final) });
  return shopT("fixStiffener", { r: fix.rail * 10, d: mm1(fix.final) });
}

// Catalogue variants share a product stem. For shop boards the supplier and
// product name identify the family, since their ids are opaque.
function sameProduct(a, b) {
  if (a.custom || b.custom) {
    const x = customBoard(a.id), y = customBoard(b.id);
    return !!x && !!y && x.name === y.name && x.supplier === y.supplier;
  }
  return a.id.replace(/_\d+$/, "") === b.id.replace(/_\d+$/, "");
}

function shelfStock(layout) {
  const { sp } = layout;
  const shelves = layout.parts.filter(p => p.role === "shelf" || p.role === "fixedShelf");
  if (!shelves.length || shelves.some(p => p.mat !== shelves[0].mat || p.k !== "box" ||
    Math.abs(Math.abs(p.y1 - p.y0) - sp.shelf) > 0.01)) return [];
  const role = stockRole(shelves[0].mat);
  if (role !== "carcass" && role !== "front") return [];
  const selected = sheetById(sp.stock?.shelf || sp.stock?.[role]);
  if (!selected?.use.includes(role) || selected.hand !== "board") return [];
  return sheetsFor(role).filter(s => s.hand === "board" && s.t <= 4 && sameProduct(selected, s) &&
    shelves.every(p => {
      const w = Math.abs(p.x1 - p.x0), d = Math.abs(p.z1 - p.z0);
      return (w <= s.l && d <= s.w) || (!s.grain && w <= s.w && d <= s.l);
    }));
}

export function cabinetSag(layout) {
  const { sp } = layout;
  const stock = shelfStock(layout);
  const rows = layoutSag(layout, (t, p) => partSheet(sp, p, t)?.id, stock.map(s => s.t));
  for (const row of rows) {
    const fix = row.fixes.find(f => f.kind === "thicker");
    if (!fix) continue;
    const sheet = stock.find(s => s.t === fix.t);
    Object.assign(fix, {
      id: `shelf:${row.col}:${row.span.toFixed(3)}:${row.depth.toFixed(3)}:${sheet.id}`,
      scope: "shelves of this cabinet",
      patch: { shelf: fix.t, stock: { shelf: sheet.id } },
      before: { t: sp.shelf, final: row.final, limit: row.limit },
      after: { t: fix.t, final: fix.final, limit: fix.limit },
    });
  }
  return rows;
}

export function sagWarnings(layout) {
  return cabinetSag(layout).filter(r => !r.ok).map(r => ({
    col: r.col >= 0 ? r.col : undefined,
    fixes: r.fixes.filter(f => f.patch),
    msg: shopT("sagMsg", { d: mm1(r.final), l: mm1(r.limit), s: hebrewUnits(fmtLen(r.span)), c: r.col + 1,
      f: r.fixes.map(sagFixText).join("; ") || shopT("fixNone") }),
  }));
}

/* Inputs for hangingLoad() from the unit itself. Hardware weight is taken as
   150 g a fitting, which is close enough against boards and contents. */
export function hangingInputs(item, layout, hardware) {
  const kg = r => boardWeight(r.area, r.sheet ? sheetById(r.sheet) : null);
  /* The run's first unit lists the whole slab; each unit carries only the
     stretch over itself. */
  const boards = cutList(item, layout).filter(r => r.role !== "worktop").reduce((sum, r) => sum + kg(r), 0)
    + (layout.sp.top > 0 ? boardWeight(item.w * (item.d + 3) / 10000, sheetFor(layout.sp, "top", layout.sp.top)) : 0);
  const shelfArea = layout.parts.filter(p => p.k === "box" && ["shelf", "fixedShelf", "bottom"].includes(p.role))
    .reduce((sum, p) => sum + Math.abs((p.x1 - p.x0) * (p.z1 - p.z0)) / 10000, 0);
  const drawers = layout.cols.reduce((n, c) => n + c.secs.reduce((m, s) => m + (s.drawers?.length || 0), 0), 0);
  return {
    boards, shelfArea, drawers, load: LOAD_CLASSES[sagSettings(layout.sp).load],
    hardware: hardware.reduce((n, r) => n + r.qty * 0.15, 0),
    rail: layout.hw.railLen || 0, height: item.h, depth: item.d,
  };
}

export function deliveryUnit(item, layout) {
  const sp = layout.sp;
  const tallest = sp.cols.reduce((a, c) => (c.secs.length > (a?.secs.length || 0) ? c : a), null);
  return {
    w: item.w, h: item.h, d: item.d, plinth: sp.plinth || 0,
    columns: sp.cols.map(c => c.w),
    // stored top-down or bottom-up does not matter to the nearest-middle cut
    sections: (tallest?.secs || []).map(s => s.h),
  };
}

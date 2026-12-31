/* Shelf deflection from the board itself: span, depth, thickness, material
   stiffness, shelf load and support. Pure; lengths in cm, loads in kg/m²,
   deflection in mm.

   Beam theory: w = k · q · L⁴ / (E · I), k = 5/384 on pins (simply supported)
   and 1/384 with both ends rigidly fixed. Wood-based boards creep, so the
   figure judged is the long-term one, w · (1 + ψ · kdef): kdef from EN 1995-1-1
   table 3.2 (service class 1), ψ = 0.8 for stored goods (EN 1990 category E).
   The limit is span / 200, the usual furniture and joinery serviceability
   criterion (the user can tighten it). E values are typical bending moduli for
   planning, not a certificate for one maker's board. */

export const BOARD_MATERIALS = {
  chipboard: { E: 2800, kdef: 2.25, dens: 650 },
  mdf: { E: 3000, kdef: 2.25, dens: 750 },
  veneered: { E: 3500, kdef: 2.25, dens: 760 },
  plywood: { E: 8000, kdef: 0.8, dens: 680 },
  compact: { E: 9000, kdef: 1, dens: 1400 },
  glass: { E: 70000, kdef: 0, dens: 2500 },
};
export const LOAD_CLASSES = { light: 25, medium: 50, heavy: 100 };
export const SUPPORTS = { pins: 5 / 384, fixed: 1 / 384 };
export const SAG_DEFAULTS = { load: "light", support: "pins", limit: 200 };
export const PSI_STORAGE = 0.8;
export const SAG_THICKNESSES = [1.8, 2.2, 2.5, 3, 3.8];
const G = 9.81;

export function materialOfSheet(sheetId) {
  const id = String(sheetId || "");
  if (id.startsWith("mdf")) return "mdf";
  if (id.startsWith("ven")) return "veneered";
  if (id.startsWith("ply")) return "plywood";
  if (id.startsWith("compact")) return "compact";
  if (id.startsWith("glass")) return "glass";
  return "chipboard";
}

export function sagSettings(sp) {
  const s = (sp && sp.sag) || {};
  return {
    load: LOAD_CLASSES[s.load] ? s.load : SAG_DEFAULTS.load,
    support: SUPPORTS[s.support] ? s.support : SAG_DEFAULTS.support,
    limit: s.limit >= 100 && s.limit <= 500 ? s.limit : SAG_DEFAULTS.limit,
  };
}

/* Second moment of area (mm⁴) of the shelf cross-section, optionally with a
   lipping/rail of height `rail` × width `railT` glued under its front edge. */
function inertia(depth, t, rail, railT) {
  if (!rail) return depth * t ** 3 / 12;
  const a1 = depth * t, a2 = railT * rail, y1 = t / 2, y2 = t + rail / 2;
  const y = (a1 * y1 + a2 * y2) / (a1 + a2);
  return depth * t ** 3 / 12 + a1 * (y - y1) ** 2 + railT * rail ** 3 / 12 + a2 * (y2 - y) ** 2;
}

/* o: {span, depth, t (cm), material, load (kg/m² or class), support, selfWeight,
   rail (cm), psi} → {instant, final, limit (mm), ok} */
export function shelfDeflection(o) {
  const m = BOARD_MATERIALS[o.material] || BOARD_MATERIALS.chipboard;
  const L = o.span * 10, depth = o.depth * 10, t = o.t * 10, rail = (o.rail || 0) * 10;
  const load = typeof o.load === "number" ? o.load : LOAD_CLASSES[o.load || SAG_DEFAULTS.load];
  const self = o.selfWeight === false ? 0 : m.dens * (o.t / 100);
  const q = (load + self) * G * (depth / 1000) / 1000; // N per mm of span
  const k = SUPPORTS[o.support] || SUPPORTS.pins;
  const instant = k * q * L ** 4 / (m.E * inertia(depth, t, rail, t));
  const final = instant * (1 + (o.psi ?? PSI_STORAGE) * m.kdef);
  const limit = L / (o.limit || SAG_DEFAULTS.limit);
  return { instant, final, limit, ok: final <= limit + 1e-9 };
}

/* Fixes that bring this shelf within its limit, cheapest change first. */
export function sagFixes(o, thicknesses = SAG_THICKNESSES) {
  const fixes = [];
  const thicker = thicknesses.find(t => t > o.t + 0.01 && shelfDeflection({ ...o, t }).ok);
  if (thicker) fixes.push({ kind: "thicker", t: thicker, ...shelfDeflection({ ...o, t: thicker }) });
  const half = shelfDeflection({ ...o, span: (o.span - o.t) / 2 });
  if (half.ok) fixes.push({ kind: "support", ...half });
  const rail = [3, 4, 5, 6].find(r => shelfDeflection({ ...o, rail: r }).ok);
  if (rail) fixes.push({ kind: "stiffener", rail, ...shelfDeflection({ ...o, rail }) });
  return fixes;
}

/* Every shelf board of a built layout that exceeds its limit, one entry per
   distinct size in a column. `sheetIdFor(thickness)` names the board stock. */
export function layoutSag(layout, sheetIdFor, thicknesses) {
  const sp = layout.sp, set = sagSettings(sp), seen = new Set(), out = [];
  for (const p of layout.parts) {
    if (p.k !== "box" || (p.role !== "shelf" && p.role !== "fixedShelf") || p.tilt) continue;
    const span = Math.abs(p.x1 - p.x0), depth = Math.abs(p.z1 - p.z0), t = Math.abs(p.y1 - p.y0);
    const mid = (p.x0 + p.x1) / 2;
    const col = (layout.cols || []).findIndex(c => mid >= c.x0 && mid <= c.x1);
    const sheet = sheetIdFor(t, p);
    const material = p.mat === "glass" || p.mat === "glazing" ? "glass" : materialOfSheet(sheet);
    const key = [col, span.toFixed(3), depth.toFixed(3), t.toFixed(3), material].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    const o = { span, depth, t, material, load: set.load, support: set.support, limit: set.limit };
    const r = shelfDeflection(o);
    const candidates = material === "glass" ? [] : thicknesses;
    out.push({ col, ...o, ...r, fixes: r.ok ? [] : sagFixes(o, candidates) });
  }
  return out;
}

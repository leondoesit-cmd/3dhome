/* The look of one piece while it is being chosen: which parts it offers, and
   what a choice for a part, or for the whole piece, changes.

   A piece keeps its look in three places: `tex` (one material over all of it),
   `materialOverrides` (a library material per part) and, on a designed
   cabinet, `texParts` (fronts, body, worktop). A part covers the whole-piece
   material, so choosing the whole piece clears the parts: otherwise the choice
   would be saved and nothing would be seen.

   Pure data: no DOM, no THREE. */
import { finishRole } from "./item_finishes.js";
import { isMaterialRef } from "./material_library.js";

const FIELDS = ["tex", "texScale", "texBump", "texTint", "texParts", "materialOverrides"];
export const WHOLE = "whole";
const part = (id, he, en, cats, own) => Object.freeze({ id, he, en, cats: Object.freeze(cats), own });
const WHOLE_PART = part(WHOLE, "כל הרהיט", "Whole piece", ["wood", "paint", "fabric", "stone", "metal"]);
const CABINET_WHOLE = part(WHOLE, "כל הארון", "Whole cabinet", ["wood", "paint", "stone", "metal"]);
const CABINET_PARTS = [
  part("cab:doors", "חזיתות", "Fronts", ["paint", "wood"], "doors"),
  part("cab:body", "גוף ומדפים", "Body and shelves", ["wood", "paint"], "body"),
  part("cab:top", "משטח עבודה", "Worktop", ["stone", "wood", "concrete"], "top"),
];
const cabinetPart = (id) => CABINET_PARTS.find((p) => p.id === id) || null;
const isCabinet = (it) => !!it.cab || it.type === "cabsys";

/** @param {{ id: string }[]} roles  the parts its model has (rolesOfItem)
    @param {{ fronts?: boolean, top?: boolean }} [has]  what a designed cabinet has */
export function partsOfLook(it, roles, has = {}) {
  if (isCabinet(it)) return [CABINET_WHOLE, ...CABINET_PARTS.filter((p) => p.own === "body" || (p.own === "top" ? has.top : has.fronts))];
  // a sofa is about its upholstery: one material over everything comes last
  return roles.length ? [...roles, WHOLE_PART] : [];
}

export function lookOf(it) {
  const look = {};
  for (const key of FIELDS) if (it[key] != null) look[key] = typeof it[key] === "object" ? { ...it[key] } : it[key];
  return look;
}

/** What a part shows now, or null for its own finish. */
export function finishOfPart(look, id) {
  if (id === WHOLE) return look.tex || null;
  const own = cabinetPart(id);
  return (own ? look.texParts?.[own.own] : look.materialOverrides?.[id]) || null;
}

/** A new look with `ref` on a part; null gives the part its own finish back.
    `more`: scale, relief and tint of a picture from the gallery. */
export function withFinish(look, id, ref, more = {}) {
  const next = { ...look, texParts: { ...look.texParts }, materialOverrides: { ...look.materialOverrides } }, own = cabinetPart(id);
  if (id === WHOLE) {
    for (const key of FIELDS) delete next[key];
    if (ref) {
      next.tex = ref;
      if (more.tint) next.texTint = more.tint;
    }
  } else if (own) {
    if (ref) next.texParts[own.own] = ref; else delete next.texParts[own.own];
  } else if (finishRole(id) && (!ref || isMaterialRef(ref))) {
    if (ref) next.materialOverrides[id] = ref; else delete next.materialOverrides[id];
  } else return look;
  if (ref && more.scale) next.texScale = more.scale;
  if (ref && more.bump != null) next.texBump = more.bump;
  for (const key of ["texParts", "materialOverrides"]) if (next[key] && !Object.keys(next[key]).length) delete next[key];
  // a library material has its own size; a stale one from an earlier picture would stretch it
  const pictures = [next.tex, ...Object.values(next.texParts || {})].filter(Boolean);
  if (ref && !more.scale && pictures.every(isMaterialRef)) delete next.texScale;
  if (!pictures.length) for (const key of ["texScale", "texBump", "texTint"]) delete next[key];
  return next;
}

/** Writes a look on an item. True when that changed it. */
export function putLook(it, look) {
  const before = JSON.stringify(lookOf(it));
  for (const key of FIELDS) {
    if (look[key] == null) delete it[key];
    else it[key] = typeof look[key] === "object" ? { ...look[key] } : look[key];
  }
  return JSON.stringify(lookOf(it)) !== before;
}

/** The choices of one window, in order, on another piece: only for the parts it has. */
export function withChoices(it, choices, parts) {
  const ids = new Set(parts.map((p) => p.id));
  return choices.reduce((look, c) => (ids.has(c.part) ? withFinish(look, c.part, c.ref, c.more) : look), lookOf(it));
}

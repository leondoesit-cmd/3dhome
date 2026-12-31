/* Finishes of one piece of furniture, part by part.

   The builders paint with shared source colours (js/state.js), and each of
   those stands for a part of the piece: its upholstery, its timber, its
   fronts, its worktop. A finish chosen for a part is saved on the item as
   materialOverrides[role] = "mat:<id>" and laid over the variant's own colour
   swaps while the model builds, so a shape variant keeps its shape and any
   part can take any library material.

   Pure data and maths: no DOM, no THREE. */
import { CAB, ISL, TOP, FABRIC, WOOD, BEDC, RUGC, STEEL, HANDLE } from "./state.js";
import { itemLookOnLoad } from "./item_look.js";
import { PAINT_SHEENS } from "./material_finishes.js";
import { isMaterialRef, materialFromRef } from "./material_library.js";
import { savedZones } from "./zone_spans.js";
import { savedFaces } from "./wall_face_finish.js";

const role = (id, he, en, cats, sources) => Object.freeze({ id, he, en, cats: Object.freeze(cats), sources: Object.freeze(sources) });
/* cats: the gallery categories that suit the part, best first. */
export const FINISH_ROLES = Object.freeze([
  role("fabric", "ריפוד", "Upholstery", ["fabric"], [FABRIC, 0xb4bdbd, 0xbf9670, 0xb48a66, 0x8a6a4c]),
  role("wood", "עץ", "Wood", ["wood", "paint", "stone", "metal"], [WOOD, 0x6f5535]),
  role("body", "גוף וחזיתות", "Body and fronts", ["paint", "wood"], [CAB, ISL]),
  role("top", "משטח", "Worktop", ["stone", "wood", "concrete"], [TOP]),
  role("metal", "פרזול ומתכת", "Handles and metal", ["metal", "paint"],
    [HANDLE, 0xc6cccf, 0xb08d4a, 0x2b2f33, 0x33383c, 0x2d3338, 0x42474a, 0x8a857c, 0x55504a]),
  role("casing", "גוף המכשיר", "Appliance casing", ["metal", "paint"], [STEEL, 0xbcc3c7, 0xe8ebed, 0xdfe3e5, 0x9aa2a8, 0xd7dadd]),
  role("bedding", "מצעים", "Bedding", ["fabric"], [BEDC]),
  role("rug", "שטיח", "Rug", ["fabric"], [RUGC]),
]);
const BY_ID = new Map(FINISH_ROLES.map((r) => [r.id, r]));
export function finishRole(id) {
  return BY_ID.get(id) || null;
}

/** The roles whose source colours a build used (see recordSourceColors). */
export function rolesForColors(colors) {
  const seen = new Set(colors);
  return FINISH_ROLES.filter((r) => r.sources.some((c) => seen.has(c)));
}

/** Only known roles with known materials, or undefined when none are set. */
export function cleanFinishes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const [id, ref] of Object.entries(value)) if (BY_ID.has(id) && isMaterialRef(ref)) out[id] = ref;
  return Object.keys(out).length ? out : undefined;
}

/** Colour-swap entries (setSkin) for an item's chosen finishes, or null. */
export function finishSwaps(overrides) {
  const chosen = cleanFinishes(overrides);
  if (!chosen) return null;
  const swap = {};
  for (const [id, ref] of Object.entries(chosen)) {
    const entry = materialFromRef(ref);
    const to = { tex: ref, rough: (entry.rough[0] + entry.rough[1]) / 2, metal: entry.metal };
    if (entry.color != null) to.col = entry.color;
    for (const source of BY_ID.get(id).sources) swap[source] = to;
  }
  return swap;
}

/* The finish fields of a saved item. The loader rebuilds items from a list of
   known fields, and these were not on it: a texture put on a sofa was gone
   after the project was reopened. */
export function savedItemFinish(it) {
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined);
  const text = (v) => (typeof v === "string" && v ? v : undefined);
  const texParts = it.texParts && typeof it.texParts === "object" && !Array.isArray(it.texParts) ? it.texParts : null;
  const parts = texParts && Object.fromEntries(["doors", "body", "top"].filter((k) => text(texParts[k])).map((k) => [k, texParts[k]]));
  const out = {
    tex: text(it.tex), texScale: num(it.texScale) || undefined, texBump: num(it.texBump),
    texTint: /^#[0-9a-f]{6}$/i.test(it.texTint || "") ? it.texTint : undefined,
    texParts: parts && Object.keys(parts).length ? parts : undefined,
  };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return { ...out, ...itemLookOnLoad(it) };
}


/** The same for a wall: the scale and depth of its texture, its paint sheen,
    and the finish zones on its faces. */
export function savedWallFinish(w) {
  const out = {};
  if (Number.isFinite(w.texScale) && w.texScale > 0) out.texScale = w.texScale;
  if (Number.isFinite(w.texBump) && w.texBump >= 0) out.texBump = w.texBump;
  if (PAINT_SHEENS.some((s) => s.id === w.sheen)) out.sheen = w.sheen;
  Object.assign(out, savedFaces(w));
  const zones = savedZones(w.finishZones);
  if (zones) out.finishZones = zones;
  return out;
}

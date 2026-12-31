/* ==========================================================================
   DERIVED FINISHES (material_finishes.js)
   --------------------------------------------------------------------------
   Coloured finishes made from the baked library maps instead of new image
   files: each entry names the baked set it borrows (`base`), the sRGB colour
   it should end up as, and its own scale, roughness and metalness. The 3D side
   recolours the maps with uniforms, so a hundred finishes share the textures
   and shader programs of about ten.

   A finish is saved like any library material ("mat:<id>"). Pure data plus
   the colour maths: no DOM, no THREE.

   color   the finish's average colour (sRGB hex), as sampled from a real chip
   keep    how much of the base's own hue variation survives the recolour (0..1)
   grain   which image axis the grain runs along: "u" | "v" (absent: none)
   ========================================================================== */

/* Average sRGB colour of the baked base maps (measured from the 1k files; the
   neutral detail maps are all baked to the same level). */
const NEUTRAL = [226, 226, 226];
const BASE_MEAN = {
  floor_wood: [201, 175, 143],
  floor_parquet: [180, 141, 94],
  floor_tiles: [190, 188, 184],
};
export function baseMean(id) {
  return BASE_MEAN[id] || NEUTRAL;
}

export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hexLinear = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => srgbToLinear(v / 255));
const LUMA = [0.2126, 0.7152, 0.0722];
const luma = (c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** Brightest a painted or woven surface gets: bright interior white. */
export const PEAK_REFLECTANCE = 0.85;

/**
 * Linear RGB factor that turns the base map's average into `hex`:
 * out = mix(luminance, texel, keep) * tint. Peak reflectance is limited to
 * interior white, keeping the hue (a metal's base colour is its reflection,
 * so it is not limited).
 */
export function finishTint(hex, baseId, keep = 0, metal = 0) {
  const target = hexLinear(hex), mean = baseMean(baseId).map((v) => srgbToLinear(v / 255)), grey = luma(mean);
  const peak = Math.max(...target), limit = metal > 0 || peak <= PEAK_REFLECTANCE ? 1 : PEAK_REFLECTANCE / peak;
  return target.map((t, i) => (t * limit) / Math.max(0.01, grey + (mean[i] - grey) * keep));
}

/* id suffix, name he, name en, colour, search words */
const rows = (prefix, spec, list) => list.map(([id, he, en, color, tags = ""]) => {
  const words = (en + " " + he + " " + (spec.words || "") + " " + tags).toLowerCase().split(/\s+/).filter(Boolean);
  return Object.freeze({
    id: "fx_" + prefix + "_" + id, group: "finish", legacy: null, subject: en, cat: spec.cat,
    base: spec.base, color, keep: spec.keep || 0, grain: spec.grain, sizeCm: spec.sizeCm,
    rough: Object.freeze(spec.rough), metal: spec.metal || 0, kind: spec.kind || "opaque", tint: true,
    surface: spec.surface, name: Object.freeze({ he: (spec.he || "") + he, en: en + (spec.en || "") }),
    tags: Object.freeze([...new Set(words)]),
  });
});

const VENEER = { cat: "wood", base: "detail_oak", sizeCm: 80, rough: [0.42, 0.62], grain: "u", keep: 0, surface: "furniture", words: "wood veneer עץ פורניר" };
const PLANK = { cat: "wood", base: "floor_wood", sizeCm: 200, rough: [0.45, 0.68], grain: "v", keep: 0.45, surface: "floor", he: "קורות ", en: " planks", words: "wood floor parquet עץ רצפה פרקט" };
const HERRING = { ...PLANK, base: "floor_parquet", sizeCm: 120, he: "אדרת דג ", en: " herringbone" };
const LACQUER = { cat: "paint", base: "detail_lacquer", sizeCm: 60, rough: [0.48, 0.62], surface: "furniture", he: "לכה מט ", en: " matt lacquer", words: "paint lacquer צבע לכה" };
const GLOSS = { ...LACQUER, rough: [0.06, 0.14], kind: "clearcoat", he: "לכה מבריקה ", en: " gloss lacquer" };
const MINERAL = { cat: "concrete", base: "detail_plaster", sizeCm: 180, rough: [0.82, 0.95], surface: "wall", he: "טיח מינרלי ", en: " mineral plaster", words: "limewash plaster wall טיח קיר סיד" };
const LINEN = { cat: "fabric", base: "detail_linen", sizeCm: 12, rough: [0.88, 1], kind: "fabric", surface: "furniture", he: "פשתן ", en: " linen", words: "fabric בד" };
const BOUCLE = { ...LINEN, base: "detail_boucle", sizeCm: 16, he: "בוקלה ", en: " bouclé", words: "fabric boucle בד" };
const VELVET = { ...LINEN, base: "detail_velvet", sizeCm: 60, rough: [0.6, 0.8], he: "קטיפה ", en: " velvet", words: "fabric בד" };
const LEATHER = { ...LINEN, base: "detail_leather", sizeCm: 24, rough: [0.36, 0.55], he: "עור ", en: " leather" , words: "aniline" };
const METAL = { cat: "metal", base: "detail_brushed", sizeCm: 25, rough: [0.25, 0.4], metal: 1, kind: "metal", grain: "u", surface: "furniture", words: "metal מתכת" };
const POLISHED = { ...METAL, rough: [0.06, 0.12] };
const MARBLE = { cat: "stone", base: "detail_marble", sizeCm: 140, rough: [0.1, 0.22], kind: "polished", surface: "any", words: "stone marble אבן שיש" };
const QUARTZ = { ...MARBLE, base: "detail_quartz", sizeCm: 60, rough: [0.18, 0.34], he: "קוורץ ", en: " quartz", words: "stone worktop אבן משטח" };
const TILE30 = { cat: "tiles", base: "floor_tiles", sizeCm: 120, rough: [0.3, 0.48], keep: 0.3, surface: "any", words: "tile ceramic אריח קרמיקה" };
const TILE60 = { ...TILE30, sizeCm: 240, rough: [0.35, 0.5] };
const TILE10 = { ...TILE30, sizeCm: 40, rough: [0.08, 0.2], kind: "clearcoat", words: "tile glazed square kitchen bathroom אריח קרמיקה מזוגג" };

export const FINISHES = Object.freeze([
  ...rows("veneer", VENEER, [
    ["white_oak", "אלון לבן", "White oak", 0xd9c5a2],
    ["natural_oak", "אלון טבעי", "Natural oak veneer", 0xc9a878],
    ["honey_oak", "אלון דבש", "Honey oak", 0xbd8a50],
    ["smoked_oak", "אלון מעושן", "Smoked oak", 0x6d523b],
    ["limed_oak", "אלון מסויד", "Limed oak", 0xcfc6b6],
    ["ash", "מילה", "Ash", 0xdfd1b8],
    ["birch", "ליבנה", "Birch", 0xe0cba4],
    ["beech", "אשור", "Beech", 0xd2a884],
    ["maple", "אדר", "Maple", 0xe2caa1],
    ["cherry", "דובדבן", "Cherry", 0xa3643f],
    ["walnut", "אגוז אמריקאי", "American walnut", 0x6f4c34],
    ["light_walnut", "אגוז בהיר", "European walnut", 0x927052],
    ["teak", "טיק", "Teak", 0xa57440],
    ["iroko", "אירוקו", "Iroko", 0x97663a],
    ["mahogany", "מהגוני", "Mahogany", 0x72382b],
    ["rosewood", "סיסם", "Rosewood", 0x54302a],
    ["wenge", "ונגה", "Wenge", 0x3d2d25],
    ["black_ash", "מילה שחורה", "Black-stained ash", 0x2b2826],
    ["driftwood", "עץ סחף אפור", "Driftwood grey", 0xa49b8d],
  ]),
  ...rows("plank", PLANK, [
    ["whitewash", "מולבנות", "Whitewashed oak", 0xdad0c0],
    ["greige", "אפור בז׳", "Greige oak", 0xb4a692],
    ["honey", "דבש", "Honey oak", 0xc2935c],
    ["smoked", "אלון מעושן", "Smoked oak", 0x7c6048],
    ["walnut", "אגוז", "Walnut", 0x694a35],
    ["espresso", "אספרסו", "Espresso oak", 0x4a372b],
    ["driftwood", "עץ סחף", "Driftwood", 0x9b958b],
    ["ebonised", "שחורות", "Ebonised oak", 0x37322e],
  ]),
  ...rows("herring", HERRING, [
    ["pale", "אלון בהיר", "Pale oak", 0xd5c09e],
    ["greige", "אפור בז׳", "Greige", 0xaa9c89],
    ["smoked", "אלון מעושן", "Smoked oak", 0x735740],
    ["walnut", "אגוז", "Walnut", 0x5f4331],
  ]),
  ...rows("lacquer", LACQUER, [
    ["chalk", "לבן גיר", "Chalk white", 0xf1eee6],
    ["ivory", "שנהב", "Ivory", 0xe9dfca],
    ["butter", "חמאה", "Butter yellow", 0xe8d6a0],
    ["greige", "גרייז׳", "Greige", 0xc8beae],
    ["mushroom", "פטרייה", "Mushroom", 0xa79a8a],
    ["clay", "חימר", "Clay", 0xb98d74],
    ["blush", "ורדרד", "Blush", 0xdcbfb2],
    ["terracotta", "טרקוטה", "Terracotta", 0xb2674b],
    ["oxblood", "דם שור", "Oxblood", 0x5f2c2a],
    ["mustard", "חרדל", "Mustard", 0xc59b42],
    ["sage", "מרווה", "Sage", 0x9ba78f],
    ["eucalyptus", "אקליפטוס", "Eucalyptus", 0x7b8f82],
    ["olive", "זית", "Olive", 0x74734f],
    ["forest", "ירוק יער", "Forest green", 0x30493b],
    ["mist", "תכלת ערפל", "Mist blue", 0xb5c3c8],
    ["dusty_blue", "כחול מאובק", "Dusty blue", 0x8a9dad],
    ["petrol", "פטרול", "Petrol", 0x2b535d],
    ["navy", "נייבי", "Navy", 0x28374d],
    ["aubergine", "חציל", "Aubergine", 0x473340],
    ["cement", "מלט", "Cement grey", 0x9a9994],
    ["charcoal", "פחם", "Charcoal", 0x3d3f41],
    ["soft_black", "שחור רך", "Soft black", 0x232425],
  ]),
  ...rows("gloss", GLOSS, [
    ["white", "לבן", "White", 0xf4f3ef],
    ["cream", "קרם", "Cream", 0xeae1cf],
    ["grey", "אפור", "Grey", 0x9b9d9d],
    ["red", "אדום", "Red", 0x8f2424],
    ["navy", "נייבי", "Navy", 0x22314a],
    ["green", "ירוק בקבוק", "Bottle green", 0x1f4033],
    ["black", "שחור פסנתר", "Piano black", 0x161718],
  ]),
  ...rows("mineral", MINERAL, [
    ["chalk", "לבן גיר", "Chalk", 0xeeeae1],
    ["sand", "חול", "Sand", 0xdccdb3],
    ["oat", "שיבולת", "Oat", 0xcfc3b0],
    ["clay", "חימר", "Clay", 0xc49c82],
    ["terracotta", "טרקוטה", "Terracotta", 0xb87556],
    ["ochre", "אוכרה", "Ochre", 0xc9a25f],
    ["blush", "ורדרד", "Blush", 0xdfc6b9],
    ["sage", "מרווה", "Sage", 0xa9b29d],
    ["sea", "ים", "Sea mist", 0xafc0c0],
    ["slate", "צפחה", "Slate", 0x6d7478],
    ["umber", "אומבר", "Umber", 0x7b6656],
  ]),
  ...rows("linen", LINEN, [
    ["ivory", "שנהב", "Ivory", 0xebe4d6],
    ["oat", "שיבולת", "Oat", 0xd3c7b1],
    ["stone", "אבן", "Stone", 0xb3aa9b],
    ["dove", "אפור יונה", "Dove grey", 0xb9bbba],
    ["charcoal", "פחם", "Charcoal", 0x46494b],
    ["sage", "מרווה", "Sage", 0x97a28a],
    ["olive", "זית", "Olive", 0x6f7050],
    ["dusty_blue", "כחול מאובק", "Dusty blue", 0x8397a8],
    ["indigo", "אינדיגו", "Indigo", 0x35435e],
    ["rust", "חלודה", "Rust", 0xa65b3c],
    ["blush", "ורדרד", "Blush", 0xd9b9ab],
    ["mustard", "חרדל", "Mustard", 0xc0953f],
  ]),
  ...rows("boucle", BOUCLE, [
    ["ivory", "שנהב", "Ivory", 0xefe9dc],
    ["camel", "גמל", "Camel", 0xb58c5f],
    ["mocha", "מוקה", "Mocha", 0x86705d],
    ["grey", "אפור", "Pebble grey", 0xa7a6a1],
    ["forest", "ירוק יער", "Forest", 0x3f5546],
  ]),
  ...rows("velvet", VELVET, [
    ["emerald", "אמרלד", "Emerald", 0x215b47],
    ["petrol", "פטרול", "Petrol", 0x21505b],
    ["midnight", "כחול לילה", "Midnight", 0x27344e],
    ["rust", "חלודה", "Rust", 0x9b4d2f],
    ["ochre", "אוכרה", "Ochre", 0xb88a34],
    ["rose", "ורד עתיק", "Old rose", 0xbb8a83],
    ["burgundy", "בורדו", "Burgundy", 0x5d222e],
    ["taupe", "טאופ", "Taupe", 0x8a7c70],
  ]),
  ...rows("leather", LEATHER, [
    ["cream", "קרם", "Cream", 0xdccfb7],
    ["tan", "טבעי", "Tan", 0xa66d40],
    ["cognac", "קוניאק", "Cognac", 0x8b4d29],
    ["chocolate", "שוקולד", "Chocolate", 0x4c3226],
    ["oxblood", "דם שור", "Oxblood", 0x572422],
    ["olive", "זית", "Olive", 0x5c5a3d],
    ["stone", "אבן", "Stone", 0x9b948a],
    ["black", "שחור", "Black", 0x272524],
  ]),
  ...rows("metal", METAL, [
    ["steel", "נירוסטה מוברשת", "Brushed stainless steel", 0xc4c5c4, "steel"],
    ["nickel", "ניקל סאטן", "Satin nickel", 0xc2b8a8],
    ["brass", "פליז מוברש", "Brushed brass", 0xd2ae68, "gold"],
    ["champagne", "שמפניה", "Champagne", 0xd8c5a3, "gold"],
    ["copper", "נחושת מוברשת", "Brushed copper", 0xcf8d6b],
    ["bronze", "ברונזה", "Dark bronze", 0x66503c],
    ["gunmetal", "אפור תותח", "Gunmetal", 0x63676b],
    ["black_steel", "פלדה שחורה", "Blackened steel", 0x35373a, "steel"],
  ]),
  ...rows("polished", POLISHED, [
    ["chrome", "כרום", "Chrome", 0xd6d8da],
    ["gold", "פליז מלוטש", "Polished brass", 0xe0bb70, "gold"],
    ["copper", "נחושת מלוטשת", "Polished copper", 0xdc9a78],
  ]),
  ...rows("marble", MARBLE, [
    ["bianco", "ביאנקו", "Bianco", 0xeeece7],
    ["marfil", "קרמה מרפיל", "Crema Marfil", 0xe5d5ba],
    ["rosa", "רוזה", "Rosa", 0xdcbaac],
    ["verde", "ורדה", "Verde", 0x5b7262],
    ["pietra", "פייטרה אפור", "Pietra grey", 0x716d68],
    ["rosso", "רוסו", "Rosso", 0x7d4238],
  ]),
  ...rows("quartz", QUARTZ, [
    ["snow", "שלג", "Snow", 0xf1f0ec],
    ["sand", "חול", "Sand", 0xd9ccb6],
    ["concrete", "בטון", "Concrete", 0xa3a19b],
    ["sage", "מרווה", "Sage", 0xa4ab9b],
    ["anthracite", "אנתרציט", "Anthracite", 0x404244],
  ]),
  ...rows("tile30", TILE30, [
    ["white", "אריח 30 לבן", "White 30 cm tile", 0xe6e4df],
    ["terracotta", "אריח 30 טרקוטה", "Terracotta 30 cm tile", 0xbb7552],
    ["olive", "אריח 30 זית", "Olive 30 cm tile", 0x81825f],
    ["charcoal", "אריח 30 פחם", "Charcoal 30 cm tile", 0x4a4c4e],
  ]),
  ...rows("tile60", TILE60, [
    ["ivory", "אריח 60 שנהב", "Ivory 60 cm tile", 0xe2dac9],
    ["sand", "אריח 60 חול", "Sand 60 cm tile", 0xcbbda3],
    ["greige", "אריח 60 גרייז׳", "Greige 60 cm tile", 0xaba294],
    ["anthracite", "אריח 60 אנתרציט", "Anthracite 60 cm tile", 0x505255],
  ]),
  ...rows("tile10", TILE10, [
    ["white", "אריח 10 לבן מזוגג", "White glazed 10 cm tile", 0xf0eee8],
    ["sage", "אריח 10 מרווה מזוגג", "Sage glazed 10 cm tile", 0x9fae98],
    ["bottle", "אריח 10 ירוק בקבוק מזוגג", "Bottle green glazed 10 cm tile", 0x2d5143],
    ["ink", "אריח 10 דיו מזוגג", "Ink blue glazed 10 cm tile", 0x2f4560],
    ["blush", "אריח 10 ורדרד מזוגג", "Blush glazed 10 cm tile", 0xd9b7a9],
    ["black", "אריח 10 שחור מזוגג", "Black glazed 10 cm tile", 0x262829],
  ]),
]);

/** Paint sheen levels: the roughness of the dried film. */
export const PAINT_SHEENS = Object.freeze([
  Object.freeze({ id: "matt", he: "מט", en: "Matt", rough: 0.92 }),
  Object.freeze({ id: "eggshell", he: "קליפת ביצה", en: "Eggshell", rough: 0.68 }),
  Object.freeze({ id: "satin", he: "סאטן", en: "Satin", rough: 0.46 }),
  Object.freeze({ id: "gloss", he: "מבריק", en: "Gloss", rough: 0.2 }),
]);
export function paintRoughness(sheen) {
  const found = PAINT_SHEENS.find((s) => s.id === sheen);
  return found ? found.rough : 0.9;
}

/* Interior wall colours, grouped the way a paint card is. */
const P = (id, he, en, color) => Object.freeze({ id, he, en, color });
export const PAINT_COLLECTIONS = Object.freeze([
  { id: "whites", he: "לבנים ושמנת", en: "Whites and creams", colors: [
    P("chalk", "גיר", "Chalk", 0xf3f0e9), P("gallery", "גלריה", "Gallery", 0xf4f4f1), P("linen", "פשתן", "Linen", 0xefe8da),
    P("almond", "שקד", "Almond", 0xeadfcb), P("parchment", "קלף", "Parchment", 0xe6dcc3), P("shell", "צדף", "Shell", 0xefe3d8)] },
  { id: "neutrals", he: "ניטרליים חמים", en: "Warm neutrals", colors: [
    P("oat", "שיבולת", "Oat", 0xd9cdb9), P("greige", "גרייז׳", "Greige", 0xcbc2b4), P("mushroom", "פטרייה", "Mushroom", 0xb5a898),
    P("taupe", "טאופ", "Taupe", 0x9a8b7c), P("fawn", "עופר", "Fawn", 0xc6ab8d), P("mocha", "מוקה", "Mocha", 0x7d6857)] },
  { id: "greys", he: "אפורים", en: "Greys", colors: [
    P("cloud", "ענן", "Cloud", 0xdfe0de), P("dove", "יונה", "Dove", 0xc3c5c4), P("pebble", "חלוק", "Pebble", 0xa6a7a4),
    P("steel", "פלדה", "Steel", 0x7f868b), P("graphite", "גרפיט", "Graphite", 0x4d5154), P("ink", "דיו", "Ink", 0x2c3033)] },
  { id: "greens", he: "ירוקים", en: "Greens", colors: [
    P("celadon", "סלדון", "Celadon", 0xcdd6c6), P("sage", "מרווה", "Sage", 0xaab59f), P("eucalyptus", "אקליפטוס", "Eucalyptus", 0x8a9d8f),
    P("olive", "זית", "Olive", 0x7f8060), P("moss", "אזוב", "Moss", 0x5d6a4b), P("forest", "יער", "Forest", 0x33493c)] },
  { id: "blues", he: "כחולים", en: "Blues", colors: [
    P("mist", "ערפל", "Mist", 0xd3dee0), P("duckegg", "ביצת ברווז", "Duck egg", 0xb9cbc9), P("dusty", "כחול מאובק", "Dusty blue", 0x93a7b6),
    P("denim", "ג׳ינס", "Denim", 0x5f7a92), P("petrol", "פטרול", "Petrol", 0x2f5560), P("navy", "נייבי", "Navy", 0x2b394e)] },
  { id: "earth", he: "אדמה וחמים", en: "Earth and warm", colors: [
    P("blush", "ורדרד", "Blush", 0xe5cdc1), P("plaster", "טיח ורוד", "Plaster pink", 0xd3ab99), P("clay", "חימר", "Clay", 0xbd8f76),
    P("terracotta", "טרקוטה", "Terracotta", 0xb36f52), P("ochre", "אוכרה", "Ochre", 0xcda55c), P("oxblood", "דם שור", "Oxblood", 0x63302d)] },
].map((c) => Object.freeze({ ...c, colors: Object.freeze(c.colors) })));

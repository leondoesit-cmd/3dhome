/* The estimate's editable rates and assumptions, kept on the project
   (S.workspace.estimate) so they save, load and undo with it. */
export const CURRENCIES = Object.freeze({ ILS: "₪", USD: "$", EUR: "€", GBP: "£" });
// rough starting conversions from shekels; the field is editable
export const DEFAULT_FX = Object.freeze({ ILS: 1, USD: 0.27, EUR: 0.25, GBP: 0.22 });
export const FLOOR_FAMILIES = Object.freeze({
  tile: ["tiles", "porcelain", "mosaic", "hexTile", "checker", "terrazzo", "balcony", "pavers"],
  stone: ["marble", "marbleDark", "granite", "slate", "brick", "pebble"],
  wood: ["wood", "darkwood", "parquet", "deck", "laminate"],
  resilient: ["carpet", "carpetGrey", "vinyl", "epoxy"],
  concrete: ["concrete"],
});
export const floorFamily = (finish) => Object.keys(FLOOR_FAMILIES).find((f) => FLOOR_FAMILIES[f].includes(finish)) || "tile";

export const DEFAULT_SETTINGS = Object.freeze({
  currency: "ILS", fx: 1, coats: 2, coverage: 10, paintCeiling: true, tileW: 60, tileD: 60,
  waste: Object.freeze({ tile: 10, stone: 12, wood: 7, resilient: 5, concrete: 3, wallTile: 10 }),
  rates: Object.freeze({
    wallNew: 350, wallDemolish: 90, floor_tile: 220, floor_stone: 450, floor_wood: 260, floor_resilient: 110,
    floor_concrete: 150, wallTile: 240, paintLitre: 35, paintLabour: 25, skirting: 35, door: 1800, window: 900,
    cornice: 45, cladding: 320, dropCeiling: 190, ceilingFinish: 260, slats: 650, beams: 220, led: 95,
  }),
  daylight: Object.freeze({ outsideAngle: 0, glazedDoors: true }),
});

const number = (value, fallback, min = 0, max = 1e7) => {
  const n = Number(value);
  return value !== "" && value != null && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};
const group = (saved, base) => Object.fromEntries(Object.keys(base).map((k) => [k, number(saved?.[k], base[k])]));

/* The saved settings over the defaults; anything unusable falls back. */
export function estimateSettings(state) {
  const saved = state?.workspace?.estimate || {}, d = DEFAULT_SETTINGS;
  const currency = Object.hasOwn(CURRENCIES, saved.currency) ? saved.currency : d.currency;
  return {
    currency, fx: number(saved.fx, DEFAULT_FX[currency], 1e-4, 1e4),
    coats: number(saved.coats, d.coats, 1, 10), coverage: number(saved.coverage, d.coverage, 0.5, 100),
    paintCeiling: typeof saved.paintCeiling === "boolean" ? saved.paintCeiling : d.paintCeiling,
    tileW: number(saved.tileW, d.tileW, 1, 1000), tileD: number(saved.tileD, d.tileD, 1, 1000),
    waste: group(saved.waste, d.waste), rates: group(saved.rates, d.rates),
    daylight: {
      outsideAngle: number(saved.daylight?.outsideAngle, d.daylight.outsideAngle, 0, 80),
      glazedDoors: saved.daylight?.glazedDoors !== false,
    },
  };
}

/* Settings after picking another currency: typed rates keep their value in the
   new money. */
export function withCurrency(settings, currency) {
  if (!Object.hasOwn(CURRENCIES, currency) || currency === settings.currency) return settings;
  const factor = DEFAULT_FX[currency] / DEFAULT_FX[settings.currency];
  return {
    ...settings, currency, fx: DEFAULT_FX[currency],
    rates: Object.fromEntries(Object.entries(settings.rates).map(([k, v]) => [k, Math.round(v * factor * 100) / 100])),
  };
}

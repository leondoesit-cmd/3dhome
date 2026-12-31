import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage = { getItem: key => key === "home3d_lang" ? "he" : null };
const { t } = await import("../js/i18n.js");
const { hebrewUnits } = await import("../js/display_units.js");

test("C53. Literal names and identifiers survive Hebrew interpolation", () => {
  for (const name of ["2m", "35 cm", "10mm"]) {
    assert.equal(t("f_roomCreated", { name }), "נוצר חדר: " + name);
  }
  assert.equal(t("f_fitcab_done", { w: "2m" }), "הארון הותאם: רוחב 2 מ׳");
  assert.equal(t("wd_thickLimits", { min: "5 cm", max: "25 cm" }),
    "עובי הקיר בסוג הזה: בין 5 ס״מ ל־25 ס״מ.");
});

test("C53. Every measurement gets its own unit without changing other words", () => {
  const text = "1 cm × 2cm, 3 mm × 4mm, 5 m × 6m";
  assert.equal(hebrewUnits(text), "1 ס״מ × 2 ס״מ, 3 מ״מ × 4 מ״מ, 5 מ׳ × 6 מ׳");
  assert.equal(hebrewUnits("room 5m"), "room 5 מ׳");
  assert.equal(hebrewUnits(text, "en"), text);
});

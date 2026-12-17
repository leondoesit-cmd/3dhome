// Areas printed on a plan sheet — the apartment's stated area ("שטח דירה
// 87 מ"ר") — read from pdf.js text runs. Used by the vector recognizer to
// check and find the drawing scale (vector_plan.js) and by tools/plan_triage.
import { parseArea } from "./room_scale.js";

const APARTMENT_WORDS = /דירה|שטח\s*(?:ה?דירה|עיקרי|כולל|ברוטו|נטו)?|עיקרי|ברוטו|נטו|apartment|unit|total/i;
const OTHER_WORDS = /מרפס|גינ|חצר|מחסן|חני|גג|ממ"?ד|ממ״ד|balcon|terrace|garden|storage|parking|roof/i;

/** All text items in content order, joined, with "מ " ר" style splits healed. */
export function textStream(texts) {
  return texts.map((t) => t.str || "").filter((s) => s.trim()).join(" ")
    .replace(/מ\s*["״'׳]\s*ר/g, 'מ"ר').replace(/\s+/g, " ");
}

const NUM = "(\\d{2,3}(?:[.,]\\d{1,2})?)";
const APARTMENT_AFTER = new RegExp(`שטח\\s*(?:ה)?דירה(?!\\s*(?:מרפס|גינ))[^\\d]{0,14}${NUM}`);
const APARTMENT_BEFORE = new RegExp(`${NUM}\\s*מ"ר[^\\d]{0,8}שטח\\s*(?:ה)?דירה`);
// "Apartment area: approx. 144 sqm"
const APARTMENT_EN = new RegExp(`apartment\\s+area[^\\d]{0,20}${NUM}\\s*(?:sqm|sq\\.?\\s*m|m²|m2)`, "i");
// a table row: the label alone in one cell, the value in the next
const TABLE_LABEL = /^\s*(?:apartment\s+area|שטח\s*(?:ה)?דירה)\s*,?\s*(?:sqm|m²|m2|מ"ר|מ״ר)?\s*$/i;

/** The number on the same row as a table's apartment-area label, or null. */
function tableArea(texts) {
  for (const label of texts) {
    if (!label.str || !TABLE_LABEL.test(label.str)) continue;
    let best = null;
    for (const t of texts) {
      const m = /^\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*$/.exec(t.str || "");
      if (!m || Math.abs(t.y - label.y) > 0.6 * (label.size || 8)) continue;
      const v = Number(m[1].replace(",", ".")), dx = Math.abs(t.x - label.x);
      if (v >= 25 && v <= 400 && (!best || dx < best.dx)) best = { v, dx };
    }
    if (best) return best.v;
  }
  return null;
}

/**
 * Areas printed on the sheet, m². pdf.js splits Hebrew labels into pieces
 * ("שטח דירה" | "110.8" | "מ" | '"' | "ר"), so the apartment area is read
 * from the joined text stream: the number right after "שטח דירה" (or right
 * before it, for right-to-left extraction order). Every other "N מ"ר" is
 * kept in `all`. Returns { apartment, others, all }.
 */
export function statedAreas(texts) {
  const stream = textStream(texts);
  const all = [...stream.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:מ"ר|m²|m2)/g)].map((m) => Number(m[1].replace(",", ".")));
  const m = APARTMENT_AFTER.exec(stream) || APARTMENT_BEFORE.exec(stream) || APARTMENT_EN.exec(stream);
  let apartment = m ? Number(m[1].replace(",", ".")) : tableArea(texts);
  if (apartment !== null && (apartment < 25 || apartment > 400)) apartment = null;
  if (apartment === null) {
    // single strings that carry both the label and the value ("Apartment 98 m²")
    for (const t of texts) {
      const cm2 = t.str && parseArea(t.str);
      if (cm2 && APARTMENT_WORDS.test(t.str) && !OTHER_WORDS.test(t.str) && cm2 / 1e4 >= 25 && cm2 / 1e4 <= 400) apartment = +(cm2 / 1e4).toFixed(2);
    }
  }
  const others = all.filter((v) => v !== apartment);
  return { apartment, others, all };
}

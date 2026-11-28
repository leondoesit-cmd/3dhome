/* Plain-language refusal for a fillet or chamfer preview (after SolidCraft's
   "refused part" dialog): when the kernel says the size does not fit and found
   the largest that does (js/cad_kernel/errors.js, kind TooLarge), say that
   size in the document's unit; when nothing of this kind fits, say so.
   Strings English and Hebrew side by side; numbers in an LTR isolate.
   Returns null for every other error, which keeps its existing caption. */
import { getLang } from "./i18n.js";
import { formatDocumentLength, documentLengthUnit } from "./core/document_length_units.js";

const S = {
  filletTooLarge: ["Radius too large here · largest that fits: {value}", "הרדיוס גדול מדי כאן · הגדול ביותר שמתאים: {value}"],
  chamferTooLarge: ["Chamfer too large here · largest that fits: {value}", "השיפוע גדול מדי כאן · הגדול ביותר שמתאים: {value}"],
  filletNoRoom: ["No fillet fits these edges · check the selection", "שום רדיוס לא מתאים לקצוות האלה · בדקו את הבחירה"],
  chamferNoRoom: ["No chamfer fits these edges · check the selection", "שום שיפוע לא מתאים לקצוות האלה · בדקו את הבחירה"],
  filletSearchExhausted: ["No fitting radius found in the sizes tried · try a smaller radius", "לא נמצא רדיוס מתאים בגדלים שנבדקו · נסו רדיוס קטן יותר"],
  chamferSearchExhausted: ["No fitting chamfer found in the sizes tried · try a smaller distance", "לא נמצא שיפוע מתאים בגדלים שנבדקו · נסו מרחק קטן יותר"],
  useLargest: ["Use {value}", "השתמש ב-{value}"],
};

const isolate = text => "⁦" + text + "⁩";

export function finishRefusalText(key, vars = {}) {
  const pair = S[key];
  let text = pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
  for (const name of Object.keys(vars)) text = text.split("{" + name + "}").join(String(vars[name]));
  return text;
}

// {caption, largest, label} for a size refusal of `type`, else null.
export function finishRefusal(error, type, unit) {
  if (!error || !["fillet", "chamfer"].includes(type)) return null;
  const docUnit = documentLengthUnit(unit);
  if (error.kind === "TooLarge" && Number.isFinite(error.largest) && error.largest > 0) {
    const value = isolate(formatDocumentLength(error.largest, docUnit, 3) + " " + docUnit);
    return { caption: finishRefusalText(type + "TooLarge", { value }), largest: error.largest, label: finishRefusalText("useLargest", { value }) };
  }
  if (error.kind === "NoRoom" || error.kind === "SearchExhausted")
    return { caption: finishRefusalText(type + error.kind), largest: null, label: null };
  return null;
}

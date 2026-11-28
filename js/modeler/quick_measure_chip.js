/* The quick-measure chip at the end of the CAD editor's status line
   (js/core/quick_measure.js does the measuring). It appears only while faces or
   edges are picked and the selection measures something; clicking it copies
   the text. Rewritten on every status sync, like the other status chips. */
import { getLang } from "../i18n.js";
import { quickMeasure, quickMeasureText } from "../core/quick_measure.js";
import { mateHolderById } from "./component_mates.js";

const QUICK_MEASURE_STRINGS = {
  qmLength: ["Length", "אורך"],
  qmTotalLength: ["Total length", "אורך כולל"],
  qmArea: ["Area", "שטח"],
  qmTotalArea: ["Total area", "שטח כולל"],
  qmDistance: ["Distance", "מרחק"],
  qmAngle: ["Angle", "זווית"],
  qmCopy: ["Click to copy the measurement", "לחצו להעתקת המדידה"],
  qmCopied: ["Measurement copied", "המדידה הועתקה"],
};
export function quickMeasureLabel(key) {
  const pair = QUICK_MEASURE_STRINGS[key];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
}

export function syncQuickMeasureChip(status, selection, format = {}) {
  if (!status) return null;
  let chip = status.querySelector(".md-quick-measure");
  const text = quickMeasureText(quickMeasure(selection, mateHolderById), { ...format, label: quickMeasureLabel });
  if (!text) { if (chip) chip.remove(); return null; }
  if (!chip) {
    chip = status.ownerDocument.createElement("button");
    chip.type = "button";
    chip.className = "md-quick-measure";
    chip.title = quickMeasureLabel("qmCopy");
    chip.addEventListener("click", () => {
      const value = chip.dataset.value || "";
      try { navigator.clipboard.writeText(value).then(() => { chip.title = quickMeasureLabel("qmCopied"); }, () => {}); } catch (_) {}
    });
    status.appendChild(chip);
  }
  if (chip.dataset.value !== text) { chip.dataset.value = text; chip.textContent = text; }
  return chip;
}

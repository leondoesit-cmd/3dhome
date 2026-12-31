/* The printable instructions: one HTML page set the browser prints or saves as
   PDF. A step never breaks across pages; Hebrew runs right to left. */
import { escapeXml } from "./instruction_picture.js";

/** The sentence of a step whose text was left empty. */
export function defaultStepText(step, text) {
  const list = step.rows.map(row => row.quantity > 1 ? text("stepsCount", { n: row.quantity, name: row.name }) : row.name).join(", ");
  return list ? text(step.number === 1 ? "stepsStart" : "stepsAdd", { list }) : "";
}

/** `steps` are resolved steps, `pictures[i]` their SVG, `text(key, values)` the strings. */
export function instructionsHtml({ title, steps, pictures, rtl, text }) {
  const isolate = value => "<bdi>" + escapeXml(value) + "</bdi>", cells = (tag, values) => values.map(value => "<" + tag + ">" + value + "</" + tag + ">").join("");
  const table = rows => {
    if (!rows.length) return "";
    const numbers = rows.some(row => row.partNumber);
    return "<table><thead><tr>" + cells("th", [text("colItem"), text("colQuantity"), text("colPart"), ...(numbers ? [text("colPartNumber")] : [])].map(escapeXml)) + "</tr></thead><tbody>" +
      rows.map(row => "<tr>" + cells("td", [isolate(row.item), isolate(row.quantity), isolate(row.name), ...(numbers ? [isolate(row.partNumber)] : [])]) + "</tr>").join("") + "</tbody></table>";
  };
  const all = new Map();
  for (const step of steps) for (const row of step.rows) all.set(row.item, { ...row, quantity: (all.get(row.item)?.quantity || 0) + row.quantity });
  return "<!doctype html><html lang=\"" + (rtl ? "he" : "en") + "\" dir=\"" + (rtl ? "rtl" : "ltr") + "\"><head><meta charset=\"utf-8\"><title>" + escapeXml(title) + "</title><style>" + CSS + "</style></head><body>" +
    "<header><h1>" + isolate(title) + "</h1><p>" + escapeXml(text("stepsTotal", { steps: steps.length, parts: steps.reduce((sum, step) => sum + step.parts.length, 0) })) + "</p></header>" +
    "<section class=\"list\"><h2>" + escapeXml(text("stepsPartList")) + "</h2>" + table([...all.values()].sort((a, b) => a.item.localeCompare(b.item, "en", { numeric: true }))) + "</section>" +
    steps.map((step, index) => "<section class=\"step\"><h2>" + escapeXml(text("stepsNumber", { n: step.number })) + "</h2><figure>" + (pictures[index] || "") + "</figure>" +
      (step.text || defaultStepText(step, text)).split("\n").filter(Boolean).map(line => "<p dir=\"auto\">" + escapeXml(line) + "</p>").join("") + table(step.rows) + "</section>").join("") +
    "</body></html>";
}

const CSS = "@page{size:A4 portrait;margin:14mm 16mm}*{box-sizing:border-box}body{margin:0;font:11pt/1.45 Arial,'Noto Sans Hebrew',sans-serif;color:#17202b;background:white}" +
  "h1{font-size:20pt;line-height:1.2;margin:0 0 1mm}h2{font-size:13pt;margin:0 0 2mm}header p{margin:0 0 6mm;color:#4a5665}" +
  "section{break-inside:avoid;margin:0 0 9mm}.step{border-top:.3mm solid #aab4bf;padding-top:4mm}figure{margin:0 0 3mm}svg{display:block;width:100%;height:82mm;direction:ltr}" +
  "p{margin:0 0 2mm;text-align:start}table{border-collapse:collapse;width:100%;font-size:9.5pt}th,td{border-bottom:.2mm solid #c9d1d9;padding:1.1mm 2mm;text-align:start;vertical-align:top}th{color:#4a5665;font-weight:600}" +
  "td:nth-child(-n+2),th:nth-child(-n+2){width:18mm}";

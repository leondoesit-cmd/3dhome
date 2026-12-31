/* Self-contained printable pages for the workshop: escaping, the page shell and
   the saw cut sequence with a drawing of each sheet. */
import { shopT, shopRTL } from "../cabinet_shop_strings.js";
import { sheetLabel } from "../stock.js";

export const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const mmOf = cm => Math.round(cm * 100) / 10;

export const table = (head, rows) => "<table><thead><tr>" + head.map(h => "<th>" + esc(h) + "</th>").join("") +
  "</tr></thead><tbody>" + rows.map(r => "<tr>" + r.map(c => "<td>" + esc(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>";

export function page(title, body) {
  return `<!doctype html><html dir="${shopRTL() ? "rtl" : "ltr"}" lang="${shopRTL() ? "he" : "en"}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4;margin:12mm}body{font:11px/1.4 system-ui,Arial,sans-serif;margin:0;color:black;background:white}
h1{font-size:17px;margin:0 0 6px}h2{font-size:13px;margin:10px 0 4px}section{break-inside:avoid;margin-bottom:12px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid silver;padding:2px 5px;text-align:start;unicode-bidi:plaintext}
svg{max-width:100%;height:auto}.break{break-before:page}
.labels{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}
.label{display:flex;gap:2mm;align-items:center;border:1px dashed gray;padding:2mm;break-inside:avoid;overflow:hidden}
.label b{font-size:16px}.label svg{flex:none}.label div{min-width:0;overflow-wrap:anywhere}
</style></head><body><h1>${esc(title)}</h1>${body}</body></html>`;
}

/* The board with every cut numbered where the blade runs. */
export function cutDiagramSVG(entry) {
  const w = entry.size.w, h = entry.size.l;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 ${w + 6} ${h + 6}" style="max-height:120mm"><rect width="${w}" height="${h}" fill="none" stroke="black" stroke-width="0.6"/>`;
  const font = Math.max(3, Math.min(w, h) / 30);
  for (const b of entry.boards)
    out += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="gainsboro" stroke="gray" stroke-width="0.3"/>` +
      `<text x="${b.x + b.w / 2}" y="${b.y + b.h / 2}" font-size="${font}" text-anchor="middle" direction="ltr">#${esc(b.p.no)}</text>`;
  for (const c of entry.cuts) {
    const r = c.from, at = c.at + c.kerf / 2;
    const [x1, y1, x2, y2] = c.axis === "x" ? [at, r.y, at, r.y + r.h] : [r.x, at, r.x + r.w, at];
    out += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="black" stroke-width="0.5" stroke-dasharray="${c.kind === "trim" ? "2 2" : "none"}"/>`;
    if (c.kind !== "trim") out += `<text x="${c.axis === "x" ? x1 : x1 + font}" y="${c.axis === "x" ? y1 + font : y1}" font-size="${font}" font-weight="bold" text-anchor="middle">${c.n}</text>`;
  }
  return out + "</svg>";
}

export function cutRows(entry) {
  return entry.cuts.map(c => [
    c.n + (c.kind === "trim" ? " (" + shopT("trimCut") + ")" : ""), c.piece,
    shopT(c.axis === "y" ? "rip" : "cross"),
    mmOf(c.fence) + (c.against ? " · " + shopT(c.against === "start" ? "fromStart" : "fromEnd") : ""),
    mmOf(c.length), c.kind === "trim" ? "" : c.makes.join(", "),
  ]);
}
export const cutHead = () => ["cutN", "onPiece", "direction", "fence", "cutLen", "gives"].map(k => shopT(k));

export function sheetTitle(entry) {
  return sheetLabel(entry.sheet, !shopRTL()) + " · " + shopT("sheet") + " " + (entry.stock ? shopT("offcutPiece") : entry.index + 1) +
    " · " + mmOf(entry.size.l) + "×" + mmOf(entry.size.w);
}

export function cutSequenceHTML(sequence, opt) {
  const intro = `<p>${esc(shopT("kerfTrim", { k: mmOf(opt.kerf), t: mmOf(opt.trim) }))}<br>${esc(shopT("fenceHelp"))}</p>`;
  return page(shopT("cutTitle"), intro + sequence.sheets.map((s, i) =>
    `<div class="${i ? "break" : ""}"><h2>${esc(sheetTitle(s))}</h2>${cutDiagramSVG(s)}${s.ok ? table(cutHead(), cutRows(s)) : `<p><b>${esc(shopT("notGuillotine", { n: 1 }))}</b></p>`}</div>`).join(""));
}

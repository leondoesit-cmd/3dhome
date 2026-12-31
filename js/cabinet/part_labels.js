/* A sticky label per board: cabinet, part number, size, edge banding and a QR
   code carrying the same, so a phone can identify a cut piece. */
import { shopT } from "../cabinet_shop_strings.js";
import { qrSVG } from "../qr_code.js";
import { shapeNote } from "../cabinet_design_strings.js";
import { roleLabelHe } from "../cabinet.js";
import { cutoutLoops } from "./worktop_cut.js";
import { esc, page, mmOf } from "./shop_doc.js";

const EDGE_CODES = { lengthStart: "L1", lengthEnd: "L2", widthStart: "W1", widthEnd: "W2" };

/* Banding of one nested panel: explicit per-edge thicknesses when the job
   defines them, otherwise which edges the layout's banded length amounts to. */
export function bandingText(panel) {
  const production = panel.production, edges = production?.edges;
  if (edges) {
    const list = Object.entries(edges).filter(([, e]) => e.thicknessMm > 0).map(([k, e]) => EDGE_CODES[k] + " " + e.thicknessMm);
    return list.join(", ") || shopT("bandNone");
  }
  const d = production?.finished, m = panel.band;
  if (!(m > 0) || !d) return shopT("bandNone");
  const l = d.length / 1000, w = d.width / 1000, near = x => Math.abs(m - x) < 0.002;
  const key = near(2 * (l + w)) ? "bandAll" : near(l) ? "bandLong1" : near(2 * l) ? "bandLong2" : near(w) ? "bandShort1" : null;
  return key ? shopT(key) : Math.round(m * 100) / 100 + " m";
}

export function panelSize(panel) {
  const d = panel.production?.finished;
  const r = v => Math.round(v * 10) / 10;
  return d ? r(d.length) + "×" + r(d.width) + "×" + r(d.thickness) : mmOf(panel.l) + "×" + mmOf(panel.w) + "×" + mmOf(panel.t);
}

/* Compact, stable, and readable by eye if a scanner shows the raw text. */
export function labelPayload(panel) {
  const edges = panel.production?.edges;
  const band = edges ? Object.entries(edges).filter(([, e]) => e.thicknessMm > 0).map(([k, e]) => EDGE_CODES[k] + ":" + e.thicknessMm).join(",") || "0"
    : String(Math.round((panel.band || 0) * 1000)) + "mm";
  return ["MF1", "cab=" + panel.it.id, "part=" + (panel.partId || panel.id), "no=" + panel.no, "size=" + panelSize(panel), "band=" + band].join("|");
}

/* What a panel's blank size alone does not say: a drawn contour, an angled or
   mitred end, or openings to cut out of it. */
export const partNote = (production) => shapeNote({ outline: production?.outlineMm, bevel: production?.bevelDeg,
  mitre: production?.mitredEnds, holes: cutoutLoops(production).length });

// a board that is not a plain rectangle says so on its sticker
function shapeText(p) {
  const note = partNote(p.production);
  return note ? "<br><b style=\"font-size:inherit\">" + esc(note) + "</b>" : "";
}
export function partLabelsHTML(panels) {
  const labels = [...panels].sort((a, b) => a.itemIx - b.itemIx || a.no - b.no).map(p =>
    `<div class="label">${qrSVG(labelPayload(p), 24)}<div><b>#${p.no}</b> ${esc(roleLabelHe(p.role))}<br>${esc(p.item)}<br><span dir="ltr">${esc(panelSize(p))} mm</span><br>${esc(shopT("banding"))}: ${esc(bandingText(p))}${shapeText(p)}</div></div>`);
  return page(shopT("labelsTitle"), `<div class="labels">${labels.join("")}</div>`);
}

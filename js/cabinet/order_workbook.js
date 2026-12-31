/* The whole order as one Excel workbook: cuts, edge banding, hardware and
   suppliers. A minimal SpreadsheetML package (inline strings, real number
   cells) zipped with the 3MF exporter's stored-zip writer. */
import { storedZip } from "../cad_3mf.js";
import { shopT, shopRTL } from "../cabinet_shop_strings.js";
import { desT } from "../cabinet_design_strings.js";
import { partNote } from "./part_labels.js";
import { roleLabelHe } from "../cabinet.js";
import { quoteRows, supplierPlan, unitLabel } from "../nest.js";
import { bandLabel, sheetLabel, supLabel } from "../stock.js";
import { priceInfo } from "./hardware_prices.js";
import { mmOf } from "./shop_doc.js";

const xml = v => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
  .replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const colName = i => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + i % 26);

function sheetXML(rows) {
  const widths = rows[0].map((_, c) => Math.min(48, Math.max(8, ...rows.map(r => String(r[c] ?? "").length + 2))));
  const body = rows.map((r, y) => `<row r="${y + 1}">` + r.map((v, x) => {
    const ref = colName(x) + (y + 1), style = y === 0 ? ' s="1"' : "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
    return v === null || v === undefined || v === "" ? "" : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  }).join("") + "</row>").join("");
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetViews><sheetView workbookViewId="0"${shopRTL() ? ' rightToLeft="1"' : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    "<cols>" + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + `</cols><sheetData>${body}</sheetData></worksheet>`;
}

/* sheets: [{name, rows}] → xlsx bytes */
export function xlsxBytes(sheets) {
  const NS = "http://schemas.openxmlformats.org", head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const rel = (id, kind, target) => `<Relationship Id="${id}" Type="${NS}/officeDocument/2006/relationships/${kind}" Target="${target}"/>`;
  const rels = list => `${head}<Relationships xmlns="${NS}/package/2006/relationships">${list}</Relationships>`;
  return storedZip([
    ["[Content_Types].xml", `${head}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/>` +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}worksheet+xml"/>`).join("") + "</Types>"],
    ["_rels/.rels", rels(rel("rId1", "officeDocument", "xl/workbook.xml"))],
    ["xl/workbook.xml", `${head}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>` +
      sheets.map((s, i) => `<sheet name="${xml(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>"],
    ["xl/_rels/workbook.xml.rels", rels(sheets.map((_, i) => rel("rId" + (i + 1), "worksheet", `worksheets/sheet${i + 1}.xml`)).join("") + rel("rId" + (sheets.length + 1), "styles", "styles.xml"))],
    ["xl/styles.xml", `${head}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXML(s.rows)]),
  ]);
}

const tenth = v => Math.round(v * 10) / 10;

/* The order tabs from a quote() result. */
export function orderSheets(q) {
  const en = !shopRTL(), cuts = new Map();
  for (const p of q.panels || q.nest.panels) {
    const d = p.production?.finished, cut = p.production?.rough || p.production?.substrate || d;
    const key = p.no + "|" + p.itemIx;
    const row = cuts.get(key) || [p.no, p.item, roleLabelHe(p.role, en), sheetLabel(q.nest.groups.find(g => g.sheetId === p.sheetId)?.sheet, en) || p.sheetId,
      cut ? tenth(cut.thickness) : mmOf(p.t), cut ? tenth(cut.length) : mmOf(p.l), cut ? tenth(cut.width) : mmOf(p.w), 0, p.grain ? shopT("yes") : "", 0];
    row[7]++;
    row[9] = Number((row[9] + p.band).toFixed(9));
    row[10] = partNote(p.production);
    cuts.set(key, row);
  }
  const hardware = q.hardware.map(r => [r.key, r.label, r.qty, r.unit, r.total, shopT("st_" + priceInfo(r.key, r.unit).status)]);
  const suppliers = [];
  for (const s of supplierPlan(q)) {
    const name = supLabel(s.sup, en);
    for (const l of s.lines) {
      const measure = l.measure ? unitLabel(l.measure, en) : "";
      suppliers.push([name, en ? l.entry.en : l.entry.he, l.qty, measure, l.cost, l.article || "", l.unit]);
    }
  }
  return [
    { name: shopT("wsCuts"), rows: [[shopT("partNo"), shopT("cabinet"), shopT("part"), shopT("material"), shopT("thickness"), shopT("length"), shopT("width"), shopT("qty"), shopT("grain"), shopT("banding") + " (m)", desT("shape")], ...[...cuts.values()].sort((a, b) => a[0] - b[0])] },
    { name: shopT("wsBand"), rows: [[shopT("article"), shopT("banding"), shopT("metres"), shopT("unitPrice"), shopT("cost"), shopT("supplier")], ...q.bandLines.map(l => [l.id, bandLabel(l.band, en), l.exactMeters ?? l.meters, l.unit, l.cost, supLabel(l.sup, en)])] },
    { name: shopT("wsHw"), rows: [[shopT("article"), shopT("item"), shopT("qty"), shopT("unitPrice"), shopT("cost"), shopT("priceSource")], ...hardware] },
    { name: shopT("wsQuote"), rows: [[shopT("item"), shopT("qty"), shopT("cost")], ...quoteRows(q, en)] },
    { name: shopT("wsSup"), rows: [[shopT("supplier"), shopT("item"), shopT("qty"), shopT("unit"), shopT("cost"), shopT("article"), shopT("unitPrice")], ...suppliers] },
  ];
}

/* The page a client is shown: pictures, sizes and materials in plain words.
   Never cut lists, hole patterns or workshop checks. Its settings live on the
   cabinet (`cab.clientPage`), so they save and undo with the design. */
import { desLen, desT } from "../cabinet_design_strings.js";
import { shopRTL } from "../cabinet_shop_strings.js";
import { DOORS, HW, SEC, famLabel, finishLabel, frontLabel, hwLabel, secLabel } from "../cabinet.js";
import { sheetById, sheetLabel } from "../stock.js";
import { applById } from "./appliances.js";
import { worktopEquipment, nameOfClass } from "./design_checks.js";
import { runElevation, runsOf, unitsOf } from "./elevation_svg.js";
import { esc } from "./shop_doc.js";

export const SCOPES = ["unit", "run", "all"];
const plainText = (v, n) => String(v ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").slice(0, n);
export function cleanClientPage(c) {
  return {
    title: plainText(c?.title, 80), client: plainText(c?.client, 80), note: plainText(c?.note, 600),
    price: !!c?.price, sizes: c?.sizes !== false, scope: SCOPES.includes(c?.scope) ? c.scope : "run",
  };
}
export function scopeItems(scope, current, items) {
  const cabs = items.filter((it) => it?.cab);
  if (scope === "all") return cabs;
  if (scope === "unit") return [current];
  return runsOf([current], items)[0];
}
/* A price that leaves boards out is not a price to show: some board has no
   exact sheet, or does not fit on one. */
const LEFT_OUT = ["missing-stock", "stock-thickness-mismatch", "unsupported-geometry", "layout-failed"];
export const priceComplete = (q) => !q.nest.unplaced.length && !q.productionIssues.some((i) => LEFT_OUT.includes(i.code));
const uniq = (list) => [...new Set(list.filter(Boolean))];

/* What each unit holds, in words: "2 × Drawers, Shelves". */
export function contentsOf(L) {
  const count = new Map();
  for (const col of L.cols) for (const cell of col.secs) {
    const s = cell.ref, name = s.t === "appl" && applById(s.appl) ? nameOfClass(s.appl) : SEC[s.t] ? secLabel(s.t) : "";
    if (name && s.t !== "empty") count.set(name, (count.get(name) || 0) + 1);
  }
  return [...count].map(([name, n]) => (n > 1 ? n + " × " : "") + name).join(", ");
}
export function clientModel(list, items) {
  const runs = runsOf(list, items).map((g) => unitsOf(g.filter((it) => list.includes(it)), items)), units = runs.flat(), en = !shopRTL();
  const specs = units.map((u) => u.L.sp), finish = (role, id) => {
    const sheet = (sp) => sheetById(sp.stock?.[role]);
    return uniq(specs.map((sp) => [role === "front" ? frontLabel(sp.front) : "", sp[id] && sp[id] !== "auto" ? finishLabel(sp[id]) : "", sheet(sp) && !sheet(sp).custom ? sheetLabel(sheet(sp), en) : ""].filter(Boolean).join(" · ")));
  };
  const hw = (group, key = group) => uniq(specs.map((sp) => (HW[group]?.[sp.hw?.[key]] ? hwLabel(group, sp.hw[key]) : "")));
  const hasFront = units.some((u) => u.L.fronts?.length), drawers = units.some((u) => u.L.cols.some((c) => c.secs.some((s) => s.drawers))), hinged = specs.some((sp) => sp.cols.some((c) => c.door && DOORS[c.door.t] && !["none", "sliding", "drawer"].includes(c.door.t)));
  return {
    runs,
    units: units.map((u) => ({ name: famLabel(u.L.sp.fam), w: u.it.w, h: u.it.h, d: u.it.d, contents: contentsOf(u.L) })),
    materials: [["cpFronts", hasFront ? finish("front", "finFront") : []], ["cpCarcass", finish("carcass", "finCarcass")], ["cpTop", uniq(specs.map((sp) => { const top = sp.top && sheetById(sp.stock?.top); return !top ? "" : top.custom ? finishLabel(top.id) : sheetLabel(top, en); }))]].filter(([, v]) => v.length),
    hardware: [["cpHandle", hasFront ? hw("handle").map((h) => [h, ...hw("finish")].join(" · ")) : []], ["cpHinge", hinged ? hw("hinge") : []], ["cpSlide", drawers ? hw("slide") : []]].filter(([, v]) => v.length),
    appliances: uniq(units.flatMap((u) => [
      ...u.L.cols.flatMap((c) => c.secs.map((s) => (s.ref.t === "appl" && applById(s.ref.appl) ? nameOfClass(s.ref.appl) : ""))),
      ...worktopEquipment(u.L).map(h => nameOfClass(h.kind === "sink" ? "sink" : h.appl)),
    ])),
  };
}

const STYLE = `@page{size:A4;margin:14mm}body{font:13px/1.55 system-ui,Arial,sans-serif;margin:0 auto;max-width:182mm;color:#23211e;background:white}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;border-bottom:1px solid #b9b2a6;padding-bottom:10px;margin-bottom:16px}
h1{font-size:26px;font-weight:600;margin:0;overflow-wrap:anywhere}h2{font-size:15px;font-weight:600;margin:20px 0 8px}
.who{text-align:end;color:#5d584f;overflow-wrap:anywhere}.pic{width:100%;max-height:105mm;object-fit:contain;display:block;margin:0 auto 14px}
figure{margin:0 0 14px;break-inside:avoid}figure svg{display:block;width:100%;max-height:92mm}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #d9d3c8;padding:5px 8px 5px 0;text-align:start;vertical-align:top;unicode-bidi:plaintext}th{font-weight:600}
[dir=rtl] td,[dir=rtl] th{padding:5px 0 5px 8px}.note{white-space:pre-wrap;overflow-wrap:anywhere}
section{break-inside:avoid}.total{font-size:20px;font-weight:600}.small{color:#5d584f;font-size:11px}.sign{margin-top:28px;border-top:1px solid #23211e;width:70mm;padding-top:4px}`;

/* o: { list, items, settings, picture (data URL), price (number), date } */
export function clientPageHTML(o) {
  const c = cleanClientPage(o.settings), m = clientModel(o.list, o.items), rtl = shopRTL(), h2 = (k) => `<h2>${esc(desT(k))}</h2>`;
  const table = (head, rows) => "<table>" + (head ? "<tr>" + head.map((h) => `<th>${esc(h)}</th>`).join("") + "</tr>" : "") + rows.map((r) => "<tr>" + r.map((x) => `<td>${esc(x)}</td>`).join("") + "</tr>").join("") + "</table>";
  const picture = typeof o.picture === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(o.picture) ? `<img class="pic" src="${o.picture}" alt="${esc(c.title || desT("cpDefault"))}">` : "";
  const size = (u) => "\u2066" + [u.w, u.h, u.d].map(desLen).join(" × ") + "\u2069";
  let body = `<header><h1 dir="auto">${esc(c.title || desT("cpDefault"))}</h1><div class="who">${c.client ? esc(desT("cpFor")) + " <bdi>" + esc(c.client) + "</bdi><br>" : ""}${esc(desT("cpDate"))}: ${esc(o.date || "")}</div></header>`;
  if (c.note) body += `<p class="note" dir="auto">${esc(c.note)}</p>`;
  body += picture + h2("cpFront") + m.runs.map((r) => `<figure>${runElevation(r, { sizes: c.sizes, len: desLen })}</figure>`).join("");
  body += `<section>${h2("cpUnits")}${table([desT("cpUnit"), ...(c.sizes ? [[desT("inW"), desT("inH"), desT("inD")].join(" × ")] : []), desT("cpContents")], m.units.map((u) => [u.name, ...(c.sizes ? [size(u)] : []), u.contents || "–"]))}</section>`;
  if (m.materials.length) body += `<section>${h2("cpMaterials")}${table(null, m.materials.map(([k, v]) => [desT(k), v.join(" / ")]))}</section>`;
  if (m.hardware.length) body += `<section>${h2("cpHardware")}${table(null, m.hardware.map(([k, v]) => [desT(k), v.join(" / ")]))}</section>`;
  if (m.appliances.length) body += `<section>${h2("cpAppl")}<p>${esc(m.appliances.join(", "))}</p></section>`;
  if (c.price && Number.isFinite(o.price)) body += `<section>${h2("cpTotal")}<div class="total" dir="ltr" style="text-align:${rtl ? "right" : "left"}">₪${Math.round(o.price).toLocaleString("en-US")}</div><div class="small">${esc(desT("cpTotalNote"))}</div></section>`;
  body += `<section>${h2("cpApprove")}<div class="sign small">${esc(desT("cpSign"))}</div></section>`;
  return `<!doctype html><html dir="${rtl ? "rtl" : "ltr"}" lang="${rtl ? "he" : "en"}"><head><meta charset="utf-8"><title>${esc(c.title || desT("cpDefault"))}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

/* The home on paper for a client: a cover picture, the plan, one picture a
   page and the rooms with their sizes. Builds the page as one self-contained
   text; js/ui_presentation.js takes the pictures and shows it. */
import { esc } from "./cabinet/shop_doc.js";

const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const TEXT = {
  en: { plan: "Plan", rooms: "Rooms", room: "Room", size: "Size", area: "Area", total: "Total", cost: "Rough cost", costNote: "An estimate from the plan, before quotes from suppliers and contractors.", for: "For" },
  he: { plan: "תוכנית", rooms: "חדרים", room: "חדר", size: "מידות", area: "שטח", total: "סך הכול", cost: "עלות משוערת", costNote: "הערכה לפי התוכנית, לפני הצעות מחיר מספקים ומקבלנים.", for: "עבור" },
};
const STYLE = `@page{size:A4 landscape;margin:0}*{box-sizing:border-box}html,body{margin:0;background:white;color:#14181c;font:15px/1.5 system-ui,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:297mm;height:209.5mm;padding:12mm 14mm;display:flex;flex-direction:column;gap:6mm;break-after:page;overflow:hidden}.page:last-child{break-after:auto}
.pic{flex:1;min-height:0;display:flex}.pic img{width:100%;height:100%;object-fit:cover}.plan .pic img{object-fit:contain}
.foot{flex:none;display:flex;justify-content:space-between;align-items:flex-end;gap:12mm}h1{margin:0;font-size:34px;font-weight:600;line-height:1.15;overflow-wrap:anywhere}h2{margin:0;font-size:20px;font-weight:600}
.who{text-align:end;color:#565d63;overflow-wrap:anywhere}.note{margin:0;max-width:200mm;white-space:pre-wrap;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%}td,th{padding:2.1mm 0;border-bottom:1px solid #cfd4d6;text-align:start;font-weight:400}th{color:#565d63;font-size:13px}td:last-child,th:last-child{text-align:end}tr.sum td{border-bottom:0;font-weight:600}
.schedule{gap:4mm}.schedule h2{line-height:30px;overflow-wrap:anywhere}.schedule table{table-layout:fixed;line-height:20px}.schedule th:first-child{width:56%}.schedule th:last-child{width:16%}.schedule td,.schedule th{padding:4px 0;overflow-wrap:anywhere}
.small{color:#565d63;font-size:12px;margin:1mm 0 0}.cost{font-size:26px;font-weight:600}
@media screen{body{background:#dfe4e4}.page{margin:0 auto 6mm;background:white}}`;

// Budget the printable height in CSS pixels, including wrapped names and
// repeated headings. A long name can continue on the following page.
function nameLines(value) {
  const lines = [];
  let line = "";
  for (const word of String(value || "").split(/\s+/)) {
    if (line && line.length + word.length + 1 > 32) {
      lines.push(line);
      line = "";
    }
    const chars = Array.from(word);
    while (chars.length > 32) lines.push(chars.splice(0, 32).join(""));
    line += (line ? " " : "") + chars.join("");
  }
  lines.push(line);
  return lines;
}

function schedulePages(o, say) {
  const groups = new Map();
  for (const room of o.rooms) {
    if (!groups.has(room.storey)) groups.set(room.storey, []);
    groups.get(room.storey).push(room);
  }
  const pages = [];
  const head = `<table><thead><tr><th>${say.room}</th>${o.sizes ? `<th>${say.size}</th>` : ""}<th>${say.area}</th></tr></thead><tbody>`;
  let body = "", remaining = 640, rowsLeft = o.rooms.length;
  const summaryHeight = o.cost ? 160 : o.areaTotal ? 50 : 0;
  const finish = () => {
    pages.push(`<div class="page schedule"><h2>${say.rooms}</h2>${body}</div>`);
    body = "";
    remaining = 640;
  };
  for (const [storey, rooms] of groups) {
    const label = groups.size > 1 ? nameLines(storey) : [];
    const heading = label.length ? `<h2 dir="auto">${label.map(esc).join("<br>")}</h2>` : "";
    const overhead = 48 + label.length * 30;
    let open = false;
    for (const room of rooms) {
      const lines = nameLines(room.name);
      while (lines.length) {
        const reserve = rowsLeft === 1 ? summaryHeight : 0;
        if (remaining < (open ? 0 : overhead) + 30 + reserve && body) {
          if (open) body += "</tbody></table>";
          finish();
          open = false;
        }
        if (!open) {
          body += heading + head;
          remaining -= overhead;
          open = true;
        }
        const count = Math.min(lines.length, Math.max(1, Math.floor((remaining - 10 - reserve) / 20)));
        const name = lines.splice(0, count).map(esc).join("<br>");
        const value = text => lines.length ? "" : `<bdi dir="ltr">${esc(text)}</bdi>`;
        body += `<tr><td><bdi>${name}</bdi></td>${o.sizes ? `<td>${value(room.size)}</td>` : ""}<td>${value(room.areaText)}</td></tr>`;
        remaining -= count * 20 + 10;
        if (!lines.length) rowsLeft--;
      }
    }
    body += "</tbody></table>";
  }
  if (o.areaTotal) body += `<table><tr class="sum"><td>${say.total}</td><td><bdi dir="ltr">${esc(o.areaTotal)}</bdi></td></tr></table>`;
  if (o.cost) body += `<section><h2>${say.cost}</h2><div class="cost"><bdi dir="ltr">${esc(o.cost)}</bdi></div><p class="small">${say.costNote}</p></section>`;
  finish();
  return pages;
}

/* o: { title, client, date, note, he, hero, plans: [{ name, src }], pictures:
   [{ name, src }], rooms: [{ name, storey, size, area, areaText }], areaTotal,
   sizes, cost }. Texts arrive ready to read; only our own pictures are shown. */
export function presentationHTML(o) {
  const say = TEXT[o.he ? "he" : "en"], ok = src => typeof src === "string" && PICTURE.test(src), title = esc(o.title);
  const image = (src, alt) => `<div class="pic"><img src="${src}" alt="${esc(alt)}"></div>`;
  const pages = [];
  const cover = `<div class="foot"><div><h1 dir="auto">${title}</h1>${o.note ? `<p class="note" dir="auto">${esc(o.note)}</p>` : ""}</div><div class="who">${o.client ? `${say.for} <bdi>${esc(o.client)}</bdi><br>` : ""}<bdi>${esc(o.date)}</bdi></div></div>`;
  pages.push(`<div class="page">${ok(o.hero) ? image(o.hero, o.title) : `<div class="pic"></div>`}${cover}</div>`);
  for (const p of o.plans || []) if (ok(p.src))
    pages.push(`<div class="page plan"><h2>${say.plan}${p.name ? ` · <bdi>${esc(p.name)}</bdi>` : ""}</h2>${image(p.src, p.name || say.plan)}</div>`);
  for (const p of o.pictures || []) if (ok(p.src))
    pages.push(`<div class="page">${image(p.src, p.name)}<h2 dir="auto">${esc(p.name)}</h2></div>`);
  if (o.rooms?.length) pages.push(...schedulePages(o, say));
  return `<!doctype html><html dir="${o.he ? "rtl" : "ltr"}" lang="${o.he ? "he" : "en"}"><head><meta charset="utf-8"><title>${title}</title><style>${STYLE}</style></head><body>${pages.join("")}</body></html>`;
}

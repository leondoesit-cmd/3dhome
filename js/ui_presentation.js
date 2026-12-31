/* The client presentation dialog (pro:presentation): takes the pictures, shows
   the pages as they will print, prints or saves them. The pages themselves are
   js/client_presentation.js. Nothing leaves this computer, and nothing in the
   plan changes: pictures use detached floors. */
import { S } from "./state.js";
import { getLang } from "./i18n.js";
import { presentationHTML } from "./client_presentation.js";
import { proDialog } from "./pro_dialog.js";
import { downloadText } from "./exports_pro.js";
import { printHTML } from "./ui_cabinet_shop.js";
import { currentEstimate } from "./quant/report.js";
import { roomTitle, storeyLabel } from "./quant/labels.js";
import { fmtAreaM2, fmtLen } from "./display_units.js";
import { clientSnapshot, capturePictures } from "./client_capture.js";
import { clientPlan } from "./client_plan.js";
import { clientViews } from "./client_views.js";

const TEXT = {
  heading: ["Client presentation", "מצגת ללקוח"], title: ["Title", "כותרת"], client: ["Client", "לקוח"], note: ["A few words", "כמה מילים"],
  show: ["Pages", "עמודים"], plan: ["Plan", "תוכנית"], rooms: ["Rooms and areas", "חדרים ושטחים"], cost: ["Rough cost", "עלות משוערת"],
  print: ["Print or save PDF", "הדפסה או שמירה כ-PDF"], file: ["Save as a file", "שמירה כקובץ"], whole: ["The whole home", "כל הבית"],
  busy: ["Taking the pictures…", "מצלם את התמונות…"], preview: ["The pages", "העמודים"], no3d: ["3D is not available here, so the pages have no 3D pictures.", "אין כאן תצוגת תלת־ממד, ולכן אין תמונות תלת־ממד."],
  source: ["Show the original drawing under the plan", "הצגת השרטוט המקורי מתחת לתוכנית"],
  views: ["More pictures: save views in 3D (Views on its toolbar) and they appear here.", "לתמונות נוספות: שמרו מבטים בתלת־ממד (״מבטים״ בסרגל שם) והם יופיעו כאן."],
};
const say = key => TEXT[key][getLang() === "he" ? 1 : 0];
const node = (tag, cls = "", text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let last = { key: null, title: "", client: "", note: "", plan: true, rooms: true, cost: false, off: new Set() };

function roomRows(floors) {
  const side = (a, b, suffix = false) => fmtLen(Math.hypot(a.x - b.x, a.z - b.z), { domain: "rooms", suffix });
  return floors.flatMap(storey => storey.rooms.map(room => {
    const o = room.outline;
    return { name: roomTitle(room), storey: storeyLabel(storey), area: room.areaM2, areaText: fmtAreaM2(room.areaM2),
      size: o?.length === 4 ? `${side(o[0], o[1])} × ${side(o[1], o[2], true)}` : "" };
  }));
}

export async function openPresentation() {
  const key = S.workspace.documentKey;
  if (last.key !== key) last = { key, title: S.workspace.name || "", client: "", note: "", plan: true, rooms: true, cost: false, off: new Set() };
  const ui = proDialog({ id: "presentationDialog", title: say("heading") });
  const form = node("div", "pres-form"), frame = node("iframe"), sheet = node("div", "pres-pages"), pages = node("div", "pres-list");
  const snapshot = clientSnapshot(S);
  const gone = () => !ui.dialog.isConnected;
  let shots = null, html = "", timer = 0, showSheet = false;
  frame.title = say("preview");
  frame.setAttribute("sandbox", "allow-same-origin"); // no scripts; a frame of its own process is laid out at the wrong width when scaled
  const draw = () => {
    if (!shots) return;
    const rooms = last.rooms || last.cost ? roomRows(snapshot.floors) : [], estimate = last.cost ? currentEstimate("all") : null;
    html = presentationHTML({
      title: last.title.trim() || S.workspace.name || say("heading"), client: last.client.trim(), note: last.note.trim(), he: getLang() === "he",
      date: new Date().toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB"), hero: shots.hero, plans: last.plan ? shots.plans.map(({ floor, src, original }) => ({
        name: snapshot.floors.length > 1 ? storeyLabel(floor) : "", src: showSheet && original ? original : src,
      })) : [],
      pictures: shots.pictures.filter(p => !last.off.has(p.id)), rooms, sizes: true, areaTotal: rooms.length ? fmtAreaM2(rooms.reduce((sum, r) => sum + r.area, 0)) : "",
      cost: estimate?.total ? new Intl.NumberFormat("en-US", { style: "currency", currency: estimate.currency, maximumFractionDigits: 0 }).format(Math.round(estimate.total / 100) * 100) : "",
    });
    frame.srcdoc = html;
  };
  const field = (id, multi) => {
    const label = node("label", "", say(id)), input = node(multi ? "textarea" : "input");
    if (multi) input.rows = 3; else input.type = "text";
    input.dir = "auto"; input.maxLength = multi ? 400 : 80; input.value = last[id];
    input.addEventListener("input", () => { last[id] = input.value; clearTimeout(timer); timer = setTimeout(draw, 250); });
    label.append(input);
    form.append(label);
  };
  const tick = (text, on, change) => {
    const label = node("label", "pres-tick"), input = node("input");
    input.type = "checkbox"; input.checked = on;
    input.addEventListener("change", () => { change(input.checked); draw(); });
    label.append(input, node("span", "", text));
    pages.append(label);
    return input;
  };
  field("title"); field("client"); field("note", true);
  for (const id of ["plan", "rooms", "cost"]) tick(say(id), last[id], on => { last[id] = on; });
  form.append(node("h3", "", say("show")), pages);
  sheet.append(frame);
  ui.body.append(form, sheet);
  // the pages keep their paper size and are shown small
  new ResizeObserver(([entry]) => sheet.style.setProperty("--pres-scale", entry.contentRect.width / 1180)).observe(sheet);
  ui.status.textContent = say("busy");
  const save = ui.action(say("file"), () => downloadText(`${(last.title || "home").replace(/[\\/:*?"<>|]+/g, " ").trim() || "home"}.html`, html, "text/html;charset=utf-8"));
  const print = ui.action(say("print"), () => printHTML(html), "primary");
  print.type = "button";
  save.disabled = print.disabled = true;
  ui.open();
  shots = await capturePictures(snapshot, gone, clientPlan, clientViews).catch(error => {
    console.error(error);
    return { hero: null, plans: [], pictures: [] };
  });
  if (!ui.dialog.isConnected || !shots) return;
  if (shots.plans.some(p => p.floor.sheet)) {
    const source = tick(say("source"), false, async on => {
      if (!on) {
        showSheet = false;
        return;
      }
      source.disabled = save.disabled = print.disabled = true;
      ui.status.textContent = say("busy");
      try {
        for (const p of shots.plans) {
          if (gone()) return;
          if (p.floor.sheet && !p.original) p.original = await clientPlan(p.floor, true);
        }
        showSheet = true;
      } catch (error) {
        console.error(error);
        source.checked = false;
      } finally {
        source.disabled = save.disabled = print.disabled = false;
        ui.status.textContent = "";
        draw();
      }
    });
  }
  for (const p of shots.pictures) tick(p.name, !last.off.has(p.id), on => { if (on) last.off.delete(p.id); else last.off.add(p.id); });
  form.append(node("p", "pres-hint", say(shots.hero ? "views" : "no3d")));
  ui.status.textContent = "";
  save.disabled = print.disabled = false;
  draw();
}

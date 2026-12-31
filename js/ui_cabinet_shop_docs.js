/* The two documents of the workshop dialog that leave the workshop: the page
   for the client and the drawing for the fitter. */
import { S } from "./state.js";
import { clientPageOf, shareableClientPage } from "./cabinet/client_page_owner.js";
import { SCOPES, cleanClientPage, clientPageHTML, priceComplete, scopeItems } from "./cabinet/client_page.js";
import { installHTML } from "./cabinet/install_drawing.js";
import { desT } from "./cabinet_design_strings.js";
import { quote } from "./nest.js";
import { shopRTL } from "./cabinet_shop_strings.js";
import { E, api } from "./ui_cabinet_ctx.js";
import { cabRunGroup } from "./cabinet.js";
import { cabinetFitDistance } from "./cabinet/preview_fit.js";
import { buildItem } from "./furniture.js";
import { THREE } from "./three_lazy.js";
import { updatePreview } from "./ui_cabinet_view.js";
import { field, node, printButtons, selectBox } from "./ui_cabinet_shop.js";

/* Until its materials are ready the view draws nothing at all. */
function drawn(canvas) {
  const small = document.createElement("canvas"), g = small.getContext("2d", { willReadFrequently: true });
  small.width = 48; small.height = 32;
  g.drawImage(canvas, 0, 0, 48, 32);
  return g.getImageData(0, 0, 48, 32).data.some((v, i) => i % 4 === 3 && v > 20);
}
/* The 3D view as it stands on the screen. The renderer hands its picture out
   only in the task that drew it, so it is drawn and read in one go. For more
   than one unit it shows the item's whole run, from the same side. */
export function viewPicture(item, list = [item]) {
  if (!E.pv || !E.open || E.it !== item) return null;
  const cv = E.host.querySelector("#cbPrev"), box = cv?.parentElement;
  if (!box) return null;
  const was = box.getAttribute("style") || "", run = list.length > 1 ? cabRunGroup(item, list) : [item];
  const { dist, target } = E.pv, look = target.clone();
  try {
    // the side panel's preview is a thumbnail: draw this one at page size
    box.style.cssText += ";position:fixed;left:0;top:0;width:1000px;height:680px;max-height:none;visibility:hidden";
    E.pv.resize(true);
    if (run.length > 1) {
      const w = run.reduce((sum, u) => sum + u.w, 0);
      E.pv.rebuild((grp) => {
        let x = -w / 2;
        for (const unit of run) {
          const part = new THREE.Group();
          buildItem(part, unit);
          part.position.x = x + unit.w / 2;
          x += unit.w;
          grp.add(part);
        }
      });
      target.set(0, 0, 0);
      E.pv.dist = cabinetFitDistance({ w, h: item.h, d: item.d }, E.pv.cam.fov, 1000 / 680, 0.72, E.pv.az, E.pv.el);
    }
    E.pv.render();
    return cv.width > 40 && drawn(cv) ? cv.toDataURL("image/png") : null;
  } catch { return null; } finally {
    box.setAttribute("style", was);
    E.pv.resize(true);
    if (run.length > 1) { updatePreview(); target.copy(look); E.pv.dist = dist; }
    E.pv.render();
  }
}
function previewHTML(html) {
  return html.replace("</head>", `<style>
    body { width: 100%; box-sizing: border-box; overflow-wrap: anywhere; }
    table { table-layout: fixed; }
    img, svg, .sign { max-width: 100%; }
    header > * { min-width: 0; }
  </style></head>`);
}
function preview(host, html, title) {
  const frame = node("iframe", "cs-doc-frame");
  frame.title = title;
  frame.setAttribute("sandbox", "");
  frame.srcdoc = previewHTML(html);
  host.appendChild(frame);
  return frame;
}
const scopeBox = (value, cb) => selectBox(SCOPES.map((k) => [k, desT("scope_" + k)]), value, cb);
const today = () => new Date().toLocaleDateString(shopRTL() ? "he-IL" : "en-GB");

export function fillClient(host, { item, opt, edit }) {
  // each cabinet has its own page; another one's is taken over only on request
  const c = cleanClientPage(clientPageOf(item));
  const put = (change) => edit(() => { if (E.open) api.act(desT("opClient")); item.cab.clientPage = { ...cleanClientPage({ ...c, ...change }), owner: item.id }; });
  host.appendChild(node("p", "cs-note", desT("cpHelp")));
  const sources = S.items.filter((it) => it !== item && clientPageOf(it)), nameOf = (it) => { const p = cleanClientPage(clientPageOf(it)); return [p.title || desT("clientPage"), p.client].filter(Boolean).join(" · "); };
  if (sources.length) field(host, desT("cpCopy"), selectBox([["", desT("cpCopyPick")], ...sources.map((it, i) => [String(i), nameOf(it)])], "", (v) => { if (v !== "") put(shareableClientPage(clientPageOf(sources[+v]))); }));
  const grid = node("div", "cs-doc-fields");
  const line = (key, label) => { const i = node("input"); i.type = "text"; i.dir = "auto"; i.maxLength = 80; i.value = c[key]; if (key === "title") i.placeholder = desT("cpDefault"); i.addEventListener("change", () => put({ [key]: i.value })); field(grid, desT(label), i); };
  line("title", "cpTitle");
  line("client", "cpClient");
  const note = node("textarea");
  note.dir = "auto"; note.rows = 3; note.maxLength = 600; note.value = c.note;
  note.addEventListener("change", () => put({ note: note.value }));
  field(grid, desT("cpNote"), note);
  field(grid, desT("scope"), scopeBox(c.scope, (v) => put({ scope: v })));
  for (const [key, label] of [["sizes", "cpSizes"], ["price", "cpPrice"]]) {
    const i = node("input"); i.type = "checkbox"; i.checked = c[key];
    i.addEventListener("change", () => put({ [key]: i.checked }));
    field(grid, desT(label), i);
  }
  host.appendChild(grid);
  const list = scopeItems(c.scope, item, S.items), picture = viewPicture(item, list), q = c.price ? quote(list, { ...opt }) : null, priced = q && priceComplete(q);
  if (q && !priced) host.appendChild(node("p", "cs-note cs-warn", desT("cpPriceGap")));
  const page = (shown) => clientPageHTML({ list, items: S.items, settings: c, picture: shown, date: today(), price: priced ? q.total : null });
  let html = page(picture), tries = 0;
  printButtons(host, "client-page", () => html);
  const frame = preview(host, html, desT("clientPage"));
  /* The page comes without its picture rather than with a blank one, and gets
     it once the 3D view has started; the form above is left alone. */
  const later = () => {
    if (!frame.isConnected || !E.pv || !E.open || E.it !== item) return;
    const late = viewPicture(item, list);
    if (late) {
      html = page(late);
      frame.srcdoc = previewHTML(html);
    }
    else if (++tries < 40) setTimeout(later, 1000);
  };
  if (!picture) setTimeout(later, 600);
}
let installScope = "run";
export function fillInstall(host, { item, render }) {
  host.appendChild(node("p", "cs-note", desT("inHelp")));
  field(host, desT("scope"), scopeBox(installScope, (v) => { installScope = v; render(); }));
  const html = installHTML(scopeItems(installScope, item, S.items), S.items);
  printButtons(host, "installation-drawing", () => html);
  preview(host, html, desT("installation"));
}

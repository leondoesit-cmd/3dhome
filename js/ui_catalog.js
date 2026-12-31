/* Makers' catalogues: search the imported products and place one at its real
   size, and the shopping list of what stands in the plan. Adding a catalogue
   is js/ui_catalog_import.js; reading files is js/catalog/. */
import { canEditPlan, S } from "./state.js";
import { addFurnItem, flash, openModal, updateCost } from "./ui.js";
import { pushHistory } from "./history.js";
import { FURN, flabel } from "./furniture.js";
import { fmtLen, hebrewUnits } from "./display_units.js";
import { loadThumbCache, thumbAsync } from "./thumbs.js";
import { planStoreys } from "./catalog/plan_products.js";
import { applyProductNews } from "./catalog/product_news.js";
import { productPreset } from "./catalog/app_preset.js";
import { downloadCSV } from "./quant/report.js";
import { CURRENCIES } from "./quant/settings.js";
import { MATCHED_TYPES } from "./catalog/match.js";
import { readCatalog } from "./catalog/products.js";
import { loadCatalogs, removeCatalog, saveCatalog, searchProducts } from "./catalog/store.js";
import { buyLink, priceNews, sellerOf, shoppingCSV, shoppingList } from "./catalog/shopping.js";
import { catError, catText as c } from "./catalog_strings.js";
import { importView } from "./ui_catalog_import.js";
import { modelButton } from "./ui_catalog_model.js";
import { matchView } from "./ui_catalog_similar.js";

const PAGE = 40;
const view = { tab: "products", query: "", catalog: "", type: "" };

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
export function button(label, run, cls) {
  const b = el("button", cls, label);
  b.type = "button"; b.onclick = run;
  return b;
}
export function select(options, value, change, label) {
  const s = el("select");
  options.forEach(([v, text]) => s.add(new Option(text, v)));
  s.value = value; s.onchange = () => change(s.value);
  if (label) s.setAttribute("aria-label", label);
  return s;
}
export const money = (n, currency) => (n == null ? "" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n) + (currency ? " " + (CURRENCIES[currency] || currency) : ""));
export const sizeText = (p) => ["w", "d", "h"].map((k) => (p[k] == null ? "?" : hebrewUnits(fmtLen(p[k], "furniture")))).join(" × ");
const typeOptions = () => MATCHED_TYPES.filter((t) => FURN[t]).map((t) => [t, flabel(t)]).sort((a, b) => a[1].localeCompare(b[1]));

/** pdf.js for catalogues, loaded with the first PDF. */
export async function openPdf(bytes) {
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs.getDocument({ data: bytes }).promise;
}

/** Reads the pages of a scanned PDF; loaded only for a PDF without text. */
export const openPages = async () => (await import("./catalog/ocr.js")).pageReader();

/** A shop or a file through the app's own server. */
export async function askServer(url, from = 0) {
  let r;
  try { r = await fetch("/api/catalog?" + new URLSearchParams({ url, ...(from && { from }) }), { headers: { Accept: "application/json" } }); } catch { throw Object.assign(new Error("offline"), { code: "offline" }); }
  if (r.ok && /pdf/i.test(r.headers.get("content-type") || "")) return { ...(await readCatalog(new Uint8Array(await r.arrayBuffer()), { openPdf, openPages, base: url })), source: url };
  const body = /json/i.test(r.headers.get("content-type") || "") ? await r.json().catch(() => null) : null;
  if (!body) throw Object.assign(new Error("offline"), { code: "offline" });
  if (!r.ok) throw Object.assign(new Error(body.error), { code: body.error });
  return body;
}

export const needsSize = (p) => !!p.url && [p.w, p.d, p.h].filter((v) => v == null).length > 1;
/* The size (and a missing price) from the product's own page; false when it says none. */
export async function sizeFromPage(product) {
  let hit;
  try { hit = samePage((await askServer(product.url)).products, product); } catch { return false; }
  if (!hit || (!hit.w && !hit.d && !hit.h)) return false;
  for (const k of ["w", "d", "h", "price", "image", "color", "colorName", "material", "model", "sizeFrom"]) if (product[k] == null || product[k] === "") product[k] = hit[k];
  if (!product.currency) product.currency = hit.currency;
  product.issues = (product.issues || []).filter((k) => product[k] == null);
  return true;
}
const samePage = (products, p) => products.find((x) => x.id === p.id) || products.find((x) => x.sku && x.sku === p.sku) || products.find((x) => x.url && x.url === p.url) || (products.length === 1 ? products[0] : null);

function picture(product) {
  const img = el("img", "cat-pic");
  img.alt = ""; img.loading = "lazy"; img.referrerPolicy = "no-referrer";
  const own = () => { img.onerror = null; img.removeAttribute("src"); if (FURN[product.type]) loadThumbCache().then(() => thumbAsync(product.type)).then((url) => { if (url) img.src = url; }, () => {}); };
  if (product.image) { img.onerror = own; img.src = product.image; } else own();
  return img;
}
export function pageLink(product, cls) {
  const { url, search } = buyLink(product), a = el("a", cls, c(search ? "findOnline" : "page"));
  a.href = url; a.target = "_blank"; a.rel = "noreferrer noopener";
  return a;
}

const title = (text) => { const s = el("strong"); s.append(el("bdi", null, text)); return s; };
export function productRow(product, { catalog, place, redraw, verb = "place", note }) {
  const row = el("div", "cat-row"), text = el("div", "cat-text"), notes = [];
  const missing = (product.issues || []).filter((k) => /^[wdh]$/.test(k));
  if (needsSize(product)) notes.push(c("sizeLater"));
  else if (missing.length) notes.push(c("missing", { sides: missing.map((k) => c("side_" + k)).join(", ") }));
  if (product.sizeFrom === "drawing") notes.push(c("fromDrawing"));
  if (product.sizeFrom === "several") notes.push(c("severalSizes"));
  if (product.issues?.includes("part")) notes.push(c("part"));
  if (note) notes.push(note);
  if (product.gone) notes.push(c("gone")); else if (product.stock === "out") notes.push(c("out"));
  const name = title(product.name || product.sku);
  text.append(name, el("small", null, [product.brand, product.series && !product.name.includes(product.series) ? product.series : "", product.sku, product.colorName].filter(Boolean).join(" · ")), el("small", "cat-size", missing.length < 3 ? sizeText(product) : ""));
  if (notes.length) { const said = el("small", "cat-warn"); said.append(el("bdi", null, notes.join(". "))); text.append(said); }
  const setType = (type) => { product.type = type || null; product.own = { ...product.own, type: product.type }; if (catalog) saveCatalog(catalog).catch(() => {}); redraw(); };
  const kind = button(product.type ? flabel(product.type) : c("noType"), () => {
    const s = select([["", c("noType")], ...typeOptions()], product.type || "", setType, c("noType"));
    kind.replaceWith(s); s.focus();
  }, "cat-kind");
  if (product.type) kind.title = c("changeType", { name: flabel(product.type) });
  const act = el("div", "cat-act");
  act.append(el("span", "cat-price", money(product.price, product.currency)), kind);
  if (place) {
    const link = pageLink(product, "cat-link cat-page"), icon = el("i", "ph ph-arrow-square-out"), said = el("span", null, link.textContent);
    link.title = said.textContent; link.setAttribute("aria-label", said.textContent); link.replaceChildren(icon, said);
    act.append(modelButton(product, catalog, place), link);
    const b = button(c(verb), () => place(product, catalog), "btn-accent"); b.disabled = !product.type && !product.mesh;
    act.append(b);
  }
  row.append(picture(product), text, act);
  return row;
}

function productsView(dlg, catalogs, show) {
  const box = el("div", "cat-view");
  if (!catalogs.length) { box.append(el("p", "cat-empty", c("none")), button(c("tab_import"), () => show("import"), "btn-accent")); return box; }
  const bar = el("div", "cat-bar"), find = el("input"), list = el("div", "cat-list"), status = el("p", "cat-status");
  let shown = PAGE;
  find.type = "search"; find.value = view.query; find.placeholder = c("search"); find.setAttribute("aria-label", c("search"));
  if (!catalogs.some((x) => x.id === view.catalog)) view.catalog = "";
  const types = new Set(catalogs.flatMap((x) => x.products.map((p) => p.type)));
  if (!types.has(view.type)) view.type = "";
  let busy = false;
  const place = async (product, catalog) => {
    if (!canEditPlan() || !(product.type || product.mesh) || busy) return;
    if (needsSize(product)) { // a shop's list often leaves the size to the product's page
      busy = true; status.textContent = c("readingSize");
      const found = await sizeFromPage(product);
      busy = false;
      if (found) saveCatalog(catalog).catch(() => {}); else flash(c("noSize", { name: flabel(product.type || product.mesh) }), "info");
      if (!dlg.modal.isConnected) return;
    }
    dlg.close(); const preset = productPreset(product);
    addFurnItem(preset.type, preset);
  };
  const draw = () => {
    const from = view.catalog ? catalogs.filter((x) => x.id === view.catalog) : catalogs, { rows, total } = searchProducts(from, view.query, { type: view.type, max: shown });
    status.textContent = total ? c("count", { n: total }) : c("noHits");
    list.replaceChildren(...rows.map(({ product, catalog }) => productRow(product, { catalog, place, redraw: draw })));
    if (total > shown) list.append(button(c("more"), () => { shown += PAGE; draw(); }));
    drop.hidden = !view.catalog;
  };
  const again = () => { shown = PAGE; draw(); };
  find.oninput = () => { view.query = find.value; again(); };
  const drop = button(c("removeCatalog"), async () => {
    const it = catalogs.find((x) => x.id === view.catalog);
    if (!it || !window.confirm(c("confirmRemove", { name: it.name }))) return;
    await removeCatalog(it.id).catch(() => {});
    show("products");
  }, "danger");
  bar.append(find, select([["", c("allCatalogs")], ...catalogs.map((x) => [x.id, x.name])], view.catalog, (v) => { view.catalog = v; again(); }, c("allCatalogs")),
    select([["", c("allTypes")], ...typeOptions().filter(([t]) => types.has(t))], view.type, (v) => { view.type = v; again(); }, c("allTypes")), drop);
  box.append(bar, status, list);
  draw();
  setTimeout(() => find.focus(), 0);
  return box;
}

/* The inspector's line for a piece that came from a catalogue. */
export function fillProductRow(row, it) {
  const p = it.product, name = pageLink(p, "ps-spec-name"), off = button("", () => { pushHistory(); delete it.product; updateCost(); row.replaceChildren(); row.style.display = "none"; }, "ps-spec-clear");
  name.replaceChildren(el("bdi", null, p.name || p.sku)); name.title = c(p.url ? "buy" : "findOnline");
  off.append(el("i", "ph ph-x")); off.title = c("unlink"); off.setAttribute("aria-label", c("unlink"));
  row.replaceChildren(el("i", "ph ph-storefront"), name, el("span", "ps-spec-dims", money(p.price, p.currency)), off);
}

/* ---- shopping list ---- */

async function refreshPrices(lines, status) {
  const news = new Map();
  let same = 0, failed = 0, changed = 0;
  const known = lines.filter((l) => l.product.url);
  for (const [i, { product }] of known.entries()) {
    if (!status.isConnected) return null;
    status.textContent = c("refreshing", { i: i + 1, n: known.length });
    try {
      const hit = samePage((await askServer(product.url)).products, product);
      if (!hit?.price) { failed++; continue; }
      const { now, changed: differs } = priceNews(product, hit, Date.now());
      if (differs) changed++; else same++;
      news.set(product.id, now);
    } catch (error) { failed++; if (/offline|rate/.test(error.code)) { failed += known.length - i - 1; break; } }
  }
  if (!status.isConnected) return null;
  if (changed) {
    pushHistory();
    applyProductNews(S, news);
    updateCost();
  }
  return c("refreshed", { changed, same, failed });
}
const matchButton = (show) => { const b = button(c("matchAll"), () => show("match")); b.disabled = !canEditPlan(); return b; };
function shopView(show, message = "") {
  const box = el("div", "cat-view"), list = shoppingList(planStoreys()), status = el("p", "cat-status", message);
  status.setAttribute("role", "status");
  box.append(el("p", "t", c("shopIntro")));
  if (!list.lines.length && !list.estimates.length) { box.append(el("p", "cat-empty", c("shopNone")), matchButton(show)); return box; }
  const rows = el("div", "cat-list");
  for (const l of list.lines) {
    const p = l.product, row = el("div", "cat-row"), text = el("div", "cat-text"), act = el("div", "cat-act"), name = title(p.name || p.sku);
    name.prepend(l.qty + " × ");
    text.append(name, el("small", null, [p.brand, p.sku, p.colorName, sellerOf(p)].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ")), el("small", "cat-size", sizeText(p)), el("small", null, l.places.join(", ")));
    if (l.resized) text.append(el("small", "cat-warn", c("resized", { n: l.resized, size: sizeText(p) })));
    if (p.stock === "out") text.append(el("small", "cat-warn", c("out")));
    act.append(el("span", "cat-price", l.total ? money(l.total, p.currency) : ""), el("small", null, l.qty > 1 && p.price ? money(p.price, p.currency) + " " + c("each") : ""));
    const link = pageLink(p, "cat-link");
    if (p.url) link.textContent = c("buy");
    act.append(link);
    row.append(picture({ ...p, type: l.items[0].type }), text, act);
    rows.append(row);
  }
  if (list.estimates.length) rows.append(el("h4", "cat-group", c("noProduct")));
  for (const group of list.estimates) {
    const row = el("div", "cat-row"), text = el("div", "cat-text");
    const name = title(flabel(group.type) || group.type);
    name.prepend(group.qty + " × ");
    text.append(name, el("small", null, group.places.join(", ")));
    row.append(text, el("span", "cat-price", group.total ? money(group.total, "ILS") : c("noPrice")));
    rows.append(row);
  }
  const foot = el("div", "cat-total"), extra = list.unpriced ? c("unpriced", { n: list.unpriced }) : "";
  if (list.totals.length)
    foot.append(el("small", null, c("catalogueTotal") + " " + list.totals.map((x) => money(x.total, x.currency)).join(" + ")));
  foot.append(el("strong", null, c("furnitureEstimate") + " " + money(list.estimateILS, "ILS")),
    el("small", null, c("estimateScope")), el("small", null, extra));
  const act = el("div", "cat-bar"), refresh = button(c("refresh"), async () => {
    refresh.disabled = true;
    const said = await refreshPrices(list.lines, status);
    if (said !== null) show("shop", said);
  });
  refresh.disabled = !list.lines.some((l) => l.product.url) || !canEditPlan();
  act.append(button(c("csv"), () => downloadCSV("shopping-list.csv", shoppingCSV(list, c("csvTitles").split("|"), c("noProduct"))), "btn-accent"), refresh, matchButton(show));
  const end = el("div", "cat-end");
  end.append(foot, act, status);
  box.append(rows, end);
  return box;
}

export function openCatalogs(tab = view.tab) {
  const dlg = openModal(c("title"));
  dlg.modal.classList.add("cat-modal");
  const tabs = el("div", "cat-tabs"), body = el("div");
  tabs.setAttribute("role", "tablist");
  let ask = 0;
  async function show(name, message) {
    const asked = ++ask;
    view.tab = name === "match" ? "shop" : name;
    tabs.replaceChildren(...["products", "import", "shop"].map((id) => {
      const b = button(c("tab_" + id), () => show(id), id === view.tab ? "on" : "");
      b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(id === view.tab));
      return b;
    }));
    let catalogs = [];
    try { catalogs = await loadCatalogs(); } catch { if (name === "products") flash(catError("store"), "error"); }
    if (asked !== ask) return;
    body.replaceChildren(name === "import" ? importView(catalogs, (said) => { flash(said, "success"); show("products"); }) : name === "match" ? matchView(dlg, catalogs, show) : name === "shop" ? shopView(show, message) : productsView(dlg, catalogs, show));
  }
  dlg.body.append(tabs, body);
  dlg.actions.append(button(c("close"), dlg.close));
  show(tab);
}

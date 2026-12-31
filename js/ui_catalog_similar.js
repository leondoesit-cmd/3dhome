/* Real products for pieces that already stand in the plan: for the selected one
   (inspector "Buy similar"), and for everything not yet linked to a product
   (shopping list "Find products for the rest"). */
import { canEditPlan, S } from "./state.js";
import { flash, openModal, updateCost } from "./ui.js";
import { pushHistory } from "./history.js";
import { flabel } from "./furniture.js";
import { fmtLen, hebrewUnits } from "./display_units.js";
import { itemColour } from "./items_bulk.js";
import { reseatHeldItems } from "./item_align.js";
import { render2D } from "./plan2d.js";
import { fillProps } from "./ui_props.js";
import { refreshTree } from "./ui_tree.js";
import { swapForProduct, swappable } from "./catalog/app_preset.js";
import { alikePieces, similarProducts } from "./catalog/similar.js";
import { loadCatalogs, saveCatalog } from "./catalog/store.js";
import { catError, catText as c } from "./catalog_strings.js";
import { button, el, needsSize, openCatalogs, productRow, sizeFromPage, sizeText } from "./ui_catalog.js";

const pieceOf = (it) => ({ type: it.type, w: it.w, d: it.d, h: it.h, colour: itemColour(it) });
const moreRoom = (product, it, over) => (over.length ? c("bigger", { sides: over.map((k) => c("side_" + k) + " \u2068+" + hebrewUnits(fmtLen(product[k] - it[k], "furniture")) + "\u2069").join(", ") }) : "");

let busy = false;
/** Every one of `items` becomes the product, in one undo step. -> done */
async function swap(items, product, catalog, dlg, status) {
  if (busy) return false;
  if (needsSize(product)) {
    busy = true; status.textContent = c("readingSize");
    const found = await sizeFromPage(product).catch(() => false);
    busy = false;
    if (found) saveCatalog(catalog).catch(() => {}); else flash(c("noSize", { name: flabel(product.type) }), "info");
    if (!dlg.modal.isConnected) return false;
  }
  const live = items.filter((it) => S.items.includes(it) && swappable(it));
  if (!live.length) return false;
  pushHistory();
  for (const it of live) swapForProduct(it, product);
  reseatHeldItems();
  S.dirty3D = true;
  render2D(); fillProps(); refreshTree(); updateCost();
  flash(c("swapped", { name: product.name || product.sku }), "success");
  return true;
}

/* Every product of that kind, nearest first, for pieces that are alike. */
function openFor(items, catalogs, after) {
  const it = items[0], dlg = openModal(c("simTitle", { name: flabel(it.type) })), list = el("div", "cat-list"), status = el("p", "cat-status");
  dlg.modal.classList.add("cat-modal");
  status.setAttribute("role", "status");
  const place = async (product, catalog) => { if (await swap(items, product, catalog, dlg, status)) { dlg.close(); after?.(); } };
  const draw = () => {
    const rows = similarProducts(pieceOf(it), catalogs);
    status.textContent = rows.length ? c("simIntro", { size: sizeText(it) }) : c("simNone", { name: flabel(it.type) });
    list.replaceChildren(...rows.map(({ product, catalog, over }) => productRow(product, { catalog, place, redraw: draw, verb: "swap", note: moreRoom(product, it, over) })));
  };
  draw();
  dlg.body.append(status, list);
  dlg.actions.append(button(c("tab_import"), () => { dlg.close(); openCatalogs("import"); }), button(c("close"), dlg.close));
}

export async function openSimilar() {
  const it = S.sel?.kind === "item" ? S.sel.ref : null;
  if (!it || !canEditPlan()) return;
  if (!swappable(it)) { flash(c("simNot"), "info"); return; }
  let catalogs = [];
  try { catalogs = await loadCatalogs(); } catch { flash(catError("store"), "error"); return; }
  if (S.sel?.ref !== it) return;
  if (!catalogs.length) { openCatalogs("import"); flash(c("none"), "info"); return; }
  openFor([it], catalogs);
}

/* The open storey, kind by kind: the nearest product for what has none yet. */
export function matchView(dlg, catalogs, show) {
  const box = el("div", "cat-view"), status = el("p", "cat-status"), list = el("div", "cat-list"), none = new Map();
  status.setAttribute("role", "status");
  const again = () => { if (dlg.modal.isConnected) show("match"); };
  let found = 0;
  for (const items of alikePieces(S.items.filter((it) => !it.product && swappable(it)))) {
    const it = items[0], [best] = similarProducts(pieceOf(it), catalogs, { max: 1, near: true }), name = flabel(it.type);
    if (!best) { none.set(name, (none.get(name) || 0) + items.length); continue; }
    found++;
    const head = el("div", "cat-match"), place = async (product, catalog) => { if (await swap(items, product, catalog, dlg, status)) again(); };
    head.append(el("strong", null, items.length + " × "), el("small", "cat-size", sizeText(it)), button(c("matchMore"), () => openFor(items, catalogs, again)));
    head.firstChild.append(el("bdi", null, name));
    list.append(head, productRow(best.product, { catalog: best.catalog, place, redraw: again, verb: "swap", note: moreRoom(best.product, it, best.over) }));
  }
  box.append(el("p", "t", c(found ? "matchIntro" : catalogs.length ? "matchNothing" : "none")), status, list);
  if (none.size) box.append(el("p", "cat-status", c("matchNone", { names: [...none].map(([name, n]) => (n > 1 ? n + " × " : "") + name).join(", ") })));
  const act = el("div", "cat-bar");
  act.append(button(c("tab_shop"), () => show("shop")), button(c("tab_import"), () => show("import")));
  box.append(act);
  return box;
}

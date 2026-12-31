/* Slide-in side drawers under the docked pro ribbon (js/pro_ribbon.js).
   A narrow desktop window slides the Library/inspector off-canvas without
   body.compact-nav, so a tool that needs one opens it by where it is, not by
   that class; and the drawers start below the ribbon, wherever it ends. */
export function openLayers(doc = document) {
  if (doc.body.classList.contains("pro-compact")) {
    if (!doc.body.classList.contains("ps-layers-open")) doc.getElementById("psLayersChip")?.click();
    return true;
  }
  return !!window.__proShowLeftTab?.("layers");
}

export function openCabinetTabDrawer(tab, doc = document) {
  const side = doc.querySelector(`#cabdes [data-pane="${tab}"]`)?.closest("[data-side]")?.dataset.side;
  if (!side) return;
  const key = side === "L" ? "design" : "props";
  const nav = doc.querySelector(`#cabdes.cb-compact [data-cbnav="${key}"]`);
  if (nav && !nav.classList.contains("active")) nav.click();
}

export function revealPanel(el, run) {
  if (el.id === "plan-room-palette") {
    run("tool:roomstamp");
    el.classList.remove("auto-collapsed");
  }
  const pane = el.closest("[data-left-pane]");
  const own = el.closest("[data-ps-pane]");
  if (own && document.body.classList.contains("studio")) window.__proShowLeftTab?.(own.dataset.psPane);
  if (pane) {
    window.__plannerChrome?.setLeftTab(pane.dataset.leftPane);
    showLeftIfHidden();
  }
  if (el.closest("#right-inspector")) showRightIfHidden();
}

function offCanvas(id, side) {
  const el = document.getElementById(id);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return side === "left" ? r.right <= 1 : r.left >= window.innerWidth - 1;
}

export function showLeftIfHidden() {
  if (document.body.classList.contains("studio")) return;
  if (document.body.classList.contains("compact-nav") || offCanvas("left-sidebar", "left")) document.body.classList.add("show-left");
}

export function showRightIfHidden() {
  if (document.body.classList.contains("studio")) {
    window.dispatchEvent(new Event("studio-details"));
    return;
  }
  if (document.body.classList.contains("compact-nav") || offCanvas("right-inspector", "right")) document.body.classList.add("show-right");
}

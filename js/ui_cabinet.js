import { keepSizes } from "./text_dir.js";
import { desLen } from "./cabinet_design_strings.js";
import { captureCabinetSession, restoreCabinetSession } from "./cabinet_session.js";
import { dockOnOpen, dockOnClose } from "./ui_cabinet_dock.js";
// Cabinet designer overlay chrome: open/close, size, history, keyboard and wiring.
// Elevation drawing lives in ui_cabinet_view.js; inspector panes in ui_cabinet_inspect.js.

import { canEditPlan, S, clamp, fin, touchItem3D, uid } from "./state.js";
import { select, fillProps } from "./ui_props.js";
import { executeCommand, itemPlaceCommand } from "./commands/index.js";
import { dropPoint } from "./plan_view.js";
import { clearCabinetVSpanCache, invalidateItemVSpan } from "./furniture.js";
import { getLang } from "./i18n.js";
import { render2D } from "./plan2d.js";
import { pushHistory, hasActiveHistoryOwner, captureHistorySession, restoreHistorySession } from "./history.js";
import { markDirty } from "./persist.js";
import { planCabinetFix, applyCabinetFix as commitCabinetFix } from "./cabinet/fixes.js";
import { createHistory } from "./edit_history.js";
import { createHistoryPanel } from "./ui_history.js";
import { updateCost } from "./ui_tree.js";
import {
  FAM, makeSpec, specOf, famOf, defaultPreset, makeBlankSpec, layoutCab,
  secLabel, doorLabel, famLabel, presetLabel, cabSummary, cabPrice, checkCab,
} from "./cabinet.js";
import { partCode } from "./part_codes.js";
import { ceilingHeight } from "./elevation.js";
import { openNest, isNestOpen } from "./ui_nest.js";
import { openCabinetShop, closeCabinetShop } from "./ui_cabinet_shop.js";
import { nest, panelsOf } from "./nest.js";
import { cabinetProductionPreset } from "./cabinet_production_presets.js";
import { mountCabinetWidthBinding } from "./ui_cabinet_width_binding.js";
import { fitPanelSelectionButtons, highlightCabinetMesh, onCabinetPanelSelection, showCabinetPanelSelection } from "./ui_cabinet_panel_selection.js";
import {
  CAB_LIMITS, syncCabinetDefinition, requestCabinetDimension, applyCabinetDimension,
} from "./parametric_cabinet.js";
import { displayUnit, toDisp } from "./display_units.js";
import { parseCabinetDimension, formatCabinetDimension } from "./cabinet_units.js";
import { api, E, T, el, btn, sp, ico, grp, formatCm, formatCmInput, AXES, isEn } from "./ui_cabinet_ctx.js";
import {
  sizeCanvas, setMode, setAxis, syncHint, syncViewPreferences, draw, queueDraw, wireCanvas,
  setTool, exportPNG, initPreview, updatePreview, renderPreview, queueRuntimePreview, cancelRuntimePreview,
  closeSizeEdit,
} from "./ui_cabinet_view.js";
import "./ui_cabinet_agent.js"; // registers the designer's AI adapter
import { initCabinetMobile, disposeCabinetMobile, refreshCabinetMobile, showCabinetPropertiesMobile } from "./ui_cabinet_mobile.js";
import {
  registerEditor, editorSwitchHTML, wireEditorSwitch, wireShell,
  projectChipHTML, shellActionsHTML, commandBarHTML, aiStatusHTML,
} from "./pro_shell.js";
import {
  fillHits, applySearch, fillFamilies, fillPresets, startBlank, fillInspector,
  splitSection, delSection, splitColumn, dupColumn, delColumn, fillLook, fillTechnical,
  fillChecks, saveUserPreset, fillMine, fillHardware, fillBOM, exportBOM,
  moveColumnBy, moveSectionBy, openProductionSetup,
} from "./ui_cabinet_inspect.js";
import { clearPicks, deletePicked, pickedNow, picking } from "./ui_cabinet_multi.js";
import { mountSections } from "./ui_cabinet_sections.js";
import { fillSite, followRun } from "./ui_cabinet_site.js";
import { neighbourSelection } from "./cabinet_layout_ops.js";
import { pluralKey, statusSegments } from "./cabinet_chrome_logic.js";
import { initCabinetUI } from "./cabinet_launch.js";
export { initCabinetUI };
export { newCabinet };

var cabinetListeners = null;
function destroyDOM() {
  cancelRuntimePreview();
  if (cabinetListeners) cabinetListeners.abort();
  E.pv?.dispose();
  E.pv = null;
  E.swapView = null; // it closes over elements that are about to be removed
  E.cv = null;
  E.cx = null;
  if (E.host) E.host.remove();
  E.host = null;
}

function buildDOM() {
  cabinetListeners = new AbortController();
  E.lang = getLang();
  E.host = el("div", "", "");
  E.host.id = "cabdes";
  E.host.innerHTML =
    '<div class="cb-head">' +
    '<div class="cb-head-main">' +
    '<div class="cb-logo"><i class="ph ph-lockers"></i> <b>' + T("title") + "</b>" +
    projectChipHTML() +
    '<span class="cb-sub" id="cbSub"></span><span class="cb-session" id="cbSession" role="status" aria-live="polite"></span></div>' +
    editorSwitchHTML("cab", "cb-editors") +
    '<div class="cb-levels" role="tablist" aria-label="' + T("levelsAria") + '">' +
    '<button type="button" data-level="composition" class="on"><i class="ph ph-layout"></i> ' + T("levelCompose") + '</button>' +
    '<button type="button" data-level="technical"><i class="ph ph-sliders-horizontal"></i> ' + T("levelTechnical") + '</button>' +
    '<button type="button" data-level="advanced"><i class="ph ph-cube-focus"></i> ' + T("levelAdvanced") + '</button>' +
    '</div>' +
    '<div class="cb-actions">' +
    shellActionsHTML() +
    '<div class="cb-history-actions" aria-label="' + T("historyAria") + '">' +
    '<button id="cbUndo" title="Ctrl+Z" aria-label="' + T("undo") + '"><i class="ph ph-arrow-u-up-left"></i></button>' +
    '<button id="cbRedo" title="Ctrl+Y" aria-label="' + T("redo") + '"><i class="ph ph-arrow-u-up-right"></i></button></div>' +
    '<button id="cbRevert" aria-label="' + T("revert") + '" title="' + T("cancelTip") + '"><i class="ph ph-arrow-counter-clockwise"></i> ' + T("revert") + "</button>" +
    '<button id="cbClose" class="btn-accent" title="' + T("close") + '"><i class="ph ph-check"></i> ' + T("close") + "</button>" +
    "</div></div>" +
    '<div class="cb-context-bar">' +
    '<div class="cb-control-group cb-size-group"><span class="cb-group-title">' + T("cabinetSize") + '</span>' +
    '<label class="cb-scope-note"><span class="cb-scope-cap">' + T("editScopeShort") + '</span><select id="cbEditScope" title="' + T("editScope") + '" aria-label="' + T("editScope") + '"><option value="instance">' + T("scopeInstance") + '</option><option value="linked">' + T("scopeLinked") + '</option></select></label><div class="cb-dims">' +
    '<label><span>' + T("width") + '</span><span class="cb-number"><input id="cbW" type="number" inputmode="decimal"><em>' + displayUnit("cabinet") + '</em></span></label>' +
    '<label><span>' + T("depth") + '</span><span class="cb-number"><input id="cbD" type="number" inputmode="decimal"><em>' + displayUnit("cabinet") + '</em></span></label>' +
    '<label><span>' + T("height") + '</span><span class="cb-number"><input id="cbH" type="number" inputmode="decimal"><em>' + displayUnit("cabinet") + '</em></span></label>' +
    '</div></div>' +
    '<div class="cb-context-sep"></div>' +
    '<div class="cb-control-group cb-preview-group"><span class="cb-group-title">' + T("preview") + '</span><div class="cb-preview-controls">' +
    '<div class="cb-slider-wrap">' +
    '<div class="cb-slider-hdr"><span id="cbOpenLabel">🔒 ' + T("closed") + '</span><span id="cbOpenVal">0%</span></div>' +
    '<input id="cbOpen" type="range" min="0" max="100" value="0" list="cbOpenStages" aria-label="' + T("openDoors") + '">' +
    '<datalist id="cbOpenStages"><option value="0"><option value="40"><option value="80"><option value="100"></datalist>' +
    '<div class="cb-stage-chips">' +
    '<button type="button" class="cb-chip-stage" data-v="0" title="' + T("closed") + '" aria-label="' + T("closed") + '"><i class="ph ph-door"></i><span> 0%</span></button>' +
    '<button type="button" class="cb-chip-stage" data-v="40" title="' + T("openDoors") + '" aria-label="' + T("openDoors") + '"><i class="ph ph-door-open"></i><span> ' + T("doorsStage") + '</span></button>' +
    '<button type="button" class="cb-chip-stage" data-v="80" title="' + T("drawersStage") + '" aria-label="' + T("drawersStage") + '"><i class="ph ph-archive"></i><span> ' + T("drawersStage") + '</span></button>' +
    '<button type="button" class="cb-chip-stage" data-v="100" title="' + T("fullStage") + '" aria-label="' + T("fullStage") + '"><i class="ph ph-arrows-out-line-horizontal"></i><span> ' + T("fullStage") + '</span></button>' +
    '</div></div>' +
    '<label class="cb-cb"><input id="cbShowDoors" type="checkbox" checked><span><i class="ph ph-door-open"></i> ' + T("showDoors") + "</span></label>" +
    "</div></div></div></div>" +
    '<div class="cb-body">' +
    '<div class="cb-panel cb-left">' +
    '<div class="cb-search"><i class="ph ph-magnifying-glass"></i>' +
    '<input id="cbSearch" type="text" autocomplete="off" aria-label="' + T("searchPh") + '" placeholder="' + T("searchPh") + '">' +
    '<button id="cbSearchX" title="' + T("clear") + '"><i class="ph ph-x"></i></button></div>' +
    /* Everything the panel can show is an icon in a group, four to a row, and
       the group below shows whichever one is pressed. Hovering any of them
       says what it is — nothing here relies on a caption. */
    grp("design", [
      ico("tab", "fams", "ph-squares-four", "family"),
      ico("tab", "presets", "ph-cards-three", "presets"),
      ico("act", "blank", "ph-selection-plus", "blank"),
    ]) +
    grp("mine", [
      ico("act", "save", "ph-floppy-disk", "savePreset"),
      ico("tab", "mine", "ph-folder-open", "loadPreset"),
    ], "cb-pair") +
    '<div class="cb-tabs cb-fill" data-side="L">' +
    '<div class="cb-pane" data-pane="fams"><h4 id="cbFamsTitle">' + T("family") + '</h4>' +
    '<div id="cbFams" class="cb-chips"></div><div class="cb-note">' + T("applyFam") + "</div></div>" +
    '<div class="cb-pane" data-pane="presets"><div id="cbActs" class="cb-hits"></div>' +
    '<div id="cbPresets" class="cb-presets"></div>' +
    '<div id="cbNoHits" class="cb-note" style="display:none">' + T("noHits") + "</div></div>" +
    '<div class="cb-pane" data-pane="mine"><div id="cbMine" class="cb-presets"></div></div>' +
    "</div></div>" +
    '<div class="cb-mid">' +
    '<div class="cb-tools" id="cbTools">' +
    '<button data-tool="" class="on" aria-keyshortcuts="Escape" title="' + T("toolSel") + '"><i class="ph ph-cursor"></i> ' + T("toolSel") + "</button>" +
    '<button data-tool="vwall" aria-keyshortcuts="V" title="' + T("toolV") + '"><i class="ph ph-columns-plus-right"></i> ' + T("toolV") + "</button>" +
    '<button data-tool="hwall" aria-keyshortcuts="H" title="' + T("toolH") + '"><i class="ph ph-rows-plus-bottom"></i> ' + T("toolH") + "</button>" +
    '<button data-tool="erase" aria-keyshortcuts="X" title="' + T("toolErase") + '"><i class="ph ph-eraser"></i> ' + T("toolErase") + "</button>" +
    '<button data-tool="panelpick" title="' + T("toolPanel") + '"><i class="ph ph-selection"></i> ' + T("toolPanel") + "</button>" +
    "</div>" +
    '<div class="cb-views" id="cbViews">' +
    '<div class="cb-vgroup cb-vmodes">' +
    '<button data-mode="2d" class="on">2D</button><button data-mode="3d">3D</button>' +
    '<button data-mode="split" title="' + T("vSplitTip") + '"><i class="ph ph-columns"></i>' + T("vSplit") + "</button>" +
    "</div>" +
    '<div class="cb-vgroup cb-vaxes" id="cbAxes">' +
    '<button data-ax="front" class="on" title="' + T("vFront") + '"><i class="ph ph-square"></i>' + T("vFront") + "</button>" +
    '<button data-ax="back" title="' + T("vBack") + '"><i class="ph ph-square-half"></i>' + T("vBack") + "</button>" +
    '<button data-ax="left" title="' + T("vLeft") + '"><i class="ph ph-arrow-line-left"></i>' + T("vLeft") + "</button>" +
    '<button data-ax="right" title="' + T("vRight") + '"><i class="ph ph-arrow-line-right"></i>' + T("vRight") + "</button>" +
    '<button data-ax="top" title="' + T("vTop") + '"><i class="ph ph-arrow-line-up"></i>' + T("vTop") + "</button>" +
    '<button data-ax="bottom" title="' + T("vBottom") + '"><i class="ph ph-arrow-line-down"></i>' + T("vBottom") + "</button>" +
    '<div class="cb-v45">' +
    '<button data-ax="fl" title="45°">◤</button><button data-ax="fr" title="45°">◥</button>' +
    '<button data-ax="bl" title="45°">◣</button><button data-ax="br" title="45°">◢</button>' +
    "</div></div>" +
    // a preference rather than a tool, so it sits apart from the four of them
    '<div class="cb-vgroup cb-vdraw"><button id="cbSnap" class="on" title="' + T("snapTip") +
    '"><i class="ph ph-magnet"></i> <span>' + T("snapOn") + "</span></button>" +
    // likewise a preference, and one that only the projected views answer to
    '<button id="cbHid" class="on" title="' + T("hidTip") +
    '"><i class="ph ph-square-split-horizontal"></i> <span>' + T("hidOn") + "</span></button>" +
    '<button id="cbKeys" aria-keyshortcuts="?" title="' + T("keysTip") + '"><i class="ph ph-keyboard"></i> <span>' + T("keysTitle") + "</span></button></div>" +
    "</div>" +
    '<canvas id="cbCanvas"></canvas><div id="cb3dHost" class="cb-3dhost"></div>' +
    '<div class="cb-hint">' + T("hint") + "</div>" + commandBarHTML("cab") + "</div>" +
    '<div class="cb-panel cb-right">' +
    '<div class="cb-sec cb-prev-wrap"><canvas id="cbPrev"></canvas><span class="cb-view-chip">' + T("thumb3d") + "</span></div>" +
    // Round-6 right column: the other view on top (the elevation while the
    // middle shows 3D), then what is being edited — see fillIdCard()
    '<button type="button" class="cb-sec cb-elev-thumb" id="cbElevThumb" hidden title="' + T("thumbElevTip") + '"><canvas></canvas><span class="cb-view-chip">' + T("thumbElev") + "</span></button>" +
    '<div class="cb-idcard" id="cbIdCard"></div>' +
    '<p class="cb-note" id="cbSelectedPanel" role="status" hidden></p>' +
    grp("edit", [
      ico("tab", "insp", "ph-cursor-click", "inspTab"),
      ico("tab", "look", "ph-paint-brush", "front"),
      ico("tab", "hw", "ph-nut", "hardware"),
      ico("tab", "site", "ph-ruler", "site"), ico("tab", "hist", "ph-clock-counter-clockwise", "history"),
    ], "cb-seg") +
    grp("review", [
      ico("tab", "checks", "ph-seal-check", "checks", '<span id="cbChkBadge" class="cb-badge"></span>'),
      ico("tab", "bom", "ph-list-numbers", "summary"),
      ico("act", "nest", "ph-scissors", "cutPlan"), ico("act", "shop", "ph-toolbox", "workshopTools"),
      ico("act", "png", "ph-image", "pngExport"), ico("act", "client", "ph-presentation-chart", "clientPage"), ico("act", "install", "ph-blueprint", "installation"),
    ], "", '<span id="cbBomBadge" class="cb-hprice"></span>') +
    '<div class="cb-tabs cb-fill" data-side="R">' +
    '<div class="cb-pane" data-pane="insp"><h4 id="cbInspTitle">' + T("section") + '</h4><div id="cbInsp"></div></div>' +
    '<div class="cb-pane" data-pane="technical"><h4>' + T("technicalTitle") + '</h4><div id="cbTechnical"></div></div>' +
    '<div class="cb-pane" data-pane="look"><div id="cbLook"></div></div>' +
    '<div class="cb-pane" data-pane="hw"><div id="cbHw"></div></div><div class="cb-pane" data-pane="site"><div id="cbSite"></div></div>' +
    '<div class="cb-pane" data-pane="hist"><div id="cbHist"></div></div>' +
    '<div class="cb-pane" data-pane="checks"><div id="cbChecks"></div></div>' +
    '<div class="cb-pane" data-pane="bom"><div id="cbBom"></div>' +
    '<button id="cbCsv" class="cb-wide"><i class="ph ph-file-csv"></i> ' + T("csv") + "</button></div>" +
    "</div>" +
    '<div class="cb-prodstats" id="cbProdStats"></div>' +
    "</div>" +
    '<div id="cbStatus" class="cb-statusbar" role="status" aria-live="polite"></div>' +
    '<div id="cbSizeDlg" class="cb-size-dlg" hidden role="dialog" aria-modal="true" aria-labelledby="cbSizeDlgTitle">' +
    '<div class="cb-size-dlg-card">' +
    '<h3 id="cbSizeDlgTitle"></h3>' +
    '<p id="cbSizeDlgMsg"></p>' +
    '<div id="cbSizeDlgIssues"></div>' +
    '<div id="cbSizeDlgChoices"></div>' +
    '<button type="button" id="cbSizeDlgKeep"></button>' +
    "</div></div>" +
    '<div id="cbKeysDlg" class="cb-size-dlg" hidden role="dialog" aria-modal="true" aria-labelledby="cbKeysTitle">' +
    '<div class="cb-size-dlg-card cb-keys-card">' +
    '<h3 id="cbKeysTitle"><i class="ph ph-keyboard"></i> ' + T("keysTitle") + "</h3>" +
    '<dl class="cb-keys">' + keysHTML() + "</dl>" +
    '<button type="button" id="cbKeysClose" class="cb-wide">' + T("close") + "</button>" +
    "</div></div>";
  document.body.appendChild(E.host);
  // the status bar belongs under the body, not inside its three columns
  var statusBar = E.host.querySelector("#cbStatus"), bodyEl = E.host.querySelector(".cb-body");
  if (statusBar && bodyEl) bodyEl.after(statusBar);

  E.host.querySelector("#cbClose").addEventListener("click", closeCabinet);
  wireEditorSwitch(E.host);
  wireShell(E.host, "cab");
  E.host.querySelector("#cbRevert").addEventListener("click", revert);
  // the cut plan and the PNG hang off the review icons now (see wireTabs);
  // only the CSV still sits inside the bill itself, next to the table it dumps
  E.host.querySelector("#cbCsv").addEventListener("click", exportBOM);
  E.host.querySelector("#cbUndo").addEventListener("click", undo);
  E.host.querySelector("#cbRedo").addEventListener("click", redo);
  onCabinetPanelSelection(() => {
    if (!E.open) return;
    fitPanelSelectionButtons(E.host);
    showCabinetPanelSelection(E.host.querySelector("#cbSelectedPanel"), E.boardInstances || []);
    highlightCabinetMesh(E.pv?.grp);
    draw(); renderPreview();
  }, {signal:cabinetListeners.signal});
  E.refreshWidthBinding = mountCabinetWidthBinding(E.host.querySelector('[data-pane="checks"]'), () => E.it,
    (binding, resize, alternativeId) => {
      if (resize && !applyCabinetDimension(E.draft || S, E.it, resize, alternativeId, {scope:"instance"})) return false;
      E.it.cabinetWidthBinding = binding;
      act(getLang() === "he" ? "עדכון רוחב מקושר" : "Update linked width");
      syncDimInputs(); changed(true, false); return true;
    }, () => {
      delete E.it.cabinetWidthBinding;
      act(getLang() === "he" ? "הסרת קישור רוחב" : "Remove width binding");
      changed(false, false);
    });
  E.host.querySelectorAll(".cb-levels [data-level]").forEach(function (button) {
    button.addEventListener("click", function () {
      setLevel(button.getAttribute("data-level"));
    });
  });
  E.histPanel = createHistoryPanel(H, {
    title: T("history"),
    showBaseline: true,
    scope: specScope,
    onPick: specPick,
  });
  E.host.querySelector("#cbHist").appendChild(E.histPanel.el);
  var u = displayUnit("cabinet");
  ["W", "D", "H"].forEach(function (k) {
    var dim = E.host.querySelector("#cb" + k);
    dim.type = "text";
    dim.inputMode = "text";
    var limit = CAB_LIMITS[k === "W" ? "width" : k === "D" ? "depth" : "height"];
    dim.min = toDisp(limit.min, "cabinet");
    dim.max = toDisp(limit.max, "cabinet");
    dim.step = u === "mm" ? "1" : "0.1";
    dim.title = T(k === "W" ? "width" : k === "D" ? "depth" : "height") + " (" + u + ")";
    dim.addEventListener("change", function () {
      applyOverallSize(k === "W" ? "width" : k === "D" ? "depth" : "height", this);
    });
    dim.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        applyOverallSize(k === "W" ? "width" : k === "D" ? "depth" : "height", this);
        if (!isSizeDlgOpen()) { this.focus(); this.select(); }
      }
    });
  });
  E.host.querySelector("#cbSizeDlgKeep").addEventListener("click", dismissSizeDlg);
  E.host.querySelector("#cbKeys").addEventListener("click", function () { showKeys(true); });
  E.host.querySelector("#cbKeysClose").addEventListener("click", function () { showKeys(false); });
  E.host.querySelector("#cbKeysDlg").addEventListener("click", function (e) {
    if (e.target === this) showKeys(false); // a click on the backdrop
  });
  E.host.querySelector("#cbOpen").addEventListener("input", function () {
    var val = +this.value / 100;
    E.it.runtimeState = E.it.runtimeState || {};
    E.it.runtimeState.cabinetOpen = val;
    sp().open = val;
    syncOpenUI(val);
    runtimeChanged();
  });
  E.host.querySelectorAll(".cb-chip-stage").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var val = +this.getAttribute("data-v") / 100;
      E.it.runtimeState = E.it.runtimeState || {};
      E.it.runtimeState.cabinetOpen = val;
      sp().open = val;
      syncOpenUI(val);
      runtimeChanged();
    });
  });
  E.host.querySelector("#cbShowDoors").addEventListener("change", function () {
    E.showDoors = this.checked;
    draw();
  });

  E.host.querySelectorAll("#cbTools button[data-tool]").forEach(function (b) {
    b.addEventListener("click", function () {
      setTool(b.getAttribute("data-tool") || null);
    });
  });
  wireTabs();
  var sIn = E.host.querySelector("#cbSearch");
  sIn.addEventListener("input", function () {
    E.q = this.value.trim().toLowerCase();
    applySearch();
  });
  sIn.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && this.value) {
      e.stopPropagation(); // the first Escape clears the search, not the overlay
      this.value = "";
      E.q = "";
      applySearch();
    }
  });
  E.host.querySelector("#cbSearchX").addEventListener("click", function () {
    sIn.value = "";
    E.q = "";
    applySearch();
    sIn.focus();
  });

  E.host.querySelector("#cbSnap").addEventListener("click", function () {
    // the size discipline is a preference, not a mode: it stays where it was
    // put and applies to whichever tool is in hand
    E.snap = !E.snap;
    this.classList.toggle("on", E.snap);
    this.setAttribute("aria-pressed", E.snap ? "true" : "false");
    this.querySelector("span").textContent = T(E.snap ? "snapOn" : "snapOff");
    E.ghost = null;
    draw();
  });
  E.host.querySelector("#cbHid").addEventListener("click", function () {
    /* Off is not just "stop dashing": a part that is wholly behind another is
       dropped from the drawing altogether, so what is left is exactly what the
       eye would see standing at this angle. */
    E.hid = !E.hid;
    this.classList.toggle("on", E.hid);
    this.setAttribute("aria-pressed", E.hid ? "true" : "false");
    this.querySelector("span").textContent = T(E.hid ? "hidOn" : "hidOff");
    draw();
  });
  E.host.querySelectorAll(".cb-vmodes button[data-mode]").forEach(function (b) {
    b.addEventListener("click", function () {
      setMode(b.getAttribute("data-mode"));
    });
  });
  E.host.querySelectorAll("#cbViews button[data-ax]").forEach(function (b) {
    b.addEventListener("click", function () {
      setAxis(b.getAttribute("data-ax"));
    });
  });

  E.cv = E.host.querySelector("#cbCanvas");
  E.cx = E.cv.getContext("2d");
  wireCanvas();
  E.host.querySelector("#cbElevThumb").addEventListener("click", function () { setMode("2d"); });
  initPreview();
  window.addEventListener("resize", function () {
    if (E.open) {
      sizeCanvas();
      draw();
      renderPreview();
    }
  }, { signal: cabinetListeners.signal });
  /* The cut plan opens on top of the designer and edits the same spec: when it
     closes, whatever it changed (material, board thickness) has to show up
     here. */
  window.addEventListener("cabStockChanged", function () {
    if (E.open) changed(true);
  }, { signal: cabinetListeners.signal });
  document.addEventListener("keydown", function (e) {
    // the cut plan sits on top of us and has its own Escape
    if (!E.open || isNestOpen() || document.getElementById?.("cabShop")) return;
    if (isSizeDlgOpen()) {
      if (e.key === "Escape") { e.preventDefault(); dismissSizeDlg(); }
      if (e.key === "Tab") {
        var controls = Array.from(E.host.querySelectorAll("#cbSizeDlg button:not(:disabled)"));
        var at = controls.indexOf(document.activeElement);
        e.preventDefault();
        controls[(at + (e.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
      }
      e.stopImmediatePropagation();
      return;
    }
    if (isKeysOpen()) {
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        showKeys(false);
      }
      if (e.key === "Tab") e.preventDefault(); // one control: keep focus on it
      e.stopImmediatePropagation();
      return;
    }
    var typing = /input|textarea|select/i.test((document.activeElement || {}).tagName || "");
    // a drawing tool owns Escape first — it exits the tool, not the designer
    if (e.key === "Escape" && E.tool) return setTool(null);
    if (e.key === "Escape") return picking() ? clearPicks() : cancelCabinet();
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      return redo();
    }
    if (e.key === "?") {
      e.preventDefault();
      return showKeys(true);
    }
    if (e.key === "/") {
      e.preventDefault();
      return E.host.querySelector("#cbSearch").focus();
    }
    if (e.key === "2") return setMode("2d");
    if (e.key === "3") return setMode("3d");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") return copyColumn();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") return pasteColumn();
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      var toolKey = e.key.toLowerCase();
      if (toolKey === "v") {
        e.preventDefault();
        if (E.mode === "3d" || E.axis !== "front") setAxis("front");
        return setTool(E.tool === "vwall" ? null : "vwall");
      }
      if (toolKey === "h") {
        e.preventDefault();
        if (E.mode === "3d" || E.axis !== "front") setAxis("front");
        return setTool(E.tool === "hwall" ? null : "hwall");
      }
      if (toolKey === "x") {
        e.preventDefault();
        if (E.mode === "3d" || E.axis !== "front") setAxis("front");
        return setTool(E.tool === "erase" ? null : "erase");
      }
    }
    if (!sp()) return;
    if (!E.sel) E.sel = { col: 0, sec: 0 };
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (pickedNow().length) deletePicked(); else if (E.sel.sec != null) delSection();
      else delColumn();
    } else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key) && e.altKey) {
      // Alt+arrow moves the selected thing itself; the arrows follow the
      // drawing, which reads left-to-right in either language
      e.preventDefault();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") moveColumnBy(e.key === "ArrowRight" ? 1 : -1);
      else moveSectionBy(e.key === "ArrowUp" ? 1 : -1);
    } else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
      // walk the drawing: a column stays a column, and a compartment lands on
      // the one at the same height next door rather than on the bottom one
      e.preventDefault();
      var next = neighbourSelection(layoutCab(E.it), E.sel, e.key);
      if (!next) return;
      E.sel = next;
      draw();
      fillInspector();
    }
  }, { signal: cabinetListeners.signal });
}
function syncDimInputs() {
  if (!E.host || !E.it) return;
  var u = displayUnit("cabinet");
  E.host.querySelectorAll(".cb-dims em").forEach(function (em) { em.textContent = u; });
  E.host.querySelector("#cbW").value = formatCabinetDimension(E.it.w, displayUnit("cabinet"));
  E.host.querySelector("#cbD").value = formatCabinetDimension(E.it.d, displayUnit("cabinet"));
  E.host.querySelector("#cbH").value = formatCabinetDimension(E.it.h, displayUnit("cabinet"));
}

function setLevel(level) {
  if (!E.host) return;
  if (level === "advanced") {
    var item = E.it, draft = E.draft;
    var definition = syncCabinetDefinition(draft || S, item, { propagate: editScope() === "linked", scope: editScope() });
    closeCabinet();
    import("./modeler.js").then(function (modeler) {
      if (draft) modeler.openModeler(null, definition);
      else modeler.openModelerForItem(item);
    });
    return;
  }
  E.level = level;
  E.host.classList.toggle("cb-level-technical", level === "technical");
  E.host.querySelectorAll(".cb-levels [data-level]").forEach(function (candidate) {
    var on = candidate.getAttribute("data-level") === level;
    candidate.classList.toggle("on", on);
    candidate.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (level === "technical") {
    fillTechnical();
    setTab("technical", false);
  } else setTab("insp", false);
  showCabinetPropertiesMobile();
}

/* ---- the keyboard shortcuts sheet ("?") ----
   Every shortcut the designer answers to, in one place, because none of the
   arrow and Alt+arrow moves are visible anywhere else. */
var KEYS = [
  [["←", "→", "↑", "↓"], "keysSel"],
  [["Alt", "+", "←", "→", "↑", "↓"], "keysMove"],
  [["Delete"], "keysDel"],
  [["Ctrl", "+", "C"], ["Ctrl", "+", "V"], "keysCopy"],
  [["Ctrl", "+", "Z"], ["Ctrl", "+", "Y"], "keysUndo"],
  [["V"], ["H"], ["X"], "keysTools"],
  [["Shift"], "keysShift"],
  [["2"], ["3"], "keysView"],
  [["/"], "keysSearch"],
  [["Esc"], "keysExit"],
  [["?"], "keysHelp"],
];
function keysHTML() {
  return KEYS.map(function (rowDef) {
    var label = rowDef[rowDef.length - 1],
      combos = rowDef.slice(0, -1).map(function (combo) {
        return combo.map(function (k) { return k === "+" ? "+" : "<kbd>" + k + "</kbd>"; }).join("");
      });
    return "<dt>" + combos.join(" ") + "</dt><dd>" + T(label) + "</dd>";
  }).join("") + '<dt><i class="ph ph-cursor-click"></i></dt><dd>' + T("keysDbl") + "</dd>";
}
function isKeysOpen() {
  var d = E.host && E.host.querySelector("#cbKeysDlg");
  return !!d && !d.hidden;
}
function showKeys(on) {
  var d = E.host && E.host.querySelector("#cbKeysDlg");
  if (!d) return;
  if (on) {
    E.keysReturn = document.activeElement;
    d.hidden = false;
    d.querySelector("#cbKeysClose").focus();
  } else {
    d.hidden = true;
    if (E.keysReturn && E.keysReturn.isConnected && E.keysReturn.focus) E.keysReturn.focus();
    E.keysReturn = null;
  }
}

function isSizeDlgOpen() {
  var dlg = E.host && E.host.querySelector("#cbSizeDlg");
  return !!(dlg && !dlg.hidden);
}

function dismissSizeDlg() {
  var dlg = E.host && E.host.querySelector("#cbSizeDlg");
  if (dlg) {
    dlg.hidden = true;
    ((E.sizeDlg && E.sizeDlg.inertNodes) || []).forEach(function (entry) { entry.node.inert = entry.was; });
  }
  var input = E.sizeDlg && E.sizeDlg.input;
  E.sizeDlg = null;
  if (input && input.isConnected) input.focus();
  syncDimInputs();
}

function showSizeProposal(dimension, result, input) {
  if (isSizeDlgOpen()) dismissSizeDlg();
  var dlg = E.host.querySelector("#cbSizeDlg");
  if (!dlg) return;
  E.sizeDlg = { dimension: dimension, result: result, input: input };
  dlg.querySelector("#cbSizeDlgTitle").textContent = T("sizeProposal");
  dlg.querySelector("#cbSizeDlgMsg").textContent = result.message || T("sizeProposal");
  var issues = dlg.querySelector("#cbSizeDlgIssues");
  issues.innerHTML = "";
  (result.issues || []).slice(0, 4).forEach(function (issue) {
    var note = el("div", "cb-check cb-" + (issue.level || "warn"));
    note.textContent = issue.msg || issue.message || "";
    issues.appendChild(note);
  });
  var choices = dlg.querySelector("#cbSizeDlgChoices");
  choices.innerHTML = "";
  (result.alternatives || []).forEach(function (choice, index) {
    var button = el("button", index === 0 ? "btn-accent cb-size-choice" : "cb-size-choice");
    var title = document.createElement("strong");
    title.textContent = choice.label;
    button.appendChild(title);
    if (choice.reason) {
      var reason = document.createElement("small");
      reason.textContent = choice.reason;
      button.appendChild(reason);
    }
    button.addEventListener("click", function () {
      commitSizeChoice(result, choice.id);
    });
    choices.appendChild(button);
  });
  dlg.querySelector("#cbSizeDlgKeep").textContent = T("keepSize");
  dlg.hidden = false;
  E.sizeDlg.inertNodes = [];
  var branch = dlg;
  while (branch.parentElement && branch !== document.body) {
    Array.from(branch.parentElement.children).forEach(function (node) {
      if (node === branch || node.tagName === "SCRIPT" || node.tagName === "STYLE") return;
      E.sizeDlg.inertNodes.push({ node: node, was: node.inert }); node.inert = true;
    });
    branch = branch.parentElement;
  }
  (choices.querySelector("button") || dlg.querySelector("#cbSizeDlgKeep")).focus();
}

function commitSizeChoice(result, alternativeId) {
  if (!canEditPlan()) return;
  if (!E.it) return;
  var applied = applyCabinetDimension(E.draft || S, E.it, result, alternativeId, { scope: editScope() });
  dismissSizeDlg();
  if (!applied) {
    flashHint(T("sizeRejected"));
    return;
  }
  act(T("opSize") + " · " + formatCm(E.it.w) + "×" + formatCm(E.it.d) + "×" + formatCm(E.it.h));
  syncDimInputs();
  changed(true);
  // the size you chose to keep left a warning the app can fix: show it, fix and all
  if (checkCab(E.it, ceilingHeight()).some(c => c.fixes?.length)) api.setTab("checks", false);
}

function applyOverallSize(dimension, input) {
  if (!E.it) return;
  var limit = CAB_LIMITS[dimension];
  var value;
  try { value = parseCabinetDimension(input.value, displayUnit("cabinet")); }
  catch (error) { flashHint(error.message); syncDimInputs(); return; }
  if (!limit || !Number.isFinite(value) || Math.abs(value - E.it[limit.field]) < 0.0001) {
    syncDimInputs();
    return;
  }
  var result = requestCabinetDimension(E.it, dimension, value, ceilingHeight());
  if (result.status === "applied") commitSizeChoice(result, null);
  else if (result.status === "proposal") showSizeProposal(dimension, result, input);
  else {
    syncDimInputs();
    flashHint(result.message || T("sizeRejected"));
  }
}

function syncOpenUI(rawVal) {
  if (!E.host) return;
  var v = Math.round((rawVal || 0) * 100);
  var openInput = E.host.querySelector("#cbOpen");
  if (openInput) openInput.value = v;

  var lbl = E.host.querySelector("#cbOpenLabel");
  var valTag = E.host.querySelector("#cbOpenVal");
  if (valTag) valTag.textContent = v + "%";

  if (lbl) {
    var lang = E.lang || getLang();
    if (v === 0) {
      lbl.textContent = lang === "he" ? "🔒 סגור" : "🔒 Closed";
    } else if (v <= 40) {
      var p1 = Math.round((v / 40) * 100);
      lbl.textContent = lang === "he" ? "🚪 דלתות (" + p1 + "%)" : "🚪 Doors (" + p1 + "%)";
    } else if (v <= 80) {
      var p2 = Math.round(((v - 40) / 40) * 100);
      lbl.textContent = lang === "he" ? "🗄️ מגירות ונשלפים (" + p2 + "%)" : "🗄️ Drawers & pull-outs (" + p2 + "%)";
    } else {
      var p3 = Math.round(((v - 80) / 20) * 100);
      lbl.textContent = lang === "he" ? "🔓 פתוח מלא / כספת (" + p3 + "%)" : "🔓 Fully open & safe (" + p3 + "%)";
    }
  }

  var chips = E.host.querySelectorAll(".cb-chip-stage");
  chips.forEach(function (chip) {
    var cv = +chip.getAttribute("data-v");
    if ((cv === 0 && v === 0) || (cv === 40 && v > 0 && v <= 40) ||
        (cv === 80 && v > 40 && v <= 80) || (cv === 100 && v > 80)) {
      chip.classList.add("active");
      chip.setAttribute("aria-pressed", "true");
    } else {
      chip.classList.remove("active");
      chip.setAttribute("aria-pressed", "false");
    }
  });
}

/* ================= open / close ================= */

/* opts.historyPushed: the caller already pushed the undo step this session
   belongs to (the Fit cabinet tool creates the unit and opens it in one
   gesture); a second identical push would be an undo that does nothing. */
export function openCabinet(it, opts) {
  if (!canEditPlan()) return;
  cancelRuntimePreview();
  if (E.host && E.lang !== getLang()) destroyDOM();
  if (!E.host) buildDOM();
  if (!it) return;
  // Any cabinet-ish piece can be converted; anything else gets a fresh unit.
  if (!it.cab) {
    pushHistory();
    it.cab = makeSpec(defaultPreset(famOf(it)), it.w, it.h, it.d);
    if (it.type !== "cabsys") it.type = "cabsys";
  } else if (!(opts && opts.historyPushed)) pushHistory();
  E.draft = opts?.draft || null;
  E.placementDraft = E.draft;
  E.it = it;
  E.multi = []; E.pickMode = false; E.boardDraft = null;
  E.host.querySelector("#cbEditScope").value = "instance";
  /* A Done/open round trip is only a change of workspace visibility. Preserve
     the CAD timeline when it is the same item and the model still matches the
     timeline marker. If the inspector, an import, or another editor changed
     the item while we were closed, stale undo states are deliberately dropped. */
  specOf(E.it);
  var sameItem = !E.draft && (E.histIt === it ||
    (E.histId != null && it.id != null && String(E.histId) === String(it.id)));
  var resumeHistory = sameItem && H.matchesCurrent();
  E.open = true;
  if (!resumeHistory || !E.sel) E.sel = { col: 0, sec: 0 };
  // Use the exact same serializer as history/isEdited; JSON key order is part
  // of the compare key, so hand-building this with d/h swapped reports a false
  // modification even when every value is identical.
  E.base = E.draft ? null : stateOf();
  E.host.style.display = "flex";
  syncDimInputs();
  syncOpenUI(it.runtimeState && fin(it.runtimeState.cabinetOpen) ? it.runtimeState.cabinetOpen : it.cab.open || 0);
  if (resumeHistory) syncUndoButtons();
  else {
    H.clear();
  }
  E.histIt = it;
  E.histId = it.id != null ? it.id : null;
  setTool(null);
  E.q = "";
  E.host.querySelector("#cbSearch").value = "";
  var reopenAxis = resumeHistory && AXES[E.axis] ? E.axis : "front",
    reopenMode = resumeHistory && E.mode === "3d" ? "3d" : "2d";
  E.modeApplied = false;
  // Axis first because setAxis intentionally returns to the drawing; restore a
  // remembered 3D workspace only after the projected view has been selected.
  setAxis(reopenAxis);
  setMode(reopenMode);
  syncViewPreferences();
  fillFamilies();
  fillPresets();
  fillMine();
  sizeCanvas();
  // The compact chrome reads the rails it proxies, so it goes up after the
  // tool/axis/mode above have settled into their opening state.
  initCabinetMobile();
  syncSessionStatus();
  changed(true, false);
  E.base = stateOf();
  syncSessionStatus();
  if (!resumeHistory) {
    /* Rendering touches every derived cabinet rule once. Treat that normalized
       result—not the half-initialized input—as the honest opening checkpoint. */
    H.clear();
    H.seed();
  }
  dockOnOpen(it);
}

export function closeCabinet() {
  if (!E.open) return;
  closeCabinetShop();
  cancelRuntimePreview();
  dismissSizeDlg();
  closeSizeEdit(); // a figure half-typed on the drawing is abandoned, not applied
  if (isKeysOpen()) showKeys(false);
  disposeCabinetMobile();
  const edited = !E.draft && isEdited() && S.items.includes(E.it);
  E.open = false;
  dockOnClose();
  E.host.style.display = "none";
  if (E.draft) E.histIt = E.histId = null;
  E.it = null;
  E.draft = E.placementDraft = E.restoring = null;
  if (edited) window.dispatchEvent(new CustomEvent("planner-items-placed"));
  fillProps();
  S.dirty3D = true;
  updateCost();
  render2D();
}

/* The way out of a whole editing session. In-designer undo deliberately stops
   at the boundary, so this — not Ctrl+Z held down — is what puts the cabinet
   back the way it was found. Escape lands here; the accent ✓ button closes and
   keeps. Anything worth losing gets a confirm first, since Escape is easy to
   hit by accident. */
export function cancelCabinet() {
  if (!E.open) return;
  if (isEdited() && !confirm(T("dropQ"))) return;
  if (revert(closeCabinet) === false) return;
  closeCabinet();
}
function isEdited() {
  return !!(E.base && E.it) && stateKey(stateOf()) !== stateKey(E.base);
}

function revert(onConfirmed) {
  if (!E.base || !E.it) return;
  return restoreDesign(JSON.parse(E.base), true, onConfirmed);
}

function restoreDesign(s, resetSelection, onConfirmed) {
  const item = E.it;
  if (E.restoring) return false;
  function finish() {
    if (s.draft || s.shared?.draft) E.draft = E.placementDraft;
    else if (s.shared && E.draft) {
      E.it = S.items.find(it=>it.id === s.id);
      E.draft = null;
      select({ kind:"item", ref:E.it });
    }
    syncDimInputs();
    syncOpenUI(s.cab.open || 0);
    if (resetSelection || E.sel && E.sel.col >= s.cab.cols.length) E.sel = { col: 0, sec: 0 };
    changed(true, false, s.shared);
  }
  const placement = E.placementDraft;
  if (s.draft && !E.draft && placement?.before && placement.env.version.current() === placement.step) {
    if (!restoreHistorySession(placement.before)) return false;
    E.draft = placement;
    placement.before = null;
  }
  const result = restoreCabinetSession(E.draft || S, item, s, ok=>{
    if (E.restoring !== item) return;
    if (!ok || E.it !== item || resetSelection) E.restoring = null;
    if (!ok || E.it !== item) return;
    finish();
    E.restoring = null;
    if (typeof onConfirmed === "function") onConfirmed();
  });
  if (result === "pending") E.restoring = item;
  if (result === false || result === "pending") return false;
  finish();
}

/* The model updates live, but Revert is scoped to this editor session. Keeping
   that boundary visible makes it clear when Escape would discard this session's
   work. */
function syncSessionStatus() {
  var tag = E.host && E.host.querySelector("#cbSession"), changed = isEdited();
  if (!tag) return;
  tag.textContent = changed ? T("modified") : T("original");
  tag.classList.toggle("is-modified", changed);
}

/* Mark the layout as hand-edited, so a later resize re-fits it instead of
   re-planning it from the preset and throwing the edit away. Structural edits
   call this; finishes and hardware do not. */
function touch() {
  if (sp()) sp().auto = false;
}

/* ================= undo inside the designer =================
   The app's own history takes one snapshot when the overlay opens; in here a
   design goes through dozens of small moves, so the designer keeps its own
   stack of spec snapshots and never touches the global one.

   That stack STOPS AT THE BOUNDARY: when it runs out, Ctrl+Z does nothing
   rather than falling through to the plan's history and silently discarding
   the whole session. Getting out of the session is Esc (or Revert), which puts
   back the spec as it was when the overlay opened. */
/* Rather than sprinkling snapshot calls over three dozen handlers, every pass
   through changed() compares the spec with the one it saw last and banks the
   previous state when it really differs. Door-opening is excluded so dragging
   the preview slider does not bury the stack. */
function stateOf() {
  return E.it ? JSON.stringify(captureCabinetSession(E.draft || S, E.it)) : "";
}
function stateKey(json) {
  if (!json) return "";
  var o = JSON.parse(json);
  delete o.shared;
  delete o.draft;
  if (o.cab) delete o.cab.open;
  (o.linked || []).forEach(function (other) { if (other.cab) delete other.cab.open; });
  return JSON.stringify(o);
}
/* ---- what is inside a design -------------------------------------------
   The history tree's second axis: which part of the cabinet a step touched.
   The nesting is the one the elevation already draws — cabinet, then its
   columns, then the compartments and the door in each — so scoping the panel
   to the compartment you have selected shows that compartment's own thread,
   and scoping to its column shows everything that happened inside it.
   `hid` (cabinet.js) is what keeps a column the same column after one is
   inserted in front of it. */
function scanSpec(str) {
  var o;
  try {
    o = JSON.parse(str);
  } catch (err) {
    return [];
  }
  var sp = o && o.cab;
  if (!sp) return [];
  var shell = Object.assign({}, sp);
  // the cabinet itself is its carcass and its styling; the things it CONTAINS
  // are objects of their own and must not mark it as changed too
  delete shell.cols;
  delete shell.hw;
  delete shell.dim;
  delete shell.open;
  var out = [
    { id: "cab", kind: "cabinet", label: presetLabel(sp.preset) || famLabel(sp.fam), sig: JSON.stringify(shell) },
    { id: "dim", parent: "cab", kind: "dim", label: T("size"), sig: [o.w, o.h, o.d].join("×") },
    { id: "hw", parent: "cab", kind: "hardware", label: T("hardware"), sig: JSON.stringify(sp.hw || {}) },
  ];
  (sp.cols || []).forEach(function (c, i) {
    var cid = "col:" + (c.hid || i);
    var body = Object.assign({}, c);
    delete body.secs;
    delete body.door;
    out.push({ id: cid, parent: "cab", kind: "column", label: T("column") + " " + (i + 1), sig: JSON.stringify(body) });
    out.push({
      id: "door:" + (c.hid || i), parent: cid, kind: "door",
      label: doorLabel((c.door && c.door.t) || "none"), sig: JSON.stringify(c.door || {}),
    });
    (c.secs || []).forEach(function (s, j) {
      out.push({
        id: "sec:" + (s.hid || i + "." + j), parent: cid, kind: "section",
        label: secLabel(s.t), sig: JSON.stringify(s),
      });
    });
  });
  return out;
}
/* The selection, named the way the scan names it, and the way back from a chip
   in the panel to the same selection. E.sel is a pair of INDEXES, so both
   directions go through the live spec. */
function specScope() {
  var s = sp();
  if (!s || !E.sel) return null;
  var col = s.cols[E.sel.col];
  if (!col) return null;
  if (E.sel.sec == null) return "col:" + (col.hid || E.sel.col);
  var sec = col.secs[E.sel.sec];
  return sec ? "sec:" + (sec.hid || E.sel.col + "." + E.sel.sec) : "col:" + (col.hid || E.sel.col);
}
function specPick(id) {
  var s = sp();
  if (!s) return;
  var at = id.indexOf(":"),
    kind = id.slice(0, at),
    key = id.slice(at + 1),
    found = null;
  s.cols.forEach(function (c, i) {
    if ((kind === "col" || kind === "door") && String(c.hid || i) === key) found = { col: i };
    (c.secs || []).forEach(function (sc, j) {
      if (kind === "sec" && String(sc.hid || i + "." + j) === key) found = { col: i, sec: j };
    });
  });
  if (!found) return;
  E.sel = found;
  draw();
  fillInspector();
  if (E.histPanel) E.histPanel.refreshNow();
}

const H = createHistory({
  get: stateOf,
  key: stateKey,
  scan: scanSpec,
  onChange: syncUndoButtons,
  set: function (json, target, kind, confirmed) {
    if (restoreDesign(JSON.parse(json), false, confirmed) === false) return "blocked";
  },
});
/* What the next recorded step is called. Handlers set it just before they
   mutate the spec; changed() consumes it. An edit that never names itself
   still gets a step — it just shows up as a generic one. */
function act(label) {
  E.act = label;
}
function commit() {
  if (!E.it || E.restoring) return;
  H.observe(E.act || T("opEdit"));
  if (!E.draft) markDirty();
  E.act = null;
}
function undo() {
  H.undo();
}
function redo() {
  H.redo();
}
function syncUndoButtons() {
  if (!E.host) return;
  var u = E.host.querySelector("#cbUndo"), r = E.host.querySelector("#cbRedo");
  u.disabled = !H.canUndo();
  u.title = "Ctrl+Z · " + (H.undoLabel() || T("noUndo"));
  r.disabled = !H.canRedo();
  refreshCabinetMobile();
  r.title = "Ctrl+Y · " + (H.redoLabel() || T("noRedo"));
  if (E.histPanel) E.histPanel.refresh();
}

/* --- a column on the clipboard, so a good one can be repeated --- */
/* One clipboard, two kinds of thing. Ctrl+C on a compartment copies the
   compartment; on a column header it copies the whole column — which is what
   you meant either way, since the selection already says which you are looking
   at. Paste puts the copy after whatever is selected, of the matching kind. */
function copyColumn() {
  if (!E.sel || !sp()) return;
  if (E.sel.sec != null) {
    var col = sp().cols[E.sel.col],
      s = col && col.secs[E.sel.sec];
    if (!s) return;
    E.clip = { kind: "sec", json: JSON.stringify(s) };
    flashHint(T("copySec") + " ✓");
    return;
  }
  var column = sp().cols[E.sel.col];
  if (!column) return;
  E.clip = { kind: "col", json: JSON.stringify(column) };
  flashHint(T("copyCol") + " ✓");
}
function pasteColumn() {
  if (!E.clip || !sp() || sp().corner === "diag") return;
  var v = JSON.parse(E.clip.json);
  delete v.hid;
  if (v.secs) v.secs.forEach(function (s) { delete s.hid; });
  if (E.clip.kind === "sec") {
    if (!E.sel || E.sel.col == null) return;
    var col = sp().cols[E.sel.col];
    if (!col) return;
    // the new compartment takes its share out of the one it lands next to,
    // so the column still adds up to the height it has
    var at = E.sel.sec == null ? col.secs.length - 1 : E.sel.sec,
      host = col.secs[at];
    if (host) {
      var available = host.h - (sp().shelf || sp().panel);
      if (available < 20) return;
      act(T("pasteSec"));
      touch();
      v.h = Math.max(10, Math.min(v.h || available / 2, available - 10));
      host.h = available - v.h;
    } else return;
    col.secs.splice(at + 1, 0, v);
    E.sel = { col: E.sel.col, sec: at + 1 };
  } else {
    act(T("pasteCol"));
    touch();
    delete v.fixed;
    var insertAt = E.sel && E.sel.col != null ? E.sel.col + 1 : sp().cols.length;
    sp().cols.splice(insertAt, 0, v);
    E.sel = { col: insertAt, sec: 0 };
  }
  changed();
}
function flashHint(msg) {
  var el2 = E.host.querySelector(".cb-hint");
  if (!el2) return;
  var old = el2.textContent;
  el2.textContent = msg;
  clearTimeout(E.hintT);
  E.hintT = setTimeout(function () {
    el2.textContent = old;
  }, 1400);
}

/* Everything that has to happen after any edit: re-fit the spec to the size
   (or re-plan it, while it is still the preset's own layout — see specOf),
   repaint the elevation and the preview, and let the app know. */
function editScope() {
  return E.host?.querySelector("#cbEditScope")?.value || "instance";
}

function changed(refit, propagate, restoredShared) {
  if (!E.it) return;
  specOf(E.it);
  if (propagate !== false) followRun(E.it); // the run's alignment rules
  if (!restoredShared) syncCabinetDefinition(E.draft || S, E.it, { propagate:propagate !== false && editScope() === "linked", scope: propagate === false ? undefined : editScope() });
  if (E.draft && !restoredShared && isEdited()) placeDraft();
  refreshCabinet(refit);
}

function refreshCabinet(refit) {
  clearCabinetVSpanCache();
  S.dirty3D = true;
  draw();
  updatePreview();
  fillInspector();
  if (E.q) fillHits(); // the search results act on the selection, so they follow it
  fillLook();
  fillTechnical();
  fillHardware();
  fillSite();
  fillChecks();
  E.refreshWidthBinding?.();
  fillBOM();
  showCabinetPanelSelection(E.host.querySelector("#cbSelectedPanel"), E.boardInstances || []);
  var sub = E.host.querySelector("#cbSub");
  if (sub) sub.textContent = sub.title = cabSummary(E.it); // ellipsised: the tooltip has it whole
  fillIdCard();
  fillStatusBar();
  syncSessionStatus();
  // the cost panel prices a modular cabinet from its actual board area and
  // ironmongery, so every edit in here moves the number
  updateCost();
  commit();
  if (refit) render2D();
}

/* The status bar (Round-6 cabinet screen): what the cabinet is built to and
   what it takes to make — the shop convention, units, carcass stock, sheets
   and yield from a real nesting run, and the part count. The mockup's
   revision line (letter, changes since) needs a production job, so it is not
   shown here. Nesting one cabinet takes a few milliseconds; a failure leaves
   the rest standing. */
function fillStatusBar() {
  var bar = E.host && E.host.querySelector("#cbStatus");
  if (!bar || !E.it) return;
  var s = specOf(E.it), parts = [];
  var preset = cabinetProductionPreset(s.productionConvention && s.productionConvention.presetId);
  parts.push({ key: "conv", text: preset ? (isEn() ? preset.label : preset.labelHe) : T("statusNoConvention") });
  // a bare unit says nothing on its own: statusSegments drops it (the size fields carry the unit)
  parts.push({ key: "units", text: T("statusUnits").replace("{u}", displayUnit("cabinet")) });
  if (s.panel > 0) parts.push({ key: "stock", text: keepSizes(T("statusStock").replace("{t}", formatStockMm(s.panel))) });
  var stats = null;
  try {
    var panels = panelsOf([E.it]), q = nest(panels);
    var area = 0, used = 0;
    q.groups.forEach(function (g) { if (!g.bySqm) { area += g.area; used += g.used; } });
    parts.push({ key: "sheets", text: T(pluralKey(q.sheetCount, "statusSheet", "statusSheets")).replace("{n}", q.sheetCount) });
    if (area > 0) parts.push({ key: "yield", text: T("statusYield").replace("{p}", Math.round(used / area * 100)) });
    parts.push({ key: "parts", text: T(pluralKey(panels.length, "statusPart", "statusParts")).replace("{n}", panels.length) });
    stats = { parts: panels.length, sheets: q.sheetCount };
  } catch (error) {
    parts.push({ key: "failed", text: T("statusNestFailed") });
  }
  fillProdStats(stats);
  bar.innerHTML = "";
  statusSegments(parts).forEach(function (seg) {
    var conv = seg.key === "conv";
    var span = document.createElement(conv ? "button" : "span");
    span.textContent = seg.text;
    // the narrow bar drops by this (css/pro_ribbon.css, @container cb-status)
    span.dataset.prio = seg.prio;
    if (seg.key === "stock") span.title = T("statusUnits").replace("{u}", displayUnit("cabinet"));
    if (conv) {
      // the convention (or its absence) opens the production setup, as the
      // Technical tab's "Production setup" button does
      span.type = "button";
      span.className = "cb-status-conv" + (preset ? "" : " cb-status-muted");
      span.title = T("openProductionSetup");
      span.addEventListener("click", openProductionSetup);
    }
    bar.appendChild(span);
  });
  bar.insertAdjacentHTML("beforeend", aiStatusHTML());
}
/* The mockup's Production strip at the foot of the inspector: the same nesting
   run as the status bar, and the price the cost panel shows. Nothing when the
   nesting failed — the status bar says why. */
function fillProdStats(stats) {
  var box = E.host && E.host.querySelector("#cbProdStats");
  if (!box) return;
  box.textContent = "";
  box.hidden = !stats;
  if (!stats) return;
  [[T("prodParts"), String(stats.parts)], [T("prodSheets"), String(stats.sheets)], [T("prodCost"), "₪" + cabPrice(E.it).toLocaleString("en-US")]]
    .forEach(function (pair) {
      var cell = el("div", "cb-prodstat");
      cell.appendChild(el("span", null, pair[0]));
      cell.appendChild(el("b", null, pair[1]));
      box.appendChild(cell);
    });
}
/* What is being edited, at the head of the inspector (Round-6): the piece's
   kind and width, what it holds, and its part code — the F12 the plan's code
   labels, the AI and the planner inspector use for the same piece. */
function fillIdCard() {
  var box = E.host && E.host.querySelector("#cbIdCard");
  if (!box || !E.it) return;
  var s = sp(), code = partCode("item", E.it.id);
  box.innerHTML = "";
  var icon = el("span", "cb-idcard-icon", '<i class="ph ph-cube" aria-hidden="true"></i>');
  var text = el("div", "cb-idcard-text");
  text.appendChild(el("b", null, famLabel(s.fam) + " " + desLen(E.it.w)));
  var summary = text.appendChild(el("span", null, cabSummary(E.it)));
  summary.title = summary.textContent; // ellipsised in the narrow inspector
  box.appendChild(icon);
  box.appendChild(text);
  if (code) {
    var chip = el("span", "cb-idcard-code");
    chip.textContent = code;
    chip.title = T("idCodeTip");
    box.appendChild(chip);
  }
}
/* What the phone and fold header names (js/pro_compact.js): the compartment
   picked on the elevation, else the cabinet, each with its size. */
window.__cabinetHeadState = function () {
  if (!E.it || !E.host) return null;
  var s = sp(), unit = displayUnit("cabinet");
  var col = E.sel && s.cols && s.cols[E.sel.col];
  var sec = col && E.sel.sec != null ? col.secs[E.sel.sec] : null;
  return {
    name: famLabel(s.fam) + " " + formatCabinetDimension(E.it.w, unit) + " " + unit,
    code: partCode("item", E.it.id),
    size: [E.it.w, E.it.d, E.it.h].map(function (v) { return formatCabinetDimension(v, unit); }).join(" × ") + " " + unit,
    part: sec ? secLabel(sec.t) : "",
    partSize: sec && sec.h ? formatCabinetDimension(sec.h, unit) + " " + unit : "",
  };
};
function formatStockMm(cm) {
  var mm = Math.round(cm * 100) / 10;
  return (Math.round(mm) === mm ? String(mm) : mm.toFixed(1)) + " mm";
}

// Doors/drawers are simulation state, not an authoring change. This path only
// regenerates the affected preview/runtime mesh and never solves the cabinet
// definition or adds a design-history step.
function runtimeChanged() {
  if (!E.it) return;
  invalidateItemVSpan(E.it);
  if (!E.draft) touchItem3D(E.it, "build");
  queueRuntimePreview();
  render2D();
}

/* ================= panels: collapse & search =================
   Eleven blocks open at once is a wall, not a panel. Every section folds to
   its title, the state is remembered between sessions, and the ones you rarely
   touch (finishes, ironmongery, checks, the bill) start folded — with what
   matters kept on the title itself, so a folded section still tells you the
   price and whether anything is wrong. */
var UIKEY = "home3d_cab_panels";

function panelState() {
  try {
    return JSON.parse(localStorage.getItem(UIKEY) || "{}");
  } catch (e) {
    return {};
  }
}
function paneOf(k) {
  return E.host && E.host.querySelector('[data-pane="' + k + '"]');
}
// which side owns a pane, so pressing an icon only re-lights its own bar
function sideOf(k) {
  var p = paneOf(k),
    box = p && p.closest(".cb-tabs");
  return box ? box.getAttribute("data-side") : "L";
}
function setTab(k, remember) {
  var side = sideOf(k);
  E.host.querySelectorAll('.cb-tabs[data-side="' + side + '"] .cb-pane').forEach(function (p) {
    p.classList.toggle("on", p.getAttribute("data-pane") === k);
  });
  E.host.querySelectorAll(".cb-icons button[data-tab]").forEach(function (b) {
    var t = b.getAttribute("data-tab");
    if (sideOf(t) === side) {
      var selected = t === k;
      b.classList.toggle("on", selected);
      b.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  });
  E["tab" + side] = k;
  if (remember !== false) {
    var st = panelState();
    st[side] = k;
    try {
      localStorage.setItem(UIKEY, JSON.stringify(st));
    } catch (e) {}
  }
}
function openShop(tab) {
  openCabinetShop({ items: () => S.items.filter((it) => it.cab), current: E.it, fromDesigner: true, tab });
}
function wireTabs() {
  mountSections();
  E.host.querySelectorAll(".cb-icons button[data-tab]").forEach(function (b) {
    b.addEventListener("click", function () {
      setTab(b.getAttribute("data-tab"));
    });
  });
  var acts = {
    blank: startBlank,
    save: saveUserPreset,
    nest: function () {
      openNest(E.it);
    },
    png: exportPNG,
    shop: function () { openShop("sag"); },
    client: function () { openShop("client"); },
    install: function () { openShop("install"); },
  };
  E.host.querySelectorAll(".cb-icons button[data-act]").forEach(function (b) {
    b.addEventListener("click", function () {
      var f = acts[b.getAttribute("data-act")];
      if (f) f();
    });
  });
  var st = panelState();
  setTab(st.L || "presets", false);
  setTab(st.R || "insp", false);
}

/* A cabinet from absolute zero: a new item in the plan, free-form, one empty
   bay, straight into the drawing tools. */
function newCabinet() {
  return import("./ui.js").then(function (m) {
    var before = S.items.length;
    m.addFurnItem("cabsys");
    /* Two different flows behind one call. The legacy UI adds the piece there
       and then; the modern one ARMS a placement and the piece does not exist
       until the plan is clicked — reading the selection straight after used to
       find nothing and return, so this button silently did nothing at all.
       Wait for the placement instead, and take no action if it was cancelled
       (the same event fires for a cancel, with no new item behind it). */
    var it = S.sel && S.sel.kind === "item" ? S.sel.ref : null;
    if (it) return begin(it);
    if (!S.placeType) return;
    window.addEventListener("planner-place", function once() {
      window.removeEventListener("planner-place", once);
      if (S.items.length <= before) return; // cancelled with Esc or right-click
      /* The new piece, not S.sel: placeFurnAt pushes it and announces the
         placement BEFORE it selects it, so reading the selection here still
         sees whatever was selected a moment ago. The pushed item is the last. */
      beginBlank(S.items[S.items.length - 1]);
    });
  });
  function begin(it) { beginBlank(it); }
}
function beginBlank(it, draft) {
  var f = FAM.free;
  it.w = f.w;
  it.h = f.h;
  it.d = f.d;
  it.cab = makeBlankSpec("free", it.w, it.h, it.d);
  openCabinet(it, draft && { draft, historyPushed: true });
  setTool("vwall");
}
/* Keep the switch's blank in its own project until the first design edit.
   Even the opening draw builds a definition, so the item and its derived
   data both need to stay out of the plan, history and shared snapshots. */
function openBlankCabinet() {
  return import("./ui.js").then(function (m) {
    var p = dropPoint(), env = m.furniturePlacementEnv();
    var prepared = itemPlaceCommand.prepare({ type: "cabsys", x: p.x, z: p.z }, env);
    var placement = { ...S, items: S.items.slice(), spatial: null, parametric: null };
    if (!prepared.ok || !itemPlaceCommand.apply(prepared.plan, { state: placement }).ok) return;
    beginBlank(placement.items.pop(), { items: [], env });
  });
}

function placeDraft() {
  var it = E.it, env = E.draft.env;
  const before = JSON.parse(E.base).draft ? captureHistorySession() : null;
  var result = executeCommand(itemPlaceCommand, {
    type: it.type, x: it.x, z: it.z, rot: it.rot, size: { w: it.w, d: it.d, h: it.h },
  }, {
    ...env,
    services: {
      createItem: function () {
        it.id = uid();
        delete it.definitionId;
        return it;
      },
      afterCommandBatchApply: function () { syncCabinetDefinition(S, it); },
    },
  });
  if (!result.ok) { flashHint(T("sizeRejected")); return; }
  if (before) {
    E.draft.before = before;
    E.draft.step = env.version.current();
  }
  E.draft = null;
  E.histId = it.id;
  select({ kind: "item", ref: it });
  window.dispatchEvent(new CustomEvent("planner-item-created", { detail: { item: it } }));
}

// Used by the action dispatcher (data-act="cabDesign") and the library panel.
export function openCabinetForSelection() {
  if (S.sel && S.sel.kind === "item" && S.sel.ref) openCabinet(S.sel.ref);
}
export function isCabinetOpen() {
  return E.open;
}

export function openCabinetEditor() {
  if (S.sel?.kind === "item" && S.sel.ref) return openCabinetForSelection();
  return openBlankCabinet();
}

if (typeof window !== "undefined") {
  window.addEventListener("themechange", function () {
    if (E.open) draw();
  });
  window.addEventListener("studio-look", function () {
    if (E.open) queueDraw();
  });
}

/* The shared editor switcher (js/pro_shell.js). Leaving through it is Done,
   not Revert: switching editors keeps the cabinet as it stands, and Ctrl+Z in
   the plan still takes the whole session back. */
registerEditor("cab", {
  isOpen: isCabinetOpen,
  editing: function () { return E.it; }, // deleting this piece closes the designer first
  leave: function () { closeCabinet(); return true; },
  canOpen: function () { return true; },
  why: function () { return T("switchNeedSel"); },
});

api.changed = changed;
export { planCabinetFix };
export function applyCabinetFix(item, plan) {
  const editing = E.open && E.it === item && !E.draft;
  const available = editing || (!E.open && !hasActiveHistoryOwner());
  return commitCabinetFix(item, plan, available && ((label, write) => {
    if (editing) {
      act(label);
      write();
      // The preview already rebuilt the definition and selected copies.
      refreshCabinet(true);
    } else {
      pushHistory(label);
      write();
      clearCabinetVSpanCache();
      fillProps();
      updateCost();
      render2D();
    }
  }));
}
api.planCabinetFix = fix => planCabinetFix(E.it, fix, { scope: editScope() });
api.applyCabinetFix = plan => applyCabinetFix(E.it, plan);
api.act = act;
api.touch = touch;
api.flashHint = flashHint;
api.setTab = setTab;
api.setLevel = setLevel;
api.syncDimInputs = syncDimInputs;
api.applyOverallSize = applyOverallSize; // the AI adapter sizes through the same check

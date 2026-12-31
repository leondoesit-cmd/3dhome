/* Selection unlock pill and tool status, split out of js/ui_layers.js. It
   shares the editor's state through live imports from ../ui_layers.js. */
import { flabel } from "../furniture_meta.js";
import { pushHistory } from "../history.js";
import { t } from "../i18n.js";
import { layerState } from "../layers.js";
import { render2D } from "../plan2d.js";
import { canEditPlan, S } from "../state.js";
import { setCategoryLocked } from "./category_rows.js";
import { userChanged } from "../ui_layers/user_rows.js";
import { fillProps, flash } from "../ui.js";
import { userLayerById } from "../user_layers.js";
import {
  TOOL_INFO, commit, labelOf, pill, pillDetail, pillFix, pillHint, pillMsg,
  setWorkSet, set_pill, set_pillDetail, set_pillFix, set_pillHint,
  set_pillMsg,
} from "../ui_layers.js";

function getStatusWrap() {
  return document.getElementById("plan-tool-status") || document.getElementById("top-tool-status");
}

export function syncToolStatus() {
  var wrap = getStatusWrap();
  if (!wrap) return;
  var idleEl = wrap.querySelector(".tool-status-idle");
  if (!idleEl) return;
  var iconEl = idleEl.querySelector(".tool-icon");
  var nameEl = idleEl.querySelector(".tool-name");

  var tool = S.tool || "select";
  var icon = "ph-cursor";
  var name = "";

  if (S.placeType) {
    icon = "ph-armchair";
    try {
      name = flabel(S.placeType);
    } catch (e) {
      name = S.placeType;
    }
  } else {
    var b = document.querySelector('#plan-toolbar [data-tool="' + tool + '"]');
    if (b) {
      var ic = b.querySelector("i");
      if (ic) {
        var m = ic.className.match(/ph-[a-z0-9-]+/);
        if (m) icon = m[0];
      }
      var nm = b.querySelector(".tool-name");
      if (nm && nm.textContent.trim()) name = nm.textContent.trim();
    }
    if (!name) {
      var info = TOOL_INFO[tool];
      if (info) {
        icon = info.icon;
        name = t(info.key);
      } else {
        var key = "tool_" + tool, label = t(key);
        name = label !== key ? label : tool.charAt(0).toUpperCase() + tool.slice(1);
      }
    }
  }

  if (iconEl) iconEl.className = "tool-icon ph " + icon;
  if (nameEl) nameEl.textContent = name;
}

function ensurePill() {
  if (pill) return pill;
  set_pill(document.querySelector(".unlock-pill"));
  if (!pill) {
    set_pill(document.createElement("div"));
    pill.className = "unlock-pill";
    pill.setAttribute("role", "status");
    pill.hidden = true;
    pill.innerHTML =
      '<i class="ph ph-lock-simple"></i><span class="up-msg"></span>' +
      '<button type="button" class="up-fix"></button><span class="up-hint"></span>';
    var wrap = getStatusWrap();
    if (wrap) wrap.appendChild(pill);
    else document.body.appendChild(pill);
  }
  set_pillMsg(pill.querySelector(".up-msg"));
  set_pillFix(pill.querySelector(".up-fix"));
  set_pillHint(pill.querySelector(".up-hint"));
  pillFix.addEventListener("click", function (e) {
    e.stopPropagation();
    applyFix();
  });
  return pill;
}

function placePill() {
  /* Pill is integrated into the 2D view header (#plan-tool-status) */
}

function fillPill() {
  var d = pillDetail;
  if (!d) return;
  var nm = d.layer ? labelOf(d.layer) : t("lay_unknown");
  if (d.reason === "rank") {
    pillMsg.textContent = t("lp_rank", { layer: nm, work: labelOf(S.workSet) });
    pillFix.textContent = t("lp_fix_rank", { layer: nm });
  } else if (d.reason === "layer") {
    pillMsg.textContent = t("lp_layer", { layer: nm });
    pillFix.textContent = t("lp_fix_layer", { layer: nm });
  } else if (d.reason === "ulayer" && userLayerById(d.ulayer)) {
    var un = userLayerById(d.ulayer).name;
    pillMsg.textContent = t("lp_layer", { layer: un });
    pillFix.textContent = t("lp_fix_layer", { layer: un });
  } else if (d.reason === "category") {
    var group = t("lay_cat_" + d.category);
    pillMsg.textContent = t("lp_cat", { name: group });
    pillFix.textContent = t("lp_fix_layer", { layer: group });
  } else {
    pillMsg.textContent = t("lp_object");
    pillFix.textContent = t("lp_fix_object");
  }
  pillHint.textContent = "";
}

/* The pill stands until it is answered, another tool is chosen, or the user presses somewhere else. */
function showPill(detail) {
  if (!detail || !detail.layer) return;
  ensurePill();
  set_pillDetail(detail);
  fillPill();
  pill.hidden = false;
  var wrap = getStatusWrap();
  if (wrap) wrap.classList.add("has-msg");
}

function hidePill() {
  if (!pill) return;
  pill.hidden = true;
  set_pillDetail(null);
  var wrap = getStatusWrap();
  if (wrap) wrap.classList.remove("has-msg");
  syncToolStatus();
}

function onToolOrPlaceChanged() {
  if (pill && !pill.hidden) hidePill();
  else syncToolStatus();
}

/* Unlock the individual object behind the refused drag. Object locks are part
   of the document (they serialize and they undo), unlike layer state, so this
   one branch takes a history snapshot. Rooms are the odd case for the same
   reason as in js/layers.js: a room selection's `ref` is a key into
   S.roomMeta, not an object with a flag on it. */
function unlockSel(sel) {
  if (!sel || !canEditPlan()) return false;
  pushHistory();
  if (sel.kind === "room") {
    var m = (S.roomMeta[sel.ref] = S.roomMeta[sel.ref] || {});
    m.locked = false;
  } else if (Array.isArray(sel.refs)) {
    sel.refs.forEach(function (r) {
      if (r) r.locked = false;
    });
  } else if (sel.ref) {
    sel.ref.locked = false;
  } else return false;
  return true;
}

function applyFix() {
  var d = pillDetail;
  if (!d || !canEditPlan()) return;
  hidePill();
  if (d.reason === "rank") {
    /* Reaching for a layer by hand is the clearest statement of intent there
       is, so it also pins the work set: otherwise the very next tool press
       would move it straight back and the fix would look like it failed. */
    S.workSetPinned = true;
    setWorkSet(d.layer, true);
  } else if (d.reason === "layer") {
    var L = layerState(d.layer);
    if (!L) return;
    L.locked = false;
    L.autoLock = false;
    commit();
    flash(t("lay_unlocked", { name: labelOf(d.layer) }));
  } else if (d.reason === "ulayer" && userLayerById(d.ulayer)) {
    var U = userLayerById(d.ulayer);
    U.locked = false;
    userChanged();
    flash(t("lay_unlocked", { name: U.name }));
  } else if (d.reason === "category") {
    setCategoryLocked(d.category, false);
    flash(t("lp_unlocked_obj"));
  } else if (unlockSel(d.sel)) {
    fillProps();
    render2D();
    flash(t("lp_unlocked_obj"));
  }
}

function initPill() {
  ensurePill();
  var idleEl = document.getElementById("planToolIdle") || document.getElementById("topToolIdle");
  if (idleEl) {
    idleEl.addEventListener("click", function () {
      var inp = document.getElementById("toolSearchInput");
      if (inp) inp.focus();
    });
  }
  window.addEventListener("layers:blocked-drag", function (e) {
    showPill(e.detail);
  });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && pill && !pill.hidden) hidePill();
  });
}

export { fillPill, hidePill, initPill, onToolOrPlaceChanged };

/* My layers rows and their popover (js/user_layers.js), split out of
   js/ui_layers.js. It shares the editor's state through live imports from
   ../ui_layers.js. */
import { hiddenSets } from "../geometry.js";
import { pushHistory } from "../history.js";
import { getLang, t } from "../i18n.js";
import { layerTagKind } from "../layers.js";
import { markDirty } from "../persist.js";
import { S } from "../state.js";
import { flash } from "../ui.js";
import { addUserLayer, assignUserLayer, itemsOnUserLayer, itemOwnUserLocked, nextUserLayerName, removeUserLayer, renameUserLayer, userLayerById, userLayerCounts, userLayerOf, userLayers } from "../user_layers.js";
import {
  closePopover, commit, openPopover, pop, popFor, rows, selectRefs, userBox,
  visibilityRow,
} from "../ui_layers.js";

function selectedItems() {
  var sel = S.sel;
  if (!sel) return [];
  if (sel.kind === "item" && sel.ref) return [sel.ref];
  if (sel.kind === "items" && sel.refs) return sel.refs.slice();
  return [];
}

// A user-layer edit: the pieces and the list are part of the document.
function userChanged(visibilityChanged = false) {
  if (visibilityChanged) S.layerSolo = null;
  markDirty();
  commit();
}

function renderUserRows() {
  if (!userBox) return;
  var head = userBox.firstElementChild;
  if (!head) {
    head = document.createElement("div");
    head.className = "lchip-user-head";
    var title = document.createElement("span"), add = document.createElement("button");
    add.type = "button";
    add.className = "lchip-user-add";
    add.innerHTML = '<i class="ph ph-plus" aria-hidden="true"></i><span></span>';
    add.addEventListener("click", function (e) {
      e.stopPropagation();
      newUserLayer();
    });
    head.append(title, add);
    userBox.appendChild(head);
  }
  setLayerText(head.firstElementChild, t("ul_title"));
  setLayerText(head.lastElementChild.querySelector("span"), t("ul_new"));
  var addTitle = t("ul_new_t");
  if (head.lastElementChild.title !== addTitle) head.lastElementChild.title = addTitle;

  var ls = userLayers(), live = new Set(ls.map(L => "ul:" + L.id));
  for (const key of Object.keys(rows)) {
    if (key.startsWith("ul:") && !live.has(key)) {
      rows[key].row.remove();
      delete rows[key];
    }
  }
  var hint = userBox.querySelector(".lchip-user-empty");
  if (!ls.length) {
    if (!hint) {
      hint = document.createElement("div");
      hint.className = "lchip-user-empty";
      userBox.appendChild(hint);
    }
    setLayerText(hint, t("ul_empty"));
    return;
  }
  if (hint) hint.remove();
  var counts = userLayerCounts(), previous = head;
  for (const L of ls) {
    const key = "ul:" + L.id, r = rows[key] || (rows[key] = makeUserRow(L.id));
    updateUserRow(r, L, counts.get(L.id) || 0);
    const before = previous.nextElementSibling;
    if (r.row !== before) {
      if (r.row.parentNode === userBox && userBox.moveBefore) userBox.moveBefore(r.row, before);
      else {
        const focused = r.row.contains(document.activeElement) && document.activeElement;
        userBox.insertBefore(r.row, before);
        if (focused) focused.focus({ preventScroll: true });
      }
    }
    previous = r.row;
  }
}

function setLayerText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function userRowButton(className, markup, click) {
  var button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.innerHTML = markup;
  button.addEventListener("click", click);
  return button;
}

function makeUserRow(id) {
  var row = document.createElement("div");
  row.className = "lchip lchip-x lchip-ul";
  row.setAttribute("data-ulayer", id);
  var name = userRowButton("lchip-name",
    '<i class="ph ph-folder-simple" aria-hidden="true"></i><span class="lchip-t"></span>', function () {
      var hid = hiddenSets();
      selectRefs(itemsOnUserLayer(id).filter(it => !hid.items[it.id]), "item", "items");
    });
  var count = document.createElement("span"), tag = document.createElement("span");
  count.className = "lchip-count";
  tag.className = "lchip-tag";
  var eye = userRowButton("lchip-eye", "<i></i>", function () {
    var L = userLayerById(id);
    if (!L) return;
    L.vis = L.vis === "show" ? "hide" : "show";
    userChanged(true);
  });
  var lock = userRowButton("lchip-lock", "<i></i>", function () {
    var L = userLayerById(id);
    if (!L) return;
    L.locked = !L.locked;
    userChanged();
  });
  var more = userRowButton("lchip-more", '<i class="ph ph-dots-three-vertical"></i>', function (e) {
    e.stopPropagation();
    openPopover("ul:" + id, more);
  });
  row.append(name, count, tag, eye, lock, more);
  return { row, name, count, tag, eye, lock, more };
}

function updateUserRow(r, L, count) {
  var lang = getLang(), translate = lang !== r.lang, renamed = r.layerName !== L.name;
  var visibility = r.lang === undefined || r.vis !== L.vis, locked = r.locked !== !!L.locked;
  setLayerText(r.count, String(count));
  if (renamed) setLayerText(r.name.lastElementChild, L.name);
  if (renamed || translate) r.name.title = t("ul_sel_t", { name: L.name });
  if (visibility) {
    r.row.classList.toggle("ghosted", L.vis === "ghost");
    r.row.classList.toggle("hidden-layer", L.vis === "hide");
    r.eye.firstElementChild.className = "ph " + (L.vis === "hide" ? "ph-eye-slash" : "ph-eye");
    r.eye.setAttribute("aria-pressed", L.vis === "show" ? "true" : "false");
  }
  if (visibility || translate) {
    var kind = layerTagKind(null, null, L.vis);
    setLayerText(r.tag, t("lay_vis_" + kind));
    r.tag.setAttribute("data-kind", kind);
    r.eye.title = t("lay_vis_" + L.vis) + " · " + t(L.vis === "show" ? "lay_eye_hide" : "lay_eye_show");
  }
  if (locked) {
    r.row.classList.toggle("locked", !!L.locked);
    r.lock.firstElementChild.className = "ph " + (L.locked ? "ph-lock-simple" : "ph-lock-simple-open");
  }
  if (locked || translate) r.lock.title = t(L.locked ? "lay_unlock" : "lay_lock");
  if (translate) r.more.title = t("lay_more");
  if (renamed || translate || visibility) r.eye.setAttribute("aria-label", L.name + " · " + r.eye.title);
  if (renamed || translate || locked) r.lock.setAttribute("aria-label", L.name + " · " + r.lock.title);
  if (renamed || translate) r.more.setAttribute("aria-label", L.name + " · " + r.more.title);
  r.lang = lang;
  r.layerName = L.name;
  r.vis = L.vis;
  r.locked = !!L.locked;
}

/* Two guards on every layer edit. A viewer may look at the project's layers,
   never edit them (runAction's role check does not cover these buttons). And
   a piece locked by the layer it is on stays there: moving it to another
   layer would quietly unlock it. */
export function layerEditBlocked() {
  return !!(S.workspace && S.workspace.role === "viewer");
}
export function assignable(items) {
  return (items || []).filter(function (it) { return it && !itemOwnUserLocked(it); });
}

function newUserLayer(picked = selectedItems()) {
  if (layerEditBlocked()) return;
  picked = assignable(picked);
  pushHistory();
  var L = addUserLayer(nextUserLayerName(t("ul_base")));
  if (picked.some(it => userLayerOf(it)?.vis === "hide")) S.dirty3D = true;
  if (picked.length) assignUserLayer(picked, L.id);
  userChanged();
  flash(picked.length ? t("ul_made_with", { name: L.name, n: picked.length }) : t("ul_made", { name: L.name }));
  // straight into its menu, where the name field waits
  var r = rows["ul:" + L.id];
  if (r?.more.getClientRects().length) openPopover("ul:" + L.id, r.more);
}

function actButton(key, vars, enabled, run) {
  var b = document.createElement("button");
  b.type = "button";
  b.className = "lp-solo";
  b.textContent = t(key, vars);
  b.disabled = !enabled;
  b.addEventListener("click", run);
  return b;
}

function fillUserPopover(L) {
  var id = L.id;
  var h = document.createElement("label");
  h.className = "lp-row lp-name";
  var lab = document.createElement("span");
  lab.className = "lp-lab";
  lab.textContent = t("ul_name");
  var input = document.createElement("input");
  input.type = "text";
  input.value = L.name;
  input.maxLength = 40;
  input.addEventListener("keydown", function (e) {
    e.stopPropagation(); // the planner's shortcuts must not fire while typing
    if (e.key === "Enter") input.blur();
  });
  input.addEventListener("change", function () {
    if (!layerEditBlocked() && renameUserLayer(id, input.value)) userChanged();
  });
  h.append(lab, input);
  pop.appendChild(h);
  pop.appendChild(visibilityRow(L, userChanged, () => userLayerById(id)));
  var picked = layerEditBlocked() ? [] : assignable(selectedItems()),
    offIt = picked.filter(function (it) {
      return it.ulayer !== L.id;
    });
  pop.appendChild(
    actButton("ul_add", { n: offIt.length }, offIt.length > 0, function () {
      var current = userLayerById(id);
      if (!current) return;
      pushHistory();
      var n = assignUserLayer(offIt, id);
      userChanged();
      flash(t("ul_added", { n: n, name: current.name }));
    }),
  );
  var onIt = picked.filter(function (it) {
    return it.ulayer === L.id;
  });
  pop.appendChild(
    actButton("ul_take", { n: onIt.length }, onIt.length > 0, function () {
      var current = userLayerById(id);
      if (!current) return;
      pushHistory();
      var n = assignUserLayer(onIt, null);
      userChanged();
      flash(t("ul_taken", { n: n, name: current.name }));
    }),
  );
  pop.appendChild(
    actButton("ul_delete", null, !layerEditBlocked(), function () {
      var current = userLayerById(id);
      if (!current || layerEditBlocked()) return;
      closePopover();
      pushHistory();
      removeUserLayer(id);
      if (current.vis === "hide") S.dirty3D = true;
      userChanged();
      flash(t("ul_deleted", { name: current.name }));
    }),
  );
  var hint = document.createElement("div");
  hint.className = "lp-hint";
  hint.textContent = t("ul_h");
  pop.appendChild(hint);
  if (L.name.indexOf(t("ul_base") + " ") === 0)
    setTimeout(function () {
      if (!pop.hidden && popFor === "ul:" + L.id) input.select();
    }, 0);
}

export { actButton, fillUserPopover, newUserLayer, renderUserRows, selectedItems, userChanged };

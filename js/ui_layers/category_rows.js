// Interior category controls shared by the Layers tab and the compact list.
import { S } from "../state.js";
import { categoryCounts, categoryRowState, categoryState, ITEM_CATEGORIES, itemCategory, soloCategoryVis } from "../item_categories.js";
import { layerState } from "../layers.js";
import { hiddenSets } from "../geometry.js";
import { itemUserLocked, itemUserUnpickable } from "../user_layers.js";
import { t } from "../i18n.js";
import { render2D } from "../plan2d.js";
import { select } from "../ui_props.js";
import { commit, selectRefs, setWorkSet } from "../ui_layers.js";

const CATEGORY_EXPANDED_KEY = "mf.layers.interiorExpanded";
const CATEGORY_ICONS = {
  furniture: "ph-armchair",
  kitchen: "ph-cooking-pot",
  bath: "ph-bathtub",
  lighting: "ph-lightbulb",
  appliances: "ph-plug",
  decor: "ph-plant",
  other: "ph-shapes",
};

function selectCategoryItems(id) {
  const interior = layerState("furniture");
  const hidden = hiddenSets().items;
  const refs = interior.vis === "show" && !interior.locked ? S.items.filter(it =>
    it && itemCategory(it) === id && !hidden[it.id] && !itemUserUnpickable(it) && !it.locked && !itemUserLocked(it)
  ) : [];
  if (!refs.length && S.sel) {
    select(null);
    render2D();
  }
  selectRefs(refs, "item", "items");
}

export function setCategoryLocked(id, locked) {
  categoryState(id).locked = locked;
  commit();
}

function buildCategoryRow(id) {
  const row = document.createElement("div");
  row.className = "lchip lchip-sub";
  row.dataset.cat = id;
  row.innerHTML =
    '<button type="button" class="lchip-name"><i class="ph ' + CATEGORY_ICONS[id] + '" aria-hidden="true"></i><span class="lchip-t"></span></button>' +
    '<span class="lchip-count"></span>' +
    '<button type="button" class="lchip-eye"><i class="ph" aria-hidden="true"></i></button>' +
    '<button type="button" class="lchip-lock"><i class="ph" aria-hidden="true"></i></button>';
  const [name, count, eye, lock] = row.children;
  name.addEventListener("click", e => {
    setWorkSet("furniture", true);
    if (e.ctrlKey || e.metaKey) selectCategoryItems(id);
  });
  eye.addEventListener("click", e => {
    if (e.shiftKey) {
      const vis = soloCategoryVis(S.layers?.furniture?.sub, id);
      for (const other of ITEM_CATEGORIES) categoryState(other).vis = vis[other];
    } else {
      const state = categoryState(id);
      state.vis = state.vis === "show" ? "hide" : "show";
    }
    commit();
  });
  lock.addEventListener("click", () => setCategoryLocked(id, !categoryState(id).locked));
  return { row, name, count, eye, lock };
}

function updateCategoryRow(controls, { id, count, vis, locked }, visIcon) {
  const { row, name, count: countEl, eye, lock } = controls;
  const label = t("lay_cat_" + id);
  name.lastElementChild.textContent = label;
  name.title = label;
  name.setAttribute("aria-label", label);
  countEl.textContent = String(count);
  row.classList.toggle("ghosted", vis === "ghost");
  row.classList.toggle("hidden-layer", vis === "hide");
  row.classList.toggle("locked", locked);
  eye.firstElementChild.className = "ph " + visIcon[vis];
  eye.title = t("lay_vis_" + vis) + " · " + t(vis === "show" ? "lay_eye_hide" : "lay_eye_show") + " · " + t("lay_solo");
  eye.setAttribute("aria-label", label + " · " + eye.title);
  eye.setAttribute("aria-pressed", String(vis === "show"));
  lock.firstElementChild.className = "ph " + (locked ? "ph-lock-simple" : "ph-lock-simple-open");
  lock.title = t(locked ? "lay_unlock" : "lay_lock");
  lock.setAttribute("aria-label", label + " · " + lock.title);
  lock.setAttribute("aria-pressed", String(locked));
}

export function mountCategoryRows(interiorRow, visIcon) {
  let expanded = false;
  try { expanded = localStorage.getItem(CATEGORY_EXPANDED_KEY) === "1"; } catch {}
  const list = document.createElement("div");
  list.className = "lchip-subs";
  list.id = "layer-interior-groups";
  list.setAttribute("role", "group");
  interiorRow.after(list);

  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "lchip-expand";
  expand.innerHTML = '<i class="ph ph-caret-down" aria-hidden="true"></i>';
  expand.setAttribute("aria-controls", list.id);
  interiorRow.prepend(expand);
  function syncExpansion() {
    list.hidden = !expanded;
    expand.setAttribute("aria-expanded", String(expanded));
    expand.title = t(expanded ? "lay_groups_hide" : "lay_groups_show");
    expand.setAttribute("aria-label", expand.title);
  }
  expand.addEventListener("click", () => {
    expanded = !expanded;
    try { localStorage.setItem(CATEGORY_EXPANDED_KEY, expanded ? "1" : "0"); } catch {}
    syncExpansion();
  });

  const mounted = new Map();
  let counts = {};
  function syncCategoryRows(nextCounts) {
    counts = nextCounts;
    const { rows, hasOverrides } = categoryRowState(counts, S.layers?.furniture?.sub);
    expand.classList.toggle("has-overrides", hasOverrides);
    for (const [id, { row }] of mounted) {
      if (rows.some(entry => entry.id === id)) continue;
      if (row.contains(document.activeElement)) expand.focus();
      row.remove();
      mounted.delete(id);
    }
    rows.forEach((entry, index) => {
      const controls = mounted.get(entry.id) ?? buildCategoryRow(entry.id);
      mounted.set(entry.id, controls);
      if (list.children[index] !== controls.row) list.insertBefore(controls.row, list.children[index] ?? null);
      updateCategoryRow(controls, entry, visIcon);
    });
  }
  return {
    sync() {
      syncExpansion();
      list.setAttribute("aria-label", t("lay_furniture"));
      syncCategoryRows(categoryCounts());
    },
    syncCounts() {
      const next = categoryCounts();
      if (ITEM_CATEGORIES.some(id => counts[id] !== next[id])) syncCategoryRows(next);
    },
  };
}

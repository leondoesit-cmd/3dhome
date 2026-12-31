/* Saved camera views in the 3D view: the Views button on its toolbar, the
   card it opens, and the list Photo mode shows too. The records are
   js/camera_views.js; capture and recall go through view3d's own navigation
   state, so a walk view comes back as a walk and an orbit as an orbit. */
import { uiDir } from "./text_dir.js";
import { addView, cameraViews, editView, freshViewName, removeView } from "./camera_views.js";
import { floorById, switchFloorAndWait } from "./floors.js";
import { onAfterRestore, pushHistory } from "./history.js";
import { getLang, onLangChange } from "./i18n.js";
import { photoText } from "./photo_strings.js";
import { canEditPlan, S } from "./state.js";
import { flash, fmtHour } from "./ui.js";
import { setHour } from "./ui/sun_controls.js";
import { applyLens } from "./view3d/gizmo_env.js";
import { DEFAULT_FOV, LENS_MM, currentLens, fovToMm, mmToFov } from "./view3d/view_lens.js";
import { getNavigationView, restoreNavigationView } from "./view3d.js";

const lists = new Set();
let pop = null, button = null, lens = null, lensOut = null;
const locked = () => !canEditPlan();
const capture = () => ({ nav: getNavigationView(), lens: currentLens(), hour: S.hour, floor: S.workspace.activeFloor });

function changed() {
  window.dispatchEvent(new Event("camera-views:changed"));
}

export function saveCurrentView() {
  if (locked()) return null;
  const name = freshViewName(cameraViews(S.workspace), n => photoText("viewName", { n }));
  pushHistory();
  const view = addView(S.workspace, { ...capture(), name });
  if (!view) flash(photoText("viewFull"), "error");
  else changed();
  return view;
}

/* Bring a view back: its storey, hour, lens and pose. Resolves false when the
   storey could not be opened. */
export async function recallView(id, beforeHour) {
  const view = cameraViews(S.workspace).find(v => v.id === id);
  if (!view) return false;
  if (view.floor && view.floor !== S.workspace.activeFloor && floorById(view.floor) && !await switchFloorAndWait(view.floor)) return false;
  beforeHour?.(S.hour, view.hour);
  setHour(view.hour, !!beforeHour);
  applyLens(view.lens);
  restoreNavigationView(view.nav);
  window.dispatchEvent(new CustomEvent("camera-views:recalled", { detail: { id } }));
  return true;
}

function iconButton(icon, label, run) {
  const b = document.createElement("button"), i = document.createElement("i");
  b.type = "button";
  b.className = "cv-icon";
  b.title = label;
  b.setAttribute("aria-label", label);
  i.className = "ph " + icon;
  i.setAttribute("aria-hidden", "true");
  b.append(i);
  b.addEventListener("click", run);
  return b;
}

function rename(row, view) {
  const input = document.createElement("input");
  Object.assign(input, { type: "text", value: view.name, maxLength: 60 });
  input.setAttribute("aria-label", photoText("viewRename"));
  let done = false;
  const finish = keep => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (keep && name && name !== view.name) {
      pushHistory();
      editView(S.workspace, view.id, { name });
    }
    changed();
  };
  input.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  row.querySelector(".cv-go").replaceWith(input);
  input.focus();
  input.select();
}

/* The list itself. `picked`, a Set of ids, adds a tick to each row for the
   batch; `onPick` hears about changes to it. */
export function mountViewList(host, { picked = null, onPick } = {}) {
  host.classList.add("cv-list");
  const save = document.createElement("button"), rows = document.createElement("div");
  save.type = "button";
  save.className = "cv-save";
  rows.className = "cv-rows";
  save.addEventListener("click", () => {
    const view = saveCurrentView();
    if (!view) return;
    picked?.add(view.id);
    onPick?.();
    const row = rows.querySelector(`[data-view="${view.id}"]`);
    if (row) rename(row, view); // named at once, or keep the number
  });
  host.replaceChildren(save, rows);
  function fill() {
    const views = cameraViews(S.workspace);
    save.textContent = photoText("viewSave");
    save.disabled = locked();
    if (picked) for (const id of picked) if (!views.some(v => v.id === id)) picked.delete(id);
    rows.replaceChildren();
    if (!views.length) {
      const none = document.createElement("p");
      none.textContent = photoText("viewNone");
      rows.append(none);
    }
    for (const view of views) {
      const row = document.createElement("div"), go = document.createElement("button");
      const name = document.createElement("span"), about = document.createElement("small");
      row.className = "cv-row";
      row.dataset.view = view.id;
      if (picked) {
        const tick = document.createElement("input");
        Object.assign(tick, { type: "checkbox", checked: picked.has(view.id) });
        tick.setAttribute("aria-label", photoText("viewPick", { name: view.name }));
        tick.addEventListener("change", () => {
          if (tick.checked) picked.add(view.id);
          else picked.delete(view.id);
          onPick?.();
        });
        row.append(tick);
      }
      go.type = "button";
      go.className = "cv-go";
      go.title = photoText("viewGo", { name: view.name });
      name.textContent = view.name;
      const floors = S.workspace.floors || [], floor = floors.length > 1 && floors.find(f => f.id === view.floor);
      about.textContent = [photoText(view.nav.walk ? "viewWalk" : "viewOrbit"), fmtHour(view.hour), floor?.name].filter(Boolean).join(" · ");
      go.append(name, about);
      go.addEventListener("click", () => recallView(view.id));
      row.append(go);
      if (!locked()) row.append(
        iconButton("ph-pencil-simple", photoText("viewRename"), () => rename(row, view)),
        iconButton("ph-arrows-clockwise", photoText("viewUpdate"), () => {
          pushHistory();
          editView(S.workspace, view.id, capture());
          changed();
          flash(photoText("viewUpdated", { name: view.name }), "success");
        }),
        iconButton("ph-trash", photoText("viewDelete"), () => {
          pushHistory();
          removeView(S.workspace, view.id);
          changed();
          flash(photoText("viewDeleted", { name: view.name }));
        }));
      rows.append(row);
    }
  }
  lists.add(fill);
  fill();
  return () => lists.delete(fill);
}

function syncLens() {
  if (!lens) return;
  const mm = Math.round(fovToMm(currentLens().fov));
  lens.value = mm;
  lensOut.textContent = mm + " mm";
}

function buildCard(pane) {
  pop = document.createElement("div");
  pop.className = "cv-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  const list = document.createElement("div"), row = document.createElement("label"), label = document.createElement("span");
  mountViewList(list);
  row.className = "cv-lens";
  lens = document.createElement("input");
  lensOut = document.createElement("output");
  Object.assign(lens, { type: "range", ...LENS_MM, step: 1 });
  lens.addEventListener("input", () => {
    // the slider's own stop nearest the default is the default
    const mm = lens.valueAsNumber;
    applyLens({ fov: mm === Math.round(fovToMm(DEFAULT_FOV)) ? DEFAULT_FOV : mmToFov(mm) });
    syncLens();
  });
  row.append(label, lens, lensOut);
  pop.append(list, row);
  pane.append(pop);
  const relabel = () => {
    pop.dir = uiDir(getLang());
    label.textContent = photoText("focal");
    pop.setAttribute("aria-label", photoText("views"));
    if (!button) return;
    button.querySelector("span").textContent = photoText("viewsButton");
    button.title = photoText("views");
  };
  relabel();
  syncLens();
  onLangChange(() => { relabel(); lists.forEach(fill => fill()); });
  document.addEventListener("pointerdown", e => {
    if (!pop.hidden && !pop.contains(e.target) && !button?.contains(e.target)) openViews(false);
  }, true);
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || pop.hidden) return;
    e.stopPropagation();
    openViews(false);
    button?.focus({ preventScroll: true });
  }, true);
}

export function openViews(open = true) {
  if (!pop) return;
  pop.hidden = !open;
  button?.setAttribute("aria-expanded", String(open));
  if (open) syncLens();
}

/** Build the button and its card once, on the 3D pane's toolbar. */
export function initCameraViews(pane, bar) {
  if (pop || !pane) return;
  button = document.createElement("button");
  button.type = "button";
  button.className = "pn-views";
  button.innerHTML = '<i class="ph ph-bookmark-simple" aria-hidden="true"></i><span></span>';
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => openViews(pop.hidden));
  bar.append(button);
  buildCard(pane);
  const refill = () => { lists.forEach(fill => fill()); syncLens(); };
  window.addEventListener("camera-views:changed", refill);
  window.addEventListener("camera-views:recalled", syncLens);
  window.addEventListener("planner-units", refill); // a project was loaded
  onAfterRestore(refill);
}

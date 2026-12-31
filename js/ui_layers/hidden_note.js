/* Canvas visibility note for the work-set layer UI. It uses the same commit
   path as the layer rows and records project history when revealing user layers. */
import { pushHistory } from "../history.js";
import { onLangChange, t } from "../i18n.js";
import { categoryState } from "../item_categories.js";
import { hiddenSummary, LAYER_IDS, layerState } from "../layers.js";
import { onAfterRender } from "../plan2d.js";
import { canEditPlan, S } from "../state.js";
import { userLayers } from "../user_layers.js";
import { commit, labelOf, restoreSolo } from "../ui_layers.js";
import { userChanged } from "./user_rows.js";

// A viewer cannot edit the project's own layers, so the note never offers them.
function noteSummary() {
  const summary = hiddenSummary();
  if (!canEditPlan()) summary.userHidden = [];
  return summary;
}

function revealHiddenLayers(summary) {
  const count = summary.hidden.length + summary.userHidden.length + summary.categoriesHidden.length;
  if (!count) return;

  const all = count > 1;
  // user layers are part of the project: a viewer may not edit them, only their own view
  const viewer = !canEditPlan();
  const projectLayers = viewer ? [] : userLayers().filter(layer => layer && (all ? layer.vis !== "show" : layer.vis === "hide"));
  if (projectLayers.length) pushHistory();
  for (const layer of projectLayers) layer.vis = "show";
  for (const id of all ? LAYER_IDS : summary.hidden) {
    const layer = layerState(id);
    delete layer.beforeServices;
    layer.vis = "show";
  }
  for (const id of summary.categoriesHidden) {
    const state = categoryState(id);
    if (state.vis === "hide") S.dirty3D = true;
    state.vis = "show";
  }
  S.layerSolo = null;
  if (projectLayers.length) userChanged();
  else commit();
}

function hiddenNoteText(summary) {
  if (summary.phase !== "all")
    return [t("lay_phase_showing", { name: t("lay_phase_" + summary.phase) }), t("lay_phase_all")];
  if (summary.solo) return [t("lay_note_solo", { name: labelOf(summary.solo) }), t("lay_unsolo_btn")];
  const count = summary.hidden.length + summary.userHidden.length;
  const messages = [];
  if (count > 1) messages.push(t("lay_note_many", { n: count }));
  if (count === 1) {
    const name = summary.hidden.length ? labelOf(summary.hidden[0]) : "\u2068" + summary.userHidden[0] + "\u2069";
    messages.push(t("lay_note_one", { name }));
  }
  for (const id of summary.categoriesHidden) {
    const name = t("lay_cat_" + id);
    const key = categoryState(id).vis === "ghost" ? "lay_note_group_faded" : "lay_note_group_hidden";
    messages.push(t(key, { name }));
  }
  if (!messages.length) return null;
  const all = count + summary.categoriesHidden.length > 1;
  return [messages.join(", "), t(all ? "lay_note_show_all" : "lay_note_show")];
}

export function initHiddenNote() {
  const notes = [];
  for (const id of ["view-2d", "view-3d"]) {
    const pane = document.getElementById(id);
    if (!pane) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "layer-hidden-note";
    const message = document.createElement("span");
    const action = document.createElement("span");
    message.dir = action.dir = "auto";
    button.append(message, " · ", action);
    button.addEventListener("click", function () {
      const summary = noteSummary();
      if (summary.phase !== "all") {
        S.phaseView = "all";
        commit();
      } else if (summary.solo) restoreSolo();
      else revealHiddenLayers(summary);
    });
    pane.appendChild(button);
    notes.push({ button, message, action });
  }

  function syncHiddenNote() {
    const text = hiddenNoteText(noteSummary());
    for (const { button, message, action } of notes) {
      if (button.hidden !== !text) button.hidden = !text;
      if (!text) continue;
      if (message.textContent !== text[0]) message.textContent = text[0];
      if (action.textContent !== text[1]) action.textContent = text[1];
    }
  }

  for (const event of ["layers:changed", "plan-undo", "plan-redo", "planner-navigation-restored"])
    window.addEventListener(event, syncHiddenNote);
  onLangChange(syncHiddenNote);
  onAfterRender(syncHiddenNote);
  syncHiddenNote();
}

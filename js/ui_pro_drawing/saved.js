/* Saved drawing toolbar and storey navigation for the Drawing view. */
import { S } from "../state.js";
import { floorById, switchFloorAndWait } from "../floors.js";
import { pushHistory } from "../history.js";
import { markDirty } from "../persist.js";
import { flash, openModal } from "../ui.js";
import { t } from "../i18n.js";
import { draftText } from "../drafting_strings.js";
import {
  addDrawing, drawingById, drawingDiffers, drawingOptions, MAX_DRAWINGS, removeDrawing, updateDrawing,
} from "../saved_drawings.js";

// saved drawings are part of the project: a viewer may look, never edit
const isViewer = () => S.workspace?.role === "viewer";
const isolate = (text) => "\u2068" + text + "\u2069";

export function drawingDownloadName(name) {
  // Cf too: a bidi override (U+202E) could reorder the name and hide ".svg"
  const stem = name.replace(/[<>:"/\\|?*]/g, "-").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/^[.\s]+|[.\s]+$/g, "");
  return "home3d-drawing-" + (stem || "sheet") + ".svg";
}

function promptDrawingName(save) {
  const dialog = openModal(draftText("pro_drawing_save_as"));
  const label = document.createElement("label"), input = document.createElement("input");
  label.textContent = draftText("pro_drawing_name");
  input.type = "text";
  input.dir = "auto";
  input.maxLength = 60;
  label.append(input);
  dialog.body.append(label);

  const cancel = document.createElement("button"), submit = document.createElement("button");
  cancel.type = submit.type = "button";
  cancel.textContent = t("cancel");
  submit.textContent = t("save");
  submit.className = "btn-primary";
  submit.disabled = true;
  const accept = () => {
    if (!input.value.trim()) return;
    dialog.close();
    save(input.value.trim());
  };
  cancel.addEventListener("click", dialog.close);
  submit.addEventListener("click", accept);
  input.addEventListener("input", () => { submit.disabled = !input.value.trim(); });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    accept();
  });
  dialog.actions.append(cancel, submit);
  input.focus();
}

export function createSavedDrawings({ readChoice, applyChoice, render, isActive }) {
  let controls, optionKey;
  let selection = null, applied = null, currentChoice = null, travel = null;

  function selectedDrawing() {
    return selection && selection.project === S.workspace.documentKey ? drawingById(selection.id) : null;
  }

  function choose(id) {
    if (id && !selection) currentChoice = readChoice();
    selection = id ? { id, project: S.workspace.documentKey } : null;
    applied = null;
    if (!selection && currentChoice) {
      applyChoice(currentChoice);
      currentChoice = null;
    }
  }

  function prepare() {
    const drawing = selectedDrawing();
    if (!drawing && selection) choose("");
    const floor = drawing?.floorId != null ? floorById(drawing.floorId) : null;
    const needsFloor = drawing?.floorId != null;
    const blocked = Boolean(travel || (needsFloor && (!floor || floor.id !== S.workspace.activeFloor)));
    if (drawing && !blocked && (!applied || drawingDiffers(drawing, applied))) {
      applyChoice(drawing);
      applied = drawing;
    }
    return { drawing, floor, blocked };
  }

  function showActions({ drawing, floor, blocked }) {
    const { picker, save, update, remove, go } = controls;
    const drawings = S.workspace.drawings ?? [];
    const items = drawingOptions(drawings, S.workspace.floors ?? [], S.workspace.activeFloor, {
      unnamed: draftText("pro_drawing_unnamed_storey"),
      other: (name, floor) => draftText("pro_drawing_on_storey", { name: isolate(name), floor: isolate(floor) }),
      removed: (name) => draftText("pro_drawing_storey_removed", { name: isolate(name) }),
    });
    const key = JSON.stringify(items);
    if (optionKey !== key) {
      picker.replaceChildren(new Option(draftText("pro_drawing_current"), ""), ...items.map(({ id, label }) => new Option(label, id)));
      optionKey = key;
    }
    picker.value = drawing?.id ?? "";
    const full = drawings.length >= MAX_DRAWINGS, viewer = isViewer();
    save.disabled = blocked || full || viewer;
    save.title = draftText(full ? "pro_drawing_drawings_full" : "pro_drawing_save_as");
    const changed = Boolean(drawing && !blocked && drawingDiffers(readChoice(), drawing));
    update.disabled = !changed || viewer;
    update.toggleAttribute("data-changed", changed);
    update.setAttribute("aria-label", draftText(changed ? "pro_drawing_update_changed" : "pro_drawing_update"));
    remove.disabled = !drawing || viewer;
    go.hidden = !floor || (!travel && !blocked);
    go.disabled = Boolean(travel);
    if (floor) {
      const text = draftText("pro_drawing_go_to_floor", { floor: isolate(floor.name || draftText("pro_drawing_unnamed_storey")) });
      go.querySelector("span").textContent = text;
      go.title = text;
      go.setAttribute("aria-label", text);
    }
  }

  function saveAs() {
    const selected = selection, project = S.workspace.documentKey;
    const choice = readChoice();
    promptDrawingName((name) => {
      if (isViewer() || !isActive() || selection !== selected || S.workspace.documentKey !== project ||
          controls.save.disabled || drawingDiffers(readChoice(), choice)) return;
      pushHistory(draftText("pro_drawing_save"));
      const drawing = addDrawing(choice, name);
      if (!drawing) return;
      markDirty();
      choose(drawing.id);
      render();
    });
  }

  function updateSelected() {
    const drawing = selectedDrawing(), choice = readChoice();
    // a drawing belongs to its storey: a stale Update must never re-home it
    if (isViewer() || !drawing || drawing.floorId !== S.workspace.activeFloor ||
        controls.update.disabled || !drawingDiffers(choice, drawing)) return;
    pushHistory(draftText("pro_drawing_update"));
    if (updateDrawing(drawing.id, choice)) markDirty();
    render();
  }

  function deleteSelected() {
    const drawing = selectedDrawing();
    if (isViewer() || !drawing || !window.confirm(draftText("pro_drawing_delete_confirm", { name: isolate(drawing.name) }))) return;
    pushHistory(draftText("pro_drawing_delete"));
    if (removeDrawing(drawing.id)) markDirty();
    choose("");
    render();
  }

  async function goToFloor() {
    const drawing = selectedDrawing();
    if (travel || !drawing || !floorById(drawing.floorId) || drawing.floorId === S.workspace.activeFloor) return;
    travel = selection;
    const requested = travel;
    render();
    let floor;
    try {
      floor = await switchFloorAndWait(drawing.floorId);
    } catch {
      floor = null;
    } finally {
      travel = null;
    }
    if (!isActive()) return;
    if (!floor && selection === requested && selectedDrawing()) flash(draftText("pro_drawing_floor_switch_failed"), "error");
    render();
  }

  function bind(select, button) {
    const picker = select("drawing", draftText("pro_drawing_picker"));
    picker.dir = "auto";
    picker.addEventListener("change", () => { choose(picker.value); render(); });
    const save = button("ph-floppy-disk", draftText("pro_drawing_save_as"), saveAs, "labelled");
    const update = button("ph-check", draftText("pro_drawing_update"), updateSelected, "labelled");
    const remove = button("ph-trash", draftText("pro_drawing_delete"), deleteSelected, "labelled");
    const go = button("ph-arrow-right", "", goToFloor, "labelled sheet-go");
    controls = { picker, save, update, remove, go };
    for (const node of Object.values(controls)) node.dataset.sheetSaved = "";
    optionKey = null;
  }

  return { bind, prepare, showActions, selectedDrawing };
}

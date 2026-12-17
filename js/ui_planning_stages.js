import { S } from "./state.js";
import { isRenovation } from "./phase_view.js";
import { PROJECT_STAGES, SITE_DOCUMENTS, nextStage, stageStartPlan } from "./planning_stages.js";
import { stageText } from "./stage_strings.js";
import { applyLayerPreset } from "./ui_layers.js";

function currentStageKey() {
  return "home3d_stage_current:" + (S.workspace?.documentKey || "");
}

// localStorage can be full or blocked: this page's own record still counts
const startedHere = new Map();
function currentStage() {
  const key = currentStageKey();
  if (startedHere.has(key)) return startedHere.get(key);
  try {
    const id = localStorage.getItem(key);
    if (PROJECT_STAGES.includes(id)) return id;
  } catch (_) {}
  return "";
}

/* A note saved on blur rebuilds the guide; when that blur came from pressing a
   button here, the button under the pointer is replaced before its click lands.
   Hold such a save until the pointer interaction (and its click) is over. */
let pointerHeld = false, heldSave = null;
function runHeldSave() {
  const save = heldSave;
  heldSave = null;
  if (save) save();
}
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { pointerHeld = true; }, true);
  const release = () => setTimeout(() => { pointerHeld = false; runHeldSave(); }, 0);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
}
function saveAfterPointer(save) {
  heldSave = save;
  if (!pointerHeld) runHeldSave();
}

function startStage(id, rerender) {
  const plan = stageStartPlan(id, isRenovation(S.walls));
  applyLayerPreset(plan.preset, plan.phaseView);
  startedHere.set(currentStageKey(), id);
  try { localStorage.setItem(currentStageKey(), id); } catch (_) {}
  rerender();
  if (document.body.classList.contains("compact-nav")) {
    window.dispatchEvent(new CustomEvent("planner-guide-place"));
  }
}

function siteChecklist({ el, field, section }, stageButton, stages, edit) {
  const node = section("stage-site", "stage_site_more");
  node.querySelector("summary").textContent = stageText("stage_site_more");
  node.append(el("h5", stageText("site_docs_title"), "guide-site-docs-title"));
  for (const doc of SITE_DOCUMENTS) {
    const key = "site_doc_" + doc;
    const input = el("input");
    input.type = "checkbox";
    input.dataset.guideField = key;
    input.checked = stages.siteDocs.includes(doc);
    input.addEventListener("change", () => edit({ action: "site_doc", doc, checked: input.checked }));
    const label = el("label", "", "guide-site-doc");
    label.append(input, el("span", stageText(key)));
    node.append(label);
  }

  const note = el("textarea");
  note.maxLength = 2000;
  note.rows = 4;
  note.value = stages.siteNote;
  note.addEventListener("change", () => {
    const value = note.value;
    saveAfterPointer(() => edit({ action: "site_note", note: value }));
  });
  const noteField = field("site_note", note);
  noteField.firstElementChild.textContent = stageText("site_note");

  const actions = el("div", "", "guide-actions");
  actions.append(
    stageButton("site_find", () => document.getElementById("site_pick")?.click()),
    stageButton("site_rules", () => import("./ui_code_check.js").then((m) => m.openCodeCheck())),
  );
  node.append(noteField, el("p", stageText("site_disclaimer"), "guide-note"), actions);
  return node;
}

export function stagesSection(helpers, guide, edit) {
  const { el, button, section, rerender } = helpers;
  // focusKey: a toggle keeps one key for both labels, so focus stays on it after the rebuild
  const stageButton = (key, action, focusKey) => {
    const node = button(key, action);
    node.textContent = stageText(key);
    if (focusKey) node.dataset.guideAction = focusKey;
    return node;
  };
  const node = section("stages", "stage_title");
  node.dir = "auto";
  node.querySelector("summary").textContent = stageText("stage_title");
  const { stages } = guide;
  const next = nextStage(stages);
  const nextLabel = next ? stageText("stage_next", { name: stageText("stage_" + next) }) : stageText("stage_all_done");
  node.append(el("p", stageText("stage_intro"), "guide-note"), el("p", nextLabel, "guide-note"));

  const list = el("ol", "", "guide-stages");
  list.setAttribute("role", "list");
  const current = currentStage();
  for (const id of PROJECT_STAGES) {
    const status = stages.status[id];
    const row = el("li", "", "guide-stage");
    row.dataset.guideRow = "stage-" + id;
    row.dataset.stage = id;
    row.dataset.status = status;
    row.classList.toggle("current", current === id);

    const heading = el("div", "", "guide-stage-heading");
    heading.append(
      el("h4", stageText("stage_" + id), "guide-stage-name"),
      el("span", stageText("stage_status_" + status), "guide-stage-status"),
    );
    if (current === id) heading.append(el("span", stageText("stage_current"), "guide-note"));

    const actions = el("div", "", "guide-actions");
    actions.append(
      stageButton("stage_start", () => startStage(id, rerender)),
      stageButton(status === "done" ? "stage_reopen" : "stage_mark_done",
        () => edit({ action: "stage", stage: id, status: status === "done" ? "todo" : "done" }), "stage_done_toggle"),
      stageButton(status === "skipped" ? "stage_revisit" : "stage_skip",
        () => edit({ action: "stage", stage: id, status: status === "skipped" ? "todo" : "skipped" }), "stage_skip_toggle"),
    );
    row.append(heading, el("p", stageText("stage_" + id + "_hint"), "guide-note"), actions);
    if (id === "site") row.append(siteChecklist(helpers, stageButton, stages, edit));
    list.append(row);
  }
  node.append(list);
  return node;
}

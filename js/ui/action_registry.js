// Planner actions in the capability registry (plan item A2): every action the
// runAction Sets route, described by js/ui/action_metadata.js and labelled by
// the button that runs it, registered as "plan.<action>" so search_app_tools
// can find it with what it needs and whether it changes the plan.
import { defineCapability, listCapabilities, unregisterCapability } from "../core/tool_registry.js";
import { describePlannerActions, plannerActionCapability } from "./action_metadata.js";
import { RUN_SELECTION_ACTIONS } from "./selection_actions.js";
import { RUN_NODE_CONSTRAINT_ACTIONS, RUN_WALL_CONSTRAINT_ACTIONS, RUN_WALL_MODIFIER_ACTIONS } from "./wall_actions.js";
import { RUN_FILE_ACTIONS, RUN_HISTORY_ACTIONS } from "./file_actions.js";
import { RUN_HINT_ACTIONS, RUN_MARKER_ACTIONS, RUN_PANEL_ACTIONS, RUN_VIEW_ACTIONS } from "./view_actions.js";
import { RUN_OPENING_ACTIONS } from "./opening_actions.js";

const ACTION_SETS = {
  RUN_SELECTION_ACTIONS, RUN_HISTORY_ACTIONS, RUN_WALL_MODIFIER_ACTIONS, RUN_FILE_ACTIONS,
  RUN_PANEL_ACTIONS, RUN_VIEW_ACTIONS, RUN_HINT_ACTIONS, RUN_MARKER_ACTIONS,
  RUN_NODE_CONSTRAINT_ACTIONS, RUN_OPENING_ACTIONS, RUN_WALL_CONSTRAINT_ACTIONS,
};

function actionButton(root, act) {
  const button = root && root.querySelector('[data-act="' + act + '"]');
  if (!button) return null;
  const label = (button.getAttribute("aria-label") || (button.title || "").split("\n")[0] || button.textContent || "").replace(/\s+/g, " ").trim();
  const holder = button.parentElement && button.parentElement.closest("[id]");
  return { label: label, location: holder ? holder.id : "" };
}

export function registerPlannerActions(root) {
  listCapabilities().forEach(function (entry) {
    if (entry.source === "planner-action") unregisterCapability(entry.id);
  });
  return describePlannerActions(ACTION_SETS).map(function (meta) {
    return defineCapability(plannerActionCapability(meta, actionButton(root, meta.act)));
  });
}

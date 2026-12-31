/* Planner furniture placement and the cabinet designer's opening pose. */
import { presetParams } from "../catalog/placing.js";
import { executeCommand, itemPlaceCommand } from "../commands/index.js";
import { FURN, mkItem } from "../furniture.js";
import { applyFitBetween } from "../fit_between.js";
import { fmtLen } from "../display_units.js";
import { currentHistoryId } from "../history.js";
import { t } from "../i18n.js";
import { render2D } from "../plan2d.js";
import { seatInRoom } from "../smart_place.js";
import { findSupport } from "../stack.js";
import { canEditPlan, S } from "../state.js";
import { select } from "../ui_props.js";
import { refreshTree, updateCost } from "../ui_tree.js";
import {
  UI_COMMAND_HISTORY, armToastDismiss, flash, set_armToastDismiss,
} from "../ui.js";

export function furniturePlacementEnv() {
  return {
    domain: "planner",
    state: S,
    history: UI_COMMAND_HISTORY,
    version: { current: currentHistoryId },
    itemCatalog: FURN,
    services: {
      createItem: mkItem,
      applyAutoFace: function (it, px, pz) {
        // facing, flush nudge and wall resolver, as the 3D preview (build3d_pose.js)
        seatInRoom(it, px, pz, { host: findSupport(it, px, pz) });
      },
    },
  };
}

export function fitBetweenInPlanner(options) {
  const env = furniturePlacementEnv();
  env.fitLabel = w => t("f_fitcab_done", { w: fmtLen(w) });
  const result = applyFitBetween(S, options, env);
  if (!result.ok) return result;
  const id = (result.created[0] ?? result.changed[0]).id;
  const item = S.items.find(it => it.id === id);
  S.dirty3D = true;
  select({ kind: "item", ref: item });
  refreshTree();
  render2D();
  updateCost();
  window.dispatchEvent(new CustomEvent(result.created.length ? "planner-item-created" : "planner-items-placed", {
    detail: { item },
  }));
  return result;
}

export function placeFurnAt(type, x, z) {
  if (!canEditPlan()) return;
  var result = executeCommand(itemPlaceCommand, { type: type, x: x, z: z, ...(S.placeType === type && presetParams(type)) },
    furniturePlacementEnv(), { label: t("f_itemPlaced") });
  if (!result.ok || !result.created.length) {
    flash(t("f_placeFail"), "error");
    return;
  }
  var madeId = result.created[0].id;
  var it = S.items.find(function (item) { return item.id === madeId; });
  if (!it) return;
  S.placeType = null;
  // "Click the plan to place X" has been answered
  if (armToastDismiss) { armToastDismiss(); set_armToastDismiss(null); }
  window.dispatchEvent(new CustomEvent("planner-place"));
  select({ kind: "item", ref: it });
  S.dirty3D = true;
  render2D();
  updateCost();
  window.dispatchEvent(new CustomEvent("planner-item-created", { detail: { item: it } }));
}

/* The Drawing view's "Room schedule" checkbox. The choice is the project's
   (S.workspace.sheetInfo), so printing and exporting follow it. */
import { canEditPlan, S } from "../state.js";
import { pushHistory } from "../history.js";
import { quantText as q } from "../quant_strings.js";

export function roomScheduleToggle(rerender) {
  const label = document.createElement("label"), box = document.createElement("input"), text = document.createElement("span");
  label.className = "sheet-check";
  box.type = "checkbox";
  box.dataset.sheet = "rooms";
  box.checked = S.workspace?.sheetInfo?.roomSchedule === true;
  box.addEventListener("change", () => {
    if (!canEditPlan()) return;
    pushHistory();
    S.workspace = { ...S.workspace, sheetInfo: { ...(S.workspace.sheetInfo || {}), roomSchedule: box.checked } };
    rerender();
  });
  text.textContent = q("schedRoomShort");
  text.dir = "auto";
  label.append(box, text);
  return label;
}

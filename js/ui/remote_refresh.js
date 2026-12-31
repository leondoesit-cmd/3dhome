import { validateDraftTargets } from "../state.js";
import { flash } from "../ui.js";
import { t } from "../i18n.js";
import { renderTreeRows, updateCost } from "../ui_tree.js";
import { fillProps } from "../ui_props.js";
import { renderFloorTabs } from "../planner_chrome.js";
import { renderPanel } from "../ui_mep.js";

// A focused control owns its panel until blur. Recheck focus on the next
// frame because Tab may have moved it to another field in that same panel.
function schedulePanelRefresh(doc, frame, panels) {
  const dirty = new Set();
  const waiting = new WeakSet();
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    frame(() => {
      queued = false;
      for (const id of dirty) {
        const host = doc.getElementById(id);
        const chip = id === "costTotal" ? doc.getElementById("costChip") : null;
        if (id !== "floor-tabs" && !host?.getClientRects().length && !chip?.getClientRects().length) {
          dirty.delete(id);
          continue;
        }
        const field = doc.activeElement;
        if (field && host?.contains(field)) {
          if (!waiting.has(field)) {
            waiting.add(field);
            field.addEventListener("blur", () => {
              waiting.delete(field);
              schedule();
            }, { once: true });
          }
          continue;
        }
        dirty.delete(id);
        panels[id]();
      }
    });
  }
  return changes => {
    if (!changes?.length) return;
    for (const id of Object.keys(panels)) dirty.add(id);
    schedule();
  };
}

let refresh;
export function refreshAfterRemoteChange(changes) {
  validateDraftTargets(key => flash(t(key), "error"));
  refresh ??= schedulePanelRefresh(document, requestAnimationFrame, {
    tree: () => renderTreeRows(),
    "right-inspector": () => fillProps(),
    "floor-tabs": renderFloorTabs,
    mepPanel: renderPanel,
    costTotal: updateCost,
  });
  refresh(changes);
}

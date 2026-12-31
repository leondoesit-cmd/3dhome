/* The two "corner to frame" fields of a selected door or window. */
import { S } from "../state.js";
import { t, getLang, onLangChange } from "../i18n.js";
import { wallById, wallClearLength, wallCuts, wallGeom } from "../geometry.js";
import { openingGaps, stationForGap } from "../opening_gaps.js";
import { planRotRad } from "../plan_view.js";
import { writeLen, fmtLenText } from "../display_units.js";
import { settleRelation } from "./wall_edit_actions.js";
import { wallCons } from "../wall_constraints.js";
import { executeCommand } from "../commands/executor.js";
import { openingSlideCommand } from "../commands/opening_slide.js";
import { captureHistorySession, commitPending, currentHistoryId, restoreHistorySession } from "../history.js";

const FROM = {
  left: ["Left corner", "פינה שמאלית"],
  right: ["Right corner", "פינה ימנית"],
  top: ["Top corner", "פינה עליונה"],
  bottom: ["Bottom corner", "פינה תחתונה"],
};

const clearWall = wall => {
  const { a, b } = wallGeom(wall);
  return { ax: a.x, az: a.z, bx: b.x, bz: b.z, cutA: wallCuts(wall).a, clear: wallClearLength(wall) };
};
const gapsOf = opening => {
  const wall = wallById(opening.wall);
  return wall ? openingGaps(clearWall(wall), opening, planRotRad()) : [];
};

export function fillOpeningGaps(opening) {
  const box = document.getElementById("o_gaps");
  if (!box) return;
  const gaps = gapsOf(opening);
  box.hidden = !gaps.length;
  if (!gaps.length) return;
  const length = wallGeom(wallById(opening.wall)).L;
  gaps.forEach(({ gap, side, end }, i) => {
    const input = document.getElementById("o_gap" + (i + 1));
    const corner = FROM[side][getLang() === "he" ? 1 : 0];
    const axisGap = (end === "a" ? opening.s : length - opening.s) - opening.width / 2;
    input.previousElementSibling.textContent = corner + " · " + t("op_clearGap");
    input.title = t("cw_axisGap") + " " + fmtLenText(axisGap);
    writeLen(input, gap, { domain: "openings" });
  });
}

/* `bindLength` and `syncPaired` are the inspector's own (js/ui/wall_inputs.js). */
export function wireOpeningGaps(bindLength, syncPaired) {
  onLangChange(() => { if (S.sel?.kind === "opening") fillOpeningGaps(S.sel.ref); });
  [0, 1].forEach(i => bindLength("o_gap" + (i + 1), value => {
    const opening = S.sel?.kind === "opening" && S.sel.ref, wall = opening && wallById(opening.wall);
    if (!wall) return;
    const others = S.openings.filter(o => o.wall === wall.id && o !== opening);
    const s = stationForGap(clearWall(wall), opening, gapsOf(opening)[i].end, value, others);
    // a distance kept for this opening keeps the new one from here on
    const at = s - wallCuts(wall).a;
    const holds = wallCons().filter(c => c.type === "openDist" && c.opening === opening.id)
      .map(c => ({ id: c.id, value: c.end === "b" ? wallClearLength(wall) - at : at }));
    executeCommand(openingSlideCommand, { openingId: opening.id, s, holds }, {
      domain: "planner",
      state: S,
      version: { current: currentHistoryId },
      // the field's focus opened the undo step; this is one checkpoint inside it
      history: {
        current: currentHistoryId,
        begin: () => captureHistorySession(),
        commit: () => commitPending(),
        abort(checkpoint) { restoreHistorySession(checkpoint); },
      },
      services: { settleOpening(moved) { syncPaired(moved); for (const hold of holds) settleRelation(hold.id); } },
    });
    S.wallProbe = null;
    fillOpeningGaps(opening);
    return gapsOf(opening)[i].gap;
  }));
}

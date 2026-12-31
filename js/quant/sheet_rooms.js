/* The active storey's room schedule as a drawing-sheet table. */
import { formatArea, formatDimension } from "../drafting_standards.js";
import { roomScheduleSVG } from "../drawing_sheet/schedule.js";
import { roomFacts } from "./facts.js";
import { roomTitle, finishLabel, wallFinishLabel } from "./labels.js";
import { markEstimate, quantText as q } from "../quant_strings.js";

export function sheetRoomRows(scene, std, lang) {
  return roomFacts(scene).map((room) => [
    String(room.index), roomTitle(room), room.areaM2 == null ? q("unresolved") : markEstimate(formatArea(std, room.areaM2, lang), room.estimated),
    formatDimension(std, room.perimeterCm), formatDimension(std, room.heightCm),
    finishLabel(room.floor) + (room.outdoor ? "" : " / " + wallFinishLabel(room.wallFinish)),
  ]);
}

export function sheetRoomSchedule(scene, std, lang) {
  return roomScheduleSVG(sheetRoomRows(scene, std, lang), {
    title: q("scheduleTitle"),
    cols: ["schedNo", "schedRoom", "schedArea", "schedPerim", "schedHeight", "schedFloor"].map((key, i) => q(key) + (i === 5 ? " / " + q("schedWalls") : "")),
  });
}

/* Names used in the report, the sheets, CSV and IFC. */
import { t } from "../i18n.js";
import { flabel } from "../furniture.js";
import { partCode } from "../part_codes.js";
import { quantText as q } from "../quant_strings.js";

export function roomTitle(room) {
  if (room.name) return room.name;
  if (room.preset) {
    const label = t(room.preset.i18n);
    return label === room.preset.i18n ? room.preset.name : label;
  }
  return q("room", { n: room.index });
}

export function finishLabel(id) {
  if (id === "custom") return q("customFinish");
  const label = t("floor_" + id);
  return label === "floor_" + id ? id : label;
}

export const wallFinishLabel = (id) => q("finish_" + id);

export const storeyLabel = (storey) => storey.name || t("floor_ground_name");

export function ifcLabels() {
  return {
    floor: storeyLabel,
    wall: (wall) => partCode("wall", wall.id),
    opening: (o) => partCode("opening", o.id, { type: o.type }),
    room: roomTitle,
    item: (it) => flabel(it.type),
    finish: finishLabel,
    wallFinish: wallFinishLabel,
  };
}

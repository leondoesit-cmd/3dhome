/* Room names in the app's language for a generated plan, numbered where there
   are several of a kind: { the plan's own name: the name to show }. */
import { getLang, t } from "../i18n.js";
import { roomPreset } from "../room_presets.js";
import { roomTypeOf } from "../room_types.js";
import { genText } from "../apartment_gen_strings.js";

export const roomLabel = type => t(roomPreset(type)?.i18n || type);

const translatedLabel = type => type ? roomLabel(type) : genText("studio");

export function localRoomNames(layout, sample = false) {
  const out = {}, count = {};
  for (const r of layout.rooms) {
    const kind = roomTypeOf(r) || r.roomType;
    const type = r.name === "Studio" ? null : kind === "kidsRoom" ? "bedroom" : kind;
    const base = translatedLabel(type);
    count[base] = (count[base] || 0) + 1;
    const suffix = /\d$/.test(r.name) || count[base] > 1 ? " " + (/\d+$/.exec(r.name)?.[0] || count[base]) : "";
    out[r.name] = base + suffix;
    if (sample) r.sampleName = { english: r.name, type, suffix };
  }
  return out;
}
/* The plans the app opens by itself are written in English. */
export function sampleRoomNames(layout) {
  const names = localRoomNames(layout, true);
  return getLang() === "en" ? {} : names;
}

export function roomDisplayName(meta) {
  const sample = meta?.sampleName;
  // Older files tracked the last translation. A different name was edited manually.
  if (!sample || (sample.last !== undefined && meta.name !== sample.last)) return meta?.name || "";
  return getLang() === "en" ? sample.english : translatedLabel(sample.type) + sample.suffix;
}

/* What the selected room is, right under its name. The type drives furnishing,
   the code check and the area schedule; the name is only what the plan shows. */
import { S, canEditPlan } from "../state.js";
import { t, onLangChange } from "../i18n.js";
import { ROOM_CATEGORIES, ROOM_PRESETS, roomPreset } from "../room_presets.js";
import { roomTypeOf, typeForName } from "../room_types.js";
import { editRoomDetails } from "../ui_planning_guide.js";

const NAME_ONLY = ["workflow_powder", "workflow_mudroom", "workflow_kitchen_beverage"];

const UNNAMED = /^(room|space|חדר|חלל)\s*\d*$/i; // what a new or imported room is called until someone names it

/** Choosing a type also names the room, unless the person gave it a name of their own. */
export function detailsForType(roomKey, meta, type, say = t) {
  const own = meta?.name && !typeForName(meta.name) && !UNNAMED.test(meta.name);
  return { roomKey, roomType: type, ...(own ? {} : { name: say(roomPreset(type).i18n) }) };
}

/** The room types in their groups, with the "none yet" line first. */
export function fillRoomTypes(select) {
  const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
  const none = option("", t("guide_untyped"));
  none.disabled = true;
  select.replaceChildren(none, ...ROOM_CATEGORIES.map(cat => {
    const group = document.createElement("optgroup");
    group.label = t(cat.i18n);
    group.append(...ROOM_PRESETS.filter(p => p.cat === cat.id).map(p => option(p.id, t(p.i18n))));
    return group;
  }));
  select.value = "";
}

export function initRoomTypeField() {
  const name = document.getElementById("r_name");
  if (!name) return;
  const label = document.createElement("label"), caption = document.createElement("span"), select = document.createElement("select");
  select.id = "r_type";
  label.append(caption, select);
  name.parentElement.after(label);
  const names = document.createElement("datalist");
  names.id = "r_names";
  name.after(names);
  name.setAttribute("list", names.id);

  const sync = () => {
    if (S.sel?.kind !== "room") return;
    select.value = roomTypeOf(S.roomMeta[S.sel.ref]) || "";
    select.disabled = !canEditPlan();
  };
  const fill = () => {
    caption.textContent = t("guide_type");
    fillRoomTypes(select);
    names.replaceChildren(...[...ROOM_PRESETS.map(p => p.i18n), ...NAME_ONLY].map(key => Object.assign(document.createElement("option"), { value: t(key) })));
    sync();
  };
  select.addEventListener("change", () => {
    if (select.value && S.sel?.kind === "room")
      editRoomDetails(detailsForType(S.sel.ref, S.roomMeta[S.sel.ref], select.value));
    sync();
  });
  window.addEventListener("planner-props", sync);
  window.addEventListener("planner-selection", sync);
  onLangChange(fill);
  fill();
}

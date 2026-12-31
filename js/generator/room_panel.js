/* The room inspector's "Automatic furnishing" block: style, furnish, and a
   button that steps through the other arrangements. */
import { canEditPlan, S } from "../state.js";
import { uiDir } from "../text_dir.js";
import { getLang } from "../i18n.js";
import { genText } from "../apartment_gen_strings.js";
import { detectRooms, roomByKey, roomHidden } from "../geometry.js";
import { roomInHand } from "../room_in_hand.js";
import { leaveServices, pickRoom, roomPickText } from "../room_pick.js";
import { executeCommand } from "../commands/index.js";
import { currentHistoryId } from "../history.js";
import { UI_COMMAND_HISTORY, flash, select } from "../ui.js";
import { render2D } from "../plan2d.js";
import { refreshTree, updateCost } from "../ui_tree.js";
import { needsType, replaceable, roomFurnishCommand } from "./room_tools.js";

/* The room whose arrangement is on show, while nothing else has changed. */
let shown = null, style = "";
const fresh = key => shown && shown.key === key && shown.history === currentHistoryId();
const REASONS = { ROOM_TYPE_MISSING: "roomType", ROOM_NOT_SQUARE: "notSquare", NO_ARRANGEMENT: "roomNone", VIEW_ONLY: "viewer", ROOM_NOT_FOUND: "selectRoom" };

function roomToFurnish() {
  const room = roomInHand(S.sel, detectRooms().filter(r => !roomHidden(r.key)));
  if (!room && detectRooms().length) pickRoom(() => genText("clickRoom"), key => furnishRoomAction(key));
  return room ? room.key : null;
}
export function furnishRoomAction(key = roomToFurnish()) {
  if (!key && roomPickText()) return null;
  leaveServices();
  if (!key || !roomByKey(key)) { flash(genText("selectRoom"), "error"); return null; }
  const index = fresh(key) ? shown.index + 1 : 0;
  const result = executeCommand(roomFurnishCommand, { roomKey: key, index, style }, { domain: "planner", state: S, history: UI_COMMAND_HISTORY, version: { current: currentHistoryId } }, { label: genText("furnishRoom") });
  if (!result.ok) { flash(genText(REASONS[result.reason] || "roomNone"), "error"); return result; }
  const at = result.effects.events.find(e => e.type === "planner-room-furnished");
  shown = { key, index: at.index, count: at.count, history: currentHistoryId() };
  S.dirty3D = true;
  render2D(); refreshTree(); updateCost();
  select({ kind: "room", ref: key });
  flash(genText("shown", { i: at.index + 1, n: at.count }), "success");
  return result;
}
export function renderRoomFurnish(key) {
  const area = document.getElementById("r_area");
  if (!area) return;
  let box = document.getElementById("roomFurnishBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "roomFurnishBox"; box.className = "gen-room-box";
    area.before(box);
  }
  const room = roomByKey(key);
  box.replaceChildren();
  box.dir = uiDir(getLang());
  if (!room || !canEditPlan()) return;
  const title = document.createElement("strong"); title.textContent = genText("roomTitle");
  box.append(title);
  if (needsType(room)) { const note = document.createElement("p"); note.className = "gen-note"; note.textContent = genText("roomType"); box.append(note); return; }
  const label = document.createElement("label"), pick = document.createElement("select"), name = document.createElement("span");
  label.className = "gen-field"; name.textContent = genText("style"); label.append(name, pick);
  for (const id of ["", "scandi", "modern", "warm", "classic"]) { const o = document.createElement("option"); o.value = id; o.textContent = id ? genText("style_" + id) : genText("standard"); pick.append(o); }
  pick.value = style; pick.onchange = () => { style = pick.value; if (fresh(key)) { shown.index -= 1; furnishRoomAction(key); } };
  const button = document.createElement("button"), count = replaceable(room).length, on = fresh(key);
  button.type = "button"; button.className = "w-full";
  button.textContent = on ? genText("next") : count ? genText("refurnish", { n: count }) : genText("furnishRoom");
  button.onclick = () => furnishRoomAction(key);
  box.append(label, button);
  if (on) { const note = document.createElement("p"); note.className = "gen-note"; note.setAttribute("role", "status"); note.textContent = genText("shown", { i: shown.index + 1, n: shown.count }); box.append(note); }
}

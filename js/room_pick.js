import { inRoom } from "./geometry/room_boundary.js";
/* A pending choice belongs to the command that opened it, on this floor. */
import { S, planPlace } from "./state.js";
import { detectRooms, roomHidden, roomName } from "./geometry.js";
import { wx, wz } from "./plan_view.js";
import { saveLayers, setWorkLayer } from "./layers.js";
import { render2D } from "./plan2d.js";
import { setTool } from "./interaction.js";
import { roomInHand } from "./room_in_hand.js";
import { roomAreaPass } from "./room_area.js";
import { roomAreaLabel } from "./display_units.js";
import { onLangChange, t } from "./i18n.js";

let waiting = null;
function current() {
  if (waiting && (waiting.workspace !== S.workspace || waiting.place !== planPlace(S) || S.tool !== "select" || S.placeType)) cancelRoomPick(false);
  return waiting;
}

export function roomPickText() {
  return current()?.text() || "";
}

/* Pipes in hand fade the home and keep furniture out of reach. */
export function leaveServices(layer = "furniture") {
  if (S.workSet !== "mep") return;
  setWorkLayer(layer);
  saveLayers();
  window.dispatchEvent(new CustomEvent("layers:changed"));
}

export function cancelRoomPick(redraw = true) {
  if (!waiting) return;
  const { panel, focus } = waiting;
  waiting = null;
  panel.remove();
  if (focus?.isConnected) focus.focus({ preventScroll: true });
  if (redraw) render2D();
}

function choose(request, key) {
  if (current() !== request) return;
  const room = detectRooms().find(r => r.key === key && !roomHidden(key));
  cancelRoomPick();
  if (room) request.then(room.key);
}

function showRooms(request) {
  const { panel } = request;
  const index = Array.from(panel.querySelectorAll("button")).indexOf(document.activeElement);
  const hint = document.createElement("div");
  hint.setAttribute("role", "status");
  panel.replaceChildren(hint);
  const rooms = detectRooms().filter(r => !roomHidden(r.key));
  const area = roomAreaPass(S);
  rooms.forEach((room, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = (roomName(room.key) || t("room") + " " + (i + 1)) + " · " + roomAreaLabel(room, area(room));
    button.onclick = () => choose(request, room.key);
    panel.append(button);
  });
  hint.textContent = request.text();
  panel.setAttribute("aria-label", hint.textContent);
  if (index >= 0) panel.querySelectorAll("button")[index]?.focus();
}

export function pickRoom(text, then) {
  cancelRoomPick();
  const focus = document.activeElement;
  leaveServices();
  setTool("select");
  S.sel = null;
  const panel = document.createElement("div");
  panel.className = "room-pick";
  panel.setAttribute("role", "group");
  const request = waiting = { text, then, focus, panel, workspace: S.workspace,
    place: planPlace(S) };
  document.body.append(panel);
  showRooms(request);
  panel.querySelector("button")?.focus();
  render2D();
}

onLangChange(() => {
  if (current()) showRooms(waiting);
});

window.addEventListener("keydown", event => {
  const request = current();
  if (!request) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancelRoomPick();
    return;
  }
  if (!request.panel.contains(event.target)) return;
  const buttons = Array.from(request.panel.querySelectorAll("button"));
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (step) {
    event.preventDefault();
    buttons[(index + step + buttons.length) % buttons.length].focus();
  }
  if (event.key === "Enter") {
    event.preventDefault();
    buttons[index].click();
  }
  if (step || event.key === "Enter" || event.key === " ") event.stopPropagation();
}, true);

let press = null;
window.addEventListener("pointerdown", event => {
  press = event.button === 0 && current() ? { request: waiting, x: event.clientX, y: event.clientY } : null;
}, true);
window.addEventListener("pointerup", event => {
  const start = press;
  press = null;
  if (!start || current() !== start.request || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
  if (waiting.panel.contains(event.target)) return;
  let point = null;
  if (event.target.id === "plan") {
    const box = event.target.getBoundingClientRect(), px = event.clientX - box.left, py = event.clientY - box.top;
    point = { x: wx(px, py), z: wz(px, py) };
  }
  setTimeout(() => {
    if (current() !== start.request) return;
    const rooms = detectRooms().filter(r => !roomHidden(r.key));
    const room = point ? rooms.find(r => inRoom(r, point.x, point.z)) : S.sel && roomInHand(S.sel, rooms);
    if (room) choose(start.request, room.key);
  });
});

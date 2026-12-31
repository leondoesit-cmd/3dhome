/* Finishes and styles: one dialog, three tabs.
     Furniture  every part of the selected piece (upholstery, timber, fronts…)
                in any library finish, on this piece, its kind or its room,
                with a picture of the piece as it will look
     Wall paint colour cards and sheen, per room or for the floor of the home
     Styles     coordinated schemes for a room or the whole floor
   A choice is only marked until Apply, which is one undo step. */
import { S } from "./state.js";
import { openModal, flash } from "./ui.js";
import { t } from "./i18n.js";
import { loadThree } from "./three_lazy.js";
import { detectRooms, roomName } from "./geometry.js";
import { inRoom, roomsAtWall } from "./geometry/room_boundary.js";
import { PAINT_COLLECTIONS, PAINT_SHEENS } from "./material_finishes.js";
import { STYLES, styleSwatches } from "./style_palettes.js";
import { finishText as T, nameOf } from "./finish_strings.js";
import { putPaint, putStyle } from "./finish_actions.js";
import { choices, el, select } from "./ui_finish_kit.js";
import { furnitureTab } from "./ui_finish_piece.js";

const css = (hex) => "#" + hex.toString(16).padStart(6, "0");
/* The room the selection stands in, so paint and styles start there: going on
   to the whole floor is a choice, never a side effect of changing tabs. */
function selectedRoom(rooms) {
  const sel = S.sel;
  if (sel?.kind === "room") return sel.ref;
  if (sel?.kind === "item") return rooms.find((r) => inRoom(r, sel.ref.x, sel.ref.z))?.key;
  if (sel?.kind === "items") { // several pieces: their room, when they share one
    const keys = new Set(sel.refs.map((it) => rooms.find((r) => inRoom(r, it.x, it.z))?.key));
    return keys.size === 1 ? [...keys][0] : null;
  }
  if (sel?.kind === "wall") return roomsAtWall(rooms, sel.ref.id)[0]?.key;
  return null;
}
function roomSelect(label) {
  const rooms = detectRooms(), sel = selectedRoom(rooms);
  return select([["", T("whole_home")], ...rooms.map((r, i) => [r.key, roomName(r.key) || T("room_n", { n: i + 1 })])], sel || "", label);
}

function paintTab(host, foot) {
  const main = el("div", "fin-main"), where = roomSelect(T("where"));
  let sheen = "matt", chosen = null;
  const ready = () => { foot.apply.disabled = !chosen; };
  const bar = el("div", "fin-bar"), only = el("button", "", T("sheen_apply"));
  only.onclick = () => { if (putPaint(null, sheen, where.box.value)) flash(T("sheen_done", { name: nameOf(PAINT_SHEENS.find((s) => s.id === sheen)) })); };
  bar.append(where.row, choices(PAINT_SHEENS.map((s) => [s.id, nameOf(s)]), sheen, (id) => { sheen = id; }, T("sheen")), only);
  main.append(bar, el("p", "fin-note", T("paint_note")));
  for (const group of PAINT_COLLECTIONS) {
    const row = el("div", "fin-grid");
    for (const paint of group.colors) {
      const b = el("button", "fin-pick fin-paint"), chip = el("span", "fin-paint-chip");
      chip.style.background = css(paint.color);
      b.append(chip, el("span", "", nameOf(paint)));
      b.onclick = () => {
        chosen = paint;
        for (const other of main.querySelectorAll(".fin-paint")) other.setAttribute("aria-pressed", String(other === b));
        ready();
      };
      row.append(b);
    }
    main.append(el("h4", "", nameOf(group)), row);
  }
  foot.apply.onclick = () => {
    if (!putPaint(chosen.color, sheen, where.box.value)) return;
    flash(T("painted", { name: nameOf(chosen) }));
    foot.close();
  };
  ready();
  host.append(main);
}

function stylesTab(host, foot) {
  let chosen = null;
  const ready = () => { foot.apply.disabled = !chosen || !Object.values(parts).some(Boolean); };
  const main = el("div", "fin-main"), where = roomSelect(T("where")), bar = el("div", "fin-bar"), parts = { walls: true, floors: true, furniture: true };
  bar.append(where.row);
  for (const key of Object.keys(parts)) {
    const label = el("label", "fin-check"), box = el("input");
    box.type = "checkbox";
    box.checked = true;
    box.onchange = () => { parts[key] = box.checked; ready(); };
    label.append(box, el("span", "", T(key)));
    bar.append(label);
  }
  if (S.items.some((it) => it.cab)) {
    const label = el("label", "fin-check"), box = el("input");
    box.type = "checkbox";
    box.onchange = () => { parts.cabinets = box.checked; ready(); };
    label.append(box, el("span", "", T("cabinets")));
    bar.append(label);
  }
  const grid = el("div", "fin-styles");
  for (const style of STYLES) {
    const b = el("button", "fin-style"), strip = el("span", "fin-strip");
    for (const color of styleSwatches(style)) {
      const chip = el("span");
      chip.style.background = css(color);
      strip.append(chip);
    }
    b.append(strip, el("strong", "", nameOf(style)), el("span", "fin-style-note", nameOf(style.note)));
    b.onclick = () => {
      chosen = style;
      for (const other of grid.children) other.setAttribute("aria-pressed", String(other === b));
      ready();
    };
    grid.append(b);
  }
  main.append(bar, grid);
  foot.apply.onclick = async () => {
    foot.apply.disabled = true;
    const done = await putStyle(chosen.id, { roomKey: where.box.value || null, ...parts });
    if (!done) return void ready();
    flash(T("style_done", { name: nameOf(chosen), rooms: done.rooms, items: done.items }) + (done.locked ? " " + T("style_locked", { n: done.locked }) : ""));
    foot.close();
  };
  ready();
  host.append(main);
}

const TABS = { furniture: furnitureTab, paint: paintTab, styles: stylesTab };
/** @param {"furniture"|"paint"|"styles"} [tab]  default: furniture when a piece is selected, else styles */
export async function openFinishes(tab) {
  await loadThree();
  const dialog = openModal(T("title")), start = TABS[tab] ? tab : S.sel && S.sel.kind === "item" ? "furniture" : "styles";
  dialog.modal.classList.add("fin-modal");
  const page = el("div", "fin-page");
  const cancel = el("button", "", t("cancel")), apply = el("button", "btn-accent", T("apply"));
  cancel.onclick = dialog.close;
  const note = el("span", "fin-foot-note");
  note.setAttribute("role", "status");
  dialog.actions.append(note, cancel, apply);
  page.addEventListener("fin-close", dialog.close);
  const foot = { apply, note, close: dialog.close };
  let stop = null;
  function show(id) {
    if (stop) stop();
    page.replaceChildren();
    page.dataset.tab = id;
    apply.textContent = T("apply");
    apply.disabled = true;
    apply.onclick = null;
    note.textContent = "";
    stop = TABS[id](page, foot) || null;
  }
  dialog.body.append(choices(Object.keys(TABS).map((id) => [id, T("tab_" + id)]), start, show, T("title"), "tab"), page);
  dialog.onClose(() => { if (stop) stop(); });
  show(start);
}

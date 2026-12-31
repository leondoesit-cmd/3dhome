/* The wall inspector's "Finish zones" block: the zones on each face of the
   selected wall, their size and finish, and the way into the elevation. */
import { canEditPlan, S, hexStr } from "./state.js";
import { roomName } from "./geometry.js";
import { fmtAreaM2 } from "./display_units.js";
import { pushHistory } from "./history.js";
import { render2D } from "./plan2d.js";
import { elevationFrame, elevationHit, isElevation } from "./elevation.js";
import { flash } from "./ui.js";
import { previewUrlFor } from "./material_library.js";
import { wallRoomFaces } from "./room_finishes.js";
import { addZone, claimZone, removeZone, resolvedZones, takesZones, wallZones, zoneArea, zoneRect, zoneScale } from "./wall_finish_zones.js";
import { armZone, facingView, selectZone, wireZoneEditing, zoneEdit } from "./wall_zones_elevation.js";
import { button, choice, finishRows, length, node } from "./finish_fields.js";
import { finishText as T } from "./room_finishes_strings.js";

let wired = false;
function wire() {
  const plan = document.getElementById("plan");
  if (wired || !plan) return;
  wired = true;
  wireZoneEditing(plan, {
    frame: elevationFrame,
    active: () => isElevation(),
    // a piece, a door or a point standing in front of the zone comes first
    blocked: (x, y) => ["item", "opening", "marker"].includes(elevationHit(x, y)?.kind),
    repaint: () => render2D(),
    record: pushHistory,
    changed: () => { if (S.sel?.kind === "wall") fillWallZones(S.sel.ref); },
  });
}

function faceLabel(w, side) {
  const face = wallRoomFaces(w).find(f => f.side === side);
  if (!face) return T("faceOut");
  const name = roomName(face.room.key);
  return name ? T("faceRoom", { n: name }) : T("faceRoomPlain");
}

function showElevation(w, side) {
  S.viewAxis = facingView(w, side);
  // in 3D the plan pane is hidden; split view already shows it
  const c = document.getElementById("view-2d");
  if (c && !c.offsetParent && typeof window.__setViewMode === "function") window.__setViewMode("plan");
  render2D();
}

export function fillWallZones(w) {
  const pane = document.querySelector('#wallProps .wi-pane[data-wpane="finish"]');
  if (!pane) return;
  wire();
  let host = document.getElementById("w_zones");
  if (!host) {
    host = node("div", "con-block");
    host.id = "w_zones";
    pane.firstElementChild ? pane.firstElementChild.after(host) : pane.append(host);
  }
  const head = node("div", "con-head");
  head.append(node("i", "ph ph-selection-plus"), node("span", "t", T("zones")));
  if (!takesZones(w)) { host.replaceChildren(head, node("span", "con-hint", T("notHere"))); return; }
  if (zoneEdit.wall !== w.id) selectZone(w.id, wallRoomFaces(w)[0]?.side || 1, null);
  const side = zoneEdit.side, refresh = () => { S.dirty3D = true; fillWallZones(w); render2D(); };
  const change = run => {
    if (!canEditPlan()) return;
    pushHistory(T("h_zone"));
    run();
    refresh();
  };
  const rows = [head, node("span", "con-hint", T("zonesHint")),
    choice(T("face"), [1, -1].map(s => [String(s), faceLabel(w, s)]), String(side), v => {
      selectZone(w.id, Number(v), null);
      if (isElevation()) showElevation(w, Number(v));
      fillWallZones(w);
    })];
  const add = node("div", "btn-row");
  const create = zone => change(() => { const z = addZone(w, { side, ...zone }); selectZone(w.id, side, z.id); });
  add.append(
    button("ph-align-bottom", T("addBand"), () => create({ kind: "band", y0: 0, y1: 110, tex: "mat:subway_white", scale: null })),
    button("ph-square", T("addFull"), () => create({ kind: "full", tex: "mat:venetian_plaster_white", scale: null })),
    button("ph-selection", T("addRect"), () => { if (!canEditPlan()) return; armZone(w.id, side); showElevation(w, side); fillWallZones(w); flash(T("drawHint")); }));
  rows.push(add);
  if (zoneEdit.armed) rows.push(node("span", "con-hint", T("drawHint")));

  const mine = resolvedZones(w).filter(r => r.zone.side === side), list = node("div", "wi-swatches");
  mine.forEach(r => {
    const z = r.zone, b = node("button", "wi-sw rf-zone" + (zoneEdit.zone === z.id ? " active" : "")), chip = node("span", "wi-sw-chip"), text = node("span", "wi-sw-txt");
    b.type = "button";
    b.setAttribute("aria-pressed", String(zoneEdit.zone === z.id));
    if (z.tex) chip.style.backgroundImage = `url("${previewUrlFor(z.tex)}")`; else chip.style.background = hexStr(z.color ?? 0xf3efe6);
    text.append(node("b", "", T("z_" + z.kind)), node("span", "", fmtAreaM2(zoneArea(w, r) / 10000)));
    b.append(chip, text);
    b.addEventListener("click", () => { selectZone(w.id, side, zoneEdit.zone === z.id ? null : z.id); fillWallZones(w); render2D(); });
    list.append(b);
  });
  rows.push(mine.length ? list : node("span", "con-hint", T("noZones")));

  const chosen = mine.find(r => r.zone.id === zoneEdit.zone);
  if (chosen) rows.push(...zoneFields(w, chosen, change));
  const view = node("div", "btn-row");
  view.append(button("ph-frame-corners", T("openElevation"), () => { showElevation(w, side); }, "w-full"));
  rows.push(view);
  host.replaceChildren(...rows);
}

function zoneFields(w, r, change) {
  const z = r.zone, box = zoneRect(w, z), rows = [], face = zoneRect(w, { side: z.side, kind: "full" });
  // the stored object may be replaced by an undo in between: look it up again
  const set = patch => change(() => {
    const live = wallZones(w).find(x => x.id === z.id);
    if (!live) return;
    const id = claimZone(w, live);
    Object.assign(live, patch);
    selectZone(w.id, live.side, id);
  });
  if (z.kind !== "full") {
    rows.push(length(T("from"), box.y0, y0 => set({ y0: Math.min(y0, box.y1 - 1), y1: box.y1 })));
    rows.push(length(T("to"), box.y1, y1 => set({ y0: box.y0, y1: Math.max(y1, box.y0 + 1) })));
  }
  if (z.kind === "rect") {
    // measured from the left as you face the wall, whichever way it was drawn
    const left = z.side > 0 ? box.s0 - face.s0 : face.s1 - box.s1, width = box.s1 - box.s0;
    const at = (l, n) => {
      n = Math.max(1, Math.min(face.s1 - face.s0, n)); l = Math.max(0, Math.min(face.s1 - face.s0 - n, l));
      return z.side > 0 ? { s0: face.s0 + l, s1: face.s0 + l + n } : { s0: face.s1 - l - n, s1: face.s1 - l };
    };
    rows.push(length(T("start"), left, v => set(at(v, width))), length(T("zoneWidth"), width, v => set(at(left, v))));
  }
  rows.push(...finishRows({ tex: z.tex || null, color: z.color ?? null, scale: z.tex ? zoneScale(z) : null }, 0xf3efe6, set));
  rows.push(node("span", "con-hint", T("area", { v: fmtAreaM2(zoneArea(w, r) / 10000) })));
  const bar = node("div", "btn-row");
  bar.append(button("ph-trash", T("remove"), () => { change(() => removeZone(w, z.id)); }, "w-full btn-danger"));
  rows.push(bar);
  return rows;
}

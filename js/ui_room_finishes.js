/* The room inspector's skirting, cornice and ceiling sections. They edit
   S.roomMeta[key].skirting / .cornice / .ceiling (js/room_finishes.js,
   js/room_ceiling.js); each change is one undo step. */
import { canEditPlan, S, WALL_H, touchItem3D } from "./state.js";
import { detectRooms, itemsInRoom, roomByKey } from "./geometry.js";
import { fmtLen, hebrewUnits } from "./display_units.js";
import { pushHistory } from "./history.js";
import { render2D } from "./plan2d.js";
import { flash } from "./ui.js";
import { itemVSpan } from "./furniture_api.js";
import { corniceOf, skirtingOf, trimQuantities } from "./room_finishes.js";
import { CORNICE_PROFILES, SKIRTING_PROFILES } from "./room_trim_profiles.js";
import { CEILING_TYPES, COVE_LAMP, LED_COLORS, ceilingDropAt, ceilingGeometry, ceilingOf } from "./room_ceiling.js";
import { button, choice, color, finishRows, length, node, slider, toggle } from "./finish_fields.js";
import { finishText as T } from "./room_finishes_strings.js";

const open = new Set(); // sections the user has unfolded, for the session

/* Lamps, fans and detectors that touched the ceiling follow it when it drops. */
export function followCeiling(room, before, after) {
  const H = room.ceilH || WALL_H;
  itemsInRoom(room).forEach(it => {
    if (it.locked) return;
    // a flat fitting takes its whole size of ceiling, a hanging one its canopy
    const span = itemVSpan(it), reach = span.hi - span.lo < 20 ? Math.max(Number(it.w) || 0, Number(it.d) || 0) / 2 : 5;
    const was = ceilingDropAt(room, before, it.x, it.z, reach), now = ceilingDropAt(room, after, it.x, it.z, reach);
    if (was === now) return;
    if (Math.abs(span.hi - (H - was)) > 3) return;
    // a tall cabinet or a column reaches the ceiling but stands on the floor
    if (span.lo < 50 || span.lo + was - now < 0) return;
    it.elev = span.lo + was - now;
    touchItem3D(it, "build");
  });
}

function edit(key, part, value) {
  if (!canEditPlan()) return;
  pushHistory(T("h_edit"));
  const meta = (S.roomMeta[key] ||= {}), room = roomByKey(key), before = ceilingOf(meta);
  if (value == null) delete meta[part]; else meta[part] = value;
  if (part === "ceiling" && room) followCeiling(room, before, ceilingOf(meta));
}
function done(r) {
  S.dirty3D = true;
  fillRoomFinishes(r);
  render2D();
}

function applyToAll(part, key) {
  if (!canEditPlan()) return;
  const value = S.roomMeta[key]?.[part], rooms = detectRooms().filter(r => r.key !== key && !S.roomMeta[r.key]?.locked);
  pushHistory(T("h_edit"));
  rooms.forEach(r => {
    const meta = (S.roomMeta[r.key] ||= {}), before = ceilingOf(meta);
    if (value === undefined) delete meta[part]; else meta[part] = JSON.parse(JSON.stringify(value));
    if (part === "ceiling") followCeiling(r, before, ceilingOf(meta));
  });
  S.dirty3D = true;
  render2D();
  flash(T("appliedAll", { n: rooms.length + 1 }));
}

function section(id, title, state) {
  const d = node("details", "sub-panel rf-section"), s = node("summary");
  s.append(node("span", "sub-panel-title", title), node("span", "rf-state", state));
  d.append(s);
  d.dataset.part = id;
  d.open = open.has(id);
  d.addEventListener("toggle", () => { if (d.open) open.add(id); else open.delete(id); });
  return d;
}

function trimSection(r, kind) {
  const meta = S.roomMeta[r.key], raw = meta?.[kind], skirting = kind === "skirting";
  const spec = (skirting ? skirtingOf : corniceOf)(meta), profiles = skirting ? SKIRTING_PROFILES : CORNICE_PROFILES, tag = skirting ? "sk_" : "co_";
  const mode = !spec ? (skirting ? "auto" : "none") : spec.on ? spec.profile : "none";
  const d = section(kind, T(kind), mode === "auto" || mode === "none" ? T(mode) : T(tag + mode));
  const set = patch => { edit(r.key, kind, patch && { ...raw, ...patch }); done(r); };
  const options = [...(skirting ? [["auto", T("auto")]] : []), ["none", T("none")], ...Object.keys(profiles).map(p => [p, T(tag + p)])];
  d.append(choice(T("profile"), options, mode, v => {
    if (v === "auto" || (v === "none" && !skirting)) set(null);
    else if (v === "none") set({ on: false });
    // a new profile comes at its own usual height
    else set({ on: true, profile: v, height: profiles[v].height });
  }));
  if (spec?.on) {
    d.append(length(T("height"), spec.height, v => set({ height: v })));
    d.append(...finishRows(spec, skirting ? darker(meta?.wall ?? S.wallColor) : 0xf3efe6, set));
    const total = trimQuantities().find(q => q.roomKey === r.key && q.kind === kind);
    if (total) d.append(node("span", "con-hint", T("length", { v: hebrewUnits(fmtLen(total.length, { domain: "rooms" })) })));
  }
  d.append(allRooms(kind, r.key));
  return d;
}
// the shade the automatic board takes from its wall
const darker = hex => [16, 8, 0].reduce((v, s) => v | Math.round(((hex >> s) & 255) * 0.9) << s, 0);

function allRooms(part, key) {
  const bar = node("div", "btn-row");
  bar.append(button("ph-copy", T("allRooms"), () => applyToAll(part, key), "w-full"));
  return bar;
}

function ceilingSection(r) {
  const raw = S.roomMeta[r.key]?.ceiling, spec = ceilingOf(S.roomMeta[r.key]);
  const d = section("ceiling", T("ceiling"), T("ce_" + (spec?.type || "none")));
  const set = patch => { edit(r.key, "ceiling", patch && { ...raw, ...patch }); done(r); };
  d.append(choice(T("type"), ["none", ...CEILING_TYPES].map(v => [v, T("ce_" + v)]), spec?.type || "none", v => {
    edit(r.key, "ceiling", v === "none" ? null : { type: v });
    done(r);
  }));
  if (!spec) { d.append(allRooms("ceiling", r.key)); return d; }
  if (spec.place) {
    d.append(choice(T("place"), ["perimeter", "centre"].map(v => [v, T(v)]), spec.place, place => set({ place })));
    d.append(length(T("drop"), spec.drop, drop => set({ drop })));
    d.append(length(T("margin_" + spec.place), spec.margin, margin => set({ margin })));
  }
  if (spec.dir) {
    d.append(choice(T("dir"), ["along", "across"].map(v => [v, T(v)]), spec.dir, dir => set({ dir })));
    for (const key of ["width", "gap", "depth"]) d.append(length(T(key === "gap" && spec.type === "beams" ? "spacing" : key), spec[key], v => set({ [key]: v })));
    if (spec.margin != null) d.append(length(T("margin_centre"), spec.margin, margin => set({ margin })));
  }
  d.append(...finishRows(spec, 0xf3efe6, set));
  if (spec.led) {
    const led = patch => set({ led: { ...raw?.led, ...patch } });
    d.append(toggle(T("led"), spec.led.on, on => led({ on })));
    const known = Object.keys(LED_COLORS).find(k => LED_COLORS[k] === spec.led.color);
    d.append(choice(T("ledTone"), [...Object.keys(LED_COLORS).map(k => [k, T("k" + k)]), ["custom", T("kCustom")]], known || "custom",
      v => led({ color: v === "custom" ? 0x9ecbff : LED_COLORS[v] })));
    if (!known) d.append(color(T("colour"), spec.led.color, v => led({ color: v })));
    d.append(slider(T("ledLevel"), spec.led.level, 2, level => led({ level })));
    const { cove } = ceilingGeometry(r, spec, () => []);
    if (cove) d.append(node("span", "con-hint", T("ledInfo", { v: hebrewUnits(fmtLen(cove.length, { domain: "rooms" })), lm: Math.round(cove.length / COVE_LAMP.ratedLength * COVE_LAMP.lumens * spec.led.level) })));
  }
  d.append(node("span", "con-hint", T("seeWalk")), allRooms("ceiling", r.key));
  return d;
}

/* Unfold one section, once `show` has put its room in the inspector. */
export function showRoomFinish(part, show) {
  open.add(part);
  show();
  document.querySelector(`#roomFinishes [data-part="${part}"]`)?.scrollIntoView({ block: "nearest" });
}

export function fillRoomFinishes(r) {
  let host = document.getElementById("roomFinishes");
  if (!host) {
    const after = document.getElementById("r_wall")?.closest("label");
    if (!after) return;
    host = node("div");
    host.id = "roomFinishes";
    after.after(host);
  }
  host.replaceChildren(trimSection(r, "skirting"), trimSection(r, "cornice"), ceilingSection(r));
}

/* "Real sun for a place and date": the block under the hour slider, and the
   same block in Photo mode's panel. The sun itself is js/sun_position.js; the
   choice is stored on S.workspace.sun. */
import { onAfterRestore, pushHistory } from "../history.js";
import { getLang, onLangChange } from "../i18n.js";
import { markDirty } from "../persist.js";
import { compassText, photoText } from "../photo_strings.js";
import { canEditPlan, S } from "../state.js";
import { SUN_CITIES, guessZone, placedSun, sunAt, sunChoice, sunTimes, validDate } from "../sun_position.js";
import { fmtHour, syncEnvUI } from "../ui.js";
import { applyEnv } from "../view3d.js";

const hosts = [];

function today() {
  const d = new Date(), two = n => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
}

function edit(change, tag) {
  if (!canEditPlan()) return syncSunControls();
  pushHistory(undefined, tag);
  S.workspace.sun = { ...S.workspace.sun, ...change };
  applyEnv();
  markDirty();
  syncSunControls();
  window.dispatchEvent(new Event("planner-light-changed"));
}

/* The one way to set the time of day from outside the hour slider. */
export function setHour(hour, transient = false) {
  if (!transient && S.presentationCapture) S.presentationCapture.light = null;
  S.hour = Math.max(0, Math.min(24, hour));
  syncEnvUI();
  applyEnv();
  if (!transient) markDirty();
  syncSunControls();
  window.dispatchEvent(new Event("planner-light-changed"));
}

function row(label, input) {
  const line = document.createElement("label"), name = document.createElement("span");
  name.textContent = label;
  line.append(name, input);
  return line;
}

function coordinate(value, limit, label, commit) {
  const input = document.createElement("input");
  Object.assign(input, { type: "number", min: -limit, max: limit, step: 0.0001, value: value ?? "" });
  input.addEventListener("change", () => {
    const v = input.valueAsNumber;
    if (Number.isFinite(v)) commit(Math.max(-limit, Math.min(limit, v)));
    else syncSunControls();
  });
  return row(photoText(label), input);
}

let zones = null;
function zoneSelect(choice) {
  const select = document.createElement("select");
  zones ??= typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  for (const zone of new Set([choice.zone, ...zones])) if (zone) select.add(new Option(zone.replaceAll("_", " "), zone));
  select.value = choice.zone || "";
  select.addEventListener("change", () => edit({ zone: select.value }));
  return row(photoText("sunZone"), select);
}

/* Moving the place keeps a clock only when it was the moved place's own. */
function place(lat, lon, zone) {
  const date = sunChoice(S).date || today();
  edit({ lat, lon, date, zone: zone || guessZone(lon, date) }, "sun-place");
}

function readout() {
  const sun = placedSun(S);
  if (!sun) return photoText("sunNoPlace");
  const now = sunAt(sun, S.hour), times = sunTimes(sun);
  const where = now.elevation > 0
    ? photoText("sunHigh", { el: Math.round(now.elevation), dir: compassText(now.azimuth) }) : photoText("sunLow");
  const clock = h => h == null ? "–" : fmtHour(Math.round(h * 60) / 60);
  return where + ". " + (times.rise == null && times.set == null
    ? photoText(now.elevation > -0.833 ? "sunUp" : "sunDown")
    : photoText("sunTimes", { rise: clock(times.rise), set: clock(times.set) })) + ".";
}

function fill(host) {
  const choice = sunChoice(S), he = getLang() === "he";
  const toggle = document.createElement("label"), box = document.createElement("input"), words = document.createElement("span");
  toggle.className = "sun-toggle";
  Object.assign(box, { type: "checkbox", checked: choice.on });
  words.textContent = photoText("sunReal");
  toggle.append(box, words);
  box.addEventListener("change", () => edit({ on: box.checked, date: choice.date || today(),
    ...(choice.lon != null && !choice.fromSite ? { zone: choice.zone } : {}) }));
  host.replaceChildren(toggle);
  if (!choice.on) return;

  const city = document.createElement("select");
  city.add(new Option(photoText("sunCityPick"), ""));
  SUN_CITIES.forEach((c, i) => city.add(new Option(he ? c.he : c.en, i)));
  const at = SUN_CITIES.findIndex(c => c.lat === choice.lat && c.lon === choice.lon);
  city.value = at < 0 ? "" : at;
  city.addEventListener("change", () => {
    const c = SUN_CITIES[city.value];
    if (c) place(c.lat, c.lon, c.zone);
  });
  const date = document.createElement("input");
  Object.assign(date, { type: "date", value: choice.date || "" });
  date.addEventListener("change", () => validDate(date.value) ? edit({ date: date.value }) : syncSunControls());
  const grid = document.createElement("div");
  grid.className = "sun-grid";
  grid.append(row(photoText("sunCity"), city), row(photoText("sunDate"), date),
    coordinate(choice.lat, 90, "sunLat", v => place(v, choice.lon ?? 0)),
    coordinate(choice.lon, 180, "sunLon", v => place(choice.lat ?? 0, v)));
  if (choice.zone) grid.append(zoneSelect(choice));
  host.append(grid);
  const site = S.site?.lat != null && S.site?.lon != null;
  if (choice.fromSite) {
    const note = document.createElement("p");
    note.dir = "auto";
    note.textContent = photoText("sunSite") + (S.site.label ? ": " + S.site.label : "");
    host.append(note);
  } else if (site) {
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = photoText("sunUseSite");
    back.addEventListener("click", () => edit({ lat: null, lon: null, zone: null }));
    host.append(back);
  }
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.className = "sun-readout";
  status.dir = "auto";
  status.textContent = readout();
  host.append(status);
}

export function syncSunControls() {
  for (const host of hosts) fill(host);
}

/* Only the line that follows the hour, so a slider drag stays light. */
export function syncSunReadout() {
  if (S.workspace?.sun?.on !== true) return;
  for (const host of hosts) {
    const line = host.querySelector(".sun-readout");
    if (line) line.textContent = readout();
  }
}

export function mountSunControls(host) {
  host.classList.add("sun-controls");
  hosts.push(host);
  fill(host);
}
export function unmountSunControls(host) {
  const at = hosts.indexOf(host);
  if (at >= 0) hosts.splice(at, 1);
}

export function initSunControls() {
  const after = document.getElementById("northval");
  if (!after) return;
  const host = document.createElement("div");
  after.after(host);
  mountSunControls(host);
  document.getElementById("hour")?.addEventListener("input", syncSunReadout);
  onLangChange(syncSunControls);
  let drawn = JSON.stringify(S.workspace?.sun);
  const relight = () => {
    const now = JSON.stringify(S.workspace?.sun);
    if (now !== drawn) applyEnv();
    drawn = now;
    syncSunControls();
  };
  window.addEventListener("planner-light-changed", () => { drawn = JSON.stringify(S.workspace?.sun); });
  onAfterRestore(relight);
  window.addEventListener("site:moved", () => { if (placedSun(S)) applyEnv(); syncSunControls(); });
  // a loaded project brings its own place
  window.addEventListener("site:reload", syncSunControls);
  window.addEventListener("planner-units", syncSunControls);
}

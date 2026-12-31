import { FURN, elevOffset } from "../furniture.js";
import { beginHistory, cancelPending, commitPending, pushHistory } from "../history.js";
import { t } from "../i18n.js";
import { LAMP_KELVIN } from "../color_temperature.js";
import {
  BULB_LUMENS, BULB_PRESETS, BULB_TYPES, TRACK_BEAM, bulbCount, bulbPreset, bulbSettings, fixtureUsesSharedColor,
  itemPartAngle, itemPartAxes, ratedBulbLumens, trackBeamAngle,
} from "../item_adjustments.js";
import { photoText } from "../photo_strings.js";
import { render2D } from "../plan2d.js";
import { fixtureLamp } from "../primitives.js";
import { canEditPlan, S, hexStr, touchItem3D } from "../state.js";
import { refLocked } from "../user_layers.js";

const selectedBulb = new WeakMap();

function formRow(label, input) {
  const row = document.createElement("label");
  const name = document.createElement("span");
  name.textContent = label;
  row.append(name, input);
  return row;
}

function selectFrom(values, value, label) {
  const input = document.createElement("select");
  for (const option of values) input.add(new Option(label(option), option));
  input.value = value;
  return input;
}

function angleControl({ label, min, max, step = 1, title = t(label) + " (°)" }, value, update, disabled = false) {
  const range = document.createElement("input"), number = document.createElement("input");
  range.type = "range";
  number.type = "number";
  for (const input of [range, number]) {
    Object.assign(input, { min, max, step: input === range ? step : 1, value: Math.round(value), disabled });
    input.setAttribute("aria-label", title);
  }
  const row = formRow(title, range);
  row.className = "item-angle-control";
  row.append(number);
  range.addEventListener("focus", beginHistory);
  range.addEventListener("blur", cancelPending);
  range.addEventListener("input", () => {
    if (update(range.valueAsNumber, commitPending)) number.value = range.value;
  });
  number.addEventListener("change", () => {
    const entered = number.valueAsNumber;
    if (Number.isFinite(entered)) {
      const next = Math.min(max, Math.max(min, Math.round(entered)));
      update(next, pushHistory);
      range.value = next;
    }
    number.value = range.value;
  });
  return row;
}

function editItem(it, previous, next, history, write, geometry = false) {
  if (!canEditPlan() || S.sel?.kind !== "item" || S.sel.ref !== it || previous === next) return false;
  history();
  write();
  touchItem3D(it, "build");
  if (geometry) render2D();
  return true;
}

function partControl(it, axis) {
  return angleControl(axis, itemPartAngle(it, axis), (next, history) =>
    !refLocked(it) && editItem(it, itemPartAngle(it, axis), next, history, () => {
      // An explicit elevation measures the bottom of the old pose. Keep the
      // stationary part at its installed height as the moving bounds change.
      const mounted = Number.isFinite(it.elev) && it.on == null;
      const offset = mounted ? elevOffset(it) : 0;
      const config = it.configuration;
      it.configuration = { ...config, partAngles: { ...config?.partAngles, [axis.key]: next } };
      if (mounted) it.elev += offset - elevOffset(it);
    }, true), refLocked(it));
}

// `index` is one bulb, or "all" for every bulb of the fixture.
const bulbIndexes = (it, index) => index === "all" ? Array.from({ length: bulbCount(it.type) }, (_, i) => i) : [index];
function editBulb(it, index, change, history = pushHistory) {
  const indexes = bulbIndexes(it, index);
  const same = indexes.every(i => Object.entries(change).every(([key, value]) => bulbSettings(it, i)[key] === value));
  return editItem(it, same, true, history, () => {
    const config = it.configuration, bulbs = { ...config?.bulbs };
    for (const i of indexes) bulbs[i] = { ...bulbSettings(it, i), ...change };
    it.configuration = { ...config, bulbs };
  });
}

function fillFixtureColor(it, lamp) {
  document.getElementById("l_col").value = hexStr(it.lightColor ?? lamp.color);
  document.getElementById("l_col_l").hidden = !fixtureUsesSharedColor(it);
}

function fillBulbs(host, it, lamp) {
  const count = bulbCount(it.type), track = it.type === "trackLight";
  let index = selectedBulb.get(it) ?? 0;
  const settings = document.createElement("div");
  settings.className = "item-adjustments";
  function fillSettings(focus) {
    settings.replaceChildren();
    const one = index === "all" ? 0 : index;
    if (track && index !== "all") {
      settings.append(...itemPartAxes(it, index).map(axis => partControl(it, axis)));
      settings.append(angleControl({ ...TRACK_BEAM, label: "l_cone" }, trackBeamAngle(it, index), (next, history) =>
        next !== trackBeamAngle(it, index) && editBulb(it, index, { beam: next }, history)));
    }
    const bulb = bulbSettings(it, one);
    function changed(change, name) {
      if (!editBulb(it, index, change)) return;
      fillSettings(name);
      fillFixtureColor(it, lamp);
    }
    const preset = selectFrom(["", ...BULB_PRESETS.map(p => p.id)], bulbPreset(bulb)?.id ?? "", id => {
      const p = BULB_PRESETS.find(entry => entry.id === id);
      return p ? photoText("bulb_" + id) + " · " + p.lumens + " lm · " + p.kelvin + " K" : photoText("bulbPick");
    });
    preset.dataset.bulb = "preset";
    preset.dir = "auto";
    preset.addEventListener("change", () => {
      const p = BULB_PRESETS.find(entry => entry.id === preset.value);
      if (p) changed({ type: "white", kelvin: p.kelvin, lumens: p.lumens }, "preset");
    });
    settings.append(formRow(photoText("bulbPreset"), preset));
    const lumens = document.createElement("input");
    const rated = ratedBulbLumens(it, lamp);
    Object.assign(lumens, { type: "number", ...BULB_LUMENS, step: 1, value: bulb.lumens ?? "",
      placeholder: rated ? Math.round(rated) : "", title: photoText("lumensTip") });
    lumens.addEventListener("change", () => {
      // an emptied field goes back to the catalogue's rating
      const entered = lumens.valueAsNumber;
      changed({ lumens: Number.isFinite(entered) ? Math.round(Math.min(BULB_LUMENS.max, Math.max(BULB_LUMENS.min, entered))) : undefined });
      lumens.value = bulbSettings(it, one).lumens ?? "";
    });
    settings.append(formRow(photoText("lumens"), lumens));
    const type = selectFrom(BULB_TYPES, bulb.type, option => option === "white" ? photoText("bulbWhite") : t("bulb_" + option));
    type.dataset.bulb = "type";
    settings.append(formRow(t("bulb_type"), type));
    type.addEventListener("change", () => changed({ type: type.value }, "type"));
    if (bulb.type === "white")
      settings.append(angleControl({ ...LAMP_KELVIN, step: 50, title: photoText("kelvinLamp") }, bulb.kelvin, (next, history) => {
        const edited = editBulb(it, index, { kelvin: next }, history);
        preset.value = bulbPreset(bulbSettings(it, one))?.id ?? "";
        return edited;
      }));
    if (bulb.type === "fixed" || bulb.type === "smartIndividual") {
      const color = document.createElement("input");
      color.type = "color";
      color.value = hexStr(bulb.color ?? (bulb.type === "smartIndividual" ? it.lightColor ?? lamp.color : lamp.color));
      color.addEventListener("change", () => {
        if (editBulb(it, index, { color: parseInt(color.value.slice(1), 16) })) fillFixtureColor(it, lamp);
      });
      settings.append(formRow(t("bulb_color"), color));
    }
    if (focus) settings.querySelector(`[data-bulb="${focus}"]`)?.focus();
  }
  host.replaceChildren();
  if (count > 1) {
    const pick = selectFrom(["all", ...Array.from({ length: count }, (_, i) => i)], index,
      i => i === "all" ? photoText("bulbAll", { n: count }) : t(track ? "bulb_head_n" : "bulb_n", { n: i + 1 }));
    pick.addEventListener("change", () => {
      index = pick.value === "all" ? "all" : Number(pick.value);
      selectedBulb.set(it, index);
      fillSettings();
    });
    host.append(formRow(t(track ? "bulb_head" : "bulb_source"), pick));
  }
  host.append(settings);
  fillSettings();
}

export function fillItemAdjustments(it) {
  const parts = document.getElementById("itemPartControls");
  const axes = it.type === "trackLight" ? [] : itemPartAxes(it);
  parts.hidden = !axes.length;
  parts.replaceChildren(...axes.map(axis => partControl(it, axis)));
  const lamp = fixtureLamp(FURN[it.type]);
  if (!lamp) return;
  document.getElementById("lightProps").classList.add("on");
  document.getElementById("l_on").checked = it.lightOn !== false;
  const intensity = it.lightI ?? 1;
  document.getElementById("l_int").value = intensity;
  document.getElementById("l_intval").textContent = Math.round(intensity * 100) + "%";
  fillFixtureColor(it, lamp);
  fillBulbs(document.getElementById("bulbControls"), it, lamp);

  document.getElementById("lightSpotProps").hidden = it.type === "trackLight";
  document.getElementById("l_type").value = it.spot ? "spot" : "omni";
  document.getElementById("l_cone").value = Math.round((it.cone ?? 45) * 2);
  document.getElementById("l_pitch").value = it.pitch ?? 0;
  document.getElementById("l_cone_l").hidden = !it.spot;
  document.getElementById("l_pitch_l").hidden = !it.spot;
}

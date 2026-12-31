/* Project display units. Geometry stays in centimetres; every planner readout
   and length field goes through here so a US sheet in feet does not require
   mental conversion on the HUD, the inspector, the project guide, or the plan. */
import { t, sentenceLength, getLang, setDisplayUnitVars, setStaticUnitVars, applyStatic, onLangChange } from "./i18n.js";
import { parseLength, formatLength, formatArea, parseArea, toDisplayLength, fromDisplayLength, PLANNING_UNITS } from "./planning_units.js";
import { getDomainUnit, getDomainDigits, inferDomainFromElementId, loadUnitSettings } from "./unit_settings.js";

/* The Units pane's "show unit suffix" and "feet-inches" switches. A caller's
   explicit option still wins (an editable field never carries a suffix). */
function withDisplayOptions(opts) {
  var settings = loadUnitSettings();
  var out = Object.assign({}, opts);
  if (out.suffix == null && settings.showSuffix === false) out.suffix = false;
  if (out.feetInches == null && settings.feetInches === false) out.feetInches = false;
  return out;
}

export function displayUnit(domain) {
  /* The Units settings are the one source. The planning guide's stored
     displayUnit used to win here, and its Auto choice stored "m", so every
     readout without a domain spoke metres while the plan spoke cm or mm. */
  return getDomainUnit(domain || "plan");
}

export function unitLabel(domain) {
  return t("guide_unit_" + displayUnit(domain));
}

export function areaUnitLabel(domain) {
  var u = getDomainUnit(domain || "area");
  return u === "ft" || u === "in" || u === "sqft" ? t("guide_unit_sqft") : t("sqm");
}

export function fmtLen(cm, options) {
  var opts = typeof options === "string" ? { domain: options } : (options || {});
  var dom = opts.domain || opts.part || null;
  var unit = opts.unit || (dom ? displayUnit(dom) : displayUnit());
  var digits = opts.digits != null ? opts.digits : (dom ? getDomainDigits(dom) : undefined);
  return formatLength(cm, unit, Object.assign(withDisplayOptions(opts), { digits: digits }));
}

/* A length inside a sentence: one decimal at most, and Hebrew unit names. */
export function fmtLenText(cm) {
  return hebrewUnits(fmtLen(displayUnit() === "mm" ? cm : Math.round(cm * 10) / 10));
}

// Keep the selected precision unless rounding would change a movement by
// more than half a percent. Feet-and-inches readouts round the inches.
export function fmtMovement(cm) {
  const unit = displayUnit();
  const mixed = unit === "ft" && loadUnitSettings().feetInches !== false;
  const value = toDisplayLength(cm, mixed ? "in" : unit);
  let digits = getDomainDigits("plan");
  while (digits < 20 && Math.abs(Number(value.toFixed(digits)) - value) > Math.abs(value) * 0.005)
    digits++;
  return hebrewUnits(fmtLen(cm, {unit, digits}));
}

/* A Hebrew sheet says ס״מ, not cm. */
export function fmtLimit(cm, domain = "rooms", lang = getLang()) {
  const digits = Math.max(getDomainDigits(domain), displayUnit(domain) === "m" ? 2 : 1);
  return hebrewUnits(fmtLen(cm, { domain, digits, suffix: true }), lang);
}

export function hebrewUnits(text, lang = getLang()) {
  return sentenceLength(text, lang);
}

/* The same for text painted on the plan, whose canvas is left to right: the
   unit stands left of its number, and "300 × 400" keeps its order. */
export function canvasUnits(text) {
  const size = getLang() === "he" && /^(.*\d) ?(mm|cm|m)$/.exec(text);
  return size ? "\u2067\u2066" + size[1] + "\u2069" + hebrewUnits(" " + size[2]) + "\u2069" : text;
}

/* "400 × 300 cm", in one unit and one reading order in every language. */
export function fmtSizeText(w, d, domain = "rooms") {
  return canvasUnits(fmtLen(w, { domain, suffix: false }) + " × " + fmtLen(d, { domain }));
}

export function fmtAreaM2(m2, options) {
  if (m2 == null || !Number.isFinite(Number(m2))) return "";
  var opts = typeof options === "string" ? { domain: options } : (options || {});
  var dom = opts.domain || "area";
  var unit = opts.unit || displayUnit(dom);
  var digits = opts.digits != null ? opts.digits : getDomainDigits(dom);
  var text = formatArea(Number(m2) * 10000, unit, Object.assign(withDisplayOptions(opts), { digits: digits }));
  return getLang() === "he" ? text.replace("m²", t("sqm")) : text; // a Hebrew sheet says מ"ר
}

export function roomAreaLabel(room, clearArea) {
  var text = clearArea.area == null
    ? t("room_area_reference_short", { area: fmtAreaM2(room.area / 10000) })
    : t("room_area_usable_short", { area: fmtAreaM2(clearArea.area) });
  return getLang() === "he" ? "\u2067" + text + "\u2069" : text; // read from the right also on the plan, beside "390 × 490"
}

export function parseAreaM2(text, domainOrFallback) {
  var dom = domainOrFallback || "area";
  var fallback = (dom && PLANNING_UNITS[dom]) ? dom : displayUnit(dom);
  var n = parseArea(text, fallback);
  return Number.isFinite(n) ? n : NaN;
}

export function parseLen(text, domainOrFallback) {
  var dom = domainOrFallback;
  var fallback = (dom && PLANNING_UNITS[dom]) ? dom : displayUnit(dom);
  var n = parseLength(text, fallback);
  return Number.isFinite(n) ? n : NaN;
}

export function asLengthInput(input, cm, domain) {
  if (!input) return input;
  input.type = "text";
  input.inputMode = "decimal";
  input.autocomplete = "off";
  input.spellcheck = false;
  var dom = domain || inferDomainFromElementId(input.id) || null;
  if (cm === "" || cm == null) input.value = "";
  else writeLen(input, cm, { domain: dom });
  return input;
}

export function formatXYList(points, domain) {
  var dom = domain || "plan";
  return (points || []).map(function (p) {
    return fmtLen(p.x, { suffix: false, domain: dom }) + "," + fmtLen(p.z, { suffix: false, domain: dom });
  }).join("\n");
}

export function parseXYList(text, domain) {
  var dom = domain || "plan";
  return String(text || "").trim().split(/\n+/).map(function (line) {
    var comma = line.indexOf(",");
    if (comma < 0) return null;
    var x = parseLen(line.slice(0, comma), dom);
    var z = parseLen(line.slice(comma + 1), dom);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return { x: x, z: z };
  }).filter(Boolean);
}

export function toDisp(cm, domain) {
  return toDisplayLength(cm, displayUnit(domain));
}

export function fromDisp(value, domain) {
  return fromDisplayLength(value, displayUnit(domain));
}

export function writeLen(el, cm, options) {
  if (!el) return;
  var opts = typeof options === "string" ? { domain: options } : (options || {});
  var dom = opts.domain || opts.part || inferDomainFromElementId(el.id) || null;
  var unit = opts.unit || (dom ? displayUnit(dom) : displayUnit());
  // Editable values retain precision independently of rounded drawing labels.
  var digits = opts.digits != null ? opts.digits : 6;
  el.value = formatLength(cm, unit, {
    suffix: false,
    digits: digits,
    feetInches: withDisplayOptions(opts).feetInches,
  });
}

/* A static label's {u} is the global unit. A field that reads in another
   domain kept it anyway: Interior width (rooms, m under Pro Standard) printed
   "(cm)" over "3.7". A label naming an input takes that input's domain. */
setStaticUnitVars(function (el) {
  var label = el.parentElement;
  if (!label || label.tagName !== "LABEL") return null;
  var input = label.querySelector("input[id]");
  var dom = input && inferDomainFromElementId(input.id);
  return dom ? { u: unitLabel(dom) } : null;
});

export function syncDisplayUnitLabels() {
  setDisplayUnitVars({ u: unitLabel(), au: areaUnitLabel() });
  applyStatic();
  if (typeof document === "undefined") return;
  var step = fmtLen(10, { domain: "rooms" });
  [["r_w_down", "-"], ["r_w_up", "+"], ["r_d_down", "-"], ["r_d_up", "+"]].forEach(function (pair) {
    var el = document.getElementById(pair[0]);
    if (el) el.title = pair[1] + step;
  });
  var oUnit = document.getElementById("o_unit");
  if (oUnit) {
    oUnit.textContent = unitLabel("openings");
    oUnit.title = t("settings_units_tab");
    oUnit.style.cursor = "pointer";
    oUnit.onclick = function () {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("unit-open-settings"));
      }
    };
  }
  [["w_len_unit", "rooms"], ["w_th_unit", "details"], ["w_h_unit", "rooms"],
   ["o_w_unit", "openings"], ["o_h_unit", "openings"], ["i_w_unit", "furniture"],
   ["r_w_unit", "rooms"], ["r_d_unit", "rooms"], ["mep_unit", "mep"]].forEach(function (pair) {
    var uEl = document.getElementById(pair[0]);
    if (uEl) uEl.textContent = unitLabel(pair[1]);
  });
  [["w_len", "rooms"], ["w_th", "details"], ["w_h", "rooms"],
   ["o_w", "openings"], ["o_h", "openings"], ["o_sill", "openings"],
   ["i_w", "furniture"], ["i_d", "furniture"], ["i_h", "furniture"],
   ["r_w", "rooms"], ["r_d", "rooms"], ["sv_w", "rooms"], ["sv_d", "rooms"]].forEach(function (pair) {
    var fEl = document.getElementById(pair[0]);
    if (fEl) fEl.placeholder = unitLabel(pair[1]);
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("planner-units", syncDisplayUnitLabels);
  onLangChange(syncDisplayUnitLabels);
}

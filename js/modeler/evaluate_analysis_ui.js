// Draft, wall thickness and print overhang: the options, the colour map with
// its legend, and the list of places to look at. The numbers come from the CAD
// worker (js/core/worker_analysis.js).
import { ANALYSIS_COLORS, OVERHANG_RAMP, THICKNESS_RAMP, thicknessRange, triangleColors } from "../core/analysis_colors.js";
import { DRAFT_CLASS } from "../core/mesh_analysis.js";
import { E } from "../modeler.js";
import { btn, el } from "./editor_dom.js";
import { lookAtPoint, showColorMap, showMarks } from "./evaluate_overlay.js";
import { evaluationDeflection, evaluationDocument, isExploded, lengthInput, lengthText, lengthValue, noteLine, numberField, openEvaluateTool, powerText, resolvedBodies, resultRow, runEvaluate, scopeField, scopedBodies, selectField, selectedFaceFrame } from "./evaluate_session.js";
import { evalText } from "./evaluate_strings.js";
import { modelLengthUnit } from "./sketch_workflow.js";

const LISTED = 8;
const DIRECTIONS = [["0,1,0", "+Y"], ["0,-1,0", "−Y"], ["0,0,1", "+Z"], ["0,0,-1", "−Z"], ["1,0,0", "+X"], ["-1,0,0", "−X"]];
const remembered = {};      // the last options of each analysis, for this session

function directionField(host, label, value) {
  const select = selectField(host, label, [...DIRECTIONS, ["face", evalText("fromFace")]], value);
  let face = null;
  const read = () => { face = selectedFaceFrame()?.normal || null; };
  if (value === "face") read();
  select.addEventListener("change", () => { if (select.value === "face") read(); });
  return { select, value() { if (select.value !== "face") return select.value.split(",").map(Number); read(); if (!face) throw new RangeError(evalText("needFlat")); return face; } };
}

const required = (input, min, max) => { const n = input.valueAsNumber; if (!Number.isFinite(n) || n < min || n > max) { input.focus(); throw new RangeError(evalText("badNumber")); } return n; };

/* Per analysis: its fields, the settings they give, and how a result reads. */
const FORMS = {
  draft(host, saved) {
    const direction = directionField(host, evalText("direction"), saved.direction || "0,1,0"), angle = numberField(host, evalText("minDraft"), saved.minDraft ?? 3, { min: 0, max: 89 });
    return () => ({ save: { direction: direction.select.value, minDraft: angle.value }, settings: { direction: direction.value(), minDraft: required(angle, 0, 89) } });
  },
  thickness(host, saved) {
    const unit = modelLengthUnit(), min = numberField(host, evalText("minWall", { unit }), lengthInput(saved.min ?? 0.12), { min: 0 }), max = numberField(host, evalText("maxWall", { unit }), saved.max ? lengthInput(saved.max) : "", { min: 0, placeholder: evalText("optional") });
    const method = selectField(host, evalText("method"), [["ray", evalText("ray")], ["ball", evalText("ball")]], saved.method || "ray");
    return () => {
      required(min, 0, Infinity); const settings = { min: lengthValue(min), method: method.value };
      if (max.value !== "") { required(max, min.valueAsNumber, Infinity); settings.max = lengthValue(max); }
      return { save: { ...settings, max: settings.max || null }, settings };
    };
  },
  overhang(host, saved) {
    const up = directionField(host, evalText("up"), saved.up || "0,1,0"), limit = numberField(host, evalText("limitAngle"), saved.limit ?? 45, { min: 0, max: 89 });
    return () => ({ save: { up: up.select.value, limit: limit.value }, settings: { up: up.value(), limit: required(limit, 0, 89) } });
  },
};

const percent = (part, whole) => whole > 0 ? " · " + Number((part / whole * 100).toPrecision(3)) + "%" : "";
const areaRow = (host, key, area, total, color) => area > 0 && resultRow(host, evalText(key), powerText(area, 2, 4) + percent(area, total), ANALYSIS_COLORS[color]);

function rampLegend(host, colors, from, to) {
  const legend = el("div", "md-evaluate-ramp"), bar = el("i"), low = el("span"), high = el("span");
  bar.style.background = "linear-gradient(to right," + colors.join(",") + ")"; low.textContent = from; high.textContent = to;
  legend.dir = "ltr"; legend.append(low, bar, high); host.appendChild(legend);
}

/* The places behind a number: a click brings one to the middle of the view. */
function placeList(host, title, places, label) {
  if (!places.length) return;
  const heading = el("b"); heading.textContent = title + " · " + places.length; host.appendChild(heading);
  const list = el("div", "md-evaluate-places");
  places.slice(0, LISTED).forEach((place) => {
    const button = btn("", () => { lookAtPoint(xyz(place.point)); showMarks({ dots: [{ point: xyz(place.point), color: ANALYSIS_COLORS.mark }] }); });
    button.textContent = label(place); button.dir = "auto"; list.appendChild(button);
  });
  host.appendChild(list);
  if (places.length > LISTED) noteLine(host, evalText("more", { n: places.length - LISTED }));
}
const xyz = (p) => ({ x: p[0], y: p[1], z: p[2] });

const REPORTS = {
  draft(host, result, settings, placeName) {
    const total = result.areas.reduce((sum, area) => sum + area, 0);
    [["draftOk", DRAFT_CLASS.positive, "good"], ["draftNegative", DRAFT_CLASS.negative, "other"], ["draftNeeds", DRAFT_CLASS.needs, "needs"], ["draftUndercut", DRAFT_CLASS.undercut, "bad"]].forEach(([key, id, color]) => areaRow(host, key, result.areas[id], total, color));
    if (!result.undercuts.length && !result.needsDraft.length) noteLine(host, evalText("draftClean"));
    const angles = (face) => placeName(face) + " · " + Number(face.min.toFixed(2)) + "°" + (face.max - face.min > 0.01 ? "…" + Number(face.max.toFixed(2)) + "°" : "");
    placeList(host, evalText("undercutFaces"), result.undercuts, angles); placeList(host, evalText("needsFaces"), result.needsDraft, angles);
  },
  thickness(host, result, settings, placeName) {
    if (result.min == null) { noteLine(host, evalText("unknownArea")); return; }
    const range = thicknessRange(result, settings);
    rampLegend(host, THICKNESS_RAMP, lengthText(range.low, 3), lengthText(range.high, 3));
    areaRow(host, "thinArea", result.thinArea, result.area, "bad");
    if (result.thickArea > 0) resultRow(host, evalText("thickArea"), powerText(result.thickArea, 2, 4) + percent(result.thickArea, result.area), THICKNESS_RAMP.at(-1));
    areaRow(host, "unknownArea", result.unknownArea, result.area, "unknown");
    resultRow(host, evalText("thinnest"), lengthText(result.min)); resultRow(host, evalText("average"), lengthText(result.mean, 4)); resultRow(host, evalText("thickest"), lengthText(result.max));
    if (!result.spots.length) noteLine(host, evalText("thinClean"));
    placeList(host, evalText("thinSpots"), result.spots, (spot) => lengthText(spot.value, 4) + " · " + placeName(spot));
  },
  overhang(host, result, settings) {
    if (result.area > 0) {
      rampLegend(host, OVERHANG_RAMP, settings.limit + "°", "90°");
      resultRow(host, evalText("overArea"), powerText(result.area, 2, 4)); resultRow(host, evalText("overVolume"), powerText(result.volume, 3, 4)); resultRow(host, evalText("worst"), Number(result.worst.toFixed(1)) + "°");
    } else noteLine(host, evalText("fine"));
    areaRow(host, "contact", result.contact, 0, "contact"); resultRow(host, evalText("height"), lengthText(result.height, 4));
  },
};

export function openAnalysis(kind) {
  const owner = kind === "draft" ? "draftcheck" : kind, saved = remembered[kind] ||= {};
  const tool = openEvaluateTool(owner); if (!tool) return;
  const { body } = tool, { bodies } = evaluationDocument();
  if (!bodies.length) { noteLine(body, evalText("noBodies")); return; }
  const scope = scopeField(body, bodies), read = FORMS[kind](body, saved);
  body.append(tool.status, tool.result);
  if (isExploded()) noteLine(body, evalText("exploded"));

  const request = async (analysis, settings) => {
    // Read again: the model may have been edited since the card opened.
    const now = evaluationDocument(), chosen = scopedBodies(now.bodies, scope);
    if (!chosen.length) throw new Error(evalText("noBodies"));
    tool.names = chosen.map((entry) => entry.label);
    return { kind: "analyze", analysis, settings, sources: now.sources, bodies: await resolvedBodies(chosen), deflection: evaluationDeflection() };
  };
  const readForm = () => {
    try { const form = read(); remembered[kind] = form.save; return form.settings; }
    catch (error) { if (!(error instanceof RangeError)) throw error; tool.status.textContent = error.message; return null; }
  };
  const show = (settings, result, host = tool.result) => {
    showColorMap(result.positions, triangleColors(kind, result, settings));
    const placeName = ({ face }) => { const at = result.names[face]; return (tool.names[at.body] || evalText("body", { n: at.body + 1 })) + (at.face ? " · " + evalText("face", { n: at.face }) : ""); };
    REPORTS[kind](host, result, settings, placeName);
  };
  const run = (settings) => runEvaluate(tool, () => request(kind, settings), (result) => show(settings, result));
  tool.actions.appendChild(btn('<i class="ph ph-play"></i> ' + evalText("run"), () => { const settings = readForm(); if (settings) run(settings); }));
  if (kind === "overhang") tool.actions.appendChild(btn('<i class="ph ph-compass"></i> ' + evalText("best"), () => { const settings = readForm(); if (settings) findOrientation(tool, request, settings, show); }));
}

/* The best few ways up, each one a button that shows its own overhang map. */
function findOrientation(tool, request, settings, show) {
  return runEvaluate(tool, () => request("orient", { limit: settings.limit, current: settings.up }), ({ best, current }) => {
    const map = el("div"), title = el("b"), list = el("div", "md-evaluate-places"); title.textContent = evalText("bestTitle"); tool.result.append(title, list, map);
    const choices = [[evalText("current"), current], ...best.map((option, i) => [evalText("option", { n: i + 1 }), option])];
    const choose = async (button, up) => {
      list.querySelectorAll("button").forEach((item) => { item.classList.toggle("on", item === button); item.setAttribute("aria-pressed", item === button); });
      const chosen = { ...settings, up };
      await runEvaluate(tool, () => request("overhang", chosen), (result) => { map.replaceChildren(); show(chosen, result, map); showUp(result); }, { keep: true });
    };
    choices.forEach(([name, option]) => {
      const button = btn("", () => choose(button, option.up));
      button.textContent = name + " · " + upText(option.up) + " · " + evalText("overArea") + " " + powerText(option.area, 2, 3); button.dir = "auto"; list.appendChild(button);
    });
    if (best.length) return choose(list.children[1], best[0].up);
  });
}
const upText = (up) => { const axis = up.findIndex((v) => Math.abs(v) > 0.9999); return axis >= 0 ? (up[axis] < 0 ? "−" : "+") + "XYZ"[axis] : "(" + up.map((v) => Number(v.toFixed(2))).join(", ") + ")"; };

/* An arrow through the middle of the map, pointing up from the print plate. */
function showUp({ positions, up, height }) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k], positions[i]); hi[k] = Math.max(hi[k], positions[i]); }
  const middle = lo.map((v, k) => (v + hi[k]) / 2), side = Math.abs(up[1]) < 0.9 ? [up[2], 0, -up[0]] : [1, 0, 0], n = Math.hypot(...side), reach = height * 0.75;
  const at = (along, across) => xyz(middle.map((v, k) => v + up[k] * along + side[k] / n * across)), tip = at(reach, 0), head = height * 0.08;
  if (E.pv) showMarks({ lines: [{ points: [at(-height / 2, 0), tip], color: ANALYSIS_COLORS.line }, { points: [at(reach - head, -head / 2), tip, at(reach - head, head / 2)], color: ANALYSIS_COLORS.line }] });
}

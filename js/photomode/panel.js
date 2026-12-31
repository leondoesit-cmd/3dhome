// Photo mode's screen: the picture on one side, a panel of settings on the
// other. What everybody sets comes first; the rest waits under "More settings".
// This file only builds the elements; js/photomode.js gives them their meaning.
import { uiDir } from "../text_dir.js";
import { getLang, t } from "../i18n.js";
import { photoText } from "../photo_strings.js";
import { F_STOPS, LENS_MM } from "../view3d/view_lens.js";

export var RES = {
  360: { h: 360, label: "p_qdraft" },
  720: { h: 720, label: "p_qnormal" },
  1080: { h: 1080, label: "p_qhigh" },
  1440: { h: 1440, label: "p_qultra" },
};

function el(tag, attrs, txt) {
  var e = document.createElement(tag);
  for (var k in attrs) e.setAttribute(k, attrs[k]);
  if (txt) e.textContent = txt;
  return e;
}

/* label, control and, for a slider, its value on one line */
function field(host, label, control, id, out, tip) {
  var line = el("label", { class: "photo-field" });
  control.id = id;
  line.appendChild(el("span", {}, label));
  line.appendChild(control);
  if (out) line.appendChild(out);
  if (tip) line.title = tip;
  host.appendChild(line);
  return control;
}
function slider(host, label, id, range, format, tip) {
  var input = el("input", { type: "range", min: range[0], max: range[1], step: range[2], value: range[3] });
  var out = el("output", { id: id + "Val" });
  input.showValue = function () { out.textContent = format(input.value); };
  input.addEventListener("input", input.showValue);
  input.showValue();
  return field(host, label, input, id, out, tip);
}
function choice(host, label, id, options, value, tip) {
  var select = el("select", {});
  options.forEach(function (o) { select.appendChild(el("option", { value: o[0] }, o[1])); });
  if (value != null) select.value = value;
  return field(host, label, select, id, null, tip);
}
function tick(host, id, label, on, tip) {
  var line = el("label", { class: "photo-tick" }), box = el("input", { type: "checkbox", id: id });
  box.checked = on;
  line.appendChild(box);
  line.appendChild(el("span", {}, label));
  if (tip) line.title = tip;
  host.appendChild(line);
  return box;
}
/* A group of settings. `scene` marks those that move the camera or the sun:
   they are locked while a photo is being traced. */
function group(host, title, scene) {
  var set = el("fieldset", { class: "photo-group" });
  if (scene) set.dataset.scene = "1";
  set.appendChild(el("legend", {}, title));
  host.appendChild(set);
  return set;
}
function fold(host, id, title) {
  var box = el("details", { id: id });
  box.appendChild(el("summary", {}, title));
  host.appendChild(box);
  return box;
}
var percent = function (v) { return v + "%"; };

export function buildPanel() {
  var ui = { overlay: el("div", { id: "photoOverlay", role: "dialog", tabindex: "-1", dir: uiDir(getLang()), "aria-label": photoText("title") }) };
  var stage = el("div", { id: "photoCanvasWrap" });
  ui.frame = el("div", { id: "photoFrame" });
  ui.preview = el("img", { id: "photoPreview", alt: "" });
  ui.canvas = el("canvas", { id: "photoCanvas" });
  ui.mark = el("div", { id: "photoFocusMark", hidden: "" });
  ui.hint = el("p", { id: "photoHint" }, photoText("previewNote"));
  ui.frame.append(ui.preview, ui.canvas, ui.mark);
  stage.append(ui.frame, ui.hint);

  var panel = el("div", { id: "photoPanel" }), head = el("div", { class: "photo-head" });
  var body = el("div", { class: "photo-body" }), foot = el("div", { class: "photo-foot" });
  ui.close = el("button", { type: "button", class: "photo-close", title: t("p_close"), "aria-label": t("p_close") });
  ui.close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  head.append(el("h2", {}, photoText("title")), ui.close);

  var picture = group(body, photoText("secPicture"));
  ui.size = choice(picture, photoText("size"), "photoQ", Object.keys(RES).map(function (k) { return [k, t(RES[k].label)]; }), "1080");
  ui.shape = choice(picture, photoText("shape"), "photoAspect", [
    ["view", t("p_aspectView")], ["1.7777777778", t("p_aspectWide")], ["1.3333333333", t("p_aspectClassic")], ["1", t("p_aspectSquare")],
  ]);
  ui.samples = slider(picture, photoText("samples"), "photoSpp", [20, 600, 20, 120], String, photoText("samplesTip"));
  var light = group(body, photoText("secLight"), true);
  ui.hour = slider(light, photoText("hour"), "photoHour", [0, 24, 0.25, 12], function (v) {
    var h = Math.floor(v), m = Math.round((v - h) * 60);
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  });
  var develop = group(body, photoText("secColour"));
  ui.brightness = slider(develop, photoText("brightness"), "photoEx", [20, 250, 5, 100], percent);
  ui.look = choice(develop, photoText("look"), "photoLook", [["view", t("p_lookView")], ["natural", t("p_lookNatural")]]);

  ui.views = fold(body, "photoViews", photoText("views"));
  ui.viewList = el("div", {});
  ui.batchNote = el("p", { class: "photo-note" }, photoText("batchNote"));
  ui.batch = el("button", { type: "button", id: "photoBatch" });
  ui.views.append(ui.viewList, ui.batchNote, ui.batch);

  var more = fold(body, "photoMore", photoText("more"));
  var lens = group(more, photoText("secLens"), true);
  ui.focal = slider(lens, photoText("focal"), "photoLens", [LENS_MM.min, LENS_MM.max, 1, 29], String);
  ui.aperture = choice(lens, photoText("aperture"), "photoAperture", [["0", photoText("apertureOff")]].concat(
    F_STOPS.map(function (n) { return [String(n), "f/" + n]; })), "0");
  ui.focusRow = el("div", {});
  ui.focus = field(ui.focusRow, photoText("focus"), el("input", { type: "text" }), "photoFocus");
  ui.focusReset = el("button", { type: "button" }, photoText("focusReset"));
  ui.focusRow.append(el("p", { class: "photo-note" }, photoText("focusHint")), ui.focusReset);
  lens.appendChild(ui.focusRow);
  ui.straight = tick(lens, "photoStraight", t("p_straight"), true);
  var colour = group(more, photoText("balance"));
  ui.balance = choice(colour, photoText("balance"), "photoBalance", [["scene", photoText("balanceScene")],
    ["auto", photoText("balanceAuto")], ["kelvin", photoText("balanceKelvin")]]);
  ui.kelvin = slider(colour, photoText("kelvin"), "photoKelvin", [2200, 10000, 100, 4000], String, photoText("balanceTip"));
  ui.denoise = slider(colour, photoText("denoise"), "photoDN", [0, 100, 10, 100], percent);
  ui.auto = tick(colour, "photoAuto", t("p_auto"), true);
  ui.glow = tick(colour, "photoGlow", t("p_glow"), true);
  ui.sun = el("div", {});
  var sky = group(more, photoText("secLight"), true);
  sky.appendChild(ui.sun);
  var file = group(more, photoText("secFile"));
  ui.format = choice(file, photoText("format"), "photoFormat", [["8", photoText("png8")], ["16", photoText("png16")]]);
  ui.transparent = tick(file, "photoTransparent", photoText("transparent"), false, photoText("transparentTip"));

  ui.bar = el("progress", { id: "photoBarProgress", max: "1", value: "0" });
  ui.status = el("span", { id: "photoProg", role: "status" });
  ui.render = el("button", { type: "button", id: "photoRender" }, t("p_render"));
  ui.stop = el("button", { type: "button", id: "photoStop", style: "display:none" }, t("p_stop"));
  ui.save = el("button", { type: "button", id: "photoSave", title: photoText("saveTip") }, photoText("save"));
  var buttons = el("div", { class: "photo-buttons" });
  buttons.append(ui.render, ui.stop, ui.save);
  foot.append(ui.bar, ui.status, buttons);
  panel.append(head, body, foot);
  ui.overlay.append(stage, panel);
  ui.panel = panel;
  return ui;
}

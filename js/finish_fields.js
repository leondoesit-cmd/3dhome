/* Small inspector fields shared by the room finish and wall zone panels. Each
   builds one row and reports a committed value; the caller owns history. */
import { parseLen, unitLabel, writeLen } from "./display_units.js";
import { finishText as T } from "./room_finishes_strings.js";
import { materialFromRef, previewUrlFor } from "./material_library.js";
import { hexStr } from "./state.js";

export function node(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function row(label, field) {
  const l = node("label");
  l.append(node("span", "", label), field);
  return l;
}
export function choice(label, options, value, commit) {
  const s = node("select");
  options.forEach(([v, text]) => { const o = node("option", "", text); o.value = v; s.append(o); });
  s.value = value;
  s.addEventListener("change", () => commit(s.value));
  return row(label, s);
}
/* A length in the user's own unit; a value that does not parse is put back. */
export function length(label, cm, commit, domain = "rooms") {
  const i = node("input");
  i.type = "text"; i.inputMode = "decimal"; i.autocomplete = "off";
  const show = () => writeLen(i, Math.round(cm * 100) / 100, { domain });
  show();
  i.addEventListener("change", () => {
    const v = parseLen(i.value, domain);
    if (Number.isFinite(v) && v >= 0 && Math.abs(v - cm) > 1e-6) commit(v); else show();
  });
  return row(`${label} (${unitLabel(domain)})`, i);
}
export function toggle(label, on, commit) {
  const l = node("label", "check-row"), i = node("input");
  i.type = "checkbox"; i.checked = on;
  i.addEventListener("change", () => commit(i.checked));
  l.append(i, node("span", "", label));
  return l;
}
export function slider(label, value, max, commit) {
  const i = node("input");
  i.type = "range"; i.min = 0; i.max = max; i.step = 0.05; i.value = value;
  i.addEventListener("change", () => commit(Number(i.value)));
  return row(label, i);
}
export function color(label, value, commit) {
  const i = node("input");
  i.type = "color"; i.value = hexStr(value);
  i.addEventListener("change", () => commit(parseInt(i.value.slice(1), 16)));
  return row(label, i);
}
export function button(icon, label, run, cls = "") {
  const b = node("button", cls);
  b.type = "button";
  const text = node("span", "", label);
  text.dir = "auto"; // the dots of a Hebrew label end it on the left
  b.append(node("i", "ph " + icon), text);
  b.addEventListener("click", run);
  return b;
}
/* Material and colour of a finish: {tex, color, scale}. A material hides the
   colour; its repeat is its real size until somebody types another. */
export function finishRows(look, fallback, commit) {
  const rows = [], m = materialFromRef(look.tex);
  const pick = button("ph-paint-brush-broad", T("pickFinish"), () => import("./ui_textures.js").then(g =>
    g.openTextureGallery("wall", (tex, scale) => commit({ tex, color: null, scale: materialFromRef(tex)?.sizeCm || Number(scale) || 200 }))), "w-full");
  if (look.tex) {
    const chip = node("span", "rf-chip");
    chip.style.backgroundImage = `url("${previewUrlFor(look.tex)}")`;
    pick.prepend(chip);
  }
  const bar = node("div", "btn-row");
  bar.append(pick);
  rows.push(bar);
  if (look.tex) {
    rows.push(length(T("repeat"), look.scale || m?.sizeCm || 200, scale => commit({ ...look, scale: Math.max(2, scale) })));
    const drop = node("div", "btn-row");
    drop.append(button("ph-eraser", T("clearFinish"), () => commit({ tex: null, color: look.color ?? fallback, scale: null }), "w-full"));
    rows.push(drop);
  } else rows.push(color(T("colour"), look.color ?? fallback, v => commit({ tex: null, color: v, scale: null })));
  return rows;
}

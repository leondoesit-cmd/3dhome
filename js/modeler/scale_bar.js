/* Scale bar for the CAD 3D view (I11, after SolidCraft's scale_bar): a round
   length (1, 2 or 5 x 10^n in the document unit) drawn about 100 px long,
   exact at the orbit target, the view centre. In a perspective view things
   nearer or further than the centre are larger or smaller than it says, which
   the tooltip states. Updated from the view's afterRender, like the cube. */
import { getLang } from "../i18n.js";
import { lengthToDocument, documentLengthUnit } from "../core/document_length_units.js";

// {value, unit, px, cm} for a bar near `targetPx` long, or null.
export function niceScaleBar(cmPerPixel, unit, targetPx = 100) {
  if (!(cmPerPixel > 0) || !Number.isFinite(cmPerPixel)) return null;
  const docUnit = documentLengthUnit(unit);
  const perPixel = lengthToDocument(cmPerPixel, docUnit);        // document units per pixel
  const raw = perPixel * targetPx, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(n => n * power).reduce((best, candidate) => (Math.abs(candidate - raw) < Math.abs(best - raw) ? candidate : best));
  const value = Number(step.toPrecision(6));
  return { value, unit: docUnit, px: value / perPixel, cm: value * cmPerPixel / perPixel };
}

export function syncScaleBar(view, { visible = true, unit = "cm" } = {}) {
  const canvas = view && (view.rr?.domElement || view.canvas);
  const host = canvas && canvas.parentElement;
  if (!host) return null;
  let bar = host.querySelector(":scope > .md-scale-bar");
  const bar3d = visible && typeof view.worldPerPixel === "function" ? niceScaleBar(view.worldPerPixel(), unit) : null;
  if (!bar3d || bar3d.px < 20 || bar3d.px > 400) { if (bar) bar.hidden = true; return bar; }
  if (!bar) {
    bar = host.ownerDocument.createElement("div");
    bar.className = "md-scale-bar";
    bar.innerHTML = '<span class="md-scale-bar-line"></span><span class="md-scale-bar-label"></span>';
    bar.title = getLang() === "he" ? "קנה מידה במרכז המבט" : "Scale at the centre of the view";
    host.appendChild(bar);
  }
  bar.hidden = false;
  const key = bar3d.px.toFixed(1) + bar3d.value + bar3d.unit;
  if (bar.dataset.key !== key) {
    bar.dataset.key = key;
    bar.querySelector(".md-scale-bar-line").style.width = bar3d.px.toFixed(1) + "px";
    bar.querySelector(".md-scale-bar-label").textContent = "⁦" + bar3d.value + " " + bar3d.unit + "⁩";
  }
  return bar;
}

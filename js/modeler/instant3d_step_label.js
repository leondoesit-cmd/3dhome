// Instant3D step-ladder readout: a small chip at the pointer that names the
// snap step chosen by moving sideways off a drag arrow (see dragStepFor in
// modeler_instant3d.js). Plain DOM; no Three.js.
import { el } from "../modeler/editor_dom.js";

export function syncInstant3dStepLabel(view, event, text) {
  var canvas = view && view.rr && view.rr.domElement, wrap = canvas && canvas.parentElement;
  if (!wrap) return;
  var label = wrap.querySelector(".md-instant3d-step");
  if (!text) { if (label) label.hidden = true; return; }
  if (!label) {
    label = el("span", "md-instant3d-step");
    label.setAttribute("role", "status");
    wrap.appendChild(label);
  }
  var rect = wrap.getBoundingClientRect();
  label.textContent = text;
  label.style.left = (event.clientX - rect.left + 18) + "px";
  label.style.top = (event.clientY - rect.top + 18) + "px";
  label.hidden = false;
}

export function hideInstant3dStepLabel(view) {
  var canvas = view && view.rr && view.rr.domElement, wrap = canvas && canvas.parentElement;
  var label = wrap && wrap.querySelector(".md-instant3d-step");
  if (label) label.hidden = true;
}

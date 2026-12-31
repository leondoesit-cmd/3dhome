import { THREE } from "../three_lazy.js";

const jogHandles = new WeakMap();
const svgNamespace = "http://www.w3.org/2000/svg";

function jogRadialAt(view, guide, event) {
  const rect = view.rr.domElement.getBoundingClientRect();
  const cursor = new THREE.Vector2(2 * (event.clientX - rect.left) / rect.width - 1,
    1 - 2 * (event.clientY - rect.top) / rect.height);
  const caster = new THREE.Raycaster();
  caster.setFromCamera(cursor, view.cam);
  const axis = new THREE.Vector3().copy(guide.axis).normalize(), pivot = new THREE.Vector3().copy(guide.pivot);
  if (Math.abs(caster.ray.direction.dot(axis)) < .04) return null;
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, pivot);
  const point = caster.ray.intersectPlane(plane, new THREE.Vector3());
  if (!point || point.distanceToSquared(pivot) < 1e-12) return null;
  return point.sub(pivot).normalize();
}

function jogProjection(view, guide, amount) {
  const camera = view.cam, rect = view.rr.domElement.getBoundingClientRect();
  const pivot = new THREE.Vector3().copy(guide.pivot), axis = new THREE.Vector3().copy(guide.axis).normalize();
  if (!rect.width || !rect.height) return null;
  const project = world => {
    const p = world.clone().project(camera);
    return { x: (p.x + 1) * rect.width / 2, y: (1 - p.y) * rect.height / 2, z: p.z };
  };
  if (guide.kind === "linear") pivot.addScaledVector(axis, amount);
  const center = project(pivot);
  if (center.z < -1 || center.z > 1) return null;
  const scale = view.worldPerPixel();
  const pts = [];
  if (guide.kind === "linear") {
    pts.push(center, project(pivot.clone().addScaledVector(axis, scale * 55)));
  } else {
    const radial = new THREE.Vector3(Math.abs(axis.x) < .8 ? 1 : 0, Math.abs(axis.x) < .8 ? 0 : 1, 0);
    radial.addScaledVector(axis, -axis.dot(radial)).normalize().multiplyScalar(scale * 42);
    for (let i = 0; i <= 24; i++) {
      const angle = (amount - 90 + 90 * i / 24) * Math.PI / 180;
      pts.push(project(radial.clone().applyAxisAngle(axis, angle).add(pivot)));
    }
  }
  const end = pts.at(-1), from = pts.at(-2);
  const dx = end.x - from.x, dy = end.y - from.y, pixels = Math.hypot(dx, dy);
  if (pixels < .1) return null;
  const ux = dx / pixels, uy = dy / pixels;
  const path = pts.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join(" ");
  const wing = sign => (end.x - ux * 10 + uy * sign * 5) + " " + (end.y - uy * 10 - ux * sign * 5);
  return { path: path + "M" + wing(-1) + "L" + end.x + " " + end.y + "L" + wing(1),
    ux, uy, unitsPerPixel: (guide.kind === "linear" ? scale * 55 : 90 / 24) / pixels };
}

export function syncMateJogHandle(view) {
  const state = jogHandles.get(view);
  if (!state) return;
  if (!state.slider.isConnected || state.slider.closest("[hidden]")) {
    state.release();
    return;
  }
  const geometry = jogProjection(view, state.guide(), Number(state.slider.value));
  state.svg.style.display = geometry ? "" : "none";
  if (!geometry) return;
  state.shape.setAttribute("d", geometry.path);
  state.hit.setAttribute("d", geometry.path);
  state.geometry = geometry;
}

export function attachMateJogHandle(view, slider, guide) {
  const canvas = view?.rr?.domElement;
  if (!canvas || !view.cam) return;
  jogHandles.get(view)?.release();
  const svg = document.createElementNS(svgNamespace, "svg");
  const shape = document.createElementNS(svgNamespace, "path");
  const hit = document.createElementNS(svgNamespace, "path");
  svg.classList.add("md-mate-jog-handle");
  // The associated native range provides identical keyboard and screen-reader input.
  svg.setAttribute("aria-hidden", "true");
  hit.setAttribute("data-mate-jog-handle", "");
  svg.append(shape, hit);
  canvas.parentElement.appendChild(svg);
  const observer = new MutationObserver(() => { if (!slider.isConnected) state.release(); });
  observer.observe(slider.closest("#mdQuickSettings"), { childList: true });
  const state = { slider, guide, shape, hit, svg, release() {
    observer.disconnect();
    svg.remove();
    jogHandles.delete(view);
  } };
  jogHandles.set(view, state);
  let drag;
  hit.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag || !state.geometry) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, value: Number(slider.value), ...state.geometry };
    if (guide().kind === "rotary") drag.radial = jogRadialAt(view, guide(), event);
    hit.setPointerCapture(drag.id);
    event.preventDefault();
    event.stopPropagation();
  });
  hit.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.radial) {
      const next = jogRadialAt(view, guide(), event);
      if (!next) return;
      const sine = new THREE.Vector3().crossVectors(drag.radial, next).dot(guide().axis);
      const degrees = Math.atan2(sine, drag.radial.dot(next)) * 180 / Math.PI;
      slider.value = String(Number(slider.value) + degrees);
      drag.radial = next;
    } else {
      const delta = (event.clientX - drag.x) * drag.ux + (event.clientY - drag.y) * drag.uy;
      slider.value = String(drag.value + delta * drag.unitsPerPixel);
    }
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  hit.addEventListener("pointercancel", event => {
    if (!drag || event.pointerId !== drag.id) return;
    slider.value = String(drag.value);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    drag = null;
  });
  hit.addEventListener("lostpointercapture", () => { drag = null; });
  syncMateJogHandle(view);
}

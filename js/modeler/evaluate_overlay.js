// The temporary 3D layer of the Evaluate commands: a colour map that stands in
// for the model, plus lines and markers. It lives beside the model's group, so
// a rebuild never disposes it and clearing it leaves nothing behind.
import { E } from "../modeler.js";
import { applySectionClipping } from "./view_modes.js";
import { defBounds } from "./library_store.js";
import { hexRgb } from "../core/analysis_colors.js";
import { triangleFrame } from "../core/mesh_analysis.js";
import { clearGroup } from "../primitives.js";
import { THREE } from "../three_lazy.js";

function layer(name) {
  if (!E.pv) return null;
  let root = E.pv.evaluateLayer;
  if (!root) {
    root = E.pv.evaluateLayer = new THREE.Group(); root.name = "Evaluate";
    // Same clipping as the model: a section view cuts the colour map too.
    const map = new THREE.ClippingGroup(), marks = new THREE.Group();
    map.name = "map"; marks.name = "marks"; root.add(map, marks); E.pv.sc.add(root);
  }
  return root.children.find((child) => child.name === name);
}

export function syncEvaluateClipping() {
  if (E.pv?.evaluateLayer) applySectionClipping(E.pv.evaluateLayer.children[0]);
}

/* A little baked light, so faces of one colour still read as a shape. The hue
   stays the legend's; only its brightness drops. */
function faceShade(p, at) {
  const [x, y, z] = triangleFrame(p, at).normal;
  return 0.6 + 0.4 * Math.max(0, Math.min(1, 0.5 + 0.5 * (0.35 * x + 0.8 * y + 0.48 * z)));
}

/* Non-indexed triangles with one sRGB colour each. The model hides while the
   map shows; its group is only invisible, so clicks still find its faces. */
export function showColorMap(positions, colors) {
  const map = layer("map"); if (!map) return;
  clearGroup(map);
  const count = positions.length / 3, vertexColors = new Float32Array(positions.length), color = new THREE.Color();
  for (let t = 0; t < count; t += 3) { color.setRGB(colors[t], colors[t + 1], colors[t + 2], THREE.SRGBColorSpace).multiplyScalar(faceShade(positions, t * 3)); for (let i = t; i < t + 3; i++) color.toArray(vertexColors, i * 3); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(vertexColors, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  map.add(mesh); syncEvaluateClipping();
  hideModel(true); E.pv.render();
}

/* Tone mapping would shift every colour away from its legend swatch. */
function hideModel(hide) {
  const view = E.pv;
  if (hide === !!view.evaluateHides) return;
  if (hide) { view.evaluateHides = { toneMapping: view.rr.toneMapping }; view.rr.toneMapping = THREE.NoToneMapping; }
  else { view.rr.toneMapping = view.evaluateHides.toneMapping; view.evaluateHides = null; }
  view.grp.visible = !hide;
}

/* `lines`: [{ points:[{x,y,z}…], color, closed }]; `dots`: [{ point, color }]. */
export function showMarks({ lines = [], dots = [] } = {}) {
  const marks = layer("marks"); if (!marks) return;
  clearGroup(marks);
  const tint = (hex) => new THREE.Color().setRGB(...hexRgb(hex), THREE.SRGBColorSpace);
  for (const line of lines) {
    const vertices = line.points.map((p) => new THREE.Vector3(p.x, p.y, p.z)); if (line.closed) vertices.push(vertices[0].clone());
    const object = new THREE.Line(new THREE.BufferGeometry().setFromPoints(vertices), new THREE.LineBasicNodeMaterial({ color: tint(line.color), depthTest: false, transparent: true }));
    object.renderOrder = 95; object.frustumCulled = false; marks.add(object);
  }
  const radius = (E.pv.worldPerPixel?.() || 0.05) * 5;
  for (const dot of dots) {
    const object = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 10), new THREE.MeshBasicNodeMaterial({ color: tint(dot.color), depthTest: false, transparent: true }));
    object.position.set(dot.point.x, dot.point.y, dot.point.z); object.renderOrder = 96; marks.add(object);
  }
  E.pv.render();
}

export function clearEvaluateLayer() {
  const view = E.pv;
  if (!view?.evaluateLayer) return;
  view.evaluateLayer.children.forEach(clearGroup);
  view.sc.remove(view.evaluateLayer); view.evaluateLayer = null;
  hideModel(false); view.render();
}

/* Bring a point to the middle of the view without turning or zooming. The
   orbit camera of a part adds the solid's own mid-height (see view_modes.js). */
export function lookAtPoint(point) {
  const view = E.pv; if (!view) return;
  const frame = view.fixedFrame?.origin, b = !frame && E.docType !== "assembly" ? defBounds(E.def) : null;
  view.target.set(point.x - (frame?.x || 0), point.y - (frame ? frame.y : b ? (b.y0 + b.y1) / 2 : 0), point.z - (frame?.z || 0));
  view.render();
}

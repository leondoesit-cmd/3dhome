/* View cube for the CAD editor's 3D view (I7, after SolidCraft's view
   compass). An SVG cube in the top-right corner, turned with the camera:
   click a face to look straight at it (the editor's own setView, the same
   presets as the view menu). It is drawn from the camera's az/el, projected
   here, so the geometry is a pure function (viewCubeFaces) Node can test.
   Hidden while the camera is locked square to a sketch plane (fixedFrame),
   where az/el do not describe the view.

   Camera (js/editor_view.js place()): position = target + d·(sin az cos el,
   sin el, cos az cos el); Y is up, Front is the +Z face. */
import { getLang } from "../i18n.js";

const CUBE_FACES = [
  { id: "front", normal: [0, 0, 1], en: "Front", he: "חזית" },
  { id: "back", normal: [0, 0, -1], en: "Back", he: "גב" },
  { id: "right", normal: [1, 0, 0], en: "Right", he: "ימין" },
  { id: "left", normal: [-1, 0, 0], en: "Left", he: "שמאל" },
  { id: "top", normal: [0, 1, 0], en: "Top", he: "עליון" },
  { id: "bottom", normal: [0, -1, 0], en: "Bottom", he: "תחתון" },
];

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The four corners of a cube face (unit half-size), in order around it.
function cubeFaceCorners(normal) {
  const axis = normal.findIndex(value => value !== 0), sign = normal[axis];
  const [u, v] = [0, 1, 2].filter(index => index !== axis);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const point = [0, 0, 0];
    point[axis] = sign; point[u] = a; point[v] = b;
    return point;
  });
}

// Visible faces, back to front, as 2D polygons in a square of `size` pixels
// (SVG coordinates, y down), each with its id, label and centre.
export function viewCubeFaces(az, el, size = 80) {
  const toCamera = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const right = [Math.cos(az), 0, -Math.sin(az)];
  const up = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)];
  const scale = size / (2 * Math.sqrt(3)) * 0.92, middle = size / 2;
  const project = point => [middle + dot3(point, right) * scale, middle - dot3(point, up) * scale];
  return CUBE_FACES
    .map(face => ({ face, facing: dot3(face.normal, toCamera) }))
    .filter(entry => entry.facing > 1e-3)
    .sort((a, b) => a.facing - b.facing)
    .map(({ face, facing }) => ({
      id: face.id,
      label: getLang() === "he" ? face.he : face.en,
      facing,
      points: cubeFaceCorners(face.normal).map(project),
      centre: project(face.normal),
    }));
}

const VIEW_CUBE_SVG_NS = "http://www.w3.org/2000/svg";

// Create or update the cube over the view's canvas. `setView(id)` turns the camera.
export function syncViewCube(view, { visible = true, setView } = {}) {
  const canvas = view && (view.canvas || view.renderer?.domElement || view.rr?.domElement);
  const host = canvas && canvas.parentElement;
  if (!host) return null;
  let cube = host.querySelector(":scope > .md-view-cube");
  const show = visible && !view.fixedFrame && Number.isFinite(view.az) && Number.isFinite(view.el);
  if (!show) { if (cube) cube.hidden = true; return cube; }
  const doc = host.ownerDocument;
  if (!cube) {
    cube = doc.createElement("div");
    cube.className = "md-view-cube";
    cube.setAttribute("role", "group");
    cube.setAttribute("aria-label", getLang() === "he" ? "קוביית מבטים" : "View cube");
    const svg = doc.createElementNS(VIEW_CUBE_SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 80 80");
    svg.setAttribute("width", "80"); svg.setAttribute("height", "80");
    cube.appendChild(svg);
    for (const face of CUBE_FACES) {
      const group = doc.createElementNS(VIEW_CUBE_SVG_NS, "g");
      group.setAttribute("data-view-face", face.id);
      group.setAttribute("role", "button");
      const polygon = doc.createElementNS(VIEW_CUBE_SVG_NS, "polygon");
      polygon.setAttribute("class", "md-view-cube-face");
      const text = doc.createElementNS(VIEW_CUBE_SVG_NS, "text");
      text.setAttribute("class", "md-view-cube-label");
      group.appendChild(polygon);
      group.appendChild(text);
      group.appendChild(doc.createElementNS(VIEW_CUBE_SVG_NS, "title"));
      svg.appendChild(group);
    }
    const activate = event => {
      const group = event.target?.closest?.("[data-view-face]");
      if (!group || group.getAttribute("aria-hidden") === "true" || !setView) return;
      event.preventDefault();
      event.stopPropagation();
      setView(group.getAttribute("data-view-face"));
    };
    cube.addEventListener("click", activate);
    cube.addEventListener("keydown", event => {
      if ((event.key === "Enter" || event.key === " ") && !event.repeat) activate(event);
    });
    host.appendChild(cube);
  }
  cube.hidden = false;
  const key = view.az.toFixed(4) + "," + view.el.toFixed(4) + "," + getLang();
  if (cube.dataset.key === key) return cube;
  cube.dataset.key = key;
  const faces = new Map(viewCubeFaces(view.az, view.el, 80).map(face => [face.id, face]));
  for (const group of cube.firstChild.children) {
    const face = faces.get(group.getAttribute("data-view-face"));
    group.style.display = face ? "" : "none";
    group.setAttribute("aria-hidden", String(!face));
    group.setAttribute("tabindex", face ? "0" : "-1");
    if (!face) continue;
    group.setAttribute("aria-label", face.label);
    const [polygon, text, title] = group.children;
    polygon.setAttribute("points", face.points.map(point => point.map(value => value.toFixed(2)).join(",")).join(" "));
    text.setAttribute("x", face.centre[0].toFixed(2));
    text.setAttribute("y", face.centre[1].toFixed(2));
    text.textContent = face.facing > 0.35 ? face.label : "";
    title.textContent = face.label;
  }
  return cube;
}

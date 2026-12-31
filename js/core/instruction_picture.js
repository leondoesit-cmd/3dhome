/* The picture of one instruction step, as SVG in paper millimetres: what is
   already built in grey, the parts this step adds in colour and pulled back
   along their explode direction, a dashed line to where each goes, and one
   balloon per BOM item. Same projection, balloon layout and occurrence bodies
   as the drawing sheets. No DOM, so Node tests see what the reader sees. */
import { assemblySourceBodies } from "../cad_configured_drawing.js";
import { drawingAssemblyPose } from "../cad_exploded_view.js";
import { assemblyDrawingBOM } from "./assembly_drawing_bom.js";
import { balloonRadius, layoutBalloonCenters } from "./balloon_layout.js";
import { projectSolid, shadeSolid, viewBasis } from "./hidden_line.js";
import { instructionOffsets, offsetOf } from "./assembly_instructions.js";

export const PICTURE_MM = { width: 170, height: 95 };
const LINE_LIMIT = 60_000;        // triangles; beyond this only faces are drawn, without outlines
const n = value => Math.round(value * 100) / 100;
const shade = (tone, tint) => "rgb(" + tint.map(channel => Math.round(channel * (.35 + .65 * tone / 235))).join(",") + ")";
const BUILT = [236, 238, 241], ADDED = [120, 183, 240];

/** Bodies at their assembled places, once for all steps. */
export function instructionGeometry(assembly, parts) {
  const pose = drawingAssemblyPose(assembly, "assembled"), targets = [];
  const bom = assemblyDrawingBOM(assembly, assembly.drawingSettings?.bomScope);
  const all = assemblySourceBodies(pose, { viewportPrecision: true, balloonTargets: targets, itemByPath: bom.itemByPath });
  const bodies = new Map(parts.map(part => [part.key, []]));
  for (const body of all) bodies.get(body.occurrence)?.push(body);
  const offsets = instructionOffsets(assembly);
  return { bodies, offsets: new Map(parts.map(part => [part.key, offsetOf(offsets, part.key)])), points: new Map(targets.map(target => [target.path.join("/"), target.point])) };
}

const shift = (positions, by) => {
  if (!by.x && !by.y && !by.z) return positions;
  const out = Float32Array.from(positions);
  for (let i = 0; i < out.length; i += 3) { out[i] += by.x; out[i + 1] += by.y; out[i + 2] += by.z; }
  return out;
};

function centre(bodies) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const body of bodies) for (let i = 0; i < body.positions.length; i++) { const axis = i % 3, value = body.positions[i]; if (value < low[axis]) low[axis] = value; if (value > high[axis]) high[axis] = value; }
  return Number.isFinite(low[0]) ? { x: (low[0] + high[0]) / 2, y: (low[1] + high[1]) / 2, z: (low[2] + high[2]) / 2 } : null;
}

/* Faces are painted from far to near by their middle. A long face has parts on
   both sides of a small one standing on it, so it is cut into short pieces
   first; without that a plate paints over the screws in it. */
function paintOrder(faces, box) {
  const limit = Math.hypot(box.u1 - box.u0, box.v1 - box.v0) / 24, out = [];
  let budget = 40_000;
  const edge = (a, b) => Math.hypot(a.u - b.u, a.v - b.v, a.w - b.w), middle = (a, b) => ({ u: (a.u + b.u) / 2, v: (a.v + b.v) / 2, w: (a.w + b.w) / 2 });
  const stack = faces.slice();
  while (stack.length) {
    const face = stack.pop(), [a, b, c] = face.points, ab = edge(a, b), bc = edge(b, c), ca = edge(c, a), longest = Math.max(ab, bc, ca);
    if (longest <= limit || budget <= 0) { out.push({ ...face, depth: (a.w + b.w + c.w) / 3 }); continue; }
    budget--;
    const [p, q, r] = longest === ab ? [a, b, c] : longest === bc ? [b, c, a] : [c, a, b], m = middle(p, q);
    stack.push({ ...face, points: [p, m, r] }, { ...face, points: [m, q, r] });
  }
  return out.sort((one, two) => one.depth - two.depth);
}

/** `steps` are resolved steps; everything before `index` is already built. */
export function stepPicture(geometry, steps, index, { width = PICTURE_MM.width, height = PICTURE_MM.height, label = "" } = {}) {
  const added = steps[index].parts, built = steps.slice(0, index).flatMap(step => step.parts), bodies = [], fresh = new Set();
  for (const part of built) bodies.push(...geometry.bodies.get(part.key) || []);
  // The first step has nothing to join, so its parts stand where they belong.
  const offset = part => index ? geometry.offsets.get(part.key) : { x: 0, y: 0, z: 0 };
  for (const part of added) for (const body of geometry.bodies.get(part.key) || []) { fresh.add(bodies.length); bodies.push({ ...body, positions: shift(body.positions, offset(part)), exactBounds: undefined }); }
  const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + " " + height + '" width="' + width + 'mm" height="' + height + 'mm" role="img" aria-label="' + escapeXml(label) + '">';
  if (!bodies.length) return { svg: open + "</svg>", balloons: [] };
  const triangles = bodies.reduce((sum, body) => sum + body.positions.length / 9, 0), view = triangles > LINE_LIMIT ? shadeSolid(bodies, "iso") : projectSolid(bodies, "iso", { shaded: true, owners: true, hidden: false, circles: false });
  if (!view.bounds) return { svg: open + "</svg>", balloons: [] };
  const basis = viewBasis("iso"), flat = point => ({ u: point.x * basis.right.x + point.y * basis.right.y + point.z * basis.right.z, v: point.x * basis.up.x + point.y * basis.up.y + point.z * basis.up.z });
  const leaders = index ? added.flatMap(part => {
    const by = geometry.offsets.get(part.key), from = centre(geometry.bodies.get(part.key) || []);
    return from && (by.x || by.y || by.z) ? [[flat({ x: from.x + by.x, y: from.y + by.y, z: from.z + by.z }), flat(from)]] : [];
  }) : [];
  const box = { ...view.bounds };
  for (const point of leaders.flat()) { box.u0 = Math.min(box.u0, point.u); box.u1 = Math.max(box.u1, point.u); box.v0 = Math.min(box.v0, point.v); box.v1 = Math.max(box.v1, point.v); }
  const margin = 16, scale = Math.min((width - margin * 2) / Math.max(1e-6, box.u1 - box.u0), (height - margin * 2) / Math.max(1e-6, box.v1 - box.v0));
  const x = u => width / 2 + (u - (box.u0 + box.u1) / 2) * scale, y = v => height / 2 - (v - (box.v0 + box.v1) / 2) * scale;
  const out = [open];
  // Neighbouring facets of one colour go in one path; a thin stroke closes the seams.
  let run = "", color = "";
  const flush = () => { if (run) out.push('<path d="' + run + '" fill="' + color + '" stroke="' + color + '" stroke-width=".12" stroke-linejoin="round"/>'); run = ""; };
  for (const face of paintOrder(view.surfaces, box)) {
    const fill = shade(face.tone, fresh.has(face.owner) ? ADDED : BUILT);
    if (fill !== color) { flush(); color = fill; }
    run += "M" + face.points.map(point => n(x(point.u)) + " " + n(y(point.v))).join("L") + "Z";
  }
  flush();
  if (view.visible.length) out.push('<path d="' + view.visible.map(line => "M" + n(x(line.a.u)) + " " + n(y(line.a.v)) + "L" + n(x(line.b.u)) + " " + n(y(line.b.v))).join("") + '" fill="none" stroke="#17202b" stroke-width=".25" stroke-linecap="round"/>');
  for (const [from, to] of leaders) out.push('<path d="M' + n(x(from.u)) + " " + n(y(from.v)) + "L" + n(x(to.u)) + " " + n(y(to.v)) + '" fill="none" stroke="#1d5fa8" stroke-width=".3" stroke-dasharray="2 1.4"/>');
  const balloons = balloonsFor(added, geometry, offset, flat, x, y, { x0: x(view.bounds.u0), x1: x(view.bounds.u1), y0: y(view.bounds.v1), y1: y(view.bounds.v0) }, { x0: 1, y0: 1, x1: width - 1, y1: height - 1 });
  for (const balloon of balloons) out.push('<path d="M' + n(balloon.x) + " " + n(balloon.y) + "L" + n(balloon.target.x) + " " + n(balloon.target.y) + '" stroke="#17202b" stroke-width=".25"/><circle cx="' + n(balloon.target.x) + '" cy="' + n(balloon.target.y) + '" r=".6" fill="#17202b"/><circle cx="' + n(balloon.x) + '" cy="' + n(balloon.y) + '" r="' + balloon.radius + '" fill="white" stroke="#17202b" stroke-width=".3"/><text x="' + n(balloon.x) + '" y="' + n(balloon.y + 1.1) + '" font-size="3.2" font-family="Arial, sans-serif" text-anchor="middle" fill="#17202b">' + escapeXml(balloon.item) + "</text>");
  out.push("</svg>");
  return { svg: out.join(""), balloons };
}

/* One balloon for each BOM item the step adds, on the first part that has it. */
function balloonsFor(added, geometry, offset, flat, x, y, model, paper) {
  const seen = new Map();
  for (const part of added) {
    const point = geometry.points.get(part.key) || centre(geometry.bodies.get(part.key) || []);
    if (!point || seen.has(part.item)) continue;
    const by = offset(part), at = flat({ x: point.x + by.x, y: point.y + by.y, z: point.z + by.z });
    seen.set(part.item, { id: part.item, text: part.item, point: { x: x(at.u), y: y(at.v) } });
  }
  const placed = layoutBalloonCenters([...seen.values()], model, paper);
  return [...seen.values()].map((target, index) => {
    const spot = placed.get(target.id) || { x: Math.min(paper.x1 - 5, target.point.x + 10), y: Math.max(paper.y0 + 5, target.point.y - 10 - index % 3 * 9) };
    return { item: target.text, x: spot.x, y: spot.y, radius: balloonRadius(target.text, 3.2), target: target.point };
  });
}

export const escapeXml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

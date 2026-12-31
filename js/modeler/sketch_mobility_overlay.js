import { t } from "../modeler_strings.js";
import { ensureSketch } from "../sketch_solver.js";
import { sketchMobility } from "../sketch_solver/mobility.js";
import { E, root } from "../modeler.js";
import { drawSketch } from "./drawing_sheet_render.js";
import { editSketchFromHistory } from "./tree_assembly.js";

let shownSketch, cached;

export function sketchMobilityVisible() {
  return shownSketch === ensureSketch(E.def);
}

export function toggleSketchMobility() {
  const sketch = ensureSketch(E.def);
  if (E.solveInfo?.status === "conflicting") return;
  if (E.mode === "drawing" || E.mode === "3d" && !E.modelPlaneActive) editSketchFromHistory(sketch);
  shownSketch = shownSketch === sketch ? null : sketch;
  root.querySelectorAll("[data-sketch-mobility]").forEach((button) => {
    button.setAttribute("aria-pressed", String(!!shownSketch));
  });
  drawSketch();
}

function drawDoubleArrow(c, p, u, v) {
  const len = Math.hypot(u, v);
  if (len < 1e-8) return;
  const dx = u / len, dy = v / len;
  c.beginPath();
  c.moveTo(p.x - dx * 12, p.y - dy * 12);
  c.lineTo(p.x + dx * 12, p.y + dy * 12);
  for (const sign of [-1, 1]) {
    const x = p.x + dx * 12 * sign, y = p.y + dy * 12 * sign;
    c.moveTo(x - dx * 5 * sign + dy * 3, y - dy * 5 * sign - dx * 3);
    c.lineTo(x, y);
    c.lineTo(x - dx * 5 * sign - dy * 3, y - dy * 5 * sign + dx * 3);
  }
  c.stroke();
}

function drawPointDirection(c, toPx, point, direction) {
  const a = toPx(point.x, point.y);
  const b = toPx(point.x + direction.u, point.y + direction.v);
  drawDoubleArrow(c, a, b.x - a.x, b.y - a.y);
}

export function drawSketchMobility(c, sketch, toPx, isDark) {
  const report = E.solveInfo;
  if (shownSketch !== sketch || !report || E._solveSketchId !== sketch.id || report.status === "conflicting") return;
  if (report.stale && !cached) return;
  if (!report.stale && (cached?.report !== report || cached?.sketch !== sketch)) {
    cached = { report, sketch, mobility: sketchMobility(sketch) };
  }
  if (cached?.sketch !== sketch) return;
  const { points, entities } = cached.mobility;
  const fixed = isDark ? "#e2e8f0" : "#334155";
  const free = isDark ? "#7dd3fc" : "#0369a1";
  c.save();
  c.lineWidth = 1.5;
  c.font = "bold 11px sans-serif";
  const byId = new Map((sketch.points || []).map((point) => [point.id, point]));
  for (const point of byId.values()) {
    const directions = points.get(point.id) || [];
    c.strokeStyle = directions.length ? free : fixed;
    directions.forEach((direction) => drawPointDirection(c, toPx, point, direction));
    if (!directions.length) {
      const p = toPx(point.x, point.y);
      c.strokeRect(p.x - 3, p.y - 3, 6, 6);
    }
  }
  for (const entity of sketch.entities || []) {
    const scalars = entities.get(entity.id)?.scalars || [];
    if (!scalars.length) continue;
    const centre = byId.get(entity.c ?? entity.center);
    if (!centre) continue;
    const angle = entity.type === "ellipse" ? Number(entity.rot) || 0 : 0;
    const u = Math.cos(angle), v = Math.sin(angle);
    c.strokeStyle = free;
    if (scalars.includes("r") || scalars.includes("rx")) {
      const radius = entity.r ?? entity.rx;
      drawPointDirection(c, toPx, {x: centre.x + radius * u, y: centre.y + radius * v}, {u, v});
    }
    if (scalars.includes("ry")) {
      drawPointDirection(c, toPx, {x: centre.x - entity.ry * v, y: centre.y + entity.ry * u}, {u: -v, v: u});
    }
    if (scalars.includes("rot")) {
      const p = toPx(centre.x + entity.rx * u, centre.y + entity.rx * v);
      c.fillStyle = free;
      c.fillText("↶", p.x + 6, p.y - 6);
    }
  }
  c.textBaseline = "top";
  c.fillStyle = isDark ? "#172435" : "#ffffff";
  const legend = t("sketchMobilityLegend");
  c.fillRect(10, 10, c.measureText(legend).width + 12, 20);
  c.fillStyle = fixed;
  c.fillText(legend, 16, 14);
  c.restore();
}

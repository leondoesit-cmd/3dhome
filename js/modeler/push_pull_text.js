// Push/Pull's strings and pure helpers, apart from js/modeler/push_pull.js so
// the command catalog and its Node tests can read them without the editor.
import { getLang } from "../i18n.js";
import { ellipseData } from "../sketch_solver.js";

/* A face that Push/Pull can take: one planar face in the topology pick. */
export function pushPullFaceReady(selection) {
  var faces = (selection || []).filter(function (r) { return r && r.kind === "face"; });
  return faces.length === 1 && !!faces[0].descriptor && faces[0].descriptor.surface === "plane";
}

const PUSH_PULL_STRINGS = {
  pushpull: ["Push/Pull", "דחיפה/משיכה"],
  pushpullcut: ["Push/Pull cut", "דחיפה/משיכה - חיתוך"],
  need: ["Pick one flat face of a body, then Push/Pull it", "יש לבחור פאה מישורית אחת של גוף"],
  inSketch: ["Finish the open sketch first", "יש לסיים קודם את הסקיצה הפתוחה"],
  waiting: ["Waiting for the model to finish rebuilding…", "ממתין לסיום בניית המודל…"],
};

export function pushPullText(key) {
  const pair = PUSH_PULL_STRINGS[key];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
}

export function pushPullLabel(id) {
  return id === "pushpull" || id === "pushpullcut" ? pushPullText(id) : null;
}

/* Which feature a Push/Pull opens; pure so the command wiring is testable. */
export function pushPullFeatureType(id) {
  return id === "pushpullcut" ? "extrudeCut" : "extrude";
}


/* Smallest side of the points' bounding box, in model centimetres. */
export function outlineExtent(points) {
  var xs = [], ys = [];
  (points || []).forEach(function (p) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) { xs.push(p.x); ys.push(p.y); }
  });
  if (xs.length < 2) return 0;
  return Math.min(Math.max.apply(null, xs) - Math.min.apply(null, xs), Math.max.apply(null, ys) - Math.min.apply(null, ys));
}

export function copiedOutlineExtent(sketch, entities) {
  const points = new Map(sketch.points.map(point => [point.id, point]));
  const bounds = [];
  for (const entity of entities) {
    const ellipse = ellipseData(entity, points);
    const center = ellipse?.center || points.get(entity.c);
    if (center && (ellipse || entity.type === "circle")) {
      const { rx, ry, rot } = ellipse || { rx: entity.r, ry: entity.r, rot: 0 };
      const x = Math.hypot(rx * Math.cos(rot), ry * Math.sin(rot));
      const y = Math.hypot(rx * Math.sin(rot), ry * Math.cos(rot));
      bounds.push({ x: center.x - x, y: center.y - y }, { x: center.x + x, y: center.y + y });
      continue;
    }
    const a = points.get(entity.a), b = points.get(entity.b);
    bounds.push(a, b);
    for (const sample of entity.projectedCurve?.samples || []) bounds.push({ x: sample.u, y: sample.v });
    if (entity.type !== "arc" || !a || !b || !center) continue;
    const tau = 2 * Math.PI, angle = p => Math.atan2(p.y - center.y, p.x - center.x);
    const start = angle(a), span = (angle(b) - start + tau) % tau || tau;
    const radius = Math.hypot(a.x - center.x, a.y - center.y);
    for (const axis of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      if ((axis - start + tau) % tau <= span) {
        bounds.push({ x: center.x + radius * Math.cos(axis), y: center.y + radius * Math.sin(axis) });
      }
    }
  }
  return outlineExtent(bounds);
}

/* The depth Push/Pull starts at: half the outline's smallest side, rounded
   down to a 1-2-5 value of the document unit, so the arrow opens next to the
   face instead of at Extrude's stock depth (60 cm on a 2 cm part puts the
   arrow off screen). Returns model centimetres, or null for no outline. */
export function pushPullStartDepth(extentCm, unitCm) {
  var unit = unitCm > 0 ? unitCm : 1, target = Number(extentCm) * 0.5 / unit;
  if (!(target > 0) || !Number.isFinite(target)) return null;
  var power = Math.pow(10, Math.floor(Math.log10(target)));
  var nice = [5, 2, 1].map(function (m) { return m * power; }).find(function (v) { return v <= target + 1e-12; });
  return Number((nice * unit).toPrecision(12));
}

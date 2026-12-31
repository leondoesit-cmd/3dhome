/* What is under a pointer on the sheet: a paper primitive, a dimension, a
   note, an annotation, or else a view. Split out of js/modeler_drawing.js. */
import { drawingPrimitiveHit } from "../core/drawing_primitives.js";

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

function itemHit(item, point, reach, pointNearBox) {
  if (item.type === "line") return distanceToSegment(point.x, point.y, item.x1, item.y1, item.x2, item.y2) < reach;
  if (item.type === "text") {
    const width = item.text.length * item.size * 0.62, height = item.size * 1.2;
    const left = item.anchor === "middle" ? item.x - width / 2 : item.anchor === "end" ? item.x - width : item.x;
    const angle = (item.rotate || 0) * Math.PI / 180, dx = point.x - item.x, dy = point.y - item.y;
    const pickX = item.x + dx * Math.cos(angle) + dy * Math.sin(angle), pickY = item.y - dx * Math.sin(angle) + dy * Math.cos(angle);
    return pickX >= left - 1 && pickX <= left + width + 1 && pickY >= item.y - height && pickY <= item.y + height * 0.35;
  }
  if (item.type === "rect") return pointNearBox(point, item);
  if (item.type === "circle" || item.type === "arc") return Math.abs(Math.hypot(point.x - item.cx, point.y - item.cy) - item.r) < reach;
  return false;
}

/** @returns {kind, id} or null */
export function drawingHitTest(sheetPoint, { built, primitives, zoom, pointNearBox }) {
  const reach = 4 / zoom;
  for (const primitive of [...(primitives || [])].reverse()) {
    try { if (drawingPrimitiveHit(primitive, sheetPoint, reach)) return { kind: "primitive", id: primitive.id }; } catch { /* Invalid imported annotations are diagnosed by the renderer. */ }
  }
  for (const item of built.items) {
    if (!item.dimId && !item.noteId && !item.annotationId) continue;
    if (!itemHit(item, sheetPoint, reach, pointNearBox)) continue;
    return item.dimId ? { kind: "dim", id: item.dimId } : item.annotationId ? { kind: "annotation", id: item.annotationId } : { kind: "note", id: item.noteId };
  }
  /* Views are picked last: a dimension drawn across one must stay reachable. */
  for (let index = built.views.length - 1; index >= 0; index--) {
    const place = built.views[index];
    if (pointNearBox(sheetPoint, place.box, 3)) return { kind: "view", id: place.id };
  }
  return null;
}

/* Designed ceilings and wall finish zones on the plan. A ceiling is above the
   cut, so its edges are drawn dashed, as on a reflected ceiling plan; a finish
   zone is a thick line along the face it covers. */
import { S, hexStr } from "../state.js";
import { roomInnerOutline } from "../room_finishes.js";
import { ceilingOf, insetOutline, outlineArea } from "../room_ceiling.js";
import { facePoint, resolvedZones, wallZones } from "../wall_finish_zones.js";
import { floorImageFor } from "../plan_material_fill.js";

const outlines = new WeakMap(); // room → its dashed outlines, until something changes
function ceilingLines(room, spec) {
  const inner = roomInnerOutline(room), key = JSON.stringify([spec.type, spec.margin, spec.place, inner]), had = outlines.get(room);
  if (had?.key === key) return had.lines;
  const lines = [];
  if (spec.margin != null && inner.length > 2) {
    const edge = insetOutline(inner, spec.margin).pts;
    if (outlineArea(edge) < outlineArea(inner) - 1) lines.push(edge);
  }
  outlines.set(room, { key, lines });
  return lines;
}

export function drawRoomFinishes(pc, sx, sz, rooms, hidden) {
  pc.save();
  rooms.forEach(room => {
    const spec = ceilingOf(S.roomMeta?.[room.key]);
    if (!spec || S.roomMeta[room.key].hidden) return;
    pc.strokeStyle = "rgba(90, 84, 72, .55)";
    pc.lineWidth = 1;
    pc.setLineDash([7, 5]);
    ceilingLines(room, spec).forEach(pts => {
      pc.beginPath();
      pts.forEach((p, i) => i ? pc.lineTo(sx(p.x), sz(p.z)) : pc.moveTo(sx(p.x), sz(p.z)));
      pc.closePath();
      pc.stroke();
    });
  });
  pc.setLineDash([]);
  S.walls.forEach(w => {
    if (hidden[w.id] || !wallZones(w).length) return;
    resolvedZones(w).forEach(r => {
      pc.strokeStyle = r.zone.color != null && !floorImageFor(r.zone.tex) ? hexStr(r.zone.color) : "#a5673f";
      pc.lineWidth = 3;
      // each stretch once, however many pieces the windows left above another
      const spans = [...new Map(r.pieces.map(p => [p.s0 + "|" + p.s1, p])).values()];
      spans.forEach(p => {
        const n = w.geometry || w.curve || w.bulge ? 12 : 1;
        pc.beginPath();
        for (let i = 0; i <= n; i++) {
          const q = facePoint(w, r.zone.side, p.s0 + (p.s1 - p.s0) * i / n);
          const x = sx(q.x) + q.nx * 2, y = sz(q.z) + q.nz * 2;
          if (i) pc.lineTo(x, y); else pc.moveTo(x, y);
        }
        pc.stroke();
      });
    });
  });
  pc.restore();
}

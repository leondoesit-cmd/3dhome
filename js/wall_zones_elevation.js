/* Wall finish zones in the elevation view: the finishes drawn at true size on
   the faces that look at the viewer, and the pointer work that draws, moves
   and stretches them. js/elevation.js hands over its frame (where a height and
   a horizontal position land on screen); everything else is js/wall_finish_zones.js. */
import { canEditPlan, S, hexStr } from "./state.js";
import { detectRooms, itemsInRoom, wallById } from "./geometry.js";
import { wallRoomFaces } from "./room_finishes.js";
import { floorImageFor, floorImageSource } from "./plan_material_fill.js";
import { patternFill } from "./plan_patterns.js";
import { finishText as T } from "./room_finishes_strings.js";
import { MIN_ZONE, addZone, claimZone, dragZone, facePoint, resolvedZones, takesZones, wallZones, zoneQuads, zoneRect, zoneScale } from "./wall_finish_zones.js";

// what is being edited: a zone, or a face waiting for a rectangle
export const zoneEdit = { wall: null, side: 1, zone: null, armed: false, draft: null };
let hooks = { frame: () => null, active: () => false, blocked: () => false, repaint() {}, changed() {}, record() {} };

export function selectZone(wallId, side, zoneId) {
  Object.assign(zoneEdit, { wall: wallId, side, zone: zoneId ?? null, armed: false, draft: null });
}
export function armZone(wallId, side) {
  Object.assign(zoneEdit, { wall: wallId, side, zone: null, armed: true, draft: null });
}

/* While a face's zones are being worked on, only its own room's furniture
   stands in the elevation: the rooms behind and before it would cover the wall. */
export function zoneFocusItems(items) {
  if (!(zoneEdit.zone || zoneEdit.armed) || S.sel?.kind !== "wall" || S.sel.ref.id !== zoneEdit.wall) return items;
  const face = wallRoomFaces(S.sel.ref, detectRooms()).find(f => f.side === zoneEdit.side);
  if (!face) return items;
  const own = new Set(itemsInRoom(face.room));
  return items.filter(it => own.has(it));
}

/* The elevation a face is seen in. */
export function facingView(w, side) {
  const g = facePoint(w, side, 1);
  return Math.abs(g.nz) >= Math.abs(g.nx) ? (g.nz >= 0 ? "front" : "back") : g.nx >= 0 ? "right" : "left";
}

const seen = (frame, w, side, s) => { const p = facePoint(w, side, s); return { u: frame.u(p.x, p.z), towards: frame.depth(p.nx, p.nz) }; };

/* Screen corners of a quad on a face, or null when it looks away. */
function quadPoints(frame, w, side, q) {
  const a = seen(frame, w, side, q.s0), b = seen(frame, w, side, q.s1);
  if (a.towards + b.towards < 0.1 || Math.abs(a.u - b.u) < 1e-3) return null;
  return [[frame.X(a.u), frame.Y(q.y0)], [frame.X(b.u), frame.Y(q.y0)], [frame.X(b.u), frame.Y(q.b)], [frame.X(a.u), frame.Y(q.a)]];
}
function trace(pc, pts) {
  pc.beginPath();
  pts.forEach(([x, y], i) => i ? pc.lineTo(x, y) : pc.moveTo(x, y));
  pc.closePath();
}

function fillFor(pc, frame, z, quad, rect) {
  const flat = z.color != null ? hexStr(z.color) : "#d9d2c2", image = z.tex && floorImageFor(z.tex, zoneScale(z));
  if (!image) return flat;
  // the pattern starts at the zone's left edge as it is seen
  const u0 = z.side > 0 ? quad.s0 - rect.s0 : rect.s1 - quad.s1, x0 = Math.min(quad.pts[0][0], quad.pts[1][0]);
  const squeeze = Math.abs(quad.pts[1][0] - quad.pts[0][0]) / ((quad.s1 - quad.s0) * frame.sc || 1);
  const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  const view = { OX: 0, OY: 0, SC: frame.sc, dpr };
  let size = 0;
  const pat = patternFill(pc, image.url, level => { size = level; return floorImageSource(image.url, level, hooks.repaint); }, flat, image.tileCm, view);
  if (pat === flat || !pat.setTransform || typeof DOMMatrix !== "function") return pat;
  size ||= [32, 64, 128, 256, 512].find(l => l >= image.tileCm * frame.sc * dpr) || 512;
  const k = image.tileCm * frame.sc / size;
  pat.setTransform(new DOMMatrix([k * squeeze, 0, 0, k, x0 - u0 * frame.sc * squeeze, frame.Y(rect.y0)]));
  return pat;
}

export function drawWallZones(pc, frame, w) {
  const zones = wallZones(w);
  if (zones.length) resolvedZones(w).forEach(r => {
    const chosen = zoneEdit.wall === w.id && zoneEdit.zone === r.zone.id;
    pc.save();
    zoneQuads(w, r).forEach(q => {
      const pts = quadPoints(frame, w, r.zone.side, q);
      if (!pts) return;
      trace(pc, pts);
      pc.fillStyle = fillFor(pc, frame, r.zone, { ...q, pts }, r.rect);
      pc.globalAlpha = 0.92;
      pc.fill();
    });
    pc.restore();
    if (chosen) outline(pc, frame, w, r.zone, r.rect);
  });
  if (zoneEdit.wall === w.id && zoneEdit.draft) outline(pc, frame, w, { side: zoneEdit.side, kind: "draft" }, zoneEdit.draft);
}

const HANDLES = { rect: ["lb", "b", "rb", "l", "r", "lt", "t", "rt"], band: ["b", "t"], full: [] };
function handlePoints(frame, w, z, r) {
  const mid = (r.s0 + r.s1) / 2, my = (r.y0 + r.y1) / 2;
  return (HANDLES[z.kind] || []).map(id => {
    const s = id.includes("l") ? r.s0 : id.includes("r") ? r.s1 : mid, y = id.includes("b") ? r.y0 : id.includes("t") ? r.y1 : my;
    const p = seen(frame, w, z.side, s);
    return { id, x: frame.X(p.u), y: frame.Y(y) };
  });
}
function outline(pc, frame, w, z, r) {
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "currentColor";
  const n = 16, top = [], bottom = [];
  for (let i = 0; i <= n; i++) { const x = frame.X(seen(frame, w, z.side, r.s0 + (r.s1 - r.s0) * i / n).u); top.push([x, frame.Y(r.y1)]); bottom.unshift([x, frame.Y(r.y0)]); }
  pc.save();
  pc.strokeStyle = pc.fillStyle = accent;
  pc.lineWidth = 2;
  trace(pc, [...top, ...bottom]);
  pc.stroke();
  handlePoints(frame, w, z, r).forEach(h => pc.fillRect(h.x - 4, h.y - 4, 8, 8));
  pc.restore();
}

/* Station and height under the pointer, on the given face; `loose` keeps
   following beyond its ends. */
export function facePointAt(frame, w, side, px, py, loose) {
  const u = frame.uAt(px), y = frame.vAt(py), steps = 48, L = zoneRect(w, { side, kind: "full" });
  let best = null;
  for (let i = 0; i < steps; i++) {
    const s0 = L.s0 + (L.s1 - L.s0) * i / steps, s1 = L.s0 + (L.s1 - L.s0) * (i + 1) / steps;
    const a = seen(frame, w, side, s0), b = seen(frame, w, side, s1), du = b.u - a.u;
    if (a.towards + b.towards < 0.1 || Math.abs(du) < 1e-4) continue;
    const t = (u - a.u) / du, c = Math.max(0, Math.min(1, t)), miss = Math.abs(t - c) * Math.abs(du);
    if (!best || miss < best.miss) best = { s: s0 + (s1 - s0) * c, y, miss };
  }
  return best && (loose || (best.miss < 1 && y >= L.y0 && y <= L.y1)) ? best : null;
}

/* What a press on the selected wall means: a handle, or a zone to move. */
export function zoneHit(frame, w, px, py) {
  const zones = wallZones(w);
  if (zoneEdit.wall === w.id) {
    const z = zones.find(x => x.id === zoneEdit.zone);
    if (z) {
      const near = handlePoints(frame, w, z, zoneRect(w, z)).find(h => Math.hypot(h.x - px, h.y - py) <= 11);
      if (near) return { zone: z, handle: near.id };
    }
  }
  // the zone in hand first, then the topmost
  const held = z => zoneEdit.wall === w.id && z.id === zoneEdit.zone;
  for (const z of [...zones.filter(held), ...zones.filter(z => !held(z)).reverse()]) {
    const p = facePointAt(frame, w, z.side, px, py), r = zoneRect(w, z);
    if (p && p.s >= r.s0 && p.s <= r.s1 && p.y >= r.y0 && p.y <= r.y1) return { zone: z, handle: "move" };
  }
  return null;
}

/* Listens ahead of the canvas's own handlers and takes only the presses that
   are about a zone; everything else goes on to the elevation as before. */
export function wireZoneEditing(plan, given) {
  hooks = { ...hooks, ...given };
  let drag = null;
  const take = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  const cancel = () => {
    if (!drag) return;
    drag = null;
    zoneEdit.draft = null;
    if (S.action === "wallZone") S.action = null;
    hooks.repaint();
  };
  plan.addEventListener("pointerdown", e => {
    if (!canEditPlan() || !hooks.active() || e.button !== 0 || !e.isPrimary) return;
    const frame = hooks.frame(), w = wallById(zoneEdit.armed ? zoneEdit.wall : S.sel?.kind === "wall" ? S.sel.ref.id : null);
    if (!frame || !w || !takesZones(w)) return;
    if (zoneEdit.armed) {
      const p = facePointAt(frame, w, zoneEdit.side, e.offsetX, e.offsetY, true);
      if (!p) return;
      drag = { w: w.id, from: p, id: e.pointerId };
    } else {
      const hit = zoneHit(frame, w, e.offsetX, e.offsetY);
      if (!hit || (hit.handle === "move" && hit.zone.id !== zoneEdit.zone && hooks.blocked(e.offsetX, e.offsetY))) return;
      if (zoneEdit.zone !== hit.zone.id || zoneEdit.wall !== w.id) { selectZone(w.id, hit.zone.side, hit.zone.id); hooks.changed(); }
      drag = { w: w.id, id: e.pointerId, zone: hit.zone.id, handle: hit.handle, start: zoneRect(w, hit.zone),
        from: facePointAt(frame, w, hit.zone.side, e.offsetX, e.offsetY, true), x: e.offsetX, y: e.offsetY };
      if (hit.zone.kind === "full") drag = null;
    }
    take(e);
    if (drag) S.action = "wallZone";
    try { plan.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    hooks.repaint();
  }, true);
  plan.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    take(e);
    const w = wallById(drag.w), frame = hooks.frame();
    if (!canEditPlan() || !w || !frame) { cancel(); return; }
    if (!drag.zone) {
      const p = facePointAt(frame, w, zoneEdit.side, e.offsetX, e.offsetY, true);
      if (p) zoneEdit.draft = zoneRect(w, { side: zoneEdit.side, kind: "rect", s0: drag.from.s, s1: p.s, y0: drag.from.y, y1: p.y });
    } else {
      if (!drag.moved && Math.hypot(e.offsetX - drag.x, e.offsetY - drag.y) < 3) return;
      if (!drag.moved) { hooks.record(T("h_zone")); drag.moved = true; }
      const z = wallZones(w).find(x => x.id === drag.zone), p = z && facePointAt(frame, w, z.side, e.offsetX, e.offsetY, true);
      if (p) {
        dragZone(w, z, drag.start, drag.handle, p.s - drag.from.s, p.y - drag.from.y);
        if (["s0","s1","y0","y1"].some(key => z[key] !== drag.start[key])) {
          drag.zone = zoneEdit.zone = claimZone(w, z);
        }
      }
      S.dirty3D = true;
    }
    hooks.repaint();
  }, true);
  const end = cancelled => e => {
    if (!drag || e.pointerId !== drag.id) return;
    take(e);
    const w = wallById(drag.w), r = zoneEdit.draft;
    if (cancelled || !canEditPlan()) { cancel(); return; }
    if (!drag.zone) {
      zoneEdit.draft = null;
      if (!cancelled && w && r && r.s1 - r.s0 >= MIN_ZONE && r.y1 - r.y0 >= MIN_ZONE) {
        hooks.record(T("h_zone"));
        const round = v => Math.round(v * 2) / 2;
        const z = addZone(w, { side: zoneEdit.side, kind: "rect", s0: round(r.s0), s1: round(r.s1), y0: round(r.y0), y1: round(r.y1), tex: "mat:subway_white", scale: null });
        selectZone(w.id, z.side, z.id);
        S.dirty3D = true;
      }
    }
    drag = null;
    S.action = null;
    hooks.changed();
    hooks.repaint();
  };
  plan.addEventListener("pointerup", end(false), true);
  plan.addEventListener("pointercancel", end(true), true);
  plan.addEventListener("lostpointercapture", e => { if (drag?.id === e.pointerId) cancel(); });
  for (const type of ["blur", "planner-tool", "planner-cancel-gesture", "plan:view-axis"])
    window.addEventListener(type, cancel);
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !(drag || zoneEdit.armed || zoneEdit.draft)) return;
    take(e);
    cancel();
    Object.assign(zoneEdit, { armed: false, draft: null });
    hooks.changed();
    hooks.repaint();
  }, true);
}

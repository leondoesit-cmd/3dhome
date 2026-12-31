/* Drafting room stamps are laid out after the active measurements in screen
   pixels. Item footprints and dimension pills get priority when they meet. */
import { pillsOf } from "../distance_pills.js";
import { flabel, isLamp } from "../furniture.js";
import { fmtLen, roomAreaLabel } from "../display_units.js";
import { roomHidden, roomName } from "../geometry.js";
import { isPresentation } from "../plan_style.js";
import { isLayerHidden } from "../layers.js";
import { itemCorners } from "../measure.js";
import { planLabelRooms } from "../renovation.js";
import { pointAtWall, wallCurveGeom } from "../wall_curves.js";
import { roomAreaPass } from "../room_area.js";
import { S } from "../state.js";
import { itemUserVis } from "../user_layers.js";
import { currentPlanLabelBoxes, label, labelSize } from "./constraints.js";
import { roomInteriorSize } from "./dim_chains.js";
import { dragStamp, insidePoly, stampAnchor, symbolRadius, mepStampObstacles, roomScreenPoly, stampFootprintBox, stampSlot, rememberedStampSlot, STAMP_FAINT, STAMP_OFFSETS } from "./stamp_slots.js";
import { placeTags } from "./tag_layout.js";
import { rotatePx, sx, sz } from "../plan_view.js";

let lastOffsets = new Map(), currentOffsets;
const slotMemo = new Map(); // rememberedStampSlot, per room and search
function editStampObstacles(hiddenItems) {
  lastOffsets = currentOffsets || lastOffsets;
  currentOffsets = new Map();
  const selection = S.sel;
  const items = new Set(selection?.kind === "items" ? selection.refs : selection?.kind === "item" ? [selection.ref] : []);
  if (S.hoverItem) items.add(S.hoverItem);
  const editing = items.size || S.action || S.conPick || S.conHover != null || S.hoverWall || S.drawing;
  const obstacles = currentPlanLabelBoxes().filter(box => editing || box.model);
  obstacles.push(...pillsOf("2d"), ...(mepStampObstacles() || []));
  if (!isLayerHidden("furniture")) {
    for (const item of items) {
      if (!item || hiddenItems?.[item.id] || itemUserVis(item) === "hide") continue;
      const corners = itemCorners(item).map(p => rotatePx(sx(p.x), sz(p.z)));
      const box = stampFootprintBox(corners);
      if (box) obstacles.push(box);
      const tag = isLamp(item) && !isPresentation() ? tagAnchor(item) : null; // a chosen light prints its name under itself
      if (tag) obstacles.push({ x: tag.x, y: tag.y + (tagSlots.get(item) ?? tag.r + 12), w: tag.w, h: 14 });
    }
  }
  // the chosen wall and its handles stay in sight
  for (const wall of selection?.kind === "wall" ? [selection.ref] : selection?.kind === "walls" ? selection.refs || [] : []) {
    const a = S.nodes?.[wall?.a], b = S.nodes?.[wall?.b];
    if (!a || !b) continue;
    const curve = wallCurveGeom(wall, S.nodes), pieces = curve?.kind === "arc" ? 12 : 1; // a curved wall in short straight pieces
    const points = Array.from({ length: pieces + 1 }, (_, i) => pieces === 1 ? (i ? b : a) : pointAtWall(wall, curve.length * i / pieces, S.nodes))
      .map(p => rotatePx(sx(p.x), sz(p.z)));
    for (let i = 0; i < pieces; i++) {
      const box = lineBox(points[i], points[i + 1], Math.max(12, (wall.thickness || 10) * S.SC + 6));
      if (box) obstacles.push(box);
    }
  }
  obstacles.editing = !!editing || selection?.kind === "wall" || selection?.kind === "walls";
  return obstacles;
}

function lineBox(a, b, width) {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  if (!(length > 0)) return null;
  const nx = -dy / length * width / 2, ny = dx / length * width / 2;
  return stampFootprintBox([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]);
}

/* A room standing inside this one is not its floor: its outline, and all of it
   when it has four corners, keeps this room's stamp out. */
function islandBoxes(holes) {
  const boxes = [];
  for (const loop of holes) {
    if (loop.length === 4) boxes.push(stampFootprintBox(loop));
    loop.forEach((p, i) => boxes.push(lineBox(p, loop[(i + 1) % loop.length], 4)));
  }
  return boxes.filter(Boolean);
}

/* The name tags the technical plan prints on each item (items.js drawItem /
   drawLamp), placed once per model paint (js/plan2d/tag_layout.js) so a later
   tag steps off an earlier one. Offsets are screen px down from the item's
   centre; null means no free slot, so the tag only prints on the selected or
   hovered piece. */
let tagSlots = new Map();

/* Below this zoom (px per cm) a lamp is its sun symbol alone: a whole floor on
   screen printed "Ceiling light" in every room. Hovering or selecting names it. */
const LAMP_TAG_SC = 0.9;

function tagAnchor(it) {
  const lamp = isLamp(it);
  if (!lamp && !(it.w * S.SC > 44 && it.d * S.SC > 26)) return null;
  const name = String(flabel(it.type) || "");
  if (!name) return null;
  const at = rotatePx(sx(it.x), sz(it.z));
  const tag = { key: it, x: at.x, y: at.y, w: name.length * 5.4 + 8, h: 14 };
  if (lamp) {
    const selected = S.sel?.ref === it || S.sel?.refs?.includes(it);
    const r = symbolRadius(S.SC, Math.max(Math.min(it.w, it.d) * S.SC / 2, 11), 5, selected), dy = r + 12;
    return Object.assign(tag, { r, rank: 2, h: 12, slots: S.SC >= LAMP_TAG_SC ? [dy, -dy, dy + 13, -dy - 13] : [] });
  }
  // a furniture tag moves only while it stays on its own piece
  const fits = Math.min(it.w, it.d) * S.SC >= 42;
  tag.rank = it.type === "island" ? 0 : it.type === "rug" ? 3 : 1;
  tag.slots = fits ? [0, 14, -14] : [0];
  return tag;
}

export function layoutItemTags(hiddenItems, skip) {
  const tags = [], glyphs = [];
  if (!isPresentation() && !isLayerHidden("furniture")) {
    for (const it of S.items || []) {
      if (!it || hiddenItems?.[it.id] || itemUserVis(it) === "hide" || skip?.(it)) continue;
      const tag = tagAnchor(it);
      if (!tag) continue;
      tags.push(tag);
      if (tag.r) glyphs.push({ x: tag.x, y: tag.y, w: tag.r * 2, h: tag.r * 2 });
    }
  }
  tagSlots = placeTags(tags, glyphs);
}

/* The offset the last layout gave `it`: null when its tag was dropped,
   undefined when it was not part of it (presentation, lifted by a drag). */
export function itemTagSlot(it) {
  return tagSlots.get(it);
}

/* The same tags in true-screen boxes: a room stamp steers clear of them when
   it can, so "Bunk bed" and "Ceiling light" are not half buried under a pill. */
function itemTagBoxes(hiddenItems) {
  if (isPresentation() || isLayerHidden("furniture")) return [];
  const boxes = [];
  for (const it of S.items || []) {
    if (!it || hiddenItems?.[it.id] || itemUserVis(it) === "hide") continue;
    const tag = tagAnchor(it);
    if (!tag) continue;
    if (tag.r) boxes.push({ x: tag.x, y: tag.y, w: tag.r * 2, h: tag.r * 2 }); // the lamp symbol itself
    let dy = tagSlots.get(it);
    if (dy === null) {
      const sel = S.sel;
      if (it !== S.hoverItem && sel?.ref !== it && !sel?.refs?.includes(it)) continue;
    }
    dy ??= tag.slots[0] ?? tag.r + 12;
    boxes.push({ x: tag.x, y: tag.y + dy, w: tag.w, h: 14 });
  }
  return boxes;
}

const nearbySlots = STAMP_OFFSETS.filter(([dx, dy]) => Math.hypot(dx, dy) <= 48);

/* A stamp on a room smaller on screen than the stamp (a phone, zoomed out)
   shrinks to fit rather than spilling over its neighbours: 1 when it fits,
   down to 0.7 (label() clamps there as well). */
function stampScale(lines, polygon) {
  const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y);
  if (!xs.length) return 1;
  const roomW = Math.max(...xs) - Math.min(...xs), roomH = Math.max(...ys) - Math.min(...ys);
  const wide = Math.max(...lines.map(line => labelSize(line.text, line.big).w));
  const tall = lines.length > 1 ? 46 : 22;
  return Math.max(0.7, Math.min(1, (roomW - 6) / wide, (roomH - 6) / tall));
}

/* What a stamp would cover: a chair under a room's area looked missing. Rugs
   and lamps lie under names on purpose. */
function furnitureBoxes(hiddenItems) {
  if (isPresentation() || isLayerHidden("furniture")) return [];
  return (S.items || []).filter(it => it && it.type !== "rug" && !isLamp(it) && !hiddenItems?.[it.id] && itemUserVis(it) !== "hide")
    .map(it => stampFootprintBox(itemCorners(it).map(p => rotatePx(sx(p.x), sz(p.z))))).filter(Boolean);
}

function stampShift(room, lines, obstacles, stamps, soft, furniture) {
  const polygon = roomScreenPoly(room);
  const scale = stampScale(lines, polygon);
  if (scale < 1) lines.forEach(line => { line.dy *= scale; });
  const origin = rotatePx(sx(room.cx), sz(room.cz));
  const holes = (room.holes || []).map(pts=>roomScreenPoly({pts}));
  const center = stampAnchor(origin, polygon, holes);
  const inHole = ([dx,dy]) => holes.some(loop=>insidePoly(center.x+dx,center.y+dy,loop));
  const shift = ([dx, dy]) => ({ dx: center.x - origin.x + dx, dy: center.y - origin.y + dy, scale });
  const dragging = S.action && S.action !== "pan" && S.action !== "pinch";
  const editing = obstacles.editing;
  if (holes.length) obstacles = obstacles.concat(islandBoxes(holes));
  if (!dragging && !obstacles.length && !soft?.length && !furniture?.length) return shift([0, 0]);
  const boxes = lines.map(line => {
    const size = labelSize(line.text, line.big);
    return { x: center.x, y: center.y + line.dy, w: size.w * scale, h: size.h * scale };
  });
  if (dragging) {
    let offset = lastOffsets.get(room.key) || [0, 0];
    if (inHole(offset) || center !== origin && !insidePoly(center.x + offset[0], center.y + offset[1], polygon)) offset = [0, 0];
    currentOffsets.set(room.key, offset);
    lines.length = dragStamp(boxes, obstacles, offset[0], offset[1], lines.length > 1);
    return shift(offset);
  }
  // Furniture and its name tags are only soft obstacles: a free slot clear of them wins,
  // but never at the price of a faint stamp.
  let offset = furniture?.length ? rememberedStampSlot(slotMemo, "clear:" + room.key, boxes, obstacles.concat(soft || [], furniture), polygon, nearbySlots) : null;
  offset ||= soft?.length ? rememberedStampSlot(slotMemo, "soft:" + room.key, boxes, obstacles.concat(soft), polygon, nearbySlots) : null;
  offset ||= rememberedStampSlot(slotMemo, "room:" + room.key, boxes, obstacles, polygon);
  // A long neighboring stamp may leave no room to fit inside the boundary.
  // A short move into nearby free screen space keeps both names legible.
  if (center === origin && !offset && !stampSlot(boxes, stamps, polygon, [[0, 0]])) {
    const viewport = [{ x: 0, y: 0 }, { x: S.CW, y: 0 }, { x: S.CW, y: S.CH }, { x: 0, y: S.CH }];
    offset = rememberedStampSlot(slotMemo, "view:" + room.key, boxes, obstacles, viewport, nearbySlots);
  }
  if (offset && inHole(offset)) offset = null;
  if (offset) currentOffsets.set(room.key, offset);
  if (offset) return shift(offset);
  /* No room for the whole stamp: the name alone, one line on the anchor, a
     little smaller when that is what it takes. When even that would print over
     what is being edited, or over the room inside this one, there is no stamp. */
  if (lines[0].big && room.key) {
    for (const size of [scale, 0.85, 0.7]) {
      if (size > scale) continue;
      const one = [{ ...boxes[0], y: center.y, w: boxes[0].w * size / scale, h: boxes[0].h * size / scale }];
      offset = rememberedStampSlot(slotMemo, "name" + size + ":" + room.key, one, obstacles, polygon);
      if (!offset || inHole(offset)) continue;
      lines.length = 1;
      lines[0].dy = 0;
      currentOffsets.set(room.key, offset);
      return { ...shift(offset), scale: size };
    }
    if (editing || holes.length) {
      lines.length = 0;
      return shift([0, 0]);
    }
  }
  return { ...shift([0, 0]), alpha: STAMP_FAINT };
}

let areaGeometryKey, cachedAreas, paintedStamps = [];
/* The room names and areas on the plan now, in true-screen boxes. */
export const roomStampBoxes = () => paintedStamps;
export function drawRoomLabels(rooms, paintKey, hiddenItems) {
  const labels = planLabelRooms(rooms);
  const obstacles = editStampObstacles(hiddenItems);
  const tags = itemTagBoxes(hiddenItems), furniture = furnitureBoxes(hiddenItems);
  const stamps = paintedStamps = [];
  const areaKey = paintKey == null ? null : paintKey + S.phaseView +
    JSON.stringify([S.slabOpenings || [], labels.wallPool?.map(w => w.id)]);
  if (!cachedAreas || areaGeometryKey !== areaKey || areaKey == null) {
    areaGeometryKey = areaKey;
    cachedAreas = new WeakMap();
  }
  let areaFor;
  labels.rooms.forEach(function (r) {
    let clearArea;
    if (S.showDims) {
      clearArea = cachedAreas.get(r);
      if (!clearArea) {
        areaFor ||= roomAreaPass(S, labels.wallPool);
        clearArea = areaFor(r);
        cachedAreas.set(r, clearArea);
      }
    }
    const name = r.displayName ?? roomName(r.key), hidden = roomHidden(r.key);
    const size = S.showDims && roomInteriorSize(r.key);
    let areaText = clearArea ? roomAreaLabel(r, clearArea) : "";
    if (size && clearArea?.area != null) {
      const full = fmtLen(size.width, { domain: "plan", suffix: false }) + " × " +
        fmtLen(size.depth, { domain: "plan", suffix: false }) + "  ·  " + areaText;
      // A small room on screen (zoomed out, phone) keeps just its area: the
      // full line would spill over the neighbours and the dimension chips.
      const xs = roomScreenPoly(r).map(p => p.x);
      const roomPx = xs.length ? Math.max(...xs) - Math.min(...xs) : Infinity;
      areaText = labelSize(full, !name).w <= roomPx - 6 ? full : areaText;
    }

    const lines = [];
    if (name) lines.push({ text: name, color: hidden ? "#9a9289" : "#33312c", big: true, dy: S.showDims ? -12 : 0 });
    if (S.showDims) lines.push({ text: areaText, color: hidden ? "#a49c93" : "#46504f", big: !name, dy: name ? 12 : 0 });
    if (!lines.length) return;

    const shift = stampShift(r, lines, obstacles, stamps, tags, furniture);
    lines.forEach(line => {
      const box = label(r.cx, r.cz, line.text, line.color, line.big,
        { ...shift, dy: shift.dy + line.dy, fixed: true });
      if (box) { stamps.push(box); obstacles.push(box); }
    });
  });
}

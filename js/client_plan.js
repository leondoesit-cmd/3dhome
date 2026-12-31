/* An export-only canvas. The only input from the editor is a filtered floor. */
import { drawBlueprintRaster, drawVectorUnderlay } from "./blueprint_trace.js";
import { wallAxisNodes } from "./geometry.js";
import { wallFootprint, wallReach } from "./quant/facts.js";
import { pointAtWall, tangentAtWall } from "./wall_curves.js";
import { doorSwingPolys } from "./swing_clearance.js";
import { footprint } from "./layout_analysis.js";
import { symbolPrims } from "./plan_symbols.js";
import { roomTitle } from "./quant/labels.js";
import { fmtAreaM2 } from "./display_units.js";

export function pictureBounds(points, turn) {
  const c = Math.cos(turn), s = Math.sin(turn);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    const x = p.x * c - p.z * s, y = p.x * s + p.z * c;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { left, top, width: right - left, height: bottom - top };
}

const HANGING = new Set(["ceilingLight", "pendant", "trackLight", "acDiffuser", "acReturn", "acCassette", "acDucted"]);
const low = it => it.type === "rug" ? 0 : it.type === "island" ? 1 : 2;

function trace(ctx, points) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.z);
  ctx.closePath();
}

function drawFurniture(ctx, item) {
  ctx.save();
  ctx.translate(item.x, item.z);
  ctx.rotate((item.rot || 0) * Math.PI / 180);
  if (item.mirrored) ctx.scale(-1, 1);
  ctx.fillStyle = item.type === "rug" ? "#f1ece0" : "#e5d7bd";
  ctx.fillRect(-item.w / 2, -item.d / 2, item.w, item.d);
  ctx.strokeStyle = "#665b4c";
  for (const p of symbolPrims(item.type, item.w, item.d, item)) {
    ctx.beginPath();
    if (p.k === "line") {
      ctx.moveTo(p.x1, p.z1);
      ctx.lineTo(p.x2, p.z2);
    } else if (p.k === "rect") ctx.rect(p.x, p.z, p.w, p.d);
    else if (p.k === "circle") ctx.arc(p.x, p.z, p.r, 0, 2 * Math.PI);
    else if (p.k === "poly") {
      for (const q of p.pts) ctx.lineTo(q.x, q.z);
      if (p.closed) ctx.closePath();
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawOpening(ctx, scene, opening) {
  const wall = scene.walls.find(w => w.id === opening.wall);
  const axis = wallAxisNodes(wall, scene.nodes);
  const p = pointAtWall(wall, opening.s, axis), t = tangentAtWall(wall, opening.s, axis);
  if (!p || !t) return;
  const { lo, hi } = wallReach(wall, scene), half = opening.width / 2;
  ctx.save();
  ctx.translate(p.x, p.z);
  ctx.rotate(Math.atan2(t.z, t.x));
  ctx.fillStyle = "white";
  ctx.fillRect(-half, lo - 1, opening.width, hi - lo + 2);
  ctx.strokeStyle = "#587583";
  if (opening.type === "window") ctx.strokeRect(-half, lo, opening.width, hi - lo);
  ctx.restore();
  for (const swing of doorSwingPolys(opening, scene.walls, scene.nodes)) {
    trace(ctx, swing);
    ctx.stroke();
  }
}

async function drawSheet(ctx, ref, scale) {
  const identity = value => value;
  if (ref.vector) return drawVectorUnderlay(ctx, ref, identity, identity, scale);
  const image = new Image();
  image.src = ref.dataUrl;
  await image.decode();
  drawBlueprintRaster(ctx, ref, image, identity, identity, scale);
}

export async function clientPlan(floor, showSheet = false) {
  const { scene, rooms, turn } = floor;
  const walls = scene.walls.map(w => wallFootprint(scene, w)).filter(Boolean);
  // Rugs lie under the rest; what hangs from the ceiling is no floor plan furniture.
  const items = scene.items.filter(it => it.w > 0 && it.d > 0 && !HANGING.has(it.type)).sort((a, b) => low(a) - low(b));
  const points = walls.concat(items.map(it => footprint(it))).flat();
  if (!points.length) return null;
  const bounds = pictureBounds(points, turn);
  const scale = 1700 / Math.max(bounds.width, bounds.height, 30), pad = 70;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(bounds.width * scale + 2 * pad);
  canvas.height = Math.ceil(bounds.height * scale + 2 * pad);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(pad - bounds.left * scale, pad - bounds.top * scale);
  ctx.scale(scale, scale);
  ctx.rotate(turn);
  if (showSheet && floor.sheet) await drawSheet(ctx, floor.sheet, 1);
  ctx.lineWidth = 1.5 / scale;
  for (const item of items) drawFurniture(ctx, item);
  ctx.fillStyle = "#303c42";
  for (const wall of walls) {
    trace(ctx, wall);
    ctx.fill();
  }
  for (const opening of scene.openings) drawOpening(ctx, scene, opening);
  for (const room of rooms) {
    ctx.save();
    ctx.translate(room.center.x, room.center.z);
    ctx.rotate(-turn);
    ctx.scale(1 / scale, 1 / scale);
    ctx.textAlign = "center";
    ctx.fillStyle = "#17272e";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 5;
    ctx.font = "bold 22px Arial";
    const name = roomTitle(room);
    ctx.strokeText(name, 0, -4);
    ctx.fillText(name, 0, -4);
    ctx.font = "18px Arial";
    const area = fmtAreaM2(room.areaM2);
    ctx.strokeText(area, 0, 19);
    ctx.fillText(area, 0, 19);
    ctx.restore();
  }
  return canvas.toDataURL("image/jpeg", 0.92);
}

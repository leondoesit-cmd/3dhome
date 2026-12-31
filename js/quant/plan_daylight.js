/* The daylight-factor heatmap over the 2D plan, with its legend. Off unless
   asked for; drawn with the room fills, under furniture and walls. */
import { S } from "../state.js";
import { render2D } from "../plan2d.js";
import { quantText as q } from "../quant_strings.js";
import { roomFacts } from "./facts.js";
import { roomDaylight } from "./daylight.js";
import { estimateSettings } from "./settings.js";

// daylight factor (%) -> colour, interpolated between stops
export const RAMP = Object.freeze([[0, [46, 52, 92]], [1, [58, 104, 178]], [2, [62, 160, 120]], [5, [236, 204, 72]], [10, [238, 126, 48]]]);

export function rampColor(df) {
  let i = 1;
  while (i < RAMP.length - 1 && df > RAMP[i][0]) i++;
  const [a, from] = RAMP[i - 1], [b, to] = RAMP[i], t = Math.max(0, Math.min(1, (df - a) / (b - a)));
  return "rgb(" + from.map((v, k) => Math.round(v + (to[k] - v) * t)).join(",") + ")";
}

let shown = false, cache = { key: "", rooms: [] }, legend = null;
export const daylightMapShown = () => shown;

function grids() {
  const settings = estimateSettings(S);
  const key = JSON.stringify([S.nodes, S.walls, S.openings, S.roomMeta, S.slabOpenings, S.floorTex, settings.daylight],
    (name, value) => typeof value === "string" && value.startsWith("data:") ? undefined : value);
  if (key !== cache.key) cache = { key, rooms: roomFacts(S).filter((r) => !r.outdoor).map((room) => roomDaylight(S, room, settings)) };
  return cache.rooms;
}

export function drawDaylightMap(ctx, sx, sz, scale) {
  if (!shown) return;
  const rooms = grids();
  ctx.save();
  ctx.globalAlpha = 0.68;
  for (const room of rooms) {
    const size = room.step * scale + 0.75;
    for (const cell of room.cells) {
      ctx.fillStyle = rampColor(cell.df);
      ctx.fillRect(sx(cell.x) - size / 2, sz(cell.z) - size / 2, size, size);
    }
  }
  ctx.restore();
}

function showLegend() {
  const host = document.getElementById("plan")?.parentElement;
  if (!host) return;
  legend = document.createElement("div");
  legend.className = "qt-legend";
  legend.dir = "auto";
  const title = document.createElement("b");
  title.textContent = q("mapLegend");
  const bar = document.createElement("span");
  bar.className = "qt-legend-bar";
  bar.style.background = `linear-gradient(to right, ${RAMP.map(([df]) => rampColor(df) + " " + df * 10 + "%").join(", ")})`;
  bar.dir = "ltr";
  const marks = document.createElement("span");
  marks.className = "qt-legend-marks";
  marks.dir = "ltr";
  // 1% sits too close to 0% to be labelled
  for (const [df] of RAMP.filter(([v]) => v !== 1)) {
    const mark = document.createElement("i");
    mark.textContent = df + "%";
    mark.style.left = df * 10 + "%";
    marks.appendChild(mark);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "✕";
  close.title = q("mapHide");
  close.setAttribute("aria-label", q("mapHide"));
  close.onclick = () => toggleDaylightMap(false);
  legend.append(title, close, bar, marks);
  host.appendChild(legend);
}

export function toggleDaylightMap(on = !shown) {
  shown = !!on;
  legend?.remove();
  legend = null;
  if (shown) showLegend();
  render2D();
  return shown;
}

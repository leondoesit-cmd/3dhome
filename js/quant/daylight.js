/* Daylight per room: window-to-floor ratio and daylight factor under the CIE
   overcast sky, DF = sky component + internally reflected component.

   Sky component at a point on the working plane: each exterior window is cut
   into small patches; a patch adds L(θ) · sin θ · cos β · dA / r², where
   L(θ) = Lz (1 + 2 sin θ) / 3 is the overcast sky's luminance at the patch's
   elevation θ, β the angle off the window's normal, and the whole is divided by
   the unobstructed horizontal illuminance 7πLz/9. A patch hidden by one of the
   room's own walls adds nothing; one below the outside obstruction angle sees
   a facade instead of sky and adds a fifth. Internally reflected component:
   the BRE split-flux average, 0.85 T W (C·Rfw + 5·Rcw) / (A (1 − R)). */
import { wallCurveGeom, normalizeWallKind } from "../wall_curves.js";
import { pointInPoly } from "../geometry.js";
import { floorFamily } from "./settings.js";

export const WORK_PLANE_CM = 85;
export const TRANSMITTANCE = 0.7 * 0.85;   // clear double glazing × frame and dirt
const FLOOR_R = { tile: 0.35, stone: 0.3, wood: 0.25, resilient: 0.2, concrete: 0.3 };
const WALL_R = 0.6, CEILING_R = 0.75, GLASS_R = 0.15;
// BRE split-flux C by obstruction angle, 0°..80° in steps of 10°
const C_TABLE = [39, 35, 31, 25, 20, 14, 10, 7, 5];

export function skyCoefficient(angle) {
  const a = Math.max(0, Math.min(80, angle)) / 10, i = Math.min(7, Math.floor(a));
  return C_TABLE[i] + (C_TABLE[i + 1] - C_TABLE[i]) * (a - i);
}

export function daylightWindows(room, glazedDoors = true) {
  return room.openings.filter((o) => o.exterior && o.width > 0 && o.height > 0 &&
    (o.type === "window" || (o.toOutdoorRoom && (o.type !== "door" || glazedDoors))));
}

/* Elevation (degrees) of the tallest wall facing the window from outside. */
export function obstructionAngle(scene, window, fallback = 0) {
  const ox = -window.inward.x, oz = -window.inward.z, p = window.point;
  let angle = fallback;
  for (const wall of scene.walls) {
    if (wall.id === window.wallId || ["roomDivider", "railing"].includes(normalizeWallKind(wall))) continue;
    const g = wallCurveGeom(wall, scene.nodes);
    if (!g || g.kind !== "line") continue;
    const ex = g.b.x - g.a.x, ez = g.b.z - g.a.z, den = ox * ez - oz * ex;
    if (Math.abs(den) < 1e-6) continue;
    const distance = ((g.a.x - p.x) * ez - (g.a.z - p.z) * ex) / den, along = ((g.a.x - p.x) * oz - (g.a.z - p.z) * ox) / den;
    if (distance < 30 || along < 0 || along > 1) continue;
    const rise = (Number(wall.height) || 270) - (window.sill + window.height / 2);
    if (rise > 0) angle = Math.max(angle, Math.atan(rise / distance) * 180 / Math.PI);
  }
  return angle;
}

function crosses(ax, az, bx, bz, c, d) {
  const rx = bx - ax, rz = bz - az, sx = d.x - c.x, sz = d.z - c.z, den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((c.x - ax) * sz - (c.z - az) * sx) / den, u = ((c.x - ax) * rz - (c.z - az) * rx) / den;
  return t > 1e-4 && t < 1 - 1e-4 && u >= 0 && u <= 1;
}

/* Sky component (percent) at plan point p. `blockers` are the room's edges. */
export function skyComponent(p, windows, blockers = [], patches = 6) {
  let total = 0;
  for (const w of windows) {
    const low = Math.max(w.sill, WORK_PLANE_CM), high = w.sill + w.height;
    if (high <= low) continue;
    const dw = w.width / patches, dh = (high - low) / patches;
    const limit = Math.sin((w.obstruction || 0) * Math.PI / 180);
    for (let i = 0; i < patches; i++) {
      const along = -w.width / 2 + dw * (i + 0.5);
      const x = w.point.x + w.tangent.x * along, z = w.point.z + w.tangent.z * along;
      const out = (p.x - x) * w.inward.x + (p.z - z) * w.inward.z;
      if (out <= 0) continue;
      if (blockers.some((e) => e.wallId !== w.wallId && e.height > WORK_PLANE_CM && crosses(p.x, p.z, x, z, e.a, e.b))) continue;
      for (let j = 0; j < patches; j++) {
        const h = low - WORK_PLANE_CM + dh * (j + 0.5), r2 = (p.x - x) ** 2 + (p.z - z) ** 2 + h * h, r = Math.sqrt(r2);
        const sin = h / r;
        total += (sin < limit ? 0.2 : 1) * 3 * (1 + 2 * sin) * sin * (out / r) * dw * dh / (7 * Math.PI * r2);
      }
    }
  }
  return 100 * TRANSMITTANCE * total;
}

export function internalReflected(room, windows) {
  const glass = windows.reduce((s, w) => s + w.width * w.height, 0) / 10000;
  if (!glass) return 0;
  const floor = room.areaM2, walls = room.edges.reduce((s, e) => s + e.length * e.height, 0) / 10000;
  const floorR = FLOOR_R[floorFamily(room.floor)], wallR = room.wallFinish === "tile" ? 0.5 : WALL_R;
  const mean = (parts) => parts.reduce((s, [a, r]) => s + a * r, 0) / parts.reduce((s, [a]) => s + a, 0);
  const all = 2 * floor + walls;
  const average = mean([[floor, floorR], [floor, CEILING_R], [Math.max(0, walls - glass), wallR], [Math.min(walls, glass), GLASS_R]]);
  const lower = mean([[floor, floorR], [walls / 2, wallR]]), upper = mean([[floor, CEILING_R], [walls / 2, wallR]]);
  const c = windows.reduce((s, w) => s + skyCoefficient(w.obstruction || 0) * w.width * w.height, 0) / windows.reduce((s, w) => s + w.width * w.height, 0);
  return TRANSMITTANCE * 0.85 * glass * (c * lower + 5 * upper) / (all * (1 - average));
}

/* One room's figures and its grid of daylight factors (percent). */
export function roomDaylight(scene, room, settings, { cell = 25, patches = 6 } = {}) {
  const windows = daylightWindows(room, settings.daylight.glazedDoors)
    .map((w) => ({ ...w, obstruction: obstructionAngle(scene, w, settings.daylight.outsideAngle) }));
  const glazingM2 = windows.reduce((s, w) => s + w.width * w.height, 0) / 10000;
  const irc = internalReflected(room, windows);
  const xs = room.outline.map((p) => p.x), zs = room.outline.map((p) => p.z);
  const x0 = Math.min(...xs), z0 = Math.min(...zs), x1 = Math.max(...xs), z1 = Math.max(...zs);
  const step = Math.max(cell, Math.sqrt((x1 - x0) * (z1 - z0) / 2500));
  const cells = [];
  for (let z = z0 + step / 2; z < z1; z += step) for (let x = x0 + step / 2; x < x1; x += step) {
    if (!pointInPoly(x, z, room.outline) || room.holes?.some(h => pointInPoly(x, z, h))) continue;
    cells.push({ x, z, df: windows.length ? skyComponent({ x, z }, windows, room.edges, patches) + irc : 0 });
  }
  const average = cells.length ? cells.reduce((s, c) => s + c.df, 0) / cells.length : 0;
  const wfr = room.areaM2 ? glazingM2 / room.areaM2 : 0;
  return {
    windows: windows.length, glazingM2, wfr, irc, average, step, cells,
    verdict: !windows.length ? "none" : average < 1 ? "poor" : average < 2 ? "dim" : average <= 5 ? "good" : "bright",
    wfrVerdict: wfr < 0.08 ? "low" : wfr < 0.125 ? "ok" : "good",
  };
}

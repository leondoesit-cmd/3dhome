/* A closed front elevation of a run of cabinets, painted from its real parts:
   back to front, in the chosen colours. Used by the client page (coloured) and
   the installation drawing (outlines). Coordinates are centimetres; y = 0 is
   the floor. Pure. */
import { FINISH, cabRun, cabRunGroup, layoutCab } from "../cabinet.js";
import { customFinish } from "./custom_boards.js";
import { esc } from "./shop_doc.js";

const AUTO = { front: 0xe6ded0, carcass: 0xf1ede4 };
const PLAIN = { glass: "#dbe7ea", mirror: "#dfe6e8", glazing: "#dbe7ea", metal: "#9aa0a4", handle: "#5f656a", rail: "#9aa0a4", dark: "#3a3d40", screen: "#2b2e31", top: "#9b958b", led: "#fff2cf", back: "#e4ddd0", plinth: "#8c877e" };
const SKIP = { garment: 1, drawerBox: 1, drawerBottom: 1, hinge: 1, track: 1 };
const hex = (n) => "#" + (n | 0).toString(16).padStart(6, "0");

export function closedCopy(it) {
  const copy = JSON.parse(JSON.stringify(it));
  copy.cab.open = 0;
  if (copy.runtimeState) copy.runtimeState.cabinetOpen = 0;
  return copy;
}
/* The runs a list of cabinets falls into, each once and left to right. */
export function runsOf(list, items) {
  const seen = new Set(), out = [];
  for (const it of list) {
    if (seen.has(it)) continue;
    const group = cabRunGroup(it, items);
    group.forEach((u) => seen.add(u));
    out.push(group.includes(it) ? group : [it]);
  }
  return out;
}
/* [{ it, L, x }], x = the unit's left end measured from the run's left end. */
export function unitsOf(group, items) {
  let x = 0;
  return group.map((it) => {
    const u = { it, L: layoutCab(closedCopy(it), cabRun(it, items)), x };
    x += it.w;
    return u;
  });
}
function colourOf(p, sp) {
  if (["front", "doorPanel", "batten", "carcass"].includes(p.mat)) {
    const id = p.mat === "carcass" ? sp.finCarcass : p.fin || sp.finFront, f = customFinish(id) || FINISH[id];
    return hex(f?.col ?? AUTO[p.mat === "carcass" ? "carcass" : "front"]);
  }
  return PLAIN[p.mat] || PLAIN[p.role] || "#cfc8bb";
}
const n1 = (v) => Math.round(v * 100) / 100;

function outline(p) {
  if (p.k === "cyl") {
    if (p.rx) return { circle: [p.x, p.y, p.r], z: p.z + p.hgt / 2 };
    const across = p.rz ? p.hgt / 2 : p.r, up = p.rz ? p.r : p.hgt / 2;
    return { pts: [[p.x - across, p.y - up], [p.x + across, p.y - up], [p.x + across, p.y + up], [p.x - across, p.y + up]], z: p.z + p.r };
  }
  if (p.k === "sph") return { circle: [p.x, p.y, p.r], z: p.z + p.r };
  if (p.k === "poly" && p.axis === "z") return { pts: p.pts.map((q) => [q.u, q.v]), z: p.z1 };
  let { x0, x1, z1 } = p;
  if (p.k === "poly" && x0 == null) { x0 = Math.min(...p.pts.map((q) => q.x)); x1 = Math.max(...p.pts.map((q) => q.x)); z1 = Math.max(...p.pts.map((q) => q.z)); }
  if (![x0, x1, p.y0, p.y1, z1].every(Number.isFinite)) return null;
  return { pts: [[x0, p.y0], [x1, p.y0], [x1, p.y1], [x0, p.y1]], z: z1 };
}

/* The painted shapes as one <g>. `ground` is the y of the floor line. */
export function elevationShapes(units, { colour = true } = {}) {
  const shapes = [], box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  for (const { it, L, x } of units) {
    const dx = x + it.w / 2, dy = L.sp.elev || 0;
    for (const p of L.parts) {
      if (SKIP[p.role]) continue;
      const o = outline(p);
      if (!o) continue;
      const fill = colour ? colourOf(p, L.sp) : ["handle"].includes(p.mat) ? "gray" : "white";
      if (o.circle) {
        const [cx, cy, r] = o.circle;
        shapes.push({ z: o.z, s: `<circle cx="${n1(cx + dx)}" cy="${n1(-(cy + dy))}" r="${n1(r)}" fill="${fill}"/>` });
        continue;
      }
      const pts = o.pts.map(([px, py]) => [px + dx, py + dy]);
      for (const [px, py] of pts) { box.x0 = Math.min(box.x0, px); box.x1 = Math.max(box.x1, px); box.y0 = Math.min(box.y0, py); box.y1 = Math.max(box.y1, py); }
      shapes.push({ z: o.z, s: `<polygon points="${pts.map(([px, py]) => n1(px) + "," + n1(-py)).join(" ")}" fill="${fill}"/>` });
    }
  }
  shapes.sort((a, b) => a.z - b.z);
  return { box, svg: `<g stroke="#4a4640" stroke-width="0.35" stroke-linejoin="round">${shapes.map((s) => s.s).join("")}</g>` };
}
export const svgText = (x, y, text, size, extra = "") => `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" direction="ltr" text-anchor="middle" ${extra}>${esc(text)}</text>`;
/* A horizontal dimension with ticks; `y` in drawing coordinates. */
export function dimH(x0, x1, y, text, size) {
  return `<path d="M${n1(x0)} ${n1(y)}H${n1(x1)}M${n1(x0)} ${n1(y - size / 2)}v${size}M${n1(x1)} ${n1(y - size / 2)}v${size}" stroke="black" stroke-width="0.3" fill="none"/>` + svgText((x0 + x1) / 2, y - size * 0.4, text, size);
}
export function dimV(x, y0, y1, text, size) {
  const m = (y0 + y1) / 2;
  return `<path d="M${n1(x)} ${n1(y0)}V${n1(y1)}M${n1(x - size / 2)} ${n1(y0)}h${size}M${n1(x - size / 2)} ${n1(y1)}h${size}" stroke="black" stroke-width="0.3" fill="none"/>` + svgText(x - size * 0.4, m, text, size, `transform="rotate(-90 ${n1(x - size * 0.4)} ${n1(m)})"`);
}

/* The client's view of a run, optionally with overall sizes. `len` formats. */
export function runElevation(units, { sizes, len }) {
  const { box, svg } = elevationShapes(units), span = units.reduce((s, u) => s + u.it.w, 0), f = Math.max(5, span / 45),
    pad = sizes ? f * 3 : 4, top = Math.max(box.y1, ...units.map((u) => (u.L.sp.elev || 0) + u.it.h));
  let extra = `<path d="M${n1(box.x0 - 6)} 0H${n1(box.x1 + 6)}" stroke="#4a4640" stroke-width="0.8"/>`;
  if (sizes) {
    units.forEach((u) => { extra += dimH(u.x, u.x + u.it.w, f * 1.8, len(u.it.w), f); });
    if (units.length > 1) extra += dimH(0, span, f * 3.6, len(span), f);
    extra += dimV(box.x0 - f, 0, -top, len(top), f);
  }
  const bottom = sizes ? f * (units.length > 1 ? 4.5 : 2.8) : 3;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n1(box.x0 - pad - 6)} ${n1(-top - 4)} ${n1(box.x1 - box.x0 + pad + 14)} ${n1(top + 4 + bottom)}" role="img">${svg}${extra}</svg>`;
}

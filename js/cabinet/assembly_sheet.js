/* A printable assembly sheet per cabinet: ordered steps, each with an exploded
   view that highlights its parts, their part numbers and the hardware used. */
import { shopT } from "../cabinet_shop_strings.js";
import { BOARD_ROLES, cabRun, isFloat, layoutCab, partDims, roleLabelHe } from "../cabinet.js";
import { cabinetPanelLayoutIds } from "../cabinet_production_parts.js";
import { hardwareList } from "./pricing.js";
import { esc, page, table, mmOf } from "./shop_doc.js";

const STEPS = [
  { key: "stepPrep", roles: [], needs: ["side", "divider"], hw: ["slide", "hinge"] },
  { key: "stepCarcass", roles: ["side", "bottom", "divider", "fixedShelf", "top", "filler"], hw: [] },
  { key: "stepBack", roles: ["back"], hw: [] },
  { key: "stepBase", roles: ["plinth"], hw: ["leg"] },
  { key: "stepHang", roles: [], hw: [] },
  { key: "stepTop", roles: ["worktop"], hw: [] },
  { key: "stepDrawers", roles: ["drawerBox", "drawerBottom", "drawerFront"], hw: [] },
  { key: "stepShelves", roles: ["shelf"], hw: ["pin", "bracket", "rail"] },
  { key: "stepTrim", roles: ["endPanel", "cornice", "pelmet"], hw: [] },
  { key: "stepDoors", roles: ["door", "doorPanel", "batten", "glazing"], hw: ["handle", "pushLatch", "slidingKit"] },
];
const USED = ["slide", "hinge", "leg", "pin", "bracket", "rail", "handle", "pushLatch", "slidingKit"];

function boards(layout) {
  const ids = cabinetPanelLayoutIds(layout);
  return layout.parts.map((p, i) => ({ p, partId: ids[i] }))
    .filter(({ p }) => (p.k === "box" || (p.k === "poly" && Array.isArray(p.pts))) && BOARD_ROLES.includes(p.role))
    // a shaped board is drawn as the box around it; a corner unit's has only its outline
    .map(b => (b.p.k === "poly" && b.p.x0 == null ? { ...b, p: { ...b.p, ...planBounds(b.p.pts) } } : b));
}
const planBounds = pts => ({ x0: Math.min(...pts.map(q => q.x)), x1: Math.max(...pts.map(q => q.x)), z0: Math.min(...pts.map(q => q.z)), z1: Math.max(...pts.map(q => q.z)) });

/* The closed cabinet, its parts and its ordered steps. `numbers` maps a
   partId to the number printed on the cut plan and labels. */
export function assemblyModel(item, items, numbers, fixings) {
  const closed = JSON.parse(JSON.stringify(item));
  closed.cab.open = 0;
  if (closed.runtimeState) closed.runtimeState.cabinetOpen = 0;
  const layout = layoutCab(closed, cabRun(item, items));
  const parts = boards(layout).map(b => ({ ...b, no: numbers.get(b.partId) || "–" }));
  const hardware = hardwareList(closed, layout), steps = [];
  const has = role => parts.some(b => b.p.role === role);
  const hwOf = prefixes => hardware.filter(r => prefixes.includes(r.key.split(".")[0])).map(r => [r.label, r.qty]);
  for (const def of STEPS) {
    const own = parts.filter(b => def.roles.includes(b.p.role));
    const hw = hwOf(def.hw);
    if (def.key === "stepPrep") { if (!(hw.length && def.needs.some(has))) continue; }
    else if (def.key === "stepHang") { if (isFloat(layout.sp) || !(layout.sp.elev > 0 || item.h >= 160)) continue; }
    else if (!own.length && !hw.length) continue;
    if (def.key === "stepCarcass") {
      const joined = own.filter(b => ["bottom", "divider", "fixedShelf", "top"].includes(b.p.role)).length;
      if (joined) hw.push([shopT("connectors") + " (" + shopT("suggested") + ")", joined * 4]);
    }
    if (def.key === "stepBack" && own.length) {
      const perimeter = own.reduce((n, { p }) => n + 2 * (Math.abs(p.x1 - p.x0) + Math.abs(p.y1 - p.y0)), 0);
      hw.push([shopT("backScrews") + " (" + shopT("suggested") + ")", Math.ceil(perimeter / 15)]);
    }
    if (def.key === "stepHang") hw.push([shopT(layout.sp.elev > 0 ? "wallFixings" : "antiTip"), layout.sp.elev > 0 ? fixings || 2 : 2]);
    steps.push({ key: def.key, parts: own, hardware: hw });
  }
  const rest = hardware.filter(r => !USED.includes(r.key.split(".")[0])).map(r => [r.label, r.qty]);
  if (rest.length) steps.push({ key: "stepExtras", parts: [], hardware: rest });
  return { item, layout, parts, steps };
}

// isometric view from front-right-above: x runs right and down, z left and down
const iso = (x, y, z) => [(x - z) * 0.866, (x + z) * 0.5 - y];

function explodedBoxes(parts) {
  const all = parts.map(({ p }) => p);
  const mid = k => (Math.min(...all.map(p => p[k + "0"])) + Math.max(...all.map(p => p[k + "1"]))) / 2;
  const c = { x: mid("x"), y: mid("y"), z: mid("z") };
  const front = ["door", "doorPanel", "batten", "glazing", "drawerFront"];
  return parts.map(b => {
    const p = b.p, shift = k => ((p[k + "0"] + p[k + "1"]) / 2 - c[k]) * 0.45;
    const d = { x: shift("x"), y: shift("y"), z: shift("z") + (front.includes(p.role) ? 45 : p.role === "back" ? -30 : 0) };
    return { ...b, box: { x0: p.x0 + d.x, x1: p.x1 + d.x, y0: p.y0 + d.y, y1: p.y1 + d.y, z0: p.z0 + d.z, z1: p.z1 + d.z } };
  }).sort((a, b) => (a.box.x0 + a.box.x1 + a.box.y0 + a.box.y1 + a.box.z0 + a.box.z1) - (b.box.x0 + b.box.x1 + b.box.y0 + b.box.y1 + b.box.z0 + b.box.z1));
}

export function explodedSVG(parts, highlight) {
  if (!parts.length) return "";
  const boxes = explodedBoxes(parts), points = [];
  const poly = (list, fill, stroke) => {
    const pts = list.map(q => iso(...q));
    points.push(...pts);
    return `<polygon points="${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}" fill="${fill}" stroke="${stroke}" stroke-width="0.5" stroke-linejoin="round"/>`;
  };
  let faces = "", marks = "";
  for (const { box: b, partId, no } of boxes) {
    const on = !highlight || highlight.has(partId);
    const [top, frontFace, side] = on ? ["whitesmoke", "lightgray", "darkgray"] : ["white", "white", "white"];
    const edge = on ? "black" : "silver";
    faces += poly([[b.x0, b.y1, b.z0], [b.x1, b.y1, b.z0], [b.x1, b.y1, b.z1], [b.x0, b.y1, b.z1]], top, edge)
      + poly([[b.x0, b.y0, b.z1], [b.x1, b.y0, b.z1], [b.x1, b.y1, b.z1], [b.x0, b.y1, b.z1]], frontFace, edge)
      + poly([[b.x1, b.y0, b.z0], [b.x1, b.y0, b.z1], [b.x1, b.y1, b.z1], [b.x1, b.y1, b.z0]], side, edge);
    if (highlight && on) {
      const [x, y] = iso((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
      marks += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="white" stroke="black" stroke-width="0.6"/><text x="${x.toFixed(1)}" y="${(y + 2.3).toFixed(1)}" font-size="6.5" text-anchor="middle">${esc(no)}</text>`;
    }
  }
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const x = Math.min(...xs) - 8, y = Math.min(...ys) - 8, w = Math.max(...xs) - x + 8, h = Math.max(...ys) - y + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}" style="width:100%;max-height:95mm">${faces}${marks}</svg>`;
}

function partRows(parts) {
  const rows = new Map();
  for (const { p, no } of parts) {
    const size = partDims(p), dims = [size.l, size.w, size.t].map(mmOf);
    const key = no + "|" + p.role + "|" + dims.join("×");
    const row = rows.get(key) || [no, roleLabelHe(p.role), dims.join("×"), 0];
    row[3]++;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function assemblySectionHTML(model, name, stepImages = true) {
  const head = [shopT("partNo"), shopT("part"), shopT("size"), shopT("qty")];
  return `<h2>${esc(name)} · ${mmOf(model.item.w)}×${mmOf(model.item.h)}×${mmOf(model.item.d)}</h2>` +
    `<section>${explodedSVG(model.parts)}</section><section>${table(head, partRows(model.parts))}</section>` +
    model.steps.map((s, i) => `<section><h2>${esc(shopT("step"))} ${i + 1}. ${esc(shopT(s.key))}</h2>` +
      (stepImages && s.parts.length ? explodedSVG(model.parts, new Set(s.parts.map(b => b.partId))) : "") +
      (s.parts.length ? table(head, partRows(s.parts)) : "") +
      (s.hardware.length ? table([shopT("hardware"), shopT("qty")], s.hardware) : "") + "</section>").join("");
}

export function assemblyHTML(models, nameOf) {
  return page(shopT("assemblyTitle"), models.map((m, i) => `<div class="${i ? "break" : ""}">${assemblySectionHTML(m, nameOf(m.item))}</div>`).join(""));
}

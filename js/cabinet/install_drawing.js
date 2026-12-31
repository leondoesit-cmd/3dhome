/* The fitter's sheet for each run: elevation and plan with heights from the
   floor, where every unit starts, how the fillers are scribed, the trim, the
   appliance openings and the order of work. Sizes in millimetres. */
import { desT } from "../cabinet_design_strings.js";
import { famLabel, isCorner } from "../cabinet.js";
import { applById } from "./appliances.js";
import { worktopEquipment, nameOfClass, nicheReport } from "./design_checks.js";
import { dimH, dimV, elevationShapes, runsOf, svgText, unitsOf } from "./elevation_svg.js";
import { roleLabelHe } from "./labels_plan.js";
import { wallFitOf } from "./plumb.js";
import { hardwareList } from "./pricing.js";
import { hangingInputs } from "./shop_checks.js";
import { esc, mmOf, page, table } from "./shop_doc.js";
import { trimSchedule } from "./trim.js";
import { hangingLoad } from "./wall_hanging.js";

export function installModel(group, items) {
  const units = unitsOf(group, items), first = units[0], trim = new Map(), appliances = [];
  const rows = units.map(({ it, L, x }, i) => {
    const elev = L.sp.elev || 0, inputs = hangingInputs(it, L, hardwareList(it, L)), load = hangingLoad({ ...inputs, ...L.sp.wallHang });
    for (const t of trimSchedule(L)) {
      const key = [t.role, t.len.toFixed(1), t.h.toFixed(1), t.mitres].join("|"), had = trim.get(key);
      if (had) had.qty += t.qty; else trim.set(key, { ...t });
    }
    L.cols.forEach((col) => col.secs.forEach((cell) => {
      if (cell.ref.t !== "appl" || !applById(cell.ref.appl)) return;
      const { a, n, issues } = nicheReport(L, col, cell);
      appliances.push({ unit: i + 1, id: cell.ref.appl, w: n.w, h: n.h, d: n.d, foot: elev + n.y0, vent: a.vent, ok: !issues.some((q) => q.level === "err") });
    }));
    for (const hole of worktopEquipment(L)) {
      const id = hole.kind === "sink" ? "sink" : hole.appl;
      appliances.push({ unit: i + 1, id, hob: id !== "sink", w: hole.x1 - hole.x0, d: hole.z1 - hole.z0,
        from: hole.x0, foot: elev + L.h, vent: applById(id)?.vent || {}, ok: true });
    }
    return { n: i + 1, it, name: famLabel(L.sp.fam), x, w: it.w, h: it.h, d: it.d, bottom: elev, top: elev + it.h, plinth: elev > 0 ? 0 : L.sp.plinth || 0, weight: inputs.boards + inputs.hardware, fixings: elev > 0 ? load.count || 2 : it.h >= 160 ? 2 : 0 };
  });
  const fit = first && !isCorner(first.L.sp) ? wallFitOf(first.L) : null, fillers = [];
  if (fit) for (const side of ["left", "right"]) if (fit.sides[side]) fillers.push({ side, board: fit.sides[side].board, profile: fit.sides[side].profile });
  return { units, rows, span: rows.reduce((s, r) => s + r.w, 0), fillers, back: fit?.plan.back || null, trim: [...trim.values()], appliances, worktop: units.some((u) => u.L.sp.top > 0) };
}

export function installSteps(m) {
  const out = [], mm = (v) => mmOf(v) + " mm", hung = m.rows.find((r) => r.bottom > 0), standing = m.rows.find((r) => !(r.bottom > 0));
  if (standing) out.push(desT("st_level", { v: mm(standing.plinth) }));
  if (hung) out.push(desT("st_hang", { v: mm(hung.bottom) }));
  if (m.rows.length > 1) out.push(desT("st_join"));
  if (m.rows.some((r) => r.fixings)) out.push(desT("st_fix"));
  if (m.fillers.length) out.push(desT("st_scribe"));
  if (m.trim.some((t) => t.role === "endPanel")) out.push(desT("st_ends"));
  if (m.worktop) out.push(desT("st_top"));
  if (m.trim.some((t) => t.role !== "endPanel")) out.push(desT("st_trim"));
  if (m.appliances.length) out.push(desT("st_appl"));
  out.push(desT("st_doors"));
  return out;
}

export function installElevation(m) {
  const { box, svg } = elevationShapes(m.units, { colour: false }), f = Math.max(5, m.span / 50), top = Math.max(box.y1, ...m.rows.map((r) => r.top));
  let out = svg + `<path d="M${box.x0 - f * 8} 0H${box.x1 + 8}" stroke="black" stroke-width="0.9"/>`;
  m.rows.forEach((r) => {
    out += dimH(r.x, r.x + r.w, f * 1.9, String(mmOf(r.w)), f);
    out += `<circle cx="${r.x + r.w / 2}" cy="${-(r.bottom + r.h / 2)}" r="${f}" fill="white" stroke="black" stroke-width="0.4"/>` + svgText(r.x + r.w / 2, -(r.bottom + r.h / 2) + f * 0.35, String(r.n), f, 'font-weight="bold"');
  });
  if (m.rows.length > 1) out += dimH(0, m.span, f * 3.8, String(mmOf(m.span)), f);
  // heights are all measured from the floor, so a fitter can mark one staff
  const levels = new Set([top]);
  m.rows.forEach((r) => { levels.add(r.top); if (r.bottom) levels.add(r.bottom); if (r.plinth) levels.add(r.plinth); });
  [...levels].sort((a, b) => a - b).forEach((v, i) => { out += dimV(box.x0 - f * (1.6 + i * 1.7), 0, -v, String(mmOf(v)), f); });
  const left = box.x0 - f * (2.8 + levels.size * 1.7), bottom = f * (m.rows.length > 1 ? 4.6 : 2.7);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${-top - f} ${box.x1 + 8 - left} ${top + f + bottom}" style="display:block;margin:auto;max-height:125mm" role="img" aria-label="${esc(desT("inElev"))}">${out}</svg>`;
}
export function installPlan(m) {
  const depth = Math.max(...m.rows.map((r) => r.d)), f = Math.max(5, m.span / 50);
  let out = "";
  // the wall at the top of the sheet, the room below it
  for (const u of m.units) {
    const dx = u.x + u.it.w / 2, dz = u.it.d / 2;
    out += `<rect x="${u.x}" y="0" width="${u.it.w}" height="${u.it.d}" fill="whitesmoke" stroke="black" stroke-width="0.6"/>`;
    for (const p of u.L.parts) {
      if (!(p.scribe || ["endPanel", "cornice", "applSink"].includes(p.role) || (p.role === "applHob" && p.k === "box"))) continue;
      const x0 = p.x0 + dx, z0 = p.z0 + dz;
      out += `<rect x="${x0}" y="${z0}" width="${p.x1 - p.x0}" height="${p.z1 - p.z0}" fill="none" stroke="black" stroke-width="0.4" ${p.role === "cornice" ? 'stroke-dasharray="2 1.5"' : ""}/>`;
    }
    out += svgText(dx, dz + f * 0.35, String(m.units.indexOf(u) + 1), f, 'font-weight="bold"');
  }
  out += dimV(-f * 1.6, 0, depth, String(mmOf(depth)), f);
  const x0 = -f * 3.2 - 6;
  out += `<path d="M${x0} -1H${m.span + 8}" stroke="black" stroke-width="2"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} -4 ${m.span + 12 - x0} ${depth + 12}" style="display:block;margin:auto;max-height:70mm" role="img" aria-label="${esc(desT("inPlan"))}">${out}</svg>`;
}

const n = (v) => String(mmOf(v));
export function installSection(m) {
  const h2 = (k) => `<h2>${esc(desT(k))}</h2>`;
  let out = h2("inElev") + `<div class="art">${installElevation(m)}</div>` + h2("inPlan") + `<div class="art">${installPlan(m)}</div>`;
  out += h2("inUnits") + table(["inNo", "cpUnit", "inFrom", "inW", "inH", "inD", "inBottom", "inTop", "inWeight", "inFix"].map((k) => desT(k)),
    m.rows.map((r) => [r.n, r.name, n(r.x), n(r.w), n(r.h), n(r.d), n(r.bottom), n(r.top), Math.round(r.weight), r.fixings || "–"]));
  if (m.fillers.length) {
    const ys = m.fillers[0].profile.map((p) => p.y);
    out += h2("inScribe") + `<p>${esc(desT("inScribeHelp"))}</p>` + table([desT("inPart"), ...ys.map((y) => n(y)), desT("bWid")], m.fillers.map((f) => [desT(f.side === "left" ? "fillL" : "fillR"), ...f.profile.map((p) => n(p.w)), n(f.board)]));
  }
  if (m.trim.length) out += h2("inTrim") + table(["inPart", "inLen", "inH", "inMitre", "inQty"].map((k) => desT(k)), m.trim.map((t) => [roleLabelHe(t.role), n(t.len), n(t.h), t.mitres || "–", t.qty]));
  if (m.appliances.length) out += h2("inAppl") + table(["inNo", "appliance", "inOpening", "inFoot", "applVent"].map((k) => desT(k)), m.appliances.map((a) => {
    const sizes = a.hob || a.id === "sink" ? [a.w, a.d] : [a.w, a.h, a.d];
    return [a.unit, nameOfClass(a.id), "\u2066" + sizes.map(n).join(" × ") + "\u2069", n(a.foot), ventLine(a.vent)];
  }));
  out += h2("inSteps") + "<ol>" + installSteps(m).map((s) => "<li>" + esc(s) + "</li>").join("") + "</ol>";
  return out;
}
export function ventLine(v) {
  const out = [["rear", "ventRear"], ["top", "ventTop"], ["side", "ventSide"], ["below", "ventBelow"]].filter(([k]) => v[k]).map(([k, t]) => desT(t, { v: n(v[k]) }));
  if (v.area) out.push(desT("ventArea", { v: v.area }));
  return out.join(", ") || desT("ventNone");
}
/* `list` = the cabinets to draw, `items` = everything in the plan. */
export function installHTML(list, items) {
  return page(desT("installation"), `<p>${esc(desT("inHelp"))} ${esc(desT("notToScale"))}. mm</p>` + runsOf(list, items).map((g, i) => `<div class="${i ? "break" : ""}">${installSection(installModel(g, items))}</div>`).join(""));
}

/* What the design tools have to say about one cabinet, in the shape checkCab
   uses: [{ level, msg, col }]. The rules themselves live with each tool
   (appliances.js, slope.js, plumb.js, trim.js, grain_match.js, run_rules.js). */
import { desLen, desT } from "../cabinet_design_strings.js";
import { STD, isCorner } from "../cabinet.js";
import { S } from "../state.js";
import { getLang } from "../i18n.js";
import { applById, applLabel, hobIssues, nicheIssues, nicheOf, sinkBounds, SINK_DEPTH } from "./appliances.js";
import { customSheet, isCustomBoard } from "./custom_boards.js";
import { grainWarnings } from "./grain_match.js";
import { rulesOf, runMismatches } from "./run_rules.js";
import { slopeFindings } from "./slope.js";
import { cleanTrim, trimOf } from "./trim.js";
import { cleanRows, wallFitOf } from "./plumb.js";

export const nameOfClass = (id) => id === "sink" ? desT("sinkEquipment") : applLabel(applById(id), getLang() === "en");

export function nicheReport(L, col, cell) {
  const a = applById(cell.ref.appl), n = nicheOf(L, col, cell);
  return { a, n, issues: nicheIssues(a, { ...n, floorY: (L.sp.elev || 0) + n.y0 }) };
}
export function issueText(id, i) {
  const v = (x) => (x == null ? "" : desLen(x));
  return desT("ni_" + i.code, { a: nameOfClass(id), need: v(i.need), have: v(i.have), most: v(i.most) });
}

/* Count shared openings once, on the unit under the centre. */
export function worktopEquipment(L) {
  if (!L.sp.top) return [];
  const at = L.run.before;
  return (L.run.worktopCutouts ?? L.sp.worktopCutouts ?? []).filter(h => {
    const mid = (h.x0 + h.x1) / 2;
    return (h.kind === "sink" || applById(h.appl)?.cut) && mid >= at && mid < at + L.w;
  });
}

export function hobsOver(L) {
  return worktopEquipment(L).filter(h => h.kind !== "sink");
}

// A wide opening can cross a unit boundary. Check all shelves under it,
// including those on the other side of the centre line.
function checkSinks(L, add) {
  for (const hole of L.run.worktopCutouts ?? L.sp.worktopCutouts ?? []) {
    if (hole.kind !== "sink") continue;
    const bowl = sinkBounds(L, hole);
    if (bowl.x1 <= -L.w / 2 || bowl.x0 >= L.w / 2) continue;
    const shelf = L.parts.find(p => (p.role === "shelf" || p.role === "fixedShelf") &&
      p.x0 < bowl.x1 && p.x1 > bowl.x0 && p.z0 < bowl.z1 && p.z1 > bowl.z0 &&
      p.y0 < bowl.y1 && p.y1 > bowl.y0);
    if (shelf) {
      const col = L.cols.findIndex(c => c.x0 < shelf.x1 && c.x1 > shelf.x0);
      add("err", desT("sinkShelf", { v: desLen(SINK_DEPTH) }), col);
    }
    if (bowl.x0 < -L.w / 2 + L.t || bowl.x1 > L.w / 2 - L.t ||
        L.parts.some(p => p.role === "divider" && p.x0 < bowl.x1 && p.x1 > bowl.x0 && p.y1 > bowl.y0))
      add("err", desT("sinkSides"));
    if (bowl.z0 < -L.d / 2 + 4) add("err", desT("sinkBack"));
  }
}

export function designChecks(L) {
  const sp = L.sp, out = [], add = (level, msg, col) => out.push({ level, msg, col });
  for (const [ci, col] of L.cols.entries()) for (const cell of col.secs) {
    if (cell.ref.t !== "appl" || !applById(cell.ref.appl)) continue;
    for (const i of nicheReport(L, col, cell).issues) add(i.level, issueText(cell.ref.appl, i), ci);
  }
  if (sp.top) checkSinks(L, add);
  for (const hole of hobsOver(L)) {
    for (const i of hobIssues(hole, L)) add(i.level, issueText(hole.appl, i));
    const mid = (hole.x0 + hole.x1) / 2 - L.run.before - L.w / 2, ci = L.cols.findIndex((c) => mid >= c.x0 && mid <= c.x1);
    if (L.cols[ci]?.secs.at(-1)?.drawers) add("info", issueText(hole.appl, { code: "hobDrawer", need: applById(hole.appl).vent.below }), ci);
  }
  if (L.topJointClash) add("err", desT("topJoint"));
  if (L.topOpen && !(L.topOpen.front && L.topOpen.back)) add("warn", desT("topRail"));
  for (const f of slopeFindings(L)) {
    const kind = f.kind && desT("kind_" + f.kind);
    add(f.level, desT("sf_" + f.code, { k: !kind ? "" : kind.startsWith("kind_") ? desT("kind_other") : kind }), f.col);
  }
  const fit = L.run.fit || sp.wallFit;
  if (fit && L.run.first) {
    const f = wallFitOf(L);
    if (cleanRows(fit.rows).length < 2) add("info", desT("fitRows"));
    else if (f && f.sides.extra < -0.05) add("err", desT("fitWide", { v: desLen(-f.sides.extra) }));
    else if (f) for (const s of ["left", "right"]) if (f.sides[s]?.max > 15) add("warn", desT("fitFiller", { s: desT(s), v: desLen(f.sides[s].max) }));
  }
  const tr = cleanTrim(trimOf(L));
  if (trimOf(L) && L.run.first) {
    if (isCorner(sp)) add("info", desT("tw_corner"));
    else {
      if (tr.cornice && sp.top) add("info", desT("tw_corniceTop"));
      if (tr.cornice && L.slope) add("info", desT("tw_corniceSlope"));
      if (tr.pelmet && !(sp.elev > 0)) add("info", desT("tw_pelmet"));
    }
  }
  for (const g of grainWarnings(L)) add(g.code === "split" ? "warn" : "info", desT("gw_" + g.code), g.col);
  for (const [role, id] of Object.entries(sp.stock || {})) {
    if (!isCustomBoard(id)) continue;
    const sheet = customSheet(id);
    if (!sheet) add("err", desT("bMissing"));
    else if (role === "front" && Math.abs(sheet.t - STD.doorT) > 0.01) add("err", desT("bFrontT", { v: desLen(sheet.t) }));
  }
  if (L.run.n > 1) {
    const rules = rulesOf(L.it, S.items);
    if (rules.length) for (const m of runMismatches(L.it, S.items, rules)) add("warn", desT("ruleMiss", { n: m.n, r: desT("rule_" + m.rule) }));
  }
  return out;
}

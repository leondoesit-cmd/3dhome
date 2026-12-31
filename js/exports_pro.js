import {drawingSnapshot, sheetSnapshot} from "./drawing_snapshot.js";
import { constructionSheetSVG, sheetBounds } from "./drawing_sheet.js";
import { sheetLayout } from "./sheet_print.js";
import { fmtLen, fmtAreaM2, displayUnit } from "./display_units.js";
import { draftText } from "./drafting_strings.js";
import { t, getLang } from "./i18n.js";
import { resolveDraftingStandard, draftingStandard, formatArea } from "./drafting_standards.js";
import { detectDraftingConvention } from "./unit_settings.js";
import { openingScheduleSVG, stackTables } from "./drawing_sheet/schedule.js";
import { sheetRoomSchedule } from "./quant/sheet_rooms.js";
import { proPlanParts } from "./drawing_sheet/pro_plan.js";
import {drawingSVG,drawingDXF,drawingBounds} from "./drawing_export.js";
import { S } from "./state.js";
import { settleBeforeRead } from "./wall_protection.js";
import { contentBounds } from "./geometry.js";
import { effectivePhaseView } from "./phase_view.js";
import { wrapPlanSVG } from "./sheet_print.js";
import { writeIFC } from "./quant/ifc.js";
import { ifcModel } from "./quant/ifc_model.js";
import { ifcLabels } from "./quant/labels.js";
import { itemVSpan } from "./furniture_api.js";

function esc(value) { return String(value == null ? "" : value).replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
function csv(value) {
  let s = String(value == null ? "" : value);
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[\",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: type || "text/plain;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* Content is emitted with its own origin at (0,0) in model centimetres;
   js/sheet_print.js owns the paper, the margins and the print scale. */
export function toSVG(opts) {
  settleBeforeRead(S);
  const snapshot=drawingSnapshot(),bounds=drawingBounds(snapshot,opts)||contentBounds();
  return wrapPlanSVG(drawingSVG(snapshot,bounds,opts),bounds,Object.assign({name:S.workspace?.name||"Untitled"},opts||{}));
}

/* The drafting standard this project's sheets are drawn to: the user's pick
   (S.workspace.draftingStandard), else the one the building-code
   jurisdiction implies, else the detected drafting unit and UI language. */
export function currentDraftingStandard(state) {
  const st = state || S;
  const ws = st.workspace || {};
  let convention = null;
  try { convention = detectDraftingConvention(); } catch (e) { convention = null; }
  return resolveDraftingStandard({ codeProfileId: ws.codeProfile, convention, lang: getLang(), override: ws.draftingStandard });
}

/* The construction floor plan (js/drawing_sheet.js) on paper. The paper
   scale decides how many model centimetres a millimetre of margin is, and
   the margins decide the scale, so the layout is settled in two passes.

   `opts.standard` (a profile or its id) draws it to a regional drafting
   standard; left out, the project's resolved standard is used; `null` gives
   the universal sheet in the editor's display units. `opts.paper` and
   `opts.scale` (the denominator) pin the sheet and the scale. */
export function toConstructionSVG(opts) {
  settleBeforeRead(S);
  const o = Object.assign({}, opts || {});
  const std = o.standard === undefined ? currentDraftingStandard()
    : typeof o.standard === "string" ? draftingStandard(o.standard) : o.standard;
  if (std) o.standard = std; else delete o.standard;
  const phase = effectivePhaseView(o.phase, S.walls);
  const snap = sheetSnapshot({ phase });
  const lang = getLang();
  if (snap.area && snap.area.m2 != null)
    snap.area.text = t("sheet_living_area", { floor: snap.floorName || t("floor_ground_name"), area: std ? formatArea(std, snap.area.m2, lang) : fmtAreaM2(snap.area.m2, { digits: 0 }) });
  const openingTable = std && std.openings === "tags" ? openingScheduleSVG(snap.openings, std, {
    door: draftText("sheet_door_schedule"), window: draftText("sheet_window_schedule"), mark: draftText("sheet_col_mark"),
    width: draftText("sheet_col_width"), height: draftText("sheet_col_height"), sill: draftText("sheet_col_sill"),
  }, 30) : null;
  const roomTable = std && phase === "all" && (o.roomSchedule ?? S.workspace?.sheetInfo?.roomSchedule) === true
    ? sheetRoomSchedule(S, std, lang) : null;
  const aside = stackTables([openingTable, roomTable]);
  if (aside) o.aside = aside;
  let k = 5, bounds = null;
  for (let pass = 0; pass < 3; pass++) {
    bounds = sheetBounds(snap, k);
    if (!bounds) break;
    const next = sheetLayout(bounds, aside ? Object.assign({}, o, { asideMm: aside }) : o).cmPerMm;
    if (next === k) break;
    k = next;
  }
  if (!bounds && phase === "all") return wrapPlanSVG("", contentBounds(), o);
  const fmt = std ? undefined : (cm) => fmtLen(cm, { domain: "plan", suffix: false });
  // to a standard: the working drawing, and the hatch kinds it drew for the legend
  const parts = std && bounds ? proPlanParts(snap, { cmPerMm: k, bounds, t, standard: std, lang, phase, furniture: !!o.furniture }) : null;
  const inner = parts ? parts.svg : bounds ? constructionSheetSVG(snap, { cmPerMm: k, bounds, fmt, t, lang }) : "";
  const unit = std ? draftText("drafting_unit_" + std.units.replace("-", "_")) : t("guide_unit_" + displayUnit("plan"));
  const meta = Object.assign({
    name: (S.workspace && S.workspace.name ? S.workspace.name + " — " : "") + t("sheet_floor_plan"),
    sheet: std ? std.sheetNumber : "A-101",
    note: t("sheet_note", { unit }),
  }, std ? {
    rtl: !!(std.rtlTitle && lang === "he"),
    labels: sheetFrameLabels(),
    info: sheetInfo(snap),
    kinds: parts?.kinds,
    northDeg: Number(S.northAngle) || 0,
  } : {}, o);
  if (phase !== "all") {
    const suffix = " — " + draftText("sheet_phase_" + phase);
    if (std) meta.info = { ...meta.info, title: (meta.info?.title || sheetInfo(snap).title) + suffix };
    else meta.name += suffix;
  }
  return wrapPlanSVG(inner, bounds || contentBounds(), meta);
}

/* The title block's captions and legend words, in the UI language. */
export function sheetFrameLabels() {
  const L = {};
  ["scale", "date", "sheet", "project", "address", "client", "designer", "title", "rev", "rev_desc", "approval"].forEach((k) => { L[k] = draftText("sheet_tb_" + k); });
  ["concrete", "masonry", "partition", "insulation", "membrane", "finish", "wall_existing", "wall_demolition", "wall_new", "door_tag", "window_tag", "opening", "level", "dim"].forEach((k) => { L["legend_" + k] = draftText("legend_" + k); });
  L.legend = draftText("sheet_legend");
  return L;
}

/* The title block's fields: what the user typed (S.workspace.sheetInfo),
   else the project name and a drawing title from the floor. */
export function sheetInfo(snap) {
  const saved = (S.workspace && S.workspace.sheetInfo) || {};
  const title = t("sheet_floor_plan") + (snap && snap.floorName ? " — " + snap.floorName : "");
  return Object.assign({ project: (S.workspace && S.workspace.name) || "", title }, saved,
    { project: saved.project || (S.workspace && S.workspace.name) || "", title: saved.title || title, revisions: Array.isArray(saved.revisions) ? saved.revisions : [] });
}

export function toDXF(opts) {
  settleBeforeRead(S);
  return drawingDXF(drawingSnapshot(),Object.assign({ fmt: (cm) => fmtLen(cm, { domain: "plan", suffix: false }) }, opts || {}));
}

/* IFC4 of every storey (js/quant/ifc.js). */
export function toIFC(now = Date.now()) {
  settleBeforeRead(S);
  return writeIFC(ifcModel(S, { label: ifcLabels(), itemSpan: itemVSpan, timestamp: now }));
}

export function toScheduleCSV() {
  settleBeforeRead(S);
  const rows = [["category", "type", "id", "width_cm", "depth_cm", "height_cm", "x_cm", "z_cm"]];
  S.openings.forEach((o) => rows.push(["opening", o.type || o.kind || "opening", o.id, o.width, "", o.height || "", "", ""]));
  S.items.forEach((it) => rows.push(["furniture", it.type, it.id, it.w, it.d, it.h, it.x, it.z]));
  (S.mep?.nodes || []).forEach((n) => rows.push(["mep-node", n.sys + "." + n.k, n.id, "", "", n.elev, n.x, n.z]));
  return rows.map((r) => r.map(csv).join(",")).join("\n");
}

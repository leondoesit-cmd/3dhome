/* Commands the pro catalog binds as `pro:<name>`: features that already exist
 * in the app but had no command of their own (they lived inside the Workspace
 * dialog or ran only as automatic checks). Each is a thin call into the real
 * implementation. */
import { printSheetSVG } from "./sheet_print.js";
import { checkSwingConflicts } from "./swing_clearance.js";
import { asLengthInput, fmtAreaM2, fmtLenText, parseLen, unitLabel } from "./display_units.js";
import { normalizeWallKind } from "./wall_curves.js";
import { getLang, t } from "./i18n.js";
import { proDialog, proField, proForm, reportDialog } from "./pro_dialog.js";
import { dialogText } from "./pro_dialog_strings.js";
import { flabel } from "./furniture_meta.js";
import { openHistoryPop } from "./history_pop.js";
import { showLeftTab } from "./pro_left.js";
import { canEditPlan, S } from "./state.js";
import { applyRemove } from "./interaction/wall_edit.js";
import { detectRooms, roomName, wallGeom } from "./geometry.js";
import { activeFloorArea } from "./area_snapshot.js";
import { reportRoomFit } from "./ui_layout_tools.js";
import { floorAbove } from "./floors.js";
import { applyStairConfig, autoStair } from "./stair_layout.js";
import { DEFAULT_STAIR_RISE, DEFAULT_STAIR_WIDTH, activeStairCode, riseToFloorAbove } from "./stair_floors.js";
import { stairText } from "./stair_strings.js";
import { pushHistory } from "./history.js";
import * as history from "./history.js";
import { render2D } from "./plan2d.js";
import { roofFromWalls } from "./roof.js";
import { attach as stackAttach, releaseLockedRiders, wouldCycle as stackWouldCycle, reseat as stackReseat } from "./stack.js";
import { refLocked } from "./user_layers.js";
import { mkItem } from "./furniture_api.js";
import { cabRun, STD } from "./cabinet.js";
import { cabinetLoadFailed, loadCabinet } from "./cabinet_launch.js";
import { setTool } from "./interaction.js";
import { freeStretches, proposeRun, runSpace, wallSides } from "./kitchen_run_fit.js";
import { planKitchenRun } from "./kitchen_run_plan.js";
import { kitchenBlockers, kitchenItems, placeKitchenItems, resizeKitchenRun } from "./kitchen_run_items.js";
import { WORKTOP_OVERHANG } from "./cabinet/layout.js";
import { faceOffset } from "./room_finishes.js";
import { roomClearArea } from "./room_area.js";
import { activeEditor, showShopPackage } from "./pro_shell.js";
import { flash } from "./ui.js";
import { cutoutsTouch, editCutouts } from "./cabinet/worktop_cut.js";
import { withoutClientPage } from "./cabinet/client_page_owner.js";
import { sheetsFor, PROFILES } from "./stock.js";
import { refreshTree, updateCost } from "./ui_tree.js";
import { fillProps, select } from "./ui_props.js";
import { blockedSliders } from "./ui/opening_note.js";
import { itemPlaceCommand, executeCommand } from "./commands/index.js";
import { togglePartCodes } from "./part_code_labels.js";

function runPlanExport(action) {
  return import("./exports_pro.js").then(action).catch(error => reportDialog(t("f_exportFail"), [error.message]));
}

function downloadSection(annotation) {
  return runPlanExport(async ({ downloadText }) => {
    const { sectionDrawingSVG } = await import("./section_drawing.js");
    downloadText(`section-${annotation.text || "A"}.svg`, sectionDrawingSVG(S, annotation), "image/svg+xml");
  });
}

function commitCabinetItems(items) {
  for (const item of items) {
    const result = executeCommand(itemPlaceCommand, { type: item.type, x: item.x, z: item.z, rot: item.rot, exactPosition: true }, {
      domain: "planner", state: S,
      itemCatalog: { [item.type]: item },
      services: { createItem: () => item },
    }, { history: false });
    if (!result.ok) throw Object.assign(new Error(`Could not place cabinet: ${result.reason}`), result);
  }
}

/* The size fields a new and an edited kitchen run share (centimetres). */
const RUN_LIMITS = { width: [30, 120], depth: [35, 90], height: [60, 120] };

function runFields(count, width, depth, height) {
  const size = (key, label, value) => ({ key, label: dialogText(label), value, length: true, min: RUN_LIMITS[key][0], max: RUN_LIMITS[key][1] });
  return [
    { key: "count", label: dialogText("count"), value: count, min: 1, max: 30 },
    size("width", "unitWidth", width), size("depth", "unitDepth", depth), size("height", "finishedHeight", height),
  ];
}

function runInvalid({ count, width, depth, height }) {
  const outside = (key, value) => !(value >= RUN_LIMITS[key][0] && value <= RUN_LIMITS[key][1]);
  if (Number.isInteger(count) && count >= 1 && count <= 30 && !outside("width", width) && !outside("depth", depth) && !outside("height", height)) return "";
  const span = ([min, max]) => `${fmtLenText(min)}–${fmtLenText(max)}`;
  return dialogText("runInvalid", { w: span(RUN_LIMITS.width), d: span(RUN_LIMITS.depth), h: span(RUN_LIMITS.height) });
}

function editCabRun(selected) {
  const run = cabRun(selected, S.items);
  const group = S.items.filter(item => item.cab && cabRun(item, S.items).key === run.key)
    .sort((a, b) => cabRun(a, S.items).i - cabRun(b, S.items).i);
  const first = group[0], rot = Number(first.rot) || 0, radians = rot * Math.PI / 180;
  const ux = Math.cos(radians), uz = Math.sin(radians);
  const startX = first.x - ux * first.w / 2, startZ = first.z - uz * first.w / 2;
  proForm({ id: "proCabRun", title: dialogText("runEdit"), fields: runFields(group.length, first.w, first.d, first.h) }, values => {
    const { depth, height } = values;
    if (!group.every(item => S.items.includes(item) && !refLocked(item))) return dialogText("runChanged");
    const invalid = runInvalid(values); if (invalid) return invalid;
    const specs = resizeKitchenRun(group, values);
    if (!specs) return dialogText("runKeep");
    pushHistory();
    const next = specs.map(({ cab, w, before }, i) => {
      const item = group[i] || mkItem("cabsys", 0, 0, rot);
      const existingCab = item.cab;
      item.x = startX + ux * (before + w / 2); item.z = startZ + uz * (before + w / 2);
      item.rot = rot; item.w = w; item.d = depth; item.h = height;
      item.cab = cab;
      if (existingCab?.productionOverrides) item.cab.productionOverrides = structuredClone(existingCab.productionOverrides);
      if (!existingCab) item.cab = withoutClientPage(item.cab);
      return item;
    });
    const removed = group.filter(item => !next.includes(item));
    if (removed.length) applyRemove({ kind: "items", refs: removed });
    commitCabinetItems(next.filter(item => !S.items.includes(item)));
    select({kind:"item",ref:next[0]}); S.dirty3D = true; render2D(); refreshTree(); updateCost();
  });
}

function openCabRun() {
  if (S.sel?.kind === "item" && S.sel.ref?.cab?.fam === "kitchenBase") { editCabRun(S.sel.ref); return; }
  const wall = S.sel?.kind === "wall" ? S.sel.ref : null;
  if (!wall) {
    if (activeEditor() === "plan") return pickRunWall();
    const ui = reportDialog(dialogText("runTitle"), [dialogText("runSelect")]);
    if (activeEditor() === "cab") {
      ui.action(dialogText("runGoPick"), async () => {
        ui.close();
        const cabinet = await loadCabinet().catch(cabinetLoadFailed);
        if (!cabinet || activeEditor() !== "cab") return;
        cabinet.cancelCabinet();
        if (activeEditor() !== "plan") return;
        window.__setViewMode?.("plan");
        S.placeType = null;
        setTool("select");
        pickRunWall();
      });
    }
    return;
  }
  const g = wallGeom(wall);
  if (g.kind === "arc" || g.L < 45) { reportDialog(dialogText("runTitle"), [dialogText("runWallShort", { len: fmtLenText(45) })]); return; }
  // The room says which side; only a wall between two rooms, or in no room, has to ask.
  const places = wallSides(S, wall), first = places[0];
  const open = { side: 1, from: 0, to: g.L };
  const stretch = freeStretches(S, wall, first || open).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
  if (!stretch || stretch.to - stretch.from < 30) return reportDialog(dialogText("runTitle"), [dialogText("runNoSpace")]);
  const available = stretch.to - stretch.from;
  // Leave room for the worktop returns even when the wall fits whole modules.
  const margin = available >= 30 + 2 * WORKTOP_OVERHANG ? WORKTOP_OVERHANG : 0;
  const length = Math.min(3600, available - 2 * margin);
  const name = place => roomName(place.room.key) || dialogText("runRoom", { area: fmtAreaM2(roomClearArea(S, place.room).area ?? place.room.area / 10000) });
  const side = places.length === 1 ? [] : [places.length
    ? { key: "side", label: dialogText("runIn"), value: "0", options: places.map((place, i) => [String(i), name(place)]) }
    : { key: "side", label: dialogText("side"), value: "right", options: [["left", dialogText("sideLeft")], ["right", dialogText("sideRight")]] }];
  const fields = [
    { key: "length", label: dialogText("runLength"), value: length, length: true, min: 30, max: Math.min(3600, g.L) },
    { key: "preferred", label: dialogText("runStorage"), value: 60, options: [30, 40, 45, 50, 60, 80, 90].map(w => [w, `\u2068${fmtLenText(w)}\u2069`]) },
    ...runFields(1, 60, 60, 90).slice(2), ...side,
    { key: "start", label: dialogText("startInset"), value: stretch.from + margin, length: true, min: 0, max: Math.ceil(g.L) },
    ...["sink", "hob", "dish", "fridge", "upper"].map((key, i) => ({
      key, label: dialogText(key), boolean: true, value: i < 3 || (key === "fridge" && length >= 300),
      heading: i === 0 ? dialogText("runInIt") : undefined,
    })),
  ];
  proForm({ id: "proCabRun", title: dialogText("runNew"), submit: dialogText("runCreate"), fields }, (values, untick) => {
    const { length, depth, height, start } = values;
    if (!S.walls.includes(wall)) return dialogText("wallGone");
    const place = places.length ? places[Number(values.side) || 0] : { ...open, side: values.side === "left" ? -1 : 1 };
    if (start + length > place.to + 0.5) return dialogText("runNoFit", { need: fmtLenText(length), have: fmtLenText(Math.max(0, place.to - start)) });
    const space = runSpace(S, wall, place, start, length, height);
    if (!space) {
      const free = proposeRun(S, wall, place, 60, height);
      return free ? dialogText("runBlocked", { n: free.count, start: fmtLenText(free.start) }) : dialogText("runNoSpace");
    }
    const rot = Math.atan2(g.uz, g.ux) * 180 / Math.PI + (place.side < 0 ? 180 : 0);
    const normalX = -g.uz * place.side, normalZ = g.ux * place.side;
    const offset = place.side * faceOffset(wall, place.side) + depth / 2 + WORKTOP_OVERHANG;
    const plan = planKitchenRun({ ...space, length, depth, height, preferred: Number(values.preferred), ticks: values });
    if (plan.omitted.length) {
      for (const { key } of plan.omitted) untick(key);
      const reasons = { space: "runSpace", depth: "runDepth", size: "runSize", needsSink: "runNeedsSink" };
      return Object.entries(reasons).flatMap(([why, message]) => {
        const names = plan.omitted.filter(o => o.why === why).map(o => dialogText(o.key));
        return names.length ? [dialogText(message, { items: names.join(", ") })] : [];
      }).join(" ");
    }
    const along = place.side < 0 ? start + length : start;
    const units = kitchenItems(plan, {
      x: g.a.x + g.ux * along + normalX * offset, z: g.a.z + g.uz * along + normalZ * offset, rot, depth, height, wallFit: true,
    });
    const blockers = kitchenBlockers(units, S.items);
    if (blockers.length) {
      const names = new Set(blockers.map(item => item.name || item.product?.name || flabel(item.type)).filter(Boolean));
      return names.size ? dialogText("runInWay", { items: [...names].join(", ") }) : dialogText("runFailed");
    }
    if (!placeKitchenItems(units, dialogText("runCreate"), commitCabinetItems, history)) return dialogText("runFailed");
    select({ kind: "item", ref: units[0] }); S.dirty3D = true; render2D(); refreshTree(); updateCost();
    window.dispatchEvent(new CustomEvent("planner-items-placed"));
  });
}

/* Nothing selected yet: ask for the wall on the plan itself, then go on. Esc,
   another tool or another selection gives up. */
let stopPicking = null;
function pickRunWall() {
  stopPicking?.();
  const dismiss = flash(dialogText("runPick"));
  const stop = stopPicking = () => {
    stopPicking = null; dismiss?.();
    window.removeEventListener("planner-selection", picked);
    window.removeEventListener("planner-tool", stop);
    window.removeEventListener("keydown", onKey, true);
  };
  function picked() {
    if (!S.sel) return;
    stop();
    if (S.sel.kind === "wall" || S.sel.ref?.cab?.fam === "kitchenBase") setTimeout(openCabRun, 0); // after the press that picked it
  }
  function onKey(event) { if (event.key === "Escape") stop(); }
  window.addEventListener("planner-selection", picked);
  window.addEventListener("planner-tool", stop);
  window.addEventListener("keydown", onKey, true);
}

function openCabWorktop() {
  const item = S.sel?.kind === "item" && S.sel.ref?.cab ? S.sel.ref : null;
  if (!item) { reportDialog(dialogText("topTitle"), [dialogText("topSelect")]); return; }
  const he = getLang() === "he", named = entry => [entry.id, he ? entry.he : entry.en];
  const run = cabRun(item, S.items);
  const group = S.items.filter(candidate => candidate.cab && cabRun(candidate, S.items).key === run.key).sort((a, b) => cabRun(a, S.items).i - cabRun(b, S.items).i);
  const first = group[0], oldCutouts = first.cab.worktopCutouts || [], existing = oldCutouts[0];
  const topSheets = sheetsFor("top");
  // what the size fields show: the first opening of the chosen kind, or a new one
  const sizesOf = hole => (hole ? { centre: (hole.x0 + hole.x1) / 2, width: hole.x1 - hole.x0, depth: hole.z1 - hole.z0 } : { centre: Math.round(run.span / 2), width: 50, depth: 45 });
  let shown = sizesOf(existing);
  const ui = proForm({ id: "proCabWorktop", title: dialogText(group.length === 1 ? "topOver1" : "topOver", { n: group.length, len: fmtLenText(run.span) }), fields: [
    { key: "thickness", label: dialogText("topThickness"), value: item.cab.top || 4, length: true, min: 1, max: 10 },
    { key: "stock", label: dialogText("topMaterial"), value: topSheets.some(sheet => sheet.id === item.cab.stock?.top) ? item.cab.stock.top : topSheets[0]?.id, options: topSheets.map(named) },
    { key: "profile", label: dialogText("topProfile"), value: item.cab.profile || PROFILES[0]?.id, options: PROFILES.map(named) },
    { key: "cutout", label: dialogText("topCutout"), value: existing?.kind || "none", options: [["none", dialogText("cutNone")], ["sink", dialogText("cutSink")], ["hob", dialogText("cutHob")]] },
    { key: "offset", label: dialogText("cutCentre"), value: shown.centre, length: true, min: 0, max: Math.ceil(run.span) },
    { key: "cutwidth", label: dialogText("cutWidth"), value: shown.width, length: true, min: 10, max: 150 },
    { key: "cutdepth", label: dialogText("cutDepth"), value: shown.depth, length: true, min: 10, max: 85 },
  ] }, v => {
    if (!group.every(unit => S.items.includes(unit))) return dialogText("runChanged");
    const { thickness, offset: centre, cutwidth: width, cutdepth: depth } = v;
    if (!(thickness >= 1 && thickness <= 10) || !topSheets.some(sheet => sheet.id === v.stock) || !PROFILES.some(profile => profile.id === v.profile)) return dialogText("topInvalid", { min: fmtLenText(1), max: fmtLenText(10) });
    const cutout = editCutouts(oldCutouts, { kind: v.cutout, centre, width, depth }, shown);
    if (cutout.some(hole => !(hole.x1-hole.x0 >= 10 && hole.z1-hole.z0 >= 10) || hole.x0 < 3 || hole.x1 > run.span - 3 || hole.z0 < -item.d / 2 + 3 || hole.z1 > item.d / 2 - 3)) return dialogText("cutEdge", { len: fmtLenText(3) });
    if (cutoutsTouch(cutout, 3)) return dialogText("cutGap", { len: fmtLenText(3) });
    pushHistory();
    for (const unit of group) { unit.cab.top = thickness; unit.cab.stock = { ...unit.cab.stock, top: v.stock }; unit.cab.profile = v.profile; unit.cab.worktopCutouts = cutout.map(hole => ({ ...hole })); }
    S.dirty3D = true; render2D(); refreshTree(); updateCost();
  });
  // the cutout's own sizes only matter once there is a cutout
  const cutoutSelect = ui.form.elements.namedItem("cutout");
  const showSizes = () => { for (const key of ["offset", "cutwidth", "cutdepth"]) ui.form.elements.namedItem(key).closest(".pro-field").hidden = cutoutSelect.value === "none"; };
  // as the fields read back: rounding to the plan's unit is not an edit
  const readShown = () => { const at = key => parseLen(ui.form.elements.namedItem(key).value); shown = { centre: at("offset"), width: at("cutwidth"), depth: at("cutdepth") }; };
  cutoutSelect.addEventListener("change", () => {
    shown = sizesOf(oldCutouts.find(hole => hole.kind === cutoutSelect.value));
    for (const [key, value] of [["offset", shown.centre], ["cutwidth", shown.width], ["cutdepth", shown.depth]]) asLengthInput(ui.form.elements.namedItem(key), value, "plan");
    readShown(); showSizes();
  });
  readShown(); showSizes();
}

async function openCabSend() {
  if (!S.items.some(item => item.cab)) { reportDialog(dialogText("sendTitle"), [dialogText("sendEmpty")]); return; }
  await showShopPackage(dialogText("sendNext"));
}

function annotationRow(annotation, kind) {
  const row = document.createElement("li"); row.className = "pro-note-row";
  const text = document.createElement("span"); text.dir = "auto";
  const name = () => annotation.text || (annotation.symbol ? dialogText(annotation.symbol) : dialogText(kind));
  text.textContent = name(); row.append(text);
  const button = (label, icon, run) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "pro-dialog-icon"; b.title = label; b.setAttribute("aria-label", label);
    const glyph = document.createElement("i"); glyph.className = "ph " + icon; glyph.setAttribute("aria-hidden", "true");
    b.append(glyph); b.onclick = run; row.append(b);
  };
  if (kind !== "dimension") button(dialogText("edit"), "ph-pencil-simple", () => {
    const input = document.createElement("input"); input.type = "text"; input.dir = "auto"; input.value = annotation.text || ""; input.setAttribute("aria-label", dialogText("edit"));
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      const next = input.value.trim().slice(0, 500);
      if (save && canEditPlan() && next !== (annotation.text || "")) { pushHistory(); annotation.text = next; render2D(); }
      text.textContent = name(); input.replaceWith(text);
    };
    input.onkeydown = event => { if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(event.key === "Enter"); } };
    input.onblur = () => finish(true);
    text.replaceWith(input); input.focus(); input.select();
  });
  if (kind === "section") button(dialogText("exportSvg"), "ph-download-simple", () => downloadSection(annotation));
  button(dialogText("remove"), "ph-trash", () => {
    if (!canEditPlan()) return;
    pushHistory();
    S.annotations = S.annotations.filter(a => a.id !== annotation.id);
    render2D();
    row.remove();
  });
  return row;
}

function openAnnotation(kind) {
  const ui = proDialog({ id: "proAnnotation", title: dialogText(kind) });
  const add = field => { const made = proField(field); ui.body.append(made.row); return made.input; };
  const symbol = kind === "symbol" ? add({ key: "symbol", label: dialogText("symbolKind"), value: "north", options: ["north", "level", "mark"].map(id => [id, dialogText(id)]) }) : null;
  const text = kind === "dimension" ? null : add({ key: "text", text: true, value: kind === "section" ? "A" : "", label: dialogText(kind === "section" ? "sectionLabel" : kind === "symbol" ? "symbolText" : "noteText") });
  const help = document.createElement("p"); help.className = "pro-dialog-hint"; help.textContent = dialogText(kind === "dimension" || kind === "section" ? "pickTwo" : "pickOne"); ui.body.append(help);
  const placed = (S.annotations || []).filter(a => a.kind === kind);
  if (placed.length) {
    const heading = document.createElement("h3"); heading.textContent = dialogText("placed");
    const list = document.createElement("ul"); list.className = "pro-report"; list.append(...placed.map(a => annotationRow(a, kind)));
    ui.body.append(heading, list);
  }
  ui.action(t("cancel"), ui.close);
  ui.action(dialogText("place"), null, "primary");
  ui.form.onsubmit = async event => {
    event.preventDefault();
    if (!canEditPlan()) return;
    if (kind === "note" && !text.value.trim()) { ui.status.textContent = dialogText("noteNeedsText"); text.focus(); return; }
    S.annotationDraft = { kind, text: (text ? text.value.trim() : "").slice(0, 500), symbol: symbol ? symbol.value : "" };
    ui.close();
    window.__setViewMode?.("plan");
    const { setTool } = await import("./interaction.js"); setTool("annotation");
    if (kind === "section") window.addEventListener("planner-annotation-created", e => downloadSection(e.detail.annotation), { once: true });
  };
  ui.open();
}

function openStack() {
  const item = S.sel?.kind === "item" ? S.sel.ref : null;
  const title = dialogText("stackTitle");
  if (!item) { reportDialog(title, [dialogText("stackSelect")]); return; }
  const near = host => Math.hypot(host.x - item.x, host.z - item.z);
  const hosts = S.items.filter(host => host !== item && !stackWouldCycle(item, host)).sort((a, b) => near(a) - near(b));
  if (!hosts.length) { reportDialog(title, [dialogText("stackNone")]); return; }
  const label = (host, index) => index ? flabel(host.type) : dialogText("stackSelected", { name: flabel(host.type) });
  proForm({ id: "proStack", title, submit: dialogText("stackBtn"), fields: [
    { key: "host", label: dialogText("stackOn"), value: "0", options: hosts.map((host, index) => [String(index), label(host, index)]) },
  ] }, values => {
    const host = hosts[Number(values.host)];
    if (!host || !S.items.includes(item) || !S.items.includes(host) || refLocked(item)) return;
    pushHistory();
    releaseLockedRiders(item);
    item.x = host.x; item.z = host.z; stackAttach(item, host); stackReseat(item);
    S.dirty3D = true; render2D();
  });
}

function roofBase(walls) {
  return walls.reduce((base, w) => {
    if (!w || w.physical === false || ["roomDivider", "railing"].includes(normalizeWallKind(w))) return base;
    return Math.max(base, (Number(w.elev) || 0) + (Number(w.height) || 270));
  }, 270);
}

function openRoof() {
  proForm({ id: "proRoof", title: t("roof_dialog"), submit: t("roof_generate"),
    fields: [
      { key: "type", label: t("roof_kind"), value: S.roof?.type || "gable", options: ["flat", "gable", "hip"].map(kind => [kind, t("roof_kind_" + kind)]) },
      { key: "pitch", label: t("roof_pitch_deg"), value: S.roof?.pitch ?? 30, min: 0, max: 60 },
      { key: "overhang", label: t("roof_overhang_label", { unit: unitLabel() }), value: S.roof?.overhang ?? 30, length: true, min: 0, max: 300 },
    ],
    extra: S.roof ? [[t("roof_remove"), () => { pushHistory(); S.roof = null; S.dirty3D = true; render2D(); }, "danger"]] : [],
  }, values => {
    const roof = roofFromWalls(S.walls, S.nodes, { ...values, base: roofBase(S.walls) });
    if (!roof) return t("roof_enclose");
    pushHistory(); S.roof = roof; S.dirty3D = true; render2D();
  });
}

/* Stairs: a shape, which way it turns, landing or winders, and a width. The
   design itself is fitted to the jurisdiction's limits for the rise to the
   floor above (js/stair_layout.js autoStair) and stays editable in the item
   inspector. With no storey above it still places (300 cm rise) and says the
   stairwell is cut once a floor is added above. */
function openStairs() {
  const above = floorAbove();
  const pick = (key, label, names) => ({ key, label: stairText(label), value: names[0][0], options: names.map(([value, name]) => [value, stairText(name)]) });
  const ui = proForm({ id: "proStairs", title: stairText("dialogTitle"), submit: stairText("place"),
    hint: above ? stairText("risesTo", { floor: above.name }) : stairText("noFloorAbove"),
    fields: [
      pick("shape", "shape", [["straight", "straight"], ["L", "L"], ["U", "U"]]),
      pick("turn", "turn", [["R", "right"], ["L", "left"]]),
      pick("turnType", "turnsAs", [["landing", "landing"], ["winder", "winder"]]),
      { key: "width", label: stairText("width"), value: DEFAULT_STAIR_WIDTH, length: true, min: 60, max: 400 },
    ],
  }, values => {
    const rise = riseToFloorAbove() || DEFAULT_STAIR_RISE;
    const onPlaced = event => {
      const it = event.detail?.item;
      if (it?.type !== "stairs") return;
      window.removeEventListener("planner-item-created", onPlaced);
      if (!canEditPlan()) return;
      pushHistory();
      applyStairConfig(it, autoStair({
        rise, rules: activeStairCode().rules, preset: values.shape, width: values.width,
        turn: values.turn, turnType: values.turnType, autoRise: !!above,
      }), rise);
      S.dirty3D = true; render2D();
      fillProps();
      if (floorAbove()) window.__runAction?.("slabFromStairs");
    };
    window.addEventListener("planner-item-created", onPlaced);
    import("./ui.js").then(m => m.addFurnItem("stairs"));
  });
  // a straight flight has no turn to describe
  const shape = ui.form.elements.namedItem("shape");
  const showTurn = () => { for (const key of ["turn", "turnType"]) ui.form.elements.namedItem(key).closest(".pro-field").hidden = shape.value === "straight"; };
  shape.addEventListener("change", showTurn); showTurn();
}

function areaSummary() {
  const report = activeFloorArea();
  if (!report.entries.length) { reportDialog(dialogText("areaTitle"), [dialogText("areaNoRooms")]); return; }
  const show = area => (area == null ? "—" : fmtAreaM2(area));
  const total = (key, area) => ({ label: dialogText(key), value: show(area), strong: true });
  const unknown = [...report.entries.map(entry => entry.area), report.indoor, report.outdoor, report.footprint].some(area => area == null);
  reportDialog(dialogText("areaTitle"), [
    ...report.entries.map((entry, i) => ({ label: roomName(entry.key) || `${dialogText("room")} ${i + 1}`, value: show(entry.area) })),
    total("areaIndoor", report.indoor), total("areaOutdoor", report.outdoor), total("areaFootprint", report.footprint),
  ], [
    unknown && "— " + dialogText("areaUnknown"),
    report.entries.some(entry => !entry.type) && dialogText("areaUntyped"),
  ].filter(Boolean).join(" "));
}

// a line of a report: select its piece and draw the plan again
function showItem(item) { select({ kind: "item", ref: item }); render2D(); }
function showSwingConflicts() {
  const pieces = new Map(S.items.map(it => [it.id, it])), lines = new Map();
  for (const issue of checkSwingConflicts()) {
    const item = pieces.get(issue.itemId), owner = pieces.get(issue.ref);
    if (!item) continue;
    lines.set([issue.code, issue.ref, issue.itemId].join("|"), {
      label: `${flabel(item.type)} – ${dialogText(issue.code, { owner: owner ? flabel(owner.type) : "" })}`, value: "",
      run: () => showItem(item),
    });
  }
  const all = [...blockedSliders(), ...lines.values()];
  if (all.length) reportDialog(dialogText("clearTitle"), all, dialogText("layoutHelp"));
  return all.length;
}

function layoutCheck() {
  const rooms = detectRooms();
  if (!rooms.length) { reportDialog(dialogText("layoutTitle"), [dialogText("layoutNoRooms")]); return; }
  let problems = 0;
  const lines = rooms.flatMap((room, i) => {
    const name = roomName(room.key) || `${dialogText("room")} ${i + 1}`;
    // one row per piece and problem, however many partners it has
    const issues = new Map(reportRoomFit(room.key).map(issue => [issue.kind + "|" + issue.itemId, issue]));
    problems += issues.size;
    if (!issues.size) return [{ label: name, value: dialogText("layoutOk") }];
    return [...issues.values()].map(issue => {
      const item = S.items.find(it => it.id === issue.itemId);
      return {
        label: `\u2068${name}\u2069: ${item ? flabel(item.type) + " – " : ""}${dialogText("issue_" + issue.kind)}`, value: "",
        run: item && (() => showItem(item)),
      };
    });
  });
  reportDialog(dialogText("layoutTitle"), lines, problems ? dialogText("layoutHelp") : "");
}

/* Import DXF. The file picker opens here, inside the click (a browser only
   shows a file dialog for a user gesture); the importer and the plan
   recognizer it runs load once a file is chosen. */
function openDxfImport() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".dxf,application/dxf,image/vnd.dxf,image/x-dxf";
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (file) import("./ui_dxf_import.js").then((m) => m.importDxfFile(file));
  }, { once: true });
  input.click();
}

/* PDF plan → walls (js/ui_pdf_plan_import.js): a vector PDF recognized in
   the browser; the picker opens inside the click, as for DXF. */
function openPdfPlanImport() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".pdf,application/pdf";
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (file) import("./ui_pdf_plan_import.js").then((m) => m.importPdfPlanFile(file));
  }, { once: true });
  input.click();
}

export const PRO_ACTIONS = {
  dimension: () => openAnnotation("dimension"),
  note: () => openAnnotation("note"),
  symbols: () => openAnnotation("symbol"),
  section: () => openAnnotation("section"),
  stack: openStack,
  presentation: () => import("./ui_presentation.js").then((m) => m.openPresentation()),
  renovationStart: () => import("./ui_renovation.js").then((m) => m.startRenovation()),
  wallDemolish: () => import("./ui_renovation.js").then((m) => m.demolishSelected()),
  renovationView: () => import("./ui_renovation.js").then((m) => m.nextRenovationView()),
  roof: openRoof,
  stairs: openStairs,
  dxfImport: openDxfImport,
  pdfPlanImport: openPdfPlanImport,
  planTransform: () => import("./ui_plan_transform.js").then((m) => m.openPlanTransform()),
  designOptions: () => import("./ui_design_options.js").then((m) => m.openDesignOptions()),
  modelNewPart: () => import("./modeler/document_menu.js").then((m) => m.newDocument("part")),
  modelNewAssembly: () => import("./modeler/document_menu.js").then((m) => m.newDocument("assembly")),
  modelOpenFile: () => import("./modeler/open_file.js").then((m) => m.pickModelFile()),
  modelRename: () => import("./modeler/document_menu.js").then((m) => m.renameDocument()),
  modelImport: () => import("./ui_import_model.js").then((m) => m.openMeshLibrary()),
  catalogs: () => import("./ui_catalog.js").then((m) => m.openCatalogs()),
  shoppingList: () => import("./ui_catalog.js").then((m) => m.openCatalogs("shop")),
  bulkEdit: () => import("./ui_items_bulk.js").then((m) => m.openItemsBulk()),
  cabRun: openCabRun,
  cabWorktop: openCabWorktop,
  cabSend: openCabSend,
  refdim: () => window.__runAction?.("conRefDim"),
  areaSummary,
  layoutCheck,
  skirting: () => import("./room_finish_commands.js").then((m) => m.openRoomFinish("skirting")),
  cornice: () => import("./room_finish_commands.js").then((m) => m.openRoomFinish("cornice")),
  ceilingDesign: () => import("./room_finish_commands.js").then((m) => m.openRoomFinish("ceiling")),
  wallZones: () => import("./room_finish_commands.js").then((m) => m.openWallZones()),
  projectReport: () => import("./quant/ui_report.js").then((m) => m.openProjectReport()),
  daylightMap: () => import("./quant/plan_daylight.js").then((m) => m.toggleDaylightMap()),
  codeCheck: () => import("./ui_code_check.js").then((m) => m.openCodeCheck()),
  // the construction sheet to the project's regional drafting standard, previewed
  proDrawing: () => import("./ui_pro_drawing.js").then((m) => m.openProDrawing()),
  sheetSvg: () => runPlanExport(m => m.downloadText("home3d-construction-plan.svg", m.toConstructionSVG(), "image/svg+xml")),
  sheetPrint: () => runPlanExport(m => printSheetSVG(m.toConstructionSVG(), t("sheet_floor_plan"))),
  planSvg: () => runPlanExport(m => m.downloadText("home3d-plan.svg", m.toSVG(), "image/svg+xml")),
  dxf: () => runPlanExport(m => m.downloadText("home3d-plan.dxf", m.toDXF(), "application/dxf")),
  ifc: () => runPlanExport(m => m.downloadText("home3d-model.ifc", m.toIFC(), "application/x-step")),
  schedules: () => runPlanExport(m => m.downloadText("home3d-schedules.csv", m.toScheduleCSV(), "text/csv")),
  /* Door, appliance and drawer swings that hit a piece: one line for each piece
     in the way. Returns the count, so the caller can say when there is none. */
  clearances: () => showSwingConflicts(),
  // W12, D7, F13 on the plan; returns whether they are now shown
  partCodes: () => togglePartCodes(),
  // the edit history, which the Round-6 header does not show as a dropdown
  // the desktop layout has a History tab in the left panel; elsewhere a popover
  history: () => showLeftTab("history") || openHistoryPop(),
};

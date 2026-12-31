/* The studio layout's start page, drawn inside #start-screen in place of the
   old card. The old card's buttons still do the work (applyStart in
   js/planner_chrome.js); new here are a room from its inside sizes, one file
   chooser for every kind of plan, and the way into the other two editors. */
import { basisChoice } from "../ui/entry_buttons.js";
import { canEditPlan, S, WALL_T } from "../state.js";
import { t, getLang, onLangChange, setLang } from "../i18n.js";
import { commitRectFromTo, setTool } from "../interaction/mep_tools.js";
import { detectRooms } from "../geometry.js";
import { frameBounds } from "../plan2d.js";
import { displayUnit, fmtLen, fmtAreaM2, fmtSizeText, parseLen, unitLabel } from "../display_units.js";
import { captureFloor } from "../floors.js";
import { loadLocalProject } from "../core/project_store.js";
import { switchEditor } from "../pro_shell.js";
import { startHasKeyboard } from "../start_screen.js";
import { flash } from "../ui.js";
import { el, icon } from "./panel.js";
import { setWallDrawThickness } from "../wall_draw.js";
import { WALL_MIN_THICKNESS, WALL_MAX_THICKNESS } from "../wall_limits.js";
import { planFileKind, roomSize, rectangleSize } from "./first_steps.js";
import { startMsg } from "./start_strings.js";

let screen = null, page = null, hasSave = false;
const START_SIZE = { width: 420, depth: 350 };
let typed = {};

const old = kind => screen.querySelector(`.start-card [data-start="${kind}"]`).click();

async function makeRoom(size) {
  if (!canEditPlan()) return;
  if (await window.__plannerChrome.applyStart("recreate") === false) return;
  // Recreate starts on the inside face, so its node spans are the clear sizes.
  setWallDrawThickness(size.thickness);
  const walls = commitRectFromTo({ x: 0, z: 0 }, { x: size.width, z: size.depth }, { history: false });
  if (walls) typed = {};
  captureFloor();
  setTool("select");
  // room for its dimensions and the next-step strip (a phone has it at the foot)
  frameBounds({ minx: 0, minz: 0, maxx: size.width, maxz: size.depth }, document.body.classList.contains("st-phone") ? 90 : 150);
}

/* Any plan file: a project opens, a DXF or PDF is recognized, and a picture,
   or a PDF without wall lines, goes to calibrated tracing. */
async function bringFile(file) {
  if (!canEditPlan()) return;
  old("skip");
  const kind = planFileKind(file.name, file.type);
  if (!kind) { flash(startMsg("badFile"), "error"); return; }
  if (kind === "project") {
    const input = document.getElementById("importfile"), files = new DataTransfer();
    files.items.add(file);
    input.files = files.files;
    input.dispatchEvent(new Event("change"));
    return;
  }
  const { startFreshDocument, finishDrawingStart } = await import("../planner_chrome.js");
  const fresh = { begin: startFreshDocument, finish: finishDrawingStart, documentKey: S.workspace.documentKey };
  if (kind === "dxf") return (await import("../ui_dxf_import.js")).importDxfFile(file, { fresh });
  let pageNo = 1;
  if (kind === "pdf") {
    const result = await (await import("../ui_pdf_plan_import.js")).importPdfPlanFile(file, { fresh });
    if (result?.status !== "no-walls") return;
    pageNo = result.page;
  }
  (await import("../ui_blueprint_trace.js")).openBlueprintTraceModal(file, { page: pageNo, fresh });
}
function chooseFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".pdf,.png,.jpg,.jpeg,.webp,.dxf,.json,.geojson,application/pdf,image/png,image/jpeg,image/webp,application/json";
  input.addEventListener("change", () => { if (input.files[0]) bringFile(input.files[0]); }, { once: true });
  input.click();
}

function startButton(cls, label, run, glyph) {
  const b = el("button", cls);
  b.type = "button";
  if (glyph) b.append(icon(glyph));
  b.append(el("span", "", label));
  b.addEventListener("click", run);
  return b;
}
function card(id, picture, actions) {
  const box = el("section", "st-start-card"), title = el("h2", "", startMsg(id));
  title.id = "stStart-" + id;
  box.setAttribute("aria-labelledby", title.id);
  const row = el("div", "st-start-actions");
  row.append(...actions);
  const text = el("p", "", startMsg(id + "Text"));
  if (id === "bring") {
    text.dir = page.dir;
    text.replaceChildren(...text.textContent.split(/(PDF|DXF)/).map(part =>
      /^(PDF|DXF)$/.test(part) ? el("bdi", "", part) : part));
  }
  box.append(picture, title, text, row);
  return box;
}
function art(shapes) {
  const box = el("div", "st-start-art");
  box.innerHTML = `<svg viewBox="0 0 240 130" aria-hidden="true" focusable="false">${shapes}</svg>`;
  return box;
}

/* The first picture is the form: a room with its two sizes to type. */
function sizeForm() {
  const form = el("form", "st-start-art st-room-form"), unit = displayUnit("rooms"), unitName = unitLabel("rooms"), fields = {};
  if (typed.unit !== unit) typed = { unit };
  form.id = "stRoomForm";
  form.noValidate = true;
  const basis = basisChoice({ ids: [], centre: () => !!typed.centre, choose: centre => { typed.centre = centre; basis.sync(); update(); } });
  basis.el.className = "st-room-basis";
  basis.el.hidden = false;
  basis.sync();
  const box = el("div", "st-room-box");
  const preview = el("output", "st-room-preview");
  const dimensions = el("div", "st-room-options");
  for (const side of ["width", "depth", "thickness"]) {
    const label = el("label", "st-room-" + side), input = el("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.dir = "ltr";
    input.name = side;
    input.autocomplete = "off";
    input.value = typed[side] ?? fmtLen(START_SIZE[side] ?? WALL_T, { domain: "rooms", suffix: false });
    input.addEventListener("input", () => {
      typed[side] = input.value;
      input.removeAttribute("aria-invalid");
      wrong.hidden = true;
      update();
    });
    input.addEventListener("focus", () => input.select());
    label.append(input, el("bdi", "", unitName));
    fields[side] = input;
    if (side === "thickness") {
      label.prepend(t("wd_thickness"));
      dimensions.append(label);
    } else form.append(label);
  }
  dimensions.append(basis.el, preview);
  function update() {
    for (const side of ["width", "depth"])
      fields[side].setAttribute("aria-label", (typed.centre ? t("cad_" + side) : startMsg(side)) + " (" + unitName + ")");
    fields.thickness.setAttribute("aria-label", t("wd_thickness") + " (" + unitName + ")");
    const thickness = parseLen(fields.thickness.value, "rooms");
    const size = rectangleSize(parseLen(fields.width.value, "rooms"), parseLen(fields.depth.value, "rooms"), thickness, typed.centre);
    preview.textContent = size ? t("rect_preview", {
      inside: fmtSizeText(size.insideWidth, size.insideDepth),
      outside: fmtSizeText(size.outsideWidth, size.outsideDepth),
      area: fmtAreaM2(size.area)
    }) : "";
    // the drawing keeps the typed proportions, within what the card can hold
    if (size) box.style = "--room-k:" + Math.min(3, Math.max(0.35, size.insideWidth / size.insideDepth)).toFixed(3);
    return size && {...size, thickness};
  }
  update();
  const wrong = el("p", "st-room-wrong", startMsg("badSize"));
  wrong.hidden = true;
  wrong.setAttribute("role", "alert");
  form.append(box, dimensions, wrong);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (unit !== displayUnit("rooms")) {
      draw();
      page.querySelector(".st-room-form input:enabled")?.focus();
      return;
    }
    const size = update();
    const valid = size && roomSize(String(size.insideWidth), String(size.insideDepth), "cm");
    const thickness = parseLen(fields.thickness.value, "rooms");
    const badThickness = !(thickness >= WALL_MIN_THICKNESS && thickness <= WALL_MAX_THICKNESS);
    const bad = badThickness ? "thickness" : valid?.bad || (!size && roomSize(fields.width.value, fields.depth.value, unit).bad);
    if (bad || !size) {
      const input = fields[bad || "width"];
      input.setAttribute("aria-invalid", "true");
      input.focus();
      wrong.textContent = badThickness ? t("wd_thickLimits", {min:fmtLen(WALL_MIN_THICKNESS),max:fmtLen(WALL_MAX_THICKNESS)}) : startMsg("badSize");
      wrong.hidden = false;
      return;
    }
    makeRoom({...valid, thickness});
  });
  return form;
}

function carryOn() {
  const rows = [];
  if (S.walls.length) {
    const n = detectRooms().length;
    rows.push([S.workspace?.name || startMsg("current"), n === 1 ? startMsg("room1") : startMsg("rooms", { n }), () => old("skip")]);
  }
  if (hasSave && canEditPlan()) rows.push([startMsg("saved"), "", () => old("saved")]);
  if (!rows.length) return null;
  const box = el("section", "st-start-go"), list = el("div", "st-start-rows");
  for (const [name, note, run] of rows) {
    const b = startButton("", name, run);
    b.append(el("small", "", note), icon("ph-arrow-right"));
    list.append(b);
  }
  box.append(el("h2", "", startMsg("carryOn")), list);
  return box;
}

function draw() {
  const he = getLang() === "he";
  page.replaceChildren();
  page.dir = he ? "rtl" : "ltr";
  const head = el("header", "st-start-head"), title = el("h1", "", startMsg("title")), langs = el("div", "st-start-lang"); title.tabIndex = -1;
  title.id = "stStartTitle";
  langs.setAttribute("role", "group");
  langs.setAttribute("aria-label", startMsg("language"));
  for (const [id, name] of [["en", "English"], ["he", "עברית"]]) {
    const b = startButton("", name, async () => {
      await setLang(id);
      if (startHasKeyboard(screen)) page.querySelector('.st-start-lang [aria-pressed="true"]')?.focus();
    });
    b.lang = id;
    b.setAttribute("aria-pressed", String(he === (id === "he")));
    langs.append(b);
  }
  const close = startButton("st-start-close", startMsg("carryOn"), () => old("skip"), "ph-x");
  close.setAttribute("aria-label", startMsg("current"));
  head.append(title, langs, close);
  const make = startButton("primary", startMsg("makeRoom"), () => {});
  make.type = "submit";
  make.setAttribute("form", "stRoomForm");
  const cards = el("div", "st-start-cards");
  cards.append(
    card("draw", sizeForm(), [make, startButton("", startMsg("freehand"), () => old("blank"))]),
    card("bring", art('<path class="sa-sheet" d="M52 12H170L190 32V118H52Z"/><path class="sa-ref" d="M72 32H168V102H72ZM122 32V102M122 68H168"/><path class="sa-wall" d="M72 102V32H122V68"/><circle class="sa-dot" cx="122" cy="68" r="4"/>'), [startButton("primary", startMsg("chooseFile"), chooseFile)]),
    card("suggest", art('<path class="sa-wall" d="M20 34H76V96H20ZM20 66H76M48 66V96"/><path class="sa-fill" d="M92 34H148V96H92Z"/><path class="sa-wall" d="M92 34H148V96H92ZM118 34V66M92 66H148"/><path class="sa-wall" d="M164 34H220V96H164ZM196 34V96M196 62H220"/>'), [startButton("primary", startMsg("chooseRooms"), () => old("generate"))]),
  );
  const more = el("div", "st-start-more");
  more.append(
    startButton("", startMsg("sample"), () => old("showcase"), "ph-house-line"),
    startButton("", startMsg("flat"), () => old("demo"), "ph-armchair"),
    startButton("", startMsg("cabinet"), () => { old("skip"); switchEditor("cab"); }, "ph-lockers"),
    startButton("", startMsg("part"), () => { old("skip"); switchEditor("model"); }, "ph-cube"),
  );
  const inner = el("div", "st-start-in"), go = carryOn();
  inner.append(head);
  if (!canEditPlan()) {
    inner.append(el("p", "", startMsg("viewer")));
    for (const control of cards.querySelectorAll("button, input")) control.disabled = true;
    for (const b of [...more.children].slice(0, 2)) b.disabled = true;
  }
  inner.append(cards, more);
  if (go) inner.append(go);
  page.append(inner);
}

function opened() {
  if (screen.hidden || !document.body.matches(".studio, .st-phone")) return;
  draw();
  requestAnimationFrame(() => {
    if (!startHasKeyboard(screen) || !document.body.matches(".studio, .st-phone")) return;
    // on a phone a focused field would open the keyboard over the choices
    const first = document.body.classList.contains("st-phone") ? page.querySelector("h1") : page.querySelector(".st-room-form input:enabled") || page.querySelector(".st-start-close");
    first?.focus({ preventScroll: true });
  });
  loadLocalProject().then(raw => {
    if (!!raw === hasSave || screen.hidden) return;
    hasSave = !!raw;
    const previous = page.querySelector(".st-start-go"), next = carryOn();
    if (previous && next) previous.replaceWith(next);
    else if (previous) previous.remove();
    else if (next) page.querySelector(".st-start-in").append(next);
  }, () => {});
}

export function initStartPage() {
  if (page) return opened();
  screen = document.getElementById("start-screen");
  if (!screen) return;
  page = el("div", "st-start");
  page.setAttribute("role", "dialog");
  page.setAttribute("aria-modal", "true");
  page.setAttribute("aria-labelledby", "stStartTitle");
  screen.append(page);
  new MutationObserver(opened).observe(screen, { attributes: true, attributeFilter: ["hidden"] });
  onLangChange(() => { if (!screen.hidden && document.body.matches(".studio, .st-phone")) draw(); });
  opened();
}

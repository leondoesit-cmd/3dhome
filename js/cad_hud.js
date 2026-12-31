/* CAD heads-up layer for the 2D plan: the status bar along the bottom edge and
   the typed length/angle entry that turns the wall tool into a precision
   instrument.

   The bar answers the three questions a drafting tool must never make you
   guess: where is the cursor, what am I about to draw, and which snap just
   moved my point. The three aid chips are the off switches for the snapping —
   without them a precise-but-unaligned point simply is not drawable.

   Its own module rather than more markup in index.html because the whole
   thing is generated: the chips come from one TOGGLES table that also fixes
   their key bindings, so a new aid is one entry, not four edits. */
import { prepareRoomCreate, roomDraftBounds, roomRequest } from "./commands/room_create.js";
import { conLabelText } from "./wall_constraints.js";
import { S, fin } from "./state.js";
import { plan, wx, wz, render2D, segBearing, onAfterRender } from "./plan2d.js";
import { wallPoint, wallPointPolar, rectPointTyped } from "./interaction.js";
import { roomCreateEnvironment, roomRefusalText } from "./interaction/mep_tools.js";
import { wallClearLength, pendingCuts } from "./geometry.js";
import { t, tTouch } from "./i18n.js";
import { selectionReadout } from "./cad_hud_readout.js";
import { wallRunForLength, previousRunAngle, resolveWallDrawDefaults, previewMetrics, touchDrawing, currentDrawDirLock } from "./wall_draw.js";
import { displayUnit, fmtLen, fmtAreaM2, fmtSizeText, parseLen } from "./display_units.js";
import { inferDomainFromTool } from "./unit_settings.js";
import { ensurePointsVisible } from "./plan_view.js";
import { drawEndField, drawRefusal } from "./ui/draw_end_field.js";
import { basisChoice, entryActions } from "./ui/entry_buttons.js";
import { rectangleSize } from "./studio_shell/first_steps.js";
import { wallLocationOffset } from "./wall_types.js";
import { wallThicknessField } from "./ui/wall_thickness_field.js";
import { flash } from "./ui.js";

function hudUnit(domain) {
  return displayUnit(domain || (S.tool ? inferDomainFromTool(S.tool) : "plan"));
}

function hudLength(text, domain) {
  var dom = domain || (S.tool ? inferDomainFromTool(S.tool) : "plan");
  return parseLen(text, dom);
}

function hudFmt(cm, options) {
  var opts = typeof options === "string" ? { domain: options } : (options || {});
  var dom = opts.domain || (S.tool ? inferDomainFromTool(S.tool) : "plan");
  return fmtLen(cm, Object.assign({ domain: dom }, opts));
}

var bar = null,
  elCoord = null,
  elMain = null,
  elName = null,
  elDetail = null,
  elProps = null,
  elSnap = null,
  entry = null,
  basis = null,
  actions = null,
  onCentre = false,
  inLen = null,
  inAng = null,
  entryAngleBase = null,
  inOff = null,
  labOff = null,
  thick = null,
  ends = null,
  targetSelect = null,
  tune = null,
  tuneRange = null;

// last cursor position in world cm, for the coordinate readout
var curX = null,
  curZ = null;

var TOGGLES = [
  { key: "osnap", label: "cad_osnap", kbd: "F3" },
  { key: "ortho", label: "cad_ortho", kbd: "F8" },
  { key: "gsnap", label: "cad_grid", kbd: "F9" },
];
/* The six drafting snaps. Most are performed by snapPoint(); wall symmetry is
   performed by the whole-wall drag because it needs both endpoints at once.
   They used to hide behind the
   single OSNAP chip, which meant the only cure for one snap being too grabby
   was to lose all of them — the usual reason a wall ends up drawn by hand and
   then nudged. Each one is listed with the kind key that gates it. */
var KINDS = [
  { key: "corner", label: "snapk_corner" },
  { key: "marker", label: "snapk_marker" },
  { key: "midpoint", label: "snapk_midpoint" },
  { key: "onwall", label: "snapk_onwall" },
  { key: "item", label: "snapk_item" },
  { key: "perpendicular", label: "snapk_perpendicular" },
  { key: "intersection", label: "snapk_intersection" },
  { key: "extension", label: "snapk_extension" },
  { key: "bisector", label: "snapk_bisector" },
  { key: "inc", label: "snapk_inc" },
  { key: "walldir", label: "snapk_walldir" },
  { key: "align", label: "snapk_align" },
  { key: "symmetry", label: "snapk_symmetry" },
];
var PREFS = "home3d_cadaids";

/* Shift + letter forces one snap kind for the next click. Letters chosen to
   match the words, not the internal keys: E for endpoint, M for midpoint,
   I for intersection, P for perpendicular, R for reference point, F for
   furniture, N for "on" a wall (nearest, as every CAD calls it). */
var SNAP_HOTKEY = {
  e: "corner",
  r: "marker",
  m: "midpoint",
  i: "intersection",
  p: "perpendicular",
  f: "item",
  n: "onwall",
  x: "extension",
};

/* Typing in a field must never be read as a drafting shortcut. */
function isTypingField(el) {
  if (!el) return false;
  var tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
}

var SNAP_LABEL = {
  corner: "snap_corner",
  marker: "snap_marker",
  midpoint: "snap_midpoint",
  itemCorner: "snap_item",
  wall: "snap_wall",
  jamb: "snap_jamb",
  openingBlocked: "snap_opening_blocked",
  // the override chips are named by their PREFERENCE key, which differs from
  // the candidate kind for the two that read better in the user's words
  onwall: "snap_wall",
  item: "snap_item",
  perpendicular: "snap_perpendicular",
  intersection: "snap_intersection",
  extension: "snap_extension",
  bisector: "snap_bisector",
  angle: "snap_angle",
  ortho: "snap_ortho",
  align: "snap_align",
  grid: "snap_grid",
  free: "snap_free",
  close: "snap_close",
  hit: "snap_hit",
};

export function initCadHud() {
  var host = document.getElementById("view-2d");
  if (!host || bar) return;
  restorePrefs();

  bar = document.createElement("div");
  bar.id = "cad-status";
  bar.innerHTML =
    '<span class="cad-coord" id="cadCoord"></span>' +
    '<span class="cad-main" id="cadMain"><strong id="cadName"></strong><span id="cadDetail"></span></span>' +
    '<button type="button" class="cad-selection-props" id="cadSelectionProps" hidden>' +
    '<i class="ph ph-sliders-horizontal"></i><span></span></button>' +
    '<span class="cad-snap" id="cadSnap"></span>' +
    '<label class="cad-target"><span id="cadTargetLabel"></span><select id="cadTarget">' +
    '<option value="nearest"></option><option value="object"></option>' +
    '<option value="wall"></option><option value="manual"></option></select></label>' +
    '<span class="cad-toggles" id="cadToggles"></span>' +
    '<button type="button" class="cad-chip cad-tune-btn" id="cadTuneBtn">' +
    '<i class="ph ph-sliders-horizontal"></i><span class="t"></span></button>';
  host.appendChild(bar);
  elCoord = bar.querySelector("#cadCoord");
  elMain = bar.querySelector("#cadMain");
  elName = bar.querySelector("#cadName");
  elDetail = bar.querySelector("#cadDetail");
  elProps = bar.querySelector("#cadSelectionProps");
  elSnap = bar.querySelector("#cadSnap");
  elProps.addEventListener("click", function (e) {
    e.preventDefault();
    e.stopPropagation();
    var props = document.querySelector('#mobile-nav [data-mnav="props"]');
    if (props) props.click();
  });
  targetSelect = bar.querySelector("#cadTarget");
  targetSelect.value = S.measureTarget || "nearest";
  targetSelect.addEventListener("change", function () {
    S.measureTarget = targetSelect.value;
    if (S.measureTarget !== "manual") S.measureWalls = [];
    render2D();
  });

  var tw = bar.querySelector("#cadToggles");
  TOGGLES.forEach(function (tg) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "cad-chip";
    b.dataset.aid = tg.key;
    b.innerHTML = '<span class="t"></span><kbd>' + tg.kbd + "</kbd>";
    b.addEventListener("click", function () {
      toggleAid(tg.key);
    });
    tw.appendChild(b);
  });

  entry = document.createElement("div");
  entry.id = "cad-entry";
  entry.className = "typed-entry";
  entry.hidden = true;
  entry.innerHTML =
    '<label><span class="cad-e-lab"></span>' +
    '<input id="cadLen" type="text" inputmode="decimal" autocomplete="off"></label>' +
    '<label><span class="cad-e-lab"></span>' +
    '<input id="cadAng" type="text" inputmode="decimal" autocomplete="off"></label>' +
    '<label id="cadOffLab"><span class="cad-e-lab"></span>' +
    '<input id="cadOff" type="text" inputmode="decimal" autocomplete="off"></label>' +
    '<span class="cad-e-read" role="status" hidden></span><span class="cad-e-hint"></span>';
  thick = wallThicknessField({ redraw: previewFromEntry, refuse: text => flash(text, "error") });
  window.addEventListener("planner-draw-defaults", refreshRoomPreview);
  entry.querySelectorAll("label")[1].after(thick.label);
  thick.input.addEventListener("keydown", entryKey);
  basis = basisChoice({ centre: centreEntry, choose: centre => {
    onCentre = centre;
    labelRectangle();
    previewFromEntry();
  } });
  thick.label.after(basis.el);
  actions = entryActions({
    accept: () => entryKey({ key: "Enter", preventDefault() {}, stopPropagation() {} }),
    cancel: () => {
      closeEntry();
      if (S.rectDraft) S.rectDraft = S.previewPt = null; // a first corner alone is nothing to keep
      render2D();
    }
  });
  for (const b of [...basis.buttons, ...actions.buttons]) b.addEventListener("keydown", e => {
    if (e.key === "Tab" || e.key === "Escape") entryKey(e);
  });
  ends = drawEndField({ redraw: previewFromEntry, keydown: entryKey });
  entry.querySelector(".cad-e-read").after(ends.el);
  entry.append(actions.el);
  host.appendChild(entry);
  inLen = entry.querySelector("#cadLen");
  inAng = entry.querySelector("#cadAng");
  inOff = entry.querySelector("#cadOff");
  labOff = entry.querySelector("#cadOffLab");
  [inLen, inAng, inOff].forEach(function (inp) {
    inp.addEventListener("input", function () {
      if (rectValues) rectValues.text[inp === inLen ? 0 : 1] = null;
      ends.clear(); // a typed length or angle takes the end back from X and Z
      previewFromEntry();
    });
    inp.addEventListener("keydown", entryKey);
  });

  /* The bar tracks the pointer itself instead of piggy-backing on S.hoverPt:
     that field is only filled while the select tool is idle, and a coordinate
     readout that goes blank the moment you pick up a tool is worse than none. */
  plan.addEventListener(
    "pointermove",
    function (e) {
      // wx/wz are plan-frame; in an elevation they would report a plausible
      // but meaningless pair, which is worse than reporting nothing
      if (S.viewAxis && S.viewAxis !== "top") {
        curX = curZ = null;
      } else {
        curX = wx(e.offsetX, e.offsetY);
        curZ = wz(e.offsetX, e.offsetY);
      }
      updateCadHud();
    },
    { passive: true },
  );
  plan.addEventListener("pointerleave", function () {
    curX = curZ = null;
    updateCadHud();
  });
  // and once per painted frame, so the bar and the rubber-band label can never
  // disagree (interaction's own pointermove is throttled)
  onAfterRender(updateCadHud);
  window.addEventListener("planner-selection", updateCadHud);
  // an Inspector edit (size, name…) in any view, 3D and Dollhouse included
  window.addEventListener("planner-props", updateCadHud);
  window.addEventListener("planner-place", updateCadHud);
  window.addEventListener("planner-units", applyLangLabels);

  window.addEventListener("keydown", function (e) {
    var k = e.key;
    if (k === "F3" || k === "F8" || k === "F9") {
      e.preventDefault();
      toggleAid(k === "F3" ? "osnap" : k === "F8" ? "ortho" : "gsnap");
      return;
    }
    /* Tab steps to the next-ranked snap under the cursor. The ranking in
       snapPoint() is right far more often than not, but "far more often" is
       not "always", and the cure for one wrong latch must not be a settings
       popover that then stays wrong for every click afterwards. Ignored while
       the typed length/angle entry owns Tab. */
    if (k === "Tab" && !S.numEntry && !isTypingField(e.target)) {
      if (!S.snapAlts || S.snapAlts.length < 2) return;
      e.preventDefault();
      S.snapCycle = (Number(S.snapCycle) || 0) + 1;
      render2D();
      return;
    }
    /* Shift+key forces a single snap kind for the next click only — the
       one-point override every drafting package has. */
    if (e.shiftKey && !isTypingField(e.target)) {
      var only = SNAP_HOTKEY[k.toLowerCase()];
      if (!only) return;
      e.preventDefault();
      S.snapOnly = S.snapOnly === only ? null : only;
      render2D();
    }
  });

  buildTune(host);

  applyLangLabels();
  updateCadHud();
}

/* ---- snap tuning popover ------------------------------------------------
   Deliberately a popover and not six more chips in the bar: the bar has to
   stay readable at phone width, and these are settings you reach for once and
   then forget, unlike the three aids that get toggled mid-draw. */
function buildTune(host) {
  tune = document.createElement("div");
  tune.id = "cad-tune";
  tune.hidden = true;
  var html =
    '<div class="cad-tune-h"><span class="cad-tune-t"></span>' +
    '<button type="button" class="cad-tune-x" id="cadTuneX">&times;</button></div>' +
    '<label class="cad-tune-str"><span class="cad-tune-lab"></span>' +
    '<input id="cadTuneRange" type="range" min="0.25" max="2" step="0.05">' +
    '<b id="cadTuneVal"></b></label>' +
    '<div class="cad-tune-hint"></div><div class="cad-tune-kinds">';
  KINDS.forEach(function (kd) {
    html +=
      '<label class="cad-tune-k"><input type="checkbox" data-kind="' +
      kd.key +
      '"><span></span></label>';
  });
  html +=
    '</div><button type="button" class="cad-tune-reset" id="cadTuneReset"></button>';
  tune.innerHTML = html;
  host.appendChild(tune);
  tuneRange = tune.querySelector("#cadTuneRange");

  tuneRange.addEventListener("input", function () {
    S.snapStrength = parseFloat(tuneRange.value);
    savePrefs();
    syncTune();
    render2D();
  });
  tune.querySelectorAll("[data-kind]").forEach(function (cb) {
    cb.addEventListener("change", function () {
      if (!S.snapKinds) S.snapKinds = {};
      S.snapKinds[cb.dataset.kind] = cb.checked;
      savePrefs();
      syncTune();
      render2D();
    });
  });
  tune.querySelector("#cadTuneReset").addEventListener("click", function () {
    S.snapStrength = 1;
    S.snapKinds = {
      corner: true,
      midpoint: true,
      onwall: true,
      perpendicular: true,
      intersection: true,
      extension: true,
      bisector: true,
      inc: true,
      walldir: true,
      align: true,
      symmetry: true,
    };
    savePrefs();
    syncTune();
    render2D();
  });
  tune.querySelector("#cadTuneX").addEventListener("click", function () {
    tune.hidden = true;
  });
  bar.querySelector("#cadTuneBtn").addEventListener("click", function (e) {
    e.stopPropagation();
    tune.hidden = !tune.hidden;
    if (!tune.hidden) syncTune();
  });
  // clicking anywhere else closes it — a settings panel left open over the
  // plan is one more thing covering the drawing
  document.addEventListener("pointerdown", function (e) {
    if (!tune || tune.hidden) return;
    if (tune.contains(e.target) || e.target.closest("#cadTuneBtn") || e.target.closest('.pt-panel[data-panel="tune"]')) return;
    tune.hidden = true;
  });
}

// mirror S into the popover's controls (and the chip's own on/off look)
function syncTune() {
  if (!tune) return;
  var mul = fin(S.snapStrength) ? S.snapStrength : 1;
  tuneRange.value = String(mul);
  tune.querySelector("#cadTuneVal").textContent = Math.round(mul * 100) + "%";
  var off = 0;
  tune.querySelectorAll("[data-kind]").forEach(function (cb) {
    var on = !S.snapKinds || S.snapKinds[cb.dataset.kind] !== false;
    cb.checked = on;
    if (!on) off++;
  });
  var btn = bar.querySelector("#cadTuneBtn");
  // the chip reports at a glance that snapping is no longer at its defaults,
  // so a plan that "won't snap" is never a mystery
  var tuned = off > 0 || Math.abs(mul - 1) > 0.001;
  btn.classList.toggle("tuned", tuned);
  btn.querySelector(".t").textContent = tuned ? Math.round(mul * 100) + "%" : "";
}

/* ---- drafting aids ---- */
function restorePrefs() {
  try {
    var p = JSON.parse(localStorage.getItem(PREFS) || "null");
    if (p && typeof p === "object")
      TOGGLES.forEach(function (tg) {
        if (typeof p[tg.key] === "boolean") S[tg.key] = p[tg.key];
      });
    if (p && fin(p.snapStrength)) S.snapStrength = p.snapStrength;
    if (p && p.snapKinds && typeof p.snapKinds === "object")
      KINDS.forEach(function (kd) {
        if (typeof p.snapKinds[kd.key] === "boolean")
          S.snapKinds[kd.key] = p.snapKinds[kd.key];
      });
  } catch (err) {
    /* corrupt prefs are not worth a broken editor — defaults stand */
  }
}
function savePrefs() {
  try {
    var p = {};
    TOGGLES.forEach(function (tg) {
      p[tg.key] = !!S[tg.key];
    });
    p.snapStrength = fin(S.snapStrength) ? S.snapStrength : 1;
    p.snapKinds = {};
    KINDS.forEach(function (kd) {
      p.snapKinds[kd.key] = !S.snapKinds || S.snapKinds[kd.key] !== false;
    });
    localStorage.setItem(PREFS, JSON.stringify(p));
  } catch (err) {}
}
export function toggleAid(key) {
  S[key] = !S[key];
  savePrefs();
  updateCadHud();
  render2D();
}

/* ---- readout ---- */
// last written strings — this runs once per rendered frame during a drag, and
// a needless textContent write there costs a layout on every one of them
var lastCoord = null,
  lastMain = null,
  lastSnap = null,
  lastAids = null;

function setText(el, s, prev) {
  if (s === prev) return prev;
  el.textContent = s;
  return s;
}

export function updateCadHud() {
  if (!bar) return;
  var unit = hudUnit("plan");
  var unitLabel = t("guide_unit_" + unit);
  var noCoord = curX == null || !fin(curX);
  // a lone dash read as a stray glyph in the bottom bar: no pointer, no readout
  if (elCoord.classList.contains("is-empty") !== noCoord) elCoord.classList.toggle("is-empty", noCoord);
  lastCoord = setText(
    elCoord,
    noCoord
      ? "—"
      : "X " + hudFmt(curX, { suffix: false, domain: "plan" }) + "   Z " + hudFmt(curZ, { suffix: false, domain: "plan" }) +
        (unit === "ft" ? "" : "  " + unitLabel),
    lastCoord,
  );

  // middle: what the current gesture is about to produce
  var main = "", selectionName = "", selectionDetail = "";
  /* A finger reads the length off the card that rides the draw point; printing
     it up here too put the same three numbers on screen twice. */
  if (touchDrawing()) main = "";
  else if (S.placeType) {
    main = tTouch("hint_tool_place");
  } else if (S.tool === "wall" && S.drawing && S.drawFrom != null && S.previewPt) {
    var a = (S.drawLanding || S.nodes[S.drawFrom]);
    if (a) {
      // interior span, matching the rubber-band label in the plan
      var len = Math.max(
        0,
        Math.hypot(S.previewPt.x - a.x, S.previewPt.z - a.z) -
          (S.interiorDims !== false ? pendingCuts(S.drawFrom, S.previewPt) : 0),
      );
      var metrics = previewMetrics(S.drawFrom, S.previewPt);
      var turn = metrics && metrics.hasPrev
        ? ((metrics.turn * 180) / Math.PI)
        : segBearing(a, S.previewPt);
      var turnTxt = metrics && metrics.hasPrev
        ? t("cad_turn") + " " + (turn > 0 ? "+" : "") + Math.round(turn) + "°"
        : "∠ " + Math.round(turn) + "°";
      main = t("cad_len") + " " + hudFmt(len) + "   " + turnTxt;
      if (metrics && metrics.parallel)
        main += "   " + t("cad_off") + " " + hudFmt(metrics.parallel.abs);
    }
  } else if (S.tool === "walloffset") {
    var od = S.offsetDraft;
    main = tTouch("hint_tool_offset") + (od ? " · " + hudFmt(od.dist) : "");
  } else if (S.tool === "wall") {
    main = tTouch("hint_tool_wall");
  } else if (S.tool === "rect") {
    main = tTouch(S.rectDraft ? "hint_tool_rect_next" : "hint_tool_rect");
  } else if (S.tool === "roomstamp") {
    /* The armed preset and what the ghost is about to do to the plan are the
       two things the pointer cannot tell you on its own. */
    var rg = S.roomGhost;
    main = rg && rg.blocked ? t("rp_overlapShort")
      : rg && rg.dock ? tTouch(rg.dock.mode === "corridor" ? "hint_tool_roomstamp_corr"
        : rg.dock.mode === "insert" ? "hint_tool_roomstamp_insert" : "hint_tool_roomstamp_dock")
      : tTouch("hint_tool_roomstamp");
  } else if (S.tool === "slabvoid") {
    main = tTouch("hint_tool_slabvoid");
  } else if (S.tool === "door" || S.tool === "window" || S.tool === "passage") {
    main = tTouch("hint_tool_opening");
  } else if (S.tool === "wallbite") {
    var bd = S.biteDraft;
    main = bd
      ? t("cad_len") + " " + hudFmt(Math.abs(bd.s1 - bd.s0))
      : tTouch("hint_tool_wallbite");
  } else if (S.tool === "wallbreak") {
    main = tTouch("hint_tool_break");
  } else if (S.tool === "walljoin") {
    main = tTouch("hint_tool_join");
  } else if (S.tool === "wallreverse") {
    main = tTouch("hint_tool_reverse");
  } else if (S.tool === "wallpaint") {
    main = tTouch("hint_tool_paint");
  } else if (S.tool === "erase") {
    main = tTouch("hint_tool_erase");
  } else if (S.sel) {
    var ro = selectionReadout(S.sel, function (cm, domain) { return hudFmt(cm, { domain: domain }); }, wallLen);
    selectionName = ro.name;
    selectionDetail = ro.detail;
  }
  main = selectionName ? selectionName + (selectionDetail ? " · " + selectionDetail : "") : main;
  lastMain = setText(elName, selectionName || main, lastMain);
  setText(elDetail, selectionName ? selectionDetail : "", elDetail.textContent);
  elMain.classList.toggle("is-selection", !!selectionName);
  if (elProps.hidden !== !selectionName) elProps.hidden = !selectionName;
  if (selectionName) {
    var propsLabel = t("m_a_props");
    const caption = elProps.querySelector("span");
    setText(caption, propsLabel, caption.textContent);
    const name = propsLabel + ": " + selectionName;
    if (elProps.getAttribute("aria-label") !== name) elProps.setAttribute("aria-label", name);
  }
  /* On a phone this bar is reduced to the instruction alone (css: the chips it
     used to carry moved into the mobile shell's contextual row). An empty
     instruction there would leave a blank band across the top of the plan, so
     say nothing by being nothing. */
  bar.classList.toggle("cad-quiet", !main);

  var si = S.snapInfo,
    live = S.tool === "wall" || S.tool === "arcwall" || S.tool === "rect" ||
      S.tool === "slabvoid" ||
      S.tool === "walloffset" || S.tool === "point" || S.action === "node" || S.action === "marker";
  var snapTxt = si && live
    ? (S.action === "node" && si.type === "corner" ? t("snap_join") : t(SNAP_LABEL[si.type] || "snap_grid"))
    : "";
  /* Say what else is under the cursor, and say when a kind has been forced.
     A ranked snap that picks the wrong candidate is only fixable if the user
     can see there WAS another candidate — otherwise the pick reads as the
     editor being wrong rather than as one of several readings. */
  if (snapTxt && S.snapOnly) snapTxt = t("snap_only", { k: t(SNAP_LABEL[S.snapOnly] || S.snapOnly) });
  else if (snapTxt && si && si.alts > 1) snapTxt += " · " + t("snap_alts", { n: si.alts });
  lastSnap = setText(elSnap, snapTxt, lastSnap);
  elSnap.classList.toggle(
    "on",
    !!(si && live && ["corner", "marker", "midpoint", "wall", "itemCorner", "perpendicular",
      "intersection", "extension", "bisector", "close", "hit", "jamb"].indexOf(si.type) !== -1),
  );

  var aids = TOGGLES.map(function (tg) {
    return S[tg.key] ? 1 : 0;
  }).join("");
  if (aids !== lastAids) {
    lastAids = aids;
    TOGGLES.forEach(function (tg) {
      var b = bar.querySelector('[data-aid="' + tg.key + '"]');
      if (!b) return;
      b.classList.toggle("on", !!S[tg.key]);
      b.setAttribute("aria-pressed", S[tg.key] ? "true" : "false");
    });
  }
}

function wallLen(w) {
  var a = S.nodes[w.a],
    b = S.nodes[w.b];
  if (!a || !b) return 0;
  return S.interiorDims !== false
    ? wallClearLength(w)
    : Math.hypot(b.x - a.x, b.z - a.z);
}

// re-label after a language switch (main.js onLangChange). Every memoised
// string is invalidated here, or the bar would keep the old language's text.
export function applyLangLabels() {
  if (!bar) return;
  TOGGLES.forEach(function (tg) {
    var b = bar.querySelector('[data-aid="' + tg.key + '"]');
    if (!b) return;
    b.querySelector(".t").textContent = t(tg.label);
    b.title = t(tg.label) + " · " + tg.kbd;
  });
  var tb = bar.querySelector("#cadTuneBtn");
  if (tb) tb.title = t("cad_tune");
  if (tune) {
    tune.querySelector(".cad-tune-t").textContent = t("cad_tune");
    tune.querySelector(".cad-tune-lab").textContent = t("cad_tune_str");
    tune.querySelector(".cad-tune-hint").textContent = t("cad_tune_hint");
    tune.querySelector(".cad-tune-reset").textContent = t("cad_tune_reset");
    KINDS.forEach(function (kd) {
      var cb = tune.querySelector('[data-kind="' + kd.key + '"]');
      if (cb) cb.nextElementSibling.textContent = t(kd.label);
    });
    syncTune();
  }
  bar.querySelector("#cadTargetLabel").textContent = t("cad_measure_to");
  var opts = targetSelect.options;
  opts[0].textContent = t("cad_target_nearest");
  opts[1].textContent = t("cad_target_object");
  opts[2].textContent = t("cad_target_wall");
  opts[3].textContent = t("cad_target_manual");
  targetSelect.title = t("cad_target_hint");
  var labs = entry.querySelectorAll(".cad-e-lab");
  var unitLabel = t("guide_unit_" + hudUnit());
  labs[0].textContent = t("cad_len") + " (" + unitLabel + ")";
  labs[1].textContent = t("cad_ang") + " (°)";
  if (!entry.hidden && rectDrafting()) {
    labelRectangle();
    if (rectValues?.unit !== hudUnit()) {
      for (const [field,cm] of rectValues?.fields || []) {
        if (fin(cm)) field.value = hudFmt(cm, {suffix:false});
      }
      if (rectValues) rectValues.text = rectValues.fields.map(([field])=>field.value);
      previewFromEntry();
    } else rectFromEntry();
  }
  if (labs[2]) labs[2].textContent = t("cad_off") + " (" + unitLabel + ")";
  entry.querySelector(".cad-e-hint").textContent = t("cad_entry_hint");
  /* Rewrite a bare number from the live rubber-band, not by re-parsing the
     box: "884" typed in centimetres must not become 884 feet when Project
     units change mid-entry. */
  if (!entry.hidden && inLen && S.drawing && S.drawFrom != null && S.previewPt) {
    var origin = (S.drawLanding || S.nodes[S.drawFrom]);
    if (origin) {
      var run = Math.hypot(S.previewPt.x - origin.x, S.previewPt.z - origin.z);
      var cuts = S.interiorDims !== false ? pendingCuts(S.drawFrom, S.previewPt) : 0;
      var shown = ends.end()?.length ?? Math.max(0, run - cuts);
      if (shown > 0 && fin(hudLength(inLen.value))) inLen.value = hudFmt(shown, { suffix: false });
    }
  }
  lastCoord = lastMain = lastSnap = lastAids = null;
  updateCadHud();
}

/* ---- typed precision entry ----------------------------------------------
   The point of the whole module. A plan editor that can only draw where the
   mouse happens to land is a sketching toy; typing "360 Tab 90 Enter" is how
   an actual room gets built. Opening on the first digit keeps it invisible
   until wanted, and because the field takes focus the plan's own 1-6 tool
   shortcuts stop firing on their own (interaction.js bails on INPUT). */
export function openEntry(seed) {
  if (!entry) return false;
  thick.sync();
  thick.label.hidden = ends.el.hidden = !thick.isFor(S.tool);
  basis.el.hidden = S.tool !== "rect" || !S.rectDraft;
  onCentre = false;
  if (!basis.el.hidden) thick.label.hidden = false;
  ends.clear();
  ends.label();
  readAxis(0, 0);
  if (S.tool === "walloffset") {
    entry.hidden = false;
    inLen.parentElement.hidden = true;
    inAng.parentElement.hidden = true;
    if (labOff) labOff.hidden = false;
    inOff.value = seed || hudFmt((S.offsetDraft && S.offsetDraft.dist) || resolveWallDrawDefaults().offsetDist, { suffix: false });
    positionEntry();
    syncActions();
    inOff.focus();
    inOff.setSelectionRange(0, inOff.value.length);
    return true;
  }
  var labs = entry.querySelectorAll(".cad-e-lab");
  var unitLabel = t("guide_unit_" + hudUnit());
  if (rectDrafting()) {
    /* Rectangle: width, then depth, in the same two boxes. Depth seeds from
       the rubber band so Enter after the width keeps what the mouse shows. */
    var rd = S.rectDraft, rp = S.previewPt || rd;
    entry.hidden = false;
    inLen.parentElement.hidden = false;
    inAng.parentElement.hidden = false;
    if (labOff) labOff.hidden = true;
    labelRectangle();
    rectSign = { x: rp.x < rd.x ? -1 : 1, z: rp.z < rd.z ? -1 : 1 };
    const defaults = resolveWallDrawDefaults();
    const border = S.tool === "rect" ? defaults.thickness + 2 * wallLocationOffset(defaults, S) : 0;
    const moved = rp.x !== rd.x || rp.z !== rd.z;
    const bounds = moved && S.tool === "rect" && roomDraftBounds(S,rd,rp,defaults);
    var depth = moved ? bounds?.depth ?? Math.abs(rp.z - rd.z) - border : 0;
    inLen.value = seed || "";
    inAng.value = depth > 0 ? hudFmt(depth, { suffix: false }) : "";
    positionEntry();
    syncActions();
    inLen.focus();
    inLen.setSelectionRange(inLen.value.length, inLen.value.length);
    return true;
  }
  if (!S.drawing || S.drawFrom == null) return false;
  var a = (S.drawLanding || S.nodes[S.drawFrom]);
  if (!a) return false;
  entry.hidden = false;
  inLen.parentElement.hidden = false;
  inAng.parentElement.hidden = false;
  labs[0].textContent = t("cad_len") + " (" + unitLabel + ")";
  var metrics = S.previewPt ? previewMetrics(S.drawFrom, S.previewPt) : null;
  if (labOff) labOff.hidden = true; // a distance to read, not one that shapes this wall
  var angLab = inAng.previousElementSibling;
  var hasPrev = !!(metrics && metrics.hasPrev);
  if (angLab) angLab.textContent = (hasPrev ? t("cad_turn") : t("cad_ang")) + " (°)";
  entryAngleBase = hasPrev ? previousRunAngle() : null;
  var lock = currentDrawDirLock();
  if (fin(lock)) {
    if (fin(entryAngleBase)) {
      var d = lock - entryAngleBase;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      inAng.value = String(Math.round((d * 180) / Math.PI));
    } else {
      inAng.value = String(Math.round((lock * 180) / Math.PI));
    }
  } else if (hasPrev) {
    inAng.value = String(Math.round((metrics.turn * 180) / Math.PI));
  } else {
    inAng.value = S.previewPt ? String(segBearing(a, S.previewPt)) : "0";
  }
  inLen.value = seed || "";
  inOff.value = metrics && metrics.parallel ? hudFmt(metrics.parallel.abs, { suffix: false }) : "";
  positionEntry();
  syncActions();
  inLen.focus();
  inLen.setSelectionRange(inLen.value.length, inLen.value.length);
  return true;
}

// the first corner of a rectangle / slab void is down and the second is not
function rectDrafting() {
  return (S.tool === "rect" || S.tool === "slabvoid") && !!S.rectDraft;
}
var rectSign = { x: 1, z: 1 };
let rectValues, sizeOffer;
let rectRefused = null;

function centreEntry() {
  return onCentre;
}

function labelRectangle() {
  const labs = entry.querySelectorAll(".cad-e-lab");
  const unit = " (" + t("guide_unit_" + hudUnit()) + ")";
  const inside = S.tool === "rect" && !centreEntry();
  labs[0].textContent = t(inside ? "rect_insideWidth" : "cad_width") + unit;
  labs[1].textContent = t(inside ? "rect_insideDepth" : "cad_depth") + unit;
  basis.sync();
}

// the typed width/depth as a signed offset from the first corner, or null
function rectFromEntry() {
  sizeOffer = null;
  const fields = [inLen,inAng].map((field,i) => {
    const cm = rectValues?.text[i] === field.value ? rectValues.fields[i][1] : hudLength(field.value);
    return [field,cm];
  });
  rectValues = {unit:hudUnit(), fields, text:fields.map(([field])=>field.value)};
  const [w,d] = fields.map(([,cm])=>cm);
  if (S.tool === "rect") {
    const defaults = resolveWallDrawDefaults();
    const size = rectangleSize(w, d, defaults.thickness, centreEntry());
    const read = entry.querySelector(".cad-e-read");
    read.hidden = !size;
    if (!size) {
      if (fin(w) && fin(d)) {
        read.hidden = false;
        read.textContent = roomRefusalText({reason:"ROOM_TOO_SMALL"});
      }
      return null;
    }
    const offset = 2 * wallLocationOffset(defaults, S);
    const result = {w:rectSign.x * (size.width + offset), d:rectSign.z * (size.depth + offset),
      inside:centreEntry() ? {basis:"center",width:w,depth:d} : {width:w,depth:d}};
    const start = S.rectDraft;
    const to = {x:start.x+result.w,z:start.z+result.d};
    const trial = prepareRoomCreate(roomRequest(start,to,defaults,result.inside),
      roomCreateEnvironment());
    if (!trial.ok && !trial.adjustment) {
      read.textContent = trial.relation ? t("split_relation",{relation:conLabelText(trial.relation,t)}) :
        roomRefusalText(trial);
      result.preview = trial;
      rectRefused = result; // still drawn, so it is seen where it does not fit
      return null;
    }
    const bounds = trial.plan?.params.previewBounds ?? trial.bounds;
    result.preview = bounds;
    read.textContent = t("rect_preview", {
      inside: fmtSizeText(bounds.width, bounds.depth),
      outside: fmtSizeText(bounds.outsideWidth, bounds.outsideDepth),
      area: fmtAreaM2(bounds.width*bounds.depth/10000)
    });
    if (bounds.shared != null) {
      read.textContent += " · " + t("rect_join", { wall:bounds.shared }); // the inside size stays as typed
    }
    return result;
  }
  if (!fin(w) || w <= 0 || !fin(d) || d <= 0) return null;
  return { w: rectSign.x * w, d: rectSign.z * d };
}

export function closeEntry() {
  if (!entry || entry.hidden) return;
  entry.hidden = true;
  rectValues = sizeOffer = null;
  thick.reset();
  ends.clear();
  inLen.value = inAng.value = "";
  if (inOff) inOff.value = "";
  var focus = document.activeElement;
  if (focus === inLen || focus === inAng || focus === inOff || focus === thick.input || [...basis.buttons, ...actions.buttons].includes(focus))
    focus.blur();
}

/* Until a size is typed the rectangle follows the pointer, and the typed size
   then grows to the side it last showed. A typed size holds it still. */
export function rectFollowsPointer(p) {
  if (!entryOpen()) return true;
  if (inLen.value.trim() || inAng.value.trim()) return false;
  for (const axis of ["x","z"]) {
    const d = p[axis] - S.rectDraft[axis];
    if (Math.abs(d) > 20) rectSign[axis] = Math.sign(d);
  }
  return true;
}

// A plan click finishes the same entry as Enter, including validation and
// any size offer. A partially typed or refused entry still owns the click.
export function finishTypedRectangle() {
  if (!entryOpen() || S.tool !== "rect" || !S.rectDraft ||
      !(inLen.value.trim() || inAng.value.trim())) return false;
  entryKey({key:"Enter", preventDefault() {}});
  return true;
}

export function entryOpen() {
  return !!entry && !entry.hidden;
}

function positionEntry() {
  /* The plan dock owns placement once the entry is wrapped. Until then, pin
     just above the status bar rather than following the cursor: a panel that
     chases the pointer sits under the hand mid-type and jitters with the
     rubber band. */
  if (entry.classList.contains("pt-inner")) return;
  entry.style.insetInlineStart = "80px";
  entry.style.bottom = "40px";
}

// The typed length runs between the walls it meets. Along the centre line the
// same wall is longer by what those walls cover, so show that number too.
function readAxis(clear, axis) {
  var read = entry.querySelector(".cad-e-read");
  read.hidden = !(axis - clear > 0.05);
  if (!read.hidden) read.textContent = t("cad_axis_read", { n: hudFmt(axis) });
}

function absAngleFromEntry() {
  var A = parseFloat(inAng.value);
  if (!fin(A)) A = 0;
  if (fin(entryAngleBase)) return (entryAngleBase * 180) / Math.PI + A;
  return A;
}

function frameDrawPreview() {
  if (!S.drawing || S.drawFrom == null || !S.previewPt) return;
  var origin = (S.drawLanding || S.nodes[S.drawFrom]);
  if (!origin) return;
  ensurePointsVisible([origin, S.previewPt], 56, cardCover()); // the end is never left under the card
}

// The button does what Enter would, so it is off when Enter would do nothing.
function syncActions(rectReady) {
  var ready = !ends.invalid();
  if (rectDrafting()) ready = (rectReady ?? !!rectFromEntry()) && (S.tool !== "rect" || !thick.input.hasAttribute("aria-invalid"));
  else if (S.tool === "wall") ready = ready && ends.end()?.kind !== "blocked" && (!!ends.pick() || hudLength(inLen.value) > 0);
  actions.sync(S.tool, ready);
}

// How much of the plan the card covers from below.
function cardCover() {
  var card = entry.getBoundingClientRect(), sheet = plan.getBoundingClientRect();
  return card.height ? sheet.bottom - card.top + 24 : 0;
}

function previewFromEntry() {
  syncActions(drawEntryPreview());
}

// A fitted trial belongs to the wall defaults used to make it. Typed sizes
// need a new endpoint too. For a pointer sample keep the exact corner and
// replace the object so any outstanding resting-pointer timer ignores it.
function refreshRoomPreview() {
  if (S.tool !== "rect" || !S.rectDraft) return;
  if (entryOpen()) {
    previewFromEntry();
    if (S.previewPt?.roomInside) return;
  }
  // With only one dimension entered the pointer trial can still be visible.
  if (!S.previewPt) return;
  const { x, z } = S.previewPt;
  const point = S.previewPt = { x, z };
  if (x !== S.rectDraft.x || z !== S.rectDraft.z)
    point.roomPreview = roomDraftBounds(S, S.rectDraft, point, resolveWallDrawDefaults(), undefined, roomCreateEnvironment());
  render2D();
}

function drawEntryPreview() {
  if (rectDrafting()) {
    rectRefused = null;
    var rv = rectFromEntry() || rectRefused;
    if (!rv) {
      if (S.previewPt?.roomInside) {
        S.previewPt = null;
        render2D();
      }
      return false;
    }
    S.previewPt = { x: S.rectDraft.x + rv.w, z: S.rectDraft.z + rv.d };
    if (rv.preview) S.previewPt.roomPreview = rv.preview;
    if (rv.inside) S.previewPt.roomInside = rv.inside;
    if (rv === rectRefused) S.previewPt.roomRefused = true;
    ensurePointsVisible([S.rectDraft, S.previewPt], 56, cardCover());
    render2D();
    return rv !== rectRefused;
  }
  if (S.tool === "walloffset") {
    var off = hudLength(inOff.value);
    if (fin(off) && off > 0) {
      S.wallDrawDefaults = Object.assign({}, S.wallDrawDefaults || {}, { offsetDist: off });
      if (S.offsetDraft) S.offsetDraft.dist = off;
      render2D();
    }
    return;
  }
  if (!S.drawing || S.drawFrom == null) return;
  var a = (S.drawLanding || S.nodes[S.drawFrom]);
  if (ends.invalid()) return;
  if (a && ends.pick()) return previewPickedEnd(a, ends.pick());
  var L = hudLength(inLen.value),
    A = absAngleFromEntry();
  if (!a || !fin(L) || L <= 0) return;
  var r = (A * Math.PI) / 180;
  var run = wallRunForLength(S.drawFrom, L, r);
  ends.show({ typedLength: L, x: a.x + Math.cos(r) * run, z: a.z + Math.sin(r) * run, node: null, wall: null });
  var end = ends.end();
  S.previewPt = { x: end.x, z: end.z };
  readAxis(end.length ?? L, end.axis ?? run);
  S.snapInfo = { type: { corner: "corner", cross: "intersection", wall: "wall" }[end.kind] || "free", x: end.x, z: end.z };
  frameDrawPreview();
  render2D();
}

// An end given by X and Z, or by a corner nearby: length and angle follow it.
function previewPickedEnd(from, pick) {
  ends.show({ x: pick.x, z: pick.z, node: pick.node ?? null, wall: null });
  var end = ends.end();
  S.previewPt = { x: end.x, z: end.z };
  if (end.kind === "blocked") {
    readAxis(0, 0);
    S.snapInfo = null;
    frameDrawPreview();
    render2D();
    return;
  }
  var axis = end.axis, clear = end.length;
  var turn = (Math.atan2(end.z - from.z, end.x - from.x) - (entryAngleBase || 0)) * 180 / Math.PI;
  turn = ((turn + 540) % 360) - 180;
  inLen.value = hudFmt(clear, { suffix: false });
  inAng.value = String(Number(turn.toFixed(2)));
  readAxis(clear, axis);
  S.snapInfo = { type: { corner: "corner", cross: "intersection", wall: "wall" }[end.kind] || "free", x: end.x, z: end.z };
  frameDrawPreview();
  render2D();
}

function entryKey(e) {
  if (e.key === "Enter") {
    e.preventDefault();
    if (S.tool === "walloffset") {
      var off = hudLength(inOff.value);
      if (fin(off) && off > 0) {
        S.wallDrawDefaults = Object.assign({}, S.wallDrawDefaults || {}, { offsetDist: off });
        if (S.offsetDraft) S.offsetDraft.dist = off;
      }
      closeEntry();
      render2D();
      return;
    }
    if (rectDrafting()) {
      if (S.tool === "rect" && !thick.commit()) return;
      var rv = rectFromEntry();
      if (!rv) return;
      const create = accepted => {
        const made = rectPointTyped(rv.w, rv.d, rv.inside, accepted);
        if (made?.adjustment) {
          const {wall,width,depth} = made.adjustment;
          const read = entry.querySelector(".cad-e-read");
          read.textContent = t("rect_adjusted", {wall:"W" + wall, size:fmtSizeText(width,depth)});
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = t("rect_accept");
          sizeOffer = button;
          button.onclick = () => {
            if (!entryOpen() || sizeOffer !== button || !thick.commit()) return;
            rv = rectFromEntry();
            if (rv) create(made.adjustment);
          };
          read.append(button);
        } else if (made) closeEntry();
      };
      create();
      return;
    }
    if (ends.invalid() || !thick.commit()) return;
    previewFromEntry();
    var L = hudLength(inLen.value),
      A = absAngleFromEntry(), pick = ends.pick();
    if (!pick && (!fin(L) || L <= 0)) return;
    if (ends.end()?.kind === "blocked") return flash(drawRefusal(ends.end().reason), "error");
    if (pick) {
      closeEntry();
      wallPoint({ x: pick.x, z: pick.z, node: pick.node ?? null, wall: null });
      return;
    }
    closeEntry();
    wallPointPolar(L, A);
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    closeEntry();
    render2D();
    return;
  }
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !ends.el.hidden) {
    e.preventDefault();
    ends.step(e.key === "ArrowDown" ? 1 : -1);
  }
  if (e.key === "Tab") {
    e.preventDefault();
    var fields = [inLen, inAng, thick.input, ...ends.fields];
    if (labOff && !labOff.hidden) fields.push(inOff);
    fields.push(...basis.buttons, ...actions.buttons);
    fields = fields.filter(function (f) { return f && !f.disabled && !f.closest("[hidden]"); });
    var idx = fields.indexOf(e.target);
    var next = e.shiftKey
      ? fields[(idx - 1 + fields.length) % fields.length]
      : fields[(idx + 1) % fields.length];
    if (next) {
      next.focus();
      next.setSelectionRange?.(0, next.value.length);
    }
  }
  e.stopPropagation();
}

/* Called first from interaction.js's keydown so a digit reaches the entry
   instead of the 1-6 tool shortcuts. Returns true when the key was consumed. */
export function hudKeydown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (entryOpen()) return false; // the inputs handle their own keys
  if (!(S.tool === "wall" && S.drawing) && S.tool !== "walloffset" && !rectDrafting()) return false;
  if (/^[0-9]$/.test(e.key) || e.key === ".") {
    e.preventDefault();
    return openEntry(e.key);
  }
  return false;
}

// the wall chain ended (Esc, right-click, tool change) -> no stale entry
export function onDrawEnded() {
  closeEntry();
  updateCadHud();
}
